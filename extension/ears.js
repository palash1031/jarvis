// The ears: a hidden page that listens to the microphone. It has two jobs.
// In a studio, it sends on every word you say. On guard, it waits for you to say "Nara" and
// forgets everything else. When nobody needs either, the microphone is off.

// Words to expect, so "bento grid" doesn't come out as "vento grid". Add your own.
const EXPECTED_WORDS = [
  "Nara", "studio", "navbar", "hero section", "footer", "sidebar", "sign in button", "headline", "card", "bento grid", "marquee",
  "hover", "hovers", "floaty", "glow", "gradient", "drop shadow", "blur", "liquid glass", "aurora", "parallax", "dark mode", "theme",
  "share this", "handoff", "Claude Code",
];

// The name, and the ways Chrome might misspell it. In a noisy room the N sounds like an M.
const NAME = /\b[nm]a[hi]?rr?ah?\b/i;
// What to say next to open the studio. It has to come right after the name, so talking about Nara
// ("Nara can make sites dark") doesn't set it off.
const POLITE = "(?:(?:please|just|go|ahead|and|now|let'?s|okay|u+h+|u+m+|(?:can|could|will|would) you|i want(?: you)? to|i'd like(?: you)? to)\\W+)*";
// "Pull this", "can you open this page", "put this in my studio". Chrome often hears "pull this" as "pulled this".
const PULL = new RegExp(`^${POLITE}(?:(?:pull(?:ed)?|open(?:ed)?|bring|load)(?: up| in)? (?:this|it|that|(?:(?:the|my) )?(?:web ?site|site|page|studio))|(?:put|take|get|start|call) .{0,20}\\bstudio)\\b`, "i");
// How that sentence might go on, before you ask for a change: "...website into my studio, and".
const REST_OF_PULL = /^(?:(?:\w+\W+){0,4}?studio\b|(?:\W*\b(?:website|web|site|page|up|in)\b)*)\W*(?:(?:please|for me|now|and|then)\b\W*)*/i;
// Or ask for a change right away: "make this dark", "the buttons, make them red", "this should be bigger". Add your own.
const CHANGE = new RegExp(`^${POLITE}(?:(?:make|change|turn|add|remove|delete|get rid|hide|give|put|move|swap|replace|set|use|try|animate|style|restyle|redesign|round|center|blur|highlight|color|fix|clean|simplify|increase|decrease|shrink)|(?:the|this|these|those|all|every)\\b.{0,40}\\b(?:make|change|turn|give|should|needs?))\\b`, "i");

const FINISHED = 700; // how long you have to be quiet before a studio opens (milliseconds)
const HUMMING = 1500; // how long after your last word a voice without words can still hold it back
const REMEMBERS = 7000; // how long it remembers what you said on guard, after you go quiet (milliseconds)
const ASKS_EVERY = 3000; // so the microphone is off this soon after you leave Chrome (milliseconds)
const MENTION = 8; // this many words after the name and still no request? Then you're talking about Nara, not to Nara.

const studios = new Map(); // the studios on screen, and how many words were said before each one opened
let isOnGuard = false;
let earlier = []; // words from before Chrome's last restart
let current = []; // words since then
let lastWordAt = 0;
let lastVoiceAt = 0; // the last time you made any sound
let answered; // what you'd said after the name, the last time it reacted
let opening; // while a studio is on its way: which word its first request starts at
let deciding; // the countdown until the studio opens
let forgetting; // the countdown until it forgets
let asking; // the countdown until it checks again whether it's still on guard
let session; // the microphone and the speech recognition, while they're on

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "ears") return;
  clearTimeout(forgetting);
  clearTimeout(deciding);
  studios.set(port, countOldWords());
  answered = opening = undefined;
  port.onDisconnect.addListener(() => {
    studios.delete(port);
    if (!studios.size) forget();
  });
  update();
  hear(); // you may have asked for something while the studio was opening
});

chrome.runtime.onMessage.addListener(({ job, isOn, isAllowed }) => {
  if (job !== "guard") return;
  isOnGuard = isOn;
  update();
  // Chrome doesn't always say so when you switch to another app, so keep asking whether it should still listen.
  clearTimeout(asking);
  if (isAllowed) asking = setTimeout(() => chrome.runtime.sendMessage({ job: "standGuard" }), ASKS_EVERY);
});

// Turn the microphone on or off, depending on whether anyone needs it.
async function update() {
  const isLocal = (await SpeechRecognition.available({ langs: [navigator.language], processLocally: true }).catch(() => "")) === "available";
  // On guard it hears everything you say, so that's only allowed if your words stay on this computer.
  const isNeeded = studios.size > 0 || opening || (isOnGuard && isLocal);
  if (isNeeded) return void (session ??= startListening(isLocal));
  session?.stop();
  session = answered = undefined;
  earlier = [];
  current = [];
}

// ---------- What to do with the words ----------

function hear() {
  const words = [...earlier, ...current];
  for (const [port, start] of studios) port.postMessage({ words: words.slice(start).join(" "), ago: performance.now() - lastWordAt });
  if (!studios.size) listenForName(words);
}

function listenForName(words) {
  clearTimeout(forgetting);
  forgetting = setTimeout(forget, REMEMBERS);
  if (opening) return; // the studio is on its way, and gets the rest once it's there

  const said = afterName(words);
  if (said === undefined || simplify(said) === answered) return;
  answered = simplify(said);
  clearTimeout(deciding);
  const wantsStudio = PULL.test(said) || CHANGE.test(said);
  if (!wantsStudio && toWords(said).length > MENTION) return;
  chrome.runtime.sendMessage({ job: "answerCall", said, time: REMEMBERS });
  if (wantsStudio) openWhenQuiet();
}

// Let you finish your sentence first.
function openWhenQuiet() {
  const lastSound = Math.min(lastVoiceAt, lastWordAt + HUMMING); // so music can't hold it back forever
  const quietFor = performance.now() - Math.max(lastWordAt, lastSound);
  if (quietFor >= FINISHED) return openStudio();
  deciding = setTimeout(openWhenQuiet, FINISHED - quietFor);
}

function openStudio() {
  const words = [...earlier, ...current];
  const said = afterName(words) ?? "";
  const pull = said.match(PULL)?.[0] ?? "";
  opening = { isPull: pull !== "", start: words.length - toWords(said.slice(pull.length)).length };
  chrome.runtime.sendMessage({ job: "answerCall", said, wantsStudio: true, time: REMEMBERS })
    .then((worked) => worked || forget(), forget); // if it didn't work, you can try again right away
}

function afterName(words) {
  const parts = words.join(" ").split(NAME);
  return parts.length > 1 ? parts.at(-1).replace(/^\W+/, "").trim() : undefined;
}

function forget() {
  clearTimeout(forgetting);
  clearTimeout(deciding);
  earlier = [];
  current = [];
  answered = opening = undefined;
  session?.restart(); // or Chrome would keep sending the old words along with the new ones
  update();
}

// What you said before a studio opened isn't meant for it, unless you were already asking for a change.
function countOldWords() {
  const words = [...earlier, ...current];
  if (!opening) return words.length;
  const request = words.slice(opening.start).join(" ");
  return words.length - toWords(opening.isPull ? request.replace(REST_OF_PULL, "") : request).length;
}

function toWords(text) {
  return text.split(/\s+/).filter(Boolean);
}

function simplify(text) {
  return text.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "");
}

function reportProblem(problem) {
  for (const port of studios.keys()) port.postMessage({ problem });
  if (studios.size) return;
  isOnGuard = false; // it tries again the next time you switch tabs
  forget();
}

// ---------- The microphone ----------

function startListening(isLocal) {
  let isOver = false;
  let microphone;
  const recognition = new webkitSpeechRecognition();
  recognition.lang = navigator.language;
  recognition.continuous = true; // don't stop at the first pause
  recognition.interimResults = true; // send words while they're still being said
  // Chrome can do this on your computer once the setup page has downloaded it. That's faster
  // and private. Until then the sound goes to Google's servers.
  if (isLocal) {
    recognition.processLocally = true;
    // 2 is a gentle nudge. The name is short and soft, so it gets a stronger one. With too much, Chrome hears it everywhere.
    recognition.phrases = EXPECTED_WORDS.map((words) => new SpeechRecognitionPhrase(words, words === "Nara" ? 4 : 2));
  }
  recognition.onresult = ({ results }) => {
    const words = toWords(Array.from(results, ([best]) => best.transcript).join(" "));
    if (simplify(words.join(" ")) !== simplify(current.join(" "))) lastWordAt = performance.now(); // or it's the same words again
    current = words;
    hear();
  };
  recognition.onerror = ({ error }) => {
    if (["not-allowed", "service-not-allowed", "network"].includes(error)) reportProblem(error);
  };
  // Chrome stops listening after a long silence, so start again.
  recognition.onend = () => {
    if (isOver) return;
    earlier = [...earlier, ...current];
    current = [];
    setTimeout(start, 150);
  };
  openMicrophone();
  return { stop, restart: () => recognition.abort() };

  async function openMicrophone() {
    try {
      microphone = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return reportProblem("not-allowed");
    }
    if (isOver) return closeMicrophone();
    start();
    measureLoudness();
  }

  function start() {
    if (!isOver) recognition.start(microphone.getAudioTracks()[0]);
  }

  function stop() {
    isOver = true;
    recognition.abort();
    closeMicrophone();
  }

  function closeMicrophone() {
    microphone?.getTracks().forEach((track) => track.stop());
  }

  // How loud it is, from 0 to 1, and whether that's a voice. Words can't tell us about an "uhhh".
  function measureLoudness() {
    const audio = new AudioContext();
    const meter = audio.createAnalyser();
    audio.createMediaStreamSource(microphone).connect(meter);
    const wave = new Float32Array(meter.fftSize);
    const timer = setInterval(() => {
      if (isOver) {
        clearInterval(timer);
        return audio.close();
      }
      if (!studios.size && answered === undefined) return; // on guard only the name matters
      meter.getFloatTimeDomainData(wave);
      const loudness = Math.hypot(...wave) / Math.sqrt(wave.length);
      const sound = { loudness: Math.min(1, loudness * 8), isVoice: loudness > 0.01 && isVoice(wave, audio.sampleRate) };
      if (sound.isVoice) lastVoiceAt = performance.now();
      for (const port of studios.keys()) port.postMessage(sound);
    }, 60);
  }

  // A voice holding a note repeats the same wave 80 to 400 times a second. Typing and fans don't.
  // So slide the sound along itself, and see if it lines up again.
  function isVoice(wave, samplesPerSecond) {
    for (let shift = Math.floor(samplesPerSecond / 400); shift < samplesPerSecond / 80; shift++) {
      let match = 0, before = 0, after = 0;
      for (let i = 0; i + shift < wave.length; i++) {
        match += wave[i] * wave[i + shift];
        before += wave[i] ** 2;
        after += wave[i + shift] ** 2;
      }
      if (match > 0.8 * Math.sqrt(before * after)) return true; // 1 would be a perfect match
    }
    return false;
  }
}
