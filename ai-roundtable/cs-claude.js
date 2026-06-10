// cs-claude.js — claude.ai 选择器配置。界面改版时只需改这里。
window.__initRelay({
  source: "claude",

  // 输入框(ProseMirror contenteditable)
  input: () => document.querySelector('div[contenteditable="true"].ProseMirror')
    || document.querySelector('div[contenteditable="true"]'),

  // 发送按钮(兼容中英文界面)
  sendBtn: () => document.querySelector('button[aria-label="Send message"]')
    || document.querySelector('button[aria-label="发送消息"]')
    || document.querySelector('button[aria-label*="Send"]'),

  // 停止按钮(存在即表示仍在生成)
  stopBtn: () => document.querySelector('button[aria-label="Stop response"]')
    || document.querySelector('button[aria-label="停止响应"]')
    || document.querySelector('button[aria-label*="Stop"]'),

  // 助手消息节点列表
  assistantMsgs: () => document.querySelectorAll('div.font-claude-message, [data-is-streaming]'),

  // 是否正在流式输出
  isStreaming: function () {
    if (document.querySelector('[data-is-streaming="true"]')) return true;
    return !!this.stopBtn();
  },
});
