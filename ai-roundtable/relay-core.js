// relay-core.js — 站点内容脚本的共享核心。
// 站点文件 (cs-claude.js / cs-chatgpt.js) 定义选择器配置后调用 window.__initRelay(config)。

window.__initRelay = function initRelay(cfg) {
  if (window.__aiRoundtableInited) return; // 防重复注入(声明式 + 主动注入可能各跑一次)
  window.__aiRoundtableInited = true;
  // cfg: { source, input(), sendBtn(), stopBtn(), assistantMsgs(), isStreaming() }
  const $ = (sel) => document.querySelector(sel);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function lastAssistantText() {
    const list = cfg.assistantMsgs();
    if (!list || list.length === 0) return null;
    const node = list[list.length - 1];
    return { count: list.length, text: (node.innerText || "").trim(), node };
  }

  // ---- DOM → Markdown(保留表格/代码块/列表/加粗/链接)----
  function domToMarkdown(root) {
    function inline(node) {
      let out = "";
      for (const ch of node.childNodes) {
        if (ch.nodeType === Node.TEXT_NODE) { out += ch.textContent; continue; }
        if (ch.nodeType !== Node.ELEMENT_NODE) continue;
        const tag = ch.tagName;
        if (tag === "BR") out += "\n";
        else if (tag === "CODE") out += "`" + ch.textContent + "`";
        else if (tag === "STRONG" || tag === "B") out += "**" + inline(ch) + "**";
        else if (tag === "EM" || tag === "I") out += "*" + inline(ch) + "*";
        else if (tag === "A") out += "[" + inline(ch) + "](" + (ch.getAttribute("href") || "") + ")";
        else out += inline(ch);
      }
      return out;
    }
    function table(t) {
      const rows = [...t.querySelectorAll("tr")].map((tr) =>
        [...tr.children].map((td) => inline(td).replace(/\|/g, "\\|").replace(/\n+/g, " ").trim())
      );
      if (rows.length === 0) return "";
      const lines = ["| " + rows[0].join(" | ") + " |",
                     "| " + rows[0].map(() => "---").join(" | ") + " |"];
      for (const r of rows.slice(1)) lines.push("| " + r.join(" | ") + " |");
      return lines.join("\n");
    }
    function block(node, listDepth) {
      const tag = node.tagName;
      if (tag === "TABLE") return table(node);
      if (tag === "PRE") {
        const code = node.querySelector("code");
        const lang = code ? ([...code.classList].find((c) => c.startsWith("language-")) || "").replace("language-", "") : "";
        return "```" + lang + "\n" + (code || node).textContent.replace(/\n$/, "") + "\n```";
      }
      if (/^H[1-6]$/.test(tag)) return "#".repeat(+tag[1]) + " " + inline(node).trim();
      if (tag === "UL" || tag === "OL") {
        const items = [];
        let i = 1;
        for (const li of node.children) {
          if (li.tagName !== "LI") continue;
          const marker = tag === "OL" ? (i++) + ". " : "- ";
          const inner = walk(li, listDepth + 1).replace(/\n\n+/g, "\n");
          items.push("  ".repeat(listDepth) + marker + inner.trim());
        }
        return items.join("\n");
      }
      if (tag === "BLOCKQUOTE") return walk(node, listDepth).split("\n").map((l) => "> " + l).join("\n");
      if (tag === "HR") return "---";
      return null; // 非特殊块,交给 walk 处理
    }
    function walk(node, listDepth = 0) {
      const parts = [];
      let buf = "";
      const flush = () => { const t = buf.trim(); if (t) parts.push(t); buf = ""; };
      for (const ch of node.childNodes) {
        if (ch.nodeType === Node.TEXT_NODE) { buf += ch.textContent; continue; }
        if (ch.nodeType !== Node.ELEMENT_NODE) continue;
        const special = block(ch, listDepth);
        if (special !== null) { flush(); if (special) parts.push(special); }
        else if (ch.tagName === "P" || ch.tagName === "DIV") { flush(); const t = walk(ch, listDepth).trim(); if (t) parts.push(t); }
        else buf += inline(ch);
      }
      flush();
      return parts.join("\n\n");
    }
    try { return walk(root).trim(); } catch (e) { return (root.innerText || "").trim(); }
  }

  function setInput(text) {
    const el = cfg.input();
    if (!el) throw new Error("找不到输入框(界面可能已改版,请更新选择器)");
    el.focus();
    // contenteditable: execCommand 对 ProseMirror/ChatGPT 输入框最可靠
    let ok = false;
    try {
      // 先全选清空,避免残留草稿
      document.execCommand("selectAll", false, null);
      ok = document.execCommand("insertText", false, text);
    } catch (e) { ok = false; }
    if (!ok) {
      if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
        el.value = text;
      } else {
        el.textContent = text;
      }
      el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text }));
    }
    return el;
  }

  async function clickSend(inputEl) {
    await sleep(150); // 给框架一点时间使发送按钮变为可用
    for (let i = 0; i < 20; i++) {
      const btn = cfg.sendBtn();
      if (btn && !btn.disabled) { btn.click(); return true; }
      await sleep(150);
    }
    // 兜底:模拟回车
    inputEl.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Enter", code: "Enter", keyCode: 13, bubbles: true,
    }));
    return true;
  }

  async function waitForReply(baseline, timeoutMs = 15 * 60 * 1000) {
    const start = Date.now();
    let lastText = baseline ? baseline.text : "";
    let lastTextChange = Date.now();
    let notifiedStart = false;
    const isChanged = (cur) => !!cur && (!baseline || cur.count > baseline.count || cur.text !== baseline.text);

    while (Date.now() - start < timeoutMs) {
      await sleep(1000); // 注:后台标签页此间隔可能被浏览器节流到 ~60s,以下判定均基于时间戳,不受影响
      const cur = lastAssistantText();
      const streaming = cfg.isStreaming();
      const changed = isChanged(cur);
      if (changed && !notifiedStart) {
        notifiedStart = true;
        try { chrome.runtime.sendMessage({ type: "progress", source: cfg.source }); } catch (e) {}
      }
      const t = cur ? cur.text : "";
      if (t !== lastText) { lastText = t; lastTextChange = Date.now(); }
      const stableMs = Date.now() - lastTextChange;
      // 正常完成:已出现新回复 + 无流式标志 + 文本稳定 ≥2.5s
      if (changed && !streaming && t && stableMs >= 2500) return domToMarkdown(cur.node);
      // 保护:流式标志疑似卡住(选择器误匹配),但文本已 60s 不变 → 视为完成
      if (changed && streaming && t && stableMs >= 60 * 1000) return domToMarkdown(cur.node);
    }
    // 超时兜底:页面上若确有新回复,照样抓回,不丢
    const cur = lastAssistantText();
    if (isChanged(cur) && cur.text) return domToMarkdown(cur.node);
    throw new Error("等待回复超时(15 分钟,且页面上未检测到新回复——可能是消息未发出或选择器失配)");
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === "ping") {
      sendResponse({ ok: true, source: cfg.source });
      return; // 同步响应
    }
    if (msg.type === "inject") {
      (async () => {
        try {
          const baseline = lastAssistantText();
          const el = setInput(msg.text);
          await clickSend(el);
          const reply = await waitForReply(baseline);
          chrome.runtime.sendMessage({ type: "reply", ok: true, source: cfg.source, text: reply, reqId: msg.reqId });
        } catch (e) {
          chrome.runtime.sendMessage({ type: "reply", ok: false, source: cfg.source, text: String(e && e.message || e), reqId: msg.reqId });
        }
      })();
      sendResponse({ accepted: true });
      return; // 已同步确认,结果走 runtime 消息
    }
  });

  console.log("[AI 圆桌] relay 已就绪:", cfg.source);
};
