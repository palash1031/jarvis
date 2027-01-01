// The switchboard: opens the studio when you click the icon or call Jarvis, then does the jobs
// that Chrome doesn't let code inside a website do by itself.
const BRAIN = "http://127.0.0.1:4141";
// Chrome only lets us into a website when you click the icon. Coming when you call takes this permission,
// so having it is also what "answer to his name" being on means. The setup page asks for it.
const EVERY_WEBSITE = { origins: ["<all_urls>"] };

chrome.action.onClicked.addListener(pullWebsite);
chrome.runtime.onInstalled.addListener(() => {
  if (!chrome.userScripts) openSetup(); // that switch is off until you turn it on, so setup isn't done yet
});

// ---------- Opening the studio ----------

const busyTabs = new Set(); // tabs where the show is playing right now

// Says whether it worked.
async function pullWebsite(tab) {
  if (busyTabs.has(tab.id)) return true; // you clicked again before the show finished
  busyTabs.add(tab.id);
  try {
    const wasOpen = await runInPage(tab, { files: ["capture.js", "draw.js", "studio.js"] });

    // The orb arrives when the lines start turning into the real page. talk.js waits for the end,
    // because it looks at the page as soon as you speak, and shouldn't catch it half finished.
    const show = runInPage(tab, { func: () => globalThis.jarvis.play() });
    await runInPage(tab, { func: () => globalThis.jarvis.filling });
    await Promise.all([show, runInPage(tab, { files: ["describe.js", "changes.js", "copy.js", "share.js", "bar.js"] })]);
    await runInPage(tab, { files: ["talk.js"] });
    await chrome.action.setBadgeText({ tabId: tab.id, text: "ON" });

    // This tab is the studio now, so keep an untouched original next door.
    if (!wasOpen) await chrome.tabs.create({ url: tab.url, index: tab.index + 1, active: false });
    return true;
  } catch (error) {
    console.error("Jarvis couldn't pull this page:", error);
    chrome.action.setBadgeText({ tabId: tab.id, text: "!" });
    chrome.action.setTitle({ tabId: tab.id, title: "Jarvis can't pull this page" });
    return false;
  } finally {
    busyTabs.delete(tab.id);
    standGuard();
  }
}

// Run some of our code inside the website and bring back what it returns.
async function runInPage(tab, code) {
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, ...code });
  return result;
}

// ---------- Coming when you call ----------

// He waits for his name while Chrome is the app you're using. Not in a studio, because there
// he hears everything already, and the microphone button in the bar has to mean what it says.
async function standGuard() {
  const isAllowed = await chrome.permissions.contains(EVERY_WEBSITE);
  const tab = isAllowed && (await tabInFront());
  const isStudio = tab && (await runInPage(tab, { func: () => globalThis.jarvis?.isOpen, injectImmediately: true }).catch(() => false));
  const isOn = Boolean(tab && !isStudio);
  if (!isOn && !(await chrome.offscreen.hasDocument())) return;
  await openEars(); // if they were just opened, this waits until they're ready
  await chrome.runtime.sendMessage({ job: "guard", isOn, isAllowed });
}

// Anything that can change the answer: starting up, the permission, another window or app, another tab, another page.
for (const event of [
  chrome.runtime.onInstalled, chrome.runtime.onStartup, chrome.permissions.onAdded, chrome.permissions.onRemoved,
  chrome.windows.onFocusChanged, chrome.tabs.onActivated,
]) event.addListener(() => standGuard());
chrome.tabs.onUpdated.addListener((id, { status }) => status && standGuard());

async function tabInFront() {
  const window = await chrome.windows.getLastFocused({ populate: true }).catch(() => undefined);
  return window?.focused ? window.tabs.find((tab) => tab.active) : undefined;
}

// The ears heard his name. Show the bar with what you're saying, and open the studio once you've asked for it.
async function answerCall({ said, wantsStudio = false, time }) {
  const tab = await tabInFront();
  if (!tab) return false;
  try {
    await runInPage(tab, { files: ["bar.js"] });
    await runInPage(tab, { func: (...call) => globalThis.jarvis.bar?.visit(...call), args: [said, wantsStudio, time] });
  } catch {
    // Chrome's own pages don't let us in. If you asked for the studio, the icon will say so.
  }
  return wantsStudio && pullWebsite(tab);
}

// ---------- Jobs the studio and the ears ask for ----------

const JOBS = {
  answerCall: (_, call) => answerCall(call),
  standGuard,
  openEars,
  openSetup,
  takePicture: ({ tab }) => takePicture(tab),
  runCode: ({ tab }, { name, code }) => runCode(tab, name, code),
  stepAside: ({ tab }, { scripts }) => stepAside(tab, scripts),
  download: (_, { address }) => download(address),
  save: (_, { name, type, text }) => save(name, type, text),
  showFile: (_, { id }) => chrome.downloads.show(id),
};

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (!JOBS[message.job]) return;
  Promise.resolve(JOBS[message.job](sender, message)).then(reply, (error) => reply({ error: error.message }));
  return true; // tells Chrome the reply comes later
});

// The ears live in a hidden page, because many websites forbid using a microphone on them.
let openingEars; // Chrome allows only one hidden page, so two calls at once have to share it
async function openEars() {
  if (await chrome.offscreen.hasDocument()) return openingEars;
  openingEars ??= chrome.offscreen.createDocument({ url: "ears.html", reasons: ["USER_MEDIA"], justification: "Hear what you ask Jarvis to change" })
    .finally(() => (openingEars = undefined));
  return openingEars;
}

function openSetup() {
  chrome.tabs.create({ url: "setup.html" });
}

// A smaller picture gets to the AI faster and still shows everything it needs.
async function takePicture(tab) {
  const screenshot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 90 });
  const picture = await createImageBitmap(await (await fetch(screenshot)).blob());
  const shrink = Math.min(1, 1280 / picture.width);
  const canvas = new OffscreenCanvas(picture.width * shrink, picture.height * shrink);
  canvas.getContext("2d").drawImage(picture, 0, 0, canvas.width, canvas.height);
  const small = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.75 });
  return new Uint8Array(await small.arrayBuffer()).toBase64();
}

// Code the AI wrote runs in a space of its own. It can change the page, but it can't
// reach the internet, so it can't send anything on the page somewhere else.
async function runCode(tab, name, code) {
  if (!chrome.userScripts) return { needsSetup: true };
  await chrome.userScripts.configureWorld({ csp: "default-src 'none'; script-src 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:" });
  const [{ result }] = await chrome.userScripts.execute({
    target: { tabId: tab.id },
    js: [{ code: `(${startOrStop})(${JSON.stringify(name)}, ${JSON.stringify(code)})` }],
  });
  return { problem: result };
}

// Takes all the AI's code off the page, lets copy.js copy what's underneath, and puts the code back.
// It happens in one go, and the screen only updates in between things, so nobody sees it.
async function stepAside(tab, scripts) {
  if (!chrome.userScripts) return;
  await chrome.userScripts.execute({
    target: { tabId: tab.id },
    js: [{ code: `{
      const startOrStop = ${startOrStop};
      const scripts = ${JSON.stringify(scripts)};
      const playing = new Set(document.getAnimations());
      for (const { name } of scripts.toReversed()) startOrStop(name, "");
      document.dispatchEvent(new Event("jarvis-copy"));
      for (const { name, js } of scripts) startOrStop(name, js);
      for (const animation of document.getAnimations()) { // skip the entrances, because you've seen them already
        if (!playing.has(animation) && animation.effect.getComputedTiming().endTime !== Infinity) animation.finish();
      }
    }` }],
  });
}

// This one runs inside the page. Empty code means "only take the old version away".
function startOrStop(name, code) {
  const allUndos = (globalThis.jarvisUndos ??= {});
  for (const undo of (allUndos[name] ?? []).reverse()) {
    try { undo(); } catch (error) { console.warn("Jarvis couldn't undo part of", name, error); }
  }
  const undos = (allUndos[name] = []);
  try {
    new Function("onUndo", code)((undo) => undos.push(undo));
  } catch (error) {
    return String(error);
  }
}

// ---------- Sharing ----------

// Puts a file in your Downloads folder. Returns its number, so it can be shown later.
async function save(name, type, text) {
  const address = `data:${type};base64,${new TextEncoder().encode(text).toBase64()}`;
  return { id: await chrome.downloads.download({ url: address, filename: name }) };
}

// Fetch something for a page that isn't allowed to. This only works for websites Chrome lets us into.
async function download(address) {
  const response = await fetch(address);
  if (!response.ok) return;
  const type = response.headers.get("content-type") ?? "application/octet-stream";
  return `data:${type};base64,${new Uint8Array(await response.arrayBuffer()).toBase64()}`;
}

// ---------- Talking to the brain ----------

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "brain") return;
  const phone = new AbortController();
  port.onDisconnect.addListener(() => phone.abort()); // hang up when you keep talking
  port.onMessage.addListener(async (conversation) => {
    let text = "";
    let response;
    try {
      response = await fetch(BRAIN, { method: "POST", body: JSON.stringify(conversation), signal: phone.signal });
      for await (const piece of response.body.pipeThrough(new TextDecoderStream())) port.postMessage({ text: (text += piece) });
      port.postMessage({ text, isDone: true });
    } catch (error) {
      if (phone.signal.aborted) return;
      const problem = response ? "The connection dropped. Try again." : "My brain isn't running. In the brain folder, run: npm start";
      port.postMessage({ text: `<error>${problem}</error>`, isDone: true });
    }
  });
});
