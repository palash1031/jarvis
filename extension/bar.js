// The bar: the dark pill at the bottom. It shows what Jarvis hears and says, lets you type
// instead of talk, and draws the boxes around whatever is about to change.
(() => {
  const studio = (globalThis.jarvis ??= { isOpen: false });
  if (studio.bar) return; // already set up on this page

  const STYLES = `
    * { box-sizing: border-box; margin: 0; }
    .bar {
      --spring: cubic-bezier(0.3, 1.35, 0.4, 1);
      position: absolute; left: 50%; bottom: 28px; translate: -50% 0; pointer-events: auto; cursor: text;
      display: flex; align-items: center; gap: 12px; padding: 11px 11px 11px 14px; border-radius: 28px;
      color: #f5f5f7; font: 500 16px/22px -apple-system, "SF Pro Text", "Inter", system-ui, sans-serif; letter-spacing: -0.01em;
      background: rgb(22 22 26 / 0.78); backdrop-filter: blur(28px) saturate(1.8);
      box-shadow: inset 0 0 0 0.5px rgb(255 255 255 / 0.2), 0 0 0 0.5px rgb(0 0 0 / 0.5), 0 18px 50px rgb(0 0 0 / 0.35);
      animation: arrive 600ms var(--spring) backwards;
    }
    @keyframes arrive { from { opacity: 0; translate: -50% 40px; scale: 0.9; } }

    .orb { --loudness: 0; flex: none; width: 24px; height: 24px; border-radius: 50%; overflow: hidden; scale: calc(1 + var(--loudness) * 0.45);
      transition: scale 90ms ease-out, opacity 300ms, filter 300ms; box-shadow: 0 0 calc(6px + var(--loudness) * 22px) rgb(74 163 255 / 0.75); }
    .orb::before { content: ""; display: block; width: 100%; height: 100%; filter: blur(3px); scale: 1.35;
      background: conic-gradient(#4aa3ff, #a78bfa, #f0abfc, #67e8f9, #4aa3ff); animation: spin 7s linear infinite; }
    .thinking .orb::before { animation-duration: 0.9s; }
    .deaf .orb { filter: grayscale(1); opacity: 0.45; }
    @keyframes spin { to { rotate: 360deg; } }

    .words { position: relative; overflow: hidden; width: 0; height: 22px; transition: width 380ms var(--spring), height 380ms var(--spring); }
    .hearing .words { transition: width 140ms ease-out, height 140ms ease-out; } /* keep up with you */
    p { position: absolute; left: 0; bottom: 0; width: max-content; max-width: min(520px, 100vw - 236px); overflow-wrap: anywhere; }
    p.new { animation: appear 320ms ease-out; }
    @keyframes appear { from { opacity: 0; filter: blur(6px); translate: 0 6px; } }
    .idle p { color: rgb(255 255 255 / 0.55); }
    .thinking p { color: transparent; background: linear-gradient(100deg, rgb(255 255 255 / 0.5) 40%, #fff 50%, rgb(255 255 255 / 0.5) 60%) 0 0 / 250% 100%;
      background-clip: text; animation: shimmer 1.3s linear infinite; }
    @keyframes shimmer { from { background-position: 100% 0; } to { background-position: 0 0; } }

    /* Three dots that breathe while you go "uhhh", so you can tell he's still with you. */
    .dots { display: flex; gap: 4px; width: 0; margin-left: -12px; opacity: 0; transition: width 300ms var(--spring), margin 300ms var(--spring), opacity 200ms; }
    .dots i { flex: none; width: 5px; height: 5px; border-radius: 50%; background: currentColor; animation: breathe 1.1s ease-in-out infinite; }
    .dots i:nth-child(2) { animation-delay: 0.16s; }
    .dots i:nth-child(3) { animation-delay: 0.32s; }
    @keyframes breathe { 0%, 70%, 100% { opacity: 0.35; } 35% { opacity: 1; translate: 0 -2px; } }
    .hesitating .dots { width: 23px; margin-left: 0; opacity: 1; }
    .hesitating.idle .words { width: 0 !important; margin-right: -12px; } /* the hint makes room for them */
    .typing .dots { display: none; }
    .visiting { pointer-events: none; padding-right: 20px; } /* there's no studio yet, so nothing to type or switch */
    .visiting button { display: none; }

    input { display: none; width: 340px; max-width: calc(100vw - 236px); height: 22px; padding: 0; border: 0; outline: 0; background: none; color: inherit; font: inherit; letter-spacing: inherit; }
    input::placeholder { color: rgb(255 255 255 / 0.45); }
    .typing input { display: block; }
    .typing .words { display: none; }

    button { flex: none; display: grid; place-items: center; width: 34px; height: 34px; padding: 0; border: 0; border-radius: 50%; cursor: pointer;
      color: inherit; background: rgb(255 255 255 / 0.1); transition: background 150ms; }
    button:hover { background: rgb(255 255 255 / 0.2); }
    button:focus-visible { outline: 2px solid #4aa3ff; outline-offset: 2px; }
    button::before { content: ""; width: 18px; height: 18px; background: currentColor; mask: var(--icon) center / contain no-repeat; }
    .bolt { margin-right: -6px; transition: background 250ms, box-shadow 250ms, scale 350ms var(--spring); }
    .bolt:active { scale: 0.85; }
    .fast .bolt { color: #1c1600; background: #ffd60a; box-shadow: 0 0 18px rgb(255 214 10 / 0.5); } /* lit up, so you never forget it's on */

    .share { margin-right: -6px; }
    .menu { position: absolute; left: 50%; translate: -50% 0; pointer-events: auto; display: grid; width: min(330px, 100vw - 32px); padding: 6px; border-radius: 22px;
      color: #f5f5f7; font: 500 15px/20px -apple-system, "SF Pro Text", "Inter", system-ui, sans-serif; letter-spacing: -0.01em;
      background: rgb(22 22 26 / 0.86); backdrop-filter: blur(28px) saturate(1.8);
      box-shadow: inset 0 0 0 0.5px rgb(255 255 255 / 0.2), 0 0 0 0.5px rgb(0 0 0 / 0.5), 0 18px 50px rgb(0 0 0 / 0.35);
      transform-origin: 50% 100%; animation: open 260ms cubic-bezier(0.3, 1.35, 0.4, 1) backwards; }
    @keyframes open { from { opacity: 0; scale: 0.94; translate: -50% 8px; } }
    .menu button { display: block; place-items: normal; width: auto; height: auto; padding: 10px 12px; border-radius: 16px; background: none; font: inherit; letter-spacing: inherit; text-align: left; }
    .menu button::before { display: none; }
    .menu button:hover { background: rgb(255 255 255 / 0.12); }
    .menu span { display: block; color: rgb(255 255 255 / 0.6); font-size: 13px; line-height: 18px; }

    .lock { position: absolute; left: 0; top: 0; border: 1.5px solid #4aa3ff; background: rgb(74 163 255 / 0.12); }

    @media (prefers-reduced-motion: reduce) { *, *::before { animation: none !important; transition: none !important; } }
  `;
  const drawIcon = (shapes) => `url('data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${shapes}</svg>`)}')`;
  const MICROPHONE = '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>';
  const SHARE = '<path d="M12 15V3.5M7.5 8L12 3.5 16.5 8M5 12.5V19a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-6.5"/>';
  const BOLT = '<path fill="black" d="M13 3L5 14h6l-1 7 8-11h-6z"/>';

  const host = document.createElement("jarvis-layer");
  host.style.cssText = ["all: initial", "position: fixed", "inset: 0", "pointer-events: none", "overflow: clip", "z-index: 2147483647"]
    .map((rule) => `${rule} !important`).join(";");
  const root = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(STYLES);
  root.adoptedStyleSheets = [sheet];

  const locks = make("div", root);
  const bar = make("div", root, { className: `bar idle${studio.isOpen ? "" : " visiting"}`, role: "region", ariaLabel: "Jarvis" });
  const orb = make("div", bar, { className: "orb" });
  const words = make("div", bar, { className: "words", ariaLive: "polite" });
  const text = make("p", words);
  const dots = make("div", bar, { className: "dots", ariaHidden: "true" });
  for (let i = 0; i < 3; i++) make("i", dots);
  const input = make("input", bar, { placeholder: "Type a change", ariaLabel: "Type a change" });
  const bolt = make("button", bar, { type: "button", className: "bolt", ariaLabel: "Fast mode", title: "Fast mode: quicker answers, double the price" });
  bolt.style.setProperty("--icon", drawIcon(BOLT));
  bolt.addEventListener("mousedown", (event) => event.preventDefault()); // so it doesn't wipe what you're typing
  const share = make("button", bar, { type: "button", className: "share", ariaLabel: "Share", title: "Share what you made" });
  share.style.setProperty("--icon", drawIcon(SHARE));
  const microphone = make("button", bar, { type: "button" });
  document.documentElement.append(host);

  let mood = "idle";
  let whenTextIsClicked;
  let unlock = () => {};

  studio.bar = {
    say, lockOn, visit, askHowToShare,
    get isAsking() { return menu !== undefined; },
    // Go back to the hint, unless something newer is showing by now.
    fade: (hint, message) => mood === "answer" && text.textContent === message && say(hint, "idle"),
    letGo: () => unlock(),
    // talk.js fills these in.
    onType() {}, onTyping() {}, onMicrophone() {}, onShare() {},
    set loudness(value) { orb.style.setProperty("--loudness", value.toFixed(2)); },
    set isHesitating(value) { bar.classList.toggle("hesitating", value); },
    set isDeaf(value) {
      bar.classList.toggle("deaf", value);
      microphone.ariaLabel = value ? "Turn the microphone on" : "Turn the microphone off";
      microphone.style.setProperty("--icon", drawIcon(value ? `${MICROPHONE}<path d="M4 4l16 16"/>` : MICROPHONE));
      if (value) this.loudness = 0;
      if (value) this.isHesitating = false;
    },
    // Fast mode costs double, so it starts off every time you open a studio.
    get isFast() { return bar.classList.contains("fast"); },
    set isFast(value) {
      bar.classList.toggle("fast", value);
      bolt.ariaPressed = value;
    },
  };
  studio.bar.isDeaf = true;
  bar.classList.remove("deaf"); // the orb arrives in color. talk.js turns it gray if the microphone is off.
  studio.bar.isFast = false;

  // `newMood`: "idle" is a dim hint, "hearing" is your words, "thinking" shimmers, "answer" is Jarvis.
  function say(message, newMood, onClick) {
    if (newMood === "thinking") closeMenu();
    const isSwitching = newMood !== mood && !(mood === "hearing" && newMood === "thinking");
    bar.classList.remove(mood);
    bar.classList.add((mood = newMood));
    bar.classList.toggle("visiting", !studio.isOpen);
    whenTextIsClicked = onClick;
    text.textContent = message;
    text.classList.toggle("new", isSwitching);
    words.style.width = `${text.offsetWidth + 1}px`; // its real size, even while the bar is still growing in
    words.style.height = `${Math.min(66, text.offsetHeight)}px`; // three lines at most, newest at the bottom
  }

  // ---------- When you call him on a page that isn't a studio yet ----------

  let visiting; // the next thing to do during a visit
  function visit(said, wantsStudio, time) {
    if (studio.isOpen) return;
    clearTimeout(visiting);
    const hint = 'Say "pull this in", or what to change';
    if (wantsStudio) return say("Pulling it in", "thinking");
    say(said || hint, said ? "hearing" : "idle");
    visiting = setTimeout(() => {
      if (!studio.isOpen) say(hint, "idle"); // he heard you, but it wasn't something he can do
      visiting = setTimeout(leave, time - 2000);
    }, 2000);
  }

  async function leave() {
    if (studio.isOpen) return; // it became a studio, so he stays
    studio.bar = undefined;
    await bar.animate({ opacity: 0, translate: "-50% 40px", scale: 0.9 }, { duration: 280, easing: "ease-in", fill: "forwards" }).finished;
    host.remove();
  }

  // ---------- Choosing how to share ----------

  const WHICH = "The design, or a handoff?";
  let menu;
  function askHowToShare(hint) {
    closeMenu();
    say(WHICH, "answer");
    menu = make("div", root, { className: "menu", role: "group", ariaLabel: "Share" });
    menu.hint = hint;
    menu.style.bottom = `${innerHeight - bar.getBoundingClientRect().top + 10}px`;
    for (const [kind, title, about] of [
      ["design", "The design", "A page anyone can open, with before and after"],
      ["handoff", "A handoff for Claude Code", "Tells it how to build this into the real site"],
    ]) {
      const choice = make("button", menu, { type: "button", textContent: title });
      make("span", choice, { textContent: about });
      choice.addEventListener("click", () => studio.bar.onShare(kind));
    }
    menu.firstChild.focus({ focusVisible: false });
  }

  function closeMenu() {
    if (!menu) return;
    const { hint } = menu;
    menu.remove();
    menu = undefined;
    studio.bar.fade(hint, WHICH);
  }

  addEventListener("pointerdown", (event) => event.composedPath().includes(host) || closeMenu(), { capture: true });
  root.addEventListener("keydown", (event) => event.key === "Escape" && closeMenu());

  // ---------- Typing ----------

  bar.addEventListener("click", (event) => {
    if (event.target === share) return menu ? closeMenu() : studio.bar.onShare("ask");
    closeMenu();
    if (event.target === microphone) return studio.bar.onMicrophone();
    if (event.target === bolt) return void (studio.bar.isFast = !studio.bar.isFast);
    if (whenTextIsClicked) return whenTextIsClicked();
    bar.classList.add("typing");
    input.focus();
    studio.bar.onTyping(true);
  });
  input.addEventListener("blur", stopTyping);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") input.blur();
    if (event.key !== "Enter" || event.isComposing || !input.value.trim()) return;
    const typed = input.value.trim();
    input.blur();
    studio.bar.onType(typed);
  });
  // Don't let the website react to your typing as if it were a keyboard shortcut.
  for (const type of ["keydown", "keyup", "keypress", "input", "paste"]) root.addEventListener(type, (event) => event.stopPropagation());

  function stopTyping() {
    bar.classList.remove("typing");
    input.value = "";
    studio.bar.onTyping(false);
  }

  // ---------- The boxes that lock on to what's about to change ----------

  function lockOn(selector) {
    unlock();
    const targets = studio.findAll(selector).filter(isOnScreen).slice(0, 40);
    const boxes = targets.map((target, index) => {
      const box = make("div", locks, { className: "lock" });
      box.style.borderRadius = getComputedStyle(target).borderRadius;
      box.animate({ opacity: [0, 1], scale: [1.35, 1] }, { duration: 420, delay: index * 25, easing: "cubic-bezier(0.2, 1.25, 0.35, 1)", fill: "backwards" });
      return box;
    });

    // Follow the elements, because the page can scroll or move while the box is up.
    let isFollowing = true;
    (function follow() {
      if (!isFollowing) return;
      targets.forEach((target, index) => {
        const { x, y, width, height } = target.getBoundingClientRect();
        Object.assign(boxes[index].style, { translate: `${x - 4}px ${y - 4}px`, width: `${width + 8}px`, height: `${height + 8}px` });
      });
      requestAnimationFrame(follow);
    })();

    unlock = async () => {
      unlock = () => {};
      await Promise.all(boxes.map((box) => box.animate({ opacity: 0 }, { duration: 450, fill: "forwards" }).finished));
      isFollowing = false;
      for (const box of boxes) box.remove();
    };
  }

  function isOnScreen(element) {
    const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
    return width >= 8 && height >= 8 && right > 0 && bottom > 0 && left < innerWidth && top < innerHeight;
  }

  function make(tag, parent, settings = {}) {
    const element = Object.assign(document.createElement(tag), settings);
    parent.append(element);
    return element;
  }
})();
