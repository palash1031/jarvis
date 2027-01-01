// The copier: turns the page into one HTML file that looks the same without the website behind it.
// It copies the page from before the changes, because the shared file puts those on itself.
(() => {
  const studio = globalThis.jarvis;
  studio.copyPage = copyPage;

  const LIMIT = 20_000_000; // how much to pack into the file (bytes). After that, pictures stay links to the website.
  // Never copied: code, and things people can't see but wouldn't want to send along.
  const SKIP = "script,noscript,template,base,meta,object,embed,input[type=hidden],link:not([rel~=stylesheet]),picture > source,jarvis-layer";
  // Security settings that only make sense on the original website.
  const FORGET = ["crossorigin", "integrity", "nonce", "ping"];
  const KEEPS_VALUE = "[type=button],[type=submit],[type=reset],[type=checkbox],[type=radio],[type=range],[type=color]";

  // Build the copy in a blank document, so making it can't disturb the real page.
  const blank = document.implementation.createHTMLDocument();

  // Returns the copy, and every place in it that needs the changes: the page and the private areas inside it.
  async function copyPage() {
    const photos = await photographCanvases();
    const { html, roots, jobs } = await withoutChanges(() => copyNow(photos));
    await Promise.all(jobs.map((job) => job())); // the page has its changes back by now, so this can take its time
    return { html, roots };
  }

  // The AI's JavaScript has added things to the page, so it has to step aside for a moment.
  // background.js takes it off, calls us, and starts it again before the screen can show any of that.
  async function withoutChanges(copy) {
    const scripts = studio.changes.list().filter(({ js }) => js);
    if (!scripts.length) return copy();
    let result;
    document.addEventListener("jarvis-copy", () => (result = copy()), { once: true });
    await chrome.runtime.sendMessage({ job: "stepAside", scripts });
    return result ?? copy();
  }

  // ---------- Copying ----------

  function copyNow(photos) {
    const jobs = []; // downloads, which can wait until the page has its changes back
    const html = copyElement(document.documentElement);
    const body = html.querySelector("body");
    const roots = [body, ...Array.from(findTemplates(html), ({ content }) => content)];
    body.append(makeStyle(document.adoptedStyleSheets));

    html.querySelector("head").prepend(
      make("meta", { charset: "utf-8" }),
      make("meta", { name: "viewport", content: "width=device-width, initial-scale=1" }),
      make("meta", { name: "referrer", content: "no-referrer" }),
      // The file can show things and run the changes, but it can't send anything anywhere.
      make("meta", { "http-equiv": "Content-Security-Policy", content: "default-src 'none'; img-src * data: blob:; media-src * data: blob:; font-src * data:; style-src * 'unsafe-inline'; script-src 'unsafe-inline' 'unsafe-eval'; form-action 'none'" }),
      make("base", { href: document.baseURI }), // makes addresses like "/logo.png" keep pointing at the website
    );
    return { html, roots, jobs };

    // Copy one element, then everything inside it.
    function copyElement(original) {
      if (original.localName === "link" || original.localName === "style") return copySheet(original);
      const copy = blank.importNode(original, false);
      for (const { name, value } of [...copy.attributes]) {
        const isCode = name.startsWith("on") || /^\s*javascript:/i.test(value);
        const isData = /^(data-|props$)/.test(name) && value.length > 1000; // notes for the site's code
        if (isCode || isData || FORGET.includes(name)) copy.removeAttribute(name);
      }
      keepLooks(original, copy);
      if (copy.getAttribute("style")?.includes("url(")) {
        jobs.push(async () => copy.setAttribute("style", await packLinks(copy.getAttribute("style"), document.baseURI)));
      }

      // Some components hide their insides in a private "shadow" tree. Copy that too.
      const shadow = original instanceof HTMLElement && chrome.dom.openOrClosedShadowRoot(original);
      if (shadow) {
        const template = make("template", { shadowrootmode: "open" });
        copyChildren(shadow, template.content);
        template.content.append(makeStyle(shadow.adoptedStyleSheets));
        copy.append(template);
      }
      if (original.localName !== "textarea") copyChildren(original, copy);
      return copy;
    }

    function copyChildren(original, copy) {
      for (const child of original.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) copy.append(child.data);
        if (child.nodeType === Node.ELEMENT_NODE && !child.matches(SKIP)) copy.append(copyElement(child));
      }
    }

    function copySheet(original) {
      const style = make("style", original.media ? { media: original.media } : {});
      const { sheet } = original;
      if (!sheet || sheet.disabled) return style;
      // Some sites add styles through code, which leaves the tag itself empty.
      const text = original.localName === "style" ? original.textContent.trim() || rulesOf(sheet) : undefined;
      jobs.push(async () => (style.textContent = safeCss(await cssOf(sheet, text))));
      return style;
    }

    // Styles that only exist in code, except ours.
    function makeStyle(sheets) {
      const style = make("style", {});
      const css = sheets.filter((sheet) => !studio.changes.isOurs(sheet)).map(rulesOf).join("\n");
      jobs.push(async () => (style.textContent = safeCss(await packLinks(css, document.baseURI))));
      return style;
    }

    // HTML only describes how a page started. Save what it looks like now.
    function keepLooks(original, copy) {
      if (isWaitingToAppear(original)) {
        copy.style.setProperty("opacity", "1", "important");
        copy.style.setProperty("transform", "none", "important");
      }
      switch (original.localName) {
        case "img":
          jobs.push(packPicture(original, copy));
          break;
        case "image": { // a picture inside a drawing
          const address = original.href?.baseVal;
          if (address) jobs.push(async () => copy.setAttribute("href", await pack(new URL(address, document.baseURI).href)));
          break;
        }
        case "input": // what you typed is nobody else's business
          if (!original.matches(KEEPS_VALUE)) copy.removeAttribute("value");
          copy.toggleAttribute("checked", original.checked);
          break;
        case "option":
          copy.toggleAttribute("selected", original.selected);
          break;
        case "canvas":
          copy.style.background = `url(${photos.get(original) ?? pictureOf(original, original.width, original.height)}) 0 0 / 100% 100%`;
          break;
        case "video": {
          const frame = pictureOf(original, original.videoWidth, original.videoHeight);
          if (frame) copy.setAttribute("poster", frame);
          copy.toggleAttribute("autoplay", !original.paused);
          copy.toggleAttribute("muted", original.muted); // or browsers won't start it
          break;
        }
        case "iframe": // pages inside the page stay blank
          copy.removeAttribute("src");
          copy.removeAttribute("srcdoc");
          break;
      }
    }
  }

  // Many sites keep a section invisible until you scroll to it. Their code won't run in the copy, so show it now.
  // Menus and pop-ups should stay hidden, and those usually float above the page. So should things a change fades in itself.
  function isWaitingToAppear(element) {
    const style = getComputedStyle(element);
    if (style.opacity !== "0" || style.position === "absolute" || style.position === "fixed") return false;
    const { top, width } = element.getBoundingClientRect();
    return top >= innerHeight && width >= 100 && !element.closest("[aria-hidden=true],nav,dialog,[role=dialog]") && !studio.changes.fades(element);
  }

  function* findTemplates(root) {
    for (const template of root.querySelectorAll("template")) {
      yield template;
      yield* findTemplates(template.content);
    }
  }

  // ---------- Pictures ----------

  function packPicture(original, copy) {
    const { src, lazySrc, original: fullSrc } = original.dataset; // where pictures wait until you scroll to them
    const now = original.currentSrc || original.src;
    const address = !now || now.startsWith("data:") ? (src ?? lazySrc ?? fullSrc ?? now) : now;
    const width = original.naturalWidth;
    const isSharp = original.srcset !== "" && address === original.currentSrc && width > 0; // may have more pixels than it says
    copy.removeAttribute("srcset");
    copy.removeAttribute("sizes");
    return async () => {
      if (!address) return;
      const picture = await pack(new URL(address, document.baseURI).href);
      const pixels = isSharp ? await pixelsAcross(picture) : width;
      if (!pixels || pixels === width) return copy.setAttribute("src", picture);
      copy.removeAttribute("src");
      copy.setAttribute("srcset", `${picture} ${(pixels / width).toFixed(3)}x`); // or it would come out too big
    };
  }

  async function pixelsAcross(address) {
    const picture = new Image();
    picture.src = address;
    await picture.decode().catch(() => {});
    return picture.naturalWidth;
  }

  // A 3D canvas goes blank right after each frame is shown, so its picture has to be
  // taken in the same instant it draws. That only works for the ones on the screen.
  async function photographCanvases() {
    const photos = new Map();
    const waiting = new Set([...document.querySelectorAll("canvas")].filter((canvas) => {
      const { top, bottom, width, height } = canvas.getBoundingClientRect();
      return canvas.width > 0 && width > 0 && height > 0 && bottom > 0 && top < innerHeight;
    }));
    for (let attempt = 0; attempt < 3 && waiting.size > 0; attempt++) {
      await new Promise(requestAnimationFrame);
      for (const canvas of waiting) {
        const photo = pictureOf(canvas, canvas.width, canvas.height);
        if (photo === undefined) continue; // blank, so try the next frame
        photos.set(canvas, photo);
        waiting.delete(canvas);
      }
    }
    return photos;
  }

  // A still picture of a canvas or video. It's empty if the browser won't let us read it, and undefined if there's nothing on it.
  function pictureOf(element, width, height) {
    if (!width || !height) return "";
    try {
      const canvas = Object.assign(document.createElement("canvas"), { width, height });
      canvas.getContext("2d").drawImage(element, 0, 0, width, height);
      const tiny = new OffscreenCanvas(16, 16).getContext("2d"); // shrink it, so there's little to check
      tiny.drawImage(canvas, 0, 0, 16, 16);
      if (tiny.getImageData(0, 0, 16, 16).data.every((value) => value === 0)) return undefined;
      return canvas.toDataURL("image/webp", 0.9);
    } catch {
      return "";
    }
  }

  // ---------- Styles ----------

  // The full text of a stylesheet, with the files it uses packed in.
  async function cssOf(sheet, text) {
    if (text !== undefined) return packSheet(text, document.baseURI);
    const css = (await download(sheet.href).then((file) => file?.text())) || rulesOf(sheet);
    return css ? packSheet(css, sheet.href) : `@import url("${sheet.href}");`; // can't be read, so leave a link to it
  }

  async function packSheet(css, address) {
    if (css.includes("@import")) {
      // A stylesheet can pull in others. Put them in its place.
      const imports = /@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^)\s"']+))\s*\)?([^;]*);/g;
      css = await replaceEach(css.replace(/\/\*[\s\S]*?\*\//g, ""), imports, async ([all, a, b, c, conditions]) => {
        const link = new URL(a ?? b ?? c, address).href;
        const inside = await download(link).then((file) => file?.text());
        if (inside === undefined) return `@import url("${link}")${conditions};`;
        const [layer, name = ""] = conditions.match(/\blayer(?:\(([^)]*)\))?/) ?? [""];
        const media = conditions.replace(layer, "").trim();
        const packed = await packSheet(inside, link);
        const layered = layer ? `@layer ${name} {${packed}}` : packed;
        return media ? `@media ${media} {${layered}}` : layered;
      });
    }
    return packLinks(css, address);
  }

  // Pack in the fonts and pictures this page really used. A stylesheet often mentions many more.
  function packLinks(css, address) {
    return replaceEach(css, /url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]+))\s*\)/g, async ([all, a, b, c]) => {
      const link = a ?? b ?? c ?? "";
      if (/^(data:|#|$)/.test(link) || !URL.canParse(link, address)) return all;
      const full = new URL(link, address).href;
      return `url("${wasUsed(full) ? await pack(full) : full}")`;
    });
  }

  function wasUsed(address) {
    const used = performance.getEntriesByType("resource");
    return used.length >= 250 || used.some(({ name }) => name === address); // Chrome stops counting at 250
  }

  function rulesOf(sheet) {
    try {
      return Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n");
    } catch {
      return ""; // a stylesheet from another site that we aren't allowed to read
    }
  }

  // Or the browser would think the styles end there.
  const safeCss = (css) => css.replace(/<\/style/gi, "<\\/style");

  // Like text.replace, but the replacements can take a while.
  async function replaceEach(text, pattern, replace) {
    const replacements = await Promise.all(Array.from(text.matchAll(pattern), replace));
    return text.replace(pattern, () => replacements.shift());
  }

  // ---------- Downloading ----------

  let packed = 0;
  const packs = new Map(); // address -> the file as text, so nothing is downloaded twice

  // Turns a file into an address that contains the whole file. If that doesn't work, it stays a link.
  function pack(address) {
    if (address.startsWith("data:")) return address;
    if (!packs.has(address)) packs.set(address, download(address).then(async (file) => {
      if (!file || packed + file.size > LIMIT) return address;
      packed += file.size;
      return asText(file);
    }));
    return packs.get(address);
  }

  async function download(address) {
    for (const cache of ["force-cache", "reload"]) { // the copy Chrome already has can be one we aren't allowed to read
      try {
        const response = await fetch(address, { cache, signal: AbortSignal.timeout(6000) });
        if (response.ok) return await response.blob();
      } catch {}
    }
    // Other websites can say no to this page, but not to an extension with access to all websites.
    const file = await chrome.runtime.sendMessage({ job: "download", address });
    return typeof file === "string" ? (await fetch(file)).blob() : undefined;
  }

  function asText(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }

  function make(tag, attributes) {
    const element = blank.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    return element;
  }
})();
