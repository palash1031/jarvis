// The brain: when the icon is clicked, grab the page and open the studio.
chrome.action.onClicked.addListener(pullWebsite);

async function pullWebsite(tab) {
  try {
    // Do both at once, so the picture and the map show the same moment.
    const [screenshot, results] = await Promise.all([
      chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 95 }),
      chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["capture.js"] }),
    ]);
    const page = results[0].result;

    // Leave the capture where the studio can pick it up.
    await chrome.storage.session.set({ capture: { screenshot, page } });
    await chrome.tabs.create({ url: "studio.html", index: tab.index + 1 });
  } catch (error) {
    console.error("Jarvis couldn't pull this page:", error);
    chrome.action.setBadgeText({ tabId: tab.id, text: "!" });
    chrome.action.setTitle({ tabId: tab.id, title: "Jarvis can't pull this page" });
  }
}
