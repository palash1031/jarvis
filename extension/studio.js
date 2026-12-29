// The show: rebuild the page from its pieces, letting each one settle into place.

// Play with these numbers, then refresh the studio tab to replay.
const FEEL = {
  settleTime: 620, // how long one piece takes to land (milliseconds)
  spread: 750, // time between the first and last piece starting
  headStart: 220, // how long sections get before the small pieces follow
  startScale: 1.22, // how close to you pieces start (1 = no change)
  startLift: 46, // how far above their spot they start (pixels)
  easing: "cubic-bezier(0.2, 1.25, 0.35, 1)", // above 1 = a small bounce as it lands
};

const stage = document.querySelector("#stage");
const copyFrame = document.querySelector("#copy");
const show = document.querySelector("#show");
const movingLayer = document.querySelector("#moving");
const pinnedLayer = document.querySelector("#pinned");
const note = document.querySelector("#note");
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

const { capture } = await chrome.storage.session.get("capture");
if (capture) await openWebsite(capture);

// The whole story, in order.
async function openWebsite({ id, screenshot, page }) {
  await setUpStage(screenshot, page);
  const scrolling = scrollDuringShow(page);

  let copyIsReady = false;
  const loadingCopy = loadCopy(id, page).then((worked) => {
    copyIsReady = worked;
    if (worked) scrolling.includeCopy();
    return worked;
  });

  if (!reduceMotion) await settle(page);
  if (!copyIsReady) await fade(".backdrop", 0, 1); // the copy is late, so show the picture for now

  if (await loadingCopy) {
    await finishLoading();
    await fade("#show", 1, 0);
    show.remove();
    await scrolling.handOver();
    keepFittingWindow(page);
  } else {
    scrolling.cancel();
    showNote("This is only a picture. Jarvis couldn't copy this page.");
  }
}

async function setUpStage(screenshot, page) {
  document.title = `${page.title} · Jarvis`;

  // Turn the screenshot into a short link that every piece can share.
  const blob = await (await fetch(screenshot)).blob();
  const link = URL.createObjectURL(blob);
  const image = new Image();
  image.src = link;
  await image.decode(); // wait until it's ready, so nothing flashes

  stage.style.setProperty("--shot", `url(${link})`);
  stage.style.width = `${page.width}px`;
  stage.style.height = `${page.height}px`;
  stage.style.transform = `scale(${innerWidth / page.width})`;

  // Give the pinned layer only its own areas, and cut those areas out of the moving layer.
  const pinnedAreas = page.components.filter((component) => component.pinned && component.parent === -1).map(outlineOf).join(" ");
  movingLayer.style.clipPath = `path(evenodd, "M-9999 -9999H19999V19999H-9999Z ${pinnedAreas}")`;
  for (const background of pinnedLayer.children) background.style.clipPath = `path("${pinnedAreas || "M0 0"}")`;
}

// ---------- Scrolling while the pieces settle ----------

// The studio reads the scroll itself and moves two things by the same amount:
// the layer of settling pieces, and the real copy underneath it.
function scrollDuringShow(page) {
  const highest = -page.scrollY;
  const lowest = Math.max(highest, page.fullHeight - page.height - page.scrollY);
  let wanted = 0; // how far you've scrolled since the studio opened
  let lastScroll = -Infinity;
  let copyIsIn = false;

  function onWheel(event) {
    if (event.ctrlKey) return; // pinching to zoom also arrives as a "wheel" event
    const unit = [1, 16, page.height][event.deltaMode]; // some mice count in lines or pages
    wanted = Math.min(lowest, Math.max(highest, wanted + (event.deltaY * unit * page.width) / innerWidth));
    lastScroll = performance.now();
    move();
  }

  function move() {
    let moved = Math.round(wanted);
    if (copyIsIn) {
      const copy = copyFrame.contentWindow;
      copy.scrollTo({ left: page.scrollX, top: page.scrollY + moved, behavior: "instant" });
      moved = copy.scrollY - page.scrollY; // trust where the copy really ended up
    }
    movingLayer.style.transform = `translateY(${-moved}px)`;
  }

  function cancel() {
    removeEventListener("wheel", onWheel);
    movingLayer.style.transform = "none";
  }

  addEventListener("wheel", onWheel, { passive: true });
  return {
    includeCopy() {
      copyIsIn = true;
      move();
      copyFrame.style.opacity = 1;
    },
    // Let the copy scroll by itself, but never in the middle of a swipe.
    async handOver() {
      while (performance.now() - lastScroll < 150) await wait(30);
      removeEventListener("wheel", onWheel);
      copyFrame.style.pointerEvents = "auto";
      copyFrame.contentWindow.focus(); // so the arrow keys work right away
    },
    cancel,
  };
}

// ---------- The real copy ----------

// Put the real page in the frame under the show. Answers true once it looks right.
async function loadCopy(id, page) {
  const copy = await waitForCopy(id);
  if (copy.failed) return false;

  copyFrame.style.colorScheme = copy.colorScheme;
  copyFrame.srcdoc = copy.html;
  await untilStyled();

  const website = copyFrame.contentDocument;
  await Promise.race([website.fonts.ready, wait(2000)]);
  keepLinksInside(website);

  // Opening animations already played on the real site, so skip to how they ended.
  for (const animation of website.getAnimations()) {
    const endsByItself = Number.isFinite(animation.effect?.getComputedTiming().endTime);
    if (endsByItself && animation.playState !== "paused") animation.finish();
  }

  // Put every scrolled panel inside the page back where it was.
  for (const element of website.querySelectorAll("[data-jarvis-scroll]")) {
    const [left, top] = element.dataset.jarvisScroll.split(",").map(Number);
    if (element !== website.scrollingElement) element.scrollTo({ left, top, behavior: "instant" });
  }
  return true;
}

// The copy may arrive before or after the studio starts looking for it.
function waitForCopy(id) {
  return new Promise((resolve) => {
    const check = (copy) => copy?.id === id && resolve(copy);
    chrome.storage.session.onChanged.addListener((changes) => check(changes.copy?.newValue));
    chrome.storage.session.get("copy").then(({ copy }) => check(copy));
  });
}

// Wait for the page's styles, but not for every image. Gives up waiting after 8 seconds.
async function untilStyled() {
  const deadline = performance.now() + 8000;
  while (performance.now() < deadline) {
    const website = copyFrame.contentDocument;
    if (website.URL === "about:srcdoc" && website.readyState !== "loading") {
      const styles = [...website.querySelectorAll("link[rel~=stylesheet]")]
        .filter((link) => !link.media || matchMedia(link.media).matches);
      if (website.readyState === "complete" || styles.every((link) => link.sheet)) return;
    }
    await wait(20);
  }
}

// Give the remaining images a moment, so nothing pops in after the show ends.
async function finishLoading() {
  const deadline = performance.now() + 3000;
  while (copyFrame.contentDocument.readyState !== "complete" && performance.now() < deadline) await wait(20);
}

// Links shouldn't leave the studio. Links to a spot on the same page still scroll there.
function keepLinksInside(website) {
  website.addEventListener("click", (event) => {
    const link = event.target.closest("a, area");
    if (!link) return;
    event.preventDefault();
    const spot = link.getAttribute("href")?.match(/^#(.+)/)?.[1];
    if (spot) website.getElementById(decodeURIComponent(spot))?.scrollIntoView();
  });
  website.addEventListener("submit", (event) => event.preventDefault());
}

// From here on it's a real page, so let it adapt when the window changes size.
function keepFittingWindow(page) {
  const scale = innerWidth / page.width;
  const fit = () => {
    stage.style.width = `${innerWidth / scale}px`;
    stage.style.height = `${innerHeight / scale}px`;
  };
  addEventListener("resize", fit);
  fit();
}

// ---------- The settling animation ----------

function settle(page) {
  return Promise.all(page.components.map((component, index) => {
    const children = page.components.filter((other) => other.parent === index);
    return land(component, children, page);
  }));
}

function land(component, children, page) {
  const isSection = children.length > 0;
  const layer = component.pinned ? pinnedLayer : movingLayer;

  // Pieces nearer the top-left start sooner, so it sweeps across the page.
  const distance = (component.x / page.width) * 0.35 + (component.y / page.height) * 0.65;
  const delay = distance * FEEL.spread + (isSection ? 0 : FEEL.headStart);

  // Sections are big, so they move much less than small pieces do.
  const strength = isSection ? 0.2 : 1;
  const lift = FEEL.startLift * strength;
  const scale = 1 + (FEEL.startScale - 1) * strength;

  const piece = addBox(layer, "piece", component);
  piece.style.backgroundSize = `${page.width}px ${page.height}px`;
  piece.style.backgroundPosition = `${-component.x}px ${-component.y}px`;
  if (isSection) piece.style.clipPath = cutHoles(component, children);

  piece.animate({ opacity: [0, 1] }, { duration: FEEL.settleTime * 0.4, delay, fill: "forwards" });
  piece.animate(
    { transform: [`translateY(${-lift}px) scale(${scale})`, "none"] },
    { duration: FEEL.settleTime, delay, easing: FEEL.easing, fill: "backwards" },
  );

  const outline = addBox(layer, isSection ? "outline section" : "outline", component);
  return outline.animate(
    { opacity: [0, 1, 1, 0], offset: [0, 0.15, 0.6, 1] },
    { duration: FEEL.settleTime * 1.6, delay },
  ).finished;
}

// Leave an empty slot in a section for each piece that will land inside it.
function cutHoles(section, children) {
  const holes = children.map((child) => outlineOf({ ...child, x: child.x - section.x, y: child.y - section.y }));
  return `path(evenodd, "M0 0H${section.width}V${section.height}H0Z ${holes.join(" ")}")`;
}

// A rectangle, written the way CSS paths want it: start here, go right, down, left, close.
function outlineOf({ x, y, width, height }) {
  return `M${x} ${y}h${width}v${height}h${-width}z`;
}

function addBox(layer, className, { x, y, width, height }) {
  const box = document.createElement("div");
  box.className = className;
  Object.assign(box.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
  layer.append(box);
  return box;
}

// ---------- Small helpers ----------

function fade(selector, from, to) {
  const timing = { duration: reduceMotion ? 0 : 300, fill: "forwards" };
  return Promise.all([...document.querySelectorAll(selector)]
    .map((element) => element.animate({ opacity: [from, to] }, timing).finished));
}

function showNote(message) {
  note.textContent = message;
  note.hidden = false;
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
