// The describer: writes a short text outline of the live page for the AI to read.
// Elements that look alike share one line and one number, so "the buttons" is easy to point at.
(() => {
  const studio = globalThis.jarvis;
  studio.describe = describe;
  studio.shadowRoots ??= new Set(); // private areas inside some components, which need our styles too
  studio.lastNumber ??= 0;
  studio.findAll = findAll;

  const SKIP = "script,style,noscript,template,link,meta,br,option,jarvis-layer";
  const ALWAYS_LIST = "header,nav,main,section,article,aside,footer,form,dialog,button,input,select,textarea,img,svg,video,canvas,iframe";
  const NO_INSIDES = "svg,video,canvas,iframe,select,textarea,input,img";
  const MAX_LINES = 220;

  // Browsers can write one color many ways. A canvas turns them all into the same spelling.
  const pen = new OffscreenCanvas(1, 1).getContext("2d");
  const colorsInUse = new Set();

  function describe() {
    const lines = [];
    colorsInUse.clear();
    const usedNumbers = new Set();
    const holders = Map.groupBy(findAll("[data-jarvis]").flatMap(numbersOn), (number) => number); // who has which number already
    const bodyStyle = getComputedStyle(document.body);
    visit([document.body], 0, { color: bodyStyle.color, font: bodyStyle.fontFamily });
    return [
      `${document.title} (${location.host}${location.pathname})`,
      `Screen ${innerWidth}x${innerHeight}, scrolled ${Math.round(scrollY)} of ${document.documentElement.scrollHeight}`,
      `Body font ${bodyStyle.fontFamily}, text ${bodyStyle.color}, background ${pageBackground()}`,
      `Colors the site has named: ${namedColors() || "none"}`,
      "",
      ...lines,
      ...(lines.length >= MAX_LINES ? ["(more below that isn't listed)"] : []),
    ].join("\n");

    // `elements` is a group of look-alikes, such as every card in a grid.
    function visit(elements, depth, inherited) {
      if (lines.length >= MAX_LINES) return;
      const first = elements[0];
      const style = getComputedStyle(first);
      const looks = describeLooks(style, inherited);
      const texts = elements.map(ownText).filter(Boolean);
      const isWorthListing = texts.length > 0 || looks !== "" || first.matches(ALWAYS_LIST);

      if (isWorthListing) {
        const { x, y, width, height } = first.getBoundingClientRect();
        lines.push([
          "  ".repeat(depth) + giveNumber(elements),
          nameOf(first) + (elements.length > 1 ? ` x${elements.length}` : ""),
          [...new Set(texts)].slice(0, 3).map((text) => JSON.stringify(text)).join(", "),
          `[${Math.round(width)}x${Math.round(height)} at ${Math.round(x)},${Math.round(y)}]`,
          looks,
        ].filter(Boolean).join(" "));
      }
      if (first.matches(NO_INSIDES)) return;

      const children = groupLookAlikes(elements.flatMap(childrenOf));
      const passedDown = { color: style.color, font: style.fontFamily };
      for (const group of children) visit(group, isWorthListing ? depth + 1 : depth, passedDown);
    }

    // The number is written on the elements themselves, so the AI's CSS can find them.
    // Numbers are only ever added, never taken away, so earlier changes keep working.
    function giveNumber(elements) {
      const hasIt = (number) => elements.filter((element) => numbersOn(element).includes(number)).length;
      const number = numbersOn(elements[0]).find((old) => !usedNumbers.has(old) && hasIt(old) === holders.get(old).length) // nobody else has it
        ?? String(++studio.lastNumber);
      usedNumbers.add(number);
      for (const element of elements) {
        const numbers = numbersOn(element);
        if (!numbers.includes(number)) element.setAttribute("data-jarvis", [...numbers, number].join(" "));
      }
      return number;
    }
  }

  function numbersOn(element) {
    return element.getAttribute("data-jarvis")?.split(" ") ?? [];
  }

  // Like document.querySelectorAll, but it also looks inside the private areas.
  function findAll(selector) {
    try {
      return [document, ...studio.shadowRoots].flatMap((root) => [...root.querySelectorAll(selector)]);
    } catch {
      return []; // the AI wrote a selector that doesn't make sense
    }
  }

  function childrenOf(element) {
    const shadow = chrome.dom.openOrClosedShadowRoot(element);
    if (shadow) studio.shadowRoots.add(shadow);
    return [...(shadow?.children ?? []), ...element.children].filter(isVisible);
  }

  function isVisible(element) {
    if (element.matches(SKIP) || !element.checkVisibility()) return false;
    const { width, height } = element.getBoundingClientRect();
    return (width >= 4 && height >= 4) || element.children.length > 0;
  }

  // Same kind of element with the same classes = same looks.
  function groupLookAlikes(elements) {
    const groups = Map.groupBy(elements, (element) => `${element.localName} ${element.getAttribute("class")}`);
    return [...groups.values()];
  }

  function nameOf(element) {
    const classes = [...element.classList].filter((name) => /^[a-z_][\w-]*$/i.test(name)).slice(0, 6);
    const role = element.getAttribute("role");
    return element.localName + (element.id && /^[a-z][\w-]*$/i.test(element.id) ? `#${element.id}` : "")
      + classes.map((name) => `.${name}`).join("") + (role ? `(${role})` : "");
  }

  // Only words the site shows. Never what someone typed into a box.
  function ownText(element) {
    if (element.matches("input,textarea")) return element.placeholder;
    if (element.matches("img")) return element.alt.slice(0, 60);
    const text = [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join(" ");
    return text.replace(/\s+/g, " ").trim().slice(0, 60);
  }

  // Lists only what stands out, because everything we send takes the AI time to read.
  function describeLooks(style, inherited) {
    for (const color of [style.color, style.backgroundColor, style.borderTopColor]) colorsInUse.add(spellColor(color));
    const looks = {
      bg: hasColor(style.backgroundColor) && style.backgroundColor,
      "bg-image": style.backgroundImage !== "none" && style.backgroundImage.slice(0, 90),
      color: style.color !== inherited.color && style.color,
      font: style.fontFamily !== inherited.font && style.fontFamily.slice(0, 40),
      text: parseFloat(style.fontSize) >= 20 && `${style.fontSize}/${style.fontWeight}`,
      border: parseFloat(style.borderTopWidth) > 0 && hasColor(style.borderTopColor) && `${style.borderTopWidth} ${style.borderTopColor}`,
      radius: style.borderRadius !== "0px" && style.borderRadius,
      glass: style.backdropFilter !== "none" && style.backdropFilter,
      shadow: style.boxShadow !== "none" && style.boxShadow.slice(0, 70),
      layout: /flex|grid/.test(style.display) && `${style.display} gap ${style.gap}`,
      position: /fixed|sticky|absolute/.test(style.position) && style.position,
      z: style.zIndex !== "auto" && style.zIndex,
      opacity: style.opacity !== "1" && style.opacity,
      overflow: style.overflowX !== "visible" && style.overflowX,
      translate: style.translate !== "none" && style.translate,
      rotate: style.rotate !== "none" && style.rotate,
      scale: style.scale !== "none" && style.scale,
      transform: style.transform !== "none" && "yes",
      perspective: style.perspective !== "none" && style.perspective,
      animation: style.animationName !== "none" && style.animationName,
    };
    return Object.entries(looks).filter(([, value]) => value).map(([name, value]) => `${name}:${String(value).replaceAll(", ", ",")}`).join(" ");
  }

  function hasColor(color) {
    return color !== "transparent" && !/[,/] ?0\)$/.test(color);
  }

  // Many sites keep their colors in variables. Changing those restyles the whole page at once.
  // Some sites have hundreds, so this lists only the ones that show up on this page.
  function namedColors() {
    return [...document.documentElement.computedStyleMap()]
      .map(([name, [value]]) => [name, String(value).trim()])
      .filter(([name, value]) => name.startsWith("--") && !/^--(tw|jarvis)-/.test(name) && value.length < 40 && CSS.supports("color", value) && colorsInUse.has(spellColor(value)))
      .sort(([a], [b]) => a.length - b.length) // short names like --text matter more than --card-header-text-hover
      .slice(0, 40)
      .map(([name, value]) => `${name}:${value.replaceAll(", ", ",")}`)
      .join(" ");
  }

  function spellColor(color) {
    pen.fillStyle = color;
    return pen.fillStyle;
  }

  function pageBackground() {
    const colors = [document.body, document.documentElement].map((element) => getComputedStyle(element).backgroundColor);
    return colors.find(hasColor) ?? "white";
  }
})();
