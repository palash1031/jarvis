// The conversation: decides when you've finished talking, asks the brain, and shows the answer.
(() => {
  const studio = globalThis.jarvis;
  if (studio.isTalking) return; // already set up on this page
  studio.isTalking = true;
  const { bar, changes } = studio;

  // Play with these to change how patient Jarvis is (milliseconds). "Quiet" means no words and no "uhhh".
  const PATIENCE = {
    thinkAfter: 450, // quiet time before he starts thinking. If you go on, he forgets it and starts over.
    oneWord: 1000, // the same, when you've only said one word, because there's usually more coming
    showAfter: 1000, // quiet time before he may change anything you can see
    aim: 350, // how long the boxes show before the change lands
    unfinished: 3000, // quiet time in the middle of a sentence before he helps you finish it
    hesitating: 4000, // how long after your last word an "uhhh" can still hold him back
  };
  // After each change Jarvis looks at the result and fixes it if it came out wrong.
  // It costs one more request each time, so set this to false to save money.
  const LOOKS_TWICE = true;

  const HINT = "Tell me what to change";
  // Notes Jarvis gets from us instead of from you.
  const FIX = "That didn't work.";
  const LOOK = "This is how it came out. Check your work.";
  const STUCK = "They've trailed off, so this is all you'll get for now. If it's clear what they want, do it. If not, offer two specific ways to finish their sentence that would suit this page, in one short question.";
  const FILLERS = /\b(u+h+|u+m+|h+m+|a+h+|e+r+m*)\b[,.]?/gi;

  const turns = []; // the conversation so far, so "make it slower" makes sense
  let heardCount = 0; // how many words the microphone has heard in total
  let answeredCount = 0; // how many of those Jarvis has already dealt with
  let words = ""; // what you've said since then
  let lastWordAt = 0;
  let lastVoiceAt = 0; // the last time you made any sound, "uhhh" included
  let picture; // what the screen looked like when you started talking
  let thought; // the answer Jarvis is working on right now
  let timer; // the next thing to do once it's been quiet long enough

  // ---------- 1. Hearing ----------

  // `ago` is how long ago you said it. That can be a while, if you asked while the studio was opening.
  function hear(transcript, ago) {
    const all = transcript.replace(FILLERS, "").split(/\s+/).filter(Boolean);
    heardCount = all.length;
    const fresh = all.slice(answeredCount).join(" ");
    if (!fresh) return; // nothing new, and it mustn't wipe out something you typed
    if (simplify(fresh) === simplify(words)) return; // the same words again, now with punctuation
    words = fresh;

    lastWordAt = performance.now() - ago;
    if (thought && !thought.isShowing) thought.cancel(); // you weren't done, so he forgets that answer
    bar.say(words, "hearing");
    if (!picture || performance.now() - picture.takenAt > 4000) takePicture();
    whenQuiet(answer, words.includes(" ") ? PATIENCE.thinkAfter : PATIENCE.oneWord);
  }

  const simplify = (text) => text.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "");

  function waitThen(action, time) {
    clearTimeout(timer);
    timer = setTimeout(action, time);
  }

  // Like waitThen, but the countdown starts over every time you make a sound.
  function whenQuiet(action, time) {
    waitThen(() => (quietFor() < time ? whenQuiet(action, time) : action()), time - quietFor());
  }

  function quietFor() {
    const lastUhhh = Math.min(lastVoiceAt, lastWordAt + PATIENCE.hesitating); // so background noise can't hold him forever
    return performance.now() - Math.max(lastWordAt, lastUhhh);
  }

  // ---------- 2. Thinking ----------

  async function answer(note = "") {
    clearTimeout(timer);
    if (thought?.isShowing) return waitThen(() => answer(note), 150); // let the last change land first
    // These are quick enough to do without asking Claude.
    const command = simplify(words).trim();
    if (/^(undo( that| it)?|go back|take (that|it) back)$/.test(command)) return undo();
    const kind = studio.share.whichKind(command, bar.isAsking);
    if (kind) return share(kind);
    if (/^(turn )?(fast mode (on|off)|(on|off) fast mode)$/.test(command)) return switchFast(command.includes("on"));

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
    mine.phone.postMessage({ turns: [...turns, mine.turn], picture: image, isFast: bar.isFast });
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
      for (const { name } of reply.changes) changes.dropDraft(name);
      bar.letGo();
      forget(mine);
      moveOn();
      return sayProblem(reply.error);
    }
    if (reply.turn === "unfinished") {
      forget(mine);
      bar.say(words, "hearing");
      return whenQuiet(() => answer(STUCK), PATIENCE.unfinished);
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
      if (quietFor() < PATIENCE.showAfter) return whenQuiet(() => consider(mine), PATIENCE.showAfter);
      mine.isShowing = true; // from here on, new words are a follow-up instead of the same sentence
      moveOn();
    }

    if (reply.target && !mine.target) {
      bar.lockOn((mine.target = reply.target));
      mine.aimedAt = performance.now();
    }
    if (reply.say && !mine.said) bar.say((mine.said = reply.say), "answer");
    if (performance.now() - mine.aimedAt < PATIENCE.aim) return void setTimeout(() => consider(mine), PATIENCE.aim);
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
    if (results.some((result) => result?.needsSetup)) return sayProblem("I need one more permission for that. Click here.");

    // If something didn't work, let him fix it himself, but only once.
    const problems = results.map((result) => result?.problem).filter(Boolean).join(" ");
    if (problems && !isRetry) return answer(`${FIX} ${problems} Send the corrected change under the same name.`);
    if (problems) return bar.say("I couldn't get that one to work. Try saying it another way?", "answer");
    if (words) return; // you're already asking for the next thing
    if (/^(design|handoff)$/.test(reply.share)) return share(reply.share);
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

  function switchFast(isOn) {
    moveOn();
    bar.isFast = isOn;
    const message = isOn ? "Fast mode on" : "Fast mode off";
    bar.say(message, "answer");
    setTimeout(() => bar.fade(HINT, message), 2500);
  }

  // Makes a file of what you made and puts it in your Downloads. You can go on talking in the meantime.
  let isSharing = false;
  async function share(kind) {
    moveOn();
    if (isSharing) return;
    if (!changes.names().length) return bar.say("Change something first, then I can share it", "answer");
    if (kind === "ask") return bar.askHowToShare(HINT);

    isSharing = true;
    const showProgress = (message) => words || thought || bar.say(message, "thinking");
    bar.say(kind === "design" ? "Packing up the design" : "Writing the handoff", "thinking");
    try {
      const file = await studio.share[kind](turns.map(({ words, reply }) => ({ words, ...readReply(reply) })), bar.isFast, showProgress);
      const message = "It's in your Downloads. Click to see it";
      if (words || thought) return; // you've moved on, and Chrome shows the file too
      bar.say(message, "answer", () => chrome.runtime.sendMessage({ job: "showFile", id: file }));
      setTimeout(() => bar.fade(HINT, message), 10000);
    } catch (error) {
      console.warn("Jarvis couldn't share this:", error);
      sayProblem(kind === "design" ? "I couldn't pack this page up" : error.message);
    } finally {
      isSharing = false;
    }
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
    const changes = [...text.matchAll(/<change name="([^"]+)">([\s\S]*?)(?:<\/change>|$)/g)].map(([, name, inside]) => ({
      name,
      css: inside.match(/<css>([\s\S]*?)(<\/css>|$)/)?.[1] ?? "",
      js: find("js", inside) ?? "",
    }));
    const removed = [...text.matchAll(/<remove name="([^"]+)"\s*\/?>/g)].map(([, name]) => name);
    return { turn: find("turn"), target: find("target"), say: find("say"), error: find("error"), share: find("share"), changes, removed };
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
    mine.phone.onMessage.addListener(({ words, ago, loudness, isVoice, problem }) => {
      if (words !== undefined) hear(words, ago);
      if (loudness !== undefined) {
        bar.isDeaf = false;
        bar.loudness = loudness;
        const now = performance.now();
        if (isVoice) lastVoiceAt = now;
        bar.isHesitating = now - lastVoiceAt < 500 && now - lastWordAt > 700; // a voice, but no words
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

  // If it ends with "Click here.", the setup page is where you solve it.
  function sayProblem(problem) {
    bar.say(problem, "answer", problem.endsWith("Click here.") ? openSetup : undefined);
  }

  bar.onMicrophone = () => {
    wantsMicrophone = !ears;
    if (needsPermission) openSetup(); // he starts listening when you come back to this tab
    else if (wantsMicrophone) openEars();
    else closeEars();
  };
  bar.onShare = share;
  bar.onTyping = (isTyping) => (isTyping ? closeEars() : openEars());
  bar.onType = (typed) => {
    if (thought && !thought.isShowing) thought.cancel();
    words = typed;
    lastWordAt = -Infinity; // you pressed Enter, so there's nothing to wait for
    answer("They typed this, so it's finished.");
  };
  // Never listen from a tab you aren't looking at.
  document.addEventListener("visibilitychange", () => (document.hidden ? closeEars() : openEars()));

  bar.say(HINT, "idle");
  openEars();
})();
