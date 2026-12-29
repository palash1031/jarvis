// The setup page: checks the three things Jarvis needs, once a second.
const steps = Object.fromEntries(["microphone", "scripts", "brain"].map((id) => [id, document.getElementById(id)]));

steps.microphone.querySelector("button").onclick = async () => {
  const microphone = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => undefined);
  microphone?.getTracks().forEach((track) => track.stop()); // we only wanted the permission
  if (!microphone) steps.microphone.querySelector("span").textContent = "Chrome said no. Click the icon at the left of the address bar to allow the microphone.";
  check();
};
steps.scripts.querySelector("button").onclick = () => chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });

async function check() {
  const { state } = await navigator.permissions.query({ name: "microphone" });
  steps.microphone.classList.toggle("done", state === "granted");
  steps.scripts.classList.toggle("done", Boolean(chrome.userScripts));

  if (steps.brain.classList.contains("done")) return;
  const answer = await fetch("http://127.0.0.1:4141").then((response) => response.text(), () => "");
  steps.brain.classList.toggle("done", answer === "ready");
  if (answer.startsWith("<error>")) steps.brain.querySelector("span").textContent = answer.replace(/<\/?error>/g, "");
}

check();
setInterval(check, 1500);
