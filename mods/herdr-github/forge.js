// The Herdr app mod's rules for rows, forges and agent actions: the same ones the
// terminal panel (panel.js) follows. Plain JavaScript with no imports, so the app
// loads it as a module and `node --test` loads it as one too.

export const LIMIT = 50;
export const IDD = "https://luongnv.com/idd";

export function ago(iso, now = Date.now()) {
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (!Number.isFinite(s)) return "";
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d`;
  if (s < 86400 * 365) return `${Math.floor(s / (86400 * 30))}mo`;
  return `${Math.floor(s / (86400 * 365))}y`;
}

// A PR's checks in one word: a failure beats pending beats pass.
const BAD = ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"];
export function checks(rollup) {
  if (!rollup?.length) return null;
  if (rollup.some((c) => BAD.includes(c.conclusion) || BAD.includes(c.state))) return "fail";
  if (rollup.some((c) => (c.status && c.status !== "COMPLETED") || c.state === "PENDING" || c.state === "EXPECTED")) return "pending";
  return "pass";
}

// The first line of a CLI's error, past glab's boxed "ERROR" heading.
export const firstLine = (text) => (text || "").split("\n").map((l) => l.trim()).find((l) => l && l !== "ERROR") ?? "";

// HTML entities decoded, control characters gone.
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export const clean = (text) => (text || "")
  .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? m;
    const cp = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
  })
  .replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028\u2029\ufeff]+/g, " ");

// A PR or issue body as one line of prose: no template comments, headings,
// code blocks, images, link targets, list or emphasis marks.
export function plain(md) {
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
// pull request's Merge button (#51), `head` is its head commit and, on GitHub,
// `merges` says which merge methods the repo allows. For the branch a merge deletes,
// on GitHub: `cross` says whether the pull request comes from another repo (a fork),
// null when gh didn't say; `base` is the branch it merges into; `autoDelete` says
// whether GitHub already deletes a merged pull request's branch itself;
// `defaultBranch` is the repo's default branch, or null. The same shapes and calls
// as the terminal panel's FORGES (panel.js).

const hex = (color) => (color || "").replace(/^#/, "");
const REVIEW = { APPROVED: "approved", CHANGES_REQUESTED: "changes", REVIEW_REQUIRED: "review" };
// GitLab's merge status says when changes are requested or approval is missing,
// but not when a merge request is approved; its pipeline isn't in the list output.
const MERGE_REVIEW = { requested_changes: "changes", not_approved: "review" };

export const FORGES = {
  github: {
    id: "github", name: "GitHub", cli: "gh", prs: "Pull requests", pr: "pull request",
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
    // Merging: `gh pr merge` by the repo's method, then `gh pr view` for what became
    // of it: true when merged, false while still open (auto-merge or a merge queue),
    // null when it can't tell. Then, in the merge mode that deletes, `gh api` deletes
    // the merged branch on GitHub (branchDelete), and git tidies the checkout
    // (localCleanup).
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
    id: "gitlab", name: "GitLab", cli: "glab", prs: "Merge requests", pr: "merge request",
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
    // Merging: `glab mr merge` by the project's own merge method, which glab applies
    // when no method is passed, then `glab mr view` for what became of it. In the
    // merge mode that deletes, --remove-source-branch has GitLab delete the branch
    // once it merges: nothing is deleted by the panel itself.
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
export function remoteHost(url) {
  const m = /^[a-z][\w+.-]*:\/\/(?:[^@/]*@)?([^:/]+)/i.exec(url) || /^(?:[^@/]*@)?([^:/]+):/.exec(url);
  return m ? m[1].toLowerCase() : null;
}

// `git remote -v` → the host of origin, else of the first remote.
export function pickHost(remotes) {
  const urls = new Map();
  for (const line of (remotes || "").split("\n")) {
    const [name, url] = line.split(/\s+/);
    if (name && url && !urls.has(name)) urls.set(name, url);
  }
  const url = urls.get("origin") ?? urls.values().next().value;
  return url ? remoteHost(url) : null;
}

// The forges to try for a host, most likely first; a self-hosted name says neither.
export function forgesFor(host) {
  if (host.includes("github")) return ["github"];
  if (host.includes("gitlab")) return ["gitlab"];
  return ["github", "gitlab"];
}

// One forge's repo, pull requests and issues, from a runner that resolves to
// { code, stdout, stderr } for any exit and rejects only when the CLI can't start.
// Returns { error } when the CLI can't read the repo.
export async function load(forge, sh) {
  const call = (args) => sh(forge.cli, args).catch((e) => ({ code: -1, stdout: "", stderr: cantRun(forge.cli, e) }));
  const [repo, prs, issues, labels] = await Promise.all([
    call(forge.repoArgs), call(forge.prArgs), call(forge.issueArgs), forge.labelArgs ? call(forge.labelArgs) : null,
  ]);
  if (repo.code !== 0) return { error: firstLine(repo.stderr) || `Not a ${forge.name} repository` };
  const colors = {};
  // Label colors are a nicety: without them the dots are grey.
  try { if (labels?.code === 0) for (const l of JSON.parse(labels.stdout)) colors[l.name] = l.color; } catch {}
  const result = { repo: forge.repo(JSON.parse(repo.stdout)), errors: {}, prs: [], issues: [] };
  try {
    if (prs.code === 0) result.prs = JSON.parse(prs.stdout).map(forge.toPr); else result.errors.prs = firstLine(prs.stderr) || `${forge.cli} exited ${prs.code}`;
  } catch { result.errors.prs = `Can't read ${forge.cli}'s answer`; }
  try {
    if (issues.code === 0) result.issues = JSON.parse(issues.stdout).map((i) => forge.toIssue(i, colors)); else result.errors.issues = firstLine(issues.stderr) || `${forge.cli} exited ${issues.code}`;
  } catch { result.errors.issues = `Can't read ${forge.cli}'s answer`; }
  return result;
}

// How long a refresh may run before the panel stops waiting for it (#42). A real one
// runs git rev-parse, git remote, then each forge's calls for an unknown host: four
// steps of at most a 60 s timeout in the terminal panel, 30 s in the app. Only a
// refresh that will never end runs longer. graceMs: how long a running refresh is left
// alone by the refresh button, r and the refresh command (#45), so pressing them again,
// or holding r, starts at most one refresh per grace instead of one per press. Tests
// shorten both.
export const REFRESH = { hungMs: 300000, graceMs: 3000 };

// Which refresh is the panel's own (#42). begin() numbers a new refresh, or returns
// null while one is running that it mustn't replace:
//   - moved (a new folder): always replaces it; its answer isn't wanted any more.
//   - press (the refresh button, r, the refresh command): replaces it once it has run
//     graceMs, so a refresh that never ends is still replaced by the next press.
//   - neither (the timer, a render): replaces it only once it has hung.
// With none running, any of them starts one at once. Only the latest number is
// current, and only its end() says the spinner can stop, so a refresh that ends after
// another replaced it changes nothing.
export function refreshGate() {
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

// One refresh of a folder, as the panel's new fields: root, host, repo, forge, the lists and
// their errors, or an error. exec(cmd, args, { cwd }) runs a program there, and forges
// remembers which forge answered for a host. Null as soon as current() says the
// answer isn't wanted any more: the folder changed or a newer refresh began.
export async function readRepo({ cwd, on = null, exec, forges, current }) {
  try {
    const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd });
    if (!current()) return null;
    if (top.code !== 0) return { repo: null, forge: null, root: null, prs: [], issues: [], error: "Not a git repository" };
    const root = top.stdout.trim();
    const host = pickHost((await exec("git", ["remote", "-v"], { cwd: root })).stdout);
    if (!current()) return null;
    if (!host) return { root, host: null, repo: null, forge: null, prs: [], issues: [], error: "No GitHub or GitLab remote" };
    const key = `${on ?? ""}|${host}`, errors = [];
    for (const id of forges.has(key) ? [forges.get(key)] : forgesFor(host)) {
      const result = await load(FORGES[id], (cli, args) => exec(cli, args, { cwd: root }));
      if (!current()) return null;
      if (result.error) { errors.push(result.error); continue; }
      forges.set(key, id);
      return { root, host, ...result, forge: FORGES[id], error: null, fetched: true };
    }
    return { root, host, repo: null, forge: null, errors: {}, prs: [], issues: [], error: errors.join(" · ") };
  } catch (e) {
    // exec rejects when git can't start there, or the machine can't be reached.
    if (!current()) return null;
    return { error: on ? `Can't reach ${on}: ${e?.message ?? e}` : `Can't read the repository: ${e?.message ?? e}` };
  }
}

// Why a program didn't start, in a few words.
export function cantRun(cli, e) {
  const text = String(e?.message ?? e ?? "");
  return /ENOENT|not found|No such file/i.test(text) ? `${cli} isn't installed` : `Can't run ${cli}: ${text}`;
}

// ── Agent actions ───────────────────────────────────────────────────────────
// The selected issue can be handed to the issue-resolver skill, the selected pull
// request to issue-pr-review: a new pane runs the agent of the action's profile
// (profiles.js), prompted with the skill and the bare number, nothing else from the row.

export const ACTIONS = {
  issues: { label: "Resolve", key: "resolve", skill: "issue-resolver", noun: "issue" },
  prs: { label: "Review", key: "review", skill: "issue-pr-review", noun: "pull request" },
};
export const isNumber = (n) => Number.isSafeInteger(n) && n > 0;
export const isKind = (k) => typeof k === "string" && /^[a-z][\w-]*$/.test(k);

// Both skills drive `gh`, so the action is offered on GitHub only.
export function actionFor(forge, view, item) {
  if (forge?.id !== "github" || !item || !isNumber(item.number)) return null;
  return { ...ACTIONS[view], number: item.number };
}

// ── Merging a pull request (#51) ────────────────────────────────────────────
// Each pull request row, and each GitLab merge request row, has a Merge button. The
// first press only asks; a second press on the same row merges it with `gh pr merge`
// (`glab mr merge` on GitLab), and only while its head is still the commit the list
// showed. Then the forge is asked what became of it: only a merged one leaves the list.

const MERGE_FLAGS = { squash: "--squash", merge: "--merge", rebase: "--rebase" };
export const MERGE_NAMES = { squash: "squash", merge: "merge commit", rebase: "rebase" };

// The merge method for a repo (forge.repo's shape): squash, else a merge commit,
// else rebase, as the repo allows; null when it allows none, or gh didn't say.
export function mergeStrategy(repo) {
  const m = repo?.merges;
  return ["squash", "merge", "rebase"].find((s) => m?.[s] === true) ?? null;
}

// `gh pr merge`'s arguments, built from an integer, a known method and a commit
// hash only: never from a title or body. Without a hash it can't check the head.
export function mergeArgs(number, strategy, head = null) {
  if (!isNumber(number)) throw new Error("not a number");
  if (!["squash", "merge", "rebase"].includes(strategy)) throw new Error("not a merge method");
  const args = ["pr", "merge", String(number), MERGE_FLAGS[strategy]];
  if (isCommit(head)) args.push("--match-head-commit", head);
  return args;
}

// A head commit: SHA-1 or SHA-256, as git prints it.
export const isCommit = (head) => typeof head === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head);
// A number for a CLI's arguments: a positive integer, or it throws.
export const whole = (n) => { if (!isNumber(n)) throw new Error("not a number"); return n; };

// `glab mr merge`'s: --yes, since no one is there to answer its prompt, and no
// method, so the project's own applies. With a pipeline running glab sets the merge
// request to merge when it passes; the look at the result afterwards says so. In
// any merge mode but "keep", --remove-source-branch: GitLab deletes the branch when
// the merge request merges, then or once its pipeline passes, and never when the
// merge fails.
export function gitlabMergeArgs(iid, head = null, mode = "delete") {
  const args = ["mr", "merge", String(whole(iid)), "--yes"];
  if (mode !== "keep") args.push("--remove-source-branch");
  if (isCommit(head)) args.push("--sha", head);
  return args;
}

// The pull requests merged from the panel. A refresh that began before a merge
// finished can answer after it, with the pull request still open: its answer
// mustn't list it again. begin() numbers each refresh as it starts, add() notes a
// merge in a repo's root as it finishes, and filter() drops, from a refresh's pull
// requests, those merged in that root since the refresh began. A refresh that
// began after a merge is gh's own word on it, so filter() then forgets it.
export function mergeGuard() {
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


// ── Deleting a merged pull request's branch ─────────────────────────────────
// The merge mode, as Settings' Merging tab sets it: "delete" (the default) deletes a
// pull request's branch once the forge says it merged; "keep" leaves it. The app
// keeps it in its own localStorage; anything but "keep" there means delete.

export const MERGE_MODES = { delete: "Delete the branch", keep: "Keep the branch" };
export const parseMergeMode = (value) => (typeof value === "string" && value.trim() === "keep" ? "keep" : "delete");

// owner/repo, as gh names a repo: no "." or ".." for either part.
export const isRepoName = (name) => typeof name === "string" && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(name) && !name.split("/").some((s) => s === "." || s === "..");

// A branch name git itself would take (git check-ref-format's rules): nothing that
// could be read as a flag, a path out of the endpoint, or another ref.
export function isBranchName(b) {
  return typeof b === "string" && b.length > 0 && b.length <= 255 && b !== "@" &&
    !/[\x00-\x20\x7f~^:?*[\\]/.test(b) && !b.includes("..") && !b.includes("//") && !b.includes("@{") &&
    !b.startsWith("-") && !b.startsWith("/") && !b.endsWith("/") && !b.endsWith(".") &&
    !b.split("/").some((s) => s.startsWith(".") || s.endsWith(".lock"));
}

// The host of the repo's web URL, for gh api's --hostname: gh would otherwise send
// the request to github.com, whatever the repo's host. Null when it isn't a plain
// http(s) URL with a host name.
export function hostOf(url) {
  const m = /^(https?):\/\/([^/?#]*)(?:[/?#]|$)/i.exec(typeof url === "string" ? url : "");
  // Without any user name before an @, as URL's host is.
  const host = m ? m[2].slice(m[2].lastIndexOf("@") + 1) : "";
  return /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?$/i.test(host) ? host.toLowerCase() : null;
}

// What becomes of a merged GitHub pull request's branch: { args } for the `gh api`
// call that deletes it on GitHub, or { kept } with why it stays; null when the repo
// deletes merged branches itself. Only a branch of this repo is ever deleted: never
// one of a fork, or one gh didn't say is not; never the branch it merged into or
// the repo's default branch, nor any while gh didn't say which that is; and only
// by a name, repo and host that pass their checks. The terminal panel's rule.
export function branchDelete(repo, pr) {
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

// A merged pull request's branch, deleted on the forge by `sh(args)` (its CLI, which
// resolves { code, stdout, stderr }), and [tone, text] for the notice that says how
// it went. "Reference does not exist" is a branch already gone (HTTP 422): deleted
// all the same. `progress(text)` is told before the call runs.
export async function deleteBranch(forge, sh, ref, repo, pr, progress = () => {}) {
  const plan = forge?.branchDelete ? forge.branchDelete(repo, pr) : null;
  if (!plan) return ["ok", `Merged ${ref}`];
  if (plan.kept) return ["ok", `Merged ${ref} and kept its branch ${pr?.branch ?? ""}: ${plan.kept}`];
  progress(`Merged ${ref}; deleting its branch ${pr.branch}…`);
  const r = await sh(plan.args);
  if (r.code === 0) return ["ok", `Merged ${ref} and deleted its branch ${pr.branch}`];
  if (`${r.stderr}\n${r.stdout}`.includes("Reference does not exist")) return ["ok", `Merged ${ref}; its branch ${pr.branch} was already deleted`];
  return ["error", `Merged ${ref}, but couldn't delete its branch ${pr.branch}: ${firstLine(r.stderr) || firstLine(r.stdout) || `${forge.cli} exited ${r.code}`}`];
}

// ── Back on the default branch after a merge ────────────────────────────────
// In the merge mode that deletes, once the forge says the pull request merged, the
// checkout it merged from (the repo's folder) is tidied with git, as the terminal
// panel does:
//  - checked out on the merged branch with nothing uncommitted, it switches to the
//    repo's default branch; on the default branch with nothing uncommitted, it
//    pulls it, --ff-only, so a default branch with commits of its own is left as it
//    is; the pull's --prune drops the remote-tracking branches whose branch is
//    gone. Otherwise `git fetch --prune` does that alone;
//  - it deletes the local copy of the merged branch, with -D since a squash merge
//    leaves it unmerged as git sees it, but only while it's not checked out and
//    its tip is still the head commit that merged: one that moved since is kept.
// Never the branch it merged into or the repo's default branch, only a branch whose
// name git takes, and only when the default branch is known: on GitLab, whose CLI
// doesn't say which it is, no local branch is deleted. `git(args)` runs git in the
// repo's folder (the app runs it as `env GIT_TERMINAL_PROMPT=0 git …`, so a remote
// asking for a password fails rather than waits) and resolves { code, stdout,
// stderr }. Returns the steps, { text, failed }, in the order they ran.
export async function localCleanup(git, repo, pr) {
  const branch = pr?.branch;
  if (!isBranchName(branch) || branch === pr.base || branch === repo?.defaultBranch) return [];
  const main = isBranchName(repo?.defaultBranch) ? repo.defaultBranch : null;
  const steps = [];
  const run = (args) => Promise.resolve().then(() => git(args)).catch((e) => ({ code: -1, stdout: "", stderr: cantRun("git", e) }));
  // git pull's stderr starts with the fetch's "From <remote>" or a hint: the reason
  // is on its fatal: or error: line.
  const why = (r) => `${r.stderr ?? ""}`.split("\n").map((l) => l.trim()).find((l) => /^(fatal|error):/.test(l))
    || firstLine(r.stderr) || firstLine(r.stdout) || `git exited ${r.code}`;
  const ok = (text) => steps.push({ text, failed: false });
  const fail = (text, r) => steps.push({ text: `${text}: ${why(r)}`, failed: true });
  const head = await run(["branch", "--show-current"]);
  if (head.code !== 0) { fail("couldn't read the checkout", head); return steps; }
  // Empty on a detached HEAD: on no branch, so none is switched from.
  let current = head.stdout.trim();
  let clean = false;
  if (main && (current === branch || current === main)) {
    const status = await run(["status", "--porcelain"]);
    if (status.code !== 0) { fail("couldn't read the checkout", status); return steps; }
    clean = status.stdout.trim() === "";
  }
  if (current === branch) {
    if (!main) ok(`stayed on ${branch}: the default branch isn't known`);
    else if (!clean) ok(`stayed on ${branch}: it has uncommitted changes`);
    else {
      const r = await run(["switch", main]);
      if (r.code !== 0) fail(`couldn't switch to ${main}`, r);
      else { current = main; ok(`switched to ${main}`); }
    }
  }
  if (main && current === main && clean) {
    const r = await run(["pull", "--ff-only", "--prune"]);
    if (r.code === 0) ok(`pulled ${main}`);
    else fail(`couldn't pull ${main}`, r);
  } else {
    const r = await run(["fetch", "--prune"]);
    if (r.code !== 0) fail("couldn't prune the deleted branches", r);
  }
  if (main && current !== branch) {
    const tip = await run(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
    // Not found: there's no local copy to delete.
    if (tip.code === 0) {
      if (!isCommit(pr.head) || tip.stdout.trim() !== pr.head) ok(`kept the local ${branch}: its tip isn't the commit that merged`);
      else {
        const r = await run(["branch", "-D", "--", branch]);
        if (r.code === 0) ok(`deleted the local ${branch}`);
        else fail(`couldn't delete the local ${branch}`, r);
      }
    }
  }
  return steps;
}

// The notice a finished merge leaves: the branch's [tone, text] and the cleanup's
// steps, as one line; an error when either failed.
export function mergedNotice([tone, text], steps = []) {
  return [tone === "error" || steps.some((s) => s.failed) ? "error" : tone, [text, ...steps.map((s) => s.text)].join("; ")];
}

// What the key hints' line says while a Merge or Close press asks: the first press
// leaves the notice alone, so the row under the button doesn't move, and this line,
// always there and as tall, asks instead. `method` is the forge's merge method in
// words, `mode` the merge mode. The line is one line, cut at the panel's edge, so what
// becomes of the branch comes first and the whole fits hintRoom(368) for a squash.
export function askingHint(confirm, method, mode) {
  if (confirm?.kind === "close") return `Close #${confirm.number}? y · else cancels`;
  const branch = mode === "keep" ? "keeps branch" : "deletes branch";
  return `Merge ${confirm?.mark ?? "#"}${confirm?.number} (${method ?? "?"}, ${branch})? y · else cancels`;
}

// ── Auto-pilot ────────────────────────────────────────────────────────
// The header's ☑ (or p) turns the issue rows into checkboxes; Start runs one agent
// on every issue checked: with no custom prompt, the IDD auto-pilot skill with
// --issues 12,15, in the list's order. It starts the profile Resolve would. Like
// Resolve, on GitHub's issues only; leaving them leaves the mode.

export const AUTOPILOT = { label: "Auto-pilot", key: "autopilot", verb: "auto-pilot", skill: "auto-pilot", noun: "issues", button: "Start", profiles: "Resolve" };

// The checked issues' numbers, in the list's order, not the order they were checked in.
export const checkedNumbers = (issues, checked) => (issues ?? []).filter((i) => isNumber(i?.number) && checked?.has(i.number)).map((i) => i.number);

// Drops from `checked` (a Set of numbers) every issue not in the list any more; returns how many went.
export function pruneChecked(checked, issues) {
  const open = new Set((issues ?? []).map((i) => i?.number));
  let gone = 0;
  for (const n of [...checked]) if (!open.has(n)) { checked.delete(n); gone++; }
  return gone;
}

// The issues an Auto-pilot works on, for its notices: every one up to four, then how many more.
export function issueList(numbers) {
  const shown = numbers.length > 4 ? numbers.slice(0, 3) : numbers;
  const refs = shown.map((n) => `#${n}`).join(", ");
  return `issue${numbers.length === 1 ? "" : "s"} ${refs}${shown.length < numbers.length ? ` and ${numbers.length - shown.length} more` : ""}`;
}

// The new pane's name: the action and its number, or Auto-pilot's numbers, up to
// three, else the first and how many more (autopilot-12+4): digits, - and + only.
export function paneLabel(action) {
  if (!action.numbers) return `${action.key}-${action.number}`;
  const n = action.numbers;
  return n.length <= 3 ? `${action.key}-${n.join("-")}` : `${action.key}-${n[0]}+${n.length - 1}`;
}

// What the notice says on leaving Auto-pilot without asking (another list or repo),
// when that unchecked anything; null when nothing was checked.
export const leftAutopilot = (label, n) => (n ? `Left ${label}: ${n} checked issue${n === 1 ? "" : "s"} unchecked.` : null);

// Why an Auto-pilot prompt, filled in, is refused for being too long; null when it
// isn't. `max` is the profiles module's PROMPT_MAX.
export function autopilotTooLong(prompt, numbers, label, max) {
  const length = [...prompt].length;
  if (length <= max) return null;
  const n = numbers.length;
  return `The ${label} is ${length} characters with ${n} issue${n === 1 ? "" : "s"} in it, more than ${max}: check fewer issues, or shorten it`;
}

// ── GitHub's status ───────────────────────────────────────────────────
// githubstatus.com's indicator, as the header shows it: a glyph of its own for each
// state, so it reads without color too, and the theme color it takes.

export const STATUS_URL = "https://www.githubstatus.com/api/v2/status.json";
export const STATUS_POLL = 60000;
export const STATUS_TIMEOUT = 10000;
export const STATUS = {
  none: { mark: "●", word: "Operational", tone: "ok" },
  minor: { mark: "▲", word: "Degraded", tone: "warn" },
  major: { mark: "✕", word: "Outage", tone: "error" },
  critical: { mark: "✕", word: "Outage", tone: "error" },
  maintenance: { mark: "◆", word: "Maintenance", tone: "accent" },
  unknown: { mark: "?", word: "Status unknown", tone: "dim" },
};

// The state in githubstatus.com's answer (its JSON, parsed): "unknown" for one it doesn't list.
export function statusState(json) {
  const indicator = json?.status?.indicator;
  return typeof indicator === "string" && Object.hasOwn(STATUS, indicator) ? indicator : "unknown";
}

// Only github.com has githubstatus.com's status: not GitHub Enterprise, nor GitLab.
// The remote's host keeps it in view while gh can't read the repo; the repo's URL, for
// a remote whose host is an ssh alias.
export const onGitHubCom = (host, url) => host === "github.com" || hostOf(url) === "github.com";

// Whether the status is due a read at `now`: none yet, or STATUS_POLL old.
export const statusDue = (status, now) => !status || now - status.at >= STATUS_POLL;

// ── Key hints ───────────────────────────────────────────────────────────────

// The list's key hints in the app, shortest last: a and what it acts on first, so they
// survive a narrow panel's cut; ? keys, and t with the interval in use, kept in view
// as early as it takes (#47). `action` is { key, number } or null, `pilot` whether p
// starts Auto-pilot here, `press` "m merge #12" or "c close #12" (or null), `every`
// the interval, `room` how many characters fit. The first form whose ? keys and t
// hints show whole.
export function listHints({ action = null, pilot = false, press = null, every, room = Infinity }) {
  const lead = action ? `a ${action.key} #${action.number} · ` : "", p = pilot ? "p auto-pilot · " : "", m = press ? `${press} · ` : "";
  const longT = `t interval: ${every}`, shortT = `t ${every}`;
  const rest = `s settings · r refresh · ${longT} · o repo · esc close`, restT = "s settings · r refresh · o repo · esc close";
  const tiers = [
    [`${lead}↑↓ select · ⏎ open · ${p}⇥ switch · ? keys · ${m}${rest}`, longT],
    [`${lead}↑↓ select · ⏎ open · ${p}⇥ switch · ? keys · ${shortT} · ${m}${restT}`, shortT],
    [`${lead}↑↓ select · ⏎ open · ? keys · ${shortT} · ${p}⇥ switch · ${m}${restT}`, shortT],
    [`${lead}? keys · ${shortT} · ↑↓ select · ⏎ open · ${p}⇥ switch · ${m}${restT}`, shortT],
    [`${shortT} · ? keys · ${lead}↑↓ select · ⏎ open · ${p}⇥ switch · ${m}${restT}`, shortT],
  ];
  const shows = (t, hint) => [...t].length <= room || [...t.slice(0, t.indexOf(hint) + hint.length)].length < room;
  return (tiers.find(([t, hint]) => shows(t, "? keys") && shows(t, hint)) ?? tiers.at(-1))[0];
}

// Auto-pilot's keys, after its Start and Cancel buttons: the longest that fits `room`.
export const AUTOPILOT_KEYS = ["⏎ start · ␣/x check · ↑↓ select · esc cancel · ? keys", "⏎ start · ␣ check · esc cancel · ? keys", "⏎▶ · ␣☑ · esc✕ · ?"];
export const autopilotHints = (room = Infinity) => AUTOPILOT_KEYS.find((k) => [...k].length <= room) ?? AUTOPILOT_KEYS.at(-1);

// Every key, by what has the keys, for the key list ? opens: [keys, what it does].
export const KEYMAP = {
  main: [
    ["a", "Resolve #N or Review #N, for the selected row"],
    ["m", "Merge #N: it asks first"],
    ["c", "Close #N: it asks first"],
    ["y", "Confirm merge, Confirm close"],
    ["p", "☑ Auto-pilot, on GitHub's issues"],
    ["s", "⚙ Settings"],
    ["r", "↻ Refresh"],
    ["t", "how often the lists refresh, or manual"],
    ["o", "↗ open the repo"],
    ["1 2", "Pull requests, Issues"],
    ["⇥ ← → h l", "the other list"],
    ["↑ ↓ j k", "select a row"],
    ["g G", "the first or last row"],
    ["⏎", "open the selected row in your browser"],
    ["?", "these keys"],
    ["esc q", "take a question back, or close the panel"],
  ],
  autopilot: [
    ["⏎", "▶ Start: one agent on the checked issues"],
    ["␣ x", "check or uncheck the selected issue"],
    ["esc q", "✕ Cancel"],
    ["p", "☑ Auto-pilot: leave it"],
    ["s", "⚙ Settings"],
    ["r", "↻ Refresh"],
    ["1 2", "Pull requests, Issues: leaves Auto-pilot"],
    ["↑ ↓ j k", "select an issue"],
    ["g G", "the first or last issue"],
    ["?", "these keys"],
  ],
  menu: [
    ["↑ ↓ j k", "choose a profile"],
    ["⏎", "start the profile chosen"],
    ["esc q", "close the menu"],
  ],
  settings: [
    ["1 2 3", "the Profiles, Buttons or Merging tab"],
    ["⇥", "the next tab"],
    ["⇧⇥", "the previous tab"],
    ["↑ ↓ j k", "select a profile"],
    ["n", "+ New profile"],
    ["i", "+ Import profiles from mcc, when mcc is found"],
    ["e ⏎", "Edit the selected profile"],
    ["d", "Delete it: y confirms"],
    ["R V", "Use it for Resolve, for Review"],
    ["?", "these keys"],
    ["esc", "back to the lists"],
  ],
  import: [
    ["↑ ↓ j k", "select an mcc profile"],
    ["␣", "Mark or unmark it, to import several at once"],
    ["a", "Mark every one not imported yet, or none"],
    ["⏎", "Import the marked ones, or the selected one"],
    ["esc", "back to Settings"],
  ],
  form: [
    ["↑ ↓", "the next or previous field"],
    ["← → ␣", "choose a harness, model or thinking level"],
    ["+ -", "add a model, remove one you added (on Model)"],
    ["⏎", "Save"],
    ["esc", "Cancel"],
  ],
};
export const HELP_TITLES = { main: "the lists", autopilot: "Auto-pilot", menu: "the profile menu", settings: "Settings", import: "Import from mcc", form: "the profile form" };

// The pane in `panes` (panes()) that shows terminal `t` (from terminals()) in tab
// `tabId`, for naming it: matched by terminal id, with or without its machine prefix.
// Null when there's not exactly one.
export function paneFor(t, panes, tabId) {
  if (!t || typeof t.address !== "string" || !tabId) return null;
  const id = localId(t.address);
  const found = (Array.isArray(panes) ? panes : []).filter((p) => p && !p.mod && p.tab === tabId && typeof p.terminal === "string"
    && (p.terminal === t.address || localId(p.terminal) === id));
  return found.length === 1 ? found[0] : null;
}

// Claude Code, started directly or by `mcc run`, takes a skill as a slash command.
export const claudeStyle = (kind) => kind === "claude" || kind === "mcc";

// Built from the skill name and an integer only, or from your custom prompt
// (`template`) with its {number} filled in: never from a title or body. For
// Auto-pilot (action.numbers), from the checked issues' numbers: the skill with
// --issues 12,15, or your prompt with its {numbers} filled in. The same rules as
// the terminal panel's promptFor.
export function promptFor(kind, skill, action, template = null) {
  if (action.numbers !== undefined) {
    const list = numberList(action.numbers);
    if (template !== null) return fillNumbers(template, list);
    return claudeStyle(kind) ? `/${skill} --issues ${list}` : `Use the ${skill} skill with --issues ${list}.`;
  }
  if (!isNumber(action.number)) throw new Error("not a number");
  if (template !== null) {
    if (typeof template !== "string") throw new Error("No prompt");
    return template.replaceAll("{number}", String(action.number));
  }
  return claudeStyle(kind) ? `/${skill} ${action.number}` : `Use the ${skill} skill on ${action.noun} #${action.number}.`;
}

// The issues' numbers as Auto-pilot takes them, 12,15, from a list of positive integers.
function numberList(numbers) {
  if (!Array.isArray(numbers) || !numbers.length || !numbers.every(isNumber)) throw new Error("not a list of numbers");
  return numbers.join(",");
}
const fillNumbers = (template, list) => {
  if (typeof template !== "string") throw new Error("No prompt");
  return template.replaceAll("{numbers}", list);
};

// What the app's new pane runs for a launch plan (profiles.js buildLaunch, which
// checked the profile): mcc's own command line, prompt last, with no first message
// to send; or an agent's programs.json `run` with the profile's flags after it,
// the prompt sent as the agent's first message. Throws when herdr has no `run` for it.
export function tabStart(plan, run, text) {
  if (plan.mode === "command") return { argv: plan.argv.slice(), task: null };
  if (!Array.isArray(run) || !run.length || !run.every((w) => typeof w === "string" && w)) {
    throw new Error(`Herdr doesn't know how to start ${plan.kind}. Add it to programs.json with a "run".`);
  }
  return { argv: [...run, ...plan.extraArgs], task: text };
}

// The pane the app splits for a new agent: the one the panel follows, else the
// first terminal pane in its tab. A mod pane (the panel itself) is never split.
// Returns that pane from panes(), or null.
export function chooseAnchor(loc, panes) {
  const ok = (p) => p && p.terminal != null && !p.mod;
  const list = Array.isArray(panes) ? panes : [];
  const own = loc?.pane ? list.find((p) => p.pane === loc.pane) : null;
  if (ok(own)) return own;
  return (loc?.tab && list.find((p) => ok(p) && p.tab === loc.tab)) || null;
}

// A space, tab or terminal id without its "machine/" prefix: labels on a machine
// use the ids local to it. machineOf gives that prefix, or null for this computer.
export const localId = (id) => (typeof id === "string" && id.includes("/") ? id.slice(id.indexOf("/") + 1) : id);
const machineOf = (id) => (typeof id === "string" && id.includes("/") ? id.slice(0, id.indexOf("/")) : null);

// The terminal a split just opened in tab `tabId`: the one in `after` (terminals())
// whose address isn't in `before`, on the tab's machine, labelled with the tab.
// Null when there is none or more than one: the prompt never goes to a guess.
export function pickNewTerminal(before, after, tabId) {
  if (!tabId) return null;
  const old = new Set(before ?? []), tab = localId(tabId), machine = machineOf(tabId);
  const found = (after ?? []).filter((t) => typeof t?.address === "string" && !old.has(t.address)
    && machineOf(t.address) === machine && t.labels?.["herdr.tab"] === tab);
  return found.length === 1 ? found[0] : null;
}

// What the app says when pickNewTerminal found no terminal for `who`'s new pane.
// No terminal new anywhere: terminal.open opened nothing, most often because
// herdr-core can't find the program on its PATH (Herdr says so in a toast).
// Something new but not exactly one in the tab: the pane may be open.
// Either way the notice keeps `text`, the prompt to send by hand.
export function unpickedNotice(who, text, before, after) {
  const old = new Set(before ?? []);
  const opened = (after ?? []).some((t) => typeof t?.address === "string" && !old.has(t.address));
  if (!opened) return `${who} didn't start in a new pane. Herdr may not find its program: check Herdr's message, or the profile's harness. When ${who} runs, send it: ${text}`;
  return `Started ${who} in a new pane, but can't tell which terminal it is. Send it yourself in the new pane: ${text}`;
}

// The panel's one notice, after `incoming`: { tone, text, url, from }, `from` being
// the launch that said it (null for anything else). An error stays until a newer
// error or a message from its own launch replaces it (a key or a new launch clears
// it), so another launch's progress never hides a prompt that wasn't sent.
export function nextNotice(current, incoming) {
  if (current?.tone === "error" && incoming.tone !== "error" && current.from !== incoming.from) return current;
  return incoming;
}

// Whether a key leaves the notice up: only the progress of a launch, or of a
// prompt still waiting to be sent.
export const keepsNotice = (notice, busy) => Boolean(notice && busy && notice.tone === "info");

// Whether an agent can take its first message: idle only. A blocked one is asking
// something, such as whether you trust the folder, and pasted text would answer it.
export const isReadyToSend = (status) => status === "idle";

const safeName = (n) => typeof n === "string" && /^[\w.-]+$/.test(n) ? n : null;
const join = (...parts) => parts.join("/").replace(/\/+/g, "/");

// How to call `skill` for an agent of `kind` working in `root`: its name, or
// "plugin:name" when Claude has it only from a plugin; null when it isn't found.
// Folders are checked for every kind, since a wrong "not installed" is the worse mistake.
// Devin keeps its own in ~/.config/devin, ~/.config/cognition and a repo's .devin or .cognition.
// `io` reads the agent's machine: { home, read(path) → text | null, dirs(path) → [subfolder paths],
// claudeDir? }. claudeDir is the Claude Code config folder to look in (for mcc, the
// profile's folder that `mcc env` reports); ~/.claude when it isn't given.
export async function findSkill(kind, skill, root, io) {
  const { home } = io, claudeDir = io.claudeDir || join(home, ".claude");
  const read = (p) => Promise.resolve(io.read(p)).catch(() => null);
  const json = async (p) => { try { const t = await read(p); return t == null ? null : JSON.parse(t); } catch { return null; } };
  const has = async (dir) => (await read(join(dir, "SKILL.md"))) != null;

  const folders = [".claude", ".agents", ".codex", ".cognition", `.${kind}`].flatMap((d) => [join(home, d, "skills"), ...(root ? [join(root, d, "skills")] : [])]);
  // Devin keeps its own in ~/.config/devin and ~/.config/cognition, as well as a repo's .devin or .cognition.
  folders.push(...["devin", "cognition"].map((d) => join(home, ".config", d, "skills")));
  if (claudeStyle(kind)) folders.push(join(claudeDir, "skills"));
  if ((await Promise.all(folders.map((f) => has(join(f, skill))))).some(Boolean)) return skill;
  if (!claudeStyle(kind)) return null;

  // Claude plugins: the installed ones (installed_plugins.json) that settings.json
  // doesn't disable, each with <installPath>/skills/<skill>, and synced ones, laid
  // out as plugins/synced/<account>/<plugin>/<skill>. A cached copy alone doesn't count.
  const plugins = join(claudeDir, "plugins");
  const enabled = { ...(await json(join(claudeDir, "settings.json")))?.enabledPlugins };
  if (root) for (const f of ["settings.json", "settings.local.json"]) Object.assign(enabled, (await json(join(root, ".claude", f)))?.enabledPlugins);
  const installed = Object.entries((await json(join(plugins, "installed_plugins.json")))?.plugins ?? {})
    .filter(([key, list]) => enabled[key] !== false && Array.isArray(list))
    .flatMap(([key, list]) => list
      .filter((i) => typeof i?.installPath === "string" && (i.scope !== "project" && i.scope !== "local" || i.projectPath === root))
      .map((i) => [i.installPath, safeName(key.split("@")[0])]));
  const dirs = async (p) => { try { return (await io.dirs(p)) ?? []; } catch { return []; } };
  const synced = (await Promise.all((await dirs(join(plugins, "synced"))).map(dirs))).flat().map((p) => [p, null]);
  for (const [dir, fallback] of [...installed, ...synced]) {
    if (!(await has(join(dir, "skills", skill))) && !(await has(join(dir, skill)))) continue;
    const name = safeName((await json(join(dir, ".claude-plugin", "plugin.json")))?.name) ?? fallback;
    return name ? `${name}:${skill}` : skill;
  }
  return null;
}

// ── Layout ──────────────────────────────────────────────────────────────────

// The path from the layout's root to the block showing `mod`, or null.
export function pathTo(node, mod, trail = []) {
  if (!node || typeof node !== "object") return null;
  const here = [...trail, node];
  if (node.content?.mod === mod) return here;
  for (const child of node.children ?? []) {
    const found = pathTo(child, mod, here);
    if (found) return found;
  }
  return null;
}

// Whether a block on that path is on screen: nothing above it hidden, and each
// stack on the way shows the child that leads to it.
export function shown(path) {
  if (!path) return true;
  return path.every((node, i) => !node.hidden && !(node.type === "stack" && node.active && path[i + 1] && node.active !== path[i + 1].id));
}
