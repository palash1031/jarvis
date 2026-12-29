// The brain: when the icon is clicked, grab the page and open the studio.
chrome.action.onClicked.addListener(pullWebsite);

async function pullWebsite(tab) {
  const id = crypto.randomUUID(); // a name for this pull, so its parts can find each other

  // Fast part: a picture and a map, so the studio can open right away.
  try {
    // Do both at once, so the picture and the map show the same moment.
    const [screenshot, page] = await Promise.all([
      chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 95 }),
      runInPage(tab, "capture.js"),
    ]);
    await chrome.storage.session.remove("copy"); // make room by clearing the last pull
    await chrome.storage.session.set({ capture: { id, screenshot, page } });
    await chrome.tabs.create({ url: "studio.html", index: tab.index + 1 });
  } catch (error) {
    console.error("Jarvis couldn't pull this page:", error);
    chrome.action.setBadgeText({ tabId: tab.id, text: "!" });
    chrome.action.setTitle({ tabId: tab.id, title: "Jarvis can't pull this page" });
    return;
  }

  // Slower part: the real copy, made while the pieces are settling.
  try {
    const copy = await runInPage(tab, "copy.js");
    await chrome.storage.session.set({ copy: { id, ...copy } });
  } catch (error) {
    console.error("Jarvis couldn't copy this page:", error);
    await chrome.storage.session.set({ copy: { id, failed: true } });
  }
}

// Run one of our files inside the website and bring back what it returns.
async function runInPage(tab, file) {
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: [file] });
  if (!result) throw new Error(`${file} returned nothing`);
  return result;
}
