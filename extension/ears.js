// The ears: a hidden page that listens to the microphone and sends words to the studio.
// The microphone is only on while a studio is open and on screen.

// Words he should expect, so "bento grid" doesn't come out as "vento grid". Add your own.
const EXPECTED_WORDS = [
  "Jarvis", "navbar", "hero section", "footer", "sidebar", "sign in button", "headline", "card", "bento grid", "marquee",
  "hover", "hovers", "floaty", "glow", "gradient", "drop shadow", "blur", "liquid glass", "aurora", "parallax", "dark mode", "theme",
];

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === "ears") listen(port);
});

async function listen(port) {
  let isListening = true;
  let microphone;
  port.onDisconnect.addListener(() => {
    isListening = false;
    recognition.abort();
    microphone?.getTracks().forEach((track) => track.stop());
  });

  let earlier = ""; // words from before the last restart
  let current = "";
  const recognition = new webkitSpeechRecognition();
  recognition.lang = navigator.language;
  recognition.continuous = true; // don't stop at the first pause
  recognition.interimResults = true; // send words while they're still being said
  // Chrome can do this on your computer once the setup page has downloaded it. That's faster
  // and private. Until then the sound goes to Google's servers.
  const isDownloaded = await SpeechRecognition.available({ langs: [recognition.lang], processLocally: true }).catch(() => "") === "available";
  if (isDownloaded) {
    recognition.processLocally = true;
    recognition.phrases = EXPECTED_WORDS.map((words) => new SpeechRecognitionPhrase(words, 2)); // 2 = a gentle nudge
  }
  recognition.onresult = ({ results }) => {
    current = Array.from(results, ([best]) => best.transcript.trim()).join(" ");
    port.postMessage({ words: `${earlier} ${current}` });
  };
  recognition.onerror = ({ error }) => {
    if (["not-allowed", "service-not-allowed", "network"].includes(error)) port.postMessage({ problem: error });
  };
  // Chrome stops listening after a long silence, so start again.
  recognition.onend = () => {
    earlier = `${earlier} ${current}`;
    current = "";
    setTimeout(start, 150);
  };

  try {
    microphone = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    return port.postMessage({ problem: "not-allowed" });
  }
  if (!isListening) return microphone.getTracks().forEach((track) => track.stop());
  start();
  measureLoudness();

  function start() {
    if (isListening) recognition.start(microphone.getAudioTracks()[0]);
  }

  // How loud it is, from 0 to 1, and whether that's a voice. Words can't tell us about an "uhhh".
  function measureLoudness() {
    const audio = new AudioContext();
    const meter = audio.createAnalyser();
    audio.createMediaStreamSource(microphone).connect(meter);
    const wave = new Float32Array(meter.fftSize);
    const timer = setInterval(() => {
      if (!isListening) {
        clearInterval(timer);
        return audio.close();
      }
      meter.getFloatTimeDomainData(wave);
      const loudness = Math.hypot(...wave) / Math.sqrt(wave.length);
      port.postMessage({ loudness: Math.min(1, loudness * 8), isVoice: loudness > 0.01 && isVoice(wave, audio.sampleRate) });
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
