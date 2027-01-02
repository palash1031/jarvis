// The setup page: checks the things Nara needs, over and over.
const steps = Object.fromEntries(["microphone", "hearing", "name", "scripts", "brain", "account"].map((id) => [id, document.getElementById(id)]));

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
  note.textContent = worked ? "Your voice stays on this computer." : "Chrome couldn't download it for your language. That's okay, Nara will use Google's.";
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

  // Only one of the last two steps shows up. Your own brain doesn't need to know who you are.
  if (steps.brain.classList.contains("done") || steps.account.classList.contains("known")) return;
  const answer = await fetch(BRAIN).then((response) => response.text(), () => "");
  const needsAccount = answer === "sign in";
  steps.account.hidden = !needsAccount;
  steps.brain.hidden = needsAccount;
  if (needsAccount) return show(ask("/account"));
  const isYours = answer === "ready";
  steps.brain.classList.toggle("done", isYours);
  const problem = answer.match(/<error>(.+)<\/error>/)?.[1] ?? "I can't reach it right now. This page keeps trying.";
  steps.brain.querySelector("span").textContent = isYours ? "Your own one is running." : problem;
}

// ---------- Your account ----------

const [googleButton, signOutButton] = [".google", ".out"].map((name) => steps.account.querySelector(name));
const codeForm = steps.account.querySelector("form");
const accountNote = steps.account.querySelector("span");
const invitation = accountNote.textContent;

googleButton.onclick = () => show(signIn());
signOutButton.onclick = () => show(signOut());
codeForm.onsubmit = (event) => {
  event.preventDefault();
  show(ask("/code", { word: codeForm.querySelector("input").value }).then((account) => {
    codeForm.reset();
    return account;
  }));
};
window.onfocus = () => steps.account.classList.contains("in") && show(ask("/account")); // you may have used some credit in the meantime

// Google gives you a code, and the brain trades it for a key. The secret never leaves this page until then,
// so a stolen code is worth nothing.
async function signIn() {
  const secret = spell(crypto.getRandomValues(new Uint8Array(32)));
  const proof = spell(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret))));
  const { address } = await ask("/sign-in", { proof });
  const landedOn = await chrome.identity.launchWebAuthFlow({ url: address, interactive: true }).catch(() => undefined); // you closed it
  const code = landedOn && new URL(landedOn).searchParams.get("code");
  if (!code) throw new Error("You didn't finish signing in. Try again when you're ready.");
  const { key, ...account } = await ask("/sign-in", { code, secret });
  await chrome.storage.local.set({ key });
  return account;
}

async function signOut() {
  await ask("/sign-out").catch(() => {}); // even if the brain is away, this browser forgets you
  await chrome.storage.local.remove("key");
  return {};
}

async function show(account) {
  googleButton.disabled = true;
  try {
    const { email, credit, hadFreeCredit } = await account;
    steps.account.classList.toggle("in", Boolean(email));
    steps.account.classList.toggle("done", credit > 0);
    steps.account.querySelector("strong").textContent = email ?? "Your account";
    accountNote.textContent = !email ? invitation
      : credit > 0 || hadFreeCredit ? `$${credit.toFixed(2)} of credit left. A change costs about 12 cents.`
      : "This month's free credit has all been given away. Come back next month, or use a code.";
  } catch (error) {
    accountNote.textContent = error.message;
  } finally {
    steps.account.classList.add("known");
    googleButton.disabled = false;
  }
}

async function ask(path, question = {}) {
  const response = await askBrain(path, question).catch(() => { throw new Error("I can't reach the brain. Try again in a minute."); });
  const answer = await response.json();
  if (answer.error) throw new Error(answer.error);
  return answer;
}

const spell = (bytes) => bytes.toBase64({ alphabet: "base64url", omitPadding: true });

check();
setInterval(check, 1500);
