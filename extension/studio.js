// The studio: turns the page into layers of lines that build a drawing, and then into the real page again.
// capture.js finds the components, draw.js draws them, and this file moves everything.
(() => {
  // Play with these numbers, save, then click the Jarvis icon again to replay. Times are in milliseconds.
  const FEEL = {
    clearTime: 230, // how fast the real page turns into lines
    liftTime: 480, // how long the layers take to come apart
    holdTime: 230, // how long they all hang in the air
    dropTime: 300, // how long one layer takes to fall
    dropGap: 195, // time between one layer landing and the next
    turnTime: 580, // how long the finished drawing takes to turn towards you
    fillTime: 800, // how long the lines take to become the real page
    tilt: 66, // how far the page leans back (degrees)
    turn: 25, // how far it turns to the side (degrees)
    gap: 0.36, // space between the layers, compared to the height of the screen
    size: 0.65, // how much of the width of the screen the layers fill
    boldness: 2.3, // how much thicker lines get while they're small and far away
  };
  const OUT = "cubic-bezier(0.16, 1, 0.3, 1)"; // starts fast, ends slow
  const IN_OUT = "cubic-bezier(0.7, 0, 0.2, 1)"; // slow, fast, slow
  const SOFT = "cubic-bezier(0.4, 0, 0.2, 1)";
  const DROP = "cubic-bezier(0.55, 0, 0.15, 1)";
  // How a real spring moves from 0 to 1. It goes a bit too far, then comes back: that's the weight you feel.
  const SPRING = "linear(0, 0.053, 0.178, 0.332, 0.488, 0.63, 0.75, 0.846, 0.917, 0.967, 1, 1.019, 1.029, 1.032, 1.03, 1.026, 1.021, 1.016, 1.012, 1.008, 1.005, 1.003, 1.001, 1, 0.999, 0.999, 1)";

  // This file runs on every click, but the studio should only be set up once per page.
  const studio = (globalThis.jarvis ??= { isOpen: false });
  const wasOpen = studio.isOpen;
  if (!wasOpen) stayOnThisPage();
  studio.isOpen = true;
  studio.play = play;
  return wasOpen;

  async function play() {
    const filling = Promise.withResolvers();
    studio.filling = filling.promise; // tells background.js when the orb can come in
    let drawing;
    try {
      const page = studio.findComponents();
      drawing = studio.drawPage(page);
      const isCalm = matchMedia("(prefers-reduced-motion: reduce)").matches; // movement makes some people dizzy
      const { fillAt, isDone } = isCalm ? showCalmly(drawing) : build(page, drawing);
      setTimeout(filling.resolve, fillAt);
      await isDone;
    } catch (error) {
      console.warn("Jarvis couldn't play the opening:", error); // it's only a show, so the studio opens anyway
    } finally {
      filling.resolve();
      drawing?.stop();
    }
  }

  // Without movement: the drawing fades in over the page, stays for a moment, and fades out.
  function showCalmly({ host, room, shade, sheets }) {
    for (const element of [room, shade, ...sheets.flatMap(({ id, pane, label }) => (id === "background" ? [label] : [pane, label]))]) element.style.display = "none";
    const { finished } = host.animate({ opacity: [0, 1, 1, 0], offset: [0, 0.15, 0.7, 1] }, 1500);
    return { fillAt: 1050, isDone: finished };
  }

  // ---------- The show ----------

  function build({ pieces }, drawing) {
    const { room, scene, shade, sheets, width, height } = drawing;
    const [ground, ...layers] = sheets;

    // When everything happens, counted from the click.
    const liftAt = 60;
    const apartAt = liftAt + FEEL.liftTime;
    const landings = new Map(layers.map((sheet, index) => [sheet, apartAt + FEEL.holdTime + FEEL.dropTime + index * FEEL.dropGap]));
    const turnAt = Math.max(apartAt + FEEL.holdTime, ...landings.values()) - 70; // starts just before the last one is down
    const flatAt = turnAt + FEEL.turnTime;
    const fillAt = flatAt - 20;
    const end = fillAt + FEEL.fillTime + 40;
    const waveTime = FEEL.fillTime * 0.4; // time between the first and the last piece turning real

    // Give an element its whole path through the show: [time, look, how to get to the next look].
    const track = (element, steps) => {
      let offset = 0; // steps can't go back in time, whatever numbers you try in FEEL
      const frames = steps.map(([time, look, easing = "linear"]) => ({ ...look, easing, offset: (offset = Math.min(1, Math.max(offset, time / end))) }));
      if (frames[0].offset > 0) frames.unshift({ ...frames[0], offset: 0, easing: "linear" });
      if (frames.at(-1).offset < 1) frames.push({ ...frames.at(-1), offset: 1 });
      return element.animate(frames, { duration: end, fill: "both" });
    };

    const camera = cameraFor(sheets.length, width, height);
    const isDone = track(scene, [
      [liftAt, { transform: camera.flat }, IN_OUT],
      [apartAt, { transform: camera.lookAt(FEEL.turn) }, "cubic-bezier(0.2, 0.4, 0.6, 0.9)"], // keeps drifting, so it never freezes
      [turnAt, { transform: camera.lookAt(FEEL.turn - 6) }, IN_OUT],
      [flatAt, { transform: camera.flat }],
    ]).finished;

    // Our own room and paper cover the page as soon as it's lines, and let go when the drawing is flat again.
    const coverAt = FEEL.clearTime * 0.55;
    track(room, [[coverAt, { opacity: 0 }], [FEEL.clearTime, { opacity: 1 }], [flatAt, { opacity: 1 }], [flatAt + 1, { opacity: 0 }]]);
    track(shade, [[liftAt + 60, { opacity: 0, transform: "translateZ(-2px)" }, SPRING], [apartAt + 100, { opacity: 1, transform: "translateZ(-110px)" }],
      [turnAt, { opacity: 1, transform: "translateZ(-110px)" }, IN_OUT], [flatAt, { opacity: 0, transform: "translateZ(-2px)" }]]);
    ground.pane.style.maskImage = "linear-gradient(118deg, transparent 45%, #000 62%)"; // the paper melts away from the top left
    ground.pane.style.maskSize = "320% 320%";
    track(ground.pane, [
      [coverAt, { opacity: 0, borderRadius: "0px", maskPosition: "100% 100%" }],
      [FEEL.clearTime, { opacity: 1, borderRadius: "28px", maskPosition: "100% 100%" }],
      [flatAt - 280, { opacity: 1, borderRadius: "28px", maskPosition: "100% 100%" }],
      [flatAt - 40, { opacity: 1, borderRadius: "0px", maskPosition: "100% 100%" }],
      [flatAt - 40 + FEEL.fillTime / 2, { opacity: 1, borderRadius: "0px", maskPosition: "0% 0%" }],
    ]);

    sheets.forEach((sheet, index) => {
      const landAt = landings.get(sheet);
      if (sheet !== ground) flyAndLand(sheet, index, landAt);
      showLabel(sheet, index, landAt ? landAt - FEEL.dropTime + 40 : turnAt);
      for (const { element, width: thin } of sheet.weights) {
        const thick = `${thin * FEEL.boldness}px`;
        track(element, [[liftAt, { strokeWidth: `${thin}px` }], [liftAt + 160, { strokeWidth: thick }], [flatAt - 280, { strokeWidth: thick }], [flatAt - 120, { strokeWidth: `${thin}px` }]]);
      }
      let guideCount = 0;
      for (const line of sheet.lines) drawLine(line, landAt ?? liftAt, line.type === "guide" ? guideCount++ : 0);
    });
    for (const piece of pieces) hideAndReveal(piece);
    return { fillAt, isDone };

    function flyAndLand({ element, pane, places }, index, landAt) {
      const up = { transform: `translateZ(${camera.gap * index}px)` };
      const down = { transform: `translateZ(${index * 0.4}px)` };
      const dropAt = landAt - FEEL.dropTime;
      track(element, [[liftAt + 40, down, SPRING], [apartAt + 100 + index * 20, up], [dropAt, up, DROP], [landAt, down]]);
      pane.style.borderRadius = "28px";
      track(pane, [[liftAt + 90, { opacity: 0 }], [liftAt + 340, { opacity: 1 }], [landAt - 120, { opacity: 1 }], [landAt + 80, { opacity: 0 }]]);

      // Blue while it floats, dark ink once it's part of the drawing.
      const { ink, accent } = drawing.theme;
      for (const { svg } of places.values()) if (svg) track(svg, [[landAt - 120, { stroke: accent }], [landAt + 120, { stroke: ink }]]);
    }

    function showLabel({ label }, index, leaveAt) {
      const corner = camera.project(width, height, camera.gap * index);
      Object.assign(label.style, { left: `${corner.x + 27}px`, top: `${corner.y - 14}px` });
      if (width - corner.x < 215) return void (label.style.display = "none"); // no room for it
      const at = 300 + index * 40;
      const [away, here] = [{ opacity: 0, translate: "-24px 0" }, { opacity: 1, translate: "0 0" }];
      track(label, [[at, away, OUT], [at + 260, here], [leaveAt, here], [leaveAt + 140, { ...here, opacity: 0 }]]);
    }

    // Every line draws itself at the start, and lets go when the real thing takes its place.
    function drawLine({ element, type, piece, inkLength }, landAt, count) {
      const startAt = wave(piece) * 110;
      const realAt = fillAt + wave(piece) * waveTime;
      const isDrawn = (from, till, easing) => {
        const [hidden, shown] = type === "letters"
          ? [{ strokeDasharray: `0 ${inkLength}` }, { strokeDasharray: `${inkLength} 0` }]
          : [{ strokeDasharray: "1 2", strokeDashoffset: 1 }, { strokeDasharray: "1 2", strokeDashoffset: 0 }];
        return [[from, { ...hidden, opacity: 0 }], [from + 1, { ...hidden, opacity: 1 }, easing], [till, { ...shown, opacity: 1 }]];
      };
      const isGone = (from, till) => {
        const shown = type === "letters" ? { strokeDasharray: `${inkLength} 0` } : { strokeDasharray: "1 2", strokeDashoffset: 0 };
        return [[from, { ...shown, opacity: 1 }], [till, { ...shown, opacity: 0 }]];
      };
      if (type === "shape") track(element, [...isDrawn(startAt, startAt + 400, IN_OUT), ...isGone(realAt + 120, realAt + 400)]);
      if (type === "dashes") track(element, [...isDrawn(startAt + 90, startAt + 330, OUT), ...isGone(realAt - 40, realAt + 60)]);
      if (type === "letters") track(element, [...isDrawn(startAt, startAt + 520, "cubic-bezier(0.3, 0, 0.2, 1)"), ...isGone(realAt + 200, realAt + 380)]);
      // Guide lines and sizes come with the landing of their layer.
      if (type === "guide") track(element, [...isDrawn(landAt - 40 + count * 8, Math.min(landAt + 480 + count * 8, fillAt + 50), OUT), ...isGone(fillAt + 60, fillAt + 480)]);
      if (type === "size") track(element, [[landAt + 90, { opacity: 0 }], [landAt + 250, { opacity: 1 }], [fillAt, { opacity: 1 }], [fillAt + 140, { opacity: 0 }]]);
    }

    // The real component: gone while its drawing plays, then it opens up out of the lines.
    // With no first or last step, it starts and ends exactly the way the website made it.
    function hideAndReveal(piece) {
      const { element, kind, name, corner, lines, card } = piece;
      const goneAt = wave(piece) * 60 + 160;
      const realAt = fillAt + wave(piece) * waveTime + (card ? 60 : 0);
      const isWords = corner === null && kind === "piece" && lines.length > 0 && lines.length < 60 && !element.matches("tr") && getComputedStyle(element).clipPath === "none";
      if (!isWords) {
        const total = realAt + 330;
        return void element.animate([{ opacity: 0, offset: goneAt / total }, { opacity: 0, offset: (realAt - 30) / total, easing: SOFT }], total);
      }
      const isTitle = name === "Heading";
      const { open, shut, risen } = shutters(piece);
      const total = realAt + (isTitle ? 480 : 420);
      element.animate([
        { clipPath: open, easing: SOFT },
        { clipPath: shut, offset: goneAt / total, easing: "step-start" },
        { clipPath: isTitle ? risen : shut, offset: realAt / total, easing: isTitle ? IN_OUT : OUT },
        { clipPath: open },
      ], total);
    }
  }

  // ---------- Looking at the layers ----------

  // Works out where to stand, so that all the layers fit on any screen.
  function cameraFor(count, width, height) {
    const gap = height * FEEL.gap;
    const [lean, side] = [FEEL.tilt, FEEL.turn - 4].map((degrees) => (degrees * Math.PI) / 180);
    const wide = width * Math.cos(side) + height * Math.sin(side);
    const tall = (width * Math.sin(side) + height * Math.cos(side)) * Math.cos(lean) + (count - 1) * gap * Math.sin(lean);
    const zoom = Math.min((width * FEEL.size) / wide, (height * 0.92) / tall);
    const view = (x, tilt, turn, scale, z) => `perspective(${width * 2.9}px) translate3d(${x}px, 0, 0) rotateX(${tilt}deg) rotateZ(${turn}deg) scale3d(${scale}, ${scale}, ${scale}) translateZ(${z}px)`;
    const lookAt = (turn) => view(-width * 0.076, FEEL.tilt, -turn, zoom, (-(count - 1) * gap) / 2);
    const middle = new DOMMatrix(lookAt(FEEL.turn - 3));
    return {
      gap, lookAt,
      flat: view(0, 0, 0, 1, 0),
      // Where a spot on a layer ends up on the screen.
      project(x, y, z) {
        const spot = middle.transformPoint(new DOMPoint(x - width / 2, y - height / 2, z));
        return { x: spot.x / spot.w + width / 2, y: spot.y / spot.w + height / 2 };
      },
    };
  }

  // From 0 to 1: pieces nearer the top-left go first, so it sweeps across the page.
  function wave({ box }) {
    return Math.min(1, Math.max(0, (box.left / innerWidth) * 0.5 + (box.top / innerHeight) * 0.5));
  }

  // Every row of words gets a shutter of its own. Shut, it's as thin as the dashes that were drawn there.
  function shutters({ element, place, lines }) {
    const zoom = place.width / (element.offsetWidth || place.width);
    const [left, right] = [-40, place.width / zoom + 40].map(Math.round);
    const rows = lines.map(({ top, bottom }) => ({ top: (top - place.top) / zoom, bottom: (bottom - place.top) / zoom }));
    const edges = [-40, ...rows.slice(1).map(({ top }, index) => (rows[index].bottom + top) / 2), place.height / zoom + 40];
    const draw = (edgesOf) => `path("${rows.map((row, index) => {
      const [top, bottom] = edgesOf(row, edges[index], edges[index + 1]).map((number) => number.toFixed(1));
      return `M${left} ${top}H${right}V${bottom}H${left}Z`;
    }).join("")}")`;
    return {
      open: draw((row, top, bottom) => [top, bottom]),
      shut: draw((row) => [(row.top + row.bottom) / 2, (row.top + row.bottom) / 2]),
      risen: draw((row, top, bottom) => [bottom, bottom]),
    };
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
})();
