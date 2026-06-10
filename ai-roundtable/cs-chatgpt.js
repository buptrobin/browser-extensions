// cs-chatgpt.js — chatgpt.com 选择器配置。界面改版时只需改这里。
window.__initRelay({
  source: "chatgpt",

  // 输入框(#prompt-textarea,目前是 contenteditable)
  input: () => document.querySelector('#prompt-textarea')
    || document.querySelector('div[contenteditable="true"]'),

  sendBtn: () => document.querySelector('button[data-testid="send-button"]')
    || document.querySelector('button[aria-label*="Send"], button[aria-label*="发送"]'),

  stopBtn: () => document.querySelector('button[data-testid="stop-button"]')
    || document.querySelector('button[aria-label*="Stop"], button[aria-label*="停止"]'),

  assistantMsgs: () => document.querySelectorAll('[data-message-author-role="assistant"]'),

  isStreaming: function () {
    return !!this.stopBtn();
  },
});
