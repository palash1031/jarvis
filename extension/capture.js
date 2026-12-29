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

  visit(document.body, screen);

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
  }));

  return { title: document.title, url: location.href, width: innerWidth, height: innerHeight, components };

  // Look at one element, then at everything inside it.
  // `visibleArea` shrinks when a parent hides whatever overflows it.
  function visit(element, visibleArea) {
    const style = getComputedStyle(element);
    if (style.display === "none" || style.opacity === "0") return;

    const limits = style.position === "fixed" ? screen : visibleArea;
    const box = overlap(element.getBoundingClientRect(), limits);

    if (style.visibility === "visible" && bigEnough(box)) {
      const isComponent = looksLikeComponent(element, style);
      const isContainer = shareOfScreen(box) > 0.4 && element.children.length > 0;

      if (isComponent || element.matches(SECTIONS)) add(box);
      if (isComponent && !isContainer) return; // a button is one piece, so skip the text inside it
    }

    const hidesOverflow = style.overflowX !== "visible" && style.display !== "contents";
    const childArea = hidesOverflow ? overlap(element.getBoundingClientRect(), limits) : limits;
    for (const child of [...(element.shadowRoot?.children ?? []), ...element.children]) {
      visit(child, childArea);
    }
  }

  function looksLikeComponent(element, style) {
    if (style.backgroundImage.includes("url(")) return true;
    const hasOwnText = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
    if (!hasOwnText && !element.matches(COMPONENTS)) return false;
    return element.textContent.trim() !== "" || element.matches(MEDIA) || element.querySelector(MEDIA) !== null;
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
    return (box.right - box.left) * (box.bottom - box.top);
  }

  function shareOfScreen(box) {
    return area(box) / area(screen);
  }

  // The tightest box around this one, judged by where its center is.
  function smallestContainer(box, all) {
    const x = (box.left + box.right) / 2;
    const y = (box.top + box.bottom) / 2;
    return all
      .filter((other) => area(other) > area(box) && x > other.left && x < other.right && y > other.top && y < other.bottom)
      .sort((a, b) => area(a) - area(b))[0];
  }
})();
