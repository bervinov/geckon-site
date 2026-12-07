// geckon's window, drawn in the browser. Its parts follow geckon's own code
// (see the CSS above .gk); the files say what geckon is (docs.js), and src/
// with tests/ is a small Rust project with a bug for the assistant to fix.
// Nothing here calls a model or a server: the editor is real, the terminal
// and the tests are simulated, and the assistant plays one script.
(function () {
"use strict";

// ---------------------------------------------------------------- project

const RUST = {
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
`,
  "src/lib.rs": `pub mod auth;
pub mod db;
pub mod http;
`,
  "tests/login.rs": `use tour::auth::{login, AuthError};
use tour::db::Db;
use tour::http::Request;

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
name = "tour"
version = "0.1.0"
edition = "2024"

[dependencies]

[dev-dependencies]
tokio = { version = "1", features = ["macros", "rt"] }
`,
};

const PROJECT = Object.assign({}, window.GECKON_DOCS, RUST);
const PATHS = Object.keys(PROJECT);
const FOLDER = "tour";

// The assistant's edits.
const FIX = `    if user.suspended {
        return Err(AuthError::Suspended);
    }`;
const NEW_TEST = `
#[tokio::test]
async fn suspended_user_is_refused() {
    let db = Db::test().await;
    let user = db.add_user("bo").await;
    db.suspend(&user).await;
    let req = Request::with_token(&user.token);
    assert_eq!(login(&req, &db).await.err(), Some(AuthError::Suspended));
}`;

// ---------------------------------------------------------------- state

const S = {
  files: {},                  // path -> { text, saved, ai: Set of 0-based lines }
  open: [], active: null,
  treeOpen: { docs: true, src: true, tests: true },
  side: "files", sideShown: true, aiShown: true, termShown: false,
  tests: null,                // { results, compileError, secs, byAssistant } or { running: true }
  term: [], history: [], hIdx: 0,
  script: "idle",             // idle | running | asking | done
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const narrow = () => window.matchMedia("(max-width: 760px)").matches;
const win = $("editor-window");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function freshFiles() {
  S.files = {};
  for (const p of PATHS) S.files[p] = { text: PROJECT[p], saved: PROJECT[p], ai: new Set() };
}
const changed = () => PATHS.filter((p) => S.files[p].text !== PROJECT[p]);
const dirty = (p) => S.files[p].text !== S.files[p].saved;
const base = (p) => p.split("/").pop();

// ---------------------------------------------------------------- highlighting

const KW = new Set("as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while".split(" "));

function hlRust(line) {
  let out = "", m;
  const re = /(\/\/.*)|("(?:\\.|[^"\\])*"?)|(#!?\[[^\]]*\]?)|(\b\d[\d_]*(?:\.\d+)?\b)|([A-Za-z_]\w*!?)|(->|=>|&|\?|\*|::)|([\s\S])/g;
  while ((m = re.exec(line))) {
    const [t, com, str, attr, num, id, op] = m;
    if (com) out += `<span class="m">${esc(t)}</span>`;
    else if (str) out += `<span class="s">${esc(t)}</span>`;
    else if (attr) out += `<span class="m">${esc(t)}</span>`;
    else if (num) out += `<span class="c">${esc(t)}</span>`;
    else if (id) {
      const next = line.slice(re.lastIndex).match(/^\s*\(/);
      if (KW.has(id)) out += `<span class="k">${id}</span>`;
      else if (/!$/.test(id) || next) out += `<span class="f">${esc(id)}</span>`;
      else if (/^[A-Z]/.test(id)) out += `<span class="t">${esc(id)}</span>`;
      else out += esc(id);
    } else if (op) out += `<span class="o">${esc(t)}</span>`;
    else out += /[{}()[\];,.<>:=]/.test(t) ? `<span class="p">${esc(t)}</span>` : esc(t);
  }
  return out;
}
function hlToml(line) {
  if (/^\s*#/.test(line)) return `<span class="m">${esc(line)}</span>`;
  if (/^\s*\[.*\]\s*$/.test(line)) return `<span class="t">${esc(line)}</span>`;
  return esc(line).replace(/^(\s*[\w-]+)(\s*=)/, '<span class="f">$1</span><span class="o">$2</span>').replace(/(&quot;[^&]*&quot;)/g, '<span class="s">$1</span>');
}
function hlMarkdown(line) {
  if (/^#/.test(line)) return `<span class="k">${esc(line)}</span>`;
  if (/^ {4}/.test(line)) return `<span class="s">${esc(line)}</span>`;
  return esc(line).replace(/^(\s*-)/, '<span class="o">$1</span>').replace(/(`[^`]*`)/g, '<span class="s">$1</span>').replace(/(https?:\/\/\S+)/g, '<span class="f">$1</span>');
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
  return "Plain text";
}

// ---------------------------------------------------------------- editor

const src = $("gk-src"), hl = $("gk-hl"), gutter = $("gk-gutter"), scroll = $("gk-scroll");
let charW = 7.83;

function measure() {
  const probe = document.createElement("span");
  probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre;font:" + getComputedStyle(src).font;
  probe.textContent = "x".repeat(100);
  document.body.appendChild(probe);
  charW = probe.getBoundingClientRect().width / 100 || charW;
  probe.remove();
}
const caretLine = () => src.value.slice(0, src.selectionStart).split("\n").length - 1;
const oneCursor = () => src.selectionStart === src.selectionEnd;

function renderEditor() {
  const path = S.active;
  $("gk-start").hidden = !!path;
  scroll.style.visibility = path ? "visible" : "hidden";
  if (!path) { hl.innerHTML = ""; gutter.innerHTML = ""; return; }
  const f = S.files[path];
  if (src.value !== f.text) src.value = f.text;
  const lines = f.text.split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  const digits = Math.max(String(lines.length).length, 3);
  gutter.style.width = (digits + 2) + "ch";
  const cur = oneCursor() && document.activeElement === src ? caretLine() : -1;
  let h = "", g = "";
  lines.forEach((l, i) => {
    const cls = "l" + (i === cur ? " cur" : "") + (f.ai.has(i) ? " ai" : "");
    h += `<div class="${cls}">${highlight(path, l) || " "}</div>`;
    g += `<div${i === cur ? ' class="cur"' : ""}>${i + 1}</div>`;
  });
  hl.innerHTML = h;
  gutter.innerHTML = g;
  renderPos();
}

function updateCaret() {
  if (!S.active) return;
  const cur = oneCursor() && document.activeElement === src ? caretLine() : -1;
  [...hl.children].forEach((d, i) => d.classList.toggle("cur", i === cur));
  [...gutter.children].forEach((d, i) => d.classList.toggle("cur", i === cur));
  renderPos();
}

function ensureVisible() {
  const before = src.value.slice(0, src.selectionEnd);
  const line = before.split("\n").length - 1;
  const col = before.length - before.lastIndexOf("\n") - 1;
  const y = line * 20, x = col * charW + gutter.offsetWidth;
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
  renderEditor(); renderTabs(); renderTree(); renderStatus();
  if (S.side === "problems") renderProblems();
  ensureVisible();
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
  const after = fn(src.value.slice(s, e).split("\n")).join("\n");
  insert(after, s, e);
  src.setSelectionRange(s, s + after.length);
  updateCaret();
}

const actions = {
  toggleComment() {
    const mark = S.active && S.active.endsWith(".toml") ? "# " : "// ";
    editLines((ls) => {
      const all = ls.filter((l) => l.trim()).every((l) => l.trimStart().startsWith(mark.trim()));
      return ls.map((l) => all ? l.replace(new RegExp("^(\\s*)" + mark.trim().replace(/\//g, "\\/") + " ?"), "$1") : (l.trim() ? l.replace(/^(\s*)/, "$1" + mark) : l));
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
    insert("", s, Math.min(src.value.length, e + 1));
  },
  moveLine(dir) {
    const [s, e] = selectedLines();
    const v = src.value;
    if (dir < 0) {
      if (s === 0) return;
      const ps = v.lastIndexOf("\n", s - 2) + 1;
      const prev = v.slice(ps, s - 1), cur = v.slice(s, e);
      insert(cur + "\n" + prev, ps, e);
      src.setSelectionRange(ps, ps + cur.length);
    } else {
      if (e >= v.length) return;
      let ne = v.indexOf("\n", e + 1);
      if (ne < 0) ne = v.length;
      const next = v.slice(e + 1, ne), cur = v.slice(s, e);
      insert(next + "\n" + cur, s, ne);
      src.setSelectionRange(s + next.length + 1, s + next.length + 1 + cur.length);
    }
    updateCaret();
  },
  newline() {
    const [s] = selectedLines();
    const line = src.value.slice(s, src.selectionStart);
    let ind = line.match(/^\s*/)[0];
    if (/[{([]\s*$/.test(line)) ind += "    ";
    insert("\n" + ind);
  },
  save(all) {
    const list = all ? PATHS.filter(dirty) : (S.active && dirty(S.active) ? [S.active] : []);
    for (const p of list) S.files[p].saved = S.files[p].text;
    renderTabs(); renderStatus();
    toast(list.length ? `Saved ${list.length === 1 ? base(list[0]) : list.length + " files"} (in this page only)` : "Nothing to save");
  },
  closeTab(path = S.active) {
    if (!path) return;
    const i = S.open.indexOf(path);
    if (i < 0) return;
    S.open.splice(i, 1);
    if (S.active === path) S.active = S.open[Math.min(i, S.open.length - 1)] || null;
    renderAll();
  },
};

src.addEventListener("input", onInput);
src.addEventListener("keyup", updateCaret);
src.addEventListener("click", updateCaret);
src.addEventListener("focus", updateCaret);
src.addEventListener("blur", () => setTimeout(updateCaret, 0));
src.addEventListener("keydown", (e) => {
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (e.key === "Tab") { e.preventDefault(); if (e.shiftKey) actions.outdent(); else if (oneCursor()) insert("    "); else actions.indent(); }
  else if (e.key === "Enter" && !mod) { e.preventDefault(); actions.newline(); }
  else if (mod && e.key === "/") { e.preventDefault(); actions.toggleComment(); }
  else if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) { e.preventDefault(); actions.moveLine(e.key === "ArrowUp" ? -1 : 1); }
  else if (e.key === "}" && oneCursor()) {
    const [ls] = selectedLines();
    const before = src.value.slice(ls, src.selectionStart);
    if (/^ {4,}$/.test(before)) { e.preventDefault(); insert(before.slice(4) + "}", ls, src.selectionStart); }
  }
  setTimeout(() => { updateCaret(); ensureVisible(); }, 0);
});

function openFile(path, line) {
  if (!S.files[path]) return;
  if (!S.open.includes(path)) S.open.push(path);
  S.active = path;
  renderAll();
  if (line != null) goToLine(line, true);
  else { src.setSelectionRange(0, 0); scroll.scrollTop = 0; scroll.scrollLeft = 0; updateCaret(); }
}

function goToLine(n, flash) {
  const lines = src.value.split("\n");
  n = Math.max(1, Math.min(lines.length, n));
  let pos = 0;
  for (let i = 0; i < n - 1; i++) pos += lines[i].length + 1;
  const ind = lines[n - 1].match(/^\s*/)[0].length;
  src.focus({ preventScroll: true });
  src.setSelectionRange(pos + ind, pos + ind);
  updateCaret(); ensureVisible();
  if (flash) {
    const d = hl.children[n - 1];
    if (d) { d.classList.add("flash"); setTimeout(() => d.classList.remove("flash"), 900); }
  }
}

// ---------------------------------------------------------------- tree and tabs

function tree() {
  // Folders first, then files, each by name ignoring case (file_tree.rs).
  const root = { dirs: {}, files: [] };
  for (const p of PATHS) {
    const parts = p.split("/");
    let node = root;
    for (const d of parts.slice(0, -1)) node = node.dirs[d] = node.dirs[d] || { dirs: {}, files: [] };
    node.files.push(p);
  }
  const by = (a, b) => a.toLowerCase().localeCompare(b.toLowerCase());
  const rows = [];
  (function walk(node, depth, prefix) {
    for (const d of Object.keys(node.dirs).sort(by)) {
      const path = prefix + d;
      rows.push({ dir: path, name: d, depth });
      if (S.treeOpen[path]) walk(node.dirs[d], depth + 1, path + "/");
    }
    for (const f of node.files.sort((a, b) => by(base(a), base(b)))) rows.push({ file: f, name: base(f), depth });
  })(root, 0, "");
  return rows;
}

function renderTree() {
  $("gk-rows").innerHTML = tree().map((r) => {
    const pad = 8 + 12 * r.depth;
    if (r.dir) return `<button class="gk-row" type="button" data-dir="${r.dir}" style="padding-left:${pad}px"><span class="a">${S.treeOpen[r.dir] ? "▾" : "▸"}</span>${esc(r.name)}</button>`;
    const mod = S.files[r.file].text !== PROJECT[r.file];
    return `<button class="gk-row${r.file === S.active ? " sel" : ""}${mod ? " mod" : ""}" type="button" data-open="${r.file}" style="padding-left:${pad}px"><span class="a"></span>${esc(r.name)}</button>`;
  }).join("");
}
$("gk-rows").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.dir) { S.treeOpen[b.dataset.dir] = !S.treeOpen[b.dataset.dir]; renderTree(); return; }
  openFile(b.dataset.open);
  if (narrow()) { S.sideShown = false; renderPanels(); }
});

function renderTabs() {
  $("gk-tabs").innerHTML = S.open.map((p) => `<div class="gk-tab${p === S.active ? " on" : ""}" data-tab="${p}" title="${p}">${esc(base(p))}<span class="x" data-close="${p}" title="Close">${dirty(p) ? "●" : "×"}</span></div>`).join("");
  $("gk-wtitle").textContent = [S.active && base(S.active), FOLDER, "geckon"].filter(Boolean).join(" — ");
}
$("gk-tabs").addEventListener("mousedown", (e) => {
  const x = e.target.closest("[data-close]");
  if (x) { e.preventDefault(); actions.closeTab(x.dataset.close); return; }
  const t = e.target.closest("[data-tab]");
  if (t) { e.preventDefault(); openFile(t.dataset.tab); }
});

// ---------------------------------------------------------------- problems (a brace check)

function problems() {
  const out = [];
  for (const p of PATHS) {
    if (!p.endsWith(".rs")) continue;
    const text = S.files[p].text.replace(/\/\/.*$/gm, "").replace(/"(?:\\.|[^"\\])*"/g, '""');
    const stack = [], pairs = { ")": "(", "]": "[", "}": "{" };
    let bad = null;
    text.split("\n").forEach((l, i) => {
      for (const ch of l) {
        if (bad) return;
        if ("([{".includes(ch)) stack.push([ch, i]);
        else if (pairs[ch]) {
          const top = stack.pop();
          if (!top || top[0] !== pairs[ch]) bad = { line: i + 1, msg: `unexpected closing delimiter: \`${ch}\`` };
        }
      }
    });
    if (!bad && stack.length) bad = { line: stack[stack.length - 1][1] + 1, msg: "this file contains an unclosed delimiter" };
    if (bad) out.push({ path: p, ...bad });
  }
  return out;
}

function renderProblems() {
  const ps = problems();
  const files = [...new Set(ps.map((p) => p.path))];
  $("gk-ph").textContent = ps.length ? `${ps.length} error${ps.length === 1 ? "" : "s"} in ${files.length} file${files.length === 1 ? "" : "s"}` : "No problems";
  $("gk-probs").innerHTML = ps.length
    ? files.map((f) => {
        const mine = ps.filter((p) => p.path === f);
        return `<div class="gk-tr"><span class="a" style="width:8px;color:var(--gk-dim)">▾</span><span class="n">${esc(f)}</span><span class="at">✕ ${mine.length}</span></div>` +
          mine.map((p) => `<div class="gk-tr" style="padding-left:28px" data-goto="${p.path}:${p.line}"><span class="x">✕</span><span class="n">${esc(p.msg)}</span><span class="at">Ln ${p.line}</span></div>`).join("");
      }).join("")
    : '<div class="gk-note">The language servers have found nothing wrong. They look at the folder once one of its files is open.</div>';
}

// ---------------------------------------------------------------- tests (simulated)

function findTests() {
  const lines = S.files["tests/login.rs"].text.split("\n");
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
  const start = auth.indexOf("fn login");
  const end = auth.indexOf("impl User");
  const login = auth.slice(start, end > start ? end : undefined);
  return /user\.suspended[\s\S]*Err\(\s*AuthError::Suspended\s*\)/.test(login);
}

function runTests(byAssistant) {
  const probs = problems();
  const secs = (1.1 + Math.random() * 0.6).toFixed(1);
  if (probs.length) S.tests = { results: [], compileError: probs[0], secs, byAssistant };
  else {
    const fixed = suspendedRefused();
    const results = findTests().map((t) => /suspend/.test(t.name) && !fixed
      ? { ...t, ok: false, msg: `thread '${t.name}' panicked at tests/login.rs:${t.assertLine}:5:\nassertion \`left == right\` failed\n  left: None\n right: Some(Suspended)` }
      : { ...t, ok: true });
    S.tests = { results, compileError: null, secs, byAssistant };
  }
  return S.tests;
}

const failedCount = (t) => t.compileError ? 1 : t.results.filter((r) => !r.ok).length;

function renderTests() {
  const t = S.tests, th = $("gk-th"), list = $("gk-tests");
  th.className = "";
  $("gk-run").textContent = t && t.running ? "Stop" : t ? "Run again" : "Run";
  if (!t) {
    th.textContent = "Not run yet";
    list.innerHTML = `<div class="gk-note">${key("⇧⌘T")} runs cargo test with everything saved first, and lists what fails here.</div>`;
    return;
  }
  if (t.running) { th.textContent = `${t.byAssistant ? "The assistant is running" : "Running"} cargo test  ·  1 s`; list.innerHTML = ""; return; }
  const by = t.byAssistant ? "  ·  run by the assistant" : "";
  if (t.compileError) {
    const e = t.compileError;
    th.textContent = `The code does not build: 1 error  ·  ${t.secs} s${by}`; th.className = "fail";
    list.innerHTML = `<div class="gk-tr" data-goto="${e.path}:${e.line}"><span class="x">✕</span><span class="n">${esc(e.msg)}</span><span class="at">${esc(base(e.path))}:${e.line}</span></div>`;
    return;
  }
  const n = t.results.length, failed = failedCount(t);
  th.textContent = failed ? `${failed} of ${n} tests failed  ·  ${t.secs} s${by}` : `All ${n} tests passed  ·  ${t.secs} s${by}`;
  th.className = failed ? "fail" : "pass";
  list.innerHTML = failed
    ? t.results.filter((r) => !r.ok).map((r) => `<div class="gk-tr" data-goto="tests/login.rs:${r.assertLine}"><span class="x">✕</span><span class="n">${esc(r.name)}</span><span class="at">login.rs:${r.assertLine}</span></div><div class="gk-out">${esc(r.msg)}</div>`).join("")
    : '<div class="gk-note">Nothing failed.</div>';
}

async function runTestsPanel(byAssistant) {
  S.side = "tests"; S.sideShown = true;
  S.tests = { running: true, byAssistant };
  renderPanels(); renderStatus();
  await wait(1100);
  runTests(byAssistant);
  renderPanels(); renderStatus();
  return S.tests;
}

function testOutput(t) {
  const out = [["d", "   Compiling tour v0.1.0 (~/tour)"]];
  if (t.compileError) {
    const e = t.compileError;
    return out.concat([["e", `error: ${e.msg}`], ["", `  --> ${e.path}:${e.line}`], ["e", "error: could not compile `tour` (lib) due to 1 previous error"]]);
  }
  out.push(["d", `    Finished \`test\` profile [unoptimized + debuginfo] target(s) in ${t.secs}s`], ["d", "     Running tests/login.rs (target/debug/deps/login-5f3a9c)"], ["", ""], ["", `running ${t.results.length} tests`]);
  for (const r of t.results) out.push(["", `test ${r.name} ... `], [r.ok ? "ok" : "e", r.ok ? "ok" : "FAILED", true]);
  const failed = t.results.filter((r) => !r.ok);
  if (failed.length) {
    out.push(["", ""], ["", "failures:"], ["", ""]);
    for (const r of failed) out.push(["", `---- ${r.name} stdout ----`], ["", r.msg], ["", ""]);
  }
  out.push(["", ""], [failed.length ? "e" : "ok", `test result: ${failed.length ? "FAILED" : "ok"}. ${t.results.length - failed.length} passed; ${failed.length} failed; 0 ignored; 0 measured; 0 filtered out`]);
  return out;
}

win.addEventListener("click", (e) => {
  const r = e.target.closest("[data-goto]");
  if (!r) return;
  const [p, l] = r.dataset.goto.split(":");
  if (narrow()) { S.sideShown = false; renderPanels(); }
  openFile(p, +l);
});
$("gk-run").onclick = () => { if (!(S.tests && S.tests.running)) runTestsPanel(false); };
$("gk-errors-only").onclick = (e) => { e.target.textContent = e.target.textContent === "Errors only" ? "Show all" : "Errors only"; };

// ---------------------------------------------------------------- terminal

const PROMPT = "tour % ";
const TERM_HELP = [
  ["d", "This terminal is part of the page and knows a few commands:"],
  ["d", "  cargo test   run the tests (simulated, from the files as edited)"],
  ["d", "  git status   the files you changed"],
  ["d", "  git diff     what you changed"],
  ["d", "  ls [dir]     list files"],
  ["d", "  cat <file>   print a file"],
  ["d", "  open <file>  open a file in the editor"],
  ["d", "  clear        clear the terminal"],
  ["d", "In geckon it is your own shell."],
];

function renderTerm() {
  const t = $("gk-term");
  let h = "";
  for (const [cls, text, joinPrev] of S.term) {
    const span = `<span class="${cls}">${esc(text)}</span>`;
    h += joinPrev ? span : (h ? "\n" : "") + span;
  }
  t.innerHTML = `${h}${h ? "\n" : ""}<div class="in"><span>${PROMPT}</span><input id="gk-tin" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="Terminal"></div>`;
  t.scrollTop = t.scrollHeight;
  $("gk-tin").addEventListener("keydown", termKey);
}
$("gk-term").addEventListener("click", () => { if (!window.getSelection().toString()) focusTerm(); });
const focusTerm = () => { const i = $("gk-tin"); if (i) i.focus({ preventScroll: true }); };
const termPrint = (lines) => S.term.push(...lines);

function runCommand(line) {
  const cmd = line.trim();
  termPrint([["", PROMPT + cmd]]);
  if (!cmd) return;
  const [name, ...args] = cmd.split(/\s+/);
  if (cmd === "clear") { S.term = []; return; }
  if (cmd === "help") { termPrint(TERM_HELP); return; }
  if (/^cargo (test|t)\b/.test(cmd)) { termPrint(testOutput(runTests(false))); renderStatus(); if (S.side === "tests") renderTests(); return; }
  if (/^cargo (build|check|b|c)\b/.test(cmd)) {
    const ps = problems();
    termPrint(ps.length ? [["e", `error: ${ps[0].msg}`], ["", `  --> ${ps[0].path}:${ps[0].line}`]] : [["d", "    Checking tour v0.1.0 (~/tour)"], ["d", "    Finished `dev` profile [unoptimized + debuginfo] target(s) in 0.41s"]]);
    return;
  }
  if (cmd === "git status") {
    const ch = changed();
    termPrint([["", "On branch main"], ...(ch.length ? [["", "Changes not staged for commit:"], ...ch.map((p) => ["e", `\tmodified:   ${p}`])] : [["", "nothing to commit, working tree clean"]])]);
    return;
  }
  if (cmd === "git diff") {
    const out = [];
    for (const p of changed()) {
      out.push(["", `diff --git a/${p} b/${p}`]);
      for (const [k, l] of diffLines(PROJECT[p], S.files[p].text)) out.push([k === "+" ? "ok" : k === "-" ? "e" : "d", k + l]);
    }
    termPrint(out.length ? out : [["d", "(no changes)"]]);
    return;
  }
  if (name === "ls") {
    const dir = (args[0] || "").replace(/\/$/, "");
    const names = [...new Set(PATHS.filter((p) => !dir || p.startsWith(dir + "/")).map((p) => p.slice(dir ? dir.length + 1 : 0).split("/")[0]))].sort();
    termPrint(names.length ? [["", names.join("  ")]] : [["e", `ls: ${dir}: No such file or directory`]]);
    return;
  }
  if (name === "cat") {
    const f = S.files[args[0]];
    termPrint(f ? f.text.replace(/\n$/, "").split("\n").map((l) => ["", l]) : [["e", `cat: ${args[0] || ""}: No such file or directory`]]);
    return;
  }
  if (name === "open") {
    if (S.files[args[0]]) { openFile(args[0]); return; }
    termPrint([["e", `The file ${args[0] || ""} does not exist.`]]);
    return;
  }
  if (name === "pwd") { termPrint([["", "~/tour"]]); return; }
  if (name === "echo") { termPrint([["", args.join(" ")]]); return; }
  termPrint([["e", `${name}: not in this page's terminal`], ["d", "Type help for the commands it knows."]]);
}

function termKey(e) {
  if (e.key === "Enter") {
    const v = e.target.value;
    if (v.trim()) S.history.push(v);
    S.hIdx = S.history.length;
    runCommand(v);
    renderTerm(); focusTerm();
  } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    e.preventDefault();
    S.hIdx = Math.max(0, Math.min(S.history.length, S.hIdx + (e.key === "ArrowUp" ? -1 : 1)));
    e.target.value = S.history[S.hIdx] || "";
  } else if (e.key === "l" && e.ctrlKey) {
    e.preventDefault(); S.term = []; renderTerm(); focusTerm();
  }
}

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
  const keep = new Set();
  out.forEach(([k], idx) => { if (k !== " ") for (let d = -2; d <= 2; d++) keep.add(idx + d); });
  return out.filter((_, idx) => keep.has(idx));
}

// ---------------------------------------------------------------- panels and status bar

function renderPanels() {
  $("gk-side").hidden = !S.sideShown;
  document.querySelectorAll(".gk-pane").forEach((p) => { p.hidden = p.dataset.pane !== S.side; });
  $("gk-ai").hidden = !S.aiShown;
  $("gk-term").hidden = !S.termShown;
  if (S.side === "tests") renderTests();
  if (S.side === "problems") renderProblems();
  renderStatus();
}

function sideSwitch(view) {
  if (S.sideShown && S.side === view) S.sideShown = false;
  else { S.side = view; S.sideShown = true; if (narrow()) S.aiShown = false; }
  renderPanels();
}

function renderPos() {
  if (!S.active) { $("gk-pos").textContent = ""; return; }
  const before = src.value.slice(0, src.selectionStart);
  const ln = before.split("\n").length;
  const col = before.length - before.lastIndexOf("\n");
  const total = src.value.split("\n").length - (src.value.endsWith("\n") ? 1 : 0);
  const errs = problems().filter((p) => p.path === S.active).length;
  const where = oneCursor() ? `Ln ${ln}, Col ${col}` : `${src.value.slice(src.selectionStart, src.selectionEnd).split("\n").length} lines selected`;
  $("gk-pos").textContent = [errs ? `✕ ${errs}  ⚠ 0` : "", where, `${total} lines`, language(S.active)].filter(Boolean).join("  ·  ");
}

function renderStatus() {
  const n = changed().length;
  $("gk-branch").textContent = "⎇ main" + (n ? `  ·  ${n}` : "");
  $("gk-path").textContent = S.active ? S.active + (dirty(S.active) ? " ●" : "") : FOLDER;
  const probs = problems().length;
  const sw = (id, on, text) => { const b = $(id); b.classList.toggle("on", on); if (text != null) b.textContent = text; };
  sw("gk-sw-files", S.sideShown && S.side === "files");
  sw("gk-sw-problems", S.sideShown && S.side === "problems", probs ? `Problems (${probs})` : "Problems");
  const t = S.tests;
  sw("gk-sw-tests", S.sideShown && S.side === "tests", !t ? "Tests" : t.running ? "Tests …" : failedCount(t) ? (t.compileError ? "Tests ✕" : `Tests ✕ ${failedCount(t)}`) : "Tests ✓");
  sw("gk-sw-term", S.termShown);
  sw("gk-sw-ai", S.aiShown);
  renderPos();
}

$("gk-sw-files").onclick = () => sideSwitch("files");
$("gk-sw-problems").onclick = () => sideSwitch("problems");
$("gk-sw-tests").onclick = () => sideSwitch("tests");
$("gk-sw-debug").onclick = () => toast("The debugger needs a real program: in geckon, F5 starts it under LLDB.");
$("gk-sw-term").onclick = () => toggleTerminal();
$("gk-sw-ai").onclick = () => toggleAi();
$("gk-branch").onclick = () => { openPalette("commands"); };
$("gk-key").onclick = () => toast("In geckon the key is kept in the macOS Keychain. This page calls no model.");

function toggleTerminal(force) {
  S.termShown = force === undefined ? !S.termShown : force;
  renderPanels();
  if (S.termShown) { renderTerm(); focusTerm(); }
}
function toggleAi(force) {
  S.aiShown = force === undefined ? !S.aiShown : force;
  if (S.aiShown && narrow()) S.sideShown = false;
  renderPanels();
  if (S.aiShown && !narrow()) $("gk-ask").focus({ preventScroll: true });
}

// ---------------------------------------------------------------- palette and Go to File

const KEYS = isMac ? { cmd: "⌘", shift: "⇧", alt: "⌥", ctrl: "⌃" } : { cmd: "Ctrl+", shift: "Shift+", alt: "Alt+", ctrl: "Ctrl+" };
function key(s) { return isMac ? s : s.replace(/⌃/g, KEYS.ctrl).replace(/⇧/g, KEYS.shift).replace(/⌘/g, KEYS.cmd).replace(/⌥/g, KEYS.alt); }

// Names and keys as in geckon's palette.rs and workspace.rs; only what this
// page can do is listed.
const COMMANDS = [
  ["Go to File…", "⌘P", () => openPalette("files")],
  ["Go to Line…", "⌃G", () => openPalette("line")],
  ["Save", "⌘S", () => actions.save(false)],
  ["Save All", "⌥⌘S", () => actions.save(true)],
  ["Close Tab", "⌘W", () => actions.closeTab()],
  ["Toggle File Tree", "⌘B", () => sideSwitch("files")],
  ["Toggle AI Panel", "⌘L", () => toggleAi()],
  ["Toggle Terminal", "⌃`", () => toggleTerminal()],
  ["Run Tests", "⇧⌘T", () => runTestsPanel(false)],
  ["Show Tests", "", () => { S.side = "tests"; S.sideShown = true; renderPanels(); }],
  ["Show Problems", "⇧⌘M", () => { S.side = "problems"; S.sideShown = true; renderPanels(); }],
  ["Fix with AI", "⇧⌘.", () => fixWithAi()],
  ["Review Changes", "⇧⌘R", () => reviewChanges()],
  ["Toggle Comment", "⌘/", () => withEditor(actions.toggleComment)],
  ["Duplicate Line", "", () => withEditor(actions.duplicateLine)],
  ["Delete Line", "", () => withEditor(actions.deleteLine)],
  ["Move Line Up", "⌥↑", () => withEditor(() => actions.moveLine(-1))],
  ["Move Line Down", "⌥↓", () => withEditor(() => actions.moveLine(1))],
  ["Undo", "⌘Z", () => withEditor(() => document.execCommand("undo"))],
  ["Redo", "⇧⌘Z", () => withEditor(() => document.execCommand("redo"))],
];

function withEditor(fn) { if (!S.active) { toast("No file is open"); return; } src.focus({ preventScroll: true }); fn(); }

function fuzzy(q, text) {
  if (!q) return { html: esc(text), score: 0 };
  const lt = text.toLowerCase();
  let at = 0, score = 0, last = -2;
  const hits = new Set();
  for (const ch of q.toLowerCase()) {
    if (ch === " ") continue;
    const i = lt.indexOf(ch, at);
    if (i < 0) return null;
    hits.add(i);
    score += i === last + 1 ? 3 : 1;
    if (i === 0 || /[\s/._-]/.test(text[i - 1])) score += 2;
    last = i; at = i + 1;
  }
  let html = "";
  for (let i = 0; i < text.length; i++) html += hits.has(i) ? `<b>${esc(text[i])}</b>` : esc(text[i]);
  return { html, score: score - text.length * 0.01 };
}

let pal = null;
function openPalette(mode) {
  closePalette();
  const veil = document.createElement("div");
  veil.className = "gk-veil";
  veil.innerHTML = '<div class="gk-pal"><input spellcheck="false" autocomplete="off" autocapitalize="off"><div class="list"></div></div>';
  win.appendChild(veil);
  const input = veil.querySelector("input");
  input.placeholder = mode === "files" ? "Go to file…" : mode === "line" ? "Line, or line:column" : "Run a command…";
  pal = { veil, input, list: veil.querySelector(".list"), mode, sel: 0, items: [], restore: document.activeElement };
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
    else if (!e.target.closest(".gk-pal")) closePalette(true);
  });
  renderPalette();
  input.focus({ preventScroll: true });
}

function renderPalette(keepScroll) {
  const q = pal.input.value;
  let items = [];
  if (pal.mode === "commands") {
    items = COMMANDS.map(([name, k, run]) => ({ m: fuzzy(q, name), k, run })).filter((x) => x.m);
    if (q) items.sort((a, b) => b.m.score - a.m.score);
    items = items.map((x) => ({ html: `<span class="nm">${x.m.html}</span>${x.k ? `<span class="key">${key(x.k)}</span>` : ""}`, run: x.run }));
  } else if (pal.mode === "files") {
    items = PATHS.map((p) => ({ m: fuzzy(q, p), p })).filter((x) => x.m);
    if (q) items.sort((a, b) => b.m.score - a.m.score);
    items = items.map((x) => {
      const dir = x.p.includes("/") ? x.p.slice(0, x.p.lastIndexOf("/")) : "";
      const m = fuzzy(q, base(x.p)) || { html: esc(base(x.p)) };
      return { html: `<span class="nm" style="flex:none">${m.html}</span><span class="dir">${esc(dir)}</span>`, run: () => openFile(x.p) };
    });
  } else {
    const total = S.active ? src.value.split("\n").length - (src.value.endsWith("\n") ? 1 : 0) : 0;
    const n = parseInt(q, 10);
    items = !S.active ? [{ html: '<span class="nm" style="color:var(--gk-dim)">No file is open</span>', run() {} }]
      : n ? [{ html: `<span class="nm">Go to line ${Math.min(n, total)}</span>`, run: () => goToLine(n, true) }]
      : [{ html: `<span class="nm" style="color:var(--gk-dim)">The file has ${total} lines</span>`, run() {} }];
  }
  pal.items = items;
  pal.list.innerHTML = items.length
    ? items.map((it, i) => `<div class="it${i === pal.sel ? " on" : ""}" data-i="${i}">${it.html}</div>`).join("")
    : `<div class="none">${pal.mode === "files" ? "No files match" : "Nothing matches"}</div>`;
  const on = pal.list.querySelector(".on");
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
  if (restore && r && r.focus && win.contains(r)) r.focus({ preventScroll: true });
}

// ---------------------------------------------------------------- keys

document.addEventListener("keydown", (e) => {
  const mod = isMac ? e.metaKey : e.ctrlKey;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const inside = win.contains(document.activeElement);
  let run = null;
  // The palette answers anywhere on the page; the rest only inside the window,
  // so the browser keeps ⌘L, ⌘P and ⌘B everywhere else.
  if (e.key === "F1" || (mod && e.shiftKey && k === "p")) run = () => { win.scrollIntoView({ block: "nearest", behavior: "smooth" }); openPalette("commands"); };
  else if (inside && mod && !e.shiftKey && k === "p") run = () => openPalette("files");
  else if (inside && mod && !e.shiftKey && !e.altKey && k === "s") run = () => actions.save(false);
  else if (inside && mod && e.altKey && (k === "s" || e.code === "KeyS")) run = () => actions.save(true);
  else if (inside && mod && !e.shiftKey && k === "b") run = () => sideSwitch("files");
  else if (inside && mod && !e.shiftKey && k === "l") run = () => toggleAi();
  else if (inside && mod && e.shiftKey && k === "m") run = () => { S.side = "problems"; S.sideShown = true; renderPanels(); };
  else if (inside && mod && e.shiftKey && k === "t") run = () => runTestsPanel(false);
  else if (inside && mod && e.shiftKey && k === "r") run = () => reviewChanges();
  else if (inside && mod && e.shiftKey && (k === "." || k === ">")) run = () => fixWithAi();
  else if (inside && e.ctrlKey && !e.metaKey && k === "g") run = () => openPalette("line");
  else if (inside && e.ctrlKey && (e.key === "`" || e.code === "Backquote")) run = () => toggleTerminal();
  else if (e.key === "Escape" && pal) run = () => closePalette(true);
  if (run) { e.preventDefault(); e.stopPropagation(); run(); }
}, true);

// ---------------------------------------------------------------- assistant (scripted)

const msgs = $("gk-msgs");
let scriptRun = 0;

function addMsg(html, cls) {
  const d = document.createElement("div");
  if (cls) d.className = cls;
  d.innerHTML = html;
  msgs.appendChild(d);
  msgs.scrollTop = msgs.scrollHeight;
  return d;
}
function closeTags(s) {
  const open = (s.match(/<code>/g) || []).length - (s.match(/<\/code>/g) || []).length;
  return s.replace(/<[^>]*$/, "") + "</code>".repeat(Math.max(0, open));
}
async function typeOut(html, run) {
  const d = addMsg("", "gk-typing");
  const parts = html.split(/(\s+)/);
  let shown = "";
  for (let i = 0; i < parts.length; i++) {
    if (run !== scriptRun) return d;
    shown += parts[i];
    if (i % 4 === 0 || i === parts.length - 1) { d.innerHTML = closeTags(shown); msgs.scrollTop = msgs.scrollHeight; await wait(26); }
  }
  d.innerHTML = html;
  d.classList.remove("gk-typing");
  return d;
}
function working(text) {
  $("gk-working").hidden = !text;
  if (text) $("gk-working-text").textContent = text;
}

const TASK = "A suspended user can still log in. Fix it and add a test.";

function resetChat() {
  scriptRun++;
  S.script = "idle";
  working(null);
  msgs.innerHTML = "";
  addMsg("On this page the assistant plays one script and calls no model. In geckon it is a real model of Anthropic, OpenAI or DeepSeek, with your own key: it reads, edits and runs what you allow, and checks its work.", "gk-notice");
  addMsg(`<button class="gk-suggest" type="button">${esc(TASK)}</button>`).querySelector("button").onclick = () => startScript(TASK);
}
$("gk-newchat").onclick = resetChat;
$("gk-stop").onclick = () => { scriptRun++; S.script = "done"; working(null); addMsg("Stopped.", "gk-notice"); };

// Insert `text` after the first line matching `after` (or at the end); returns the 1-based first line.
function applyEdit(path, after, text) {
  const f = S.files[path];
  const before = f.text;
  const lines = f.text.split("\n");
  let at;
  if (after) { at = lines.findIndex((l) => after.test(l)); at = at < 0 ? lines.length - 1 : at + 1; }
  else { while (lines.length > 1 && lines[lines.length - 1] === "") lines.pop(); at = lines.length; lines.push(""); }
  const add = text.split("\n");
  lines.splice(at, 0, ...add);
  f.text = lines.join("\n");
  f.ai = new Set(add.map((_, i) => at + i).filter((i) => lines[i].trim()));
  if (!S.open.includes(path)) S.open.push(path);
  S.active = path;
  renderAll();
  goToLine(at + 1, false);
  src.blur();
  return { line: at + 1 + (add[0] === "" ? 1 : 0), before };
}

function editCard(path, line, added, undoTo) {
  const shown = added.replace(/^\n+/, "").split("\n");
  const d = addMsg(`<div class="gk-card"><div class="h"><span>${esc(path)}  ·  line ${line}</span><span class="gk-links"><button class="gk-dl" data-a="keep" type="button">Keep</button><button class="gk-dl" data-a="undo" type="button">Undo</button></span></div><div class="d">${shown.map((l) => `<div class="ad">+ ${esc(l)}</div>`).join("")}</div></div>`);
  d.querySelector(".gk-links").addEventListener("click", (e) => {
    const a = e.target.closest("[data-a]");
    if (!a) return;
    if (a.dataset.a === "undo") { S.files[path].text = undoTo; S.files[path].ai.clear(); renderAll(); }
    else S.files[path].ai.clear(), renderEditor();
    e.currentTarget.outerHTML = `<span>${a.dataset.a === "undo" ? "Undone" : "Kept"}</span>`;
  });
}

async function startScript(text) {
  if (S.script === "running" || S.script === "asking") return;
  const run = ++scriptRun;
  S.script = "running";
  msgs.querySelectorAll(".gk-suggest").forEach((b) => b.parentElement.remove());
  addMsg(esc(text), "gk-user");
  addMsg('<button class="gk-dl" type="button">Restore checkpoint</button>', "gk-under").querySelector("button").onclick = () => toast("In geckon this puts the files and the chat back to before the message.");
  working("Thinking…");
  await wait(600); if (run !== scriptRun) return;
  addMsg("Read auth.rs", "gk-notice");
  await wait(400); if (run !== scriptRun) return;
  addMsg("Searched the project for “suspended”", "gk-notice");
  working("Working…");
  await wait(500); if (run !== scriptRun) return;

  const touched = [];
  if (!suspendedRefused()) {
    working("Answering…");
    await typeOut("<code>login</code> finds the user by token but never looks at <code>user.suspended</code>, so a suspended user gets a session. I'll refuse them with <code>AuthError::Suspended</code> and add a test.", run);
    if (run !== scriptRun) return;
    await wait(300);
    const e = applyEdit("src/auth.rs", /let user = db\.user_for/, FIX);
    editCard("src/auth.rs", e.line, FIX, e.before);
    touched.push("auth.rs");
  } else {
    await typeOut("<code>login</code> already refuses suspended users. I'll make sure a test covers it.", run);
  }
  await wait(500); if (run !== scriptRun) return;
  if (!findTests().some((t) => /suspend/.test(t.name))) {
    const e = applyEdit("tests/login.rs", null, NEW_TEST);
    editCard("tests/login.rs", e.line, NEW_TEST, e.before);
    touched.push("login.rs");
  }
  await wait(400); if (run !== scriptRun) return;
  if (touched.length) {
    const n = addMsg(`Changed ${touched.join(" and ")}. Nothing is saved yet: Cmd-S saves the file on screen, Cmd-Alt-S saves them all. <button class="gk-dl" type="button">Review changes (Cmd-Shift-R)</button>`, "gk-notice");
    n.querySelector("button").onclick = reviewChanges;
  }
  await wait(400); if (run !== scriptRun) return;

  S.script = "asking";
  working(null);
  const card = addMsg(`<div class="gk-card ask"><div class="h"><span>Run the tests?</span><span class="gk-links"><button class="gk-dl" data-a="allow" type="button">Allow</button><button class="gk-dl" data-a="deny" type="button">Deny</button></span></div><div class="b">$ cargo test</div></div>`);
  card.querySelector(".gk-links").addEventListener("click", async (e) => {
    const a = e.target.closest("[data-a]");
    if (!a || S.script !== "asking") return;
    const c = card.querySelector(".gk-card"), h = card.querySelector(".h");
    c.classList.remove("ask");
    h.querySelector(".gk-links").remove();
    if (a.dataset.a === "deny") {
      h.querySelector("span").textContent = "Not allowed";
      S.script = "done";
      await typeOut("I didn't run them. You can: Run Tests in the command palette, or <code>cargo test</code> in the terminal.", run);
      return;
    }
    h.querySelector("span").textContent = "Running…";
    S.script = "running";
    working("Working…");
    const t = await runTestsPanel(true);
    if (run !== scriptRun) return;
    const failed = failedCount(t);
    h.querySelector("span").textContent = failed ? "The command failed with exit code 101." : "The command succeeded.";
    c.insertAdjacentHTML("beforeend", `<div class="o">test result: ${t.compileError ? "did not build" : failed ? `FAILED. ${t.results.length - failed} passed; ${failed} failed` : `ok. ${t.results.length} passed; 0 failed`}</div>`);
    S.script = "done";
    working("Answering…");
    if (failed) await typeOut(`The tests don't pass: ${t.compileError ? `${esc(t.compileError.path)} has ${esc(t.compileError.msg)} at line ${t.compileError.line}` : "the suspended user still gets in"}. In geckon I would read the failure and try again; here the script stops, so it's yours to fix.`, run);
    else await typeOut(`All ${t.results.length} tests pass. A suspended user now gets <code>AuthError::Suspended</code>, and <code>suspended_user_is_refused</code> checks it. The new lines are tinted green; nothing is saved yet.`, run);
    working(null);
  });
}

$("gk-ask").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.shiftKey) return;
  e.preventDefault();
  const text = e.target.value.trim();
  if (!text) return;
  e.target.value = "";
  if (S.script === "idle" && /suspend|fix|bug|login|log in|test/i.test(text)) { startScript(text); return; }
  addMsg(esc(text), "gk-user");
  const run = scriptRun;
  setTimeout(() => {
    if (run !== scriptRun) return;
    typeOut(S.script === "idle"
      ? "On this page I can only play one task: the suspended user who can still log in. Ask me to fix that. In geckon a real model answers whatever you ask."
      : "This page's assistant has played its one task. In geckon the conversation goes on with a real model. New chat plays the task again.", run);
  }, 400);
});

function fixWithAi() {
  toggleAi(true);
  if (S.script === "idle") startScript("Fix the problem: a suspended user can still log in.");
  else toast("The script has already run. New chat plays it again.");
}

function reviewChanges() {
  const ch = changed();
  if (!ch.length) { toast("No changes to review"); return; }
  toggleTerminal(true);
  runCommand("git diff");
  renderTerm();
  toast(`${ch.length} changed file${ch.length === 1 ? "" : "s"}; the diff is in the terminal`);
}

// ---------------------------------------------------------------- misc

let toastTimer = 0;
function toast(text) {
  const t = $("gk-toast");
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
}

function renderAll() {
  renderTree(); renderTabs(); renderEditor(); renderPanels();
}

function reset() {
  freshFiles();
  S.open = ["README.md", "src/auth.rs"];
  S.active = "README.md";
  S.tests = null;
  S.term = [["d", "This terminal is part of the page. Type help for what it knows."]];
  S.side = "files";
  S.sideShown = !narrow();
  S.aiShown = !narrow();
  S.termShown = false;
  resetChat();
  renderAll();
  src.setSelectionRange(0, 0);
}

// For the page around the window: links that open a file, and the palette.
window.geckon = {
  open(path) { if (narrow()) { S.sideShown = false; S.aiShown = false; } openFile(path); src.blur(); },
  palette() { openPalette("commands"); },
};

measure();
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { measure(); renderEditor(); });
reset();
})();
