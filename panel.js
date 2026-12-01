#!/usr/bin/env node
// The open pull requests and issues of the repo you're in, read with `gh` (GitHub)
// or `glab` (GitLab): the terminal twin of Whole Herdr's GitHub panel. It follows
// the last focused pane of its own tab. Enter or a click opens a row in the browser.
"use strict";
// oxlint-disable no-control-regex -- matching terminal escapes and control characters is on purpose here
const { execFile, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
// Agent profiles, shared with the Herdr app mod: generated from mods/herdr-github/profiles.js.
const P = require(path.join(__dirname, "profiles.cjs"));

const HERDR = process.env.HERDR_BIN_PATH || "herdr";
const SELF = process.env.HERDR_PANE_ID || null;
// Outside herdr (node panel.js) there is no state dir; never write into the plugin root.
const STATE = process.env.HERDR_PLUGIN_STATE_DIR || path.join(os.tmpdir(), "herdr-github");
const LIMIT = 50;
const POLL = 2000;
// GitHub's own status: githubstatus.com's summary, read again once the last answer
// is STATUS_POLL old, and given up on after STATUS_TIMEOUT.
const STATUS_URL = "https://www.githubstatus.com/api/v2/status.json";
const STATUS_POLL = 60000;
const STATUS_TIMEOUT = 10000;

// ── Terminal ────────────────────────────────────────────────────────────────

const ESC = "\x1b[";
const sgr = (code) => (text) => `${ESC}${code}m${text}${ESC}0m`;
const bold = sgr("1"), muted = sgr("2"), dim = sgr("90"), green = sgr("32"), red = sgr("31"), yellow = sgr("33"), accent = sgr("36"), invert = sgr("7");
const rgb = (hex) => {
  const n = parseInt(hex, 16);
  return /^[0-9a-f]{6}$/i.test(hex) ? sgr(`38;2;${n >> 16};${(n >> 8) & 255};${n & 255}`) : dim;
};
// An OSC 8 hyperlink: the terminal opens it on the machine you're sitting at, so
// Ctrl-click (or Cmd-click) works even when the panel runs on a remote host. Only a
// plain http(s) URL becomes a link; added after fit and wrap, it takes no cells.
const linkable = (u) => typeof u === "string" && /^https?:\/\//i.test(u) && !/[\x00-\x1f\x7f-\x9f]/.test(u);
const link = (u, text) => linkable(u) ? `\x1b]8;;${u}\x1b\\${text}\x1b]8;;\x1b\\` : text;

// Display width of one code point: 0 for combining marks, 2 for wide CJK and emoji.
function cellWidth(cp) {
  if (cp < 32 || (cp >= 0x7f && cp < 0xa0)) return 0;
  if ((cp >= 0x300 && cp <= 0x36f) || (cp >= 0x200b && cp <= 0x200f) || (cp >= 0x20d0 && cp <= 0x20ff) || (cp >= 0xfe00 && cp <= 0xfe0f)) return 0;
  if ((cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) || (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1f64f) || (cp >= 0x1f680 && cp <= 0x1f6ff) || (cp >= 0x1f900 && cp <= 0x1f9ff) || (cp >= 0x20000 && cp <= 0x3fffd)) return 2;
  return 1;
}
const width = (text) => { let w = 0; for (const ch of text) w += cellWidth(ch.codePointAt(0)); return w; };

// Cut to `max` cells, ending in "…" when something was dropped.
function fit(text, max) {
  if (max <= 0) return "";
  if (width(text) <= max) return text;
  let out = "", w = 0;
  for (const ch of text) {
    const cw = cellWidth(ch.codePointAt(0));
    if (w + cw > max - 1) break;
    out += ch; w += cw;
  }
  return out + "…";
}

// Keep the end, to `max` cells, starting with "…" when something was dropped: the
// view of a text field you type at the end of.
function tail(text, max) {
  if (max <= 0) return "";
  if (width(text) <= max) return text;
  const chars = [...text];
  let out = "", w = 0;
  for (let i = chars.length - 1; i >= 0; i--) {
    const cw = cellWidth(chars[i].codePointAt(0));
    if (w + cw > max - 1) break;
    out = chars[i] + out; w += cw;
  }
  return "…" + out;
}

// Word-wrap to at most `lines` lines of `max` cells; the last kept line ends in "…".
function wrap(text, max, lines) {
  max = Math.max(2, max);
  const out = [];
  let line = "";
  const push = () => { out.push(line); line = ""; };
  for (let word of text.split(" ").filter(Boolean)) {
    if (out.length > lines) break;
    if (line && width(line) + 1 + width(word) <= max) { line += " " + word; continue; }
    if (line) push();
    while (width(word) > max) {
      let head = "";
      for (const ch of word) { if (width(head + ch) > max) break; head += ch; }
      out.push(head); word = word.slice(head.length);
    }
    line = word;
  }
  if (line) push();
  if (out.length <= lines) return out;
  const kept = out.slice(0, lines);
  kept[lines - 1] = fit(kept[lines - 1] + "…", max);
  return kept;
}

// ── Row data (the same rules as the app panel) ──────────────────────────────

function ago(iso) {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d`;
  if (s < 86400 * 365) return `${Math.floor(s / (86400 * 30))}mo`;
  return `${Math.floor(s / (86400 * 365))}y`;
}

// A PR's checks in one word: a failure beats pending beats pass.
const BAD = ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"];
function checks(rollup) {
  if (!rollup?.length) return null;
  if (rollup.some((c) => BAD.includes(c.conclusion) || BAD.includes(c.state))) return "fail";
  if (rollup.some((c) => (c.status && c.status !== "COMPLETED") || c.state === "PENDING" || c.state === "EXPECTED")) return "pending";
  return "pass";
}

// The first line of a CLI's error, past glab's boxed "ERROR" heading.
const firstLine = (text) => (text || "").split("\n").map((l) => l.trim()).find((l) => l && l !== "ERROR") ?? "";
// Terminal text must not carry control characters from a title or body.
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const clean = (text) => (text || "")
  .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? m;
    const cp = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
  })
  .replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028\u2029\ufeff]+/g, " ");

// A PR or issue body as one line of prose: no template comments, headings,
// code blocks, images, link targets, list or emphasis marks.
function plain(md) {
  return clean((md || "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<\/?(details|summary|br|hr|img|picture|source|video|p|div|span|a|b|i|em|strong|sub|sup|code|pre|kbd|blockquote|center|table|thead|tbody|tr|td|th|ul|ol|li|h[1-6])\b[^>]*>/gi, " ")
    .replace(/^\s{0,3}#{1,6}\s.*$/gm, " ")
    .replace(/^\s*[-=|: ]{3,}\s*$/gm, " ")
    .replace(/^\s*(>\s?|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/gm, "")
    .replace(/\*+|__|~~|`|\|/g, ""))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 800);
}

// ── Forges: GitHub through `gh`, GitLab through `glab` ──────────────────────
// Each turns its CLI's JSON into one shape the rows draw from:
//   repo  { name, url, merges?, autoDelete?, defaultBranch? }
//   pr    { ref, number, title, body, author, branch, head?, cross?, base?, draft, review, checks, updatedAt, url }
//   issue { ref, number, title, body, author, labels: [{ name, color }], updatedAt, url }
// `number` is the bare number an agent is handed; `ref` is only for display. For a
// pull request's Merge button, `head` is its head commit and, on GitHub,
// `merges` says which merge methods the repo allows. For the branch a merge
// deletes, on GitHub: `cross` says whether the pull request comes from
// another repo (a fork), null when gh didn't say; `base` is the branch
// it merges into; `autoDelete` says whether GitHub already deletes a merged pull
// request's branch itself; `defaultBranch` is the repo's default branch, or null.

const hex = (color) => (color || "").replace(/^#/, "");
const REVIEW = { APPROVED: "approved", CHANGES_REQUESTED: "changes", REVIEW_REQUIRED: "review" };
// GitLab's merge status says when changes are requested or approval is missing,
// but not when a merge request is approved; its pipeline isn't in the list output.
const MERGE_REVIEW = { requested_changes: "changes", not_approved: "review" };

const FORGES = {
  github: {
    name: "GitHub", cli: "gh", prs: "Pull requests", pr: "pull request",
    repoArgs: ["repo", "view", "--json", "nameWithOwner,url,squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed,deleteBranchOnMerge,defaultBranchRef"],
    prArgs: ["pr", "list", "--limit", String(LIMIT), "--json", "number,title,body,author,isDraft,headRefName,headRefOid,isCrossRepository,baseRefName,updatedAt,url,reviewDecision,statusCheckRollup"],
    issueArgs: ["issue", "list", "--limit", String(LIMIT), "--json", "number,title,body,author,labels,updatedAt,url"],
    repo: (r) => ({
      name: r.nameWithOwner, url: r.url, merges: { squash: r.squashMergeAllowed, merge: r.mergeCommitAllowed, rebase: r.rebaseMergeAllowed },
      autoDelete: r.deleteBranchOnMerge === true, defaultBranch: typeof r.defaultBranchRef?.name === "string" ? r.defaultBranchRef.name : null,
    }),
    toPr: (p) => ({
      ref: `#${p.number}`, number: p.number, title: clean(p.title), body: plain(p.body), author: p.author?.login, branch: p.headRefName, head: p.headRefOid,
      cross: typeof p.isCrossRepository === "boolean" ? p.isCrossRepository : null, base: typeof p.baseRefName === "string" ? p.baseRefName : null,
      draft: Boolean(p.isDraft), review: REVIEW[p.reviewDecision] ?? null, checks: checks(p.statusCheckRollup),
      updatedAt: p.updatedAt, url: p.url,
    }),
    toIssue: (i) => ({
      ref: `#${i.number}`, number: i.number, title: clean(i.title), body: plain(i.body), author: i.author?.login,
      labels: (i.labels ?? []).map((l) => ({ name: l.name, color: hex(l.color) })), updatedAt: i.updatedAt, url: i.url,
    }),
    // Merging: `gh pr merge` by the repo's method, then `gh pr view` for what
    // became of it: true when merged, false while still open (auto-merge or a merge
    // queue), null when it can't tell. Then, in the merge mode that deletes,
    // `gh api` deletes the merged branch on GitHub: see branchDelete. The local
    // branch and checkout are git's, afterwards: see localCleanup.
    mark: "#",
    mergeMethod: (repo) => MERGE_NAMES[mergeStrategy(repo)] ?? null,
    mergeArgs: (number, repo, head) => mergeArgs(number, mergeStrategy(repo), head),
    viewArgs: (number) => ["pr", "view", String(whole(number)), "--json", "state"],
    branchDelete: (repo, pr) => branchDelete(repo, pr),
    merged: (j) => (j?.state === "MERGED" ? true : j?.state === "OPEN" ? false : null),
    // Closing an issue: `gh issue close`, by its number alone.
    closeArgs: (number) => ["issue", "close", String(whole(number))],
  },
  gitlab: {
    name: "GitLab", cli: "glab", prs: "Merge requests", pr: "merge request",
    repoArgs: ["repo", "view", "--output", "json"],
    prArgs: ["mr", "list", "--per-page", String(LIMIT), "--order", "updated_at", "--output", "json"],
    issueArgs: ["issue", "list", "--per-page", String(LIMIT), "--order", "updated_at", "--output", "json"],
    // The lists carry label names only; the colors come from the project's labels.
    labelArgs: ["label", "list", "--per-page", "100", "--output", "json"],
    repo: (r) => ({ name: r.path_with_namespace, url: r.web_url }),
    toPr: (m) => ({
      ref: `!${m.iid}`, number: m.iid, title: clean(m.title), body: plain(m.description), author: m.author?.username, branch: m.source_branch, head: m.sha,
      draft: Boolean(m.draft ?? m.work_in_progress), review: MERGE_REVIEW[m.detailed_merge_status] ?? null, checks: null,
      updatedAt: m.updated_at, url: m.web_url,
    }),
    toIssue: (i, colors = {}) => ({
      ref: `#${i.iid}`, number: i.iid, title: clean(i.title), body: plain(i.description), author: i.author?.username,
      labels: (i.labels ?? []).map((l) => (typeof l === "string" ? { name: l, color: hex(colors[l]) } : { name: l.name, color: hex(l.color) })),
      updatedAt: i.updated_at, url: i.web_url,
    }),
    // Merging: `glab mr merge` by the project's own merge method, which glab
    // applies when no method is passed, then `glab mr view` for what became of it.
    // In the merge mode that deletes, --remove-source-branch has GitLab delete
    // the branch once it merges: nothing is deleted by the panel itself.
    mark: "!",
    mergeMethod: () => "the project's merge method",
    mergeArgs: (iid, _repo, head, mode) => gitlabMergeArgs(iid, head, mode),
    viewArgs: (iid) => ["mr", "view", String(whole(iid)), "--output", "json"],
    merged: (j) => (j?.state === "merged" ? true : j?.state === "opened" ? false : null),
    // Closing an issue: `glab issue close`, by its iid alone.
    closeArgs: (iid) => ["issue", "close", String(whole(iid))],
  },
};

// The host of a remote URL: https://host/x, ssh://git@host:22/x or git@host:x.
function remoteHost(url) {
  const m = /^[a-z][\w+.-]*:\/\/(?:[^@/]*@)?([^:/]+)/i.exec(url) || /^(?:[^@/]*@)?([^:/]+):/.exec(url);
  return m ? m[1].toLowerCase() : null;
}

// `git remote -v` → the host of origin, else of the first remote.
function pickHost(remotes) {
  const urls = new Map();
  for (const line of remotes.split("\n")) {
    const [name, url] = line.split(/\s+/);
    if (name && url && !urls.has(name)) urls.set(name, url);
  }
  const url = urls.get("origin") ?? urls.values().next().value;
  return url ? remoteHost(url) : null;
}

// The forges to try for a host, most likely first; a self-hosted name says neither.
function forgesFor(host) {
  if (host.includes("github")) return ["github"];
  if (host.includes("gitlab")) return ["gitlab"];
  return ["github", "gitlab"];
}

// Resolves for any exit code; rejects only when the program can't start or times out.
function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 32 << 20, timeout: 60000, ...opts }, (err, stdout, stderr) => {
      if (err && typeof err.code !== "number") reject(err);
      else resolve({ code: err ? err.code : 0, stdout, stderr });
    });
  });
}

// The commit of the plugin's own folder, looked up once when the panel starts (#49),
// so it is the one this panel runs. Anything but a clear answer is unknown.
function readCommit() {
  return run("git", P.COMMIT_ARGS, { cwd: __dirname, timeout: 5000 })
    .then((r) => P.parseCommit(r, ""), () => null)
    .then((c) => { commit = c; if (ui.settings) draw(); });
}

// ── State ───────────────────────────────────────────────────────────────────

const ui = {
  view: "prs", prs: [], issues: [], errors: {}, repo: null, forge: null, error: null,
  loading: false, fetched: false, fetchedAt: 0, context: null,
  // How often the lists refresh on their own (#44): one of P.REFRESH_CHOICES.
  every: P.DEFAULT_REFRESH,
  sel: { prs: 0, issues: 0 }, top: { prs: 0, issues: 0 }, frame: 0,
  rows: [], buttons: [], visible: true, notice: null,
  root: null, tab: null, acting: null, settings: null,
  // The profile menu of a Resolve or Review press, while it's open: { view, number,
  // key, entries, sel, top, anchor }, anchor being "row": under that row's button, or
  // "keys", for a: at the bottom, just above the key hints.
  menu: null,
  // A Merge or Close press that only asked: { kind, number, notice, at },
  // kind "close" for an issue's Close button and "merge" (or none) for a pull
  // request's Merge, the item whose button now reads Confirm merge or Confirm close,
  // the notice that says so, and when it asked; null otherwise.
  confirm: null,
  // The merge under way: { root, number }, the pull request whose button reads
  // Merging #N… until the CLI has answered and the forge has said what became of it;
  // null otherwise. ui.acting says that something runs, not which pull request.
  merging: null,
  // The close under way: { root, number }, the issue whose button reads
  // Closing #N… until the CLI has answered; null otherwise.
  closing: null,
  // Auto-pilot mode: `on` while the issue rows show checkboxes, and `checked`,
  // the numbers (never the row indices) of the issues checked for Start.
  autopilot: { on: false, checked: new Set() },
  // The key list ? opens, while it's open: { mode, top }, mode being a KEYMAP
  // table's name and top how far it's scrolled; null otherwise.
  help: null,
  // Between a paste's start and end marks, which can come in different chunks;
  // pasteCR when the last part ended in \r, so a \n starting the next is its \r\n.
  pasting: false, pasteCR: false,
  // Your labels for the Resolve, Review and Auto-pilot buttons, as the profiles file
  // held them when it was last read: { resolve, review, autopilot }, null for one
  // that shows its own name. Kept here so a draw doesn't read the file.
  labels: {},
  // GitHub's status: { state, at }, a STATUS key and when it was read; null
  // until the first read. It's the site's, not the repo's, so a refresh keeps it.
  // statusing while a read runs.
  status: null, statusing: false,
  // The host of the repo's remote, as git names it: null until a refresh finds it.
  host: null,
};
let cwd = process.env.HERDR_GITHUB_CWD || process.cwd();
let target = process.env.HERDR_GITHUB_PANE || null;
// The commit this plugin was built from, for Settings (#49): undefined until looked
// up, then its short hash, or null when it can't be told.
let commit;

let registry = null;

// Follow the focused pane of our own tab; when we have focus, keep the last one.
async function locate() {
  if (!SELF) return;
  try {
    const r = await run(HERDR, ["api", "snapshot"], { timeout: 5000 });
    if (r.code !== 0) return;
    const snap = JSON.parse(r.stdout).result.snapshot;
    const me = snap.panes.find((p) => p.pane_id === SELF);
    if (!me) return;
    ui.tab = me.tab_id;
    const focused = snap.panes.find((p) => p.pane_id === snap.focused_pane_id);
    if (focused && focused.pane_id !== SELF && focused.tab_id === me.tab_id) target = focused.pane_id;
    const pane = snap.panes.find((p) => p.pane_id === target && p.tab_id === me.tab_id);
    if (pane?.cwd) cwd = pane.cwd;
    const ws = snap.workspaces.find((w) => w.workspace_id === me.workspace_id);
    ui.visible = Boolean(ws?.focused && ws.active_tab_id === me.tab_id);
  } catch {}
}

// How long a refresh may run before the panel stops waiting for it (#42): git
// rev-parse, git remote, then each forge's calls for an unknown host, four steps of at
// most run()'s 60 s timeout. Only a refresh that will never end runs longer. graceMs:
// how long a running refresh is left alone by the refresh button and r (#45), so
// pressing them again, or holding r, starts at most one refresh per grace instead of
// one per press. Tests shorten both. The app's mod has the same rule, in forge.js.
const REFRESH = { hungMs: 300000, graceMs: 3000 };

// Which refresh is the panel's own. begin() numbers a new refresh, or returns null
// while one is running that it mustn't replace:
//   - moved (a new folder): always replaces it; its answer isn't wanted any more.
//   - press (the refresh button, r, the refresh command): replaces it once it has run
//     graceMs, so a refresh that never ends is still replaced by the next press (#42).
//   - neither (the timer): replaces it only once it has hung.
// With none running, any of them starts one at once. Only the latest number is
// current, and only its end() says the spinner can stop, so a refresh that ends after
// another replaced it changes nothing.
function refreshGate() {
  let latest = 0, since = 0, running = false;
  return {
    begin(now, { press = false, moved = false } = {}, hungMs = REFRESH.hungMs, graceMs = REFRESH.graceMs) {
      if (running && !moved && now - since < (press ? graceMs : hungMs)) return null;
      running = true;
      since = now;
      return ++latest;
    },
    current: (n) => n === latest,
    end(n) {
      if (n !== latest) return false;
      running = false;
      return true;
    },
    get running() { return running; },
  };
}
const gate = refreshGate();

// force: the refresh button or r, which replace a running refresh once it has had
// its grace (#42, #45). A new folder replaces it at once: the old one's answer isn't
// wanted any more.
async function refresh(force = false) {
  const context = cwd, moved = context !== ui.context;
  // A refresh that never ends would otherwise keep the spinner on and stop every
  // later one, for good.
  const n = gate.begin(Date.now(), { press: force, moved });
  if (n === null) return;
  // The buttons' labels too, which Settings, or the app, may have changed.
  try { readStore(); } catch {}
  // Numbered for the merge guard: a pull request merged after this began stays out of its answer (#51);
  // and for the close guard, the same for an issue closed.
  const began = merges.begin(), closeBegan = closes.begin();
  if (moved) {
    // Another repo: a Merge or Close press that asked was about an item of the old one.
    if (ui.confirm) cancelMerge();
    // And the issues checked for Auto-pilot were the old repo's.
    dropAutopilot();
    Object.assign(ui, { context, prs: [], issues: [], errors: {}, repo: null, root: null, host: null, forge: null, error: null, fetched: false, sel: { prs: 0, issues: 0 }, top: { prs: 0, issues: 0 } });
  }
  ui.fetchedAt = Date.now();
  if (!fs.existsSync(context)) {
    gate.end(n);
    Object.assign(ui, { loading: false, error: "Folder not found" });
    draw();
    return;
  }
  const live = () => gate.current(n) && cwd === context;
  ui.loading = true;
  draw();
  try {
    const top = await run("git", ["rev-parse", "--show-toplevel"], { cwd: context });
    if (!live()) return;
    if (top.code !== 0) { ui.repo = null; ui.error = "Not a git repository"; return; }
    const root = top.stdout.trim();
    ui.root = root;
    const host = pickHost((await run("git", ["remote", "-v"], { cwd: root })).stdout);
    if (!live()) return;
    ui.host = host;
    if (!host) { Object.assign(ui, { repo: null, forge: null, prs: [], issues: [], error: "No GitHub or GitLab remote" }); return; }
    const errors = [];
    for (const id of forgeCache.has(host) ? [forgeCache.get(host)] : forgesFor(host)) {
      const result = await load(FORGES[id], root);
      if (!live()) return;
      if (result.error) { errors.push(result.error); continue; }
      forgeCache.set(host, id);
      result.prs = merges.filter(result.prs, root, began);
      result.issues = closes.filter(result.issues, root, closeBegan);
      Object.assign(ui, result, { forge: FORGES[id], error: null, fetched: true });
      for (const v of ["prs", "issues"]) ui.sel[v] = Math.min(ui.sel[v], Math.max(0, ui[v].length - 1));
      return;
    }
    // The repo can't be read now (offline, gh's login expired, a rate limit): the lists
    // go, the error in their place. Auto-pilot's mode and checks outlast it: this is
    // still the repo they were checked on (another one left the mode above), so it
    // stays GitHub's until a fetch answers otherwise; with no issues, Start is dimmed
    // and nothing can start. No GitHub or GitLab remote, above, says the repo itself
    // changed: the forge goes, and the mode with it.
    const keep = ui.autopilot.on && ui.forge === FORGES.github;
    Object.assign(ui, { repo: keep ? ui.repo : null, forge: keep ? ui.forge : null, errors: {}, prs: [], issues: [], error: errors.join(" · ") });
  } catch (e) {
    if (live()) ui.error = `Can't read the repository: ${e.message}`;
  } finally {
    // Only the latest refresh stops the spinner.
    if (gate.end(n)) ui.loading = false;
    draw();
  }
}

// GitHub's status, by githubstatus.com's indicator: the header's mark and word,
// a glyph of its own for each state, so it reads without color too.
const STATUS = {
  none: { mark: "●", word: "Operational", style: green },
  minor: { mark: "▲", word: "Degraded", style: yellow },
  major: { mark: "✕", word: "Outage", style: red },
  critical: { mark: "✕", word: "Outage", style: red },
  maintenance: { mark: "◆", word: "Maintenance", style: accent },
  unknown: { mark: "?", word: "Status unknown", style: dim },
};

// Only github.com has githubstatus.com's status: not GitHub Enterprise, nor GitLab.
// The remote's host keeps it in view while gh can't read the repo, as in an outage;
// the repo's URL, for a remote whose host is an ssh alias.
const onGitHubCom = () => ui.host === "github.com" || hostOf(ui.repo?.url) === "github.com";

// Reads githubstatus.com's indicator into ui.status: "unknown" for one it doesn't
// list, an error, no answer in STATUS_TIMEOUT, or a Node without fetch. It never
// throws, so the POLL tick can leave it unawaited.
async function fetchStatus() {
  if (ui.statusing) return;
  ui.statusing = true;
  let state = "unknown";
  try {
    if (typeof globalThis.fetch === "function") {
      const r = await globalThis.fetch(STATUS_URL, { signal: AbortSignal.timeout(STATUS_TIMEOUT) });
      if (r.ok) {
        const indicator = (await r.json())?.status?.indicator;
        if (typeof indicator === "string" && Object.hasOwn(STATUS, indicator)) state = indicator;
      } else await r.body?.cancel();
    }
  } catch {
    // Offline, refused, timed out or not JSON: the header says the status is unknown.
  }
  ui.status = { state, at: Date.now() };
  ui.statusing = false;
  draw();
}

// While the tab shows a github.com repo, read the status when there's none yet or
// it's STATUS_POLL old: on each POLL tick, and after the first refresh.
function pollStatus() {
  if (!ui.visible || !onGitHubCom()) return;
  if (ui.status && Date.now() - ui.status.at < STATUS_POLL) return;
  return fetchStatus();
}

// Which forge answered for a host, so a self-hosted one isn't probed on every refresh.
const forgeCache = new Map();

// One forge's repo, pull requests and issues; { error } when its CLI can't read the repo.
async function load(forge, root) {
  const sh = (args) => run(forge.cli, args, { cwd: root }).catch((e) =>
    ({ code: -1, stderr: e.code === "ENOENT" ? `${forge.cli} isn't installed` : `Can't run ${forge.cli}: ${e.message}` }));
  const [repo, prs, issues, labels] = await Promise.all([
    sh(forge.repoArgs), sh(forge.prArgs), sh(forge.issueArgs), forge.labelArgs ? sh(forge.labelArgs) : null,
  ]);
  if (repo.code !== 0) return { error: firstLine(repo.stderr) || `Not a ${forge.name} repository` };
  const colors = {};
  // Label colors are a nicety: without them the dots are grey.
  try { if (labels?.code === 0) for (const l of JSON.parse(labels.stdout)) colors[l.name] = l.color; } catch {}
  const result = { repo: forge.repo(JSON.parse(repo.stdout)), errors: {}, prs: [], issues: [] };
  if (prs.code === 0) result.prs = JSON.parse(prs.stdout).map(forge.toPr); else result.errors.prs = firstLine(prs.stderr);
  if (issues.code === 0) result.issues = JSON.parse(issues.stdout).map((i) => forge.toIssue(i, colors)); else result.errors.issues = firstLine(issues.stderr);
  return result;
}

// A failed open shows the URL, so a panel without a browser (on a remote machine,
// say) never just does nothing. A success draws nothing.
let opens = 0;
function openUrl(url) {
  if (!url) return;
  if (ui.notice) { ui.notice = null; draw(); }
  const cmd = process.platform === "darwin" ? "open" : "xdg-open";
  const seq = ++opens;
  let done = false;
  const fail = (reason) => {
    if (done || seq !== opens) return;
    done = true;
    ui.notice = { url, reason: clean(reason) };
    // Keep the selected row, and the URL under it, in view above the notice.
    ui.follow = true;
    draw();
  };
  try {
    spawn(cmd, [url], { stdio: "ignore" })
      .on("error", (e) => fail(e.code === "ENOENT" ? `${cmd} not found` : e.message))
      .on("exit", (code, signal) => { if (code !== 0) fail(code == null ? `${cmd} stopped by ${signal}` : `${cmd} exited ${code}`); })
      .unref();
  } catch (e) { fail(e.message); }
}

// ── Agent actions ───────────────────────────────────────────────────────────
// An issue can be handed to the issue-resolver skill, a pull request to
// issue-pr-review: a new pane right of your agent (or the pane the panel follows)
// runs the agent of the action's profile, prompted with the skill and the bare
// number, nothing else from the row. With no profile assigned, Claude Code
// starts through `mcc run`.

const IDD = "https://luongnv.com/idd";
const ACTIONS = {
  issues: { label: "Resolve", key: "resolve", skill: "issue-resolver", noun: "issue" },
  prs: { label: "Review", key: "review", skill: "issue-pr-review", noun: "pull request" },
};
const isNumber = (n) => Number.isSafeInteger(n) && n > 0;

// The text on an action's (or Auto-pilot's) button: your label, else its name.
const labelOf = (key) => ui.labels[key] ?? P.DEFAULT_LABELS[key];

// Both skills drive `gh`, so the action is offered on GitHub only.
function actionFor(view, index = ui.sel[view]) {
  if (ui.forge !== FORGES.github) return null;
  const item = ui[view]?.[index];
  return item && isNumber(item.number) ? { ...ACTIONS[view], label: labelOf(ACTIONS[view].key), number: item.number } : null;
}

// ── Auto-pilot ────────────────────────────────────────────────────────
// The header's ☑ (or p) turns the issue rows into checkboxes; Start runs one agent
// on every issue checked: with no custom prompt, the IDD auto-pilot skill with
// --issues 12,15, in the list's order. It starts the profile Resolve would, so
// profiles stay assigned to Resolve and Review only. Like Resolve, on GitHub's
// issues only; leaving them leaves the mode.

const AUTOPILOT = { label: "Auto-pilot", key: "autopilot", verb: "auto-pilot", skill: "auto-pilot", noun: "issues", button: "Start", profiles: "Resolve" };
const autopilotOffered = () => ui.view === "issues" && ui.forge === FORGES.github;

// Out of the mode, nothing checked.
function leaveAutopilot() {
  ui.autopilot.on = false;
  ui.autopilot.checked.clear();
}

// Out of the mode without the user asking (another list, forge or repo): say so when
// that unchecked anything, so a stray tab or arrow doesn't lose a selection unseen.
function dropAutopilot() {
  const n = ui.autopilot.on ? ui.autopilot.checked.size : 0;
  leaveAutopilot();
  if (n) ui.notice = { tone: "info", text: `Left ${labelOf(AUTOPILOT.key)}: ${n} checked issue${n === 1 ? "" : "s"} unchecked.`, url: null };
}

// Whether the mode is on. Every look at it keeps it true to the list: off where it
// isn't offered (the pull requests, another forge, another repo), and an issue gone
// from the list (closed, or not in a refresh's answer) no longer checked. A failed
// fetch, of the issues or of the whole repo, leaves the list empty or as it was: that
// says nothing of what is open, so what is checked stays checked until a fetch answers.
function autopilotOn() {
  const ap = ui.autopilot;
  if (!ap.on) return false;
  if (!autopilotOffered()) { dropAutopilot(); return false; }
  if (ui.error || ui.errors?.issues) return true;
  const open = new Set(ui.issues.map((i) => i.number));
  for (const n of ap.checked) if (!open.has(n)) ap.checked.delete(n);
  return true;
}

// The checked issues' numbers, in the list's order, not the order they were checked in;
// none while the repo can't be read, as the list may then be an old one.
const checkedNumbers = () => (autopilotOn() && !ui.error ? ui.issues.filter((i) => isNumber(i.number) && ui.autopilot.checked.has(i.number)).map((i) => i.number) : []);

// The header's ☑ and p: into the mode, with nothing checked, or out of it.
function toggleAutopilot() {
  if (autopilotOn()) leaveAutopilot();
  else if (autopilotOffered() && !ui.menu) ui.autopilot.on = true;
  else return;
  if (ui.confirm) cancelMerge();
  draw();
}

// A row's checkbox, by the row's number: a click on the row, space or x.
function toggleCheck(index) {
  const item = ui.issues[index];
  if (!autopilotOn() || !item || !isNumber(item.number)) return;
  const { checked } = ui.autopilot;
  if (checked.has(item.number)) checked.delete(item.number);
  else checked.add(item.number);
  draw();
}

const autopilotAction = (numbers) => ({ ...AUTOPILOT, label: labelOf(AUTOPILOT.key), profiles: labelOf("resolve"), numbers });

// Start, or enter in the mode: nothing while no issue is checked. With only the
// default profile it starts at once; with more, the profile menu opens at the
// bottom, as for a, and the one chosen starts. One launch, or one menu, at a time.
function startAutopilot() {
  const numbers = checkedNumbers();
  if (!numbers.length || ui.acting || ui.menu) return ui.acting;
  const { store } = readStore();
  const { entries, sel } = P.profileChoices(store, "resolve");
  if (entries.length === 1) return start(autopilotAction(numbers), entries[0], P.resolvePrompt(store, "autopilot"));
  ui.menu = { view: "issues", autopilot: true, count: numbers.length, key: "autopilot", entries, sel, top: 0, anchor: "keys" };
  ui.follow = true;
  draw();
  return ui.acting;
}

// The issues an Auto-pilot works on, for its notices: every one up to four, then how
// many more.
function issueList(numbers) {
  const shown = numbers.length > 4 ? numbers.slice(0, 3) : numbers;
  const refs = shown.map((n) => `#${n}`).join(", ");
  return `issue${numbers.length === 1 ? "" : "s"} ${refs}${shown.length < numbers.length ? ` and ${numbers.length - shown.length} more` : ""}`;
}

// The new pane's label: the action and its number, or Auto-pilot's numbers, up to
// three, else the first and how many more (autopilot-12+4): digits, - and + only.
function paneLabel(action) {
  if (!action.numbers) return `${action.key}-${action.number}`;
  const n = action.numbers;
  return n.length <= 3 ? `${action.key}-${n.join("-")}` : `${action.key}-${n[0]}+${n.length - 1}`;
}

// ── Merging a pull request ────────────────────────────────────────────
// Every pull request, and every GitLab merge request, has a Merge button. The first
// press only asks: the button reads Confirm merge #N, and the notice says pressing
// it merges. A second press on that button merges that pull request with `gh pr
// merge` (`glab mr merge` on GitLab), only while its head is still the commit the
// list showed at the first press. Any other key or click takes the question back.

const MERGE_FLAGS = { squash: "--squash", merge: "--merge", rebase: "--rebase" };
const MERGE_NAMES = { squash: "squash", merge: "merge commit", rebase: "rebase" };
// A head commit: SHA-1 or SHA-256, as git prints it.
const isCommit = (head) => typeof head === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head);
const whole = (n) => { if (!isNumber(n)) throw new Error("not a number"); return n; };

// The merge method for a GitHub repo (forge.repo's shape): squash, else a merge
// commit, else rebase, as the repo allows; null when it allows none, or gh didn't say.
function mergeStrategy(repo) {
  const m = repo?.merges;
  return ["squash", "merge", "rebase"].find((s) => m?.[s] === true) ?? null;
}

// `gh pr merge`'s arguments, built from an integer, a known method and a commit
// hash only: never from a title or body. Without a hash it can't check the head.
// Never --delete-branch: gh would delete the local branch too and switch
// your checkout, and a failure there would exit non-zero after the merge itself
// went through. The branch is deleted on GitHub afterwards instead, by
// branchDelete's `gh api` call, whose only other input is the pull request's
// branch name: checked against git's rules for a branch name and URL-encoded.
// The local branch and checkout are tidied after that, step by step, by
// localCleanup, so a step that fails is said without hiding the merge.
function mergeArgs(number, strategy, head = null) {
  whole(number);
  if (!["squash", "merge", "rebase"].includes(strategy)) throw new Error("not a merge method");
  const args = ["pr", "merge", String(number), MERGE_FLAGS[strategy]];
  if (isCommit(head)) args.push("--match-head-commit", head);
  return args;
}

// `glab mr merge`'s: --yes, since no one is there to answer its prompt, and no
// method, so the project's own applies. With a pipeline running glab sets the merge
// request to merge when it passes; the look at the result afterwards says so. In
// any merge mode but "keep", --remove-source-branch: GitLab deletes the branch
// when the merge request merges, then or once its pipeline passes, and never when
// the merge fails.
function gitlabMergeArgs(iid, head = null, mode = "delete") {
  const args = ["mr", "merge", String(whole(iid)), "--yes"];
  if (mode !== "keep") args.push("--remove-source-branch");
  if (isCommit(head)) args.push("--sha", head);
  return args;
}

// ── Deleting a merged pull request's branch ───────────────────────────
// The settings' Merge mode: "delete" (the default) deletes a pull request's branch
// once the forge says it merged; "keep" leaves it. It's kept in STATE's `merge`
// file, read again at every merge and every time the settings draw it: anything
// but "keep" there (no file, an empty or damaged one) means delete.

const MERGE_MODES = { delete: "Delete the branch", keep: "Keep the branch" };
const mergeFile = () => path.join(STATE, "merge");

function mergeMode() {
  try { return fs.readFileSync(mergeFile(), "utf8").trim() === "keep" ? "keep" : "delete"; } catch { return "delete"; }
}

// Throws, with why, when the file can't be written.
function saveMergeMode(mode) {
  try {
    fs.mkdirSync(STATE, { recursive: true });
    fs.writeFileSync(mergeFile(), mode === "keep" ? "keep" : "delete");
  } catch (e) { throw new Error(`Can't save the merge mode: ${e.message}`); }
}

// owner/repo, as gh names a repo: no "." or ".." for either part.
const isRepoName = (name) => typeof name === "string" && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(name) && !name.split("/").some((s) => s === "." || s === "..");

// A branch name git itself would take (git check-ref-format's rules): nothing that
// could be read as a flag, a path out of the endpoint, or another ref.
function isBranchName(b) {
  return typeof b === "string" && b.length > 0 && b.length <= 255 && b !== "@" &&
    !/[\x00-\x20\x7f~^:?*[\\]/.test(b) && !b.includes("..") && !b.includes("//") && !b.includes("@{") &&
    !b.startsWith("-") && !b.startsWith("/") && !b.endsWith("/") && !b.endsWith(".") &&
    !b.split("/").some((s) => s.startsWith(".") || s.endsWith(".lock"));
}

// The host of the repo's web URL, for gh api's --hostname: gh would otherwise send
// the request to github.com, whatever the repo's host. Null when it isn't a plain
// http(s) URL with a host name.
function hostOf(url) {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) && /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?$/i.test(u.host) ? u.host.toLowerCase() : null;
  } catch { return null; }
}

// What becomes of a merged GitHub pull request's branch: { args } for the `gh api`
// call that deletes it on GitHub, or { kept } with why it stays; null when the repo
// deletes merged branches itself. Only a branch of this repo is ever deleted: never
// one of a fork, or one gh didn't say is not; never the branch it merged into or
// the repo's default branch, nor any while gh didn't say which that is; and only
// by a name, repo and host that pass their checks. `pr` and `repo` are the list's,
// as they were when the merge was pressed.
function branchDelete(repo, pr) {
  if (repo?.autoDelete === true) return null;
  const branch = pr?.branch;
  if (pr?.cross !== false) return { kept: pr?.cross === true ? "it's in a fork" : "gh didn't say whether it's in a fork" };
  if (!isBranchName(branch)) return { kept: "its name isn't one git takes" };
  if (typeof repo?.defaultBranch !== "string" || typeof pr.base !== "string") return { kept: "gh didn't say which branch is the default" };
  if (branch === pr.base || branch === repo.defaultBranch) return { kept: "it's the branch it merged into, or the default one" };
  const host = hostOf(repo.url);
  if (!isRepoName(repo.name) || !host) return { kept: "the repo's name or host can't be read" };
  const ref = branch.split("/").map(encodeURIComponent).join("/");
  return { args: ["api", "--hostname", host, "-X", "DELETE", `repos/${repo.name}/git/refs/heads/${ref}`] };
}

// The pull requests merged from the panel. A refresh that began before a merge
// finished can answer after it, with the pull request still open: its answer
// mustn't list it again. begin() numbers each refresh as it starts, add() notes a
// merge in a repo's root as it finishes, and filter() drops, from a refresh's pull
// requests, those merged in that root since the refresh began. A refresh that
// began after a merge is the forge's own word on it, so filter() then forgets it.
function mergeGuard() {
  let latest = 0;
  const merged = new Map();
  const key = (root, number) => `${root}\n${number}`;
  return {
    begin: () => ++latest,
    add(root, number) { merged.set(key(root, number), latest); },
    filter(prs, root, began) {
      const kept = (prs ?? []).filter((p) => !(merged.get(key(root, p.number)) >= began));
      for (const [k, at] of merged) if (at < began && k.startsWith(key(root, ""))) merged.delete(k);
      return kept;
    },
  };
}
const merges = mergeGuard();
// The same for the issues closed from the panel.
const closes = mergeGuard();

// Whether the press that asked is a Merge press about `number`, or a Close press
//: an issue and a pull request can have the same number.
// A press asks only in the repo it was pressed in, even before a move to another
// repo, which may have an item with the same number, takes the question back (#51).
const askingMerge = (number) => ui.confirm?.kind !== "close" && ui.confirm?.number === number && ui.confirm.root === ui.root;
const askingClose = (number) => ui.confirm?.kind === "close" && ui.confirm.number === number && ui.confirm.root === ui.root;

// The Merge button of pull request `index`, on any forge that can merge: its
// number, how it is shown (#12, or !12 on GitLab), `armed` once a press asked, and
// `merging` while its merge runs: only in the repo it was pressed in, since
// another repo can have a pull request with the same number.
function mergeFor(index) {
  const forge = ui.forge, item = ui.prs[index];
  if (!forge?.mergeArgs || !item || !isNumber(item.number)) return null;
  const merging = ui.merging?.number === item.number && ui.merging.root === ui.root;
  return { number: item.number, ref: `${forge.mark}${item.number}`, armed: askingMerge(item.number), merging };
}

// A second press sooner than this after the first is a double click, not a
// confirmation: it does nothing, and the question stays.
const MERGE_GAP = 400;

const noMerge = (ref) => `Can't merge ${ref}: the repo allows no squash, merge commit or rebase, or gh didn't say which.`;

// A Merge button pressed, or m. The pull request is found again by its
// number, so only that one is ever merged. One merge, or one launch, at a time.
// `byKey` is y answering the question: a key is no double click, so it
// confirms however soon after the press that asked.
function pressMerge(number, byKey = false) {
  if (ui.acting || ui.menu) return ui.acting;
  const index = ui.prs.findIndex((p) => p.number === number);
  const merge = index >= 0 ? mergeFor(index) : null;
  if (!merge) return null;
  if (askingMerge(number)) {
    if (!byKey && Date.now() - ui.confirm.at < MERGE_GAP) return null;
    // The head commit the list showed at the first press, even when a refresh since
    // read a newer one: the merge is refused when the branch moved (#51).
    const { head } = ui.confirm;
    ui.confirm = null;
    ui.sel.prs = index;
    return mergeNow(number, head);
  }
  const method = ui.forge.mergeMethod(ui.repo);
  if (!method) {
    ui.confirm = null;
    say("error", noMerge(merge.ref));
    return null;
  }
  // The question leaves the selection and the scroll as they were, so Confirm merge
  // is drawn where Merge was pressed; only when the notice would cover it does the
  // list scroll, just enough to keep it in view.
  const shown = ui.buttons.some((b) => b.merge === number);
  ui.confirm = { kind: "merge", number, root: ui.root, notice: null, at: Date.now(), head: ui.prs[index].head ?? null };
  // The notice names the merge mode too: whether the branch goes with it.
  const then = mergeMode() === "keep" ? "keeping its branch" : "then delete its branch";
  ui.notice = { tone: "info", text: clean(`Press Confirm merge ${merge.ref} or y to merge it (${method}, ${then}). Any other key or click cancels.`), url: null };
  ui.confirm.notice = ui.notice;
  draw();
  for (let i = 0; shown && i < 12 && !ui.buttons.some((b) => b.merge === number); i++) { ui.top.prs++; draw(); }
  return null;
}

// Takes back a press that only asked, Merge or Close, and the notice that asked.
function cancelMerge() {
  if (ui.notice && ui.notice === ui.confirm?.notice) ui.notice = null;
  ui.confirm = null;
  draw();
}

// y while a Merge or Close press asks: the second press, from the keyboard.
function confirmByKey() {
  const { kind, number } = ui.confirm;
  return kind === "close" ? pressClose(number, true) : pressMerge(number, true);
}

// The second press: like a launch, it holds ui.acting while the CLI runs, so its
// progress stays up and nothing else starts meanwhile. A merge that fails on the
// way gives its button back before the notice saying so is drawn.
function mergeNow(number, head) {
  ui.acting = mergePr(number, head)
    .catch((e) => { ui.merging = null; say("error", `Can't merge ${ui.forge?.mark ?? "#"}${number}: ${e.message}`); })
    .finally(() => { ui.acting = null; if (ui.merging) { ui.merging = null; draw(); } });
  return ui.acting;
}

// `head` is the head commit as the list showed it at the first press; undefined
// takes the list's now.
async function mergePr(number, head) {
  const forge = ui.forge, root = ui.root, repo = ui.repo, listed = ui.prs.find((p) => p.number === number);
  const pr = listed && head !== undefined ? { ...listed, head } : listed;
  const ref = `${forge?.mark ?? "#"}${number}`;
  if (!pr || !forge?.mergeArgs || !root) return say("error", `The ${forge?.pr ?? "pull request"} ${ref} isn't in the list any more, so nothing was merged.`);
  if (!forge.mergeMethod(repo)) return say("error", noMerge(ref));
  // The merge mode, read now, and the same for the merge and its branch.
  const mode = mergeMode();
  const args = forge.mergeArgs(number, repo, pr.head, mode);
  const sh = (a) => run(forge.cli, a, { cwd: root }).catch((e) =>
    ({ code: -1, stdout: "", stderr: e.code === "ENOENT" ? `${forge.cli} isn't installed` : e.message }));
  // Its button reads Merging #N… from the first frame on, and takes no press.
  // It's given back before the frame that says how the merge went, which is the
  // last one drawn when nothing more happens.
  ui.merging = { root, number };
  say("info", `Merging ${ref}…`);
  const r = await sh(args);
  if (r.code !== 0) {
    ui.merging = null;
    return say("error", `Can't merge ${ref}: ${firstLine(r.stderr) || firstLine(r.stdout) || `${forge.cli} exited ${r.code}`}`);
  }
  // A merge the CLI accepted can still be waiting: for checks (auto-merge) or in a
  // merge queue. Only a pull request the forge says is merged leaves the list.
  const view = await sh(forge.viewArgs(number));
  ui.merging = null;
  let merged = null;
  if (view.code === 0) try { merged = forge.merged(JSON.parse(view.stdout)); } catch {}
  if (merged === true) {
    // Out of the list now, and out of a refresh that was already running.
    merges.add(root, number);
    if (ui.root === root) {
      ui.prs = ui.prs.filter((p) => p.number !== number);
      ui.sel.prs = Math.min(ui.sel.prs, Math.max(0, ui.prs.length - 1));
    }
    // Only now, with the forge saying it merged, is its branch deleted, and
    // then the checkout tidied; a failure there is said, but the merge stands.
    if (mode === "delete") {
      const [tone, text] = forge.branchDelete ? await deleteBranch(forge, sh, ref, repo, pr) : ["ok", `Merged ${ref}`];
      const steps = await localCleanup(root, repo, pr);
      say(tone === "error" || steps.some((s) => s.failed) ? "error" : tone, [text, ...steps.map((s) => s.text)].join("; "));
    } else say("ok", `Merged ${ref}`);
  } else if (merged === false) say("ok", `${ref} will merge when its checks pass or the queue reaches it`);
  else say("ok", `Merge sent for ${ref}; refreshing to see its state`);
  // Read the list again: now, or on the next poll when a refresh is already running.
  ui.fetchedAt = 0;
  refresh();
}

// A merged pull request's branch, deleted on GitHub by `gh api`, and
// [tone, text] for the notice that says how it went. "Reference does not exist"
// is a branch already gone (HTTP 422): deleted all the same.
async function deleteBranch(forge, sh, ref, repo, pr) {
  const plan = forge.branchDelete(repo, pr);
  if (!plan) return ["ok", `Merged ${ref}`];
  if (plan.kept) return ["ok", `Merged ${ref} and kept its branch ${pr.branch ?? ""}: ${plan.kept}`];
  say("info", `Merged ${ref}; deleting its branch ${pr.branch}…`);
  const r = await sh(plan.args);
  if (r.code === 0) return ["ok", `Merged ${ref} and deleted its branch ${pr.branch}`];
  if (`${r.stderr}\n${r.stdout}`.includes("Reference does not exist")) return ["ok", `Merged ${ref}; its branch ${pr.branch} was already deleted`];
  return ["error", `Merged ${ref}, but couldn't delete its branch ${pr.branch}: ${firstLine(r.stderr) || firstLine(r.stdout) || `${forge.cli} exited ${r.code}`}`];
}

// ── Back on the default branch after a merge ──────────────────────────
// In the merge mode that deletes, once the forge says the pull request merged,
// the panel also tidies the checkout it merged from (the repo's folder), with git:
//  - checked out on the merged branch with nothing uncommitted, it switches to the
//    repo's default branch; on the default branch with nothing uncommitted, it
//    pulls it, --ff-only, so a default branch with commits of its own is left as it
//    is; the pull's --prune drops the remote-tracking branches whose branch is
//    gone. Otherwise `git fetch --prune` does that alone;
//  - it deletes the local copy of the merged branch, with -D since a squash merge
//    leaves it unmerged as git sees it, but only while it's not checked out and
//    its tip is still the head commit that merged: one that moved since is kept.
// Never the branch it merged into or the repo's default branch, and only a branch
// whose name git takes, and only when the default branch is known: on GitLab,
// whose CLI doesn't say which it is, no local branch is deleted. git runs with
// GIT_TERMINAL_PROMPT=0 and detached, with no terminal of its own, so a remote
// asking for a password or a passphrase (ssh's too) fails rather than prompts over
// the panel. Returns the steps, { text, failed }, in the order they ran, for the
// merge's notice; a failure's reason is git's first fatal: or error: line.
async function localCleanup(root, repo, pr) {
  const branch = pr?.branch;
  if (!isBranchName(branch) || branch === pr.base || branch === repo?.defaultBranch) return [];
  const main = isBranchName(repo?.defaultBranch) ? repo.defaultBranch : null;
  const steps = [];
  const git = (args) => run("git", args, { cwd: root, detached: true, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }).catch((e) =>
    ({ code: -1, stdout: "", stderr: e.code === "ENOENT" ? "git isn't installed" : e.message }));
  // git pull's stderr starts with the fetch's "From <remote>" or a hint: the reason
  // is on its fatal: or error: line.
  const why = (r) => `${r.stderr ?? ""}`.split("\n").map((l) => l.trim()).find((l) => /^(fatal|error):/.test(l))
    || firstLine(r.stderr) || firstLine(r.stdout) || `git exited ${r.code}`;
  const ok = (text) => steps.push({ text, failed: false });
  const fail = (text, r) => steps.push({ text: `${text}: ${why(r)}`, failed: true });
  const head = await git(["branch", "--show-current"]);
  if (head.code !== 0) { fail("couldn't read the checkout", head); return steps; }
  // Empty on a detached HEAD: on no branch, so none is switched from.
  let current = head.stdout.trim();
  let clean = false;
  if (main && (current === branch || current === main)) {
    const status = await git(["status", "--porcelain"]);
    if (status.code !== 0) { fail("couldn't read the checkout", status); return steps; }
    clean = status.stdout.trim() === "";
  }
  if (current === branch) {
    if (!main) ok(`stayed on ${branch}: the default branch isn't known`);
    else if (!clean) ok(`stayed on ${branch}: it has uncommitted changes`);
    else {
      const r = await git(["switch", main]);
      if (r.code !== 0) fail(`couldn't switch to ${main}`, r);
      else { current = main; ok(`switched to ${main}`); }
    }
  }
  if (main && current === main && clean) {
    const r = await git(["pull", "--ff-only", "--prune"]);
    if (r.code === 0) ok(`pulled ${main}`);
    else fail(`couldn't pull ${main}`, r);
  } else {
    const r = await git(["fetch", "--prune"]);
    if (r.code !== 0) fail("couldn't prune the deleted branches", r);
  }
  if (main && current !== branch) {
    const tip = await git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
    // Not found: there's no local copy to delete.
    if (tip.code === 0) {
      if (!isCommit(pr.head) || tip.stdout.trim() !== pr.head) ok(`kept the local ${branch}: its tip isn't the commit that merged`);
      else {
        const r = await git(["branch", "-D", "--", branch]);
        if (r.code === 0) ok(`deleted the local ${branch}`);
        else fail(`couldn't delete the local ${branch}`, r);
      }
    }
  }
  return steps;
}

// ── Closing an issue ──────────────────────────────────────────────────
// Every issue, on GitHub and GitLab, has a Close button. Like Merge, the first
// press only asks: the button reads Confirm close #N, and the notice says pressing
// it closes the issue. A second press, or y, closes that issue with `gh issue close`
// (`glab issue close` on GitLab), and nothing else: no agent, no pull request.
// Any other key or click takes the question back.

// The Close button of issue `index`: its number, how it is shown, `armed` once a
// press asked, and `closing` while its close runs, only in the repo it was pressed in.
function closeFor(index) {
  const forge = ui.forge, item = ui.issues[index];
  if (!forge?.closeArgs || !item || !isNumber(item.number)) return null;
  const closing = ui.closing?.number === item.number && ui.closing.root === ui.root;
  return { number: item.number, ref: `#${item.number}`, verb: "Close", doing: "Closing", armed: askingClose(item.number), closing };
}

// A Close button pressed, or c. The issue is found again by its number, so
// only that one is ever closed. One close, merge or launch at a time. `byKey` is y
// answering the question, as for Merge.
function pressClose(number, byKey = false) {
  if (ui.acting || ui.menu) return ui.acting;
  const index = ui.issues.findIndex((i) => i.number === number);
  const close = index >= 0 ? closeFor(index) : null;
  if (!close) return null;
  if (askingClose(number)) {
    if (!byKey && Date.now() - ui.confirm.at < MERGE_GAP) return null;
    ui.confirm = null;
    ui.sel.issues = index;
    return closeNow(number);
  }
  // As with Merge, the question scrolls the list only when the notice would cover
  // the button, so Confirm close is drawn where Close was pressed.
  const shown = ui.buttons.some((b) => b.close === number);
  ui.confirm = { kind: "close", number, root: ui.root, notice: null, at: Date.now() };
  ui.notice = { tone: "info", text: clean(`Press Confirm close ${close.ref} or y to close it. Any other key or click cancels.`), url: null };
  ui.confirm.notice = ui.notice;
  draw();
  for (let i = 0; shown && i < 12 && !ui.buttons.some((b) => b.close === number); i++) { ui.top.issues++; draw(); }
  return null;
}

// The second press: it holds ui.acting while the CLI runs, like a merge.
function closeNow(number) {
  ui.acting = closeIssue(number)
    .catch((e) => { ui.closing = null; say("error", `Can't close #${number}: ${e.message}`); })
    .finally(() => { ui.acting = null; if (ui.closing) { ui.closing = null; draw(); } });
  return ui.acting;
}

async function closeIssue(number) {
  const forge = ui.forge, root = ui.root, ref = `#${number}`;
  if (!ui.issues.some((i) => i.number === number) || !forge?.closeArgs || !root) return say("error", `The issue ${ref} isn't in the list any more, so nothing was closed.`);
  // Its button reads Closing #N… until the CLI answers, and takes no press.
  ui.closing = { root, number };
  say("info", `Closing ${ref}…`);
  const r = await run(forge.cli, forge.closeArgs(number), { cwd: root }).catch((e) =>
    ({ code: -1, stdout: "", stderr: e.code === "ENOENT" ? `${forge.cli} isn't installed` : e.message }));
  ui.closing = null;
  if (r.code !== 0) return say("error", `Can't close ${ref}: ${firstLine(r.stderr) || firstLine(r.stdout) || `${forge.cli} exited ${r.code}`}`);
  // Out of the list now, and out of a refresh that was already running.
  closes.add(root, number);
  if (ui.root === root) {
    ui.issues = ui.issues.filter((i) => i.number !== number);
    ui.sel.issues = Math.min(ui.sel.issues, Math.max(0, ui.issues.length - 1));
  }
  say("ok", `Closed ${ref}`);
  ui.fetchedAt = 0;
  refresh();
}

const readable = (file) => { try { return fs.statSync(file).isFile(); } catch { return false; } };
const dirs = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(dir, d.name)); } catch { return []; } };
const json = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } };
const safeName = (n) => typeof n === "string" && /^[\w.-]+$/.test(n) ? n : null;
const pluginName = (dir) => safeName(json(path.join(dir, ".claude-plugin", "plugin.json"))?.name);
// Claude Code, started directly or by `mcc run`, takes a skill as a slash command.
const claudeStyle = (kind) => kind === "claude" || kind === "mcc";

// How to call `skill` for an agent of `kind` working in `root`: its name, or
// "plugin:name" when Claude has it only from a plugin; null when it isn't found.
// Folders are checked for every kind, since a wrong "not installed" is the worse mistake.
// `claudeDir` is the Claude Code config folder to look in: for mcc, the profile's
// folder that `mcc env` reports; ~/.claude when it isn't given. Devin keeps its
// own in ~/.config/devin, ~/.config/cognition and a repo's .devin or .cognition.
function findSkill(kind, skill, root, claudeDir = null) {
  const home = os.homedir(), claude = claudeDir || path.join(home, ".claude");
  const folders = [".claude", ".agents", ".codex", ".cognition", `.${kind}`].flatMap((d) => [path.join(home, d, "skills"), ...(root ? [path.join(root, d, "skills")] : [])]);
  folders.push(...["devin", "cognition"].map((d) => path.join(home, ".config", d, "skills")));
  if (claudeStyle(kind)) folders.push(path.join(claude, "skills"));
  if (folders.some((f) => readable(path.join(f, skill, "SKILL.md")))) return skill;
  if (!claudeStyle(kind)) return null;
  // Claude plugins: the installed ones (installed_plugins.json) that settings.json
  // doesn't disable, each with <installPath>/skills/<skill>, and synced ones, laid
  // out as plugins/synced/<account>/<plugin>/<skill>. A cached copy alone doesn't count.
  const plugins = path.join(claude, "plugins");
  const enabled = { ...json(path.join(claude, "settings.json"))?.enabledPlugins };
  if (root) for (const f of ["settings.json", "settings.local.json"]) Object.assign(enabled, json(path.join(root, ".claude", f))?.enabledPlugins);
  const installed = Object.entries(json(path.join(plugins, "installed_plugins.json"))?.plugins ?? {})
    .filter(([key, list]) => enabled[key] !== false && Array.isArray(list))
    .flatMap(([key, list]) => list
      .filter((i) => typeof i?.installPath === "string" && (i.scope !== "project" && i.scope !== "local" || i.projectPath === root))
      .map((i) => [i.installPath, safeName(key.split("@")[0])]));
  const roots = [...installed, ...dirs(path.join(plugins, "synced")).flatMap(dirs).map((p) => [p, null])];
  for (const [dir, fallback] of roots) {
    if (![path.join(dir, "skills", skill), path.join(dir, skill)].some((d) => readable(path.join(d, "SKILL.md")))) continue;
    const name = pluginName(dir) ?? fallback;
    return name ? `${name}:${skill}` : skill;
  }
  return null;
}

// Built from the skill name and an integer only, or from your custom prompt
// (`template`) with its {number} filled in: never from a title or body. For
// Auto-pilot, from the checked issues' numbers: the skill with --issues
// 12,15, or your prompt with its {numbers} filled in.
function promptFor(kind, skill, action, template = null) {
  if (action.numbers !== undefined) {
    if (template !== null) return P.expandNumbers(template, action.numbers);
    const list = P.expandNumbers(P.PROMPT_LIST_TOKEN, action.numbers);
    return claudeStyle(kind) ? `/${skill} --issues ${list}` : `Use the ${skill} skill with --issues ${list}.`;
  }
  if (!isNumber(action.number)) throw new Error("not a number");
  if (template !== null) return P.expandPrompt(template, action.number);
  return claudeStyle(kind) ? `/${skill} ${action.number}` : `Use the ${skill} skill on ${action.noun} #${action.number}.`;
}

// herdr reports a failure as {"error":{"code","message"}}.
function herdrError(r, what) {
  for (const text of [r.stderr, r.stdout]) {
    try { const e = JSON.parse(text).error; if (e?.message) return { code: e.code, message: e.message }; } catch {}
  }
  return { code: null, message: firstLine(r.stderr) || firstLine(r.stdout) || `${what} exited ${r.code}` };
}

function say(tone, text, url = null) {
  ui.notice = { tone, text: clean(text), url };
  ui.follow = true;
  draw();
}

// An executable on PATH, found by looking at the folders: no shell runs.
function which(name) {
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    if (!dir || !path.isAbsolute(dir)) continue;
    const file = path.join(dir, name);
    try { if (fs.statSync(file).isFile()) { fs.accessSync(file, fs.constants.X_OK); return file; } } catch {}
  }
  return null;
}

// The mcc binary: $MCC_BIN, else PATH, else the
// places mcc's installers use, as the PATH herdr's server starts the panel with may be
// thinner than your shell's. An MCC_BIN that isn't the full path of an
// executable file (a stale or relative one) is passed over for the rest, rather than
// being a command that fails later; relative folders are skipped, as which() skips
// them. HERDR_GITHUB_MCC_SYSTEM_DIRS, set only by the tests, replaces the two
// system-wide folders, so the tests never find the mcc of the machine running them.
function findMcc() {
  const runs = (file) => { try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); } catch { return false; } };
  const given = process.env.MCC_BIN;
  if (given && path.isAbsolute(given) && runs(given)) return given;
  const home = os.homedir();
  const system = process.env.HERDR_GITHUB_MCC_SYSTEM_DIRS?.split(path.delimiter) ?? ["/opt/homebrew/bin", "/usr/local/bin"];
  const dirs = [...(process.env.PATH || "").split(path.delimiter), path.join(home, ".local", "bin"), path.join(home, ".cargo", "bin"), ...system];
  for (const dir of dirs) {
    if (dir && path.isAbsolute(dir) && runs(path.join(dir, "mcc"))) return path.join(dir, "mcc");
  }
  return null;
}

// A command's output on one line, without its colors or any other control character.
const oneLine = (text) => fit(clean(firstLine(String(text ?? "").replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, ""))).trim(), 160);

// The profile store, read again on every use: the app may have changed it.
function readStore() {
  const file = P.storePath(os.homedir());
  let text = null, failed = null;
  try { text = fs.readFileSync(file, "utf8"); } catch (e) { if (e.code !== "ENOENT") failed = e.message; }
  const parsed = P.parseStore(text);
  if (failed) { parsed.warnings.unshift(`Can't read ${file}: ${failed}`); parsed.readOnly = true; }
  keepLabels(parsed.store);
  return { file, text, ...parsed };
}

// The buttons' labels from a store just read or saved, for the next draws.
function keepLabels(store) {
  ui.labels = Object.fromEntries(P.LABEL_KEYS.map((a) => [a, P.resolveLabel(store, a)]));
}

// A row's Resolve or Review button, and the a key, for the selected row. With only
// the default profile it starts at once; with more, it opens a menu of them, and the
// one you choose starts: under that row's button for a click, and for a ("keys") at
// the bottom of the panel, just above the key hints, where a phone over remote access
// shows it. One launch, or one menu, at a time. The header has no such button
// any more.
function act(view = ui.view, index = ui.sel[view], anchor = "row") {
  const action = actionFor(view, index);
  if (!action || ui.acting || ui.menu) return ui.acting;
  const { store } = readStore();
  const { entries, sel } = P.profileChoices(store, action.key);
  if (entries.length === 1) return start(action, entries[0], P.resolvePrompt(store, action.key));
  ui.menu = { view, number: action.number, key: action.key, entries, sel, top: 0, anchor };
  ui.follow = true;
  draw();
  return ui.acting;
}

function start(action, profile, template) {
  ui.acting = launch(action, ui.root || cwd, profile, template)
    // An Auto-pilot that started leaves the mode, nothing checked.
    .then((started) => { if (started && action.numbers) { leaveAutopilot(); draw(); } })
    .catch((e) => say("error", `Can't start an agent: ${e.message}`))
    .finally(() => { ui.acting = null; });
  return ui.acting;
}

// The menu's entry `i`, chosen: the store is read again, so a profile deleted since
// the menu opened, or a row gone in a refresh, starts nothing and says why. The
// action's custom prompt goes with whichever profile it is.
function startChoice(i) {
  const m = ui.menu;
  if (!m || ui.acting) return ui.acting;
  ui.menu = null;
  const { store } = readStore();
  const chosen = m.entries[i], profile = chosen ? P.findChoice(store, chosen.id) : null;
  // Auto-pilot's: the issues checked now, so one closed meanwhile isn't sent.
  if (m.autopilot) {
    const numbers = checkedNumbers();
    if (!numbers.length) { gone(m); return null; }
    if (!profile) {
      say("error", `The profile ${chosen?.name ?? ""} isn't there any more, so nothing started: press Start to choose another.`);
      return null;
    }
    return start(autopilotAction(numbers), profile, P.resolvePrompt(store, "autopilot"));
  }
  const index = ui[m.view].findIndex((x) => x.number === m.number);
  const action = index >= 0 ? actionFor(m.view, index) : null;
  if (!action) { gone(m); return null; }
  if (!profile) {
    say("error", `The profile ${chosen?.name ?? ""} isn't there any more, so nothing started: press a or ${action.label} to choose another.`);
    return null;
  }
  return start(action, profile, P.resolvePrompt(store, m.key));
}

// The menu's row left the list, in a refresh: nothing starts.
function gone(m) {
  if (m.autopilot) return say("error", "None of the checked issues is in the list any more, so nothing started.");
  const { noun } = ACTIONS[m.view];
  say("error", `The ${noun} #${m.number} isn't in the list any more, so nothing started.`);
}

function closeMenu() {
  ui.menu = null;
  draw();
}

// Keys and the mouse while the menu is open: ↑↓ (or k and j) move, stopping at either
// end; enter starts the one chosen; esc or q closes it, as does the wheel or a click
// anywhere but on a profile; ? lists these keys. Ctrl-C still closes the panel.
// Other keys do nothing.
function menuKey(m) {
  const k = m[0], menu = ui.menu;
  if (m[1] != null) {
    const button = Number(m[1]);
    if (button === 0 && m[4] === "M") click(Number(m[2]) - 1, Number(m[3]) - 1);
    else if (button === 64 || button === 65) closeMenu();
    return;
  }
  if (k === "\x03") return quit();
  if (UP.includes(k) || k === "k") menu.sel = Math.max(0, menu.sel - 1);
  else if (DOWN.includes(k) || k === "j") menu.sel = Math.min(menu.entries.length - 1, menu.sel + 1);
  else if (k === "\r" || k === "\n") return startChoice(menu.sel);
  else if (k === "\x1b" || k === "q") return closeMenu();
  else if (k === "?") return openHelp("menu");
  else return;
  draw();
}

// How long a launch through mcc waits: for Claude Code to show up in the new pane,
// polling herdr's agent list, then for it to settle. Tests shorten these.
const TIMING = { pollMs: 500, appearMs: 60000, waitMs: 30000 };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The harnesses herdr has no agent kind for, run as their own command line in the
// new pane: whether they're on PATH is checked first, so a missing one says so.
const COMMANDS = { vibe: "vibe", devin: "devin" };

// `template` is the action's custom prompt, or null for the IDD skill's. A custom
// prompt is sent as written, so it needs no skill: nothing looks for one. `action`
// has a `number`, or for Auto-pilot the checked issues' `numbers`. Resolves
// true once the agent's pane has started, so Start can leave the mode.
async function launch(action, root, profile, template = null) {
  // The profile is checked before anything runs: an unchecked one never reaches a command line.
  const invalid = P.validateProfile(profile);
  if (invalid.length) throw new Error(`Invalid profile: ${invalid.join("; ")}`);
  const harness = profile.harness, shown = P.HARNESS_NAMES[harness];
  // So is a custom prompt, with the number in it. Auto-pilot's grows with each issue
  // checked, so one that only fits with fewer says so.
  const custom = template === null ? null : promptFor(harness, null, action, template);
  const bad = custom === null ? [] : P.validatePrompt(custom);
  if (bad.length && action.numbers && [...custom].length > P.PROMPT_MAX) {
    const n = action.numbers.length;
    throw new Error(`The ${P.PROMPT_LABELS[action.key]} is ${[...custom].length} characters with ${n} issue${n === 1 ? "" : "s"} in it, more than ${P.PROMPT_MAX}: check fewer issues, or shorten it`);
  }
  if (bad.length) throw new Error(`Invalid prompt: ${bad.join("; ")}`);
  const what = action.numbers ? issueList(action.numbers) : `${action.noun} #${action.number}`, verb = action.verb ?? action.key;
  const again = action.button ?? action.label, forWhat = action.profiles ?? action.label;
  const herdr = (args, timeout) => run(HERDR, args, { timeout }).catch((e) =>
    ({ code: -1, stdout: "", stderr: e.code === "ENOENT" ? "herdr isn't installed" : e.message }));
  if (!target && !ui.tab) return say("error", `Open this panel in herdr to ${verb} ${what} with an agent.`);
  const mcc = harness === "mcc" ? findMcc() : null;
  if (harness === "mcc" && !mcc) {
    return say("error", `mcc isn't on your PATH: press s to pick another profile for ${forWhat}, or install mcc.`);
  }
  if (COMMANDS[harness] && !which(COMMANDS[harness])) {
    return say("error", `${shown} (${COMMANDS[harness]}) isn't on your PATH: press s to pick another profile for ${forWhat}, or install it.`);
  }
  say("info", `Finding where to ${verb} ${what}…`);
  const list = await herdr(["agent", "list"], 10000);
  if (list.code !== 0) return say("error", `Can't list agents: ${herdrError(list, "herdr").message}`);
  let agents;
  try { agents = JSON.parse(list.stdout).result.agents ?? []; } catch { return say("error", "Can't read herdr's agent list"); }
  // The new pane goes to the right of your agent, side by side: the one in the pane
  // the panel follows, else one in the panel's tab; with no agent there, to the right
  // of the pane the panel follows.
  const agent = agents.find((a) => a.pane_id === target) ?? agents.find((a) => ui.tab && a.tab_id === ui.tab && a.pane_id !== SELF);
  const anchor = agent?.pane_id ?? target;
  if (!anchor) return say("error", `No agent in this tab and no pane to start one next to. Click a pane here, then ${again} again.`);

  let claudeDir = null;
  if (harness === "mcc" && custom === null) {
    // The Claude Code profile `mcc run` would start in this repo, and its folder; for
    // a profile imported from mcc, the one it pins with --profile.
    const env = await run(mcc, ["env", "-q", "--shell", "bash", ...(profile.mccProfile ? [profile.mccProfile] : [])], { cwd: root, timeout: 10000 })
      .catch((e) => ({ code: -1, stdout: "", stderr: e.message }));
    claudeDir = env.code === 0 ? P.parseMccEnv(env.stdout, os.homedir()) : null;
    if (!claudeDir) {
      const why = env.code === 0 ? "mcc env didn't name a Claude Code folder" : `mcc env failed: ${firstLine(env.stderr) || `exit ${env.code}`}`;
      // An imported profile's mcc profile renamed or deleted in mcc since: the skills
      // aren't what is missing.
      if (profile.mccProfile && env.code !== 0) {
        return say("error", `mcc can't find the mcc profile ${profile.mccProfile} (${why}): press s to import it again, or to pick another profile for ${forWhat}.`);
      }
      return say("error", `The ${action.skill} skill isn't found for mcc (${why}). Install the skills from:`, IDD);
    }
  }
  const skill = custom === null ? findSkill(harness, action.skill, root, claudeDir) : null;
  if (custom === null && !skill) return say("error", `The ${action.skill} skill isn't installed for ${shown}. Install the skills from:`, IDD);
  const text = custom ?? promptFor(harness, skill, action);
  const plan = P.buildLaunch(profile, text);
  const note = plan.warnings.length ? ` (${plan.warnings.join("; ")})` : "";

  say("info", `Starting ${shown} to ${verb} ${what}…`);
  const split = await herdr(["pane", "split", anchor, "--direction", "right", "--cwd", root, "--no-focus"], 10000);
  let pane = null;
  try { const r = JSON.parse(split.stdout).result; pane = r?.pane?.pane_id ?? r?.pane_id ?? null; } catch {}
  if (split.code !== 0 || !pane) return say("error", `Can't open a pane for ${shown}: ${herdrError(split, "herdr").message}`);
  if (plan.mode === "command" && harness === "mcc") return runMcc(herdr, pane, [mcc, ...plan.argv.slice(1)], text);
  if (plan.mode === "command") return runCommand(herdr, pane, shown, plan.argv, text, note);

  const kind = plan.kind;
  const names = new Set(agents.map((a) => a.name).filter(Boolean));
  const base = paneLabel(action);
  let name = base;
  for (let k = 2; names.has(name); k++) name = `${base}-${k}`;
  // herdr's own timeout first, so a slow start reads as herdr's reason. The extra
  // arguments come from the checked profile only.
  const extra = plan.extraArgs.length ? ["--", ...plan.extraArgs] : [];
  const started = await herdr(["agent", "start", name, "--kind", kind, "--pane", pane, "--timeout", "55000", ...extra], 60000);
  if (started.code !== 0) {
    const e = herdrError(started, "herdr");
    if (e.code !== "agent_not_ready") {
      await herdr(["pane", "close", pane], 5000);
      return say("error", `${shown} didn't start: ${e.message}`);
    }
    // Not ready means the agent is asking you something, such as whether you
    // trust the folder: keep the pane, wait for your answer, then send the prompt.
    say("info", `${shown} is asking you something in the new pane. Answer it, and the panel sends: ${text}`);
    const ready = await herdr(["agent", "wait", pane, "--until", "idle", "--timeout", String(ANSWER_MS)], ANSWER_MS + 5000);
    if (ready.code !== 0) { say("error", `${shown} isn't ready in the new pane. When it is, send it: ${text}`); return true; }
  }
  const sent = await submit(herdr, pane, text);
  if (sent) { say("error", `${shown} started, but ${sent} Send it yourself in the new pane: ${text}`); return true; }
  say("ok", `Started ${shown} in a new pane: ${text}${note}`);
  return true;
}

// `mcc run -- … <prompt>` in the new pane: herdr types it into the pane's shell as
// one line, every word quoted, and Claude Code takes the prompt as its first
// message. mcc may first ask what to do about a usage limit, so the launch counts
// as started only once herdr sees Claude Code there, idle or working.
async function runMcc(herdr, pane, argv, text) {
  const ran = await herdr(["pane", "run", pane, P.shellJoin(argv)], 10000);
  if (ran.code !== 0) {
    await herdr(["pane", "close", pane], 5000);
    return say("error", `Can't run mcc in the new pane: ${herdrError(ran, "herdr").message}`);
  }
  say("info", `Starting ${P.HARNESS_NAMES.mcc} in the new pane: ${text}`);
  const statusIn = async () => {
    const r = await herdr(["agent", "list"], 10000);
    if (r.code !== 0) return null;
    try { const a = (JSON.parse(r.stdout).result.agents ?? []).find((x) => x.pane_id === pane); return a ? String(a.agent_status ?? "unknown") : null; } catch { return null; }
  };
  const waiting = () => { say("info", `Answer mcc in the new pane: it is waiting there, maybe asking about a usage limit. Claude Code then works on: ${text}`); return true; };
  const deadline = Date.now() + TIMING.appearMs;
  let found = await statusIn();
  while (found === null && Date.now() < deadline) {
    await sleep(TIMING.pollMs);
    found = await statusIn();
  }
  if (found === null) return waiting();
  const settled = await herdr(["agent", "wait", pane, "--until", "idle", "--until", "working", "--until", "blocked", "--timeout", String(TIMING.waitMs)], TIMING.waitMs + 5000);
  if (settled.code !== 0) return waiting();
  const status = await statusIn();
  if (status !== "idle" && status !== "working") return waiting();
  say("ok", `Started ${P.HARNESS_NAMES.mcc} in a new pane: ${text}`);
  return true;
}

// An agent herdr has no kind for, such as Mistral Vibe, Devin, or OpenCode with a
// model, run as its own command line in the new pane, prompt last: herdr types it
// into the pane's shell, every word quoted. herdr doesn't list such an agent, so the
// panel can't tell when it is ready: it says it opened it, and a question the agent
// asks first, such as whether you trust the folder, is answered in the pane, the
// prompt then running.
async function runCommand(herdr, pane, shown, argv, text, note = "") {
  const ran = await herdr(["pane", "run", pane, P.shellJoin(argv)], 10000);
  if (ran.code !== 0) {
    await herdr(["pane", "close", pane], 5000);
    return say("error", `Can't run ${shown} in the new pane: ${herdrError(ran, "herdr").message}`);
  }
  say("ok", `Opened ${shown} in a new pane. If it asks something first, such as whether you trust the folder, answer it there; it then works on: ${text}${note}`);
  return true;
}

// How long the panel waits for you to answer an agent's startup question.
const ANSWER_MS = 300000;
const BUSY = ["--until", "working", "--until", "blocked", "--until", "done"];

// Types the prompt and checks that the agent took it. An agent can leave a typed
// prompt in its input box without acting on the Enter, most often right after a
// startup question; herdr then reports agent_prompt_stalled, and one more Enter
// sends it. Returns null once the agent is on it, else why not.
async function submit(herdr, pane, text) {
  const sent = await herdr(["agent", "prompt", pane, text, "--wait", ...BUSY, "--timeout", "15000"], 20000);
  if (sent.code === 0) return null;
  const e = herdrError(sent, "herdr");
  if (e.code !== "agent_prompt_stalled") return `the prompt failed (${e.message}).`;
  await herdr(["agent", "send-keys", pane, "enter"], 5000);
  const again = await herdr(["agent", "wait", pane, ...BUSY, "--timeout", "10000"], 15000);
  return again.code === 0 ? null : "it didn't act on the prompt.";
}

// ── Rendering ───────────────────────────────────────────────────────────────

// One row: the selection bar, a 1-cell icon, the title (2 lines), the description
// (3 lines) and the meta line, left text cut so the right-hand parts always fit.
// With an action, a Resolve or Review button follows on a line of its own; the
// lines then carry `hit`: { line, from, to }, where the button is. With `merge`
// ({ number, ref, armed, merging }), a pull request's Merge button follows it,
// and the lines carry `mergeHit` too. While its merge runs it reads Merging #N…, in
// yellow like the header's spinner and not inverted, as a button no press acts on.
// An issue's Close button comes the same way, with `verb` "Close", `doing`
// "Closing" and `closing` in place of `merging`.
function rowLines(item, selected, cols, icon, meta, trailing, action = null, merge = null) {
  const inner = Math.max(10, cols - 5);
  const bar = selected ? accent("▌") : " ";
  const lines = [];
  wrap(item.title || "", inner, 2).forEach((t, i) => lines.push(`${bar} ${i ? " " : icon} ${link(item.url, selected ? bold(t) : t)}`));
  const body = item.body ? wrap(item.body, inner, 3).map(muted) : [dim("No description")];
  for (const b of body) lines.push(`${bar}   ${b}`);
  let parts = trailing.slice();
  const room = () => inner - parts.reduce((w, p) => w + p.w + 1, 0);
  while (parts.length > 1 && room() < 8) parts.splice(parts.length - 2, 1);
  const left = fit(meta, Math.max(0, room()));
  const pad = " ".repeat(Math.max(0, room() - width(left)));
  lines.push(`${bar}   ${dim(left)}${pad}${parts.map((p) => " " + p.s).join("")}`);
  if (action) {
    // A too-long label gives before the row's own #N does; the #N alone when nothing else fits.
    const ref = ` #${action.number}`, room = cols - 6 - width(ref);
    const label = ` ${room > 0 ? fit(action.label, room) + ref : fit(ref, cols - 6)} `;
    lines.hit = { line: lines.length, from: 4, to: 4 + width(label) };
    lines.push(`${bar}   ${invert(label)}`);
  }
  if (merge) {
    // Beside the Review button when its asking form, Confirm merge #N, fits there
    // too, so the second press finds the button where the first one did; on a line
    // of its own in a narrower pane, and on GitLab, whose rows have no Review.
    const verb = merge.verb ?? "Merge", doing = merge.doing ?? "Merging", running = merge.merging || merge.closing;
    const asking = ` Confirm ${verb.toLowerCase()} ${merge.ref} `;
    const label = running ? `${doing} ${merge.ref}…` : merge.armed ? `Confirm ${verb.toLowerCase()} ${merge.ref}` : `${verb} ${merge.ref}`;
    const text = ` ${fit(label, cols - 6)} `;
    const beside = lines.hit && lines.hit.to + 1 + width(asking) <= cols;
    const from = beside ? lines.hit.to + 1 : 4;
    lines.mergeHit = { line: beside ? lines.length - 1 : lines.length, from, to: from + width(text) };
    const button = running ? yellow(text) : merge.armed ? invert(red(text)) : invert(text);
    if (beside) lines[lines.length - 1] += ` ${button}`;
    else lines.push(`${bar}   ${button}`);
  }
  // The selected row also shows its URL as plain text, for a terminal that skips
  // OSC 8 links but opens a visible http(s) URL on Cmd- or Ctrl-click.
  if (selected && linkable(item.url)) for (const l of urlLines(item.url, cols - 4)) lines.push(`${bar}   ${accent(l)}`);
  return lines;
}

// A URL as lines of at most `max` cells. A terminal finds a plain URL only when it
// sits whole on one line, so a URL that has to wrap breaks right after its scheme: no
// line is then a cut-off URL that a Ctrl-click would open.
function urlLines(url, max) {
  const u = clean(url);
  if (width(u) <= max) return [u];
  const at = u.indexOf("://") + 3;
  return at > 2 && at <= max ? [u.slice(0, at), ...wrap(u.slice(at), max, Infinity)] : wrap(u, max, Infinity);
}

const part = (text, style = dim) => ({ w: width(text), s: style(text) });

const REVIEWS = { approved: ["Approved", green], changes: ["Changes requested", red], review: ["Review", muted] };

function prRow(p, selected, cols, action = null, merge = null) {
  const review = REVIEWS[p.review];
  const trailing = [];
  if (p.draft) trailing.push(part("[Draft]"));
  if (review) trailing.push(part(review[0], review[1]));
  if (p.checks) trailing.push(p.checks === "fail" ? part("✗", red) : p.checks === "pending" ? part("●", yellow) : part("✓", green));
  trailing.push(part(ago(p.updatedAt)));
  return rowLines(p, selected, cols, p.draft ? dim("◌") : green("●"),
    [p.ref, p.author ?? "?", p.branch].filter(Boolean).join(" · "), trailing, action, merge);
}

// In Auto-pilot mode `check` is whether the issue is checked: its icon is then
// a checkbox, ☑ or ☐.
function issueRow(i, selected, cols, action = null, close = null, check = null) {
  const trailing = (i.labels ?? []).slice(0, 3).map((l) => {
    const name = fit(clean(l.name), 14);
    return { w: width(name) + 2, s: `${rgb(l.color)("●")} ${dim(name)}` };
  });
  trailing.push(part(ago(i.updatedAt)));
  const icon = check === null ? green("◉") : check ? accent("☑") : "☐";
  return rowLines(i, selected, cols, icon, `${i.ref} · ${i.author ?? "?"}`, trailing, action, close);
}

const SPIN = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
const HINT = "Ctrl- or Cmd-click the URL to open it on your machine";

const TONES = { info: yellow, ok: green, error: red };

// A failed open, at most `room` lines: why, what to do instead, and the whole URL.
// An agent action's notice is its message, in the tone's color, and maybe a URL.
// The URL, what a Ctrl-click opens, gets its lines first, then the rule above the
// notice, then the message: whole when the room allows, cut ending in "…" when it
// doesn't, and left out when the room holds only the rule and the URL. Without a
// URL the message keeps at least a line.
function noticeLines(notice, cols, room) {
  room = Math.max(0, room);
  const { url } = notice, lines = [dim("─".repeat(cols))];
  const under = url ? urlLines(url, cols - 2).map((l) => " " + link(url, accent(l))) : [];
  if (under.length >= room) return under.slice(0, room);
  const most = url ? room - 1 - under.length : Math.max(1, room - 1);
  if (most > 0 && notice.tone) for (const l of wrap(notice.text, cols - 2, most)) lines.push(" " + TONES[notice.tone](l));
  else if (most > 0) {
    const why = wrap(notice.reason, cols - 2, most).map((l) => " " + red(l));
    const hint = most > why.length ? wrap(HINT, cols - 2, most - why.length) : [];
    lines.push(...why, ...hint.map((l) => " " + dim(l)));
  }
  lines.push(...under);
  return lines.slice(0, room);
}

// The profile menu as a box: its title on the top border, then one line per profile
// from `m.top`, `shown` of them, an arrow on a border when more are above or below.
// Each profile is its name, and what it starts when that fits beside it; the chosen
// one is marked ▸. At most `cols` cells wide. Returns { width, lines: [{ text, entry }] }.
function menuLines(m, cols, shown) {
  const key = m.autopilot ? AUTOPILOT.key : ACTIONS[m.view].key;
  const ref = m.autopilot ? `${m.count} issue${m.count === 1 ? "" : "s"} with` : `#${m.number} with`;
  const title = `${labelOf(key)} ${ref}`;
  const hint = (p) => {
    const h = p.id === P.DEFAULT_PROFILE.id ? "default" : describe(p);
    return h && h !== p.name ? h : "";
  };
  const full = (p) => width(p.name) + (hint(p) ? 3 + width(hint(p)) : 0), most = cols - 6;
  // As wide as the widest line it shows: a name without its hint when both don't fit.
  const tw = Math.max(1, Math.min(most, Math.max(width(title), ...m.entries.map((p) => full(p) <= most ? full(p) : width(p.name))))), w = tw + 6;
  // A too-long label gives before the title's own ref does.
  const cut = fit(labelOf(key), Math.max(0, w - 6 - width(ref)));
  const head = cut ? `${cut} ${ref}` : fit(ref, w - 5);
  const lines = [{ text: dim(`┌ ${head} ${"─".repeat(Math.max(0, w - 5 - width(head)))}${m.top > 0 ? "↑" : "─"}┐`), entry: null }];
  for (let i = m.top; i < Math.min(m.entries.length, m.top + shown); i++) {
    const p = m.entries[i], on = i === m.sel, h = hint(p);
    const name = full(p) <= tw ? p.name : fit(p.name, tw);
    const text = (on ? bold(name) : name) + (full(p) <= tw && h ? dim(` · ${h}`) : "");
    const pad = " ".repeat(Math.max(0, tw - (full(p) <= tw ? full(p) : width(name))));
    lines.push({ text: `${dim("│")}${on ? accent(" ▸ ") : "   "}${text}${pad} ${dim("│")}`, entry: i });
  }
  lines.push({ text: dim(`└${"─".repeat(w - 3)}${m.top + shown < m.entries.length ? "↓" : "─"}┘`), entry: null });
  return { width: w, lines };
}

// The key hints while the menu is open: 38 cells, 28 for a narrower pane, and 19 for
// one narrower still, so a key that cancels stays in view. j/k and q are there for a
// phone's keyboard, which may have no arrows or esc.
const MENU_KEYS = [" ↑↓/jk choose · ⏎ start · esc/q cancel", " ↑↓ · ⏎ start · esc/q cancel", " ⏎ start · q cancel"];

// Every button's key, by view: the list ? shows, and what the form's and the
// prompt's key hints are made of. An entry's `keys` are single keys, and no key is
// in a view twice. `hint` is the entry's key hint; `model` says it's shown only on
// the form's Model field (true) or only off it (false), `custom` only while the
// button editor's field you are on has a value of your own saved, which is when Use
// default shows, and `mcc` only while mcc is found, which is when + Import
// shows.
const binding = (keys, does, more = {}) => ({ keys: keys ? keys.split(" ") : [], does, ...more });
const VIEW_KEYS = [
  binding("s", "⚙ Settings"),
  binding("r", "↻ Refresh"),
  binding("t", "how often the lists refresh, or manual"),
  binding("o", "↗ open the repo"),
];
const KEYMAP = {
  main: [
    binding("a", "Resolve #N or Review #N"),
    binding("m", "Merge #N: it asks first"),
    binding("c", "Close #N: it asks first"),
    binding("y", "Confirm merge, Confirm close"),
    binding("p", "☑ Auto-pilot"),
    ...VIEW_KEYS,
    binding("1 2", "Pull requests, Issues"),
    binding("⇥ ← → h l", "the other list"),
    binding("↑ ↓ j k", "select a row"),
    binding("g G", "the first or last row"),
    binding("⏎", "open the selected row"),
    binding("?", "these keys"),
    binding("q esc", "close the panel, or take a question back"),
  ],
  autopilot: [
    binding("⏎", "▶ Start"),
    binding("␣ x", "check or uncheck an issue"),
    binding("q esc", "✕ Cancel"),
    binding("p", "☑ Auto-pilot: leave it"),
    ...VIEW_KEYS,
    binding("1 2", "Pull requests, Issues"),
    binding("⇥ ← → h l", "the other list: leaves Auto-pilot"),
    binding("↑ ↓ j k", "select an issue"),
    binding("g G", "the first or last issue"),
    binding("?", "these keys"),
  ],
  menu: [
    binding("↑ ↓ j k", "choose a profile"),
    binding("⏎", "start the profile chosen"),
    binding("?", "these keys"),
    binding("q esc", "close the menu"),
  ],
  settings: [
    binding("1 2 3", "the Profiles, Buttons or Merging tab"),
    binding("⇥ → l", "the next tab, from the last to the first"),
    binding("⇧⇥ ← h", "the previous tab"),
    binding("↑ ↓ j k", "select a row in the tab"),
    binding("n", "+ New"),
    binding("i", "+ Import a profile from mcc", { mcc: true }),
    binding("e ⏎", "Edit a profile, or a button's label and prompt, or Change the merge mode"),
    binding("d", "Delete: it asks first"),
    binding("R", "Use for Resolve"),
    binding("V", "Use for Review"),
    binding("?", "these keys"),
    binding("q esc s", "✕ back to the lists"),
  ],
  import: [
    binding("↑ ↓ j k", "select an mcc profile"),
    binding("␣", "Mark or unmark it, to import several at once"),
    binding("a", "Mark every one not imported yet, or none"),
    binding("⏎", "Import the marked ones, or with none marked the selected one, with the model and thinking level of their settings"),
    binding("?", "these keys"),
    binding("q esc", "✕ back to Settings"),
  ],
  form: [
    binding("↑ ↓ ⇥", "the next or previous field", { hint: "↑↓ field" }),
    binding("← → ␣", "choose a harness, model or thinking level", { hint: "←→ choose" }),
    binding("", "type to edit", { hint: "type to edit", model: false }),
    binding("+", "add a model", { hint: "+ add", model: true }),
    binding("-", "remove a model you added", { hint: "- remove", model: true }),
    binding("⏎", "Save", { hint: "⏎ save" }),
    binding("^T", "Test: checks the agent can start, and saves nothing", { hint: "^T test" }),
    binding("esc", "Cancel, or ✕", { hint: "esc back" }),
  ],
  prompt: [
    binding("↑ ↓ ⇥", "the label or the prompt", { hint: "↑↓ field" }),
    binding("", "type to edit", { hint: "type to edit" }),
    binding("⏎", "Save", { hint: "⏎ save" }),
    binding("^R", "Use default: for the field you are on", { hint: "^R default", custom: true }),
    binding("esc", "Cancel, or ✕", { hint: "esc back" }),
  ],
};
// What ? is about, in the key list's title.
const HELP_TITLES = { main: "the lists", autopilot: "Auto-pilot", menu: "the profile menu", settings: "Settings", import: "Import from mcc" };

// The key list, over the whole pane like the profiles view: each key and what it
// presses, the words wrapped beside it, scrolled by ↑↓ when the pane is too short.
function helpLines(cols, rows) {
  ui.buttons = [];
  ui.rows = [];
  const h = ui.help, table = KEYMAP[h.mode].filter((e) => !e.mcc || ui.settings?.mcc);
  const out = [` ${bold(fit(`Keys: ${HELP_TITLES[h.mode]}`, cols - 2))}`, dim("─".repeat(cols))];
  const kw = Math.min(Math.max(...table.map((e) => width(e.keys.join(" ")))), Math.max(1, Math.floor((cols - 4) / 3)));
  const body = [];
  for (const e of table) {
    wrap(e.does, Math.max(2, cols - kw - 4), Infinity).forEach((l, i) => {
      const k = i ? "" : fit(e.keys.join(" "), kw);
      body.push(`  ${accent(k)}${" ".repeat(kw - width(k))}  ${l}`);
    });
  }
  const scrolls = body.length > rows - out.length - 1;
  const footer = hintLines([...(scrolls ? ["↑↓ scroll"] : []), "?/esc/q close"], cols);
  const height = Math.max(1, rows - out.length - footer.length);
  h.top = Math.max(0, Math.min(h.top, body.length - height));
  for (let r = 0; r < height; r++) out.push(body[h.top + r] ?? "");
  out.push(...footer);
  return out;
}

// Auto-pilot's bar, in place of the key hints while the mode is on: Start, with
// how many issues are checked, dimmed and doing nothing while there are none; Cancel;
// then the keys, ⏎ first: in the mode it starts rather than opens. Start comes first,
// so it stays whole however narrow the pane. The keys are the longest of these that
// fits after Cancel: 59 cells, 43, 38, then 15, 11 and 8, each key by the glyph of what
// it presses (⏎▶ starts, ␣☑ checks, q✕ cancels), so a default 36-column pane, with
// 12 to 15 cells left, still names a key that checks and one that cancels, and a phone
// whose keyboard may have no esc, and whose taps may not reach the rows, can use them
//. Each ends with ? for the key list: "? keys" while it fits, a bare ?
// where only the glyphs do. Returns { text, hits: [{ from, to, action }] }, each hit
// a whole button as drawn.
const AUTOPILOT_KEYS = [" ⏎ start · ␣/x check · ↑↓/jk select · esc/q cancel · ? keys", " ⏎ start · ␣ check · ↑↓ · q cancel · ? keys",
  " ⏎ start · ␣ check · q cancel · ? keys", " ⏎▶ · ␣☑ · q✕ ?", " ⏎▶ ␣☑ q✕ ?", " ␣☑ q✕ ?"];
function autopilotBar(cols, count) {
  const hits = [];
  const start = ` ${fit(count ? `▶ Start ${count}` : "▶ Start", Math.max(1, cols - 3))} `;
  let text = " " + (count ? invert(bold(start)) : dim(start)), x = 1 + width(start);
  hits.push({ from: 1, to: x, action: () => startAutopilot() });
  const cancel = " ✕ Cancel ";
  if (x + 1 + width(cancel) <= cols) {
    hits.push({ from: x + 1, to: x + 1 + width(cancel), action: () => { leaveAutopilot(); draw(); } });
    text += " " + invert(cancel);
    x += 1 + width(cancel);
  }
  const keys = AUTOPILOT_KEYS.find((k) => width(k) <= cols - x);
  if (keys) text += dim(keys);
  return { text, hits };
}

// The header's buttons, each { text, shown, action }: text is what it takes on
// screen, shown the same styled. On a row of their own (row true), labelled from
// the left while the row fits ("☑ Auto-pilot  ⚙ Settings  ↻ Refresh  ↗ GitHub"),
// the rest as their bare icon. With no room for even the first label, or in a
// pane shorter than TOOLS_MIN_ROWS, whose list can't spare a line, they are bare
// icons at the end of the title line, as before labels (row false).
const TOOLS_MIN_ROWS = 12;
function headerTools(cols, rows, autopilot) {
  const tools = [];
  if (autopilotOffered()) tools.push({ icon: "☑", label: labelOf(AUTOPILOT.key), on: autopilot, action: () => toggleAutopilot() });
  tools.push({ icon: "⚙", label: "Settings", action: () => openSettings() });
  tools.push({ icon: "↻", label: "Refresh", action: () => refresh(true) });
  if (ui.repo?.url) tools.push({ icon: "↗", label: ui.forge?.name ?? "Open", action: () => openUrl(ui.repo.url) });
  const bare = (t) => ` ${t.icon} `;
  // A label too long for the cells left beside the other buttons' bare icons is
  // cut to them rather than dropped: its button still names itself, "☑ a very
  // long na…", and one long label can't push every label off the line.
  const cut = tools.map((t, i) => fit(t.label, cols - tools.reduce((w, o, j) => w + (i === j ? 0 : width(bare(o))), 0) - width(` ${t.icon} `) - 1));
  const labelled = (t, i) => ` ${t.icon} ${cut[i]} `;
  // How many lead with their label: the first one's padding lines its icon up with the repo's name.
  let n = rows >= TOOLS_MIN_ROWS ? tools.length : 0;
  const used = () => tools.reduce((w, t, i) => w + width(i < n ? labelled(t, i) : bare(t)), 0);
  while (n > 0 && (used() > cols || !cut[n - 1])) n--;
  const out = tools.map((t, i) => {
    const text = i < n ? labelled(t, i) : bare(t);
    return { text, shown: t.on ? invert(accent(text)) : dim(text), action: t.action };
  });
  out.row = n > 0;
  return out;
}

function draw() {
  const cols = process.stdout.columns || 60, rows = process.stdout.rows || 24;
  // The key list covers whichever view it was opened from.
  if (ui.help) return paint(helpLines(cols, rows), rows);
  if (ui.settings) return paint(settingsLines(cols, rows), rows);
  const out = [];
  ui.buttons = [];
  const autopilot = autopilotOn();

  // Header: repo and spinner, then the Auto-pilot, profiles, refresh and
  // open-on-the-forge buttons. Resolve and Review are the rows' own buttons;
  // a presses the selected row's. On GitHub's issues, Auto-pilot's ☑ comes first,
  // highlighted while its mode is on.
  const action = actionFor(ui.view);
  const spin = ui.loading ? yellow(SPIN[ui.frame % SPIN.length]) + " " : "";
  const name = ui.repo?.name ?? ui.forge?.name ?? "Pull requests and issues";
  const tools = headerTools(cols, rows, autopilot);
  // GitHub's status, before the spinner: nothing until it's read, and nothing
  // for a repo that isn't on github.com.
  const status = ui.status && onGitHubCom() ? STATUS[ui.status.state] : null;
  if (tools.row) {
    // The buttons on a row of their own, labelled while they fit: the repo keeps line 1.
    // The status is named while the repo's whole name fits beside it, else its mark alone.
    // The spinner's 2 cells are kept for it either way, so the choice holds while it runs.
    const named = status && `${status.mark} ${status.word}`;
    const said = !status ? "" : width(name) + width(named) + 3 + 2 <= cols ? named : status.mark;
    const sw = said ? width(said) + 1 : 0;
    const title = fit(name, cols - 2 - sw - (spin ? 2 : 0));
    const gap = " ".repeat(Math.max(0, cols - 1 - width(title) - sw - (spin ? 2 : 0)));
    out.push(` ${link(ui.repo?.url, bold(title))}${gap}${said ? `${status.style(said)} ` : ""}${spin}`);
    let at = 0;
    for (const t of tools) { ui.buttons.push({ row: out.length, from: at, to: at + width(t.text), action: t.action }); at += width(t.text); }
    out.push(tools.map((t) => t.shown).join(""));
  } else {
    // Too narrow for even one label: the bare icons, at the end of line 1, as before.
    const right = tools.map((t) => t.text).join("");
    // The status's mark alone, while the repo's name keeps a cell beside it, a spinner and the icons.
    const mark = status && cols - width(right) - 3 - 2 - (width(status.mark) + 1) >= 1 ? status : null;
    const sw = mark ? width(mark.mark) + 1 : 0;
    const title = fit(name, cols - width(right) - 3 - sw - (spin ? 2 : 0));
    const gap = " ".repeat(Math.max(0, cols - 1 - width(title) - sw - (spin ? 2 : 0) - width(right)));
    out.push(` ${link(ui.repo?.url, bold(title))}${gap}${mark ? `${mark.style(mark.mark)} ` : ""}${spin}${tools.map((t) => t.shown).join("")}`);
    let at = cols - width(right);
    for (const t of tools) { ui.buttons.push({ row: 0, from: at, to: at + width(t.text), action: t.action }); at += width(t.text); }
  }
  out.push(dim("─".repeat(cols)));

  // The switch: Pull requests (or Merge requests) N / Issues N.
  const half = Math.floor(cols / 2);
  const segment = (view, label, count, w) => tabCell(ui.fetched && !ui.errors[view] ? `${label} ${count}` : label, w, ui.view === view);
  out.push(segment("prs", ui.forge?.prs ?? "Pull requests", ui.prs.length, half) + segment("issues", "Issues", ui.issues.length, cols - half));
  ui.buttons.push({ row: out.length - 1, from: 0, to: half, action: () => pick("prs") });
  ui.buttons.push({ row: out.length - 1, from: half, to: cols, action: () => pick("issues") });
  out.push(dim("─".repeat(cols)));

  // The list, scrolled so the selected row is in full view, above any notice.
  const notice = ui.notice ? noticeLines(ui.notice, cols, rows - out.length - 2) : [];
  const view = ui.view, items = ui[view], listTop = out.length, height = Math.max(1, rows - listTop - 1 - notice.length);
  const lines = [], owner = [], hits = [], mergeHits = [];
  let selStart = 0, selEnd = 0;
  items.forEach((x, i) => {
    if (i) { lines.push(""); owner.push(-1); }
    if (i === ui.sel[view]) selStart = lines.length;
    // In Auto-pilot mode an issue row is its checkbox: no Resolve or Close button.
    const check = autopilot && isNumber(x.number) ? ui.autopilot.checked.has(x.number) : null;
    const a = autopilot ? null : actionFor(view, i), row = view === "prs" ? prRow(x, i === ui.sel[view], cols, a, mergeFor(i))
      : issueRow(x, i === ui.sel[view], cols, a, autopilot ? null : closeFor(i), check);
    if (row.hit) hits[lines.length + row.hit.line] = { ...row.hit, index: i };
    if (row.mergeHit) mergeHits[lines.length + row.mergeHit.line] = { ...row.mergeHit, number: x.number };
    for (const l of row) { lines.push(l); owner.push(i); }
    if (i === ui.sel[view]) selEnd = lines.length;
  });
  if (!items.length) {
    const msg = ui.error || ui.errors[view] || (ui.loading && !ui.fetched ? "Loading…" : view === "prs" ? `No open ${ui.forge?.pr ?? "pull request"}s` : "No open issues");
    for (const l of wrap(msg, cols - 2, height)) { lines.push(" " + (ui.error || ui.errors[view] ? red(l) : dim(l))); owner.push(-1); }
  } else if (items.length >= LIMIT) {
    lines.push("", " " + dim(`Showing the ${LIMIT} most recent`)); owner.push(-1, -1);
  }
  if (ui.follow) {
    if (selStart < ui.top[view]) ui.top[view] = selStart;
    if (selEnd > ui.top[view] + height) ui.top[view] = Math.min(selStart, selEnd - height);
    ui.follow = false;
  }
  ui.top[view] = Math.max(0, Math.min(ui.top[view], lines.length - height));
  ui.rows = [];
  for (let r = 0; r < height; r++) {
    out.push(lines[ui.top[view] + r] ?? "");
    ui.rows[listTop + r] = owner[ui.top[view] + r] ?? -1;
    // A row's own Resolve or Review button acts on that row.
    const hit = hits[ui.top[view] + r];
    if (hit) ui.buttons.push({ row: listTop + r, from: hit.from, to: hit.to, action: () => { ui.sel[view] = hit.index; draw(); return act(view, hit.index, "row"); } });
    // A pull request's Merge button merges that pull request, and an issue's
    // Close button closes that issue; `merge` or `close` names it, so a click
    // there doesn't take back the press that asked.
    const mh = mergeHits[ui.top[view] + r];
    if (mh && view === "prs") ui.buttons.push({ row: listTop + r, from: mh.from, to: mh.to, merge: mh.number, action: () => pressMerge(mh.number) });
    else if (mh) ui.buttons.push({ row: listTop + r, from: mh.from, to: mh.to, close: mh.number, action: () => pressClose(mh.number) });
  }

  // The profile menu, over the list: under the button pressed, or above it when
  // there's more room there; for a, at the bottom, right above the notice and the key
  // hints. Only its profiles take a click while it's open.
  if (ui.menu) {
    // Auto-pilot's menu is about the checked issues, not a row: it stays while the mode does.
    const m = ui.menu, index = m.autopilot ? -1 : ui[m.view].findIndex((x) => x.number === m.number);
    if (m.autopilot ? !autopilot : m.view !== view || index < 0) { ui.menu = null; return gone(m); }
    // Under the row's button where it's drawn. When it's out of view, as in a pane
    // too short for the whole row, under the header at its right edge.
    let y = 0, x = cols;
    for (let r = 0; r < height; r++) {
      const hit = hits[ui.top[view] + r];
      if (hit?.index === index) { y = listTop + r; x = hit.from; break; }
    }
    const n = m.entries.length, limit = listTop + height, below = limit - y - 1, above = y - 1;
    // From the keys, it ends on the list's last line, above the hints: a phone shows the
    // bottom of the pane, near the cursor, so a menu under a button high up is out of
    // view there. Its room is all of the list's, and the switch's above it if need be.
    const bottom = m.anchor === "keys";
    const down = !bottom && (y === 0 || below >= n + 2 || (above < n + 2 && below >= above));
    const shown = Math.max(1, Math.min(n, (bottom ? limit - 1 : down ? below : above) - 2));
    m.top = Math.max(0, Math.min(m.top, m.sel, n - shown), m.sel - shown + 1);
    const box = menuLines(m, cols, shown), left = Math.max(0, Math.min(x, cols - box.width));
    const first = bottom ? limit - box.lines.length : down ? y + 1 : y - box.lines.length;
    ui.buttons = [];
    box.lines.forEach((l, k) => {
      const row = first + k;
      // Never over the header, the notice or the key hints, however short the pane.
      if (row < 1 || row >= limit) return;
      out[row] = " ".repeat(left) + l.text;
      if (l.entry !== null) ui.buttons.push({ row, from: left, to: left + box.width, action: () => startChoice(l.entry) });
    });
  }
  out.push(...notice);

  // The menu's hints, shorter when the pane is too narrow for them, so a cancel key
  // stays in view. Otherwise a and what it acts on come first, so they survive a narrow
  // pane's cut: a resolve #12, a review #34. In Auto-pilot mode, its Start bar
  // takes their place, the list keeping its lines; p names the mode on the
  // issues it is offered on. ? keys, for the key list, comes as late as it can
  // and still be in view: after ⇥ switch, else after ⏎ open, else right after a's
  // hint, or first. m merge #N or c close #N, for the selected row's Merge or Close,
  // comes after ⇥ switch.
  const menuKeys = MENU_KEYS.find((k) => width(k) <= cols) ?? MENU_KEYS.at(-1);
  if (autopilot && !ui.menu) {
    // Start's count is of the checked issues it would send: none while the issues
    // can't be fetched, though what is checked is kept for the next fetch.
    const bar = autopilotBar(cols, checkedNumbers().length);
    const row = out.length;
    if (row < rows) for (const h of bar.hits) ui.buttons.push({ row, ...h });
    out.push(bar.text);
    return paint(out, rows);
  }
  const pilot = action && autopilotOffered() ? "p auto-pilot · " : "";
  const lead = action ? `a ${action.key} #${action.number} · ` : "";
  const press = view === "prs" ? mergeFor(ui.sel.prs) : closeFor(ui.sel.issues);
  const pressKey = press ? `${view === "prs" ? "m merge" : "c close"} ${press.ref} · ` : "";
  // t and the refresh interval in use stay in view too (#47): whole after r refresh
  // while they fit, else bare (t 1m) beside ? keys, as early as it takes.
  const every = P.parseRefresh(ui.every), longT = `t ${P.refreshLabel(every)}`, shortT = `t ${every}`;
  const rest = `s profiles · r refresh · ${longT} · o repo · q close`, restT = "s profiles · r refresh · o repo · q close";
  const tiers = [
    [` ${lead}↑↓ select · ⏎ open · ${pilot}⇥ switch · ? keys · ${pressKey}${rest}`, longT],
    [` ${lead}↑↓ select · ⏎ open · ${pilot}⇥ switch · ? keys · ${shortT} · ${pressKey}${restT}`, shortT],
    [` ${lead}↑↓ select · ⏎ open · ? keys · ${shortT} · ${pilot}⇥ switch · ${pressKey}${restT}`, shortT],
    [` ${lead}? keys · ${shortT} · ↑↓ select · ⏎ open · ${pilot}⇥ switch · ${pressKey}${restT}`, shortT],
    [` ${shortT} · ? keys · ${lead}↑↓ select · ⏎ open · ${pilot}⇥ switch · ${pressKey}${restT}`, shortT],
  ];
  // A hint shows whole when the line fits, or it ends before the cell fit spends on "…".
  const shows = (t, hint) => width(t) <= cols || width(t.slice(0, t.indexOf(hint) + hint.length)) < cols;
  const keys = ui.menu ? menuKeys : (tiers.find(([t, hint]) => shows(t, "? keys") && shows(t, hint)) ?? tiers.at(-1))[0];
  out.push(dim(fit(keys, cols)));
  paint(out, rows);
}

function paint(out, rows) {
  let frame = `${ESC}?2026h`;
  out.slice(0, rows).forEach((l, i) => { frame += `${ESC}${i + 1};1H${l}${ESC}0m${ESC}K`; });
  process.stdout.write(frame + `${ESC}J${ESC}?2026l`);
}

// ── Profiles ────────────────────────────────────────────────────────────────
// s or the header's ⚙: the agent profiles, which one Resolve and Review start, and
// a form to add or change one; under them, the prompt each action sends. The store
// is read when the view opens, and written only while the file still holds what
// was read.

// `word` is how the profiles module names the field in its reasons ("Model: …").
// A field with `max` is text; one without is a choice. Args is the profile's
// own launch arguments as one line, its words split on spaces.
const FIELDS = [
  { key: "name", label: "Name", word: "Name", max: 40 },
  { key: "id", label: "Id", word: "Id", max: 32, hint: "a-z 0-9 -" },
  { key: "harness", label: "Harness", word: "Harness" },
  { key: "model", label: "Model", word: "Model" },
  { key: "thinking", label: "Thinking", word: "Thinking" },
  { key: "args", label: "Args", word: "Args", max: 400, hint: "none" },
];
const MODEL_FIELD = FIELDS.findIndex((f) => f.key === "model");
// How long a model you add can be, as the profiles module's MODEL rule allows.
const MODEL_MAX = 128;
// The form's label column: "▌ ", the widest label, a space.
const LABEL_W = Math.max(...FIELDS.map((f) => f.label.length)), VALUE_AT = LABEL_W + 3;
// A choice in `max` cells: its name is cut before the closing ›.
const choiceText = (name, max) => width(`‹ ${name} ›`) <= max ? `‹ ${name} ›` : `‹ ${fit(name, max - 4)} ›`;
// The models: the harness default, the harness's built-in and added ones, then
// a model in neither list that the form or the profile holds, so it shows and is
// kept as it is.
const choices = (form, key, store = ui.settings.store) => {
  if (key === "harness") return P.HARNESSES;
  if (key === "thinking") return ["", ...P.THINKING[form.harness]];
  const list = ["", ...P.modelChoices(form.harness, store).filter(Boolean)];
  // The profile's own model in neither list is offered on its own harness only (#54).
  for (const m of [form.model, form.harness === form.savedHarness ? form.saved : ""]) if (m && !list.includes(m)) list.push(m);
  return list;
};
// What OpenCode does with a thinking level, in the profiles module's words.
const OPENCODE_NOTE = P.buildLaunch({ id: "x", name: "x", harness: "opencode", thinking: "high" }, "x").warnings[0];
const entries = () => [P.DEFAULT_PROFILE, ...ui.settings.store.profiles];
// An imported profile's mcc profile comes first, in place of the harness it implies,
// so a narrow pane still shows which account it starts.
const describe = (p) => [p.mccProfile ? `mcc profile ${p.mccProfile}` : P.HARNESS_NAMES[p.harness], p.model, p.thinking && `thinking ${p.thinking}`].filter(Boolean).join(" · ");
// An action's (or Auto-pilot's) name in Settings: its button's label, yours or its own.
const actionName = (a, store = ui.settings.store) => P.buttonLabel(store, a);
// What an action, or Auto-pilot, sends with no custom prompt, as Claude Code takes it.
const DEFAULT_PROMPTS = {
  ...Object.fromEntries(Object.values(ACTIONS).map((a) => [a.key, `/${a.skill} ${P.PROMPT_TOKEN}`])),
  autopilot: `/${AUTOPILOT.skill} --issues ${P.PROMPT_LIST_TOKEN}`,
};
// A prompt's reasons start with its field's name ("Resolve prompt: …"), a label's
// with its own ("Resolve label: …").
const PROMPT_FIELDS = [
  ...P.PROMPT_KEYS.map((a) => ({ key: "prompt", word: P.PROMPT_LABELS[a] })),
  ...P.LABEL_KEYS.map((a) => ({ key: "label", word: P.LABEL_FIELDS[a] })),
];
// A button's row is named by its action (resolve); the merge mode's is MERGE_ROW.
const MERGE_ROW = "merge";
// Settings' tabs, each one area's rows, as promptSel names them: null for the
// profiles, which st.sel picks between. `short` is the name kept in a narrow pane.
// The tab showing is the selected row's, so a save that selects a row, or a profile,
// shows its tab without being told. Each button's label and prompt are one row on
// Buttons.
const TABS = [
  { name: "Profiles", short: "Profiles", rows: [null] },
  { name: "Buttons", short: "Buttons", rows: P.PROMPT_KEYS },
  { name: "Merging", short: "Merging", rows: [MERGE_ROW] },
];
const tabOf = (promptSel) => TABS.findIndex((t) => t.rows.includes(promptSel));

// `promptSel` is the row selected in a tab other than Profiles: a button's, or
// MERGE_ROW, the merge mode's; null on Profiles. `prompt` is the button being
// edited: { action, field, label, prompt }, `field` 0 on its label, 1 on its prompt.
// `scroll` is how far the wheel moved the form or the prompt from where it shows.
// `mcc` is the mcc binary, found once as Settings opens, or null: + Import shows
// only with it. `picker` is the import's list of mcc profiles while it shows,
// `marked` the names of those to import together.
function openSettings() {
  ui.settings = { mode: "list", sel: 0, promptSel: null, form: null, prompt: null, picker: null, field: 0, scroll: 0, error: null, fieldErrors: {}, info: null, mcc: findMcc(), ...readStore() };
  draw();
}

function closeSettings() {
  ui.settings = null;
  draw();
}

// The selected profile, with the selection kept inside the list: a delete, or the
// file read again, can leave it past the end.
function selectedEntry(st) {
  st.sel = Math.max(0, Math.min(st.sel, entries().length - 1));
  return entries()[st.sel];
}

// ✕ and Esc: from the form back to the list, from the list back to the rows.
function settingsBack() {
  const st = ui.settings;
  if (st.mode === "list") return closeSettings();
  Object.assign(st, { mode: "list", form: null, prompt: null, picker: null, scroll: 0, error: null, fieldErrors: {} });
  draw();
}

// Writes the store through a temporary file, and only when the file still holds
// what was read: a change made meanwhile, in the app say, isn't overwritten.
function saveStore(next) {
  const st = ui.settings;
  if (st.readOnly) throw new Error(`Not saved: ${st.warnings[0] ?? "the profiles file is read only"}`);
  let now = null;
  try { now = fs.readFileSync(st.file, "utf8"); } catch (e) { if (e.code !== "ENOENT") throw e; }
  if (now !== st.text) {
    Object.assign(st, readStore());
    selectedEntry(st);
    throw new Error("The profiles changed elsewhere and were read again: make your change again");
  }
  const text = P.serializeStore(next);
  fs.mkdirSync(path.dirname(st.file), { recursive: true });
  const tmp = `${st.file}.${process.pid}.tmp`;
  try { fs.writeFileSync(tmp, text); fs.renameSync(tmp, st.file); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
  Object.assign(st, { store: next, text });
  keepLabels(next);
}

// A reason from the profiles module, split by field: in the form, each field's
// own shows under that field, and only the rest in the status lines.
function splitErrors(message, inForm) {
  const fieldErrors = {}, rest = [];
  for (const part of inForm ? message.split("; ") : [message]) {
    const f = [...FIELDS, ...PROMPT_FIELDS].find((x) => part.startsWith(`${x.word}:`));
    if (f) fieldErrors[f.key] = fieldErrors[f.key] ? `${fieldErrors[f.key]}; ${part}` : part;
    else rest.push(part);
  }
  return { fieldErrors, error: rest.length ? rest.join("; ") : null };
}

// Runs a change to the store, then shows what happened. `kept` are the fields'
// reasons that stay either way.
function change(fn, info, kept = {}) {
  const st = ui.settings;
  // Back to where the form or the prompt shows what you type, and why it failed.
  try { fn(); Object.assign(st, { error: null, fieldErrors: { ...kept }, info, scroll: 0 }); }
  catch (e) {
    const why = splitErrors(e.message, st.mode === "edit" || st.mode === "prompt");
    Object.assign(st, { info: null, scroll: 0, error: why.error, fieldErrors: { ...kept, ...why.fieldErrors } });
  }
  selectedEntry(st);
  draw();
}

function editProfile(p) {
  const st = ui.settings;
  // `saved` is the profile's model when its harness doesn't offer it, so it stays
  // a choice; `adding` is the model being typed after +. An imported profile's mcc
  // profile has no field: it is kept as it is, until the harness changes.
  const saved = p?.model && !P.modelChoices(p.harness, st.store).filter(Boolean).includes(p.model) ? p.model : "";
  st.form = { prev: p?.id ?? null, name: p?.name ?? "", id: p?.id ?? "", harness: p?.harness ?? "mcc", mccProfile: p?.mccProfile ?? "", model: p?.model ?? "", thinking: p?.thinking ?? "", args: (p?.args ?? []).join(" "), saved, savedHarness: p?.harness ?? null, adding: null };
  Object.assign(st, { mode: "edit", field: 0, scroll: 0, error: null, fieldErrors: {}, info: null });
  draw();
}

function saveForm() {
  const st = ui.settings, f = st.form;
  // A model still being typed after + is added first, as enter would; the profile
  // is saved only once it is, so a click on Save doesn't drop it.
  if (f.adding !== null) {
    addModel();
    if (f.adding !== null) return;
  }
  // Args are split on spaces; with none, the profile has none and starts as before.
  const args = f.args.split(/\s+/).filter(Boolean);
  const profile = { id: f.id, name: f.name.trim(), harness: f.harness, mccProfile: f.mccProfile, model: f.model, thinking: f.thinking, ...(args.length ? { args } : {}) };
  change(() => {
    saveStore(P.upsertProfile(st.store, profile, f.prev));
    Object.assign(st, { mode: "list", form: null, promptSel: null });
    st.sel = Math.max(0, entries().findIndex((p) => p.id === profile.id));
  }, `Saved ${profile.name}`);
}

// How long Test waits for each command it runs.
const TEST_MS = 15000;
// The fields Test checks: the name and id don't change what starts. An imported
// profile's mcc profile does: it is the account mcc starts.
const TESTED = ["harness", "mccProfile", "model", "thinking"];

// Shows what Test found for `profile`, and keeps it on the form with that profile,
// so it can be taken back when those fields change.
function testSays(st, profile, said) {
  Object.assign(st, { info: null, error: null }, said);
  st.form.tested = { ...profile, said: said.info ?? said.error };
}

// A shown Test result is about the harness, model and thinking it tested: once the
// form holds others, it goes. Any other message stays.
function dropStaleTest(st) {
  const form = st.form, was = form?.tested;
  if (!was || TESTED.every((k) => form[k] === was[k])) return;
  if (st.info === was.said) st.info = null;
  if (st.error === was.said) st.error = null;
  form.tested = null;
}

// The form's Test, ^T or its button: checks that the profile as the form
// holds it can start, with the commands P.buildCheck names (none of them given a
// prompt, so no agent works on anything), and says what it found in the status
// lines. It saves nothing and adds no model: the form stays as it is. The result
// is dropped if the form closed or its harness, model or thinking changed meanwhile.
async function testForm() {
  const st = ui.settings, form = st?.form;
  if (!form || st.mode !== "edit" || form.testing) return;
  if (form.adding !== null) {
    Object.assign(st, { info: null, error: "Add the model first (enter), or take it back (esc), then test" });
    return draw();
  }
  const profile = Object.fromEntries(TESTED.map((k) => [k, form[k]]));
  const shown = P.HARNESS_NAMES[profile.harness] ?? profile.harness;
  let check;
  try { check = P.buildCheck(profile); } catch (e) {
    const why = splitErrors(e.message, true);
    st.fieldErrors = { ...st.fieldErrors, ...why.fieldErrors };
    testSays(st, profile, { error: `Test failed: ${why.error ?? "see the reason under the field"}` });
    return draw();
  }
  // The fields it checks can start, so the reasons under them are gone.
  for (const k of TESTED) delete st.fieldErrors[k];
  const bin = check.bin === "mcc" ? findMcc() : which(check.bin);
  if (!bin) {
    testSays(st, profile, { error: `Test failed: ${check.bin} isn't on your PATH. Install ${shown}, or choose another harness` });
    return draw();
  }
  // What the status lines say while it runs.
  form.testing = `Testing ${shown}…`;
  Object.assign(st, { info: null, error: null });
  draw();
  const said = (r) => oneLine(r.stderr) || oneLine(r.stdout);
  // An imported profile's account is its own mcc profile, not the repo's.
  const account = profile.mccProfile ? `the mcc profile ${profile.mccProfile}` : null;
  const cwd = ui.root || os.homedir();
  let version = "", failed = null;
  for (const step of check.steps) {
    const command = [check.bin, ...step.args].join(" ");
    const r = await run(bin, step.args, { cwd, timeout: TEST_MS }).catch((e) =>
      ({ code: -1, stdout: "", stderr: e.killed || e.signal ? `no answer in ${TEST_MS / 1000}s` : e.message }));
    if (r.code !== 0) { failed = `\`${command}\` failed: ${said(r) || `exit ${r.code}`}`; break; }
    if (step.kind === "version") version = fit(oneLine(r.stdout) || oneLine(r.stderr), 80);
    if (step.kind === "account" && !P.parseMccEnv(r.stdout, os.homedir())) {
      failed = `\`${command}\` didn't name ${account ? `the Claude Code folder of ${account}` : "the Claude Code account mcc would use in this repo"}`;
      break;
    }
    if (step.kind === "models" && !P.listsModel(profile.harness, r.stdout, profile.model)) {
      failed = `${shown} doesn't list the model ${profile.model}: \`${command}\` lists the ones it can start`;
      break;
    }
  }
  form.testing = false;
  if (ui.settings !== st || st.form !== form) return;
  if (TESTED.every((k) => form[k] === profile[k])) {
    const found = [`${check.bin} runs${version ? ` (${version})` : ""}`];
    if (profile.harness === "mcc") found.push(account ? `mcc finds ${account}` : "mcc finds the Claude Code account for this repo");
    if (check.modelChecked) found.push(`it lists the model ${profile.model}`);
    // Test doesn't run the profile's own launch arguments: the agent reads them as it starts.
    const later = [profile.model && !check.modelChecked && "model", profile.thinking && "thinking level", form.args.trim() && "args"].filter(Boolean);
    const named = later.length > 1 ? `${later.slice(0, -1).join(", ")} and ${later.at(-1)}` : later[0];
    const unchecked = later.length ? ` Its ${named} ${later.length > 1 || named === "args" ? "are" : "is"} checked only when it starts.` : "";
    if (failed) testSays(st, profile, { error: `Test failed: ${failed}` });
    else testSays(st, profile, { info: `Test passed: ${found.join(", and ")}. Nothing was saved.${unchecked}` });
  }
  draw();
}

// Test from its key or its button: what it didn't expect is said, never thrown.
function pressTest() {
  const st = ui.settings, form = st?.form;
  testForm().catch((e) => {
    if (form) form.testing = false;
    if (ui.settings !== st || st.form !== form) return;
    Object.assign(st, { info: null, error: `Test failed: ${e.message}` });
    draw();
  });
}

// A change to the models offered, from the form: its reason shows under Model, and
// the other fields keep theirs.
function changeModels(fn, info) {
  const kept = { ...ui.settings.fieldErrors };
  delete kept.model;
  change(fn, info, kept);
}

// + on Model, then enter: the model typed is added to the harness's, saved, and
// chosen. It stays open, with the reason, when it can't be.
function addModel() {
  const st = ui.settings, f = st.form, name = f.adding.trim();
  changeModels(() => {
    saveStore(P.addCustomModel(st.store, f.harness, name));
    Object.assign(f, { model: name, adding: null });
  }, `Added ${name} to ${P.HARNESS_NAMES[f.harness]}'s models`);
}

// - on Model: the chosen model, if you added it, is no longer offered; the field
// goes back to the harness default, unless it is the edited profile's own.
function removeModel() {
  const st = ui.settings, f = st.form, name = f.model;
  // The edited profile's own model stays chosen, offered as its own, so saving keeps
  // it: a profile that uses a model you remove still starts with it (#54).
  const own = st.store.profiles.some((p) => p.id === f.prev && P.modelKeep(p, f.harness) === name);
  changeModels(() => {
    saveStore(P.removeCustomModel(st.store, f.harness, name));
    if (own) f.saved = name;
    else f.model = "";
  }, `Removed ${name} from ${P.HARNESS_NAMES[f.harness]}'s models`);
}

// A button row's Edit, e or enter: its label and its prompt, together, each as
// saved; empty shows the button's own name, or sends the default. It opens on the
// prompt, which Edit opened on before the label shared its editor.
function editButton(action) {
  const st = ui.settings;
  const prompt = { action, field: 1, label: P.resolveLabel(st.store, action) ?? "", prompt: P.resolvePrompt(st.store, action) ?? "" };
  Object.assign(st, { mode: "prompt", promptSel: action, prompt, scroll: 0, error: null, fieldErrors: {}, info: null });
  draw();
}

// What the editor's field `i` edits: its key in st.prompt and in fieldErrors, how
// long it can be, its heading, what it is with nothing typed, and its setter and
// reader in the profiles module.
const editTarget = (pr, i = pr.field) => i === 0
  ? { key: "label", max: P.LABEL_MAX, title: "Label", empty: P.DEFAULT_LABELS[pr.action], set: P.setLabel, saved: P.resolveLabel }
  : { key: "prompt", max: P.PROMPT_MAX, title: "Prompt", empty: DEFAULT_PROMPTS[pr.action], set: P.setPrompt, saved: P.resolvePrompt };

// The field's Use default, or ctrl-r: shown, and done, only while the field
// you are on has a value of your own saved. It empties that field only, and saves
// what the other one holds with it.
const hasCustom = (st) => editTarget(st.prompt).saved(st.store, st.prompt.action) !== null;
function useDefault() {
  const pr = ui.settings.prompt;
  pr[editTarget(pr).key] = "";
  saveButton();
}

// Save, or enter: each field changed from what is saved is checked, both against the
// store as read, so each reason shows under its own field and nothing is written
// while either is refused; then both go in one write. With nothing changed, back to
// the list, writing nothing.
function saveButton() {
  const st = ui.settings, pr = st.prompt, a = pr.action, name = P.DEFAULT_LABELS[a];
  const typed = { label: pr.label.trim(), prompt: pr.prompt.trim() };
  const changed = [0, 1].map((i) => editTarget(pr, i)).filter((f) => typed[f.key] !== (f.saved(st.store, a) ?? ""));
  if (!changed.length) {
    Object.assign(st, { mode: "list", prompt: null, error: null, fieldErrors: {}, info: null });
    return draw();
  }
  // The action by the label it will have, as Settings names it once saved.
  const called = typed.label || name;
  const said = changed.map((f) => f.key === "label"
    ? (typed.label ? `The ${name} button now reads ${typed.label}` : `The ${name} button reads ${name} again`)
    : (typed.prompt ? `${called} now sends: ${typed.prompt}` : `${called} now sends the default: ${DEFAULT_PROMPTS[a]}`));
  change(() => {
    const why = [];
    for (const f of changed) { try { f.set(st.store, a, typed[f.key]); } catch (e) { why.push(e.message); } }
    if (why.length) throw new Error(why.join("; "));
    saveStore(changed.reduce((store, f) => f.set(store, a, typed[f.key]), st.store));
    Object.assign(st, { mode: "list", prompt: null });
  }, said.join("; "));
}

// The selected profile's actions, from a key or its buttons.
function assignTo(action) {
  const st = ui.settings, p = selectedEntry(st);
  change(() => saveStore(P.assignProfile(st.store, action, p.id)), `${actionName(action)} now starts ${p.name}`);
}

// The merge mode row's Change, e or enter: the other mode, saved at once in
// STATE's merge file. A file that can't be written says why, and the row keeps
// showing the mode the file still holds.
function toggleMergeMode() {
  const st = ui.settings, next = mergeMode() === "keep" ? "delete" : "keep";
  Object.assign(st, { promptSel: MERGE_ROW, mode: "list" });
  change(() => saveMergeMode(next), next === "keep" ? "Merging a pull request now keeps its branch" : "Merging a pull request now deletes its branch");
}

function editSelected() {
  const st = ui.settings, p = selectedEntry(st);
  if (p.id !== P.DEFAULT_PROFILE.id) return editProfile(p);
  st.error = "The default profile can't be changed: add your own with n";
  draw();
}

function askDelete() {
  const st = ui.settings, p = selectedEntry(st);
  if (p.id !== P.DEFAULT_PROFILE.id) Object.assign(st, { mode: "confirm", error: null, info: null });
  else st.error = "The default profile can't be deleted";
  draw();
}

function confirmDelete(yes) {
  const st = ui.settings, p = selectedEntry(st);
  st.mode = "list";
  if (yes && p.id !== P.DEFAULT_PROFILE.id) return change(() => saveStore(P.removeProfile(st.store, p.id)), `Deleted ${p.name}`);
  draw();
}

// ── Importing mcc profiles ────────────────────────────────────────────

// How long the import waits for each mcc command it runs: as long as Test does.
const MCC_MS = TEST_MS;
const mccFailed = (e) => ({ code: -1, stdout: "", stderr: e.killed || e.signal ? `no answer in ${MCC_MS / 1000}s` : e.message });

// + Import, or i: mcc's Claude Code profiles, listed by `mcc usage --json-v2`, to
// choose one from. It runs only now, not as Settings opens, and its answer is
// dropped if the picker closed meanwhile.
async function openImport() {
  const st = ui.settings, picker = { loading: true, list: [], sel: 0, marked: new Set(), importing: null };
  Object.assign(st, { mode: "import", picker, error: null, info: null });
  draw();
  const r = await run(st.mcc, ["usage", "--json-v2"], { timeout: MCC_MS }).catch(mccFailed);
  if (ui.settings !== st || st.picker !== picker) return;
  picker.loading = false;
  try {
    if (r.code !== 0) throw new Error(`\`mcc usage --json-v2\` failed: ${oneLine(r.stderr) || `exit ${r.code}`}`);
    picker.list = P.parseMccUsage(r.stdout);
    if (!picker.list.length) st.info = "mcc has no Claude Code profile to import";
  } catch (e) {
    st.error = `Can't list mcc's profiles: ${e.message}`;
  }
  draw();
}

// The profile here that starts mcc profile `name`, if one does.
const importedAs = (st, name) => st.store.profiles.find((p) => p.mccProfile === name) ?? null;

// The picker's Import, or enter: the marked mcc profiles, or with none marked the
// selected one, become profiles here that start them with `mcc run --profile`. Each
// one's model and thinking level are those of its settings.json, in the folder `mcc
// env <name>` names (never one made from the name: mcc keeps some elsewhere), as a
// plain `mcc run` of it reads them. One imported already isn't imported twice, and a
// read-only file isn't written.
async function importSelected() {
  const st = ui.settings, picker = st.picker, chosen = picker?.list[picker.sel];
  if (!chosen || picker.importing) return;
  // In the list's order, so what it says and the profile selected after don't
  // depend on the order they were marked in.
  const names = picker.marked.size ? picker.list.filter((m) => picker.marked.has(m.name)).map((m) => m.name) : [chosen.name];
  const have = importedAs(st, chosen.name);
  if (!picker.marked.size && have) {
    Object.assign(st, { error: `${chosen.name} is imported already, as ${have.name}: edit that profile instead`, info: null });
    return draw();
  }
  Object.assign(st, { error: null, info: null });
  // One at a time, so the progress says which; nothing is saved until all answered.
  const found = [], failed = [];
  for (const [i, name] of names.entries()) {
    picker.importing = `Importing ${name} from mcc…${names.length > 1 ? ` (${i + 1} of ${names.length})` : ""}`;
    draw();
    const r = await run(st.mcc, ["env", "-q", "--shell", "bash", name], { timeout: MCC_MS }).catch(mccFailed);
    picker.importing = null;
    if (ui.settings !== st || st.picker !== picker) return;
    const dir = r.code === 0 ? P.parseMccEnv(r.stdout, os.homedir()) : null;
    if (dir) found.push([name, dir]);
    else failed.push(`${name}: ${r.code === 0 ? "mcc env didn't name its Claude Code folder" : `mcc env failed: ${oneLine(r.stderr) || `exit ${r.code}`}`}`);
  }
  // Each against the store as it grows, so ids taken earlier in the batch aren't reused.
  let store = st.store;
  const made = [];
  for (const [name, dir] of found) {
    if (importedAs(st, name)) continue;
    try {
      const profile = P.importedProfile(name, json(path.join(dir, "settings.json")), store);
      store = P.upsertProfile(store, profile);
      made.push(profile);
    } catch (e) { failed.push(`${name}: ${e.message}`); }
  }
  const why = failed.length ? `Can't import ${failed.join("; ")}` : null;
  if (!made.length) {
    Object.assign(st, { error: why, info: null });
    return draw();
  }
  const info = made.length === 1 ? `Imported ${made[0].mccProfile} as ${made[0].name}: ${describe(made[0])}`
    : `Imported ${made.length} profiles from mcc: ${made.map((p) => p.mccProfile).join(", ")}`;
  // All in one write. With some failed, the picker stays, those still marked.
  let saved = false;
  change(() => {
    saveStore(store);
    saved = true;
    for (const p of made) picker.marked.delete(p.mccProfile);
    if (why) return;
    Object.assign(st, { mode: "list", picker: null, promptSel: null });
    st.sel = Math.max(0, entries().findIndex((p) => p.id === made[0].id));
  }, info);
  // change() clears the error; a refused save keeps its own reason instead.
  if (saved && why) {
    st.error = why;
    draw();
  }
}

// Space, or Mark: marks the selected mcc profile to import with the others marked,
// or unmarks it. One imported already can't be marked, as it can't be imported.
function toggleMark(st) {
  const picker = st.picker, m = picker.list[picker.sel];
  if (!m || picker.importing) return;
  const have = importedAs(st, m.name);
  if (have) return Object.assign(st, { error: `${m.name} is imported already, as ${have.name}: edit that profile instead`, info: null });
  if (!picker.marked.delete(m.name)) picker.marked.add(m.name);
  Object.assign(st, { error: null, info: null });
}

// a: marks every mcc profile not imported yet, or none when they all are marked.
function markAll(st) {
  const picker = st.picker;
  if (picker.importing) return;
  const free = picker.list.filter((m) => !importedAs(st, m.name)).map((m) => m.name);
  picker.marked = new Set(free.every((n) => picker.marked.has(n)) ? [] : free);
  Object.assign(st, { error: null, info: null });
}

// Keys in the picker: ↑↓ (or k and j) choose, space and a mark, enter imports, esc
// or q go back to the list, and ? lists these keys.
function importKey(st, k) {
  const picker = st.picker;
  if (k === "\x1b" || k === "q") return settingsBack();
  if (UP.includes(k) || k === "k") pickStep(picker, -1);
  else if (DOWN.includes(k) || k === "j") pickStep(picker, 1);
  else if (k === " ") toggleMark(st);
  else if (k === "a") markAll(st);
  else if (k === "\r" || k === "\n") return importSelected();
  else if (k === "?") return openHelp("import");
  else return;
  draw();
}

// ↑ and ↓ in the picker, and the wheel, stopping at either end.
const pickStep = (picker, by) => { picker.sel = Math.max(0, Math.min(picker.list.length - 1, picker.sel + by)); };

const UP = ["\x1b[A", "\x1bOA"], DOWN = ["\x1b[B", "\x1bOB"];

// Keys in the profile views. In the form, keys are text: q or j is typed, not a
// command, and Esc goes back to the list. Ctrl-C still closes the panel.
function settingsKey(m) {
  const st = ui.settings, k = m[0];
  if (m[1] != null) {
    const button = Number(m[1]);
    if (button === 0 && m[4] === "M") click(Number(m[2]) - 1, Number(m[3]) - 1);
    else if (button === 64 || button === 65) wheel(st, button === 64 ? -1 : 1);
    return;
  }
  // A key brings the form or the prompt back to where it shows what you type.
  st.scroll = 0;
  if (k === "\x03") return quit();
  // A tab's key takes a delete still asking back and opens that tab, as its click does.
  if (st.mode === "confirm" && tabKey(st, k) < 0) return confirmDelete(k === "y" || k === "Y");
  if (st.mode === "import") return importKey(st, k);
  if (st.mode === "edit") return formKey(st, k);
  if (st.mode === "prompt") return promptKey(st, k);
  selectedEntry(st);
  if (k === "\x1b" || k === "q" || k === "s") return closeSettings();
  const at = P.PROMPT_KEYS.indexOf(st.promptSel), merge = st.promptSel === MERGE_ROW, to = tabKey(st, k);
  if (to >= 0) switchTab(st, to);
  else if (UP.includes(k) || k === "k") step(st, -1);
  else if (DOWN.includes(k) || k === "j") step(st, 1);
  else if (k === "n") return editProfile(null);
  else if (k === "i" && st.mcc) return openImport();
  else if (k === "e" || k === "\r" || k === "\n") return merge ? toggleMergeMode() : at >= 0 ? editButton(st.promptSel) : editSelected();
  else if (merge && (k === "d" || k === "R" || k === "V")) {
    Object.assign(st, { error: "The merge mode isn't a profile: e or enter changes it", info: null });
  } else if (at >= 0 && (k === "d" || k === "R" || k === "V")) {
    Object.assign(st, { error: `The ${P.DEFAULT_LABELS[st.promptSel]} button isn't a profile: e or enter edits it`, info: null });
  } else if (k === "d") return askDelete();
  else if (k === "R" || k === "V") return assignTo(k === "R" ? "resolve" : "review");
  else if (k === "?") return openHelp("settings");
  else return;
  draw();
}

// ↑ and ↓ in the list, and the wheel, through the tab's rows only, stopping at
// either end: the next tab is a key or a click away.
function step(st, by) {
  const rows = TABS[tabOf(st.promptSel)].rows;
  if (rows[0] === null) st.sel = Math.max(0, Math.min(entries().length - 1, st.sel + by));
  else st.promptSel = rows[Math.max(0, Math.min(rows.length - 1, rows.indexOf(st.promptSel) + by))];
}

// The tab a key opens, or -1: 1 to 3 open one, ⇥ → l the next and ⇧⇥ ← h the
// previous, past the last back to the first, as ⇥ goes round the lists. The arrows
// come as CSI or as SS3, which a terminal in application cursor mode sends.
function tabKey(st, k) {
  const at = tabOf(st.promptSel), n = TABS.length;
  if (/^\d$/.test(k) && k >= 1 && k <= n) return Number(k) - 1;
  if (k === "\t" || k === "\x1b[C" || k === "\x1bOC" || k === "l") return (at + 1) % n;
  if (k === "\x1b[Z" || k === "\x1b[D" || k === "\x1bOD" || k === "h") return (at + n - 1) % n;
  return -1;
}

// A tab's key or its click: its first row, or on Profiles the profile selected
// before. Back in the list, as a row's click is: a delete still asking is taken back.
function switchTab(st, i) {
  Object.assign(st, { promptSel: TABS[i].rows[0], mode: "list", error: null });
}

// The wheel: in the list it moves the selection through the tab's rows, as it does
// in the import's list; in the form and the prompt it scrolls, so
// their buttons can be reached in a short pane. A delete question waits for its key.
function wheel(st, by) {
  if (st.mode === "confirm") return;
  if (st.mode === "list") {
    selectedEntry(st);
    step(st, by);
  } else if (st.mode === "import") pickStep(st.picker, by);
  else st.scroll = (st.scroll || 0) + 3 * by;
  draw();
}

// Keys while a button is edited: text, into the field you are on, as in the
// form; ↑↓ and ⇥ go to the other field, enter saves both, esc goes back, ctrl-r is
// Use default for the field you are on, and does nothing while it has no
// custom one. The arrows come as CSI or as SS3.
function promptKey(st, k) {
  const pr = st.prompt, field = editTarget(pr);
  if (k === "\x1b") return settingsBack();
  if (k === "\r" || k === "\n") return saveButton();
  if (k === "\x12") return hasCustom(st) ? useDefault() : undefined;
  if (UP.includes(k) || DOWN.includes(k) || k === "\t" || k === "\x1b[Z") {
    pr.field = 1 - pr.field;
    st.error = null;
    return draw();
  }
  const text = pr[field.key];
  if (k === "\x7f" || k === "\b") pr[field.key] = [...text].slice(0, -1).join("");
  else if (!k.startsWith("\x1b") && !/[\x00-\x1f\x7f-\x9f]/.test(k) && [...text].length < field.max) pr[field.key] += k;
  else return;
  delete st.fieldErrors[field.key];
  draw();
}

// Keys while a model is added: text; enter adds it, esc takes it back.
function addKey(st, k) {
  const form = st.form;
  if (k === "\x1b") { form.adding = null; delete st.fieldErrors.model; return draw(); }
  if (k === "\r" || k === "\n") return addModel();
  if (k === "\x7f" || k === "\b") form.adding = [...form.adding].slice(0, -1).join("");
  else if (!k.startsWith("\x1b") && !/[\x00-\x1f\x7f-\x9f]/.test(k) && form.adding.length < MODEL_MAX) form.adding += k;
  else return;
  delete st.fieldErrors.model;
  draw();
}

function formKey(st, k) {
  const form = st.form, field = FIELDS[st.field];
  // ctrl-t, as letters are typed into the fields: Test.
  if (k === "\x14") return pressTest();
  if (form.adding !== null) return addKey(st, k);
  if (k === "\x1b") return settingsBack();
  if (k === "\r" || k === "\n") return saveForm();
  if (UP.includes(k) || DOWN.includes(k) || k === "\t" || k === "\x1b[Z") {
    const by = UP.includes(k) || k === "\x1b[Z" ? FIELDS.length - 1 : 1;
    Object.assign(st, { field: (st.field + by) % FIELDS.length, error: null });
    return draw();
  }
  if (field.key === "model" && (k === "+" || k === "-")) {
    if (k === "-") return removeModel();
    // A harness that takes no model takes none you add either.
    if (P.NO_MODEL.includes(form.harness)) {
      st.fieldErrors = { ...st.fieldErrors, model: `Model: ${P.HARNESS_NAMES[form.harness]} takes no model` };
    } else {
      form.adding = "";
      delete st.fieldErrors.model;
    }
    Object.assign(st, { error: null, info: null });
    return draw();
  }
  if (!field.max) {
    // A choice: ← and → (or space) step through what the harness takes.
    if (k !== "\x1b[C" && k !== "\x1b[D" && k !== " ") return;
    const list = choices(form, field.key), at = Math.max(0, list.indexOf(form[field.key]));
    form[field.key] = list[(at + (k === "\x1b[D" ? list.length - 1 : 1)) % list.length];
    // Only mcc run starts an mcc profile: another harness leaves it behind.
    if (form.harness !== "mcc") form.mccProfile = "";
    if (!choices(form, "thinking").includes(form.thinking)) form.thinking = "";
    // A new harness goes back to its default when it doesn't offer the model; the
    // profile's own model comes back on its own harness (#54), as in the app.
    if (field.key === "harness" && form.model && !P.modelChoices(form.harness, st.store).includes(form.model) && !(form.model === form.saved && form.harness === form.savedHarness)) form.model = "";
    delete st.fieldErrors[field.key];
    dropStaleTest(st);
    return draw();
  }
  if (k === "\x7f" || k === "\b") form[field.key] = [...form[field.key]].slice(0, -1).join("");
  else if (!k.startsWith("\x1b") && !/[\x00-\x1f\x7f-\x9f]/.test(k) && [...form[field.key]].length < field.max) form[field.key] += k;
  else return;
  delete st.fieldErrors[field.key];
  draw();
}

// Buttons on a line after `prefix` (`at` cells wide), onto more lines when they
// don't fit: [{ text, hits: [{ from, to, action }] }].
function buttonLines(buttons, cols, prefix, at) {
  const out = [];
  let text = prefix, x = at, hits = [];
  for (const [label, action] of buttons) {
    const b = ` ${fit(label, cols - at - 2)} `, w = width(b);
    if (hits.length && x + 1 + w > cols) { out.push({ text, hits }); text = prefix; x = at; hits = []; }
    if (hits.length) { text += " "; x += 1; }
    hits.push({ from: x, to: x + w, action });
    text += invert(b); x += w;
  }
  out.push({ text, hits });
  return out;
}

// Key hints on one line, or more (up to three) when they don't fit, rather than
// cut off.
function hintLines(hints, cols) {
  const lines = [[]];
  for (const h of hints) {
    const line = lines[lines.length - 1];
    if (line.length && lines.length < 3 && width(` ${[...line, h].join(" · ")}`) > cols) lines.push([h]);
    else line.push(h);
  }
  return lines.map((l) => dim(fit(` ${l.join(" · ")}`, cols)));
}

// One cell of a switch, the lists' or Settings' tabs: the text centered in `w`
// cells, inverted and bold when it is the one showing, muted otherwise.
function tabCell(label, w, on) {
  const text = fit(label, w - 2);
  const padL = Math.floor((w - width(text)) / 2), padR = w - width(text) - padL;
  const cell = " ".repeat(padL) + text + " ".repeat(padR);
  return on ? invert(bold(cell)) : muted(cell);
}

// Settings' tabs, each name with a cell either side and the room left shared
// out, while every name fits, then with the short names. Narrower, the tabs not
// showing keep only their number, the key that opens them, and the one showing
// takes the rest of the line. `row` is the strip's row in the pane, for its clicks.
function tabStrip(st, cols, row) {
  const at = tabOf(st.promptSel), n = TABS.length;
  const names = ["name", "short"].map((k) => TABS.map((t) => t[k])).find((l) => l.reduce((w, t) => w + width(t) + 2, 0) <= cols);
  let cells;
  if (names) {
    const extra = cols - names.reduce((w, t) => w + width(t) + 2, 0);
    cells = names.map((text, i) => ({ text, w: width(text) + 2 + Math.floor(extra / n) + (i < extra % n ? 1 : 0) }));
  } else {
    // A number takes 3 cells, fewer only in a pane too narrow for even that.
    const small = Math.min(3, Math.floor(cols / n));
    cells = TABS.map((t, i) => (i === at ? { text: t.name, w: cols - small * (n - 1) } : { text: String(i + 1), w: small }));
  }
  let x = 0;
  const line = cells.map(({ text, w }, i) => {
    ui.buttons.push({ row, from: x, to: x + w, action: () => { switchTab(st, i); draw(); } });
    x += w;
    return tabCell(text, w, i === at);
  }).join("");
  return [line, dim("─".repeat(cols))];
}

// The profile views' lines; their own buttons replace the rows' and the header's.
function settingsLines(cols, rows) {
  const st = ui.settings, out = [];
  ui.rows = [];
  ui.buttons = [];
  const editing = st.mode === "edit" || st.mode === "prompt", picking = st.mode === "import";
  const p = editing ? null : selectedEntry(st), tab = editing || picking ? null : tabOf(st.promptSel);
  // Header: the view's name, + New on the Profiles tab, after + Import while mcc is
  // found, and ✕ (back) at the right edge. In a pane too narrow for the name to
  // stay whole beside + Import, + Import gives way: i, in the key hints and ?, still
  // imports. n and i work from every tab, and a profile saved shows on Profiles.
  const title = st.mode === "edit" ? (st.form.prev ? `Edit profile ${st.form.prev}` : "New profile")
    : st.mode === "prompt" ? `${P.DEFAULT_LABELS[st.prompt.action]} button` : picking ? "Import from mcc" : "⚙ Settings";
  const tools = tab === 0 ? [[" + Import ", () => openImport()], [" + New ", () => editProfile(null)]] : [];
  tools.push([" ✕ ", () => settingsBack()]);
  const toolsWidth = () => tools.reduce((w, [t]) => w + width(t), 0);
  if (tab === 0 && (!st.mcc || width(title) + 2 + toolsWidth() > cols)) tools.shift();
  const right = toolsWidth();
  const heading = fit(title, cols - right - 2);
  out.push(` ${bold(heading)}${" ".repeat(Math.max(0, cols - 1 - width(heading) - right))}${dim(tools.map(([t]) => t).join(""))}`);
  let x = cols - right;
  for (const [t, action] of tools) { ui.buttons.push({ row: 0, from: x, to: x + width(t), action }); x += width(t); }
  out.push(dim("─".repeat(cols)));
  // The list's tabs under it; the form, the prompt and the import show alone.
  if (tab !== null) out.push(...tabStrip(st, cols, out.length));

  // What to know or do, most pressing first: the delete question, what a change did
  // or why it failed, then the store's warnings and the OpenCode note. The header,
  // the key hints and a line of the body come first; each message is whole while
  // the room left allows, and a status too long for it is cut there, ending in "…".
  // A warning that "Not saved: …" already shows isn't said again under it.
  const notes = [];
  if (st.mode === "confirm") notes.push([yellow, `Delete ${p.name}? y deletes it, any other key keeps it`]);
  if (st.error) notes.push([red, st.error]);
  if (st.info) notes.push([green, st.info]);
  for (const w of st.warnings) if (st.error !== `Not saved: ${w}`) notes.push([yellow, w]);
  if (st.mode === "edit" && st.form.testing) notes.push([yellow, st.form.testing]);
  if (picking && st.picker.loading) notes.push([yellow, "Reading mcc's profiles…"]);
  if (picking && st.picker.importing) notes.push([yellow, st.picker.importing]);
  if (st.mode === "edit" && st.form.mccProfile) {
    notes.push([muted, `Starts the mcc profile ${st.form.mccProfile}, imported from mcc. Another harness leaves it behind.`]);
  }
  if (st.mode === "edit" && st.form.harness === "opencode" && st.form.thinking) notes.push([yellow, OPENCODE_NOTE]);
  // The form's and the prompt's key hints come from their KEYMAP tables. + Import's
  // is "i mcc", short enough to keep "esc back" on the third line at 28 cells.
  // The picker's "␣ mark" comes last, so the rest stay as they were. Tabs other than
  // Profiles name ⇥ in the room n, d and R/V leave; Merging's one row needs no ↑↓.
  const footer = hintLines(st.mode === "edit" ? (st.form.adding !== null ? ["type the model", "⏎ add", "esc cancel"]
    : KEYMAP.form.filter((e) => e.model === undefined || e.model === (st.field === MODEL_FIELD)).map((e) => e.hint))
    : st.mode === "prompt" ? KEYMAP.prompt.filter((e) => !e.custom || hasCustom(st)).map((e) => e.hint)
    : st.mode === "confirm" ? ["y delete", "any other key keeps it"]
    : picking ? ["↑↓ select", "⏎ import", "? keys", "esc back", "␣ mark"]
      : tab === 0 ? ["↑↓ select", "? keys", "n new", ...(st.mcc ? ["i mcc"] : []), "e edit", "d delete", "R/V assign", "esc back"]
        : [...(TABS[tab].rows.length > 1 ? ["↑↓ select"] : []), "⇥ tab", "? keys", st.promptSel === MERGE_ROW ? "e change" : "e edit", "esc back"], cols);
  const room = Math.max(0, rows - out.length - footer.length - 1);
  const said = notes.flatMap(([tone, text]) => wrap(text, cols - 2, Infinity).map((l) => [tone, l]));
  if (said.length > room) {
    said.length = room;
    if (room) said[room - 1] = [said[room - 1][0], fit(said[room - 1][1] + "…", cols - 2)];
  }
  const status = said.map(([tone, l]) => " " + tone(l));
  const height = Math.max(1, rows - out.length - status.length - footer.length);

  // Each line's click: the whole line's, and its buttons' first.
  const body = [], owner = [], hits = [];
  let selStart = 0, selEnd = 0;
  const addButtons = (buttons, prefix, at, own) => {
    for (const l of buttonLines(buttons, cols, prefix, at)) { hits[body.length] = l.hits; body.push(l.text); owner.push(own); }
  };
  if (st.mode === "edit") {
    const valueW = cols - VALUE_AT;
    FIELDS.forEach((f, i) => {
      const on = i === st.field, value = st.form[f.key];
      // A click on another field leaves a model being added.
      const pick = () => { if (i !== st.field) st.form.adding = null; Object.assign(st, { field: i, error: null }); draw(); };
      const bar = on ? accent("▌") : " ";
      // An empty field shows its hint, the id's rule even while you type in it.
      let shown, below = null;
      const adding = f.key === "model" ? st.form.adding : null;
      if (adding) shown = fit(adding, valueW - 1) + invert(" ");
      else if (adding !== null) shown = invert(" ") + dim(fit("new model name", valueW - 1));
      // Typing and backspace act at the end, so a field being typed in shows its end.
      else if (f.max && value) shown = on ? tail(value, valueW - 1) + invert(" ") : fit(value, valueW - 1);
      else if (f.max && on) shown = invert(" ") + (f.key === "id" ? dim(fit(f.hint, valueW - 1)) : "");
      else if (f.max) shown = dim(fit(f.hint ?? "—", valueW));
      else {
        // A choice too wide for the value column goes on a line of its own.
        const name = f.key === "harness" ? P.HARNESS_NAMES[value] : value || "harness default";
        if (width(`‹ ${name} ›`) <= valueW) shown = `‹ ${name} ›`;
        else { shown = ""; below = `${bar}  ${choiceText(name, cols - 3)}`; }
      }
      if (on) selStart = body.length;
      body.push(`${bar} ${(on ? bold : muted)(f.label.padEnd(LABEL_W))} ${shown}`);
      owner.push(pick);
      if (below) { body.push(below); owner.push(pick); }
      // The field's own reason, whole, under it: the form scrolls.
      const why = st.fieldErrors[f.key];
      if (why) for (const l of wrap(why, cols - 4, Infinity)) { body.push("    " + red(l)); owner.push(pick); }
      if (on) selEnd = body.length;
    });
    body.push(""); owner.push(null);
    addButtons([["Save", () => saveForm()], ["Test", pressTest], ["Cancel", () => settingsBack()]], "  ", 2, null);
  } else if (st.mode === "prompt") {
    // The button's two fields, Label then Prompt, each under its name, as the
    // profile form's: the one you are on behind the bar, the cursor after its text.
    // The label is one line, its end in view while you type; the prompt is broken
    // into lines of the pane's width. Empty, each shows what the button reads or
    // sends instead. Each field's reason under it, a click on either goes to it;
    // then what to know about the one you are on, and the buttons.
    const pr = st.prompt, { action } = pr, field = editTarget(pr), valueW = cols - 3;
    [0, 1].forEach((i) => {
      const f = editTarget(pr, i), on = i === pr.field, text = pr[f.key], bar = on ? accent("▌") : " ";
      const pick = () => { st.error = null; pr.field = i; draw(); };
      const lines = [""];
      if (!text) lines[0] = (on ? invert(" ") : "") + dim(fit(`default: ${f.empty}`, valueW - (on ? 1 : 0)));
      else if (f.key === "label") lines[0] = on ? tail(text, valueW - 1) + invert(" ") : fit(text, valueW);
      else {
        for (const ch of text) {
          if (width(lines[lines.length - 1] + ch) > valueW) lines.push("");
          lines[lines.length - 1] += ch;
        }
        if (on && width(lines[lines.length - 1]) < valueW) lines[lines.length - 1] += invert(" ");
        else if (on) lines.push(invert(" "));
      }
      if (i) { body.push(""); owner.push(null); }
      body.push(`${bar} ${(on ? bold : muted)(f.title)}`); owner.push(pick);
      for (const l of lines) { body.push(`${bar} ${l}`); owner.push(pick); }
      // Its reason under it: the focused field's whole while the pane has room for
      // it and the line you type on, cut there otherwise, ending in "…".
      const why = st.fieldErrors[f.key];
      if (why) for (const l of wrap(why, cols - 4, on ? Math.max(1, height - 1) : Infinity)) { body.push("    " + red(l)); owner.push(pick); }
      if (on) selEnd = body.length;
    });
    body.push(""); owner.push(null);
    const noun = Object.values(ACTIONS).find((a) => a.key === action)?.noun;
    const notes = field.key === "label" ? [
      action === AUTOPILOT.key
        ? `The text of the header's ☑ ${field.empty} button, and of its profile menu.`
        : `The text of each ${noun}'s ${field.empty} #N button, and of its profile menu.`,
      `Name it after what your prompt does. Its prompt and profile stay the same. At most ${P.LABEL_MAX} characters; empty shows ${field.empty}.`,
    ] : [
      action === AUTOPILOT.key
        ? `${P.PROMPT_LIST_TOKEN} becomes the checked issues' numbers, as 12,15; nothing else from them goes in. It starts the Resolve profile.`
        : `${P.PROMPT_TOKEN} becomes the ${noun}'s number; nothing else from it goes in.`,
      "Sent as written to every harness, instead of the IDD skill. Empty sends the default.",
    ];
    for (const note of notes) for (const l of wrap(note, cols - 4, Infinity)) { body.push("  " + dim(l)); owner.push(null); }
    body.push(""); owner.push(null);
    addButtons([["Save", () => saveButton()], ...(hasCustom(st) ? [["Use default", useDefault]] : []), ["Cancel", () => settingsBack()]], "  ", 2, null);
  } else if (picking) {
    // mcc's Claude Code profiles, each after its box, [x] when marked and ✓
    // once imported, with its tags at the right edge: mcc's default, and imported
    // once a profile here starts it. The selected one has its Import and Mark
    // buttons on a line of their own, as a profile has its buttons.
    const picker = st.picker;
    const about = "Each becomes a profile here that starts it with mcc run --profile, with the model and thinking level of its own settings.";
    for (const l of wrap(about, cols - 4, Infinity)) { body.push("  " + dim(l)); owner.push(null); }
    picker.list.forEach((m, i) => {
      body.push(""); owner.push(null);
      const on = i === picker.sel, bar = on ? accent("▌") : " ", have = importedAs(st, m.name);
      const select = () => { picker.sel = i; Object.assign(st, { error: null }); draw(); };
      // The name says which profile it is: it keeps up to 10 cells, and the tags give
      // first. The box takes 4 cells before it.
      const marked = picker.marked.has(m.name), box = have ? accent(" ✓ ") : marked ? accent("[x]") : dim("[ ]");
      const keep = Math.min(10, width(m.name));
      const tag = fit([m.isDefault && "default", have && "imported"].filter(Boolean).join(" · "), Math.max(0, cols - 9 - keep));
      const name = fit(m.name, Math.max(4, cols - width(tag) - 9));
      if (on) selStart = body.length;
      body.push(`${bar} ${box} ${on ? bold(name) : name}${" ".repeat(Math.max(1, cols - 7 - width(name) - width(tag)))}${have ? accent(tag) : dim(tag)}`);
      owner.push(select);
      if (on) {
        const n = picker.marked.size;
        const mark = () => { toggleMark(st); draw(); };
        addButtons(have ? [["Imported ✓", () => {}]] : [[n ? `Import ${n}` : "Import", () => importSelected()], [marked ? "Unmark" : "Mark", mark]], `${bar}   `, 4, select);
        selEnd = body.length;
      }
    });
  } else {
    // The tab's rows only: the profiles, each button's label and the prompt it
    // sends, or what a merge does. The strip above names the area.
    const using = (id) => P.ACTION_KEYS.filter((a) => (st.store.assign[a] ?? P.DEFAULT_PROFILE.id) === id);
    if (tab === 0) entries().forEach((q, i) => {
      if (i) { body.push(""); owner.push(null); }
      const on = i === st.sel && !st.promptSel, bar = on ? accent("▌") : " ";
      const select = () => { Object.assign(st, { sel: i, promptSel: null, error: null, mode: "list" }); draw(); };
      // The name keeps at least 12 cells: the Resolve and Review tags move down to
      // the second line when they would squeeze it, and a long id is cut. The id is
      // dim and the actions it runs in the accent, so who does what reads at a glance;
      // an id that only repeats the name isn't shown again.
      const idTag = q.id === P.DEFAULT_PROFILE.id ? "default" : q.id === q.name ? "" : q.id, tags = using(q.id).map((a) => actionName(a)).join(" · ");
      const keep = Math.min(12, width(q.name)), together = [idTag, tags].filter(Boolean).join(" · ");
      const down = tags && cols - 5 - width(together) < keep;
      const tag = fit(down ? idTag : together, Math.max(1, cols - 5 - keep)), below = down ? fit(tags, cols - 4) : "";
      const shownTag = tag.length > idTag.length && tag.startsWith(idTag) ? dim(idTag) + accent(tag.slice(idTag.length)) : dim(tag);
      const name = fit(q.name, Math.max(4, cols - width(tag) - 5));
      if (on) selStart = body.length;
      body.push(`${bar} ${on ? bold(name) : name}${" ".repeat(Math.max(1, cols - 3 - width(name) - width(tag)))}${shownTag}`);
      // A description that only repeats the name isn't shown again: with no tags to
      // move down either, the profile is then one line.
      const desc = describe(q) === q.name ? "" : describe(q);
      if (below || desc) {
        body.push(`${bar}   ${below ? accent(below) + (desc ? dim(fit(` · ${desc}`, cols - 4 - width(below))) : "") : dim(fit(desc, cols - 4))}`);
        owner.push(select, select);
      } else owner.push(select);
      // The selected profile's buttons, on a line of their own.
      if (on) {
        const fixed = q.id === P.DEFAULT_PROFILE.id, used = using(q.id);
        const buttons = st.mode === "confirm"
          ? [["Delete", () => confirmDelete(true)], ["Keep", () => confirmDelete(false)]]
          : [
            ...P.ACTION_KEYS.map((a) => used.includes(a) ? [`${actionName(a)} ✓`, () => {}] : [`Use for ${actionName(a)}`, () => assignTo(a)]),
            ...(fixed ? [] : [["Edit", () => editSelected()], ["Delete", () => askDelete()]]),
          ];
        addButtons(buttons, `${bar}   `, 4, select);
        selEnd = body.length;
      }
    });
    // The plugin's version and commit, last on Profiles (#49): with the last profile
    // selected, it shows too. Narrow, it drops the plugin's name to keep the commit.
    if (tab === 0) {
      body.push("", `  ${dim(fit(P.versionLine(P.PLUGIN_VERSION, commit, cols - 2), cols - 2))}`); owner.push(null, null);
      if (st.sel === entries().length - 1) selEnd = body.length;
    }
    // A row of the other tabs: on Buttons each action's button, then Auto-pilot's
    //; on Merging the merge mode, in plain words. Its name, then its
    // `values`, a line each. A blank line sets each apart from the one above. A
    // row's state ("default" dim, "custom" in the accent) sits at the right edge.
    // The selected row's button (Edit, or Change) goes there, the state just before
    // it, so which prompt is in use still shows; a pane too narrow for the whole
    // name, the state and the button drops the state. A click on the row only
    // selects it.
    const settingRow = (key, title, values, state, button, press) => {
      if (body.length) { body.push(""); owner.push(null); }
      const on = st.promptSel === key && st.mode === "list", bar = on ? accent("▌") : " ", b = ` ${button} `;
      const select = () => { Object.assign(st, { promptSel: key, error: null, mode: "list" }); draw(); };
      const tag = state && (!on || 2 + width(title) + 1 + width(state[1]) + 1 + width(b) <= cols - 1) ? state : null;
      const tagged = tag ? state[0](state[1]) : "";
      const right = (on ? width(b) + 1 : 0) + (tag ? width(state[1]) + 1 : 0);
      const label = fit(title, cols - 3 - right - (right && !(on && tag) ? 1 : 0));
      const gap = " ".repeat(Math.max(1, cols - 2 - width(label) - right));
      if (on) {
        selStart = body.length;
        const x = cols - 1 - width(b);
        hits[body.length] = [{ from: x, to: x + width(b), action: press }];
        body.push(`${bar} ${bold(label)}${gap}${tag ? tagged + " " : ""}${invert(b)}`);
      } else body.push(`${bar} ${label}${tag ? gap + tagged : ""}`);
      owner.push(select);
      for (const value of values) { body.push(`${bar}   ${value}`); owner.push(select); }
      if (on) selEnd = body.length;
    };
    // Each button, by the action's own name: under it the button as it reads,
    // Resolve #N or ☑ Auto-pilot, with your label or its name, then the prompt it
    // sends, your own or the default; custom while either is yours.
    if (tab === 1) for (const a of P.PROMPT_KEYS) {
      const label = P.resolveLabel(st.store, a), prompt = P.resolvePrompt(st.store, a), name = P.buttonLabel(st.store, a);
      const reads = fit(a === AUTOPILOT.key ? `☑ ${name}` : `${name} #N`, cols - 4);
      settingRow(a, P.DEFAULT_LABELS[a], [label ? reads : dim(reads), prompt ? fit(prompt, cols - 4) : dim(fit(DEFAULT_PROMPTS[a], cols - 4))],
        label || prompt ? [accent, "custom"] : [dim, "default"], "Edit", () => editButton(a));
    }
    if (tab === 2) settingRow(MERGE_ROW, "After a merge", [fit(MERGE_MODES[mergeMode()], cols - 4)], null, "Change", () => toggleMergeMode());
  }
  // Keep the selected entry (or field) in view. The button editor keeps the end of
  // the field you are on in view: the line you type on, and its reason, and as much
  // above it as fits. The wheel scrolls the form and the editor from there.
  const most = Math.max(0, body.length - height);
  const shown = st.mode === "prompt" ? Math.max(0, selEnd - height) : Math.min(selStart, Math.max(0, Math.min(selEnd, body.length) - height));
  const top = editing ? Math.max(0, Math.min(most, shown + (st.scroll || 0))) : shown;
  if (editing) st.scroll = top - shown;
  for (let r = 0; r < height; r++) {
    out.push(body[top + r] ?? "");
    for (const h of hits[top + r] ?? []) ui.buttons.push({ row: out.length - 1, from: h.from, to: h.to, action: h.action });
    const action = owner[top + r];
    if (action) ui.buttons.push({ row: out.length - 1, from: 0, to: cols, action });
  }
  out.push(...status, ...footer);
  return out;
}

// ── Input ───────────────────────────────────────────────────────────────────

// What the panel keeps from one run to the next, in its state folder: the list it
// shows, and how often it refreshes (#44).
function keep(name, value) {
  try { fs.mkdirSync(STATE, { recursive: true }); fs.writeFileSync(path.join(STATE, name), value); } catch {}
}
function restore() {
  try { if (fs.readFileSync(path.join(STATE, "view"), "utf8").trim() === "issues") ui.view = "issues"; } catch {}
  try { ui.every = P.parseRefresh(fs.readFileSync(path.join(STATE, "refresh"), "utf8")); } catch {}
}

function pick(view) {
  ui.view = view;
  keep("view", view);
  ui.follow = true;
  draw();
}

// t: the next refresh interval, or manual (#44), kept for the next run.
function cycleRefresh() {
  ui.every = P.nextRefresh(ui.every);
  keep("refresh", ui.every);
  say("ok", P.refreshNotice(ui.every));
}

function move(by) {
  const items = ui[ui.view];
  if (!items.length) return;
  ui.sel[ui.view] = Math.max(0, Math.min(items.length - 1, ui.sel[ui.view] + by));
  ui.follow = true;
  draw();
}

function click(x, y) {
  // What was clicked is read off the frame the click was on: taking a question back
  // draws a frame without its notice, whose rows can be other items.
  const button = ui.buttons.find((b) => b.row === y && x >= b.from && x < b.to);
  const i = ui.rows[y];
  // A click anywhere but on the Merge or Close button that asked takes the question back.
  if (ui.confirm && (ui.confirm.kind === "close" ? button?.close : button?.merge) !== ui.confirm.number) cancelMerge();
  if (button) return button.action();
  // Anywhere but on one of its profiles, a click closes the menu, and nothing else.
  if (ui.menu) return closeMenu();
  if (ui.settings) return;
  if (i == null || i < 0) return;
  ui.sel[ui.view] = i;
  // In Auto-pilot mode a click on a row checks or unchecks it, and opens nothing.
  if (autopilotOn()) return toggleCheck(i);
  draw();
  openUrl(ui[ui.view][i]?.url);
}

// ? opens the key list of the view it's pressed in: the lists, Auto-pilot, the
// profile menu or the profiles. ?, esc or q closes it, as does a click; ↑↓ (or k and
// j) and the wheel scroll it. It takes every other key, so none reaches the view
// under it. Ctrl-C still closes the panel.
function openHelp(mode) {
  ui.help = { mode, top: 0 };
  draw();
}

function closeHelp() {
  ui.help = null;
  draw();
}

function helpKey(m) {
  const k = m[0], h = ui.help;
  if (m[1] != null) {
    const button = Number(m[1]);
    if (button === 0 && m[4] === "M") return closeHelp();
    if (button !== 64 && button !== 65) return;
    h.top += button === 64 ? -3 : 3;
  } else if (k === "\x03") return quit();
  else if (k === "?" || k === "q" || k === "\x1b") return closeHelp();
  else if (UP.includes(k) || k === "k") h.top -= 1;
  else if (DOWN.includes(k) || k === "j") h.top += 1;
  else return;
  draw();
}

// While the panel runs: the alternate screen, no cursor, mouse reports (SGR), and
// bracketed paste, so that what's pasted comes as text and not as keys.
const MODES_ON = `${ESC}?1049h${ESC}?25l${ESC}?1000h${ESC}?1006h${ESC}?2004h`;
const MODES_OFF = `${ESC}?2004l${ESC}?1006l${ESC}?1000l${ESC}?25h${ESC}?1049l`;

function quit() {
  process.stdout.write(MODES_OFF);
  if (registry) fs.rmSync(registry, { force: true });
  process.exit(0);
}

// Pasted text goes into the button editor's field you are on, the form's text
// field or the model being added: its line breaks and tabs as spaces, since neither
// holds one, and with no control character. Anywhere else, on the rows, in the list
// or the menu, it does nothing.
function pasteText(text) {
  const st = ui.settings;
  if (ui.pasteCR && text.startsWith("\n")) text = text.slice(1);
  if (text) ui.pasteCR = text.endsWith("\r");
  if (!text || (st?.mode !== "prompt" && st?.mode !== "edit")) return;
  const adding = st.mode === "edit" && st.form.adding !== null;
  const field = st.mode === "prompt" ? editTarget(st.prompt) : adding ? { key: "model", max: MODEL_MAX } : FIELDS[st.field];
  if (!field.max) return;
  const box = st.mode === "prompt" ? st.prompt : st.form, key = adding ? "adding" : field.key;
  for (const c of text.replace(/\r\n|[\r\n\t]/g, " ")) {
    if ([...box[key]].length >= field.max) break;
    if (!/[\x00-\x1f\x7f-\x9f]/.test(c)) box[key] += c;
  }
  delete st.fieldErrors[field.key];
  st.scroll = 0;
  draw();
}

// A row's Merge or Close button (mergeFor's or closeFor's), pressed from a key.
const pressRow = (button, press) => button ? press(button.number) : null;

const KEYS = /\x1b\[<(\d+);(\d+);(\d+)([mM])|\x1b\[[0-9;]*[A-Za-z~]|\x1bO[A-Za-z]|\x1b|[\s\S]/g;
const PASTE_START = "\x1b[200~", PASTE_END = "\x1b[201~";
function onInput(data) {
  // A paste comes between PASTE_START and PASTE_END, often over several chunks, so
  // ui.pasting outlasts this one. Nothing in it is a key.
  let pasted = "";
  const str = data.toString("utf8");
  for (const m of str.matchAll(KEYS)) {
    const k = m[0];
    if (k === PASTE_START) { Object.assign(ui, { pasting: true, pasteCR: false }); continue; }
    if (k === PASTE_END) { ui.pasting = false; pasteText(pasted); pasted = ""; continue; }
    if (ui.pasting) { if (!k.startsWith("\x1b")) pasted += k; continue; }
    // The key list takes every key and click while it's open, over any view. A
    // click that closes it drops the rest of the chunk, so a double click's second
    // press doesn't reach the view under it.
    if (ui.help) { helpKey(m); if (!ui.help && m[1] != null) return; continue; }
    // The profile views take every key and click while they're open.
    if (ui.settings) {
      // A terminal without bracketed paste sends a paste as keys, all in one chunk:
      // once one saves the prompt or the form, or leaves it, a rest of the chunk that
      // holds text is dropped rather than run as commands in the view that follows.
      // A rest of only esc, arrows or clicks is no paste's, and still counts.
      // Leaving a model being added counts too.
      const mode = ui.settings.mode, typing = mode === "edit" || mode === "prompt";
      const adding = mode === "edit" && ui.settings.form.adding !== null;
      settingsKey(m);
      if (typing && (ui.settings?.mode !== mode || (adding && ui.settings.form?.adding === null))) {
        const rest = str.slice(m.index + k.length);
        if ([...rest.matchAll(KEYS)].some((r) => !r[0].startsWith("\x1b"))) return;
      }
      continue;
    }
    // So does the profile menu: esc and q close it, not the panel.
    if (ui.menu) { menuKey(m); continue; }
    if (m[1] != null) {
      const button = Number(m[1]), x = Number(m[2]) - 1, y = Number(m[3]) - 1;
      if (button === 64) { ui.top[ui.view] -= 3; draw(); }
      else if (button === 65) { ui.top[ui.view] += 3; draw(); }
      else if (button === 0 && m[4] === "M") click(x, y);
      continue;
    }
    // While a Merge or Close press asks, y answers it, as Confirm merge or Confirm close
    // would. The key that asked, m or c, pressed again changes nothing, so a key
    // held down or repeated never merges or closes; it leaves the question and its notice.
    if (ui.confirm && k === "y") { confirmByKey(); continue; }
    if (ui.confirm && k === (ui.confirm.kind === "close" ? "c" : "m")) continue;
    // Esc and q take it back rather than close the panel.
    if (ui.confirm && (k === "q" || (k === "\x1b" && data.length === 1))) { cancelMerge(); continue; }
    // In Auto-pilot mode they leave the mode first, nothing checked.
    const autopilot = autopilotOn();
    if (autopilot && (k === "q" || (k === "\x1b" && data.length === 1))) { leaveAutopilot(); draw(); continue; }
    if (k === "q" || k === "\x03" || (k === "\x1b" && data.length === 1)) return quit();
    // Any key clears a notice, except the progress of a launch, merge or close still under way.
    if (ui.notice && !(ui.acting && ui.notice.tone === "info")) { ui.notice = null; draw(); }
    // And takes back a Merge or Close press that only asked.
    if (ui.confirm) cancelMerge();
    if (k === "\x1b[A" || k === "\x1bOA" || k === "k") move(-1);
    else if (k === "\x1b[B" || k === "\x1bOB" || k === "j") move(1);
    else if (k === "\x1b[5~") move(-5);
    else if (k === "\x1b[6~") move(5);
    else if (k === "g" || k === "\x1b[H" || k === "\x1bOH") move(-Infinity);
    else if (k === "G" || k === "\x1b[F" || k === "\x1bOF") move(Infinity);
    else if (k === "\t" || k === "\x1b[Z" || k === "\x1b[C" || k === "\x1b[D" || k === "h" || k === "l") pick(ui.view === "prs" ? "issues" : "prs");
    else if (k === "1") pick("prs");
    else if (k === "2") pick("issues");
    // Auto-pilot: p turns the mode on or off; in it, space or x checks the
    // selected issue and enter is Start, which does nothing while none is checked.
    else if (k === "p") toggleAutopilot();
    else if (autopilot && (k === " " || k === "x")) toggleCheck(ui.sel.issues);
    else if (autopilot && (k === "\r" || k === "\n")) startAutopilot();
    else if (k === "\r" || k === "\n") openUrl(ui[ui.view][ui.sel[ui.view]]?.url);
    else if (k === "o") openUrl(ui.repo?.url);
    else if (k === "a" && !autopilot) act(ui.view, ui.sel[ui.view], "keys");
    // m and c press the selected row's Merge or Close, which asks first: only
    // where the row has that button, so c does nothing in Auto-pilot mode.
    else if (k === "m" && ui.view === "prs") pressRow(mergeFor(ui.sel.prs), pressMerge);
    else if (k === "c" && ui.view === "issues" && !autopilot) pressRow(closeFor(ui.sel.issues), pressClose);
    else if (k === "s") openSettings();
    else if (k === "r") refresh(true);
    else if (k === "t") cycleRefresh();
    else if (k === "?") openHelp(autopilot ? "autopilot" : "main");
  }
  if (ui.pasting) pasteText(pasted);
}

// ── Main ────────────────────────────────────────────────────────────────────

// Every POLL: follow the focused pane, and fetch only while the panel's tab is on
// screen (a hidden panel keeps running), when the folder changed or the lists are due
// at the chosen interval (#44). In manual, only a new folder fetches. GitHub's status
// is read on the same tick, while a github.com repo shows.
async function poll() {
  await locate();
  if (ui.visible && (cwd !== ui.context || P.refreshDue(ui.every, ui.fetchedAt, Date.now()))) refresh();
  pollStatus();
}

function main() {
  restore();

  registry = SELF ? path.join(STATE, "panes", SELF.replace(/[^\w.-]/g, "_")) : null;
  if (registry) {
    fs.mkdirSync(path.dirname(registry), { recursive: true });
    fs.writeFileSync(registry, SELF);
  }

  process.stdout.write(`${MODES_ON}${ESC}2J`);
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.on("data", onInput);
  process.stdout.on("resize", draw);
  for (const sig of ["SIGTERM", "SIGHUP", "SIGINT"]) process.on(sig, quit);
  // Keep a crash on screen: the pane closes as soon as the process exits.
  process.on("uncaughtException", (e) => {
    process.stdout.write(MODES_OFF);
    process.stderr.write(`herdr-github: ${e?.stack || e}\n\nPress any key to close.\n`);
    process.stdin.removeAllListeners("data");
    process.stdin.once("data", () => { if (registry) fs.rmSync(registry, { force: true }); process.exit(1); });
  });

  setInterval(() => { if (ui.loading) { ui.frame++; draw(); } }, 100);
  setInterval(poll, POLL);

  try { readStore(); } catch {}
  draw();
  locate().then(() => refresh()).then(pollStatus);
  readCommit();
}

if (require.main === module) main();
else {
  module.exports = {
    width, fit, wrap, ago, checks, clean, plain, prRow, issueRow, FORGES, remoteHost, pickHost, forgesFor, firstLine, ui, draw, click, onInput, MODES_ON, MODES_OFF,
    act, startChoice, launch, findSkill, promptFor, readStore, IDD, TIMING,
    // A pull request's Merge button (#51): its press, the rules it builds the CLI's
    // arguments by, and the guard that keeps a merged one out of a refresh.
    pressMerge, MERGE_GAP, mergeStrategy, mergeArgs, mergeGuard,
    // The merge mode: the one in force now, and what a merge does with a branch.
    mergeMode, branchDelete,
    // An issue's Close button: its press.
    pressClose,
    // GitHub's status in the header: one read, and the tick that decides on one.
    fetchStatus, pollStatus, STATUS_POLL,
    // Every button's key, by mode, as the key list shows them.
    KEYMAP,
    // Auto-pilot: the mode's toggle, Start, the issues it sends, and the new pane's label.
    toggleAutopilot, startAutopilot, checkedNumbers, paneLabel,
    // scripts/capture-screenshots.mjs reads the repo once, as the panel does.
    refresh, REFRESH,
    // The refresh interval (#44): kept in the state folder, and checked every POLL.
    restore, poll, STATE,
    // Following the focused pane through herdr's snapshot, and what it found.
    locate, state: () => ({ cwd, target }),
    // Tests point the panel at another followed pane, or none.
    follow: (pane) => { target = pane; },
    // The commit in Settings (#49): looked up as main() does, or forgotten.
    readCommit, forgetCommit: () => { commit = undefined; },
  };
}
