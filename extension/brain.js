// How Jarvis reaches his brain. Shared by background.js and the setup page.
const BRAIN = "http://127.0.0.1:4141"; // manifest.json has to allow the same address

// If the brain has accounts, your sign-in is kept here, out of reach of the code we put into websites.
chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });

async function askBrain(path, question, signal) {
  const { key } = await chrome.storage.local.get("key");
  return fetch(BRAIN + path, {
    method: "POST",
    headers: key ? { authorization: `Bearer ${key}` } : {},
    body: JSON.stringify(question),
    signal,
  });
}
