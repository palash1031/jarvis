// The copier: runs inside the website and returns its whole page as one piece of HTML.
// It keeps everything that affects how the page looks, and drops the code that runs it.
(async () => {
  // Never copied: code, and tags that could send the copy somewhere else.
  const SKIP = [
    "script", "noscript", "template", "base", "meta[http-equiv]", "input[type=hidden]",
    "link[rel~=preload]", "link[rel~=modulepreload]", "link[rel~=prefetch]",
    "picture > source[srcset^='data:']", // a blank stand-in, shown until you scroll to the real image
  ].join(",");

  // Build the copy in a blank document, so making it can't disturb the real page.
  const blank = document.implementation.createHTMLDocument();

  const html = copyElement(document.documentElement);
  const head = html.querySelector("head");
  head.prepend(
    // Even if some code slipped through, this line forbids the copy from running it.
    make("meta", { "http-equiv": "Content-Security-Policy", content: "script-src 'none'; object-src 'none'; frame-src 'none'" }),
    // Makes addresses like "/images/logo.png" keep pointing at the original site.
    make("base", { href: document.baseURI }),
    // Chrome shrinks the text on extension pages, and the studio is one. Undo that here.
    makeStyle("body { font-size: revert-layer; font-family: revert-layer }"),
  );
  head.append(makeStyle(await loadedFonts()));
  html.querySelector("body").append(makeStyle(rulesOf(document.adoptedStyleSheets)));

  const doctype = document.compatMode === "CSS1Compat" ? "<!doctype html>" : "";
  return {
    html: doctype + html.outerHTML,
    colorScheme: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
  };

  // Copy one element, then everything inside it.
  function copyElement(original) {
    const copy = blank.importNode(original, false);

    for (const { name } of [...copy.attributes]) {
      if (name.startsWith("on")) copy.removeAttribute(name); // onclick="..." and friends are code too
    }
    // These two make files refuse to load anywhere but the original site.
    copy.removeAttribute("crossorigin");
    copy.removeAttribute("integrity");

    keepCurrentState(original, copy);
    if (isWaitingToAppear(original)) {
      copy.style.setProperty("opacity", "1", "important");
      copy.style.setProperty("transform", "none", "important");
    }

    // Some components hide their insides in a private "shadow" tree. Copy that too.
    if (original.shadowRoot) {
      const shadow = make("template", { shadowrootmode: "open" });
      copyChildren(original.shadowRoot, shadow.content);
      shadow.content.append(makeStyle(rulesOf(original.shadowRoot.adoptedStyleSheets)));
      copy.append(shadow);
    }
    if (!copy.hasChildNodes() || original.shadowRoot) copyChildren(original, copy);
    return copy;
  }

  function copyChildren(original, copy) {
    for (const child of original.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) copy.append(child.data);
      if (child.nodeType === Node.ELEMENT_NODE && !child.matches(SKIP)) copy.append(copyElement(child));
    }
  }

  // Many sites keep a section invisible until you scroll to it. The code that reveals it
  // won't run in the copy, so we do it. Menus and pop-ups should stay hidden, and they
  // usually float above the page ("absolute" or "fixed") instead of sitting in it.
  function isWaitingToAppear(element) {
    const style = getComputedStyle(element);
    if (style.opacity !== "0" || style.position === "absolute" || style.position === "fixed") return false;
    const box = element.getBoundingClientRect();
    return box.top >= innerHeight && box.width >= 100 && !element.closest("[aria-hidden=true], nav, dialog, [role=dialog]");
  }

  // HTML only describes how a page started. Save what has changed since then.
  function keepCurrentState(original, copy) {
    if (original.scrollTop || original.scrollLeft) {
      copy.setAttribute("data-jarvis-scroll", `${original.scrollLeft},${original.scrollTop}`);
    }

    switch (original.localName) {
      case "img":
        // Images that load as you scroll often keep their real address in a "data-" attribute.
        if (!original.currentSrc || original.currentSrc.startsWith("data:")) {
          const { src, lazySrc, original: fullSrc, srcset, lazySrcset } = original.dataset;
          if (src ?? lazySrc ?? fullSrc) copy.setAttribute("src", src ?? lazySrc ?? fullSrc);
          if (srcset ?? lazySrcset) copy.setAttribute("srcset", srcset ?? lazySrcset);
        }
        break;
      case "input":
        if (original.type !== "password" && original.type !== "file") copy.setAttribute("value", original.value);
        copy.toggleAttribute("checked", original.checked);
        break;
      case "textarea":
        copy.textContent = original.value;
        break;
      case "option":
        copy.toggleAttribute("selected", original.selected);
        break;
      case "style":
        // Some sites add styles through code, which leaves the tag itself empty.
        if (!original.textContent.trim() && original.sheet) copy.textContent = rulesOf([original.sheet]);
        break;
      case "canvas": {
        // capture.js photographs the canvases on screen. Take our own picture of any others.
        const picture = globalThis.jarvisCanvases?.get(original) ?? pictureOf(original, original.width, original.height);
        copy.style.background = `url(${picture}) 0 0 / 100% 100%`;
        break;
      }
      case "video":
        if (original.paused || original.currentSrc.startsWith("blob:")) {
          const frame = pictureOf(original, original.videoWidth, original.videoHeight);
          if (frame) copy.setAttribute("poster", frame);
          copy.removeAttribute("autoplay");
        }
        break;
      case "iframe":
        copy.removeAttribute("src"); // pages inside the page stay blank
        copy.removeAttribute("srcdoc");
        break;
    }
  }

  // A still picture of a canvas or video. Browsers refuse this for some media, so it can be empty.
  function pictureOf(element, width, height) {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d").drawImage(element, 0, 0);
      return canvas.toDataURL("image/webp", 0.9);
    } catch {
      return "";
    }
  }

  function rulesOf(sheets) {
    return [...sheets].flatMap((sheet) => readRules(sheet)).map((rule) => rule.cssText).join("\n");
  }

  function readRules(sheet) {
    try {
      return [...sheet.cssRules];
    } catch {
      return []; // a stylesheet from another site that we aren't allowed to read
    }
  }

  // Many sites only let their own pages use their fonts, so pack the ones in use into the copy.
  async function loadedFonts() {
    const inUse = new Set([...document.fonts].filter((font) => font.status === "loaded").map(fontKey));
    const jobs = [];

    async function search(rules, address) {
      for (const rule of rules) {
        if (rule.styleSheet) await search(await openSheet(rule.styleSheet), rule.styleSheet.href); // an @import
        else if (rule instanceof CSSFontFaceRule) {
          const { style } = rule;
          const key = fontKey({
            family: style.getPropertyValue("font-family"),
            weight: style.getPropertyValue("font-weight") || "normal",
            style: style.getPropertyValue("font-style") || "normal",
            unicodeRange: style.getPropertyValue("unicode-range") || "U+0-10FFFF",
          });
          if (inUse.has(key)) jobs.push(packFont(rule, address));
        } else if (rule.cssRules) await search(rule.cssRules, address); // a group, like @media
      }
    }
    await Promise.all([...document.styleSheets].map(async (sheet) =>
      search(await openSheet(sheet), sheet.href ?? document.baseURI)));
    return (await Promise.all(jobs)).join("\n");
  }

  // Like readRules, but if we aren't allowed to read a stylesheet, try downloading it instead.
  async function openSheet(sheet) {
    const rules = readRules(sheet);
    if (rules.length > 0 || !sheet.href) return rules;
    try {
      const response = await fetch(sheet.href);
      const readable = new CSSStyleSheet();
      readable.replaceSync(await response.text());
      return [...readable.cssRules];
    } catch {
      return [];
    }
  }

  function fontKey({ family, weight, style, unicodeRange }) {
    return [family.replace(/["']/g, ""), weight, style, unicodeRange].join("|").toLowerCase().replaceAll(" ", "");
  }

  async function packFont(rule, sheetAddress) {
    const address = rule.style.getPropertyValue("src").match(/url\(["']?([^"')]+)["']?\)/)?.[1];
    if (!address) return "";
    try {
      const response = await fetch(new URL(address, sheetAddress), { cache: "force-cache" });
      if (!response.ok) return "";
      const packed = await asDataLink(await response.blob());
      const otherParts = [...rule.style].filter((name) => name !== "src")
        .map((name) => `${name}:${rule.style.getPropertyValue(name)}`);
      return `@font-face{${otherParts.join(";")};src:url(${packed})}`;
    } catch {
      return "";
    }
  }

  function asDataLink(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  function make(tag, attributes) {
    const element = blank.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    return element;
  }

  function makeStyle(css) {
    const style = blank.createElement("style");
    style.textContent = css;
    return style;
  }
})();
