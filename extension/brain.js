// How Nara reaches its brain. Shared by background.js and the setup page.
const BRAIN = "https://brain.naradesign.dev"; // your own one (npm start) is at http://127.0.0.1:4141

// If the brain has accounts, your sign-in is kept here, out of reach of the code we put into websites.
chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });

async function askBrain(path, question, signal) {
  const { key } = await chrome.storage.local.get("key");
  const response = await fetch(BRAIN + path, {
    method: "POST",
    headers: key ? { authorization: `Bearer ${key}` } : {},
    body: JSON.stringify(question),
    signal,
  });
  if (!response.ok) throw new Error(`The brain is away (${response.status})`); // the brain itself never answers like that
  return response;
}
