// background.js — 只负责打开/聚焦面板窗口
let panelWindowId = null;

chrome.action.onClicked.addListener(async () => {
  if (panelWindowId !== null) {
    try {
      await chrome.windows.update(panelWindowId, { focused: true });
      return;
    } catch (e) {
      panelWindowId = null; // 窗口已被关闭
    }
  }
  const win = await chrome.windows.create({
    url: chrome.runtime.getURL("panel.html"),
    type: "popup",
    width: 520,
    height: 760,
  });
  panelWindowId = win.id;
});

chrome.windows.onRemoved.addListener((id) => {
  if (id === panelWindowId) panelWindowId = null;
});

// ---- 向"扩展加载前就已打开"的标签页注入内容脚本 ----
const SITES = [
  { urls: ["https://claude.ai/*"], files: ["relay-core.js", "cs-claude.js"] },
  { urls: ["https://chatgpt.com/*", "https://chat.openai.com/*"], files: ["relay-core.js", "cs-chatgpt.js"] },
];

async function injectExistingTabs() {
  for (const site of SITES) {
    const tabs = await chrome.tabs.query({ url: site.urls });
    for (const t of tabs) {
      try {
        await chrome.scripting.executeScript({ target: { tabId: t.id }, files: site.files });
      } catch (e) { /* 受保护页面或已注入,忽略 */ }
    }
  }
}
chrome.runtime.onInstalled.addListener(injectExistingTabs);
chrome.runtime.onStartup.addListener(injectExistingTabs);

// 暂存回复:面板窗口关闭/重载期间到达的回复不丢,重开后补收
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "reply") {
    chrome.storage.session.get({ replies: [] }).then(({ replies }) => {
      replies.push({ ...msg, ts: Date.now() });
      chrome.storage.session.set({ replies: replies.slice(-50) });
    });
  } else if (msg.type === "consume") {
    chrome.storage.session.get({ replies: [] }).then(({ replies }) => {
      chrome.storage.session.set({ replies: replies.filter((r) => r.reqId !== msg.reqId) });
    });
  } else if (msg.type === "injectCS") {
    injectExistingTabs().then(() => sendResponse({ ok: true }));
    return true; // 异步响应
  }
});
