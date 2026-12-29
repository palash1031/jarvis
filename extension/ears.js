// The ears: a hidden page that listens to the microphone and sends words to the studio.
// The microphone is only on while a studio is open and on screen.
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

  // How loud you are, from 0 to 1, so the bar can move with your voice.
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
      port.postMessage({ loudness: Math.min(1, (Math.hypot(...wave) / Math.sqrt(wave.length)) * 8) });
    }, 60);
  }
}
