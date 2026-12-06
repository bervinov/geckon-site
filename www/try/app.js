// A browser demo of geckon's interface: a small Rust project you can edit,
// geckon's command palette and file picker, a terminal and test runner that
// simulate `cargo test`, and an assistant that plays one scripted task.
// Nothing here calls a model or a server; everything lives in this page.
"use strict";

// ---------------------------------------------------------------- project

const PROJECT = {
  "src/auth.rs": `use crate::db::{Db, User};
use crate::http::Request;

#[derive(Debug, PartialEq)]
pub enum AuthError {
    Missing,
    Suspended,
}

pub struct Session {
    pub user_id: u64,
}

pub async fn login(req: &Request, db: &Db) -> Result<Session, AuthError> {
    let token = req.header("Authorization").ok_or(AuthError::Missing)?;
    let user = db.user_for(token).await.ok_or(AuthError::Missing)?;
    Ok(user.to_session())
}

impl User {
    fn to_session(&self) -> Session {
        Session { user_id: self.id }
    }
}
`,
  "src/db.rs": `use std::sync::Mutex;

#[derive(Clone)]
pub struct User {
    pub id: u64,
    pub name: String,
    pub token: String,
    pub suspended: bool,
}

pub struct Db {
    users: Mutex<Vec<User>>,
}

impl Db {
    pub async fn test() -> Db {
        Db { users: Mutex::new(Vec::new()) }
    }

    pub async fn add_user(&self, name: &str) -> User {
        let mut users = self.users.lock().unwrap();
        let user = User {
            id: users.len() as u64 + 1,
            name: name.to_string(),
            token: format!("token-{name}"),
            suspended: false,
        };
        users.push(user.clone());
        user
    }

    pub async fn suspend(&self, user: &User) {
        let mut users = self.users.lock().unwrap();
        if let Some(u) = users.iter_mut().find(|u| u.id == user.id) {
            u.suspended = true;
        }
    }

    pub async fn user_for(&self, token: &str) -> Option<User> {
        let users = self.users.lock().unwrap();
        users.iter().find(|u| u.token == token).cloned()
    }
}
`,
  "src/http.rs": `use std::collections::HashMap;

#[derive(Default)]
pub struct Request {
    headers: HashMap<String, String>,
}

impl Request {
    pub fn new() -> Request {
        Request::default()
    }

    pub fn with_token(token: &str) -> Request {
        let mut req = Request::new();
        req.headers.insert("Authorization".into(), token.into());
        req
    }

    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.get(name).map(String::as_str)
    }
}

pub enum Status {
    Unauthorized,
    Forbidden,
}

pub enum Response {
    Ok(u64),
    Error(Status),
}

impl Response {
    pub fn ok(session: crate::auth::Session) -> Response {
        Response::Ok(session.user_id)
    }

    pub fn status(status: Status) -> Response {
        Response::Error(status)
    }
}
`,
  "src/lib.rs": `pub mod auth;
pub mod db;
pub mod http;
pub mod server;
`,
  "src/server.rs": `use crate::auth::{login, AuthError};
use crate::db::Db;
use crate::http::{Request, Response, Status};

pub async fn handle(req: &Request, db: &Db) -> Response {
    match login(req, db).await {
        Ok(session) => Response::ok(session),
        Err(AuthError::Missing) => Response::status(Status::Unauthorized),
        Err(AuthError::Suspended) => Response::status(Status::Forbidden),
    }
}
`,
  "tests/login.rs": `use myapp::auth::{login, AuthError};
use myapp::db::Db;
use myapp::http::Request;

#[tokio::test]
async fn active_user_logs_in() {
    let db = Db::test().await;
    let user = db.add_user("ana").await;
    let req = Request::with_token(&user.token);
    assert!(login(&req, &db).await.is_ok());
}

#[tokio::test]
async fn missing_token_is_refused() {
    let db = Db::test().await;
    let req = Request::new();
    assert_eq!(login(&req, &db).await.err(), Some(AuthError::Missing));
}
`,
  "Cargo.toml": `[package]
name = "myapp"
version = "0.1.0"
edition = "2024"

[dependencies]

[dev-dependencies]
tokio = { version = "1", features = ["macros", "rt"] }
`,
  "README.md": `# myapp

A small project for trying geckon in the browser.

\`login\` in src/auth.rs lets a suspended user in. Ask the assistant
to fix it, or fix it yourself, then run the tests: Run Tests in
the command palette (F1), or \`cargo test\` in the terminal.
`,
};

const ORDER = ["src/auth.rs", "src/db.rs", "src/http.rs", "src/lib.rs", "src/server.rs", "tests/login.rs", "Cargo.toml", "README.md"];

// The assistant's edits.
const FIX = `    if user.suspended {
        return Err(AuthError::Suspended);
    }
`;
const NEW_TEST = `
#[tokio::test]
async fn suspended_user_is_refused() {
    let db = Db::test().await;
    let user = db.add_user("bo").await;
    db.suspend(&user).await;
    let req = Request::with_token(&user.token);
    assert_eq!(login(&req, &db).await.err(), Some(AuthError::Suspended));
}
`;

// ---------------------------------------------------------------- state

const S = {
  files: {},        // path -> { text, saved, ai: Set of line numbers (0-based) }
  open: [],         // paths, in tab order
  active: null,
  treeOpen: { src: true, tests: true },
  view: "terminal",
  tests: null,      // last run: { results: [...], compileError, secs }
  term: [],         // terminal lines: [cls, text]
  history: [], hIdx: 0,
  chat: [],         // rendered nodes are rebuilt from this
  scriptState: "idle", // idle | running | waiting | done
  fontSize: 13,
};

function freshFiles() {
  S.files = {};
  for (const p of ORDER) S.files[p] = { text: PROJECT[p], saved: PROJECT[p], ai: new Set() };
}

const $ = (id) => document.getElementById(id);
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

// ---------------------------------------------------------------- highlighting

const KW = new Set("as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while".split(" "));

function hlRust(line) {
  let out = "", i = 0;
  const re = /(\/\/.*)|("(?:\\.|[^"\\])*"?)|(#!?\[[^\]]*\]?)|(\b\d[\d_]*(?:\.\d+)?\b)|([A-Za-z_]\w*!?)|(->|=>|&|\?|\*)|([\s\S])/g;
  let m;
  while ((m = re.exec(line))) {
    const [tok, com, str, attr, num, word, op] = m;
    if (com) out += `<span class="m">${esc(com)}</span>`;
    else if (str) out += `<span class="s">${esc(str)}</span>`;
    else if (attr) out += `<span class="c">${esc(attr)}</span>`;
    else if (num) out += `<span class="c">${num}</span>`;
    else if (word) {
      const next = line.slice(re.lastIndex).match(/^\s*(\(|::<)/);
      if (word.endsWith("!")) out += `<span class="f">${word}</span>`;
      else if (KW.has(word)) out += `<span class="k">${word}</span>`;
      else if (/^[A-Z]/.test(word)) out += `<span class="t">${word}</span>`;
      else if (next) out += `<span class="f">${word}</span>`;
      else out += word;
    } else if (op) out += `<span class="o">${esc(op)}</span>`;
    else out += esc(tok);
    i = re.lastIndex;
  }
  return out;
}

function hlToml(line) {
  if (/^\s*#/.test(line)) return `<span class="m">${esc(line)}</span>`;
  if (/^\s*\[.*\]\s*$/.test(line)) return `<span class="t">${esc(line)}</span>`;
  return esc(line)
    .replace(/^(\s*[\w.-]+)(\s*=)/, '<span class="f">$1</span>$2')
    .replace(/("[^"]*")/g, '<span class="s">$1</span>');
}

function hlMarkdown(line) {
  if (/^#/.test(line)) return `<span class="k">${esc(line)}</span>`;
  return esc(line).replace(/(`[^`]*`)/g, '<span class="s">$1</span>');
}

function highlight(path, line) {
  if (path.endsWith(".rs")) return hlRust(line);
  if (path.endsWith(".toml")) return hlToml(line);
  if (path.endsWith(".md")) return hlMarkdown(line);
  return esc(line);
}

function language(path) {
  if (path.endsWith(".rs")) return "Rust";
  if (path.endsWith(".toml")) return "TOML";
  if (path.endsWith(".md")) return "Markdown";
  return "Plain Text";
}

// ---------------------------------------------------------------- editor

const src = $("src"), hl = $("hl"), gutter = $("gutter"), scroll = $("scroll");
let charW = 7.8;

function measure() {
  const probe = document.createElement("span");
  probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre;font:" + getComputedStyle(src).font;
  probe.textContent = "x".repeat(100);
  document.body.appendChild(probe);
  charW = probe.getBoundingClientRect().width / 100 || charW;
  probe.remove();
}

function caretLine() {
  return src.value.slice(0, src.selectionStart).split("\n").length - 1;
}

function renderEditor() {
  const path = S.active;
  $("empty").hidden = !!path;
  scroll.style.visibility = path ? "visible" : "hidden";
  if (!path) { hl.innerHTML = ""; gutter.innerHTML = ""; return; }
  const f = S.files[path];
  if (src.value !== f.text) src.value = f.text;
  const lines = f.text.split("\n");
  const cur = caretLine();
  let h = "", g = "";
  lines.forEach((l, i) => {
    const cls = ["l"];
    if (i === cur) cls.push("cur");
    if (f.ai.has(i)) cls.push("ai");
    h += `<div class="${cls.join(" ")}">${highlight(path, l) || " "}</div>`;
    g += `<div${i === cur ? ' class="cur"' : ""}>${i + 1}</div>`;
  });
  hl.innerHTML = h;
  gutter.innerHTML = g;
  renderStatusPos();
}

function updateCaret() {
  if (!S.active) return;
  const cur = caretLine();
  [...hl.children].forEach((d, i) => d.classList.toggle("cur", i === cur));
  [...gutter.children].forEach((d, i) => d.classList.toggle("cur", i === cur));
  renderStatusPos();
}

function ensureVisible() {
  const before = src.value.slice(0, src.selectionEnd);
  const line = before.split("\n").length - 1;
  const col = before.length - before.lastIndexOf("\n") - 1;
  const y = 6 + line * 20, x = col * charW + gutter.offsetWidth + 4;
  if (y < scroll.scrollTop + 20) scroll.scrollTop = Math.max(0, y - 40);
  else if (y + 40 > scroll.scrollTop + scroll.clientHeight) scroll.scrollTop = y + 60 - scroll.clientHeight;
  const left = scroll.scrollLeft + gutter.offsetWidth;
  if (x < left + 10) scroll.scrollLeft = Math.max(0, x - gutter.offsetWidth - 40);
  else if (x + 30 > scroll.scrollLeft + scroll.clientWidth) scroll.scrollLeft = x + 60 - scroll.clientWidth;
}

function insert(text, start = src.selectionStart, end = src.selectionEnd) {
  src.focus();
  src.setSelectionRange(start, end);
  // execCommand keeps the browser's undo history; setRangeText is the fallback.
  if (!document.execCommand || !document.execCommand("insertText", false, text)) {
    src.setRangeText(text, start, end, "end");
    onInput();
  }
}

function onInput() {
  const f = S.files[S.active];
  if (!f) return;
  f.text = src.value;
  if (f.ai.size) f.ai.clear();
  renderEditor();
  renderTabs();
  renderTree();
  renderStatus();
  ensureVisible();
}

function lineBounds(pos) {
  const v = src.value;
  const s = v.lastIndexOf("\n", pos - 1) + 1;
  let e = v.indexOf("\n", pos);
  if (e < 0) e = v.length;
  return [s, e];
}

function selectedLines() {
  const v = src.value;
  const s = v.lastIndexOf("\n", src.selectionStart - 1) + 1;
  let endPos = src.selectionEnd;
  if (endPos > s && v[endPos - 1] === "\n") endPos--;
  let e = v.indexOf("\n", endPos);
  if (e < 0) e = v.length;
  return [s, e];
}

function editLines(fn) {
  const [s, e] = selectedLines();
  const before = src.value.slice(s, e);
  const after = fn(before.split("\n")).join("\n");
  insert(after, s, e);
  src.setSelectionRange(s, s + after.length);
  updateCaret();
}

const actions = {
  toggleComment() {
    editLines((ls) => {
      const all = ls.filter((l) => l.trim()).every((l) => /^\s*\/\//.test(l));
      return ls.map((l) => (all ? l.replace(/^(\s*)\/\/ ?/, "$1") : l.trim() ? l.replace(/^(\s*)/, "$1// ") : l));
    });
  },
  indent() { editLines((ls) => ls.map((l) => "    " + l)); },
  outdent() { editLines((ls) => ls.map((l) => l.replace(/^ {1,4}/, ""))); },
  duplicateLine() {
    const [s, e] = selectedLines();
    const text = src.value.slice(s, e);
    insert("\n" + text, e, e);
  },
  deleteLine() {
    const [s, e] = selectedLines();
    const end = e < src.value.length ? e + 1 : e;
    const start = e >= src.value.length && s > 0 ? s - 1 : s;
    insert("", start, end);
  },
  moveLine(dir) {
    const v = src.value;
    const [s, e] = selectedLines();
    const block = v.slice(s, e);
    const caret = src.selectionStart - s;
    if (dir < 0) {
      if (s === 0) return;
      const [ps] = lineBounds(s - 1);
      const prev = v.slice(ps, s - 1);
      insert(block + "\n" + prev, ps, e);
      src.setSelectionRange(ps + caret, ps + caret);
    } else {
      if (e >= v.length) return;
      const [, ne] = lineBounds(e + 1);
      const next = v.slice(e + 1, ne);
      insert(next + "\n" + block, s, ne);
      const at = s + next.length + 1 + caret;
      src.setSelectionRange(at, at);
    }
    updateCaret();
  },
  newline() {
    const v = src.value, pos = src.selectionStart;
    const [ls] = lineBounds(pos);
    const line = v.slice(ls, pos);
    let ind = line.match(/^\s*/)[0];
    const opens = /[{(\[]\s*$/.test(line);
    const closes = /^\s*[})\]]/.test(v.slice(pos, v.indexOf("\n", pos) < 0 ? v.length : v.indexOf("\n", pos)));
    if (opens && closes) {
      insert("\n" + ind + "    " + "\n" + ind);
      const at = pos + 1 + ind.length + 4;
      src.setSelectionRange(at, at);
    } else {
      if (opens) ind += "    ";
      insert("\n" + ind);
    }
  },
  save(all) {
    const paths = all ? Object.keys(S.files) : S.active ? [S.active] : [];
    let n = 0;
    for (const p of paths) if (S.files[p].text !== S.files[p].saved) { S.files[p].saved = S.files[p].text; n++; }
    renderTabs(); renderTree();
    toast(n ? `Saved ${n === 1 ? (all ? "1 file" : S.active) : n + " files"}` : "Nothing to save");
  },
  closeTab(path = S.active) {
    if (!path) return;
    const f = S.files[path];
    if (f.text !== f.saved && !confirm(`${path} has unsaved changes. Close it and lose them?`)) return;
    if (f.text !== f.saved) f.text = f.saved;
    const i = S.open.indexOf(path);
    S.open.splice(i, 1);
    if (S.active === path) S.active = S.open[Math.min(i, S.open.length - 1)] || null;
    renderAll();
  },
  zoom(d) {
    S.fontSize = d === 0 ? 13 : Math.max(10, Math.min(20, S.fontSize + d));
    const lh = Math.round(S.fontSize * 1.54) + "px";
    document.querySelector(".inner").style.fontSize = S.fontSize + "px";
    document.querySelector(".inner").style.lineHeight = lh;
    const st = document.getElementById("zoomcss") || Object.assign(document.head.appendChild(document.createElement("style")), { id: "zoomcss" });
    st.textContent = `.gutter div,.hl .l{height:${lh}}`;
    measure();
  },
};

src.addEventListener("input", onInput);
src.addEventListener("keyup", updateCaret);
src.addEventListener("click", updateCaret);
src.addEventListener("focus", updateCaret);
document.addEventListener("selectionchange", () => { if (document.activeElement === src) updateCaret(); });

src.addEventListener("keydown", (e) => {
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (e.key === "Tab") {
    e.preventDefault();
    if (e.shiftKey) actions.outdent();
    else if (src.selectionStart !== src.selectionEnd && src.value.slice(src.selectionStart, src.selectionEnd).includes("\n")) actions.indent();
    else insert("    ");
  } else if (e.key === "Enter" && !mod && !e.altKey) {
    e.preventDefault();
    actions.newline();
  } else if (mod && e.key === "/") {
    e.preventDefault(); actions.toggleComment();
  } else if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
    e.preventDefault(); actions.moveLine(e.key === "ArrowUp" ? -1 : 1);
  } else if (mod && e.shiftKey && (e.key === "d" || e.key === "D")) {
    e.preventDefault(); actions.duplicateLine();
  } else if (mod && e.shiftKey && (e.key === "k" || e.key === "K")) {
    e.preventDefault(); actions.deleteLine();
  } else if (e.key === "}" && !mod) {
    // Outdent a closing brace typed on an otherwise empty line.
    const [ls] = lineBounds(src.selectionStart);
    const before = src.value.slice(ls, src.selectionStart);
    if (/^ {4,}$/.test(before) && src.selectionStart === src.selectionEnd) {
      e.preventDefault();
      insert(before.slice(4) + "}", ls, src.selectionStart);
    }
  }
});

function openFile(path, line) {
  if (!S.files[path]) return;
  if (!S.open.includes(path)) S.open.push(path);
  S.active = path;
  renderAll();
  src.focus();
  if (line != null) goToLine(line);
  else { src.setSelectionRange(0, 0); scroll.scrollTop = 0; scroll.scrollLeft = 0; updateCaret(); }
}

function goToLine(n, flash) {
  const lines = src.value.split("\n");
  n = Math.max(1, Math.min(lines.length, n));
  let pos = 0;
  for (let i = 0; i < n - 1; i++) pos += lines[i].length + 1;
  const ind = lines[n - 1].match(/^\s*/)[0].length;
  src.focus();
  src.setSelectionRange(pos + ind, pos + ind);
  updateCaret();
  ensureVisible();
  if (flash) {
    const d = hl.children[n - 1];
    if (d) { d.classList.add("flash"); setTimeout(() => d.classList.remove("flash"), 900); }
  }
}

// ---------------------------------------------------------------- tree and tabs

function renderTree() {
  const rows = $("rows");
  let h = "";
  const dirs = {};
  for (const p of ORDER) {
    const i = p.indexOf("/");
    const dir = i < 0 ? "" : p.slice(0, i);
    (dirs[dir] = dirs[dir] || []).push(p);
  }
  const fileRow = (p, pad) => {
    const f = S.files[p];
    const changed = f.text !== PROJECT[p];
    return `<button class="row${p === S.active ? " sel" : ""}" data-open="${p}" style="padding-left:${pad}px" type="button"><span class="a"></span>${p.split("/").pop()}${changed ? '<span class="mod">M</span>' : ""}</button>`;
  };
  for (const dir of ["src", "tests"]) {
    const open = S.treeOpen[dir];
    h += `<button class="row" data-dir="${dir}" style="padding-left:8px" type="button"><span class="a">${open ? "▾" : "▸"}</span>${dir}</button>`;
    if (open) for (const p of dirs[dir]) h += fileRow(p, 22);
  }
  for (const p of dirs[""]) h += fileRow(p, 8);
  rows.innerHTML = h;
}

$("rows").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.dir) { S.treeOpen[b.dataset.dir] = !S.treeOpen[b.dataset.dir]; renderTree(); }
  else openFile(b.dataset.open);
});

function renderTabs() {
  $("tabs").innerHTML = S.open.map((p) => {
    const dirty = S.files[p].text !== S.files[p].saved;
    return `<div class="tab${p === S.active ? " on" : ""}" data-tab="${p}" title="${p}">${p.split("/").pop()}<span class="x${dirty ? " dirty" : ""}" data-close="${p}" title="Close"><span class="dot"></span><span class="cross">×</span></span></div>`;
  }).join("");
  $("wtitle").textContent = (S.active ? S.active.split("/").pop() + " — " : "") + "myapp — geckon";
}

$("tabs").addEventListener("mousedown", (e) => {
  const x = e.target.closest("[data-close]");
  if (x) { e.preventDefault(); actions.closeTab(x.dataset.close); return; }
  const t = e.target.closest("[data-tab]");
  if (t) { e.preventDefault(); openFile(t.dataset.tab); }
});

// ---------------------------------------------------------------- status bar

function changedFiles() {
  return ORDER.filter((p) => S.files[p].text !== PROJECT[p]);
}

function renderStatusPos() {
  if (!S.active) { $("st-pos").textContent = ""; return; }
  const before = src.value.slice(0, src.selectionStart);
  const ln = before.split("\n").length;
  const col = before.length - before.lastIndexOf("\n");
  const total = src.value.split("\n").length - (src.value.endsWith("\n") ? 1 : 0);
  $("st-pos").textContent = `Ln ${ln}, Col ${col} · ${total} lines · ${language(S.active)}`;
}

function renderStatus() {
  const n = changedFiles().length;
  $("st-branch").textContent = "⎇ main" + (n ? ` · ${n}` : "");
  const f = S.active && S.files[S.active];
  $("st-path").textContent = S.active ? S.active + (f.text !== f.saved ? " ●" : "") : "";
  const probs = problems().length;
  $("st-problems").textContent = probs ? `Problems ${probs}` : "Problems";
  $("st-problems").style.color = probs ? "var(--err)" : "";
  const t = S.tests;
  if (!t) $("st-tests").textContent = "Tests";
  else if (t.compileError || t.results.some((r) => !r.ok)) { $("st-tests").textContent = "Tests ✗"; $("st-tests").style.color = "var(--err)"; }
  else { $("st-tests").textContent = "Tests ✓"; $("st-tests").style.color = ""; }
  $("st-files").classList.toggle("on", !$("tree").classList.contains("hidden"));
  $("st-ai").classList.toggle("on", !$("side").classList.contains("hidden"));
  $("st-pal").textContent = isMac ? "⇧⌘P" : "Ctrl+Shift+P";
  renderStatusPos();
}

$("st-files").onclick = () => togglePanel("tree");
$("st-ai").onclick = () => togglePanel("side");
$("st-term").onclick = () => showBottom("terminal", true);
$("st-tests").onclick = () => showBottom("tests", true);
$("st-problems").onclick = () => showBottom("problems", true);
$("st-pal").onclick = () => openPalette("commands");

function togglePanel(id, force) {
  const el = $(id);
  const hide = force === undefined ? !el.classList.contains("hidden") : !force;
  el.classList.toggle("hidden", hide);
  renderStatus();
  if (id === "side" && !hide) $("ask").focus();
}

// ---------------------------------------------------------------- problems (a brace check)

function problems() {
  const out = [];
  for (const p of ORDER) {
    if (!p.endsWith(".rs")) continue;
    const text = S.files[p].text.replace(/\/\/.*$/gm, "").replace(/"(?:\\.|[^"\\])*"/g, '""');
    const stack = [];
    const pairs = { ")": "(", "]": "[", "}": "{" };
    const lines = text.split("\n");
    let bad = null;
    lines.forEach((l, i) => {
      for (const ch of l) {
        if (bad) return;
        if ("([{".includes(ch)) stack.push([ch, i]);
        else if (pairs[ch]) {
          const top = stack.pop();
          if (!top || top[0] !== pairs[ch]) bad = { line: i + 1, msg: `unexpected closing delimiter: \`${ch}\`` };
        }
      }
    });
    if (!bad && stack.length) bad = { line: stack[stack.length - 1][1] + 1, msg: `this file contains an unclosed delimiter` };
    if (bad) out.push({ path: p, ...bad });
  }
  return out;
}

// ---------------------------------------------------------------- tests (simulated)

function findTests() {
  const text = S.files["tests/login.rs"].text;
  const lines = text.split("\n");
  const tests = [];
  lines.forEach((l, i) => {
    const m = l.match(/^\s*(?:async\s+)?fn\s+(\w+)\s*\(/);
    if (m && i > 0 && /#\[(tokio::)?test\]/.test(lines[i - 1])) {
      let assertLine = i + 1;
      for (let j = i + 1; j < lines.length && !/^\}/.test(lines[j]); j++) if (/assert/.test(lines[j])) { assertLine = j + 1; break; }
      tests.push({ name: m[1], line: i + 1, assertLine });
    }
  });
  return tests;
}

function suspendedRefused() {
  const auth = S.files["src/auth.rs"].text.replace(/\/\/.*$/gm, "");
  const login = auth.slice(auth.indexOf("fn login"), auth.indexOf("impl User") > 0 ? auth.indexOf("impl User") : undefined);
  return /if\s+user\.suspended\s*\{[^}]*return\s+Err\(\s*AuthError::Suspended\s*\)/.test(login)
    || /user\.suspended[\s\S]*Err\(\s*AuthError::Suspended\s*\)/.test(login);
}

function runTests() {
  const probs = problems();
  const secs = (1.2 + Math.random() * 0.8).toFixed(2);
  if (probs.length) {
    S.tests = { results: [], compileError: probs[0], secs };
  } else {
    const fixed = suspendedRefused();
    const results = findTests().map((t) => {
      if (/suspend/.test(t.name) && !fixed) {
        return { ...t, ok: false, msg: `thread '${t.name}' panicked at tests/login.rs:${t.assertLine}:5:\nassertion \`left == right\` failed\n  left: None\n right: Some(Suspended)` };
      }
      return { ...t, ok: true };
    });
    S.tests = { results, compileError: null, secs };
  }
  renderStatus();
  return S.tests;
}

function testOutput(t) {
  const out = [["d", "   Compiling myapp v0.1.0 (~/myapp)"]];
  if (t.compileError) {
    const e = t.compileError;
    out.push(["e", `error: ${e.msg}`], ["", `  --> ${e.path}:${e.line}`], ["e", "error: could not compile `myapp` (lib) due to 1 previous error"]);
    return out;
  }
  out.push(["d", `    Finished \`test\` profile [unoptimized + debuginfo] target(s) in ${t.secs}s`], ["d", "     Running tests/login.rs (target/debug/deps/login-5f3a9c)"], ["", ""], ["", `running ${t.results.length} test${t.results.length === 1 ? "" : "s"}`]);
  for (const r of t.results) out.push([r.ok ? "" : "", `test ${r.name} ... `], [r.ok ? "ok" : "e", r.ok ? "ok" : "FAILED", true]);
  const failed = t.results.filter((r) => !r.ok);
  if (failed.length) {
    out.push(["", ""], ["", "failures:"], ["", ""]);
    for (const r of failed) out.push(["", `---- ${r.name} stdout ----`], ["", r.msg], ["", ""]);
  }
  out.push(["", ""], [failed.length ? "e" : "ok", `test result: ${failed.length ? "FAILED" : "ok"}. ${t.results.length - failed.length} passed; ${failed.length} failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.0${Math.floor(Math.random() * 8) + 1}s`]);
  return out;
}

// ---------------------------------------------------------------- bottom panel

function showBottom(view, toggle) {
  const b = $("bottom");
  if (toggle && S.view === view && !b.classList.contains("hidden")) { b.classList.add("hidden"); return; }
  b.classList.remove("hidden");
  S.view = view;
  renderBottom();
  if (view === "terminal") focusTerm();
}

document.querySelector(".bt").addEventListener("click", (e) => {
  const t = e.target.closest("[data-view]");
  if (t) showBottom(t.dataset.view);
});
$("runtests").onclick = () => runTestsInTerminal();

function renderBottom() {
  document.querySelectorAll(".bt .t").forEach((t) => t.classList.toggle("on", t.dataset.view === S.view));
  const v = $("bview");
  if (S.view === "terminal") {
    let h = "";
    for (const [cls, text, joinPrev] of S.term) {
      const span = `<span class="${cls}">${esc(text)}</span>`;
      h += joinPrev ? span : (h ? "\n" : "") + span;
    }
    v.innerHTML = `<div class="term" id="term">${h}${h ? "\n" : ""}<div class="in"><span class="p">myapp $&nbsp;</span><input id="tin" spellcheck="false" autocomplete="off" aria-label="Terminal"></div></div>`;
    v.scrollTop = v.scrollHeight;
    $("tin").addEventListener("keydown", termKey);
  } else if (S.view === "tests") {
    const t = S.tests;
    if (!t) { v.innerHTML = `<div class="tl"><div class="sum">No run yet. <button class="link" onclick="runTestsInTerminal()">Run Tests</button></div></div>`; return; }
    if (t.compileError) {
      const e = t.compileError;
      v.innerHTML = `<div class="tl"><div class="sum fail">Did not compile</div><div class="r" data-goto="${e.path}:${e.line}"><span class="fail">✗</span>${esc(e.path)}:${e.line} — ${esc(e.msg)}</div></div>`;
      return;
    }
    const failed = t.results.filter((r) => !r.ok).length;
    let h = `<div class="tl"><div class="sum">${failed ? `<span class="fail">${failed} of ${t.results.length} tests failed</span>` : `<span class="pass">${t.results.length} of ${t.results.length} tests passed</span>`} · ${t.secs} s</div>`;
    for (const r of t.results) {
      h += `<div class="r" data-goto="tests/login.rs:${r.ok ? r.line : r.assertLine}"><span class="${r.ok ? "pass" : "fail"}">${r.ok ? "✓" : "✗"}</span>${r.name}</div>`;
      if (!r.ok) h += `<div class="msg">${esc(r.msg)}</div>`;
    }
    v.innerHTML = h + "</div>";
  } else {
    const ps = problems();
    v.innerHTML = `<div class="tl">${ps.length ? ps.map((p) => `<div class="r" data-goto="${p.path}:${p.line}"><span class="fail">●</span>${esc(p.msg)} <span class="note">${p.path}:${p.line}</span></div>`).join("") : '<div class="sum">No problems.</div>'}</div>`;
  }
}

$("bview").addEventListener("click", (e) => {
  const r = e.target.closest("[data-goto]");
  if (r) { const [p, l] = r.dataset.goto.split(":"); openFile(p); goToLine(+l, true); return; }
  if (S.view === "terminal" && !window.getSelection().toString()) focusTerm();
});

function focusTerm() { const i = $("tin"); if (i) i.focus(); }

function termPrint(lines) { S.term.push(...lines); }

const TERM_HELP = [
  ["", "This terminal is part of the demo and knows a few commands:"],
  ["", "  cargo test     run the tests (simulated, from the files as you edited them)"],
  ["", "  git status     the files you changed"],
  ["", "  git diff       what you changed"],
  ["", "  ls [dir]       list files"],
  ["", "  cat <file>     print a file"],
  ["", "  clear          clear the terminal"],
];

function runCommand(line) {
  const cmd = line.trim();
  termPrint([["p", "myapp $ "], ["", cmd, true]]);
  if (!cmd) return;
  const [name, ...args] = cmd.split(/\s+/);
  if (cmd === "clear") { S.term = []; return; }
  if (cmd === "help") { termPrint(TERM_HELP); return; }
  if (/^cargo (test|t)\b/.test(cmd)) { termPrint(testOutput(runTests())); return; }
  if (/^cargo (build|check|b|c)\b/.test(cmd)) {
    const ps = problems();
    termPrint(ps.length ? [["e", `error: ${ps[0].msg}`], ["", `  --> ${ps[0].path}:${ps[0].line}`]] : [["d", "    Checking myapp v0.1.0 (~/myapp)"], ["d", "    Finished `dev` profile [unoptimized + debuginfo] target(s) in 0.41s"]]);
    return;
  }
  if (cmd === "git status") {
    const ch = changedFiles();
    termPrint([["", "On branch main"], ...(ch.length ? [["", "Changes not staged for commit:"], ...ch.map((p) => ["e", `\tmodified:   ${p}`])] : [["", "nothing to commit, working tree clean"]])]);
    return;
  }
  if (cmd === "git diff") {
    const out = [];
    for (const p of changedFiles()) {
      out.push(["", `diff --git a/${p} b/${p}`]);
      for (const [k, l] of diffLines(PROJECT[p], S.files[p].text)) out.push([k === "+" ? "ok" : k === "-" ? "e" : "d", k + l]);
    }
    termPrint(out.length ? out : [["d", "(no changes)"]]);
    return;
  }
  if (name === "ls") {
    const dir = (args[0] || "").replace(/\/$/, "");
    const names = dir ? ORDER.filter((p) => p.startsWith(dir + "/")).map((p) => p.slice(dir.length + 1)) : ["src", "tests", "Cargo.toml", "README.md"];
    termPrint(names.length ? [["", names.join("  ")]] : [["e", `ls: ${dir}: No such file or directory`]]);
    return;
  }
  if (name === "cat") {
    const f = S.files[args[0]];
    termPrint(f ? f.text.replace(/\n$/, "").split("\n").map((l) => ["", l]) : [["e", `cat: ${args[0] || ""}: No such file or directory`]]);
    return;
  }
  if (name === "pwd") { termPrint([["", "~/myapp"]]); return; }
  if (name === "echo") { termPrint([["", args.join(" ")]]); return; }
  termPrint([["e", `${name}: not available in this demo`], ["d", "Type help to see what this terminal can run."]]);
}

function termKey(e) {
  if (e.key === "Enter") {
    const v = e.target.value;
    if (v.trim()) { S.history.push(v); }
    S.hIdx = S.history.length;
    runCommand(v);
    renderBottom();
    focusTerm();
  } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    e.preventDefault();
    S.hIdx = Math.max(0, Math.min(S.history.length, S.hIdx + (e.key === "ArrowUp" ? -1 : 1)));
    e.target.value = S.history[S.hIdx] || "";
  } else if (e.key === "l" && e.ctrlKey) {
    e.preventDefault(); S.term = []; renderBottom(); focusTerm();
  }
}

function runTestsInTerminal() {
  $("bottom").classList.remove("hidden");
  S.view = "terminal";
  runCommand("cargo test");
  renderBottom();
  // Show the result where geckon would: the tests panel, once it is in.
  setTimeout(() => { S.view = "tests"; renderBottom(); }, 900);
}
window.runTestsInTerminal = runTestsInTerminal;

// A line diff, small and good enough for these files.
function diffLines(a, b) {
  const A = a.split("\n"), B = b.split("\n");
  const n = A.length, m = B.length;
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { out.push([" ", A[i]]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push(["-", A[i++]]);
    else out.push(["+", B[j++]]);
  }
  while (i < n) out.push(["-", A[i++]]);
  while (j < m) out.push(["+", B[j++]]);
  // Keep two lines of context around each change.
  const keep = new Set();
  out.forEach(([k], idx) => { if (k !== " ") for (let d = -2; d <= 2; d++) keep.add(idx + d); });
  return out.filter((_, idx) => keep.has(idx));
}

// ---------------------------------------------------------------- palette and picker

const KEYS = isMac
  ? { cmd: "⌘", shift: "⇧", alt: "⌥", ctrl: "⌃" }
  : { cmd: "Ctrl+", shift: "Shift+", alt: "Alt+", ctrl: "Ctrl+" };
const key = (s) => s.replace(/⇧/g, KEYS.shift).replace(/⌘/g, KEYS.cmd).replace(/⌥/g, KEYS.alt);

// Names and keys as in geckon's palette.rs and workspace.rs. Only commands this
// demo can do are listed.
const COMMANDS = [
  ["Go to File…", "⌘P", () => openPalette("files")],
  ["Go to Line…", "", () => openPalette("line")],
  ["Save", "⌘S", () => actions.save(false)],
  ["Save All", "⌥⌘S", () => actions.save(true)],
  ["Close Tab", "", () => actions.closeTab()],
  ["Next Tab", "", () => cycleTab(1)],
  ["Previous Tab", "", () => cycleTab(-1)],
  ["Toggle File Tree", "⌘B", () => togglePanel("tree")],
  ["Toggle AI Panel", "⌘L", () => togglePanel("side")],
  ["Toggle Terminal", "⌃`", () => showBottom("terminal", true)],
  ["Show Tests", "", () => showBottom("tests")],
  ["Run Tests", "", () => runTestsInTerminal()],
  ["Show Problems", "⇧⌘M", () => showBottom("problems")],
  ["Fix Problem with AI", "⇧⌘.", () => fixWithAi()],
  ["Review Assistant's Changes", "⇧⌘R", () => reviewChanges()],
  ["Toggle Comment", "⌘/", () => withEditor(actions.toggleComment)],
  ["Duplicate Line", "", () => withEditor(actions.duplicateLine)],
  ["Delete Line", "", () => withEditor(actions.deleteLine)],
  ["Move Line Up", "⌥↑", () => withEditor(() => actions.moveLine(-1))],
  ["Move Line Down", "⌥↓", () => withEditor(() => actions.moveLine(1))],
  ["Select All", "⌘A", () => withEditor(() => src.select())],
  ["Undo", "⌘Z", () => withEditor(() => document.execCommand("undo"))],
  ["Redo", "⇧⌘Z", () => withEditor(() => document.execCommand("redo"))],
  ["Bigger Text", "⌘=", () => actions.zoom(1)],
  ["Smaller Text", "⌘-", () => actions.zoom(-1)],
  ["Usual Text Size", "", () => actions.zoom(0)],
];

function withEditor(fn) { if (!S.active) { toast("Open a file first"); return; } src.focus(); fn(); }
function cycleTab(d) {
  if (!S.open.length) return;
  const i = S.open.indexOf(S.active);
  openFile(S.open[(i + d + S.open.length) % S.open.length]);
}

// Fuzzy match: every query letter in order; returns marked text and a score.
function fuzzy(q, text) {
  if (!q) return { html: esc(text), score: 0 };
  const lt = text.toLowerCase(), lq = q.toLowerCase();
  let at = 0, score = 0, last = -2, html = "";
  const hits = new Set();
  for (const ch of lq) {
    if (ch === " ") continue;
    const i = lt.indexOf(ch, at);
    if (i < 0) return null;
    hits.add(i);
    score += i === last + 1 ? 3 : 1;
    if (i === 0 || /[\s/._-]/.test(text[i - 1])) score += 2;
    last = i; at = i + 1;
  }
  for (let i = 0; i < text.length; i++) html += hits.has(i) ? `<b>${esc(text[i])}</b>` : esc(text[i]);
  return { html, score: score - text.length * 0.01 };
}

let pal = null;

function openPalette(mode) {
  closePalette();
  const veil = document.createElement("div");
  veil.className = "veil";
  veil.innerHTML = `<div class="pal"><input id="palin" spellcheck="false" autocomplete="off"><div class="list" id="pallist"></div></div>`;
  $("win").appendChild(veil);
  const input = veil.querySelector("input");
  input.placeholder = mode === "files" ? "Go to file" : mode === "line" ? "Go to line: type a number" : "Run a command";
  pal = { veil, mode, sel: 0, items: [], restore: document.activeElement };
  input.addEventListener("input", () => { pal.sel = 0; renderPalette(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); pal.sel = Math.min(pal.items.length - 1, pal.sel + 1); renderPalette(true); }
    else if (e.key === "ArrowUp") { e.preventDefault(); pal.sel = Math.max(0, pal.sel - 1); renderPalette(true); }
    else if (e.key === "Enter") { e.preventDefault(); choose(pal.sel); }
    else if (e.key === "Escape") { e.preventDefault(); closePalette(true); }
  });
  veil.addEventListener("mousedown", (e) => {
    const it = e.target.closest("[data-i]");
    if (it) { e.preventDefault(); choose(+it.dataset.i); }
    else if (!e.target.closest(".pal")) closePalette(true);
  });
  renderPalette();
  input.focus();
}

function renderPalette(keepScroll) {
  const q = $("palin").value;
  let items = [];
  if (pal.mode === "commands") {
    items = COMMANDS.map(([name, k, run]) => ({ m: fuzzy(q, name), k, run })).filter((x) => x.m);
    if (q) items.sort((a, b) => b.m.score - a.m.score);
    items = items.map((x) => ({ html: x.m.html, key: x.k ? key(x.k) : "", run: x.run }));
  } else if (pal.mode === "files") {
    items = ORDER.map((p) => ({ m: fuzzy(q, p), p })).filter((x) => x.m);
    if (q) items.sort((a, b) => b.m.score - a.m.score);
    else items.sort((a, b) => (S.open.includes(b.p) ? 1 : 0) - (S.open.includes(a.p) ? 1 : 0));
    items = items.map((x) => ({ html: `${x.m.html}`, key: S.files[x.p].text !== S.files[x.p].saved ? "●" : "", run: () => openFile(x.p) }));
  } else {
    const n = parseInt(q, 10);
    const total = S.active ? src.value.split("\n").length : 0;
    items = S.active ? (n ? [{ html: `Go to line ${Math.min(n, total)}`, key: "", run: () => goToLine(n, true) }] : [{ html: `<span class="sub">Type a line number between 1 and ${total}</span>`, key: "", run: () => {} }]) : [{ html: '<span class="sub">Open a file first</span>', key: "", run: () => {} }];
  }
  pal.items = items;
  const list = $("pallist");
  list.innerHTML = items.length
    ? items.map((it, i) => `<div class="it${i === pal.sel ? " on" : ""}" data-i="${i}"><span>${it.html}</span><span class="key">${it.key}</span></div>`).join("")
    : '<div class="none">No matches</div>';
  const on = list.querySelector(".on");
  if (on && keepScroll) on.scrollIntoView({ block: "nearest" });
}

function choose(i) {
  const it = pal && pal.items[i];
  if (!it) return;
  closePalette(false);
  it.run();
}

function closePalette(restore) {
  if (!pal) return;
  const r = pal.restore;
  pal.veil.remove();
  pal = null;
  if (restore && r && r.focus) r.focus();
}

// ---------------------------------------------------------------- global keys

document.addEventListener("keydown", (e) => {
  const mod = isMac ? e.metaKey : e.ctrlKey;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  let run = null;
  if (e.key === "F1" || (mod && e.shiftKey && k === "p")) run = () => openPalette("commands");
  else if (mod && !e.shiftKey && k === "p") run = () => openPalette("files");
  else if (mod && !e.shiftKey && !e.altKey && k === "s") run = () => actions.save(false);
  else if (mod && e.altKey && (k === "s" || e.code === "KeyS")) run = () => actions.save(true);
  else if (mod && !e.shiftKey && k === "b") run = () => togglePanel("tree");
  else if (mod && !e.shiftKey && k === "l") run = () => togglePanel("side");
  else if (mod && e.shiftKey && k === "m") run = () => showBottom("problems");
  else if (mod && e.shiftKey && k === "r") run = () => reviewChanges();
  else if (mod && e.shiftKey && (k === "." || k === ">")) run = () => fixWithAi();
  else if (e.ctrlKey && (e.key === "`" || e.code === "Backquote")) run = () => showBottom("terminal", true);
  else if (mod && (k === "=" || k === "+")) run = () => actions.zoom(1);
  else if (mod && k === "-") run = () => actions.zoom(-1);
  else if (e.key === "Escape" && pal) run = () => closePalette(true);
  if (run) { e.preventDefault(); e.stopPropagation(); run(); }
}, true);

// ---------------------------------------------------------------- assistant (scripted)

const msgs = $("msgs");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let scriptRun = 0;

function addMsg(html, cls = "") {
  const d = document.createElement("div");
  if (cls) d.className = cls;
  d.innerHTML = html;
  msgs.appendChild(d);
  msgs.scrollTop = msgs.scrollHeight;
  return d;
}

async function typeOut(html, run) {
  // Reveal the reply a few words at a time, as a streamed answer would appear.
  const d = addMsg("", "typing");
  const parts = html.split(/(\s+)/);
  let shown = "";
  for (let i = 0; i < parts.length; i++) {
    if (run !== scriptRun) return d;
    shown += parts[i];
    if (i % 4 === 0 || i === parts.length - 1) {
      d.innerHTML = closeTags(shown);
      msgs.scrollTop = msgs.scrollHeight;
      await wait(28);
    }
  }
  d.innerHTML = html;
  d.classList.remove("typing");
  return d;
}

function closeTags(s) {
  const open = (s.match(/<code>/g) || []).length - (s.match(/<\/code>/g) || []).length;
  return s.replace(/<[^>]*$/, "") + "</code>".repeat(Math.max(0, open));
}

function resetChat() {
  scriptRun++;
  S.scriptState = "idle";
  msgs.innerHTML = "";
  addMsg(`<div class="note">This assistant plays one scripted task, to show how geckon's works. In geckon it is a real model (Claude, with your own API key) that reads, edits, runs commands after you allow them, and checks its work.</div>`);
  const b = addMsg(`<button class="suggest" type="button">A suspended user can still log in. Fix it and add a test.</button>`);
  b.querySelector("button").onclick = () => startScript();
}
$("newchat").onclick = resetChat;

function diffCard(path, added, label) {
  const shown = added.replace(/^\n+|\n+$/g, "").split("\n");
  const lines = shown.map((l) => `<div class="ad">+${esc(l)}</div>`).join("");
  return `<div class="card"><div class="h"><span>${label} ${esc(path)}</span><span class="pass">+${shown.length}</span></div><div class="d">${lines}</div></div>`;
}

function applyEdit(path, findLine, text) {
  // Insert `text` after the first line matching findLine; mark the new lines.
  const f = S.files[path];
  const lines = f.text.split("\n");
  let at;
  if (findLine) {
    at = lines.findIndex((l) => findLine.test(l));
    at = at < 0 ? lines.length - 1 : at + 1;
  } else {
    while (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
    at = lines.length;
    lines.push("");
  }
  const add = text.replace(/\n$/, "").split("\n");
  lines.splice(at, 0, ...add);
  f.text = lines.join("\n");
  f.ai = new Set(add.map((_, i) => at + i).filter((i) => lines[i].trim()));
  if (!S.open.includes(path)) S.open.push(path);
  S.active = path;
  renderAll();
  goToLine(at + 1, false);
  return at;
}

async function startScript(textFromUser) {
  if (S.scriptState === "running" || S.scriptState === "waiting") return;
  const run = ++scriptRun;
  S.scriptState = "running";
  msgs.querySelectorAll(".suggest").forEach((b) => b.parentElement.remove());
  addMsg(esc(textFromUser || "A suspended user can still log in. Fix it and add a test."), "user");
  await wait(500); if (run !== scriptRun) return;
  addMsg("Read src/auth.rs", "note");
  await wait(450); if (run !== scriptRun) return;
  const hits = ORDER.reduce((n, p) => n + (S.files[p].text.match(/suspend/g) || []).length, 0);
  const inFiles = ORDER.filter((p) => /suspend/.test(S.files[p].text)).length;
  addMsg(`Searched the project for “suspended” · ${hits} matches in ${inFiles} files`, "note");
  await wait(500); if (run !== scriptRun) return;

  const alreadyFixed = suspendedRefused();
  const hasTest = findTests().some((t) => /suspend/.test(t.name));
  if (!alreadyFixed) {
    await typeOut("<code>login</code> finds the user by token but never looks at <code>user.suspended</code>, so a suspended user gets a session. I'll refuse them with <code>AuthError::Suspended</code>, which the server already turns into 403 Forbidden, and add a test.", run);
    if (run !== scriptRun) return;
    await wait(300);
    addMsg(diffCard("src/auth.rs", FIX, "Edited"));
    applyEdit("src/auth.rs", /let user = db\.user_for/, FIX);
  } else {
    await typeOut("<code>login</code> already refuses suspended users: someone fixed it. I'll make sure a test covers it.", run);
  }
  await wait(500); if (run !== scriptRun) return;
  if (!hasTest) {
    addMsg(diffCard("tests/login.rs", NEW_TEST, "Edited"));
    applyEdit("tests/login.rs", null, NEW_TEST);
  } else {
    addMsg("tests/login.rs already has <code>suspended_user_is_refused</code>.", "note");
  }
  await wait(500); if (run !== scriptRun) return;

  S.scriptState = "waiting";
  const card = addMsg(`<div class="card wait"><div class="h"><span>Run this command?</span></div><div class="b">$ cargo test</div><div class="acts"><button class="pbtn" type="button" data-a="allow">Allow</button><button class="gbtn" type="button" data-a="deny">Deny</button></div></div>`);
  card.querySelector(".acts").addEventListener("click", async (e) => {
    const a = e.target.closest("[data-a]");
    if (!a || S.scriptState !== "waiting") return;
    card.querySelector(".acts").remove();
    card.querySelector(".card").classList.remove("wait");
    if (a.dataset.a === "deny") {
      card.querySelector(".h span").textContent = "Command denied";
      S.scriptState = "done";
      await typeOut("I didn't run it. You can run the tests yourself: <code>cargo test</code> in the terminal, or Run Tests in the command palette.", run);
      return;
    }
    card.querySelector(".h span").textContent = "Ran a command";
    S.scriptState = "running";
    runTestsInTerminal();
    await wait(700); if (run !== scriptRun) return;
    const t = S.tests;
    const failed = t.compileError ? 1 : t.results.filter((r) => !r.ok).length;
    const sum = t.compileError ? "did not compile" : failed ? `${failed} of ${t.results.length} failed` : `${t.results.length} passed`;
    card.querySelector(".card").insertAdjacentHTML("beforeend", `<div class="b ${failed ? "fail" : "pass"}">test result: ${sum}</div>`);
    S.scriptState = "done";
    if (failed) {
      await typeOut(`The tests don't pass: ${t.compileError ? `${esc(t.compileError.path)} has ${esc(t.compileError.msg)} at line ${t.compileError.line}` : "the suspended user still gets in"}. In geckon I would read the failure and try again; in this demo the script stops here, so it's yours to fix.`, run);
    } else {
      await typeOut(`All ${t.results.length} tests pass. A suspended user now gets <code>AuthError::Suspended</code>, and <code>suspended_user_is_refused</code> checks it. The new lines are tinted green; the edits are not saved yet (⌘S, or Save All ⌥⌘S).`, run);
    }
  });
}

$("ask").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.shiftKey) return;
  e.preventDefault();
  const text = e.target.value.trim();
  if (!text) return;
  e.target.value = "";
  if (S.scriptState === "idle" && /suspend|fix|bug|login|log in/i.test(text)) { startScript(text); return; }
  addMsg(esc(text), "user");
  const run = scriptRun;
  setTimeout(() => {
    if (run !== scriptRun) return;
    typeOut(S.scriptState === "idle"
      ? "In this demo I can only play one task: fixing the suspended user who can still log in. Ask me about that (or press the suggestion in a new chat). In geckon you ask anything, and a real model answers."
      : "This demo's assistant has played its one task. In geckon you would keep the conversation going with a real model. Press New chat to see the task again.", run);
  }, 400);
});

function fixWithAi() {
  togglePanel("side", true);
  if (S.scriptState === "idle") startScript("Fix the problem: a suspended user can still log in.");
  else toast("The scripted task has already run. Press New chat to play it again.");
}

function reviewChanges() {
  const ch = changedFiles();
  if (!ch.length) { toast("No changes to review"); return; }
  $("bottom").classList.remove("hidden");
  S.view = "terminal";
  runCommand("git diff");
  renderBottom();
  toast(`${ch.length} changed file${ch.length === 1 ? "" : "s"}; the diff is in the terminal`);
}

// ---------------------------------------------------------------- misc

let toastTimer = 0;
function toast(text) {
  const t = $("toast");
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 1800);
}

function renderAll() {
  renderTree(); renderTabs(); renderEditor(); renderStatus();
  if (!$("bottom").classList.contains("hidden")) renderBottom();
}

function reset() {
  freshFiles();
  S.open = ["src/auth.rs", "tests/login.rs"];
  S.active = "src/auth.rs";
  S.tests = null;
  S.term = [["d", "Welcome to the geckon demo. Type help for the commands this terminal knows."]];
  S.view = "terminal";
  ["tree", "side", "bottom"].forEach((id) => $(id).classList.remove("hidden"));
  resetChat();
  renderAll();
  renderBottom();
  goToLine(15);
  scroll.scrollTop = 0;
}

$("reset").onclick = () => { if (!changedFiles().length || confirm("Reset the demo? Your edits will be lost.")) reset(); };

measure();
if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure);
reset();
