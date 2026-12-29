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
const backdrop = document.querySelector("#backdrop");

const { capture } = await chrome.storage.session.get("capture");
if (capture) {
  await setUpStage(capture);
  await settle(capture.page);
}

async function setUpStage({ screenshot, page }) {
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
}

async function settle(page) {
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (!reduceMotion) {
    const landings = page.components.map((component, index) => {
      const children = page.components.filter((other) => other.parent === index);
      return land(component, children, page);
    });
    await Promise.all(landings);
  }

  // Everything has landed: bring in the full page, so it matches the original exactly.
  await backdrop.animate({ opacity: [0, 1] }, { duration: reduceMotion ? 0 : 320, fill: "forwards" }).finished;
  document.querySelectorAll(".piece, .outline").forEach((box) => box.remove());
}

function land(component, children, page) {
  const isSection = children.length > 0;

  // Pieces nearer the top-left start sooner, so it sweeps across the page.
  const distance = (component.x / page.width) * 0.35 + (component.y / page.height) * 0.65;
  const delay = distance * FEEL.spread + (isSection ? 0 : FEEL.headStart);

  // Sections are big, so they move much less than small pieces do.
  const strength = isSection ? 0.2 : 1;
  const lift = FEEL.startLift * strength;
  const scale = 1 + (FEEL.startScale - 1) * strength;

  const piece = addBox("piece", component);
  piece.style.backgroundSize = `${page.width}px ${page.height}px`;
  piece.style.backgroundPosition = `${-component.x}px ${-component.y}px`;
  if (isSection) piece.style.clipPath = cutHoles(component, children);

  piece.animate({ opacity: [0, 1] }, { duration: FEEL.settleTime * 0.4, delay, fill: "forwards" });
  piece.animate(
    { transform: [`translateY(${-lift}px) scale(${scale})`, "none"] },
    { duration: FEEL.settleTime, delay, easing: FEEL.easing, fill: "backwards" },
  );

  const outline = addBox(isSection ? "outline section" : "outline", component);
  return outline.animate(
    { opacity: [0, 1, 1, 0], offset: [0, 0.15, 0.6, 1] },
    { duration: FEEL.settleTime * 1.6, delay },
  ).finished;
}

// Leave an empty slot in a section for each piece that will land inside it.
function cutHoles(section, children) {
  const holes = children.map((child) =>
    `M${child.x - section.x} ${child.y - section.y}h${child.width}v${child.height}h${-child.width}z`);
  return `path(evenodd, "M0 0H${section.width}V${section.height}H0Z ${holes.join(" ")}")`;
}

function addBox(className, { x, y, width, height }) {
  const box = document.createElement("div");
  box.className = className;
  Object.assign(box.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
  stage.append(box);
  return box;
}
