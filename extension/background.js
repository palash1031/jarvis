// The switchboard: opens the studio when the icon is clicked, then does the jobs
// that Chrome doesn't let code inside a website do by itself.
const BRAIN = "http://127.0.0.1:4141";

chrome.action.onClicked.addListener(pullWebsite);
chrome.runtime.onInstalled.addListener(() => {
  if (!chrome.userScripts) openSetup(); // that switch is off until you turn it on, so setup isn't done yet
});

// ---------- Opening the studio ----------

const busyTabs = new Set(); // tabs where the show is playing right now

async function pullWebsite(tab) {
  if (busyTabs.has(tab.id)) return; // you clicked again before the show finished
  busyTabs.add(tab.id);
  try {
    const wasOpen = await runInPage(tab, { files: ["capture.js", "draw.js", "studio.js"] });

    // The orb arrives when the lines start turning into the real page. talk.js waits for the end,
    // because it looks at the page as soon as you speak, and shouldn't catch it half finished.
    const show = runInPage(tab, { func: () => globalThis.jarvis.play() });
    await runInPage(tab, { func: () => globalThis.jarvis.filling });
    await Promise.all([show, runInPage(tab, { files: ["describe.js", "changes.js", "bar.js"] })]);
    await runInPage(tab, { files: ["talk.js"] });
    await chrome.action.setBadgeText({ tabId: tab.id, text: "ON" });

    // This tab is the studio now, so keep an untouched original next door.
    if (!wasOpen) await chrome.tabs.create({ url: tab.url, index: tab.index + 1, active: false });
  } catch (error) {
    console.error("Jarvis couldn't pull this page:", error);
    chrome.action.setBadgeText({ tabId: tab.id, text: "!" });
    chrome.action.setTitle({ tabId: tab.id, title: "Jarvis can't pull this page" });
  } finally {
    busyTabs.delete(tab.id);
  }
}

// Run some of our code inside the website and bring back what it returns.
async function runInPage(tab, code) {
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, ...code });
  return result;
}

// ---------- Jobs the studio asks for ----------

const JOBS = {
  openEars,
  openSetup,
  takePicture: ({ tab }) => takePicture(tab),
  runCode: ({ tab }, { name, code }) => runCode(tab, name, code),
};

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (!JOBS[message.job]) return;
  Promise.resolve(JOBS[message.job](sender, message)).then(reply, (error) => reply({ error: error.message }));
  return true; // tells Chrome the reply comes later
});

// The ears live in a hidden page, because many websites forbid using a microphone on them.
async function openEars() {
  if (await chrome.offscreen.hasDocument()) return;
  await chrome.offscreen.createDocument({ url: "ears.html", reasons: ["USER_MEDIA"], justification: "Hear what you ask Jarvis to change" });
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

// ---------- Talking to the brain ----------

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "brain") return;
  const phone = new AbortController();
  port.onDisconnect.addListener(() => phone.abort()); // hang up when you keep talking
  port.onMessage.addListener(async (conversation) => {
    let text = "";
    try {
      const response = await fetch(BRAIN, { method: "POST", body: JSON.stringify(conversation), signal: phone.signal });
      for await (const piece of response.body.pipeThrough(new TextDecoderStream())) port.postMessage({ text: (text += piece) });
      port.postMessage({ text, isDone: true });
    } catch (error) {
      if (phone.signal.aborted) return;
      port.postMessage({ text: "<error>My brain isn't running. In the brain folder, run: npm start</error>", isDone: true });
    }
  });
});
