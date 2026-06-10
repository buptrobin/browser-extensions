// panel.js — 群聊面板逻辑
const AGENTS = {
  claude:  { name: "Claude",  urls: ["https://claude.ai/*"] },
  chatgpt: { name: "ChatGPT", urls: ["https://chatgpt.com/*", "https://chat.openai.com/*"] },
};
const otherOf = (k) => (k === "claude" ? "chatgpt" : "claude");

const tabIds = { claude: null, chatgpt: null }; // 各自最近一次确认可用的标签页
const busy = { claude: false, chatgpt: false };
const pending = new Map(); // reqId -> agentKey

const $ = (id) => document.getElementById(id);
const transcript = $("transcript");

// ---------- 连接检测 ----------
async function detect(agentKey, allowInject = true) {
  const a = AGENTS[agentKey];
  const tabs = await chrome.tabs.query({ url: a.urls });
  for (const t of tabs.reverse()) { // 优先最近的标签
    try {
      const res = await chrome.tabs.sendMessage(t.id, { type: "ping" });
      if (res && res.ok) { tabIds[agentKey] = t.id; return true; }
    } catch (e) { /* 该标签未注入,继续 */ }
  }
  if (allowInject && tabs.length > 0) {
    // 标签页存在但脚本未注入(扩展加载前就打开的页面)→ 请求后台注入后重试
    try { await chrome.runtime.sendMessage({ type: "injectCS" }); } catch (e) {}
    await new Promise((r) => setTimeout(r, 300));
    return detect(agentKey, false);
  }
  tabIds[agentKey] = null;
  return false;
}

async function refreshStatus() {
  for (const k of Object.keys(AGENTS)) {
    const ok = await detect(k);
    setDot(k, busy[k] ? "busy" : ok ? "on" : "off");
  }
}
function setDot(k, state) {
  const d = $("dot-" + k);
  d.className = "dot" + (state === "on" ? " on" : state === "busy" ? " busy" : "");
}

// ---------- 极简 Markdown 渲染(表格/代码块/列表/加粗/行内代码/链接) ----------
function escHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function inlineMD(s) {
  let t = escHtml(s);
  t = t.replace(/`([^`]+)`/g, "<code>$1</code>");
  t = t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  t = t.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
  t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  return t;
}
function renderMD(md) {
  const lines = md.split("\n");
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {                       // 代码块
      const buf = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      out.push("<pre><code>" + escHtml(buf.join("\n")) + "</code></pre>");
    } else if (/^\s*\|.*\|\s*$/.test(line)) {      // 表格
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
        rows.push(lines[i].trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
        i++;
      }
      let hasSep = rows.length > 1 && rows[1].every((c) => /^:?-{2,}:?$/.test(c));
      const head = rows[0], body = rows.slice(hasSep ? 2 : 1);
      let html = "<table><thead><tr>" + head.map((c) => "<th>" + inlineMD(c.replace(/\\\|/g, "|")) + "</th>").join("") + "</tr></thead><tbody>";
      for (const r of body) html += "<tr>" + r.map((c) => "<td>" + inlineMD(c.replace(/\\\|/g, "|")) + "</td>").join("") + "</tr>";
      out.push(html + "</tbody></table>");
    } else if (/^(\s*)([-*]|\d+\.)\s+/.test(line)) { // 列表(扁平渲染)
      const items = [];
      const ordered = /^\s*\d+\./.test(line);
      while (i < lines.length && /^(\s*)([-*]|\d+\.)\s+/.test(lines[i])) {
        items.push("<li>" + inlineMD(lines[i].replace(/^(\s*)([-*]|\d+\.)\s+/, "")) + "</li>");
        i++;
      }
      out.push((ordered ? "<ol>" : "<ul>") + items.join("") + (ordered ? "</ol>" : "</ul>"));
    } else if (/^#{1,6}\s/.test(line)) {           // 标题
      const lvl = line.match(/^#+/)[0].length;
      out.push(`<h${lvl}>` + inlineMD(line.replace(/^#+\s*/, "")) + `</h${lvl}>`);
      i++; // ← 必须前进,否则死循环(Out of Memory 的根源)
    } else if (/^>\s?/.test(line)) {               // 引用
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ""));
      out.push("<blockquote>" + inlineMD(buf.join("\n")).replace(/\n/g, "<br>") + "</blockquote>");
      continue;
    } else if (/^---+\s*$/.test(line)) {
      out.push("<hr>"); i++;
    } else if (line.trim() === "") {
      i++;
    } else {                                       // 段落
      const buf = [];
      const startI = i;
      while (i < lines.length && lines[i].trim() !== "" && !/^(```|\s*\||#{1,6}\s|>\s?|---+\s*$)/.test(lines[i]) && !/^(\s*)([-*]|\d+\.)\s+/.test(lines[i])) {
        buf.push(lines[i]); i++;
      }
      if (i === startI) { buf.push(lines[i]); i++; } // 兜底:至少消费一行,防止任何边界死循环
      out.push("<p>" + inlineMD(buf.join("\n")).replace(/\n/g, "<br>") + "</p>");
    }
  }
  return out.join("");
}

// ---------- 渲染 ----------
function addMsg(kind, who, text) {
  const div = document.createElement("div");
  div.className = "msg " + kind;
  const whoEl = document.createElement("div");
  whoEl.className = "who";
  whoEl.textContent = who;
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  if (kind === "claude" || kind === "chatgpt") {
    bubble.classList.add("md");
    bubble.innerHTML = renderMD(text); // 内容已转义,仅生成白名单标签
  } else {
    bubble.textContent = text;
  }
  div.append(whoEl, bubble);

  if (kind === "claude" || kind === "chatgpt") {
    const actions = document.createElement("div");
    actions.className = "actions";
    const other = otherOf(kind);
    const fwd = document.createElement("button");
    fwd.textContent = "转发给 " + AGENTS[other].name;
    fwd.onclick = () => forward(kind, other, text);
    const copy = document.createElement("button");
    copy.textContent = "复制";
    copy.onclick = () => navigator.clipboard.writeText(text);
    actions.append(fwd, copy);
    div.append(actions);
  }
  transcript.append(div);
  transcript.scrollTop = transcript.scrollHeight;
}
const sys = (t) => addMsg("system", "系统", t);
const err = (t) => addMsg("error", "系统", t);

// ---------- 发送 ----------
async function dispatchTo(agentKey, text) {
  if (busy[agentKey]) { err(AGENTS[agentKey].name + " 正在回复中,请稍候再发。"); return; }
  if (tabIds[agentKey] === null) await detect(agentKey);
  if (tabIds[agentKey] === null) {
    err("未找到已打开的 " + AGENTS[agentKey].name + " 标签页。请打开并登录后,点击「检测连接」。");
    return;
  }
  const reqId = crypto.randomUUID();
  pending.set(reqId, agentKey);
  busy[agentKey] = true;
  setDot(agentKey, "busy");
  try {
    await chrome.tabs.sendMessage(tabIds[agentKey], { type: "inject", text, reqId });
  } catch (e) {
    busy[agentKey] = false;
    pending.delete(reqId);
    setDot(agentKey, "off");
    err("发送到 " + AGENTS[agentKey].name + " 失败:" + e.message + "(试试刷新该标签页后重新检测连接)");
  }
}

function selectedTargets() {
  const t = [];
  if ($("to-claude").checked) t.push("claude");
  if ($("to-chatgpt").checked) t.push("chatgpt");
  return t;
}

function sendFromComposer() {
  const text = $("input").value.trim();
  if (!text) return;
  const targets = selectedTargets();
  if (targets.length === 0) { err("请至少勾选一个发送对象。"); return; }
  addMsg("host", "我(主持人)", text);
  $("input").value = "";
  targets.forEach((k) => dispatchTo(k, text));
}

function forward(fromKey, toKey, text) {
  const tpl = $("tpl").value || "{text}";
  const msg = tpl.replaceAll("{from}", AGENTS[fromKey].name).replaceAll("{text}", text);
  sys("已将 " + AGENTS[fromKey].name + " 的发言转发给 " + AGENTS[toKey].name);
  dispatchTo(toKey, msg);
}

// ---------- 接收回复 ----------
function handleReply(msg) {
  const agentKey = pending.get(msg.reqId) || msg.source;
  pending.delete(msg.reqId);
  busy[agentKey] = false;
  setDot(agentKey, tabIds[agentKey] !== null ? "on" : "off");
  if (msg.ok) addMsg(agentKey, AGENTS[agentKey].name, msg.text);
  else err(AGENTS[agentKey].name + " 出错:" + msg.text);
  // 稍延迟再确认消费,确保后台已先写入,避免竞态造成下次重复补收
  setTimeout(() => chrome.runtime.sendMessage({ type: "consume", reqId: msg.reqId }).catch(() => {}), 800);
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === "reply") handleReply(msg);
  else if (msg.type === "progress") {
    sys(AGENTS[msg.source]?.name + " 已开始生成回复…");
  }
});

// 补收:面板关闭/重载期间到达的回复
chrome.storage.session.get({ replies: [] }).then(({ replies }) => {
  if (replies.length) sys("补收 " + replies.length + " 条面板离线期间的回复:");
  for (const r of replies) handleReply(r);
});

// ---------- 事件绑定 ----------
$("btn-send").onclick = sendFromComposer;
$("input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendFromComposer(); }
});
$("btn-refresh").onclick = refreshStatus;

// ---------- 主题:首次跟随系统,之后记住选择 ----------
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $("btn-theme").textContent = theme === "dark" ? "☀️" : "🌙";
  $("btn-theme").title = theme === "dark" ? "切换到白天模式" : "切换到夜间模式";
}
const savedTheme = localStorage.getItem("theme")
  || (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
applyTheme(savedTheme);
$("btn-theme").onclick = () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  localStorage.setItem("theme", next);
  applyTheme(next);
};

sys("欢迎来到 AI 圆桌。请先在浏览器中打开并登录 claude.ai 与 chatgpt.com 各一个对话页,然后点击右上角「检测连接」。");
refreshStatus();
