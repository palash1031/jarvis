// The studio: plays the settling show on top of the real, running page.
// The page underneath is never copied or paused, so everything on it keeps working.
(() => {
  // Play with these numbers, save, then click the Jarvis icon again to replay.
  const FEEL = {
    dimTime: 180, // how fast the page goes dark at the start (milliseconds)
    settleTime: 620, // how long one piece takes to land
    spread: 750, // time between the first and last piece starting
    headStart: 220, // how long sections get before the small pieces follow
    startScale: 1.22, // how close to you pieces start (1 = no change)
    startLift: 46, // how far above their spot they start (pixels)
    easing: "cubic-bezier(0.2, 1.25, 0.35, 1)", // above 1 = a small bounce as it lands
    revealTime: 300, // how fast the live page takes over at the end
  };

  const STYLES = `
    .cover, .piece, .outline { position: absolute; }
    .cover { inset: 0; }
    .piece { opacity: 0; will-change: transform, opacity; }
    .outline { z-index: 1; opacity: 0; box-sizing: border-box; border: 1px solid #4aa3ff; background: rgb(74 163 255 / 0.16); }
    .outline.section { background: none; } /* only the line, so it doesn't tint everything inside */
  `;

  // This file runs on every click, but the studio should only be set up once per page.
  const studio = (globalThis.jarvis ??= { isOpen: false });
  const wasOpen = studio.isOpen;
  studio.play = play;
  return wasOpen;

  async function play(screenshot, page) {
    if (!studio.isOpen) stayOnThisPage();
    studio.isOpen = true;
    const layers = [];
    try {
      const picture = await openPicture(screenshot);
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;

      // Two layers, so a menu bar can stay put while everything else scrolls with the page.
      const pinnedAreas = page.components.filter((component) => component.pinned && component.parent === -1);
      const moving = addLayer(page, "absolute");
      const pinned = addLayer(page, "fixed");
      layers.push(moving, pinned);
      const everything = { x: 0, y: 0, width: page.width, height: page.height };
      addCover(moving, [everything], pinnedAreas);
      addCover(pinned, pinnedAreas, []);

      const landings = page.components.map((component, index) => {
        const children = page.components.filter((other) => other.parent === index);
        const holes = component.pinned ? children : [...children, ...pinnedAreas];
        const isBig = component.width * component.height > page.width * page.height * 0.4;
        return land(component.pinned ? pinned : moving, component, isBig || children.length > 0, holes, picture, page);
      });
      await Promise.race([Promise.all(landings), panelScrolled(layers)]);

      // Everything has landed: fade the show away and leave the live page.
      await Promise.all(layers.map((layer) =>
        layer.host.animate({ opacity: [1, 0] }, { duration: FEEL.revealTime, fill: "forwards" }).finished));
    } finally {
      for (const layer of layers) layer.host.remove();
    }
  }

  // ---------- The settling animation ----------

  function land(layer, component, isSection, holes, picture, page) {
    // Pieces nearer the top-left start sooner, so it sweeps across the page.
    const distance = (component.x / page.width) * 0.35 + (component.y / page.height) * 0.65;
    const delay = FEEL.dimTime * 0.6 + distance * FEEL.spread + (isSection ? 0 : FEEL.headStart);

    // Sections are big, so they move much less than small pieces do.
    const strength = isSection ? 0.2 : 1;
    const lift = FEEL.startLift * strength;
    const scale = 1 + (FEEL.startScale - 1) * strength;

    const piece = addPiece(layer, component, holes, picture, page);
    piece.animate({ opacity: [0, 1] }, { duration: FEEL.settleTime * 0.4, delay, fill: "forwards" });
    piece.animate(
      { transform: [`translateY(${-lift}px) scale(${scale})`, "none"] },
      { duration: FEEL.settleTime, delay, easing: FEEL.easing, fill: "backwards" },
    );

    const outline = addBox(layer, "div", isSection ? "outline section" : "outline", component);
    return outline.animate(
      { opacity: [0, 1, 1, 0], offset: [0, 0.15, 0.6, 1] },
      { duration: FEEL.settleTime * 1.6, delay },
    ).finished;
  }

  // Cut one component out of the screenshot. Sections get an empty slot for
  // each piece that will land inside them.
  function addPiece(layer, component, holes, picture, page) {
    const sharpness = picture.width / page.width; // screenshots have extra pixels on sharp screens
    const piece = addBox(layer, "canvas", "piece", component);
    piece.width = Math.round(component.width * sharpness);
    piece.height = Math.round(component.height * sharpness);
    const pen = piece.getContext("2d");
    pen.drawImage(picture, -component.x * sharpness, -component.y * sharpness);
    pen.scale(sharpness, sharpness);
    for (const hole of holes) pen.clearRect(hole.x - component.x, hole.y - component.y, hole.width, hole.height);
    return piece;
  }

  // ---------- The layers on top of the page ----------

  // "absolute" layers scroll along with the page. "fixed" ones stay on the screen.
  function addLayer(page, position) {
    const host = document.createElement("jarvis-layer");
    // "all: initial" and "important" stop the website's own styles from touching our layer.
    host.style.cssText = `all: initial; position: ${position}; left: 0; top: 0; width: ${page.width}px; height: ${page.height}px;
      overflow: clip; pointer-events: none; z-index: 2147483647`.replaceAll(";", " !important;") + " !important";
    document.documentElement.append(host);

    // Line it up with the screen, wherever the page happens to be scrolled.
    const { left, top } = host.getBoundingClientRect();
    host.style.setProperty("left", `${-left}px`, "important");
    host.style.setProperty("top", `${-top}px`, "important");

    // A closed "shadow root" is a private area that the website's code can't look into.
    const root = host.attachShadow({ mode: "closed" });
    const styles = new CSSStyleSheet();
    styles.replaceSync(STYLES);
    root.adoptedStyleSheets = [styles];
    return { host, root, page };
  }

  // Darkness for the pieces to land on.
  function addCover(layer, areas, holes) {
    const cover = document.createElement("canvas");
    cover.className = "cover";
    cover.width = layer.page.width;
    cover.height = layer.page.height;
    const pen = cover.getContext("2d");
    pen.fillStyle = "#07090d";
    for (const { x, y, width, height } of areas) pen.fillRect(x, y, width, height);
    for (const { x, y, width, height } of holes) pen.clearRect(x, y, width, height);
    layer.root.append(cover);
    cover.animate({ opacity: [0, 1] }, { duration: FEEL.dimTime, easing: "ease-out" });
  }

  function addBox(layer, tag, className, { x, y, width, height }) {
    const box = document.createElement(tag);
    box.className = className;
    Object.assign(box.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
    layer.root.append(box);
    return box;
  }

  // ---------- Living with the real page ----------

  // Following a link would close the studio, so stop links that lead somewhere else.
  // The website still hears the click, so menus and buttons work as usual.
  function stayOnThisPage() {
    addEventListener("click", (event) => {
      const link = event.composedPath().find((element) => element.localName === "a" && element.href);
      if (!link) return;
      const address = new URL(link.href, location.href);
      const isWebPage = address.protocol.startsWith("http");
      const isThisPage = address.href.split("#")[0] === location.href.split("#")[0];
      if (isWebPage && !isThisPage) event.preventDefault();
    }, { capture: true });

    // Sending a form would do something real, like placing an order.
    addEventListener("submit", (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    }, { capture: true });
  }

  // Some sites scroll a big panel instead of the page. Our pieces can't follow that,
  // so this finishes when it happens, and the show ends early.
  function panelScrolled(layers) {
    return new Promise((resolve) => {
      const starts = new Map();
      const onScroll = ({ target }) => {
        if (!layers[0].host.isConnected) return document.removeEventListener("scroll", onScroll, true);
        if (!(target instanceof Element) || target.clientHeight < innerHeight * 0.5) return;
        if (!starts.has(target)) starts.set(target, target.scrollTop);
        else if (starts.get(target) !== target.scrollTop) resolve();
      };
      document.addEventListener("scroll", onScroll, true);
    });
  }

  // Unpack the screenshot by hand, because some websites block loading pictures from addresses.
  function openPicture(screenshot) {
    const bytes = Uint8Array.from(atob(screenshot.split(",")[1]), (letter) => letter.charCodeAt(0));
    return createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
  }
})();
