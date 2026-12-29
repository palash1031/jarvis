// The brain: when the icon is clicked, turn the page you're on into the studio.
chrome.action.onClicked.addListener(pullWebsite);

const busyTabs = new Set(); // tabs where the show is playing right now

async function pullWebsite(tab) {
  if (busyTabs.has(tab.id)) return; // you clicked again before the show finished
  busyTabs.add(tab.id);
  try {
    const wasOpen = await runInPage(tab, { files: ["studio.js"] });

    // Do both at once, so the picture and the map show the same moment.
    const [screenshot, page] = await Promise.all([
      chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 95 }),
      runInPage(tab, { files: ["capture.js"] }),
    ]);
    await runInPage(tab, {
      func: (screenshot, page) => globalThis.jarvis.play(screenshot, page),
      args: [screenshot, page],
    });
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
