// The mapmaker: finds the components on the screen and measures them, so draw.js can turn them into lines.
(() => {
  const studio = (globalThis.jarvis ??= { isOpen: false });
  studio.findComponents = findComponents;

  const MEDIA = "img,picture,svg,video,canvas,iframe,input,select,textarea";
  const CONTROLS = "button,input,select,textarea,[role=button],[role=tab],[role=menuitem]";
  const HEADINGS = "h1,h2,h3,h4,h5,h6,[role=heading]";
  const MIN_SIZE = 8; // ignore anything too small to see (pixels)
  const MAX_PIECES = 160; // keeps the animation smooth on busy pages
  const MAX_WORDS = 2000; // measuring words takes time too
  const EDGE = 30; // look a little past the screen, so a box can run off the edge instead of stopping at it

  function findComponents() {
    const screen = { left: -EDGE, top: -EDGE, right: innerWidth + EDGE, bottom: innerHeight + EDGE };
    const pieces = [];
    const bands = []; // strips across the page, like a menu bar
    const details = []; // empty shapes, like a soft glow in the background or the dots on a window
    let wordsLeft = MAX_WORDS;
    visit(document.body, { area: screen, floatingArea: screen, parent: null, card: null, panel: null, pinned: false });
    const shown = pieces.filter(({ box }) => bigEnough(box)).slice(0, MAX_PIECES);
    for (const piece of shown) piece.isExtra = isBlank(piece) || shown.some((other) => covers(other, piece));
    return { pieces: shown, bands, details };

    // Look at one element, then at everything inside it. `around` is what its parents told us:
    //   area          the part of the screen they let it show up in
    //   floatingArea  the same, for "absolute" elements, which ignore some parents
    //   parent        the card or tilted thing it sits in, which it has to move along with
    //   card          the card it sits on
    //   panel         the scrolling box it sits in, on sites that scroll that instead of the page
    //   pinned        whether it stays put when you scroll, like a menu bar
    function visit(element, around) {
      const style = getComputedStyle(element);
      if (style.display === "none" || style.opacity === "0") return;

      const area = { fixed: screen, absolute: around.floatingArea }[style.position] ?? around.area;
      const pinned = around.pinned || isPinned(element, style);
      const parent = pinned === around.pinned ? around.parent : null;
      const panel = pinned ? null : around.panel;
      const tilt = isTilted(style) ? layFlat(element, style) : null;
      const place = element.getBoundingClientRect();
      const box = overlap(place, area);
      const node = { element, place, box, parent, tilt, panel, pinned, card: around.card, origin: style.transformOrigin };
      const kind = isVisible(element, style, box) ? kindOf(element, style, box, around.card) : "container";

      if (kind !== "container") {
        // A paragraph is often much wider than its words, so its box goes around the words.
        const hasLook = hasSurface(style) || element.matches(MEDIA);
        Object.assign(node, { kind, name: nameOf(element, style, box, kind), box: hasLook ? box : overlap(wordsBox(element), box) });
        node.corner = hasLook ? cornerOf(style, place) : null; // how round it is, if you can see its shape
        node.lines = kind === "card" || element.matches(MEDIA) ? [] : linesOf(element, box, wordsLeft);
        for (const line of node.lines) wordsLeft -= line.words.length;
        node.pictures = kind === "card" || element.matches(MEDIA) ? [] : picturesIn(element, box);
        pieces.push(node);
      } else if (bigEnough(box) && (hasSurface(style) || element.matches(MEDIA)) && style.visibility === "visible") {
        node.corner = cornerOf(style, place);
        node.isPicture = element.matches(MEDIA) || style.backgroundImage.includes("url("); // too big to be a piece, like the photo behind a title
        const isRound = node.corner >= Math.min(place.width, place.height) * 0.45;
        const isEmpty = !element.textContent.trim() && !element.querySelector(MEDIA);
        if (node.isPicture || (isEmpty && (isRound || Math.max(place.width, place.height) < 120))) details.push(node);
        else if (box.right - box.left > innerWidth * 0.9 && place.height < innerHeight * 0.9) bands.push(node);
      }
      if (kind !== "piece") { // a button is one piece, so skip the text inside it
        // The body never hides anything itself: its overflow setting applies to the whole screen.
        const hidesOverflow = style.overflowX !== "visible" && style.display !== "contents" && element !== document.body;
        const childArea = hidesOverflow ? box : area;
        const holdsFloating = style.position !== "static" || style.transform !== "none";
        const inside = {
          area: childArea,
          floatingArea: holdsFloating ? childArea : around.floatingArea,
          parent: kind === "card" || tilt ? node : parent,
          card: kind === "card" ? node : around.card,
          panel: canScroll(element, style) && !parent ? { element, area: box, left: element.scrollLeft, top: element.scrollTop } : panel,
          pinned,
        };
        for (const child of [...(element.shadowRoot?.children ?? []), ...element.children]) visit(child, inside);
      }
      tilt?.undo();
    }
  }

  // ---------- What is it? ----------

  // "piece" is drawn as one thing. "card" is drawn first, then the pieces on it. "container" isn't drawn.
  function kindOf(element, style, box, card) {
    const width = box.right - box.left;
    const height = box.bottom - box.top;
    const share = (width * height) / (innerWidth * innerHeight);
    if (share > 0.4) return "container";
    if (element.matches(`${MEDIA},${CONTROLS},${HEADINGS},p,tr`) || holdsText(element) || style.backgroundImage.includes("url(")) return "piece";
    const isEmpty = !element.textContent.trim() && !element.querySelector(MEDIA); // like a soft glow in the background
    if (!hasSurface(style) || isEmpty || width > innerWidth * 0.9) return "container";
    const isSmall = height < 64 || (card && share < 0.2);
    return isSmall && width < innerWidth * 0.5 ? "piece" : "card";
  }

  function nameOf(element, style, box, kind) {
    if (kind === "card") return parseFloat(style.borderTopLeftRadius) > 0 ? "Card" : "Section";
    if (element.matches(HEADINGS)) return "Heading";
    if (element.matches("tr")) return "Row";
    if (element.matches("video")) return "Video";
    const isEmpty = !element.textContent.trim();
    if (element.matches("input,select,textarea") || (isEmpty && element.querySelector("input,textarea"))) return "Field";
    if (element.matches(MEDIA) || isEmpty) return box.right - box.left < 48 ? "Icon" : "Image";
    if (element.matches(CONTROLS) || (element.matches("a") && hasSurface(style))) return "Button";
    if (element.matches("pre,code") || element.querySelector("pre,code")) return "Code";
    return element.matches("a") ? "Link" : "Text";
  }

  // Text can sit in the element itself, or in a link or bold word on the same line.
  function holdsText(element) {
    return [...element.childNodes].some((node) => {
      if (!node.textContent.trim()) return false;
      if (node.nodeType === Node.TEXT_NODE) return true;
      return node.nodeType === Node.ELEMENT_NODE && getComputedStyle(node).display === "inline" && holdsText(node);
    });
  }

  // Does it have a look of its own, like a card or a filled button?
  function hasSurface(style) {
    return style.backgroundImage !== "none" || style.boxShadow !== "none" || parseFloat(style.borderTopWidth) > 0
      || !/^(transparent|rgba\(.*, 0\))$/.test(style.backgroundColor);
  }

  function isVisible(element, style, box) {
    // Browsers can't move something that flows inside a line of text, like a link in a sentence.
    const isInLine = style.display === "inline" && !element.matches(MEDIA);
    return !isInLine && style.display !== "contents" && style.visibility === "visible" && bigEnough(box);
  }

  function isPinned(element, style) {
    if (style.position === "fixed") return true;
    // "Sticky" things scroll normally until they reach their spot, then stay there.
    const distanceToSpot = element.getBoundingClientRect().top - parseFloat(style.top);
    return style.position === "sticky" && Math.abs(distanceToSpot) < 1;
  }

  function canScroll(element, style) {
    return element !== document.body && /auto|scroll/.test(style.overflowY) && element.scrollHeight > element.clientHeight;
  }

  // ---------- Tilted things ----------

  function isTilted(style) {
    if (style.rotate !== "none") return true;
    if (style.transform === "none") return false;
    const { b, c, is2D } = new DOMMatrix(style.transform);
    return !is2D || Math.abs(b) > 0.001 || Math.abs(c) > 0.001;
  }

  // Measure a tilted element as if it were flat, and remember its tilt, so its drawing can be tilted
  // the same way. It's undone before the screen updates, so nobody sees it.
  function layFlat(element, style) {
    const room = element.parentElement ?? element.getRootNode().host;
    const { perspective, perspectiveOrigin } = getComputedStyle(room);
    const { transform, rotate } = style;
    const roomPlace = room.getBoundingClientRect();
    const flat = element.animate({ transform: ["none", "none"], rotate: ["none", "none"] }, 1000);
    flat.pause();
    return { transform, rotate, perspective, perspectiveOrigin, roomPlace, undo: () => flat.cancel() };
  }

  // ---------- Measuring ----------

  function wordsBox(element) {
    const range = document.createRange();
    range.selectNodeContents(element);
    return range.getBoundingClientRect();
  }

  // Where each word is, line by line.
  function linesOf(element, box, limit) {
    const lines = [];
    const range = document.createRange();
    const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (texts.nextNode() && limit > 0) {
      const text = texts.currentNode;
      const parent = text.parentElement;
      if (!text.data.trim() || !parent.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const style = getComputedStyle(parent);
      for (const { 0: word, index } of text.data.matchAll(/\S+/g)) {
        range.setStart(text, index);
        range.setEnd(text, index + word.length);
        for (const { left, right, top, bottom } of range.getClientRects()) { // a long word can be split over two lines
          const middle = (top + bottom) / 2;
          if (right - left < 1 || middle < box.top || middle > box.bottom || right > box.right + 2 || left < box.left - 2) continue;
          let line = lines.findLast((other) => middle > other.top && middle < other.bottom);
          if (!line) lines.push((line = { left, right, top, bottom, words: [] }));
          line.left = Math.min(line.left, left);
          line.right = Math.max(line.right, right);
          line.words.push({ text: changeCase(word, style.textTransform), style, left, right, top, bottom });
          limit--;
        }
      }
    }
    return lines.sort((a, b) => a.top - b.top);
  }

  // Pictures inside a piece, like a check mark in a list. Often there's a round shape behind those.
  function picturesIn(element, box) {
    return [...element.querySelectorAll("svg,img,video,canvas")].slice(0, 6).flatMap((icon) => {
      const parent = icon.parentElement;
      const isBacked = parent !== element && parent.offsetWidth <= 48 && !parent.textContent.trim() && hasSurface(getComputedStyle(parent));
      const shape = isBacked ? parent : icon;
      const place = shape.getBoundingClientRect();
      const inside = overlap(place, box);
      const isSeen = shape.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      if (!isSeen || !bigEnough(inside)) return [];
      const style = getComputedStyle(shape);
      const isIcon = place.width <= 64;
      return [{ box: inside, isIcon, corner: hasSurface(style) || !isIcon ? cornerOf(style, place) : place.height * 0.3 }];
    });
  }

  // CSS can show text in capitals while the page's own text isn't.
  function changeCase(word, textTransform) {
    if (textTransform === "uppercase") return word.toUpperCase();
    if (textTransform === "lowercase") return word.toLowerCase();
    return textTransform === "capitalize" ? word[0].toUpperCase() + word.slice(1) : word;
  }

  // "50%" means half as round as the element is big.
  function cornerOf({ borderTopLeftRadius }, { width, height }) {
    const corner = parseFloat(borderTopLeftRadius) || 0;
    const most = Math.min(width, height) / 2;
    return Math.min(most, borderTopLeftRadius.includes("%") ? (corner / 100) * width : corner);
  }

  // The part of box `a` that is inside box `b`.
  function overlap(a, b) {
    return {
      left: Math.max(a.left, b.left),
      top: Math.max(a.top, b.top),
      right: Math.min(a.right, b.right),
      bottom: Math.min(a.bottom, b.bottom),
    };
  }

  // Extras disappear and come back like everything else, but don't get drawn.
  // One kind of extra is something sitting on top of a small piece, like a badge on a button.
  function covers(other, piece) {
    const isSmall = area(other.box) < innerWidth * innerHeight * 0.05;
    if (other === piece || other.card !== piece.card || !isSmall || area(other.box) <= area(piece.box)) return false;
    const shared = overlap(piece.box, other.box);
    return bigEnough(shared) && area(shared) > area(piece.box) * 0.75;
  }

  // The other kind is something you can't see yet, like a menu arrow that shows up when you point at it.
  function isBlank({ element, corner }) {
    if (corner !== null || element.textContent.trim()) return false;
    const isSeen = (thing) => thing.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    return ![...element.querySelectorAll(MEDIA)].some(isSeen);
  }

  function area(box) {
    return (box.right - box.left) * (box.bottom - box.top);
  }

  function bigEnough(box) {
    return box.right - box.left >= MIN_SIZE && box.bottom - box.top >= MIN_SIZE;
  }
})();
