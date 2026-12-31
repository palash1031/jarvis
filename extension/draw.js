// The draftsman: draws the page as lines, on up to four see-through sheets.
// It only draws on a layer of its own. The website underneath isn't touched.
(() => {
  const studio = globalThis.jarvis;
  studio.drawPage = drawPage;

  const HOLLOW_SIZE = 28; // letters this big are drawn as outlines, smaller ones as a dash per word (pixels)
  const MAX_HOLLOW = 160; // outlines are slow to draw, so no more letters than this
  const GUIDE_LENGTH = 1200; // how far guide lines stick out past a tilted card (pixels)

  const LIGHT = { ink: "#1c2433", accent: "#2468f2", room: "radial-gradient(62% 76% at 50% 46%, #f8fafc, #dbe4ee)", shade: "rgb(38 60 92 / 0.36)", edge: "rgb(255 255 255 / 0.95)",
    glass: "linear-gradient(120deg, rgb(252 253 255 / 0.4), rgb(250 252 255 / 0.12) 60%, rgb(252 253 255 / 0.32))" };
  const DARK = { ink: "#e8edf6", accent: "#74a7ff", room: "radial-gradient(62% 76% at 50% 46%, #263042, #131924)", shade: "rgb(0 0 0 / 0.6)", edge: "rgb(190 212 255 / 0.3)",
    glass: "linear-gradient(120deg, rgb(150 180 235 / 0.12), rgb(150 180 235 / 0.03) 60%, rgb(150 180 235 / 0.1))" };

  const STYLES = `
    div, svg { position: absolute; box-sizing: border-box; }
    .stage, .room, .scene, .sheet, .pane, .drawing { inset: 0; }
    .room { background: var(--room); }
    .scene { transform-style: preserve-3d; }
    .shade { inset: 4% 1.5% 2%; border-radius: 60px; background: var(--shade); filter: blur(46px); }
    .pane { background: var(--glass); border: 2px solid var(--edge); box-shadow: 0 0 0 1.5px color-mix(in srgb, var(--accent) 34%, transparent); }
    .paper { background: var(--paper); border: 0; box-shadow: none; }
    .drawing { overflow: clip; }
    svg { overflow: visible; fill: none; stroke: var(--ink); stroke-linecap: round; stroke-linejoin: round; }
    .guide { stroke: var(--accent); stroke-opacity: 0.4; }
    .faint { stroke-opacity: 0.45; }
    .solid { fill: var(--paper); }
    .size { stroke: none; fill: var(--accent); font: 12px ui-monospace, "SF Mono", Menlo, monospace; }
    .label { display: flex; align-items: center; gap: 12px; white-space: nowrap; color: var(--ink);
      font: 600 22px/28px -apple-system, "SF Pro Display", "Inter", system-ui, sans-serif; letter-spacing: -0.02em; }
    .label::before { content: ""; width: 56px; height: 1.5px; background: var(--accent); opacity: 0.6; }
  `;
  const WEIGHTS = { thin: 1, normal: 1.25, dash: 1.5, thick: 2 }; // how wide each kind of line is (pixels)

  // Returns everything studio.js needs to animate the drawing.
  function drawPage({ pieces, bands, details }) {
    const width = document.documentElement.clientWidth;
    const height = innerHeight;
    const paper = paperColor(width, height);
    const theme = isDark(paper) ? DARK : LIGHT;
    const stopFollowing = new AbortController();
    const { host, stage } = addHost(theme, paper);

    const room = addDiv(stage, "room");
    const scene = addDiv(stage, "scene");
    const shade = addDiv(scene, "shade");
    const sheets = {};
    for (const id of ["background", "cards", "words", "buttons"]) {
      const element = addDiv(scene, "sheet");
      const pane = addDiv(element, id === "background" ? "pane paper" : "pane");
      sheets[id] = { id, element, pane, drawing: addDiv(element, "drawing"), places: new Map(), lines: [], weights: [] };
    }

    const cards = pieces.filter(({ kind }) => kind === "card");
    const seen = new Set();
    let lettersLeft = MAX_HOLLOW;
    for (const piece of pieces) if (!piece.isExtra) drawPiece(piece);
    for (const detail of details.slice(0, 40)) {
      const isBig = detail.place.width > 120;
      if (detail.isPicture) crossOut(detail, detail.box, detail.corner);
      else addShape(isBig ? "background" : "cards", detail, outline(isBig ? detail.place : detail.box, detail.corner), isBig ? "guide" : "");
    }
    const bandSheet = sheets.cards.lines.length ? "cards" : "background"; // edges alone don't deserve a sheet of their own
    for (const band of bands.slice(0, 8)) drawBand(band, bandSheet);
    drawGuides();

    // A page without any cards doesn't need an empty sheet for them.
    const used = Object.values(sheets).filter(({ id, lines, element }) => id === "background" || lines.length > 0 || element.remove());
    const names = { background: "Background", cards: cards.length ? "Cards" : "Pictures", words: "Words", buttons: "Buttons" };
    for (const sheet of used) {
      sheet.label = addDiv(stage, "label");
      sheet.label.textContent = names[sheet.id];
    }
    followScrolling();
    document.documentElement.append(host); // last, so if anything went wrong nothing is left on the page
    return { host, room, scene, shade, sheets: used, theme, width, height, stop };

    function stop() {
      stopFollowing.abort();
      host.remove();
    }

    // ---------- What each component looks like as lines ----------

    function drawPiece(piece) {
      const { name, kind, box, corner, lines, pictures, card } = piece;
      const isControl = name === "Button" || name === "Field";
      const words = isControl ? "buttons" : "words";

      if (name === "Icon" && corner === 0) {
        addShape("words", piece, outline(box, (box.bottom - box.top) * 0.3));
      } else if (corner !== null) {
        const shapes = isControl ? "buttons" : name === "Icon" ? "words" : "cards";
        const fillsCard = card && kind !== "card" && box.right - box.left > (card.box.right - card.box.left) * 0.94;
        if (fillsCard) {
          addShape(shapes, piece, straight(box.left, box.top, box.right, box.top));
          addShape(shapes, piece, straight(box.left, box.bottom, box.right, box.bottom));
        } else {
          addShape(shapes, piece, outline(box, corner), pokesOut(piece) ? "solid" : "");
        }
        if ((name === "Image" || name === "Video") && isRoomy(box)) crossOut(piece, box, corner);
      }

      for (const picture of pictures) {
        addShape(picture.isIcon ? words : "cards", piece, outline(picture.box, picture.corner));
        if (!picture.isIcon && isRoomy(picture.box)) crossOut(piece, picture.box, picture.corner);
      }

      const small = [];
      for (const line of lines) {
        // Some websites put the same words on top of each other, to blend their colors.
        const spot = [line.words[0].text, line.left, line.top, line.right].map((part) => (part >= 0 ? Math.round(part / 4) : part)).join();
        if (seen.has(spot)) continue;
        seen.add(spot);
        const letters = line.words.reduce((total, { text }) => total + text.length, 0);
        if (fontSize(line) >= HOLLOW_SIZE && letters <= lettersLeft) {
          lettersLeft -= letters;
          addLetters(words, piece, line);
        } else {
          small.push(line);
        }
      }
      if (small.length) addDashes(words, piece, small);
    }

    // The usual sign for "a picture goes here".
    function crossOut(piece, box, corner) {
      const inset = corner * 0.3;
      const [left, top, right, bottom] = [box.left + inset, box.top + inset, box.right - inset, box.bottom - inset];
      addShape("cards", piece, straight(left, top, right, bottom), "faint", "thin");
      addShape("cards", piece, straight(right, top, left, bottom), "faint", "thin");
    }

    // A badge on the edge of a card hides the part of that edge behind it.
    function pokesOut({ box, card }) {
      return areaOf(box) < width * height * 0.08 && cards.some((other) => other.box !== box && other !== card && touches(box, other.box) && !isInside(box, other.box) && !isInside(other.box, box));
    }

    // A strip across the page is only its top and bottom edge.
    function drawBand(band, id) {
      for (const y of [band.box.top, band.box.bottom]) if (y > 1 && y < height - 1) addShape(id, band, straight(0, y, width, y), "faint", "thin");
    }

    // The biggest thing of each kind gets blue guide lines and its real size, like on a construction drawing.
    function drawGuides() {
      const drawn = pieces.filter((piece) => !piece.isExtra);
      const loose = drawn.filter(({ pinned, box }) => !pinned && box.left >= 0 && box.right <= width);
      const page = loose[0] ?? drawn[0];
      if (!page) return;
      const across = (y) => straight(0, y, width, y);
      const down = (x) => straight(x, 0, x, height);

      if (loose.length) {
        addGuide("background", page, down(Math.min(...loose.map(({ box }) => box.left))));
        addGuide("background", page, down(Math.max(...loose.map(({ box }) => box.right))));
      }
      const menu = bands.find(({ box }) => box.top < 2 && box.bottom < height * 0.3);
      if (menu) addGuide("background", menu, across(menu.box.bottom));

      const title = biggest(loose.filter(({ name, lines, card }) => name === "Heading" && lines.length && !card), ({ lines }) => fontSize(lines[0]))
        ?? biggest(loose.filter(({ lines, card }) => lines.length && !card), ({ lines }) => fontSize(lines[0]));
      if (title) {
        const left = Math.min(...title.lines.map((line) => line.left));
        const right = Math.max(...title.lines.map((line) => line.right));
        const { top, bottom } = title.box;
        for (const line of title.lines.slice(0, 3)) {
          const baseline = baselineOf(line.words[0]);
          addGuide("words", title, across(baseline - fontSize(line) * 0.7));
          addGuide("words", title, across(baseline));
        }
        addGuide("words", title, down(left));
        addGuide("words", title, down(right));
        addSize("words", title, right + 8, top + 5, `${Math.round(right - left)} × ${Math.round(bottom - top)}`);
      }

      const isWorthMeasuring = ({ box }) => areaOf(box) > width * height * 0.03 && box.bottom - box.top > 80;
      const card = biggest(loose.filter((piece) => piece.kind === "card" && isWorthMeasuring(piece)))
        ?? biggest(loose.filter((piece) => (piece.name === "Image" || piece.name === "Video") && isWorthMeasuring(piece)));
      if (card) {
        const { left, top, right, bottom } = card.box;
        for (const y of [top, bottom]) addGuide("cards", card, straight(left - GUIDE_LENGTH, y, right + GUIDE_LENGTH, y));
        for (const x of [left, right]) addGuide("cards", card, straight(x, top - GUIDE_LENGTH, x, bottom + GUIDE_LENGTH));
        addSize("cards", card, right - 76, top - 10, `${Math.round(right - left)} × ${Math.round(bottom - top)}`);
      }

      const button = biggest(loose.filter(({ name, corner, card }) => name === "Button" && corner !== null && !card));
      if (button) {
        const { top, right, bottom } = button.box;
        for (const y of [top, bottom]) addGuide("buttons", button, across(y));
        addSize("buttons", button, right + 8, (top + bottom) / 2 + 4, `${Math.round(bottom - top)}`);
      }
    }

    // ---------- Putting lines on a sheet ----------

    function addShape(id, piece, path, look = "", weight = "normal") {
      addLine(id, piece, look === "guide" ? "guide" : "shape", weight, "path", { d: path, pathLength: 1, class: look });
    }

    function addGuide(id, piece, path) {
      addLine(id, piece, "guide", "thin", "path", { d: path, pathLength: 1, class: "guide" });
    }

    function addSize(id, piece, x, y, text) {
      if (x + 70 < width && y > 14) addLine(id, piece, "size", "thin", "text", { x, y, class: "size" }).textContent = text;
    }

    // One dash per word. They're all in one path, so a long article stays quick to animate.
    function addDashes(id, piece, lines) {
      const dashes = lines.flatMap((line) => line.words.map((word) => {
        const y = (word.top + word.bottom) / 2 + fontSize(line) * 0.06;
        return { from: word.left + 1, to: Math.max(word.left + 2, word.right - 1), y };
      }));
      const lengths = dashes.map(({ from, to }) => to - from);
      const total = lengths.reduce((sum, length) => sum + length, 0);
      const path = dashes.map(({ from, to, y }) => straight(from, y, to, y)).join("");
      // This makes "1" the length of the longest word, so every word can grow at the same time.
      addLine(id, piece, "dashes", fontSize(lines[0]) > 18 ? "thick" : "dash", "path", { d: path, pathLength: total / Math.max(...lengths) });
    }

    function addLetters(id, piece, line) {
      const text = addLine(id, piece, "letters", "normal", "text", {});
      for (const word of line.words) {
        const { style } = word;
        const zoom = zoomOf(word);
        const part = addSvg(text, "tspan", { x: word.left, y: baselineOf(word) });
        part.textContent = word.text;
        part.style.font = `${style.fontStyle} ${style.fontWeight} ${parseFloat(style.fontSize) * zoom}px ${style.fontFamily}`;
        part.style.letterSpacing = `${(parseFloat(style.letterSpacing) || 0) * zoom}px`;
        Object.assign(part.style, { fontStretch: style.fontStretch, fontVariationSettings: style.fontVariationSettings, fontFeatureSettings: style.fontFeatureSettings });
      }
      Object.assign(sheets[id].lines.at(-1), { inkLength: fontSize(line) * 6 }); // longer than the outline of any letter
    }

    function addLine(id, piece, type, weight, tag, settings) {
      const sheet = sheets[id];
      const element = addSvg(penFor(sheet, piece, weight), tag, settings);
      sheet.lines.push({ element, type, piece });
      return element;
    }

    // Lines of the same weight share a group, so they can all get thicker in one go.
    function penFor(sheet, piece, weight) {
      const place = placeFor(sheet, piece);
      place.pens ??= {};
      if (!place.pens[weight]) {
        if (!place.svg) {
          place.svg = addSvg(place.div, "svg", { width, height, "aria-hidden": true });
          Object.assign(place.svg.style, { left: `${-place.left}px`, top: `${-place.top}px` });
        }
        place.pens[weight] = addSvg(place.svg, "g", { "stroke-width": WEIGHTS[weight] });
        sheet.weights.push({ element: place.pens[weight], width: WEIGHTS[weight] });
      }
      return place.pens[weight];
    }

    // ---------- Tilting and scrolling along with the page ----------

    // Lines on a tilted card go in a frame that is tilted the same way.
    function placeFor(sheet, piece) {
      let tilted = piece;
      while (tilted && !tilted.tilt) tilted = tilted.parent;
      const key = tilted ?? (piece.pinned ? "pinned" : piece.panel?.element ?? "page");
      if (sheet.places.has(key)) return sheet.places.get(key);

      let place;
      if (tilted) {
        const { place: spot, origin, tilt } = tilted;
        const outer = placeFor(sheet, tilted.parent ?? { pinned: tilted.pinned, panel: tilted.panel });
        const room = addDiv(outer.div, "", tilt.roomPlace, outer);
        Object.assign(room.style, { perspective: tilt.perspective, perspectiveOrigin: tilt.perspectiveOrigin });
        const div = addDiv(room, "", spot, tilt.roomPlace);
        Object.assign(div.style, { transformOrigin: origin, transform: tilt.transform, rotate: tilt.rotate });
        place = { div, left: spot.left, top: spot.top };
      } else if (key === "pinned" || key === "page") {
        place = { div: addDiv(sheet.drawing, ""), left: 0, top: 0, isPage: key === "page" };
      } else { // a panel that scrolls by itself also hides whatever is outside of it
        const { area } = piece.panel;
        const window = addDiv(sheet.drawing, "", { ...area, width: area.right - area.left, height: area.bottom - area.top }, { left: 0, top: 0 });
        window.style.overflow = "clip";
        place = { div: addDiv(window, ""), left: area.left, top: area.top, panel: piece.panel };
      }
      sheet.places.set(key, place);
      return place;
    }

    // You can scroll while the show is on. The drawing slides along.
    function followScrolling() {
      const start = { x: scrollX, y: scrollY };
      const moving = used.flatMap(({ places }) => [...places.values()]).filter(({ isPage, panel }) => isPage || panel);
      addEventListener("scroll", () => {
        for (const { div, panel } of moving) {
          const [x, y] = panel ? [panel.left - panel.element.scrollLeft, panel.top - panel.element.scrollTop] : [start.x - scrollX, start.y - scrollY];
          div.style.translate = `${x}px ${y}px`;
        }
      }, { capture: true, passive: true, signal: stopFollowing.signal });
    }
  }

  // ---------- Shapes ----------

  function straight(x1, y1, x2, y2) {
    return `M${round(x1)} ${round(y1)}L${round(x2)} ${round(y2)}`;
  }

  function outline({ left, top, right, bottom }, corner) {
    const r = round(Math.min(corner, (right - left) / 2, (bottom - top) / 2));
    const [x1, y1, x2, y2] = [left, top, right, bottom].map(round);
    if (!r) return `M${x1} ${y1}H${x2}V${y2}H${x1}Z`;
    const curve = (x, y) => `A${r} ${r} 0 0 1 ${round(x)} ${round(y)}`;
    return `M${round(x1 + r)} ${y1}H${round(x2 - r)}${curve(x2, y1 + r)}V${round(y2 - r)}${curve(x2 - r, y2)}H${round(x1 + r)}${curve(x1, y2 - r)}V${round(y1 + r)}${curve(x1 + r, y1)}Z`;
  }

  function touches(a, b) {
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  }

  function isInside(a, b) {
    return a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
  }

  function round(number) {
    return Math.round(number * 10) / 10;
  }

  function areaOf({ left, top, right, bottom }) {
    return (right - left) * (bottom - top);
  }

  function isRoomy({ left, top, right, bottom }) {
    return Math.min(right - left, bottom - top) > 60;
  }

  function biggest(list, sizeOf = ({ box }) => areaOf(box)) {
    return list.reduce((best, item) => (!best || sizeOf(item) > sizeOf(best) ? item : best), undefined);
  }

  // ---------- Letters ----------

  const ruler = document.createElement("canvas").getContext("2d");

  // Letters stand on their baseline. A font knows how far that is below the top of its box.
  function fontBox({ fontStyle, fontWeight, fontSize, fontFamily }) {
    ruler.font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;
    const { fontBoundingBoxAscent: above, fontBoundingBoxDescent: below } = ruler.measureText("x");
    return { above, total: above + below };
  }

  function baselineOf({ style, top, bottom }) {
    const { above, total } = fontBox(style);
    return top + (above / total) * (bottom - top);
  }

  // Part of the website can be zoomed in or out, and then its letters are too.
  function zoomOf({ style, top, bottom }) {
    return (bottom - top) / fontBox(style).total;
  }

  function fontSize({ words: [word] }) {
    return parseFloat(word.style.fontSize) * zoomOf(word);
  }

  // ---------- Colors ----------

  // The color of the page itself: whatever fills most of the screen behind everything.
  function paperColor(width, height) {
    const votes = new Map();
    for (const x of [0.02, 0.3, 0.5, 0.7, 0.98]) {
      for (const y of [0.15, 0.4, 0.6, 0.85]) {
        const behind = document.elementsFromPoint(width * x, height * y).filter((element) => {
          const box = element.getBoundingClientRect();
          return box.width > width * 0.8 && box.height > height * 0.5 && toRgb(getComputedStyle(element).backgroundColor).alpha > 0.9;
        });
        const color = behind.length ? getComputedStyle(behind[0]).backgroundColor : "none";
        votes.set(color, (votes.get(color) ?? 0) + 1);
      }
    }
    const [winner] = [...votes].sort((a, b) => b[1] - a[1])[0];
    if (winner !== "none") return winner;
    for (const element of [document.body, document.documentElement]) {
      const color = getComputedStyle(element).backgroundColor;
      if (toRgb(color).alpha > 0.9) return color;
    }
    const isDarkPage = getComputedStyle(document.documentElement).colorScheme.includes("dark") && matchMedia("(prefers-color-scheme: dark)").matches;
    return isDarkPage ? "#121212" : "#ffffff";
  }

  // Websites write colors in many ways. Painting one pixel turns them all into the same three numbers.
  function toRgb(color) {
    ruler.canvas.width = ruler.canvas.height = 1; // this also wipes it clean
    ruler.fillStyle = color;
    ruler.fillRect(0, 0, 1, 1);
    const [red, green, blue, alpha] = ruler.getImageData(0, 0, 1, 1).data;
    return { red, green, blue, alpha: alpha / 255 };
  }

  function isDark(color) {
    const { red, green, blue } = toRgb(color);
    return red * 0.3 + green * 0.59 + blue * 0.11 < 110;
  }

  // ---------- Our own layer on top of the page ----------

  function addHost(theme, paper) {
    const host = document.createElement("jarvis-layer");
    // "all: initial" and "important" stop the website's own styles from touching our layer.
    host.style.cssText = ["all: initial", "position: fixed", "inset: 0", "overflow: clip", "pointer-events: none", "z-index: 2147483647"]
      .map((rule) => `${rule} !important`).join(";");
    // A closed "shadow root" is a private area that the website's code can't look into.
    const root = host.attachShadow({ mode: "closed" });
    const styles = new CSSStyleSheet();
    styles.replaceSync(STYLES);
    root.adoptedStyleSheets = [styles];
    const stage = addDiv(root, "stage");
    for (const [name, value] of Object.entries({ ...theme, paper })) stage.style.setProperty(`--${name}`, value);
    return { host, stage };
  }

  // `place` is where it goes on the screen. `outer` knows where its own corner is, so we can subtract that.
  function addDiv(parent, className, place, outer) {
    const div = document.createElement("div");
    div.className = className;
    if (place) {
      Object.assign(div.style, { left: `${place.left - outer.left}px`, top: `${place.top - outer.top}px`, width: `${place.width}px`, height: `${place.height}px` });
    }
    parent.append(div);
    return div;
  }

  function addSvg(parent, tag, settings) {
    const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(settings)) element.setAttribute(name, value);
    parent.append(element);
    return element;
  }
})();
