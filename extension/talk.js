// The conversation: decides when you've finished talking, asks the brain, and shows the answer.
(() => {
  const studio = globalThis.jarvis;
  if (studio.isTalking) return; // already set up on this page
  studio.isTalking = true;
  const { bar, changes } = studio;

  // Play with these to change how patient Jarvis is (milliseconds).
  const PATIENCE = {
    thinkAfter: 450, // quiet time before he starts thinking. If you go on, he forgets it and starts over.
    oneWord: 1000, // the same, when you've only said one word, because there's usually more coming
    showAfter: 1000, // quiet time before he may change anything you can see
    unfinished: 4000, // how long he waits when it sounds like you're mid-sentence
  };
  // After each change Jarvis looks at the result and fixes it if it came out wrong.
  // It costs one more request each time, so set this to false to save money.
  const LOOKS_TWICE = true;

  const HINT = "Tell me what to change";
  // Notes Jarvis gets from us instead of from you.
  const FIX = "That didn't work.";
  const LOOK = "This is how it came out. Check your work.";

  const turns = []; // the conversation so far, so "make it slower" makes sense
  let heardCount = 0; // how many words the microphone has heard in total
  let answeredCount = 0; // how many of those Jarvis has already dealt with
  let words = ""; // what you've said since then
  let lastHeardAt = 0;
  let picture; // what the screen looked like when you started talking
  let thought; // the answer Jarvis is working on right now
  let timer; // the next thing to do once it's been quiet long enough

  // ---------- 1. Hearing ----------

  function hear(transcript) {
    const all = transcript.split(/\s+/).filter(Boolean);
    heardCount = all.length;
    const fresh = all.slice(answeredCount).join(" ");
    if (simplify(fresh) === simplify(words)) return; // the same words again, now with punctuation
    words = fresh;
    if (!words) return;

    lastHeardAt = performance.now();
    if (thought && !thought.isShowing) thought.cancel(); // you weren't done, so he forgets that answer
    bar.say(words, "hearing");
    if (!picture || performance.now() - picture.takenAt > 4000) takePicture();
    waitThen(answer, words.includes(" ") ? PATIENCE.thinkAfter : PATIENCE.oneWord);
  }

  const simplify = (text) => text.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "");

  function waitThen(action, time) {
    clearTimeout(timer);
    timer = setTimeout(action, time);
  }

  // ---------- 2. Thinking ----------

  async function answer(note = "") {
    clearTimeout(timer);
    if (thought?.isShowing) return waitThen(() => answer(note), 150); // let the last change land first
    if (/^(undo( that| it)?|go back|take (that|it) back)$/.test(simplify(words).trim())) return undo();

    const mine = (thought = { isShowing: false, note, cancel: () => forget(mine) });
    if (note !== LOOK) bar.say(words || "Fixing that", "thinking"); // the second look happens quietly
    if (!picture) takePicture();
    const image = await picture.image;
    if (thought !== mine) return;

    mine.turn = { words, note, page: studio.describe(), live: changes.names() };
    mine.phone = chrome.runtime.connect({ name: "brain" });
    mine.phone.onMessage.addListener(({ text, isDone }) => {
      Object.assign(mine, { text, isDone });
      consider(mine);
    });
    mine.phone.postMessage({ turns: [...turns, mine.turn], picture: image });
  }

  function forget(mine) {
    mine.phone?.disconnect();
    if (thought === mine) thought = undefined;
  }

  // Runs every time a bit more of the answer arrives.
  function consider(mine) {
    if (thought !== mine) return;
    const reply = readReply(mine.text);

    if (mine.note === LOOK && (reply.error || reply.turn === "ignore")) return forget(mine); // it looks fine
    if (reply.error) {
      if (mine.isShowing) for (const { name, isComplete } of reply.changes) if (!isComplete) changes.remove(name);
      bar.letGo();
      forget(mine);
      moveOn();
      return bar.say(reply.error, "answer");
    }
    if (reply.turn === "unfinished") {
      forget(mine);
      bar.say(words, "hearing");
      return waitThen(() => answer("They've stopped talking, so this is all you'll get. Answer it now."), PATIENCE.unfinished);
    }
    if (reply.turn === "ignore") {
      forget(mine);
      moveOn();
      return bar.say(HINT, "idle");
    }
    if (reply.turn === "answer") showWhenQuiet(mine, reply);
    else if (mine.isDone) {
      forget(mine);
      moveOn();
      bar.say("Sorry, I lost my train of thought. Say that again?", "answer");
    }
  }

  // ---------- 3. Showing ----------

  function showWhenQuiet(mine, reply) {
    if (!mine.isShowing) {
      const stillToWait = PATIENCE.showAfter - (performance.now() - lastHeardAt);
      if (stillToWait > 0) return void setTimeout(() => consider(mine), stillToWait);
      mine.isShowing = true; // from here on, new words are a follow-up instead of the same sentence
      moveOn();
    }

    if (reply.target && !mine.target) bar.lockOn((mine.target = reply.target));
    if (reply.say && !mine.said) bar.say((mine.said = reply.say), "answer");
    for (const { name, css } of reply.changes) changes.draft(name, css);
    if (mine.isDone && !mine.isFinishing) finish(mine, reply);
  }

  async function finish(mine, reply) {
    mine.isFinishing = true;
    const results = [];
    const isRetry = mine.note === LOOK || mine.note.startsWith(FIX);
    const hasChanges = reply.changes.length + reply.removed.length > 0;
    if (hasChanges && !isRetry) changes.remember(); // one undo step per request
    const land = easeIn(mine.target);
    for (const name of reply.removed) await changes.remove(name);
    for (const change of reply.changes) results.push(await changes.apply(change.name, change));
    land();
    bar.letGo();
    if (!mine.said) bar.say("Done", "answer");

    turns.push({ ...mine.turn, reply: mine.text });
    forget(mine);
    if (results.some((result) => result?.needsSetup)) return bar.say("I need one more permission for that. Click here.", "answer", openSetup);

    // If something didn't work, let him fix it himself, but only once.
    const problems = results.map((result) => result?.problem).filter(Boolean).join(" ");
    if (problems && !isRetry) return answer(`${FIX} ${problems} Send the corrected change under the same name.`);
    if (problems) return bar.say("I couldn't get that one to work. Try saying it another way?", "answer");
    if (words) return; // you're already asking for the next thing
    if (LOOKS_TWICE && reply.changes.length && !isRetry) waitThen(() => answer(LOOK), 1400); // once it has settled
    setTimeout(() => bar.fade(HINT, mine.said), 5000);
  }

  // Let colors, sizes and corners glide to their new look instead of snapping.
  function easeIn(target) {
    if (!target || !studio.findAll(target).length) return () => {};
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`${target} { transition: all 600ms cubic-bezier(0.2, 0.8, 0.2, 1) !important; }`);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    return () => setTimeout(() => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((other) => other !== sheet);
    }, 700);
  }

  async function undo() {
    const said = words;
    moveOn();
    const worked = await changes.undo();
    if (worked) turns.push({ words: said, live: changes.names(), reply: "<turn>answer</turn><say>Undone.</say>" });
    bar.say(worked ? "Undone" : "There's nothing to undo", "answer");
    setTimeout(() => bar.fade(HINT, "Undone"), 2500);
  }

  // Everything said so far is dealt with. Whatever comes next is new.
  function moveOn() {
    answeredCount = heardCount;
    words = "";
    picture = undefined;
  }

  // Pick the pieces out of Jarvis's reply. It may still be half written.
  function readReply(text = "") {
    const find = (tag, from = text) => from.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1].trim();
    const changes = [...text.matchAll(/<change name="([^"]+)">([\s\S]*?)(<\/change>|$)/g)].map(([, name, inside, end]) => ({
      name,
      css: inside.match(/<css>([\s\S]*?)(<\/css>|$)/)?.[1] ?? "",
      js: find("js", inside) ?? "",
      isComplete: end !== "",
    }));
    const removed = [...text.matchAll(/<remove name="([^"]+)"\s*\/?>/g)].map(([, name]) => name);
    return { turn: find("turn"), target: find("target"), say: find("say"), error: find("error"), changes, removed };
  }

  // ---------- The microphone and the bar ----------

  let ears;
  let wantsMicrophone = true;
  let needsPermission = false;

  async function openEars() {
    if (ears || !wantsMicrophone || document.hidden) return;
    const mine = (ears = {});
    needsPermission = false;
    await chrome.runtime.sendMessage({ job: "openEars" });
    if (ears !== mine) return;
    heardCount = answeredCount = 0;
    mine.phone = chrome.runtime.connect({ name: "ears" });
    mine.phone.onMessage.addListener(({ words, loudness, problem }) => {
      if (words !== undefined) hear(words);
      if (loudness !== undefined) {
        bar.isDeaf = false;
        bar.loudness = loudness;
      }
      if (problem) {
        wantsMicrophone = false;
        closeEars();
        needsPermission = problem !== "network";
        bar.say(needsPermission ? "Turn on the microphone, or click to type" : "I can't hear you while offline. Click to type", "idle");
      }
    });
  }

  function closeEars() {
    ears?.phone?.disconnect();
    ears = undefined;
    bar.isDeaf = true;
  }

  function takePicture() {
    picture = { takenAt: performance.now(), image: chrome.runtime.sendMessage({ job: "takePicture" }).then((image) => (typeof image === "string" ? image : undefined)) };
  }

  function openSetup() {
    chrome.runtime.sendMessage({ job: "openSetup" });
    bar.say(HINT, "idle");
  }

  bar.onMicrophone = () => {
    wantsMicrophone = !ears;
    if (needsPermission) openSetup(); // he starts listening when you come back to this tab
    else if (wantsMicrophone) openEars();
    else closeEars();
  };
  bar.onTyping = (isTyping) => (isTyping ? closeEars() : openEars());
  bar.onType = (typed) => {
    if (thought && !thought.isShowing) thought.cancel();
    words = typed;
    lastHeardAt = 0; // you pressed Enter, so there's nothing to wait for
    answer("They typed this, so it's finished.");
  };
  // Never listen from a tab you aren't looking at.
  document.addEventListener("visibilitychange", () => (document.hidden ? closeEars() : openEars()));

  bar.say(HINT, "idle");
  openEars();
})();
