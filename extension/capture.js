// The mapmaker: runs inside the website and lists where each component sits.
// Chrome hands whatever this function returns back to background.js.
(() => {
  // What counts as a component. Sections are containers; the rest are single pieces.
  const SECTIONS = "header,nav,main,section,article,aside,footer";
  const COMPONENTS = "h1,h2,h3,h4,h5,h6,p,a,button,input,select,textarea,label,img,svg,video,canvas,iframe";
  const MEDIA = "img,svg,video,canvas,iframe,input,select,textarea";
  const MIN_SIZE = 8; // ignore anything too small to see (pixels)
  const MAX_PIECES = 160; // keeps the animation smooth on busy pages

  const screen = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const found = [];

  visit(document.body, screen, screen);

  // Biggest first, so small pieces end up stacked on top of large ones.
  const boxes = found
    .slice(0, MAX_PIECES)
    .sort((a, b) => area(b) - area(a))
    // Something sitting on top of a small component (like a hidden menu arrow
    // over a nav link) is part of that component, not a piece of its own.
    .filter((box, _, all) => {
      const container = smallestContainer(box, all);
      return !container || shareOfScreen(container) > 0.05;
    });

  const components = boxes.map((box) => ({
    x: box.left,
    y: box.top,
    width: box.right - box.left,
    height: box.bottom - box.top,
    parent: boxes.indexOf(smallestContainer(box, boxes)), // -1 means "no parent"
    pinned: box.pinned, // stays in place while the page scrolls, like a menu bar
  }));

  return { width: innerWidth, height: innerHeight, components };

  // Look at one element, then at everything inside it.
  // `visibleArea` shrinks when a parent hides whatever overflows it.
  // `floatingArea` is the same thing for "absolute" elements, which ignore some parents.
  // `parentPinned` is true inside something that stays put when you scroll.
  function visit(element, visibleArea, floatingArea, parentPinned = false) {
    const style = getComputedStyle(element);
    if (style.display === "none" || style.opacity === "0") return;

    const limits = { fixed: screen, absolute: floatingArea }[style.position] ?? visibleArea;
    const pinned = parentPinned || isPinned(element, style);
    const box = { ...overlap(element.getBoundingClientRect(), limits), pinned };

    if (style.visibility === "visible" && bigEnough(box)) {
      const isComponent = looksLikeComponent(element, style);
      const isContainer = shareOfScreen(box) > 0.4 && element.children.length > 0;

      const isPinnedPanel = pinned && hasBackground(style) && shareOfScreen(box) < 0.5;

      if (isComponent || isPinnedPanel || element.matches(SECTIONS)) add(box);
      if (isComponent && !isContainer) return; // a button is one piece, so skip the text inside it
    }

    // The body never hides anything itself: its overflow setting applies to the whole screen.
    const hidesOverflow = style.overflowX !== "visible" && style.display !== "contents" && element !== document.body;
    const childArea = hidesOverflow ? overlap(element.getBoundingClientRect(), limits) : limits;
    const holdsFloating = style.position !== "static" || style.transform !== "none";
    const childFloatingArea = holdsFloating ? childArea : floatingArea;
    for (const child of [...(element.shadowRoot?.children ?? []), ...element.children]) {
      visit(child, childArea, childFloatingArea, pinned);
    }
  }

  function looksLikeComponent(element, style) {
    if (style.backgroundImage.includes("url(")) return true;
    const hasOwnText = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
    if (!hasOwnText && !element.matches(COMPONENTS)) return false;
    return element.textContent.trim() !== "" || element.matches(MEDIA) || element.querySelector(MEDIA) !== null;
  }

  function isPinned(element, style) {
    if (style.position === "fixed") return true;
    // "Sticky" things scroll normally until they reach their spot, then stay there.
    const distanceToSpot = element.getBoundingClientRect().top - parseFloat(style.top);
    return style.position === "sticky" && Math.abs(distanceToSpot) < 1;
  }

  function hasBackground(style) {
    return style.backgroundImage !== "none" || style.backdropFilter !== "none"
      || !["transparent", "rgba(0, 0, 0, 0)"].includes(style.backgroundColor);
  }

  function add(box) {
    const isDuplicate = found.some((other) =>
      other.left === box.left && other.top === box.top && other.right === box.right && other.bottom === box.bottom);
    if (!isDuplicate) found.push(box);
  }

  // The part of box `a` that is inside box `b`, in whole pixels.
  function overlap(a, b) {
    return {
      left: Math.max(Math.floor(a.left), b.left),
      top: Math.max(Math.floor(a.top), b.top),
      right: Math.min(Math.ceil(a.right), b.right),
      bottom: Math.min(Math.ceil(a.bottom), b.bottom),
    };
  }

  function bigEnough(box) {
    return box.right - box.left >= MIN_SIZE && box.bottom - box.top >= MIN_SIZE;
  }

  function area(box) {
    return Math.max(0, box.right - box.left) * Math.max(0, box.bottom - box.top);
  }

  function shareOfScreen(box) {
    return area(box) / area(screen);
  }

  // The tightest box that this one sits inside. Most of it has to be inside, because
  // things that only partly overlap (like a panel over a map) are separate components.
  function smallestContainer(box, all) {
    return all
      .filter((other) => other.pinned === box.pinned && area(other) > area(box) && area(overlap(box, other)) > area(box) * 0.75)
      .sort((a, b) => area(a) - area(b))[0];
  }
})();
