"use strict";

const X_ORIGINS = ["https://x.com", "https://twitter.com"];

async function clearXServiceWorkers() {
  if (!chrome?.browsingData?.remove) return;
  try {
    await chrome.browsingData.remove(
      { origins: X_ORIGINS },
      {
        serviceWorkers: true,
        cacheStorage: true,
      }
    );
  } catch (err) {
    console.warn("[X Split View] Failed to clear X service workers:", err);
  }
}

chrome.runtime.onInstalled.addListener(() => {
  clearXServiceWorkers();
});

chrome.runtime.onStartup.addListener(() => {
  clearXServiceWorkers();
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "xsv:clear-sw") {
    clearXServiceWorkers().then(() => sendResponse({ ok: true }));
    return true;
  }
});
