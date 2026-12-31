// The setup page: checks the things Jarvis needs, over and over.
const steps = Object.fromEntries(["microphone", "hearing", "name", "scripts", "brain"].map((id) => [id, document.getElementById(id)]));

steps.microphone.querySelector("button").onclick = async () => {
  const microphone = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => undefined);
  microphone?.getTracks().forEach((track) => track.stop()); // we only wanted the permission
  if (!microphone) steps.microphone.querySelector("span").textContent = "Chrome said no. Click the icon at the left of the address bar to allow the microphone.";
  check();
};
const onThisComputer = { langs: [navigator.language], processLocally: true };
steps.hearing.querySelector("button").onclick = async () => {
  const note = steps.hearing.querySelector("span");
  note.textContent = "Downloading. This takes about half a minute.";
  const worked = await SpeechRecognition.install(onThisComputer).catch(() => false);
  note.textContent = worked ? "Your voice stays on this computer." : "Chrome couldn't download it for your language. That's okay, he'll use Google's.";
  check();
};
// Having this permission is what turns it on. background.js notices when it comes or goes.
const everyWebsite = { origins: ["<all_urls>"] };
steps.name.querySelector("button").onclick = async () => {
  const isOn = await chrome.permissions.contains(everyWebsite);
  await (isOn ? chrome.permissions.remove(everyWebsite) : chrome.permissions.request(everyWebsite));
  check();
};
steps.scripts.querySelector("button").onclick = () => chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });

async function check() {
  const { state } = await navigator.permissions.query({ name: "microphone" });
  steps.microphone.classList.toggle("done", state === "granted");
  steps.hearing.classList.toggle("done", (await SpeechRecognition.available(onThisComputer)) === "available");
  steps.scripts.classList.toggle("done", Boolean(chrome.userScripts));

  const answersToName = await chrome.permissions.contains(everyWebsite);
  const canHearName = ["microphone", "hearing"].every((id) => steps[id].classList.contains("done"));
  const button = steps.name.querySelector("button");
  steps.name.classList.toggle("done", answersToName && canHearName);
  button.textContent = answersToName ? "Turn off" : "Turn on";
  button.disabled = !answersToName && !canHearName;

  if (steps.brain.classList.contains("done")) return;
  const answer = await fetch("http://127.0.0.1:4141").then((response) => response.text(), () => "");
  steps.brain.classList.toggle("done", answer === "ready");
  if (answer.startsWith("<error>")) steps.brain.querySelector("span").textContent = answer.replace(/<\/?error>/g, "");
}

check();
setInterval(check, 1500);
