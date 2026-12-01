// The open pull requests and issues of the repo you're in, read with `gh` (GitHub)
// or `glab` (GitLab) on that space's machine: the Herdr app twin of the terminal
// panel (panel.js). It follows the focused pane. Click a row, or select it and
// press enter, to open it in your browser. On GitHub, each row's Resolve or Review
// button starts an agent on it, as the action's agent profile says (⚙ Settings), and
// the header's ☑ Auto-pilot runs one agent on the issues you check. Each pull request
// (or merge request) has a Merge button and each issue a Close button, which act on a
// second press (#51). The rules for rows, forges and agent actions live in
// ./forge.js, the profiles in ./profiles.js (shared with the terminal panel); both
// are shared with the tests.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, InputState, Input } from "gpui-base";
import { spaces, panes, terminals, focused, exec, hc, theme, layout, window, run, home, appHome, checking, readTextFile, writeTextFile, knownAgents, nextCommand } from "herdr";
import {
  LIMIT, IDD, ago, firstLine, clean, ACTIONS, readRepo, refreshGate, actionFor, promptFor, findSkill, cantRun, tabStart, chooseAnchor, pickNewTerminal, unpickedNotice,
  isReadyToSend, nextNotice, keepsNotice, pathTo, shown, isNumber, mergeGuard, MERGE_MODES, parseMergeMode, deleteBranch, localCleanup, mergedNotice, askingHint,
  AUTOPILOT, checkedNumbers, pruneChecked, issueList, paneLabel, leftAutopilot, autopilotTooLong, paneFor,
  STATUS, STATUS_URL, STATUS_TIMEOUT, statusState, onGitHubCom, statusDue, listHints, autopilotHints, KEYMAP, HELP_TITLES,
} from "./forge.js";
import {
  HARNESSES, HARNESS_NAMES, THINKING, ACTION_KEYS, PROMPT_KEYS, DEFAULT_PROFILE, validateProfile, validateArgs, buildLaunch, buildCheck, listsModel, storePath, emptyStore,
  parseStore, serializeStore, upsertProfile, removeProfile, assignProfile, parseMccEnv, parseMccUsage, importedProfile,
  PROMPT_TOKEN, PROMPT_LIST_TOKEN, PROMPT_LABELS, PROMPT_MAX, LABEL_FIELDS, LABEL_MAX, DEFAULT_LABELS, validatePrompt, setPrompt, resolvePrompt, setLabel, resolveLabel,
  profileChoices, findChoice, parseRefresh, nextRefresh, refreshDue, refreshNotice, hintRoom,
  PLUGIN_VERSION, COMMIT_ARGS, parseCommit, versionLine,
  takesModel, isCustomModel, modelChoices, modelKeep, stepChoice, addCustomModel, removeCustomModel,
} from "./profiles.js";

const MOD = "herdr-github";
const icon = (name) => `mods/${MOD}/${name}.svg`;

// What OpenCode does with a thinking level, in the profiles module's words.
const OPENCODE_NOTE = buildLaunch({ id: "x", name: "x", harness: "opencode", thinking: "high" }, "x").warnings[0];
// An imported profile's mcc profile comes first, in place of the harness it implies.
const describe = (p) => [p.mccProfile ? `mcc profile ${p.mccProfile}` : HARNESS_NAMES[p.harness], p.model, p.thinking && `thinking ${p.thinking}`, p.args?.length && `args ${p.args.join(" ")}`].filter(Boolean).join(" · ");
const parent = (file) => file.slice(0, file.lastIndexOf("/"));
// The profile form's fields, in the order ↑ and ↓ move through them; the others are
// choices, which ← and → step through. Args is the profile's own launch
// arguments as one line, its words split on spaces.
const FORM_FIELDS = ["name", "id", "harness", "model", "thinking", "args"];
const TEXT_FIELDS = ["name", "id", "args"];
// How the profiles module names each field at the start of its reasons ("Model: …"),
// so each reason shows under its own field.
const FIELD_WORDS = { name: "Name", id: "Id", harness: "Harness", model: "Model", thinking: "Thinking", args: "Args", mccProfile: "Mcc profile" };
// What an action, or Auto-pilot, sends with no custom prompt, as Claude Code takes it.
const DEFAULT_PROMPTS = {
  ...Object.fromEntries(Object.values(ACTIONS).map((a) => [a.key, `/${a.skill} ${PROMPT_TOKEN}`])),
  autopilot: `/${AUTOPILOT.skill} --issues ${PROMPT_LIST_TOKEN}`,
};
// Settings' tabs: the profiles, each button's label and prompt, and what a merge does.
const TABS = ["Profiles", "Buttons", "Merging"];
// What a Merge press says when the repo allows no merge method gh can use (#51).
const noMerge = (ref) => `Can't merge ${ref}: the repo allows no squash, merge commit or rebase, or gh didn't say which.`;
// How long a new agent may take to be ready for its prompt, such as while it asks
// whether you trust the folder, as in the terminal panel. Clicks aren't held meanwhile.
const ANSWER_MS = 300000;
// How long Test and the import from mcc wait for each command they run.
const TEST_MS = 15000;
// The fields Test checks: the name, id and args don't change what it can check.
const TESTED = ["harness", "mccProfile", "model", "thinking"];
// How often the timer looks whether the lists are due for a refresh (#44): the
// shortest interval is 30 s, so a refresh is at most this late.
const TICK_MS = 5000;
// Below this panel width the header leaves out its interval button, so the title and
// the other buttons keep their room; t and the interval command still change it.
const INTERVAL_MIN_W = 340;
// From this width the header's ☑ names Auto-pilot, and GitHub's status says its word.
const WIDE_W = 430;
// The widest the header's ☑ grows there: the default "☑ Auto-pilot" fits whole.
const AUTOPILOT_MAX_W = 120;
// The harnesses Herdr has no agent kind for, run as their own command: whether their
// program is there is checked first, so a missing one says so. OpenCode only with a model.
const COMMANDS = { vibe: "vibe", devin: "devin", opencode: "opencode" };
const commandOf = (p) => (p.harness === "opencode" && !p.model ? null : COMMANDS[p.harness] ?? null);
// A command's output on one line, without its colors or any other control character.
const oneLine = (text) => {
  const line = clean(firstLine(String(text ?? "").replace(/\x1b\[[0-?]*[ -\/]*[@-~]/g, ""))).trim();
  return line.length > 160 ? `${line.slice(0, 159)}…` : line;
};

// Where the panel looks: the focused terminal's folder and machine. While the
// panel itself (or another mod pane) has the keyboard, it keeps the last one.
function locate(last) {
  const f = focused();
  if (!f) return last;
  const space = spaces().find((s) => s.id === f.space) ?? spaces().find((s) => s.active);
  const pane = f.pane ? panes().find((p) => p.pane === f.pane) : null;
  if (pane?.mod || (!f.pane && !f.terminal)) return last ?? (space ? { cwd: space.folder, on: space.machine ?? null, space: space.id, tab: f.tab, pane: null } : null);
  const on = !f.pane && f.terminal?.includes("/") ? f.terminal.split("/")[0] : space?.machine ?? null;
  return { cwd: pane?.cwd || f.cwd || space?.folder || null, on, space: space?.id ?? f.space, tab: pane?.tab ?? f.tab, pane: pane?.pane ?? null };
}
const keyOf = (loc) => JSON.stringify([loc?.cwd ?? null, loc?.on ?? null]);

// Herdr's GPUI has no line clamp: cut the text to about `lines` lines of `width` px
// at `size` px, ending in "…". Returns the text and how many lines it takes.
function clamp(text, lines, width, size) {
  const per = Math.max(10, Math.floor(width / (size * 0.58)) - 3), max = per * lines;
  let out = text;
  if (text.length > max) {
    const cut = text.slice(0, max - 1), space = cut.lastIndexOf(" ");
    out = (space > max * 0.7 ? cut.slice(0, space) : cut).trimEnd() + "…";
  }
  return { text: out, lines: Math.max(1, Math.min(lines, Math.ceil(out.length / per))) };
}

// About how wide a row's button is: its padding and border, and its 11.5 px text at
// about 0.58 of the text size per character, as clamp reckons.
const chipWidth = (label) => 18 + Math.ceil(label.length * 11.5 * 0.58);

const TITLE_LH = 18, BODY_LH = 16, META_H = 16, PAD = 7, GAP = 4, ACT_H = 24;
// The profile menu: its title line, and a 24 px line per profile, 2 px apart, in a
// box with 4 px of padding and a 1 px border.
const MENU_TITLE_H = 16, MENU_ITEM_H = 24;
const menuHeight = (n) => 2 + 8 + MENU_TITLE_H + n * (MENU_ITEM_H + 2);
// The commit this mod's code was loaded from, for Settings (#49): looked up by the
// first copy of the view, once per load, so a copy opened after a git pull that the
// app hasn't reloaded still shows the commit of the code it runs.
let commitLookup = null;

export default class GitHub extends View {
  init(_props, cx) {
    Object.assign(this, { prs: [], issues: [], errors: {}, repo: null, forge: null, root: null, host: null, error: null, loading: false, fetched: false, fetchedAt: 0, context: null });
    this.view = localStorage.getItem("view") === "issues" ? "issues" : "prs";
    // How often the lists refresh on their own, or "manual" (#44), kept as the view is.
    this.every = parseRefresh(localStorage.getItem("refresh"));
    this.sel = { prs: 0, issues: 0 };
    this.notice = null;
    this.acting = false;
    // Launches so far, to tell whose notice is whose, and prompts still to be sent.
    this.launches = 0;
    this.delivering = 0;
    // The profile menu of a Resolve, Review or Start press, while it's open: { view,
    // number, key, entries, sel, anchor, autopilot?, count? }, anchor being "row"
    // (under that row's button, when it was pressed) or "header" (under the header,
    // for a, Start and the commands: the selected row may be scrolled out of view,
    // and the header never is).
    this.menu = null;
    // A Merge or Close press that only asked (#51): { kind, number, root, head, mark },
    // kind "merge" or "close", the item whose button now reads Confirm merge or
    // Confirm close, the repo it's in, a pull request's head commit as the list showed
    // it then, and how its number is shown (#12, !12); null otherwise.
    this.confirm = null;
    // The merge or close under way: { root, number }, whose button reads Merging #N…
    // or Closing #N… until the CLI has answered; null otherwise.
    this.merging = null;
    this.closing = null;
    // The pull requests merged and the issues closed here, kept out of a refresh that began before (#51).
    this.merges = mergeGuard();
    this.closes = mergeGuard();
    // Auto-pilot mode: on while the issue rows show checkboxes, and the numbers
    // (never the row indices) of the issues checked for Start.
    this.autopilot = { on: false, checked: new Set() };
    // The key list ? opens: a KEYMAP table's name while it shows, else null.
    this.help = null;
    // Your labels for the Resolve, Review and Auto-pilot buttons, as last read.
    this.labels = {};
    // GitHub's status: { state, at }, a STATUS key and when it was read; null
    // until the first read. It's the site's, not the repo's, so a refresh keeps it.
    this.status = null;
    this.statusing = false;
    // Settings (⚙): null while the rows show.
    this.settings = null;
    // Each action's custom prompt as last read, for the buttons' tooltips.
    this.prompts = { resolve: null, review: null, autopilot: null };
    this.forges = new Map();
    this.gate = refreshGate();
    this.loc = locate(null);
    this.handle = cx.focus_handle();
    // The profile form's text fields, made once and refilled for each profile.
    this.inputFocus = null;
    this.inputs = {};
    for (const [key, placeholder] of [["name", "My profile"], ["id", "my-profile"], ["args", "none, e.g. --dangerously-skip-permissions"]]) {
      const input = InputState.new({ placeholder });
      input.on("change", (_e, cx) => {
        const st = this.settings;
        if (st?.form) { st.form[key] = input.value(); st.error = null; if (st.fieldErrors) delete st.fieldErrors[key]; }
        cx.notify();
      });
      input.on("submit", (_e, cx) => this.saveForm(cx));
      input.on("focus", (_e, cx) => {
        this.inputFocus = key;
        if (this.settings?.form) this.settings.field = FORM_FIELDS.indexOf(key);
        cx.notify();
      });
      input.on("blur", (_e, cx) => { if (this.inputFocus === key) this.inputFocus = null; cx.notify(); });
      this.inputs[key] = input;
    }
    // A model of your own for the form's harness (#54): Add, or enter, adds it to the
    // harness's choices and chooses it. Focused, it is "add-model".
    this.modelInput = InputState.new({ placeholder: "Add a model, e.g. provider/model" });
    this.modelInput.on("change", (_e, cx) => { if (this.settings) this.settings.error = null; cx.notify(); });
    this.modelInput.on("submit", (_e, cx) => this.addOwnModel(cx));
    this.modelInput.on("focus", (_e, cx) => {
      this.inputFocus = "add-model";
      if (this.settings?.form) this.settings.field = FORM_FIELDS.indexOf("model");
      cx.notify();
    });
    this.modelInput.on("blur", (_e, cx) => { if (this.inputFocus === "add-model") this.inputFocus = null; cx.notify(); });
    // Each button's label and prompt, on Settings' Buttons tab: made once, filled
    // from the store whenever the view reads it. Focused, one is "label-resolve",
    // "prompt-autopilot" and so on. Enter in either saves both, in one write.
    this.labelInputs = {};
    this.promptInputs = {};
    for (const action of PROMPT_KEYS) {
      for (const [kind, boxes, placeholder] of [["label", this.labelInputs, `default: ${DEFAULT_LABELS[action]}`], ["prompt", this.promptInputs, `default: ${DEFAULT_PROMPTS[action]}`]]) {
        const input = InputState.new({ placeholder }), name = `${kind}-${action}`;
        input.on("change", (_e, cx) => { const errs = this.settings?.buttonErrors?.[action]; if (errs) errs[kind] = null; cx.notify(); });
        input.on("submit", (_e, cx) => this.saveButton(action, cx));
        input.on("focus", (_e, cx) => { this.inputFocus = name; cx.notify(); });
        input.on("blur", (_e, cx) => { if (this.inputFocus === name) this.inputFocus = null; cx.notify(); });
        boxes[action] = input;
      }
    }
    cx.spawn(async (cx) => { await this.readStore(); cx.notify(); });
    // The commit this mod was built from, for Settings (#49): read in its
    // own folder on this computer. undefined until then, null when it can't be told,
    // as in a copy with no .git of its own.
    this.commit = undefined;
    commitLookup ??= exec("git", COMMIT_ARGS, { cwd: `${appHome()}/mods/${MOD}`, timeout: 5000 }).then((r) => parseCommit(r, `mods/${MOD}/`), () => null);
    cx.spawn(async (cx) => { this.commit = await commitLookup; cx.notify(); });
    // The timer's refresh, when the lists are due at the chosen interval; never in manual.
    cx.timer.every(TICK_MS, (cx) => { if (this.visible() && refreshDue(this.every, this.fetchedAt, Date.now())) this.refresh(cx); });
    // GitHub's status, at most once a minute while the panel shows a github.com repo.
    cx.timer.every(TICK_MS, (cx) => this.pollStatus(cx));
    // keys.json can send "herdr-github:<command>": focus, refresh, interval, resolve,
    // review, act, autopilot, settings.
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        // A command, like a key, takes back a Merge or Close press that only asked (#51).
        this.cancelMerge(cx);
        if (c === "focus") this.handle.focus();
        else if (c === "refresh") this.refresh(cx, false, true);
        else if (c === "interval") this.cycleRefresh(cx);
        else if (c === "resolve" || c === "review" || c === "act") { this.handle.focus(); this.act(cx, this.view, this.sel[this.view], "header"); }
        else if (c === "autopilot") { this.handle.focus(); if (!this.settings) this.toggleAutopilot(cx); }
        else if (c === "settings") { if (this.settings) this.closeSettings(cx); else { this.handle.focus(); this.openSettings(cx); } }
        cx.notify();
      }
    });
  }

  // This copy's block in the shown layout; null when it's a pane or an overlay.
  block() { return pathTo(layout(), MOD); }
  // Fetch only while the panel is on screen: a hidden copy keeps running.
  visible() { return shown(this.block()); }

  items(view = this.view) { return view === "prs" ? this.prs : this.issues; }
  selected() { return this.items()[this.sel[this.view]] ?? null; }
  // The text on an action's (or Auto-pilot's) button: your label, else its name.
  labelOf(key) { return this.labels[key] ?? DEFAULT_LABELS[key]; }
  // The Resolve or Review of a row, with your label: on GitHub only.
  actionAt(view, item) {
    const a = actionFor(this.forge, view, item);
    return a ? { ...a, label: this.labelOf(a.key) } : null;
  }
  action() { return this.actionAt(this.view, this.selected()); }
  // Whether a pull request has a Merge button, and an issue a Close button: on any forge that can.
  mergeable(item) { return Boolean(this.forge?.mergeArgs && isNumber(item?.number)); }
  closable(item) { return Boolean(this.forge?.closeArgs && isNumber(item?.number)); }
  // The merge mode, from this app's own storage: anything but "keep" deletes.
  mergeMode() { return parseMergeMode(localStorage.getItem("merge")); }

  // From render, cx.notify() isn't allowed: render reads the new state right after.
  // force: the refresh button, r or the refresh command, which replace a running
  // refresh once it has had its grace (#42, #45). A new folder replaces it at once:
  // the old one's answer isn't wanted.
  refresh(cx, fromRender = false, force = false) {
    const loc = this.loc, context = keyOf(loc), moved = context !== this.context;
    // A refresh that never ends (a cancelled task's promise stays pending) would
    // otherwise keep the spinner on and stop every later one, for good.
    const n = this.gate.begin(Date.now(), { press: force, moved });
    if (n === null) return;
    // Numbered for the guards: a pull request merged, or an issue closed, after this
    // began stays out of its answer (#51).
    const began = this.merges.begin(), closeBegan = this.closes.begin();
    if (moved) {
      // The issues checked for Auto-pilot were the old repo's.
      this.dropAutopilot();
      // A Merge or Close press that asked was for the old folder's repo: taken back (#51).
      // Not by cancelMerge: from render, cx.notify() isn't allowed.
      Object.assign(this, { context, prs: [], issues: [], errors: {}, repo: null, root: null, host: null, forge: null, error: null, fetched: false, sel: { prs: 0, issues: 0 }, confirm: null });
    }
    this.fetchedAt = Date.now();
    if (!loc?.cwd) {
      this.gate.end(n);
      Object.assign(this, { loading: false, error: "No folder" });
      if (!fromRender) cx.notify();
      return;
    }
    const { cwd, on } = loc;
    const current = () => this.gate.current(n) && keyOf(this.loc) === context;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        // The buttons' labels too, which Settings, or the terminal panel, may have changed.
        this.readStore().catch(() => null);
        const found = await readRepo({ cwd, on, exec: (cmd, args, opts) => exec(cmd, args, { ...opts, on }), forges: this.forges, current });
        if (!found || !current()) return;
        if (found.fetched) {
          found.prs = this.merges.filter(found.prs, found.root, began);
          found.issues = this.closes.filter(found.issues, found.root, closeBegan);
        } else if (this.autopilot.on && this.forge?.id === "github" && found.host && found.host === this.host) {
          // The repo can't be read now (offline, a rate limit): Auto-pilot's mode and
          // checks outlast it, as this is still the repo they were checked on.
          Object.assign(found, { forge: this.forge, repo: this.repo });
        }
        Object.assign(this, found);
        if (found.fetched) for (const v of ["prs", "issues"]) this.sel[v] = Math.min(this.sel[v], Math.max(0, this[v].length - 1));
        this.pollStatus(cx);
      } finally {
        // Only this panel's latest refresh stops the spinner.
        if (this.gate.end(n)) this.loading = false;
        cx.notify();
      }
    });
    if (!fromRender) cx.notify();
  }

  // GitHub's status: read when the panel shows a github.com repo and there's
  // none yet, or it's a minute old. Anything but a clear answer in STATUS_TIMEOUT is
  // unknown. Never while herdr-app check loads the mod.
  pollStatus(cx) {
    if (checking() || this.statusing || this.settings || !this.visible() || !onGitHubCom(this.host, this.repo?.url) || !statusDue(this.status, Date.now())) return;
    this.statusing = true;
    cx.spawn(async (cx) => {
      let state = "unknown";
      try {
        const answer = await Promise.race([this.readStatus().catch(() => null), cx.sleep(STATUS_TIMEOUT).then(() => null)]);
        if (answer) state = statusState(answer);
      } catch {}
      this.status = { state, at: Date.now() };
      this.statusing = false;
      cx.notify();
    });
  }

  // githubstatus.com's answer, parsed, or null: with the app's fetch, else (none, or
  // one that can't reach it) with curl on this computer.
  async readStatus() {
    if (typeof fetch === "function") {
      try {
        const r = await fetch(STATUS_URL);
        return r.ok ? await r.json() : null;
      } catch {}
    }
    const r = await exec("curl", ["-fsS", "--max-time", String(STATUS_TIMEOUT / 1000), STATUS_URL], { timeout: STATUS_TIMEOUT + 2000 });
    return r.code === 0 ? JSON.parse(r.stdout) : null;
  }

  // Runs on this computer, so the browser is yours even for a space on another machine.
  openUrl(url, cx) {
    if (!url) return;
    this.notice = null;
    const p = window()?.platform;
    const [cmd, args] = p === "windows" ? ["cmd", ["/c", "start", "", url]] : [p === "macos" ? "open" : "xdg-open", [url]];
    cx.spawn(async (cx) => {
      let reason = null;
      try { const r = await exec(cmd, args); if (r.code !== 0) reason = firstLine(r.stderr) || `${cmd} exited ${r.code}`; }
      catch (e) { reason = `${cmd} not found: ${e?.message ?? e}`; }
      if (reason) { this.say("error", `Can't open it: ${reason}`, url); cx.notify(); }
    });
    cx.notify();
  }

  say(tone, text, url = null, from = null) { this.notice = nextNotice(this.notice, { tone, text, url, from }); }

  pick(view, cx) {
    this.view = view;
    localStorage.setItem("view", view);
    // Another list leaves Auto-pilot, saying how many were unchecked.
    if (view !== "issues") this.dropAutopilot();
    cx.notify();
  }

  // t, the header's interval button or the interval command: the next refresh
  // interval, or manual (#44), kept for the next time the panel opens.
  cycleRefresh(cx) {
    this.every = nextRefresh(this.every);
    localStorage.setItem("refresh", this.every);
    this.say("ok", refreshNotice(this.every));
    cx.notify();
  }

  move(by, cx) {
    const items = this.items();
    if (!items.length) return;
    this.sel[this.view] = Math.max(0, Math.min(items.length - 1, this.sel[this.view] + by));
    cx.notify();
  }

  // ── Auto-pilot ──────────────────────────────────────────────────────
  // The header's ☑ (or p, or the autopilot command) turns the issue rows into
  // checkboxes; Start runs one agent on every issue checked, in the list's order,
  // with the profile Resolve would start. On GitHub's issues only.

  autopilotOffered() { return this.view === "issues" && this.forge?.id === "github"; }

  // Whether the mode is on. Every look at it keeps it true to the list: off where it
  // isn't offered (the pull requests, another forge, another repo), and an issue gone
  // from the list no longer checked. A failed fetch says nothing of what is open, so
  // what is checked stays checked until a fetch answers.
  autopilotOn() {
    const ap = this.autopilot;
    if (!ap.on) return false;
    if (!this.autopilotOffered()) { this.dropAutopilot(); return false; }
    if (!this.error && !this.errors?.issues) pruneChecked(ap.checked, this.issues);
    return true;
  }

  // Out of the mode, nothing checked.
  leaveAutopilot() {
    this.autopilot.on = false;
    this.autopilot.checked.clear();
  }

  // Out of the mode without you asking (another list or repo): said when that
  // unchecked anything, so a stray tab doesn't lose a selection unseen.
  dropAutopilot() {
    const n = this.autopilot.on ? this.autopilot.checked.size : 0;
    this.leaveAutopilot();
    const text = leftAutopilot(this.labelOf("autopilot"), n);
    if (text) this.say("info", text);
  }

  // The checked issues' numbers, in the list's order; none while the repo can't be read.
  checked() { return this.autopilotOn() && !this.error ? checkedNumbers(this.issues, this.autopilot.checked) : []; }

  // ☑, p and the command: into the mode, with nothing checked, or out of it.
  toggleAutopilot(cx) {
    this.cancelMerge(cx);
    if (this.autopilotOn()) this.leaveAutopilot();
    else if (this.autopilotOffered() && !this.menu) this.autopilot.on = true;
    cx.notify();
  }

  // A row's checkbox, by the row's number: a click on the row, space or x.
  toggleCheck(index, cx) {
    const item = this.issues[index];
    if (!this.autopilotOn() || !item || !isNumber(item.number)) return;
    this.sel.issues = index;
    const { checked } = this.autopilot;
    if (checked.has(item.number)) checked.delete(item.number); else checked.add(item.number);
    cx.notify();
  }

  autopilotAction(numbers) { return { ...AUTOPILOT, label: this.labelOf("autopilot"), profiles: this.labelOf("resolve"), numbers }; }

  // Start, or enter in the mode: nothing while no issue is checked. With only the
  // default profile it starts at once; with more, the profile menu opens under the
  // header, and the one chosen starts. One launch, or one menu, at a time.
  startAutopilot(cx) {
    this.cancelMerge(cx);
    const numbers = this.checked();
    if (!numbers.length || this.acting || this.menu) return;
    this.acting = true;
    cx.spawn(async (cx) => {
      try {
        const { store } = await this.readStore();
        const { entries, sel } = profileChoices(store, "resolve");
        if (entries.length === 1) return await this.start(this.autopilotAction(numbers), entries[0], resolvePrompt(store, "autopilot"), cx);
        this.menu = { view: "issues", autopilot: true, count: numbers.length, key: "autopilot", entries, sel, anchor: "header" };
      } catch (e) { this.say("error", `Can't start an agent: ${e?.message ?? e}`); }
      finally { this.acting = false; cx.notify(); }
    });
    cx.notify();
  }

  // A launch, and an Auto-pilot that started leaves the mode, nothing checked.
  async start(action, profile, template, cx) {
    const started = await this.launch(action, profile, template, cx);
    if (started && action.numbers) this.leaveAutopilot();
  }

  // A row's Resolve or Review button, the a key and the commands, for the selected
  // row: a new pane to the right of the one you're in, in the same tab (as Cmd+D
  // splits), runs the agent of the action's profile in the repo's folder, with the
  // skill and the number as its first message. With only the default profile it
  // starts at once; with more, a menu of them opens (`anchor`: "row", under the
  // button pressed, or "header", under the header), and the one you choose starts.
  // One launch, or one menu, at a time until its pane is open; the prompt is sent
  // after that.
  act(cx, view = this.view, index = this.sel[view], anchor = "row") {
    // Its button stops the press, so the panel's own doesn't take back a Merge press that asked (#51).
    this.cancelMerge(cx);
    const action = this.actionAt(view, this.items(view)[index]);
    if (!action || this.acting || this.menu) return;
    // In Auto-pilot mode the issue rows are checkboxes: no Resolve.
    if (view === "issues" && this.autopilotOn()) return;
    this.sel[view] = index;
    // Busy while the store is read, so a second press opens no second menu.
    this.acting = true;
    cx.spawn(async (cx) => {
      try {
        // The store is read on every press: the terminal panel may have changed it.
        const { store } = await this.readStore();
        const { entries, sel } = profileChoices(store, action.key);
        if (entries.length === 1) return await this.start(action, entries[0], resolvePrompt(store, action.key), cx);
        this.menu = { view, number: action.number, key: action.key, entries, sel, anchor };
      } catch (e) { this.say("error", `Can't start an agent: ${e?.message ?? e}`); }
      finally { this.acting = false; cx.notify(); }
    });
    cx.notify();
  }

  // The menu's entry `i`, chosen: the store is read again, so a profile deleted since
  // the menu opened, or a row gone in a refresh, starts nothing and says why. The
  // action's custom prompt goes with whichever profile it is.
  startChoice(i, cx) {
    const m = this.menu;
    if (!m || this.acting) return;
    this.menu = null;
    this.acting = true;
    cx.spawn(async (cx) => {
      try {
        const { store } = await this.readStore();
        const chosen = m.entries[i], profile = chosen ? findChoice(store, chosen.id) : null;
        // Auto-pilot's: the issues checked now, so one closed meanwhile isn't sent.
        if (m.autopilot) {
          const numbers = this.checked();
          if (!numbers.length) return this.say("error", "None of the checked issues is in the list any more, so nothing started.");
          if (!profile) return this.say("error", `The profile ${chosen?.name ?? ""} isn't there any more, so nothing started: press Start to choose another.`);
          return await this.start(this.autopilotAction(numbers), profile, resolvePrompt(store, "autopilot"), cx);
        }
        const action = this.actionAt(m.view, this.items(m.view).find((x) => x.number === m.number));
        if (!action) return this.say("error", `The ${ACTIONS[m.view].noun} #${m.number} isn't in the list any more, so nothing started.`);
        if (!profile) return this.say("error", `The profile ${chosen?.name ?? ""} isn't there any more, so nothing started: press a or ${action.label} to choose another.`);
        await this.start(action, profile, resolvePrompt(store, m.key), cx);
      } catch (e) { this.say("error", `Can't start an agent: ${e?.message ?? e}`); }
      finally { this.acting = false; cx.notify(); }
    });
    cx.notify();
  }

  // ── Merging and closing (#51) ─────────────────────────────────────────────
  // A pull request's (or merge request's) Merge button, and an issue's Close button.
  // The first press only asks: the button reads Confirm merge #N or Confirm close #N,
  // and the key hints' line says pressing it again, or y, acts. A second press on
  // that button acts on that item, found again by its number, so only that one is
  // ever merged or closed, and only in the repo the first press was in. Any other
  // key, command or click takes the question back.
  pressMerge(cx, number) {
    if (this.acting || this.menu) return;
    const index = this.prs.findIndex((p) => p.number === number);
    if (index < 0 || !this.mergeable(this.prs[index])) return;
    this.sel.prs = index;
    const armed = this.armedFor(number);
    if (armed) {
      this.confirm = null;
      // The head the first press saw: a push since then makes the forge refuse.
      return this.merge(cx, number, armed.head);
    }
    const method = this.forge.mergeMethod(this.repo);
    if (!method) {
      this.confirm = null;
      // Pressing it is seen as reading the last notice, as a launch is.
      this.notice = null;
      this.say("error", noMerge(`${this.forge.mark}${number}`));
    } else {
      // The first press leaves the notice as it is: a notice shown, gone or changed
      // would change the list's height under the button, and the second press would
      // land elsewhere. The key hints' line, always there and as tall, asks instead.
      this.confirm = { kind: "merge", number, root: this.root, head: this.prs[index].head ?? null, mark: this.forge.mark };
    }
    cx.notify();
  }

  pressClose(cx, number) {
    if (this.acting || this.menu) return;
    const index = this.issues.findIndex((i) => i.number === number);
    if (index < 0 || !this.closable(this.issues[index])) return;
    this.sel.issues = index;
    if (this.closeArmedFor(number)) {
      this.confirm = null;
      return this.closeIssue(cx, number);
    }
    // As with Merge, the first press leaves the notice alone: the key hints ask.
    this.confirm = { kind: "close", number, root: this.root, head: null, mark: "#" };
    cx.notify();
  }

  // The Merge (or Close) press that asked about `number`, in the repo on screen;
  // null when there's none. A press in another repo never counts here, and an issue
  // and a pull request can have the same number.
  armedFor(number) { return this.confirm?.kind === "merge" && this.confirm.number === number && this.confirm.root === this.root ? this.confirm : null; }
  closeArmedFor(number) { return this.confirm?.kind === "close" && this.confirm.number === number && this.confirm.root === this.root ? this.confirm : null; }

  // Takes back a press that only asked.
  cancelMerge(cx) {
    if (!this.confirm) return;
    this.confirm = null;
    cx.notify();
  }

  // The second press: the forge's CLI on the repo's machine (`gh pr merge` by the
  // method the repo allows, `glab mr merge` by the project's), only while the head is
  // `head`, the commit the list showed at the first press. Then the forge is asked
  // what became of it: only a merged one leaves the list, one waiting for its checks
  // or a merge queue says so and stays. In the merge mode that deletes, its
  // branch is deleted on GitHub and the checkout tidied with git, as the terminal
  // panel does. It holds this.acting as a launch does, so its progress stays up and
  // nothing else starts meanwhile; the button reads Merging #N… until it's done.
  merge(cx, number, head) {
    const forge = this.forge, repo = this.repo, pr = this.prs.find((p) => p.number === number), root = this.root, on = this.loc?.on ?? null;
    const ref = `${forge?.mark ?? "#"}${number}`;
    // Pressing it is seen as reading the last notice: its own progress shows.
    this.notice = null;
    if (!pr || !forge?.mergeArgs || !root) { this.say("error", `The ${forge?.pr ?? "pull request"} ${ref} isn't in the list any more, so nothing was merged.`); return cx.notify(); }
    if (!forge.mergeMethod(repo)) { this.say("error", noMerge(ref)); return cx.notify(); }
    // The merge mode, read now, and the same for the merge and its branch.
    const mode = this.mergeMode(), listed = { ...pr, head };
    const args = forge.mergeArgs(number, repo, head, mode);
    this.acting = true;
    this.merging = { root, number };
    this.say("info", `Merging ${ref}…`);
    const sh = (a) => exec(forge.cli, a, { cwd: root, on }).catch((e) => ({ code: -1, stdout: "", stderr: cantRun(forge.cli, e) }));
    cx.spawn(async (cx) => {
      let done = false;
      try {
        const r = await sh(args);
        if (r.code !== 0) return this.say("error", `Can't merge ${ref}: ${firstLine(r.stderr) || firstLine(r.stdout) || `${forge.cli} exited ${r.code}`}`);
        done = true;
        // A merge the CLI accepted can still be waiting: for checks (auto-merge) or in a
        // merge queue. Only a pull request the forge says is merged leaves the list.
        const view = await sh(forge.viewArgs(number));
        this.merging = null;
        let merged = null;
        if (view.code === 0) try { merged = forge.merged(JSON.parse(view.stdout)); } catch {}
        if (merged === true) {
          // Out of the list now, and out of a refresh that was already running.
          this.merges.add(root, number);
          if (this.root === root) {
            this.prs = this.prs.filter((p) => p.number !== number);
            this.sel.prs = Math.min(this.sel.prs, Math.max(0, this.prs.length - 1));
          }
          if (mode === "delete") {
            const branch = await deleteBranch(forge, sh, ref, repo, listed, (text) => { this.say("info", text); cx.notify(); });
            this.say("info", `${branch[1]}; tidying the checkout…`); cx.notify();
            // git asks no password: one a remote would ask for fails instead.
            const git = (a) => exec("env", ["GIT_TERMINAL_PROMPT=0", "git", ...a], { cwd: root, on, timeout: 60000 });
            const [tone, text] = mergedNotice(branch, await localCleanup(git, repo, listed));
            this.say(tone, text);
          } else this.say("ok", `Merged ${ref}`);
        } else if (merged === false) this.say("ok", `${ref} will merge when its checks pass or the queue reaches it`);
        else this.say("ok", `Merge sent for ${ref}; refreshing to see its state`);
      } catch (e) { this.say("error", `Can't merge ${ref}: ${e?.message ?? e}`); }
      finally {
        this.acting = false;
        this.merging = null;
        if (done) this.refresh(cx, false, true);
        cx.notify();
      }
    });
    cx.notify();
  }

  // The second Close press: `gh issue close` (`glab issue close`) on the repo's machine,
  // by the issue's number alone. The button reads Closing #N… until the CLI answers.
  closeIssue(cx, number) {
    const forge = this.forge, root = this.root, on = this.loc?.on ?? null, ref = `#${number}`;
    this.notice = null;
    if (!this.issues.some((i) => i.number === number) || !forge?.closeArgs || !root) { this.say("error", `The issue ${ref} isn't in the list any more, so nothing was closed.`); return cx.notify(); }
    const args = forge.closeArgs(number);
    this.acting = true;
    this.closing = { root, number };
    this.say("info", `Closing ${ref}…`);
    cx.spawn(async (cx) => {
      let closed = false;
      try {
        let r;
        try { r = await exec(forge.cli, args, { cwd: root, on }); }
        catch (e) { return this.say("error", `Can't close ${ref}: ${cantRun(forge.cli, e)}`); }
        if (r.code !== 0) return this.say("error", `Can't close ${ref}: ${firstLine(r.stderr) || firstLine(r.stdout) || `${forge.cli} exited ${r.code}`}`);
        // Out of the list now, and out of a refresh that was already running.
        this.closes.add(root, number);
        if (this.root === root) {
          this.issues = this.issues.filter((i) => i.number !== number);
          this.sel.issues = Math.min(this.sel.issues, Math.max(0, this.issues.length - 1));
          this.autopilot.checked.delete(number);
        }
        this.say("ok", `Closed ${ref}`);
        closed = true;
      } catch (e) { this.say("error", `Can't close ${ref}: ${e?.message ?? e}`); }
      finally {
        this.acting = false;
        this.closing = null;
        if (closed) this.refresh(cx, false, true);
        cx.notify();
      }
    });
    cx.notify();
  }

  // Closes the menu, when it's open: true then. A click anywhere but on one of its
  // profiles does only this.
  closeMenu(cx) {
    if (!this.menu) return false;
    this.menu = null;
    cx.notify();
    return true;
  }

  // Keys while the menu is open: ↑↓ (or k and j) move, stopping at either end; enter
  // starts the one chosen; esc or q closes it; ? lists these keys. It takes
  // every other key too, so esc never reaches the rows' keys, which hide the panel.
  menuKey(k, cx, m2 = {}) {
    const m = this.menu;
    if (k === "?" || (k === "/" && m2.shift)) this.help = "menu";
    else if (k === "up" || k === "k") m.sel = Math.max(0, m.sel - 1);
    else if (k === "down" || k === "j") m.sel = Math.min(m.entries.length - 1, m.sel + 1);
    else if (k === "enter") this.startChoice(m.sel, cx);
    else if (k === "escape" || k === "q") this.menu = null;
    cx.notify();
  }

  // The home folder on machine `on` (this computer's for null), or null when it can't be read.
  async machineHome(on) {
    if (!on) return home();
    const r = await exec("printenv", ["HOME"], { on }).catch(() => null);
    return r?.code === 0 && r.stdout.trim() ? r.stdout.trim() : null;
  }

  // `profile` and `template` are what the store held when the action was chosen:
  // the profile to start, and its custom prompt, or null for the IDD skill's. `action`
  // has a `number`, or for Auto-pilot the checked issues' `numbers`. Resolves
  // true once the agent's pane is open, so Start can leave the mode.
  async launch(action, profile, template, cx) {
    const what = action.numbers ? issueList(action.numbers) : `${action.noun} #${action.number}`, verb = action.verb ?? action.key;
    const again = action.button ?? action.label, forWhat = action.profiles ?? action.label;
    const loc = this.loc, root = this.root, on = loc?.on ?? null;
    const id = ++this.launches, say = (tone, text, url = null) => this.say(tone, text, url, id);
    // Starting one is seen as reading the last notice: its own progress shows.
    this.notice = null;
    if (!root) return say("error", "No repository to work in");
    if (!chooseAnchor(loc, panes())) return say("error", `No pane to split. Click a pane, then ${again} again.`);
    // Checked before anything runs: an unchecked profile never reaches a command line.
    const invalid = validateProfile(profile);
    if (invalid.length) throw new Error(`Invalid profile: ${invalid.join("; ")}`);
    const harness = profile.harness, name = HARNESS_NAMES[harness];
    // So is a custom prompt, with the number in it. It is sent as written, so it
    // needs no skill: nothing looks for one. Auto-pilot's grows with each issue
    // checked, so one that only fits with fewer says so.
    const custom = template === null ? null : promptFor(harness, null, action, template);
    const bad = custom === null ? [] : validatePrompt(custom);
    const long = bad.length && action.numbers ? autopilotTooLong(custom, action.numbers, PROMPT_LABELS.autopilot, PROMPT_MAX) : null;
    if (long) throw new Error(long);
    if (bad.length) throw new Error(`Invalid prompt: ${bad.join("; ")}`);
    say("info", `Getting ${name} ready to ${verb} ${what}…`); cx.notify();

    // Where the skills are: only the IDD skill's prompt needs them.
    let base = home(), io = null;
    if (custom === null) {
      base = await this.machineHome(on);
      if (!base) return say("error", `Can't find your home folder on ${on}`);
      io = {
        home: base,
        read: (p) => readTextFile(p, { on }),
        dirs: async (p) => {
          const r = await exec("ls", ["-1", "-p", p], { on });
          return r.code === 0 ? r.stdout.split("\n").filter((l) => l.endsWith("/")).map((l) => `${p}/${l.slice(0, -1)}`) : [];
        },
      };
    }
    if (harness === "mcc") {
      // The Claude Code profile `mcc run` would start in this repo, and its folder: its
      // skills and plugins are the ones that count. For a profile imported from mcc
      //, the one it pins with --profile. With a custom prompt it is run only to
      // find out that mcc is there.
      let env;
      try { env = await exec("mcc", ["env", "-q", "--shell", "bash", ...(profile.mccProfile ? [profile.mccProfile] : [])], { cwd: root, on, timeout: 10000 }); }
      catch (e) {
        const why = cantRun("mcc", e);
        if (why !== "mcc isn't installed") return say("error", why);
        return say("error", `mcc isn't on your PATH${on ? ` on ${on}` : ""}: click ⚙ to pick another profile for ${forWhat}, or install mcc.`);
      }
      // An imported profile's mcc profile renamed or deleted in mcc since: the skills aren't what is missing.
      if (profile.mccProfile && env.code !== 0) {
        return say("error", `mcc can't find the mcc profile ${profile.mccProfile} (${firstLine(env.stderr) || `exit ${env.code}`}): click ⚙ to import it again, or to pick another profile for ${forWhat}.`);
      }
      if (io) {
        io.claudeDir = env.code === 0 ? parseMccEnv(env.stdout, base) : null;
        if (!io.claudeDir) {
          const why = env.code === 0 ? "mcc env didn't name a Claude Code folder" : `mcc env failed: ${firstLine(env.stderr) || `exit ${env.code}`}`;
          return say("error", `The ${action.skill} skill isn't found for mcc (${why}). Install the skills from:`, IDD);
        }
      }
    }
    const bin = commandOf(profile);
    if (bin) {
      // Herdr has no agent kind for Mistral Vibe, Devin, or OpenCode with a model, so
      // nothing else checks that it's there: a missing one would only show as a failed
      // command in the new pane.
      try { await exec(bin, ["--version"], { cwd: root, on, timeout: 10000 }); }
      catch (e) {
        const why = cantRun(bin, e);
        if (why !== `${bin} isn't installed`) return say("error", why);
        return say("error", `${name} (${bin}) isn't on your PATH${on ? ` on ${on}` : ""}: click ⚙ to pick another profile for ${forWhat}, or install it.`);
      }
    }
    let text = custom;
    if (text === null) {
      const skill = await findSkill(harness, action.skill, root, io);
      if (!skill) return say("error", `The ${action.skill} skill isn't installed for ${name}. Install the skills from:`, IDD);
      text = promptFor(harness, skill, action);
    }
    const plan = buildLaunch(profile, text);
    const note = plan.warnings.length ? ` (${plan.warnings.join("; ")})` : "";

    // mcc, Mistral Vibe, Devin and OpenCode with a model run as their own command; any
    // other agent as programs.json says to start it.
    let known = null;
    if (plan.mode === "agent") {
      known = (await knownAgents({ on }).catch(() => [])).find((k) => k.key === plan.kind) ?? null;
      if (known?.installed === false) return say("error", `${known.name ?? name} isn't installed${on ? ` on ${on}` : ""}: click ⚙ to pick another profile for ${forWhat}, or install it.`);
    }
    const start = tabStart(plan, known?.run, text);
    // Checked again: the pane may have closed while the profile was read.
    const anchor = chooseAnchor(loc, panes());
    if (!anchor) return say("error", `No pane to split. Click a pane, then ${again} again.`);
    say("info", `Starting ${name} to ${verb} ${what}…`); cx.notify();
    // The new pane is the terminal that wasn't there before, in the anchor's tab.
    const before = terminals().map((t) => t.address);
    run("pane.focus", { pane: anchor.pane });
    run("terminal.open", { argv: start.argv, folder: root, place: "right" });
    let terminal = null;
    for (let i = 0; i < 8 && !terminal; i++) {
      await cx.sleep(250);
      terminal = pickNewTerminal(before, terminals(), anchor.tab);
    }
    // Its pane is named as the terminal panel names it: resolve-12, autopilot-12-15.
    // A pane that can't be told apart keeps the name Herdr gives it.
    const pane = terminal ? paneFor(terminal, panes(), anchor.tab) : null;
    if (pane) { try { run("pane.rename", { pane: pane.pane, name: paneLabel(action) }); } catch {} }
    // The app doesn't say when mcc is ready: it may first ask about a usage limit.
    if (plan.mode === "command" && harness === "mcc") {
      say("info", `Opened mcc in a new pane to ${verb} ${what}. If mcc asks something first, such as about a usage limit, answer it there; Claude Code then works on: ${text}`);
      return true;
    }
    // Nor when Mistral Vibe, Devin or OpenCode is: it takes the prompt on its command
    // line, after any question it asks first, such as whether you trust the folder.
    if (plan.mode === "command") {
      say("info", `Opened ${name} in a new pane to ${verb} ${what}. If it asks something first, such as whether you trust the folder, answer it there; it then works on: ${text}${note}`);
      return true;
    }
    const who = known?.name ?? name;
    if (!terminal) return say("error", unpickedNotice(who, text, before, terminals()));
    // The pane is open: another launch can start now, while this one waits to send.
    this.delivering++;
    cx.spawn(async (cx) => {
      try { await this.deliver(who, terminal.address, start.task, note, say, cx); }
      catch (e) { say("error", `${who} started, but the prompt wasn't sent (${e?.message ?? e}). Send it yourself in the new pane: ${start.task}`); }
      finally { this.delivering--; cx.notify(); }
    });
    return true;
  }

  // Sends a new agent its first message once it is idle twice in a row: not while
  // it starts, nor while it asks something, such as whether you trust the folder.
  async deliver(who, address, task, note, say, cx) {
    say("info", `Started ${who} in a new pane. Its prompt goes once it is ready: ${task}`); cx.notify();
    const until = Date.now() + ANSWER_MS;
    let ready = 0;
    while (ready < 2) {
      if (Date.now() > until) return say("error", `${who} isn't ready in the new pane. When it is, send it: ${task}`);
      await cx.sleep(500);
      const t = terminals().find((x) => x.address === address);
      if (!t) return say("error", `${who} closed in the new pane before it got its prompt: ${task}`);
      ready = isReadyToSend(t.status) ? ready + 1 : 0;
    }
    // --if idle: nothing is typed if the agent started working or asking meanwhile.
    const sent = await hc(["send", "--if", "idle", address, task]);
    if (sent.code !== 0) return say("error", `Started ${who} in a new pane, but ${firstLine(sent.stderr).replace(/\.$/, "") || `hc send exited ${sent.code}`}. Send it yourself in the new pane: ${task}`);
    say("ok", `Started ${who} in a new pane: ${task}${note}`);
  }

  // The profile store, read again on every use: the terminal panel may have changed
  // it. A file that can't be read is read only, so it's never overwritten.
  async readStore() {
    const file = storePath(home());
    let text = null, failed = null;
    try { text = await readTextFile(file); } catch (e) { failed = e?.message ?? String(e); }
    const parsed = parseStore(text);
    if (failed) { parsed.warnings.unshift(`Can't read ${file}: ${failed}`); parsed.readOnly = true; }
    this.keep(parsed.store);
    return { file, text: text ?? null, ...parsed };
  }

  // The buttons' labels and prompts from a store just read or saved, for the next renders.
  keep(store) {
    this.prompts = { ...store.prompts };
    this.labels = Object.fromEntries(PROMPT_KEYS.map((a) => [a, resolveLabel(store, a)]));
  }

  // A Resolve or Review button's tooltip: what it sends, and where that is set.
  actTip(action) {
    return this.prompts[action.key]
      ? `Start an agent in a new pane with your ${PROMPT_LABELS[action.key]}, in place of the ${action.skill} skill (profile and prompt: ⚙ Settings)`
      : `Start an agent in a new pane with the ${action.skill} skill (its profile: ⚙ Settings)`;
  }

  // ── Settings ──────────────────────────────────────────────────────────────
  // ⚙ (or s): three tabs. Profiles: the agent profiles, which one Resolve and Review
  // start, a form to add or change one, and + Import from mcc when mcc runs on the
  // space's machine. Buttons: each button's label and the prompt it sends.
  // Merging: what a merge does with the branch. The store is read when the view
  // opens, and written only while the file still holds what was read.

  openSettings(cx) {
    this.menu = null;
    this.help = null;
    // In the form, `modelFrom` is the edited profile's harness and model, null for a new
    // one. `mcc` says whether mcc runs on the space's machine: undefined until known.
    const st = { mode: "list", tab: 0, sel: 0, field: 0, confirm: null, form: null, modelFrom: null, picker: null, error: null, info: null, fieldErrors: {}, buttonErrors: {}, saving: false, loading: true, file: null, text: null, store: emptyStore(), warnings: [], readOnly: true, mcc: undefined };
    this.settings = st;
    const on = this.loc?.on ?? null;
    cx.spawn(async (cx) => {
      Object.assign(st, await this.readStore(), { loading: false });
      if (this.settings === st) this.seedButtons();
      cx.notify();
    });
    cx.spawn(async (cx) => {
      const r = await exec("mcc", ["--version"], { on, timeout: TEST_MS }).catch(() => null);
      st.mcc = r?.code === 0;
      cx.notify();
    });
    cx.notify();
  }

  closeSettings(cx) {
    this.settings = null;
    this.handle.focus();
    cx.notify();
  }

  // Esc and Cancel: from the form, the import or a delete question back to the list,
  // from the list back to the rows.
  settingsBack(cx) {
    const st = this.settings;
    if (!st) return;
    if (st.mode === "list" && !st.confirm) return this.closeSettings(cx);
    Object.assign(st, { mode: "list", form: null, modelFrom: null, picker: null, confirm: null, error: null, fieldErrors: {} });
    this.handle.focus();
    cx.notify();
  }

  // A tab's click, or its key: 1-3, tab and shift-tab.
  switchTab(i, cx) {
    const st = this.settings;
    if (!st || st.mode !== "list") return;
    Object.assign(st, { tab: (i + TABS.length) % TABS.length, confirm: null, error: null, info: null });
    if (this.inputFocus) { this.inputFocus = null; this.handle.focus(); }
    cx.notify();
  }

  // A reason from the profiles module, split by field: in the form, each field's own
  // shows under that field ("Model: …"), and only the rest in the status lines.
  splitErrors(message) {
    const fieldErrors = {}, rest = [];
    for (const part of String(message).split("; ")) {
      const key = Object.keys(FIELD_WORDS).find((k) => part.startsWith(`${FIELD_WORDS[k]}:`));
      if (key) fieldErrors[key] = fieldErrors[key] ? `${fieldErrors[key]}; ${part}` : part;
      else rest.push(part);
    }
    return { fieldErrors, error: rest.length ? rest.join("; ") : null };
  }

  // Runs a change to the store and saves it. writeTextFile writes only while the file
  // holds what was read: a change made meanwhile, in the terminal panel say, isn't
  // overwritten, and the view reads the file again. `fn` builds the new store from
  // the one it is handed, so whatever the view doesn't show (labels, prompts, models,
  // args, imported profiles) is kept as it is.
  change(fn, info, cx, after = null) {
    const st = this.settings;
    if (!st || st.saving || st.loading) return;
    let next;
    try {
      if (st.readOnly) throw new Error(`Not saved: ${st.warnings[0] ?? "the profiles file is read only"}`);
      next = fn(st.store);
    } catch (e) {
      const message = e?.message ?? String(e);
      if (st.mode === "edit") { const why = this.splitErrors(message); Object.assign(st, { error: why.error, fieldErrors: { ...st.fieldErrors, ...why.fieldErrors }, info: null }); }
      else Object.assign(st, { error: message, info: null });
      return cx.notify();
    }
    const text = serializeStore(next);
    st.saving = true;
    cx.spawn(async (cx) => {
      try {
        if (st.text === null) await exec("mkdir", ["-p", parent(st.file)]).catch(() => null);
        await writeTextFile(st.file, text, st.text);
        Object.assign(st, { store: next, text, error: null, info });
        // The buttons' labels and tooltips say what is sent now.
        this.keep(next);
        if (after) after();
      } catch (e) {
        const now = await this.readStore();
        if (now.text !== st.text) {
          Object.assign(st, now, { error: "The profiles changed elsewhere and were read again: make your change again", info: null });
          if (this.settings === st) this.seedButtons();
        }
        else Object.assign(st, { error: `Can't save ${st.file}: ${e?.message ?? e}`, info: null });
      } finally { st.saving = false; cx.notify(); }
    });
    cx.notify();
  }

  // The form, for profile `p` or a new one. An imported profile's mcc profile
  // has no field: it is kept as it is, until the harness changes.
  editProfile(p, cx) {
    const st = this.settings;
    st.form = { prev: p?.id ?? null, name: p?.name ?? "", id: p?.id ?? "", harness: p?.harness ?? "mcc", mccProfile: p?.mccProfile ?? "", model: p?.model ?? "", thinking: p?.thinking ?? "", args: (p?.args ?? []).join(" "), testing: false, tested: null };
    const values = { ...st.form };
    for (const key of TEXT_FIELDS) this.inputs[key].set_value(values[key]);
    this.modelInput.set_value("");
    Object.assign(st.form, { name: values.name, id: values.id, args: values.args });
    Object.assign(st, { mode: "edit", field: 0, confirm: null, error: null, info: null, fieldErrors: {}, modelFrom: p ? { harness: p.harness, model: p.model ?? "" } : null });
    // The field exists only once the form is drawn: focus it again after that, as
    // Herdr's own mods do, unless you've clicked into a field meanwhile.
    this.inputs.name.focus();
    const form = st.form;
    cx.timer.after(600, () => { if (form && this.settings?.form === form && this.inputFocus === null) this.inputs.name.focus(); });
    cx.notify();
  }

  saveForm(cx) {
    const st = this.settings, f = st?.form;
    if (!f) return;
    // Args are split on spaces; with none, the profile has none and starts as before.
    const args = f.args.split(/\s+/).filter(Boolean);
    const bad = args.length ? validateArgs(args) : [];
    if (bad.length) { Object.assign(st, { fieldErrors: { ...st.fieldErrors, args: bad.join("; ") }, error: null, info: null }); return cx.notify(); }
    const profile = { id: f.id.trim(), name: f.name.trim(), harness: f.harness, mccProfile: f.mccProfile, model: f.model.trim(), thinking: f.thinking, ...(args.length ? { args } : {}) };
    st.fieldErrors = {};
    this.change((store) => upsertProfile(store, profile, f.prev), `Saved ${profile.name}`, cx, () => {
      if (st.form !== f) return;
      Object.assign(st, { mode: "list", form: null, tab: 0 });
      st.sel = Math.max(0, this.entries().findIndex((p) => p.id === profile.id));
      this.handle.focus();
    });
  }

  // What the form's Model offers (#54): the harness's models, yours, and the edited
  // profile's own while the form has its harness, so one in neither list shows.
  modelValues(f) {
    const st = this.settings;
    return modelChoices(f.harness, st.store, modelKeep(st.modelFrom, f.harness));
  }

  // A harness, model or thinking level: only the values the profile can take. A
  // model or level the new harness doesn't take goes back to its default, and only
  // mcc run starts an mcc profile: another harness leaves it behind.
  pickChoice(key, value, cx) {
    const st = this.settings, f = st?.form;
    if (!f) return;
    f[key] = value;
    st.field = FORM_FIELDS.indexOf(key);
    if (f.harness !== "mcc") f.mccProfile = "";
    if (!this.modelValues(f).includes(f.model)) f.model = "";
    if (!["", ...THINKING[f.harness]].includes(f.thinking)) f.thinking = "";
    st.error = null;
    delete st.fieldErrors[key];
    this.dropStaleTest();
    cx.notify();
  }

  // The add box's Add, or enter in it: a model of your own for the form's harness,
  // chosen once it's saved. Focus leaves the box for Model, as in the terminal, so
  // the next enter saves the profile. The rest of the form stays as it is.
  addOwnModel(cx) {
    const st = this.settings, f = st?.form;
    if (!f) return;
    const m = this.modelInput.value().trim(), harness = f.harness;
    this.change((s) => addCustomModel(s, harness, m), `Added ${m} to ${HARNESS_NAMES[harness]}'s models`, cx, () => {
      this.modelInput.set_value("");
      if (st.form === f && f.harness === harness) f.model = m;
      if (this.settings === st && st.form === f && this.inputFocus === "add-model") {
        this.inputFocus = null;
        this.handle.focus();
      }
    });
  }

  // Remove, or - on Model: the chosen model of yours, gone from the harness's choices;
  // the form goes back to the harness default. Profiles that use it keep it.
  removeOwnModel(cx) {
    const st = this.settings, f = st?.form;
    if (!f) return;
    const m = f.model, harness = f.harness;
    this.change((s) => removeCustomModel(s, harness, m), `Removed ${m} from ${HARNESS_NAMES[harness]}'s models`, cx, () => {
      // The edited profile's own model stays chosen, so saving keeps it; any other
      // goes back to the harness default.
      if (st.form === f && f.harness === harness && f.model === m && m !== modelKeep(st.modelFrom, harness)) f.model = "";
    });
  }

  // ── Test ──
  // The form's Test: checks that the profile as the form holds it can start, with the
  // commands buildCheck names (none of them given a prompt, so no agent works on
  // anything), each in the repo's folder on the space's machine with a 15 s timeout,
  // and says what it found. It saves nothing. The result is dropped if the form closed
  // or its harness, model or thinking changed meanwhile.
  testForm(cx) {
    const st = this.settings, form = st?.form;
    if (!form || st.mode !== "edit" || form.testing) return;
    const profile = Object.fromEntries(TESTED.map((k) => [k, form[k]]));
    const shownAs = HARNESS_NAMES[profile.harness] ?? profile.harness;
    let check;
    try { check = buildCheck(profile); } catch (e) {
      const why = this.splitErrors(e?.message ?? e);
      st.fieldErrors = { ...st.fieldErrors, ...why.fieldErrors };
      this.testSays(st, profile, { error: `Test failed: ${why.error ?? "see the reason under the field"}` });
      return cx.notify();
    }
    for (const k of TESTED) delete st.fieldErrors[k];
    form.testing = `Testing ${shownAs}…`;
    Object.assign(st, { info: null, error: null });
    const on = this.loc?.on ?? null, cwd = this.root ?? undefined;
    // An imported profile's account is its own mcc profile, not the repo's.
    const account = profile.mccProfile ? `the mcc profile ${profile.mccProfile}` : null;
    cx.spawn(async (cx) => {
      let version = "", failed = null;
      try {
        const base = (await this.machineHome(on)) ?? "/";
        for (const step of check.steps) {
          const command = [check.bin, ...step.args].join(" ");
          let r;
          try { r = await exec(check.bin, step.args, { cwd, on, timeout: TEST_MS }); }
          catch (e) {
            const why = cantRun(check.bin, e);
            failed = why === `${check.bin} isn't installed` ? `${check.bin} isn't on your PATH${on ? ` on ${on}` : ""}. Install ${shownAs}, or choose another harness` : `\`${command}\` failed: ${why}`;
            break;
          }
          const said = oneLine(r.stderr) || oneLine(r.stdout);
          if (r.code !== 0) { failed = `\`${command}\` failed: ${said || `exit ${r.code}`}`; break; }
          if (step.kind === "version") version = (oneLine(r.stdout) || oneLine(r.stderr)).slice(0, 80);
          if (step.kind === "account" && !parseMccEnv(r.stdout, base)) {
            failed = `\`${command}\` didn't name ${account ? `the Claude Code folder of ${account}` : "the Claude Code account mcc would use in this repo"}`;
            break;
          }
          if (step.kind === "models" && !listsModel(profile.harness, r.stdout, profile.model)) {
            failed = `${shownAs} doesn't list the model ${profile.model}: \`${command}\` lists the ones it can start`;
            break;
          }
        }
      } catch (e) { failed = e?.message ?? String(e); }
      form.testing = false;
      if (this.settings !== st || st.form !== form) return cx.notify();
      if (TESTED.every((k) => form[k] === profile[k])) {
        const found = [`${check.bin} runs${version ? ` (${version})` : ""}`];
        if (profile.harness === "mcc") found.push(account ? `mcc finds ${account}` : "mcc finds the Claude Code account for this repo");
        if (check.modelChecked) found.push(`it lists the model ${profile.model}`);
        // Test doesn't run the profile's own launch arguments: the agent reads them as it starts.
        const later = [profile.model && !check.modelChecked && "model", profile.thinking && "thinking level", form.args.trim() && "args"].filter(Boolean);
        const named = later.length > 1 ? `${later.slice(0, -1).join(", ")} and ${later.at(-1)}` : later[0];
        const unchecked = later.length ? ` Its ${named} ${later.length > 1 || named === "args" ? "are" : "is"} checked only when it starts.` : "";
        if (failed) this.testSays(st, profile, { error: `Test failed: ${failed}` });
        else this.testSays(st, profile, { info: `Test passed: ${found.join(", and ")}. Nothing was saved.${unchecked}` });
      }
      cx.notify();
    });
    cx.notify();
  }

  // Shows what Test found for `profile`, and keeps it on the form with that profile,
  // so it can be taken back when those fields change.
  testSays(st, profile, said) {
    Object.assign(st, { info: null, error: null }, said);
    st.form.tested = { ...profile, said: said.info ?? said.error };
  }

  // A shown Test result is about the harness, model and thinking it tested: once the
  // form holds others, it goes. Any other message stays.
  dropStaleTest() {
    const st = this.settings, form = st?.form, was = form?.tested;
    if (!was || TESTED.every((k) => form[k] === was[k])) return;
    if (st.info === was.said) st.info = null;
    if (st.error === was.said) st.error = null;
    form.tested = null;
  }

  // The profiles in the list, the default first, with the selection kept inside
  // it: a delete, or the file read again, can leave it past the end.
  entries() {
    const st = this.settings, list = [DEFAULT_PROFILE, ...st.store.profiles];
    st.sel = Math.max(0, Math.min(st.sel ?? 0, list.length - 1));
    return list;
  }

  deleteProfile(p, cx) {
    const st = this.settings;
    this.change((s) => removeProfile(s, p.id), `Deleted ${p.name}`, cx, () => { st.confirm = null; if (this.settings === st) this.entries(); });
  }

  assignTo(action, p, cx) {
    const st = this.settings;
    if ((st.store.assign[action] ?? DEFAULT_PROFILE.id) === p.id) { Object.assign(st, { error: null, info: `${this.labelOf(action)} already starts ${p.name}` }); return cx.notify(); }
    this.change((s) => assignProfile(s, action, p.id), `${this.labelOf(action)} now starts ${p.name}`, cx);
  }

  // ── Buttons ──
  // Each button's boxes, filled with what the store holds: empty for the default.
  seedButtons() {
    const st = this.settings;
    for (const action of PROMPT_KEYS) {
      this.labelInputs[action].set_value(resolveLabel(st.store, action) ?? "");
      this.promptInputs[action].set_value(resolvePrompt(st.store, action) ?? "");
    }
    st.buttonErrors = {};
  }

  // A button's Save, or enter in one of its boxes: each box changed from what is saved
  // is checked against the store, so each reason shows under its own box and nothing
  // is written while either is refused; then both go in one write. Empty goes back to
  // the button's own name, or the default prompt.
  saveButton(action, cx) {
    const st = this.settings;
    if (!st || st.mode !== "list" || st.loading) return;
    const name = DEFAULT_LABELS[action];
    const typed = { label: this.labelInputs[action].value().trim(), prompt: this.promptInputs[action].value().trim() };
    const fields = [
      { key: "label", set: setLabel, saved: resolveLabel },
      { key: "prompt", set: setPrompt, saved: resolvePrompt },
    ];
    const changed = fields.filter((f) => typed[f.key] !== (f.saved(st.store, action) ?? ""));
    if (!changed.length) { Object.assign(st, { error: null, info: `The ${name} button is as saved` }); return cx.notify(); }
    const errors = {};
    for (const f of changed) { try { f.set(st.store, action, typed[f.key]); } catch (e) { errors[f.key] = e?.message ?? String(e); } }
    st.buttonErrors = { ...st.buttonErrors, [action]: errors };
    if (Object.keys(errors).length) { st.info = null; return cx.notify(); }
    // The action by the label it will have, as Settings names it once saved.
    const called = (changed.some((f) => f.key === "label") ? typed.label : this.labelOf(action)) || name;
    const said = changed.map((f) => f.key === "label"
      ? (typed.label ? `The ${name} button now reads ${typed.label}` : `The ${name} button reads ${name} again`)
      : (typed.prompt ? `${called} now sends: ${typed.prompt}` : `${called} now sends the default: ${DEFAULT_PROMPTS[action]}`));
    this.change((s) => changed.reduce((store, f) => f.set(store, action, typed[f.key]), s), said.join("; "), cx, () => {
      if (this.settings !== st) return;
      this.labelInputs[action].set_value(resolveLabel(st.store, action) ?? "");
      this.promptInputs[action].set_value(resolvePrompt(st.store, action) ?? "");
    });
  }

  // A box's Use default: empties it, and saves the button with the other box as it is.
  useDefault(action, kind, cx) {
    (kind === "label" ? this.labelInputs : this.promptInputs)[action].set_value("");
    this.saveButton(action, cx);
  }

  // ── Merging ──
  setMergeMode(mode, cx) {
    const st = this.settings;
    const next = mode === "keep" ? "keep" : "delete";
    localStorage.setItem("merge", next);
    if (st) Object.assign(st, { error: null, info: next === "keep" ? "Merging a pull request now keeps its branch" : "Merging a pull request now deletes its branch" });
    cx.notify();
  }

  // ── Importing mcc profiles ──
  // + Import, or i: mcc's Claude Code profiles on the space's machine, listed by
  // `mcc usage --json-v2`, to mark one or several and import them. Its answer is
  // dropped if the picker closed meanwhile.
  openImport(cx) {
    const st = this.settings;
    if (!st || st.loading || !st.mcc) return;
    const picker = { loading: true, list: [], sel: 0, marked: new Set(), importing: null }, on = this.loc?.on ?? null;
    Object.assign(st, { mode: "import", picker, confirm: null, error: null, info: null });
    cx.spawn(async (cx) => {
      const r = await exec("mcc", ["usage", "--json-v2"], { on, timeout: TEST_MS }).catch((e) => ({ code: -1, stdout: "", stderr: cantRun("mcc", e) }));
      if (this.settings !== st || st.picker !== picker) return;
      picker.loading = false;
      try {
        if (r.code !== 0) throw new Error(`\`mcc usage --json-v2\` failed: ${oneLine(r.stderr) || `exit ${r.code}`}`);
        picker.list = parseMccUsage(r.stdout);
        if (!picker.list.length) st.info = "mcc has no Claude Code profile to import";
      } catch (e) { st.error = `Can't list mcc's profiles: ${e?.message ?? e}`; }
      cx.notify();
    });
    cx.notify();
  }

  // The profile here that starts mcc profile `name`, if one does.
  importedAs(name) { return this.settings.store.profiles.find((p) => p.mccProfile === name) ?? null; }

  // The picker's Import, or enter: the marked mcc profiles, or with none marked the
  // selected one, become profiles here that start them with `mcc run --profile`, each
  // with the model and thinking level of its settings.json, in the folder that
  // `mcc env <name>` names. One imported already isn't imported twice; all go in one write.
  importSelected(cx) {
    const st = this.settings, picker = st?.picker, chosen = picker?.list[picker.sel];
    if (!chosen || picker.importing) return;
    const names = picker.marked.size ? picker.list.filter((m) => picker.marked.has(m.name)).map((m) => m.name) : [chosen.name];
    const have = this.importedAs(chosen.name);
    if (!picker.marked.size && have) { Object.assign(st, { error: `${chosen.name} is imported already, as ${have.name}: edit that profile instead`, info: null }); return cx.notify(); }
    Object.assign(st, { error: null, info: null });
    const on = this.loc?.on ?? null;
    cx.spawn(async (cx) => {
      const found = [], failed = [];
      const base = await this.machineHome(on);
      // One at a time, so the progress says which; nothing is saved until all answered.
      for (const [i, name] of names.entries()) {
        picker.importing = `Importing ${name} from mcc…${names.length > 1 ? ` (${i + 1} of ${names.length})` : ""}`;
        cx.notify();
        const r = await exec("mcc", ["env", "-q", "--shell", "bash", name], { on, timeout: TEST_MS }).catch((e) => ({ code: -1, stdout: "", stderr: cantRun("mcc", e) }));
        if (this.settings !== st || st.picker !== picker) return;
        const dir = r.code === 0 ? parseMccEnv(r.stdout, base) : null;
        if (!dir) { failed.push(`${name}: ${r.code === 0 ? "mcc env didn't name its Claude Code folder" : `mcc env failed: ${oneLine(r.stderr) || `exit ${r.code}`}`}`); continue; }
        let settings = null;
        try { const text = await readTextFile(`${dir}/settings.json`, { on }); settings = text ? JSON.parse(text) : null; } catch { settings = null; }
        found.push([name, settings]);
      }
      picker.importing = null;
      if (this.settings !== st || st.picker !== picker) return;
      // Each against the store as it grows, so ids taken earlier in the batch aren't
      // reused; built again from the store the write is handed.
      const build = (s, why = null) => {
        let store = s;
        const made = [];
        for (const [name, settings] of found) {
          if (store.profiles.some((p) => p.mccProfile === name)) continue;
          try {
            const profile = importedProfile(name, settings, store);
            store = upsertProfile(store, profile);
            made.push(profile);
          } catch (e) { why?.push(`${name}: ${e?.message ?? e}`); }
        }
        return { store, made };
      };
      const dry = build(st.store, failed);
      const why = failed.length ? `Can't import ${failed.join("; ")}` : null;
      if (!dry.made.length) { Object.assign(st, { error: why ?? "Nothing new to import", info: null }); return cx.notify(); }
      const info = dry.made.length === 1 ? `Imported ${dry.made[0].mccProfile} as ${dry.made[0].name}: ${describe(dry.made[0])}`
        : `Imported ${dry.made.length} profiles from mcc: ${dry.made.map((p) => p.mccProfile).join(", ")}`;
      this.change((s) => build(s).store, info, cx, () => {
        for (const p of dry.made) picker.marked.delete(p.mccProfile);
        // With some failed, the picker stays, those still marked, and says why.
        if (why) { st.error = why; return; }
        if (this.settings !== st || st.picker !== picker) return;
        Object.assign(st, { mode: "list", picker: null, tab: 0 });
        st.sel = Math.max(0, this.entries().findIndex((p) => p.id === dry.made[0].id));
      });
      cx.notify();
    });
    cx.notify();
  }

  // A row's click, space or Mark: marks the mcc profile to import with the others
  // marked, or unmarks it. One imported already can't be marked.
  toggleMark(i, cx) {
    const st = this.settings, picker = st.picker, m = picker?.list[i];
    if (!m || picker.importing) return;
    picker.sel = i;
    const have = this.importedAs(m.name);
    if (have) Object.assign(st, { error: `${m.name} is imported already, as ${have.name}: edit that profile instead`, info: null });
    else {
      if (!picker.marked.delete(m.name)) picker.marked.add(m.name);
      Object.assign(st, { error: null, info: null });
    }
    cx.notify();
  }

  // a, or Mark all: every mcc profile not imported yet, or none when they all are marked.
  markAll(cx) {
    const st = this.settings, picker = st.picker;
    if (!picker || picker.importing) return;
    const free = picker.list.filter((m) => !this.importedAs(m.name)).map((m) => m.name);
    picker.marked = new Set(free.every((n) => picker.marked.has(n)) ? [] : free);
    Object.assign(st, { error: null, info: null });
    cx.notify();
  }

  // ↑ and ↓ in the form: the next field, its text box focused, or a choice.
  moveField(by, cx) {
    const st = this.settings;
    st.field = (st.field + by + FORM_FIELDS.length) % FORM_FIELDS.length;
    const key = FORM_FIELDS[st.field];
    if (TEXT_FIELDS.includes(key)) this.inputs[key].focus(); else this.handle.focus();
    cx.notify();
  }

  // ← and → (or space) on a choice: the previous or next value it can take.
  stepChoice(by, cx) {
    const f = this.settings.form, key = FORM_FIELDS[this.settings.field];
    if (TEXT_FIELDS.includes(key)) return false;
    const values = key === "harness" ? HARNESSES : key === "model" ? this.modelValues(f) : ["", ...THINKING[f.harness]];
    if (values.length < 2) return true;
    this.pickChoice(key, stepChoice(values, f[key], by), cx);
    return true;
  }

  // Keys in Settings, as in the terminal panel; true when one was used. What you type
  // into a text box stays there: q or j in a model name doesn't close or move
  // anything. Esc goes back: out of a text box, from the form, the import or a delete
  // question to the list, from the list to the rows.
  settingsKey(k, m, cx) {
    const st = this.settings, typing = this.inputFocus !== null, help = k === "?" || (k === "/" && m.shift);
    // Esc in a text box leaves the box: the add-model box back to Model, a button's box back to its tab.
    if (k === "escape" && typing && (st.mode !== "edit" || this.inputFocus === "add-model")) {
      this.inputFocus = null;
      this.handle.focus();
      cx.notify();
      return true;
    }
    if (k === "escape") { this.settingsBack(cx); return true; }
    if (st.mode === "edit") {
      if (k === "up" || k === "down") { this.moveField(k === "up" ? -1 : 1, cx); return true; }
      if (typing) return false;
      if (k === "left" || k === "right" || k === "space") return this.stepChoice(k === "left" ? -1 : 1, cx);
      // On Model, + goes to the add box and - removes the chosen model of yours.
      if (FORM_FIELDS[st.field] === "model" && takesModel(st.form.harness)) {
        if (k === "+" || (k === "=" && m.shift)) { this.modelInput.focus(); cx.notify(); return true; }
        if (k === "-" && !m.shift) { this.removeOwnModel(cx); return true; }
      }
      if (k === "enter") { this.saveForm(cx); return true; }
      if (help) { this.help = "form"; cx.notify(); return true; }
      return false;
    }
    if (st.mode === "import") {
      const picker = st.picker;
      if (k === "up" || k === "k") picker.sel = Math.max(0, picker.sel - 1);
      else if (k === "down" || k === "j") picker.sel = Math.max(0, Math.min(picker.list.length - 1, picker.sel + 1));
      else if (k === "space") this.toggleMark(picker.sel, cx);
      else if (k === "a" && !m.shift) this.markAll(cx);
      else if (k === "enter") this.importSelected(cx);
      else if (help) this.help = "import";
      else if (k === "q") this.settingsBack(cx);
      else return false;
      cx.notify();
      return true;
    }
    if (st.loading) return false;
    if (typing) {
      // ↑ and ↓ go from box to box on Buttons; arrows only: j and k are text in a box.
      if (st.tab === 1 && (k === "up" || k === "down")) {
        const order = PROMPT_KEYS.flatMap((a) => [`label-${a}`, `prompt-${a}`]);
        const next = order[order.indexOf(this.inputFocus) + (k === "up" ? -1 : 1)];
        if (next) this.boxOf(next).focus();
        else if (k === "up") { this.inputFocus = null; this.handle.focus(); }
        cx.notify();
        return true;
      }
      // What you type into a box stays there, enter included: it saves the box.
      return false;
    }
    // A delete question: y deletes, any other key keeps the profile.
    if (st.confirm) {
      const list = this.entries(), q = list.find((x) => x.id === st.confirm);
      if (k === "y" && q) this.deleteProfile(q, cx);
      else { st.confirm = null; cx.notify(); }
      return true;
    }
    if (["1", "2", "3"].includes(k)) { this.switchTab(Number(k) - 1, cx); return true; }
    if (k === "tab") { this.switchTab(st.tab + (m.shift ? -1 : 1), cx); return true; }
    if (help) { this.help = "settings"; cx.notify(); return true; }
    if (k === "q" || (k === "s" && !m.shift)) { this.closeSettings(cx); return true; }
    if (k === "n" && !m.shift) { this.editProfile(null, cx); return true; }
    if (k === "i" && !m.shift && st.mcc) { this.openImport(cx); return true; }
    if (st.tab === 1) {
      // From the tab, ↓ or enter goes into the first box.
      if (k === "down" || k === "enter" || k === "j") { this.labelInputs[PROMPT_KEYS[0]].focus(); cx.notify(); return true; }
      return false;
    }
    if (st.tab === 2) {
      if (["left", "right", "space", "enter", "e", "h", "l"].includes(k)) { this.setMergeMode(this.mergeMode() === "keep" ? "delete" : "keep", cx); return true; }
      return false;
    }
    const list = this.entries(), p = list[st.sel], fixed = p.id === DEFAULT_PROFILE.id;
    const upper = (c) => k === c || (k === c.toLowerCase() && m.shift);
    if (k === "up" || k === "k") st.sel = Math.max(0, st.sel - 1);
    else if (k === "down" || k === "j") st.sel = Math.min(list.length - 1, st.sel + 1);
    else if ((k === "e" && !m.shift) || k === "enter") {
      if (fixed) Object.assign(st, { error: "The default profile can't be changed: add your own with n", info: null });
      else this.editProfile(p, cx);
    } else if (k === "d" && !m.shift) {
      if (fixed) Object.assign(st, { error: "The default profile can't be deleted", info: null });
      else Object.assign(st, { confirm: p.id, error: null, info: null });
    } else if (upper("R")) this.assignTo("resolve", p, cx);
    else if (upper("V")) this.assignTo("review", p, cx);
    else return false;
    cx.notify();
    return true;
  }

  // A button's box by its focus name: "label-resolve", "prompt-autopilot".
  boxOf(name) {
    const [kind, action] = name.split("-");
    return (kind === "label" ? this.labelInputs : this.promptInputs)[action];
  }

  onKey(e, cx) {
    const k = e.key, m = e.modifiers ?? {};
    if (m.control || m.alt || m.platform || m.function) return;
    const help = k === "?" || (k === "/" && m.shift);
    // The key list ? opens takes the keys while it shows: ?, esc or q close it.
    if (this.help) {
      if (help || k === "escape" || k === "q") this.help = null;
      cx.stop_propagation();
      cx.notify();
      return;
    }
    // Settings take the keys while they're open, never the rows behind them.
    if (this.settings) {
      if (this.settingsKey(k, m, cx)) cx.stop_propagation();
      return;
    }
    // So does the profile menu.
    if (this.menu) {
      this.menuKey(k, cx, m);
      cx.stop_propagation();
      return;
    }
    // Any key clears a notice, except the progress of a launch, a merge or a prompt not yet sent.
    if (this.notice && !keepsNotice(this.notice, this.acting || this.delivering > 0)) this.notice = null;
    // y answers a Merge or Close press that asked: the second press, from the keyboard.
    if (k === "y" && this.confirm) {
      const c = this.confirm;
      if (c.kind === "close") this.pressClose(cx, c.number); else this.pressMerge(cx, c.number);
      cx.stop_propagation();
      cx.notify();
      return;
    }
    // Any other key takes back a Merge or Close press that only asked (#51); esc and q do only that.
    const asked = Boolean(this.confirm);
    this.cancelMerge(cx);
    // In Auto-pilot mode enter starts, space or x checks, esc, q or p leave it.
    const ap = this.autopilotOn();
    if (asked && (k === "escape" || k === "q")) { /* the question, taken back */ }
    else if (help) this.help = ap ? "autopilot" : "main";
    else if (ap && k === "enter") this.startAutopilot(cx);
    else if (ap && (k === "space" || k === "x")) this.toggleCheck(this.sel.issues, cx);
    else if (ap && (k === "escape" || k === "q" || k === "p")) this.leaveAutopilot();
    else if (k === "up" || k === "k") this.move(-1, cx);
    else if (k === "down" || k === "j") this.move(1, cx);
    else if (k === "pageup") this.move(-5, cx);
    else if (k === "pagedown") this.move(5, cx);
    else if (k === "home" || (k === "g" && !m.shift)) this.move(-Infinity, cx);
    else if (k === "end" || k === "G" || (k === "g" && m.shift)) this.move(Infinity, cx);
    else if (k === "tab" || k === "left" || k === "right" || k === "h" || k === "l") this.pick(this.view === "prs" ? "issues" : "prs", cx);
    else if (k === "1") this.pick("prs", cx);
    else if (k === "2") this.pick("issues", cx);
    else if (k === "enter") this.openUrl(this.selected()?.url, cx);
    else if (k === "o") this.openUrl(this.repo?.url, cx);
    else if (k === "a") this.act(cx, this.view, this.sel[this.view], "header");
    else if (k === "m") { const p = this.view === "prs" ? this.selected() : null; if (p) this.pressMerge(cx, p.number); }
    else if (k === "c") { const i = this.view === "issues" && !ap ? this.selected() : null; if (i) this.pressClose(cx, i.number); }
    else if (k === "p") this.toggleAutopilot(cx);
    else if (k === "s") this.openSettings(cx);
    else if (k === "r") this.refresh(cx, false, true);
    else if (k === "t") this.cycleRefresh(cx);
    else if (k === "escape" || k === "q") {
      const id = this.block()?.at(-1)?.id;
      if (id) run("layout.hide", { id }); else run("pane.go", { direction: "left" });
    } else { cx.notify(); return; }
    cx.stop_propagation();
    cx.notify();
  }

  iconButton(t, id, name, tip, action, on = false) {
    return div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer().text_color(on ? t.foreground : t.dim)
      .when(on, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((e, cx) => { if (!this.closeMenu(cx)) action(e, cx); }).tooltip(tip).child(svg(icon(name)).size(14));
  }

  // A small button: a choice (on when chosen), or an action (primary when it's the main one).
  chip(t, id, label, on, action, primary = false) {
    return div().id(id).h(24).px(8).flex_none().flex().items_center().rounded(6).cursor_pointer().text_size(11.5).border_1()
      .border_color(primary ? t.solid : on ? t.accent : t.border).bg(primary ? t.solid : on ? t.selected : t.background)
      .text_color(primary ? t.solid_foreground : on ? t.foreground : t.muted).hover((s) => (primary ? s.opacity(0.88) : s.bg(t.hover)))
      .on_click(action).child(label);
  }

  segment(t, view, label, count) {
    const on = this.view === view;
    return h_flex().id(`hg-${view}`).flex_1().h(28).gap(6).items_center().justify_center().rounded(7).cursor_pointer().text_size(12)
      .bg(on ? t.selected : t.background).text_color(on ? t.foreground : t.muted).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { if (!this.closeMenu(cx)) this.pick(view, cx); })
      .child(svg(icon(view === "prs" ? "pr" : "issue")).size(13))
      .child(label)
      .when(this.fetched && !this.errors[view], (el) => el.child(div().px(5).rounded(4).bg(t.raised).text_size(10.5).text_color(t.muted).child(String(count))));
  }

  // Title up to 2 lines, description up to 3, then the meta line, and `buttons` lines
  // of the row's buttons: on GitHub its Resolve or Review, a pull request's Merge
  // (on GitLab too) and an issue's Close (#51). 46 px of the panel's width go to its
  // border, the list's and row's padding, and the icon column. With the profile menu
  // open under its button, the row is that much taller.
  layoutRow(item, buttons = 0, menu = null) {
    const width = (this.width ?? 368) - 46;
    const title = clamp(item.title || "", 2, width, 13);
    const body = item.body ? clamp(item.body, 3, width, 11.5) : { text: "No description", lines: 1 };
    return {
      title, body,
      height: PAD * 2 + title.lines * TITLE_LH + GAP + body.lines * BODY_LH + GAP + META_H + buttons * (GAP + ACT_H) + (menu ? GAP + menuHeight(menu.entries.length) : 0) + 2,
    };
  }

  // The profile menu: each profile, the action's own highlighted, and what it starts.
  // A press or click on one stops there, so the row's click doesn't run as well;
  // nor does one on the box around them.
  menuList(t) {
    const m = this.menu;
    const title = m.autopilot ? `${this.labelOf("autopilot")} on ${m.count} issue${m.count === 1 ? "" : "s"} with` : `${this.labelOf(m.key)} #${m.number} with`;
    const hint = (p) => {
      const h = p.id === DEFAULT_PROFILE.id ? "default" : describe(p);
      return h && h !== p.name ? `${p.name} · ${h}` : p.name;
    };
    // It never grows past the pane: a long entry is cut, with "…", and the selected
    // one starts with ▸, not only its color.
    return v_flex().id("hg-menu").flex_none().min_w(0).max_w_full().gap(2).p(4).rounded(8).border_1().border_color(t.border).bg(t.raised)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => cx.stop_propagation())
      .child(div().h(MENU_TITLE_H).px(4).flex().items_center().text_size(11).text_color(t.dim).child(title))
      .children(m.entries.map((p, i) => this.chip(t, `hg-menu-${i}`, div().min_w(0).truncate().child(`${i === m.sel ? "▸ " : ""}${hint(p)}`), i === m.sel, (_e, cx) => {
        cx.stop_propagation();
        this.handle.focus();
        this.startChoice(i, cx);
      }).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).tooltip(describe(p))));
  }

  // A row's button, acting on that row: its press and click stop here, so the row's
  // open-in-the-browser click doesn't run as well. `armed` draws it in red, for a
  // press that asked; `busy` dims it while something runs.
  rowChip(t, id, label, tip, armed, press) {
    const busy = this.acting;
    return div().id(id).h(ACT_H).px(8).flex_none().flex().items_center().rounded(6).cursor_pointer().text_size(11.5)
      .border_1().border_color(armed ? t.ansi1 : t.border).bg(busy ? t.raised : t.background).text_color(busy ? t.dim : armed ? t.ansi1 : t.foreground)
      .hover((s) => s.bg(t.hover))
      .tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); this.handle.focus(); if (!this.closeMenu(cx)) press(cx); })
      .child(label);
  }

  row(t, index, item, rowIcon, iconColor, meta, trailing) {
    const view = this.view, ap = view === "issues" && this.autopilotOn();
    // In Auto-pilot mode an issue row is its checkbox: no Resolve or Close button.
    const action = ap ? null : this.actionAt(view, item);
    const merge = !ap && view === "prs" && this.mergeable(item), close = !ap && view === "issues" && this.closable(item);
    // Merge or Close sits beside the row's action while its asking form, Confirm merge
    // #N, fits there too, so the second press finds it where the first did; else on a
    // line of its own, as the terminal panel's rows do. Reckoned from the asking form,
    // not the button's current one, so a press doesn't change the row's height.
    const asking = merge ? `Confirm merge ${this.forge?.mark ?? "#"}${item.number}` : close ? `Confirm close #${item.number}` : null;
    const split = Boolean(action && asking) && chipWidth(`${action.label} #${action.number}`) + 6 + chipWidth(asking) > (this.width ?? 368) - 50;
    const buttons = split ? 2 : action || merge || close ? 1 : 0;
    const menu = action && this.menu?.anchor === "row" && !this.menu.autopilot && this.menu.view === view && this.menu.number === item.number ? this.menu : null;
    const { title, body, height } = this.layoutRow(item, buttons, menu), on = index === this.sel[view];
    const checked = ap && this.autopilot.checked.has(item.number);
    const line = () => h_flex().h(ACT_H).pl(20).gap(6).items_center().overflow_hidden();
    const asks = (el) => el
      .when(merge, (el) => el.child(this.mergeChip(t, item.number)))
      .when(close, (el) => el.child(this.closeChip(t, item.number)));
    return v_flex().id(`${view}-${item.number}`).h(height).flex_none().px(8).py(PAD).gap(GAP).rounded(7).cursor_pointer()
      .when(on, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => {
        if (this.closeMenu(cx)) return;
        if (ap) return this.toggleCheck(index, cx);
        this.sel[this.view] = index;
        this.openUrl(item.url, cx);
      })
      .tooltip(ap ? (checked ? `Uncheck #${item.number}` : `Check #${item.number} for ${this.labelOf("autopilot")}`) : item.url || "Open in browser")
      .child(h_flex().gap(7).items_start()
        .child(ap
          ? div().w(13).flex_none().line_height(`${TITLE_LH}px`).text_size(14).text_color(checked ? t.accent : t.dim).child(checked ? "☑" : "☐")
          : svg(icon(rowIcon)).size(13).flex_none().mt(2).text_color(iconColor))
        .child(div().flex_1().min_w(0).line_height(`${TITLE_LH}px`).max_h(TITLE_LH * 2).overflow_hidden().font_medium().child(title.text)))
      .child(div().pl(20).line_height(`${BODY_LH}px`).max_h(BODY_LH * 3).overflow_hidden().text_size(11.5).text_color(item.body ? t.muted : t.dim).child(body.text))
      .child(h_flex().h(META_H).pl(20).gap(6).items_center().text_size(11).text_color(t.dim)
        .child(div().flex_1().min_w(0).truncate().child(meta))
        .children(trailing))
      // The row's own buttons act on this row. A line is cut, never wrapped: the row's
      // height counts its lines of buttons.
      .when(buttons > 0, (el) => el.child(line()
        .when(Boolean(action), (el) => el.child(this.rowChip(t, `hg-${view}-act-${item.number}`, `${action.label} #${action.number}`, this.actTip(action), false,
          (cx) => this.act(cx, view, index, "row"))))
        .when(!split, asks)))
      .when(split, (el) => el.child(asks(line())))
      // Its profile menu, under its button.
      .when(Boolean(menu), (el) => el.child(div().pl(20).flex_none().child(this.menuList(t))));
  }

  // A pull request's Merge button (#51), beside its Review button, on GitLab too.
  mergeChip(t, number) {
    const armed = Boolean(this.armedFor(number)), ref = `${this.forge?.mark ?? "#"}${number}`, method = this.forge?.mergeMethod(this.repo);
    const merging = this.merging?.number === number && this.merging.root === this.root;
    const then = this.mergeMode() === "keep" ? "keeping its branch" : "then deleting its branch";
    const tip = method ? `Merge ${ref} with ${this.forge.cli} (${method}, ${then}), only while its head is the commit listed at the first press. Press it twice: the first press asks.` : noMerge(ref);
    return this.rowChip(t, `hg-prs-merge-${number}`, merging ? `Merging ${ref}…` : armed ? `Confirm merge ${ref}` : `Merge ${ref}`, tip, armed, (cx) => this.pressMerge(cx, number));
  }

  // An issue's Close button, beside its Resolve button, on GitLab too.
  closeChip(t, number) {
    const armed = Boolean(this.closeArmedFor(number)), closing = this.closing?.number === number && this.closing.root === this.root;
    const tip = `Close #${number} with ${this.forge?.cli ?? "the forge's CLI"}, and nothing else. Press it twice: the first press asks.`;
    return this.rowChip(t, `hg-issues-close-${number}`, closing ? `Closing #${number}…` : armed ? `Confirm close #${number}` : `Close #${number}`, tip, armed, (cx) => this.pressClose(cx, number));
  }

  prRow(t, p, i) {
    const review = { approved: ["Approved", t.ansi2], changes: ["Changes requested", t.ansi1], review: ["Review", t.muted] }[p.review];
    const trailing = [];
    if (p.draft) trailing.push(div().flex_none().px(5).rounded(4).border_1().border_color(t.border).text_size(10).child("Draft"));
    if (review) trailing.push(div().flex_none().text_color(review[1]).child(review[0]));
    if (p.checks) trailing.push(div().flex_none().text_color(p.checks === "fail" ? t.ansi1 : p.checks === "pending" ? t.blocked : t.ansi2).child(p.checks === "fail" ? "✗" : p.checks === "pending" ? "●" : "✓"));
    trailing.push(div().flex_none().child(ago(p.updatedAt)));
    return this.row(t, i, p, "pr", p.draft ? t.dim : t.ansi2, [p.ref, p.author ?? "?", p.branch].filter(Boolean).join(" · "), trailing);
  }

  issueRow(t, x, i) {
    const trailing = (x.labels ?? []).slice(0, 3).map((l) => h_flex().flex_none().gap(4).items_center().max_w(90)
      .child(div().size(7).flex_none().rounded(4).bg(/^[0-9a-f]{6}$/i.test(l.color) ? `#${l.color}` : t.dim)).child(div().truncate().child(l.name)));
    trailing.push(div().flex_none().child(ago(x.updatedAt)));
    return this.row(t, i, x, "issue", t.ansi2, `${x.ref} · ${x.author ?? "?"}`, trailing);
  }

  // GitHub's status in the header, for a github.com repo once it's read: its
  // mark, and its word where the header has room.
  statusMark(t, wide) {
    const s = this.status && onGitHubCom(this.host, this.repo?.url) ? STATUS[this.status.state] : null;
    if (!s) return null;
    const color = { ok: t.ansi2, warn: t.blocked, error: t.ansi1, accent: t.accent, dim: t.dim }[s.tone] ?? t.dim;
    return div().id("hg-status").flex_none().text_size(11.5).text_color(color).child(wide ? `${s.mark} ${s.word}` : s.mark)
      .tooltip(`GitHub: ${s.word}, from githubstatus.com`).accessibility_label(`GitHub status: ${s.word}`);
  }

  // Auto-pilot's bar, in place of the key hints while the mode is on: Start,
  // with how many issues are checked, doing nothing while there are none; Cancel; then
  // the keys that fit.
  autopilotBar(t) {
    const count = this.checked().length, width = this.width ?? 368;
    return h_flex().flex_none().h(36).px(10).gap(6).items_center().border_t(1).border_color(t.border)
      .child(this.chip(t, "hg-ap-start", count ? `▶ Start ${count}` : "▶ Start", false, (_e, cx) => { if (!this.closeMenu(cx)) this.startAutopilot(cx); }, count > 0)
        .tooltip(count ? `Start one agent on the ${count} checked issue${count === 1 ? "" : "s"}, with the profile ${this.labelOf("resolve")} starts` : "Check the issues to work on first"))
      .child(this.chip(t, "hg-ap-cancel", "✕ Cancel", false, (_e, cx) => { if (!this.closeMenu(cx)) { this.leaveAutopilot(); cx.notify(); } }))
      .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.dim).child(autopilotHints(hintRoom(width) - 22)));
  }

  // The key list ? opens: each key and what it presses, for what had the keys.
  helpView(t) {
    const rows = KEYMAP[this.help].filter(([keys]) => keys !== "i" || this.settings?.mcc);
    return v_flex().id("hg-help").flex_1().min_h(0).overflow_y_scrollbar().p(10).gap(4)
      .children(rows.map(([keys, does], i) => h_flex().id(`hg-help-${i}`).gap(10).items_start()
        .child(div().w(80).flex_none().text_size(12).text_color(t.accent).child(keys))
        .child(div().flex_1().min_w(0).text_size(12).text_color(t.foreground).child(does))));
  }

  // ── Settings' views ───────────────────────────────────────────────────────

  // A text field. Its press stops here, so the panel doesn't take the keyboard back
  // from it. Why it can't be used shows under it.
  textBox(t, id, focusName, input, why = null, tip = null) {
    return div().id(id).flex_1().min_w(0).h(30).px(8).flex().items_center().rounded(6).border_1().cursor_text()
      .border_color(why ? t.ansi1 : this.inputFocus === focusName ? t.accent : t.input).bg(t.background)
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(Input.new(input).w_full().text_size(12.5).text_color(t.foreground));
  }

  fieldError(t, key) {
    const why = this.settings?.fieldErrors?.[key];
    return why ? div().text_size(12).text_color(t.ansi1).child(why) : null;
  }

  // A text field of the profile form.
  field(t, key, label) {
    return v_flex().gap(4)
      .child(div().text_size(11.5).text_color(this.inputFocus === key ? t.accent : t.dim).child(label))
      .child(h_flex().child(this.textBox(t, `hg-field-${key}`, key, this.inputs[key], this.settings.fieldErrors?.[key])))
      .children([this.fieldError(t, key)].filter(Boolean));
  }

  // A row of choices: only the values the profile can take.
  // The one the keys are on shows it: its label in the accent color, and a frame.
  // `idOf` names each chip; a model's goes by its place, as one of yours could be
  // called "default". With `fit`, a chip no wider than the row: a long name shrinks
  // to an ellipsis, and the chip's tooltip holds it in full.
  choices(t, label, key, values, shownAs, idOf = (v) => v || "default", hint = "← → to change", fit = null) {
    const f = this.settings.form, on = this.choiceFocused(key);
    return v_flex().gap(4)
      .child(div().text_size(11.5).text_color(on ? t.accent : t.dim).child(on ? `${label}  ·  ${hint}` : label))
      .child(h_flex().flex_wrap().gap(4).p(3).rounded(8).border_1().border_color(on ? t.accent : t.background)
        .children(values.map((v, i) => this.chip(t, `hg-${key}-${idOf(v, i)}`, shownAs(v), f[key] === v, (_e, cx) => this.pickChoice(key, v, cx))
          .when(Boolean(fit), (el) => el.flex_shrink(1).min_w(0).max_w_full().tooltip(fit(v))))))
      .children([this.fieldError(t, key)].filter(Boolean));
  }

  // The form's Model (#54): the harness's models and yours as choices, then a box to
  // add one of yours, and Remove while one of yours is chosen. OpenCode takes
  // provider/model, as `opencode models` lists them.
  modelField(t) {
    const st = this.settings, f = st.form, own = isCustomModel(st.store, f.harness, f.model);
    const takes = takesModel(f.harness);
    // A model's name shrinks to fit the row; "custom" stays in view after it.
    const shownAs = (v) => h_flex().min_w(0).items_center()
      .child(div().min_w(0).truncate().child(v || "harness default"))
      .when(isCustomModel(st.store, f.harness, v), (el) => el.child(div().flex_none().pl(4).child("· custom")));
    const row = this.choices(t, "Model (optional)", "model", this.modelValues(f), shownAs,
      (_v, i) => i, takes ? `← → to change · + add${own ? " · - remove" : ""}` : "← → to change", (v) => v || "harness default");
    if (!takes) {
      return v_flex().gap(4).child(row)
        .child(div().text_size(12).text_color(t.muted).child(`${HARNESS_NAMES[f.harness]} takes no model`));
    }
    return v_flex().gap(6).child(row)
      .child(h_flex().gap(6).items_center()
        .child(div().id("hg-model-new").flex_1().min_w(0).h(30).px(8).flex().items_center().rounded(6).border_1().cursor_text()
          .border_color(this.inputFocus === "add-model" ? t.accent : t.input).bg(t.background)
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .child(Input.new(this.modelInput).w_full().text_size(12.5).text_color(t.foreground)))
        .child(this.chip(t, "hg-model-add", "Add", false, (_e, cx) => this.addOwnModel(cx)))
        .when(own, (el) => el.child(this.chip(t, "hg-model-remove", "Remove", false, (_e, cx) => this.removeOwnModel(cx)))));
  }

  choiceFocused(key) {
    return this.settings?.form && FORM_FIELDS[this.settings.field] === key && this.inputFocus === null && this.handle.is_focused();
  }

  profileForm(t) {
    const st = this.settings, f = st.form;
    const levels = ["", ...THINKING[f.harness]];
    return v_flex().id("hg-profile-form").flex_1().min_h(0).overflow_y_scrollbar().p(12).gap(12)
      .child(this.field(t, "name", "Name"))
      .child(this.field(t, "id", "Id: lowercase letters, digits and -"))
      .child(this.choices(t, "Harness", "harness", HARNESSES, (h) => HARNESS_NAMES[h]))
      // An imported profile starts its own mcc profile, until the harness changes.
      .when(Boolean(f.mccProfile), (el) => el.child(div().text_size(12).text_color(t.muted)
        .child(`Starts the mcc profile ${f.mccProfile}, imported from mcc. Another harness leaves it behind.`)))
      .child(this.modelField(t))
      .child(levels.length > 1
        ? this.choices(t, "Thinking (optional)", "thinking", levels, (v) => v || "harness default")
        : v_flex().gap(4).child(div().text_size(11.5).text_color(this.choiceFocused("thinking") ? t.accent : t.dim).child("Thinking"))
          .child(div().text_size(12).text_color(t.muted).child(`${HARNESS_NAMES[f.harness]} takes no thinking level`)))
      .when(f.harness === "opencode" && Boolean(f.thinking), (el) => el.child(div().text_size(12).text_color(t.blocked).child(OPENCODE_NOTE)))
      // The profile's own launch arguments: one line, its words split on spaces.
      .child(this.field(t, "args", "Args (optional): words passed to the harness as they are, after the model and thinking flags"))
      .when(Boolean(f.testing), (el) => el.child(div().text_size(12).text_color(t.blocked).child(f.testing)))
      .when(Boolean(st.error), (el) => el.child(div().text_size(12).text_color(t.ansi1).child(st.error)))
      .when(Boolean(st.info), (el) => el.child(div().text_size(12).text_color(t.ansi2).child(st.info)))
      .child(h_flex().gap(6)
        .child(this.chip(t, "hg-form-save", st.saving ? "Saving…" : "Save", false, (_e, cx) => this.saveForm(cx), true))
        .child(this.chip(t, "hg-form-test", f.testing ? "Testing…" : "Test", false, (_e, cx) => this.testForm(cx))
          .tooltip("Check that this profile's agent can start, with commands that print and exit: nothing is saved"))
        .child(this.chip(t, "hg-form-cancel", "Cancel", false, (_e, cx) => this.settingsBack(cx))));
  }

  profileCard(t, p, index) {
    const st = this.settings, fixed = p.id === DEFAULT_PROFILE.id, on = index === st.sel;
    const using = ACTION_KEYS.filter((a) => (st.store.assign[a] ?? DEFAULT_PROFILE.id) === p.id);
    const buttons = st.confirm === p.id
      ? [
        div().text_size(12).text_color(t.blocked).child(`Delete ${p.name}?`),
        this.chip(t, `hg-del-yes-${p.id}`, "Delete", false, (_e, cx) => this.deleteProfile(p, cx), true),
        this.chip(t, `hg-del-no-${p.id}`, "Keep", false, (_e, cx) => { st.confirm = null; cx.notify(); }),
      ]
      : [
        ...ACTION_KEYS.map((a) => this.chip(t, `hg-use-${a}-${p.id}`, using.includes(a) ? `${this.labelOf(a)} ✓` : `Use for ${this.labelOf(a)}`, using.includes(a), (_e, cx) => {
          if (!using.includes(a)) this.assignTo(a, p, cx);
        })),
        ...(fixed ? [] : [
          this.chip(t, `hg-edit-${p.id}`, "Edit", false, (_e, cx) => this.editProfile(p, cx)),
          this.chip(t, `hg-del-${p.id}`, "Delete", false, (_e, cx) => { Object.assign(st, { confirm: p.id, error: null, info: null }); cx.notify(); }),
        ]),
      ];
    // A click anywhere on it selects it, for the keys.
    return v_flex().id(`hg-card-${p.id}`).flex_none().gap(6).px(10).py(8).rounded(7).border_1().border_color(using.length ? t.accent : t.border)
      .when(on, (el) => el.bg(t.selected)).on_click((_e, cx) => { st.sel = index; cx.notify(); })
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().font_medium().child(p.name))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(fixed ? "default" : p.id)))
      .child(div().text_size(11.5).text_color(t.muted).child(describe(p)))
      .child(h_flex().flex_wrap().gap(4).items_center().children(buttons));
  }

  // Settings' tabs: Profiles, Buttons, Merging.
  tabStrip(t) {
    const st = this.settings;
    return h_flex().flex_none().p(6).gap(4).border_b(1).border_color(t.border)
      .children(TABS.map((name, i) => h_flex().id(`hg-tab-${i}`).flex_1().h(28).items_center().justify_center().rounded(7).cursor_pointer().text_size(12)
        .bg(st.tab === i ? t.selected : t.background).text_color(st.tab === i ? t.foreground : t.muted).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.switchTab(i, cx)).tooltip(`${name} (${i + 1})`).child(name)));
  }

  // The Profiles tab: the profiles, + New, + Import while mcc is found, and the version line last.
  profileList(t) {
    const st = this.settings;
    if (st.loading) return div().flex_1().p(14).text_color(t.dim).child("Reading the profiles…");
    return v_flex().id("hg-profile-list").flex_1().min_h(0).overflow_y_scrollbar().p(8).gap(6)
      .child(div().px(2).text_size(11.5).text_color(t.muted)
        .child(`${this.labelOf("resolve")} and ${this.labelOf("review")} each start the profile they use, and ${this.labelOf("autopilot")} the one ${this.labelOf("resolve")} uses. Without one, Claude Code starts through mcc run.`))
      .children(this.entries().map((p, i) => this.profileCard(t, p, i)))
      .child(h_flex().gap(6).items_center()
        .child(this.chip(t, "hg-new", "+ New profile", false, (_e, cx) => this.editProfile(null, cx)))
        .when(st.mcc === true, (el) => el.child(this.chip(t, "hg-import", "+ Import", false, (_e, cx) => this.openImport(cx))
          .tooltip("Import Claude Code profiles from mcc: each starts with mcc run --profile")))
        .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.dim).child(st.file ?? "")))
      // The plugin's version and commit (#49).
      .child(div().flex_none().px(2).truncate().text_size(10.5).text_color(t.dim).child(versionLine(PLUGIN_VERSION, this.commit)));
  }

  // The Buttons tab: each button's label and the prompt it sends, edited together.
  buttonsTab(t) {
    const st = this.settings;
    if (st.loading) return div().flex_1().p(14).text_color(t.dim).child("Reading the profiles…");
    return v_flex().id("hg-buttons").flex_1().min_h(0).overflow_y_scrollbar().p(8).gap(8)
      .child(div().px(2).text_size(11.5).text_color(t.muted)
        .child("Each button can read a label of your own, so it says what your prompt does, and send your own prompt instead of the IDD skill. Save writes both; empty is the default."))
      .children(PROMPT_KEYS.map((a) => this.buttonCard(t, a)));
  }

  buttonCard(t, a) {
    const st = this.settings, errs = st.buttonErrors?.[a] ?? {}, label = resolveLabel(st.store, a), prompt = resolvePrompt(st.store, a);
    const name = label ?? DEFAULT_LABELS[a], reads = a === "autopilot" ? `☑ ${name}` : `${name} #N`;
    const noun = Object.values(ACTIONS).find((x) => x.key === a)?.noun;
    const tip = a === "autopilot"
      ? `${PROMPT_LIST_TOKEN} becomes the checked issues' numbers, as 12,15; nothing else from them goes in. It starts the profile ${this.labelOf("resolve")} starts.`
      : `${PROMPT_TOKEN} becomes the ${noun}'s number; nothing else from it goes in.`;
    const box = (kind, title, input, why) => v_flex().gap(4)
      .child(div().text_size(11.5).text_color(this.inputFocus === `${kind}-${a}` ? t.accent : t.dim).child(title))
      .child(h_flex().gap(6).items_center()
        .child(this.textBox(t, `hg-${kind}-${a}`, `${kind}-${a}`, input, why))
        .when(kind === "label" ? label !== null : prompt !== null, (el) => el.child(this.chip(t, `hg-${kind}-${a}-default`, "Use default", false, (_e, cx) => this.useDefault(a, kind, cx)))))
      .when(Boolean(why), (el) => el.child(div().text_size(12).text_color(t.ansi1).child(why)));
    return v_flex().id(`hg-button-${a}`).flex_none().gap(8).px(10).py(8).rounded(7).border_1().border_color(label || prompt ? t.accent : t.border)
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().font_medium().child(DEFAULT_LABELS[a]))
        .child(div().flex_none().text_size(11).text_color(label || prompt ? t.accent : t.dim).child(label || prompt ? "custom" : "default")))
      .child(div().text_size(11.5).text_color(t.muted).child(`Reads ${reads} · sends ${prompt ?? DEFAULT_PROMPTS[a]}`))
      .child(box("label", `${LABEL_FIELDS[a]} (at most ${LABEL_MAX} characters)`, this.labelInputs[a], errs.label))
      .child(box("prompt", `${PROMPT_LABELS[a]}: sent as written, to every harness`, this.promptInputs[a], errs.prompt))
      .child(div().text_size(11).text_color(t.dim).child(tip))
      .child(h_flex().gap(6).child(this.chip(t, `hg-button-${a}-save`, st.saving ? "Saving…" : "Save", false, (_e, cx) => this.saveButton(a, cx), true)));
  }

  // The Merging tab: what a merge does with the branch, kept in this app.
  mergingTab(t) {
    const mode = this.mergeMode();
    return v_flex().id("hg-merging").flex_1().min_h(0).overflow_y_scrollbar().p(10).gap(10)
      .child(div().text_size(11.5).text_color(t.muted).child("After a merge"))
      .child(h_flex().flex_wrap().gap(6).children(["delete", "keep"].map((v) => this.chip(t, `hg-merge-${v}`, MERGE_MODES[v], mode === v, (_e, cx) => this.setMergeMode(v, cx)))))
      .child(div().text_size(12).text_color(mode === "delete" ? t.foreground : t.muted)
        .child("Delete the branch: once the forge says the pull request merged, its branch is deleted on GitHub with gh api (never a fork's, the branch it merged into or the default branch; left to GitHub when the repo deletes merged branches itself). Then the checkout goes back to the default branch and pulls it while nothing is uncommitted, and the local copy is deleted while its tip is the commit that merged. On GitLab, glab deletes the source branch as it merges."))
      .child(div().text_size(12).text_color(mode === "keep" ? t.foreground : t.muted).child("Keep the branch: a merge leaves every branch, and the checkout, as they are."))
      .child(div().text_size(11).text_color(t.dim).child("Kept in this app; the terminal panel keeps its own."));
  }

  // The import from mcc: mcc's Claude Code profiles, each marked to import.
  importView(t) {
    const st = this.settings, picker = st.picker, n = picker.marked.size;
    return v_flex().id("hg-import").flex_1().min_h(0).overflow_y_scrollbar().p(8).gap(4)
      .child(div().px(2).pb(4).text_size(11.5).text_color(t.muted)
        .child("Each becomes a profile here that starts it with mcc run --profile, with the model and thinking level of its own settings."))
      .when(picker.loading, (el) => el.child(div().p(6).text_color(t.dim).child("Reading mcc's profiles…")))
      .children(picker.list.map((m, i) => {
        const have = this.importedAs(m.name), marked = picker.marked.has(m.name);
        const tags = [m.isDefault && "default", have && `imported as ${have.name}`].filter(Boolean).join(" · ");
        return h_flex().id(`hg-mcc-${i}`).h(30).flex_none().px(8).gap(8).items_center().rounded(6).cursor_pointer()
          .when(i === picker.sel, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.toggleMark(i, cx))
          .child(div().w(16).flex_none().text_color(have || marked ? t.accent : t.dim).child(have ? "✓" : marked ? "☑" : "☐"))
          .child(div().flex_1().min_w(0).truncate().child(m.name))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(tags));
      }))
      .when(!picker.loading, (el) => el.child(h_flex().pt(6).gap(6).items_center()
        .child(this.chip(t, "hg-import-go", n ? `Import ${n}` : "Import", false, (_e, cx) => this.importSelected(cx), true))
        .child(this.chip(t, "hg-import-all", "Mark all", false, (_e, cx) => this.markAll(cx)))
        .child(this.chip(t, "hg-import-cancel", "Cancel", false, (_e, cx) => this.settingsBack(cx)))));
  }

  render(cx) {
    const loc = locate(this.loc);
    if (keyOf(loc) !== keyOf(this.loc) || loc?.tab !== this.loc?.tab || loc?.pane !== this.loc?.pane) this.loc = loc;
    if (this.visible() && (keyOf(this.loc) !== this.context || refreshDue(this.every, this.fetchedAt, Date.now()))) this.refresh(cx, true);
    const t = theme(), view = this.view, items = this.items(), focused = this.handle.is_focused() || this.inputFocus !== null;
    const width = this.width ?? 368, wide = width >= WIDE_W;
    const ap = this.autopilotOn();
    // A menu whose row left the list, in a refresh, or of the other list, is closed:
    // nothing would show it, and it would keep the keys. Auto-pilot's is about the
    // checked issues, and stays while the mode does.
    if (this.menu && (this.menu.autopilot ? !ap : this.menu.view !== view || !items.some((x) => x.number === this.menu.number))) this.menu = null;
    const st = this.settings, help = this.help, action = st ? null : this.action();
    const failed = this.error || this.errors[view];
    const empty = failed || (this.loading && !this.fetched ? "Loading…" : view === "prs" ? `No open ${this.forge?.pr ?? "pull request"}s` : "No open issues");
    const tones = { info: t.blocked, ok: t.ansi2, error: t.ansi1 };
    const title = help ? `Keys: ${HELP_TITLES[help]}`
      : !st ? this.repo?.name ?? this.forge?.name ?? "Pull requests and issues"
      : st.mode === "edit" ? (st.form.prev ? `Edit profile ${st.form.prev}` : "New profile")
      : st.mode === "import" ? "Import from mcc" : "Settings";
    // A Merge or Close press that asked says so on the key hints' line, in the hints' place (#51).
    const armed = !this.menu && !st && !help && this.confirm && this.confirm.root === this.root ? this.confirm : null;
    const sel = this.selected();
    const press = ap || !sel ? null : view === "prs" ? (this.mergeable(sel) ? `m merge ${this.forge.mark}${sel.number}` : null) : this.closable(sel) ? `c close #${sel.number}` : null;
    const hints = help ? "?, esc or q close the key list"
      : this.menu && !st ? "↑↓ choose · ⏎ start · esc cancel"
      // t and the interval in use stay in view in a narrow panel too, where the header
      // leaves out its interval button (#47).
      : !st ? listHints({ action: action && !ap ? { key: action.key, number: action.number } : null, pilot: Boolean(action) && this.autopilotOffered(), press, every: this.every, room: hintRoom(width) })
      // In the add-model box, enter adds and esc goes back to Model, as in the terminal.
      : st.mode === "edit" && this.inputFocus === "add-model" ? "↑↓ field · type the model · ⏎ add · esc to Model"
      : st.mode === "edit" ? `↑↓ field · ${this.inputFocus === null ? "←→ choose" : "type to edit"} · ⏎ save · esc back`
      : st.mode === "import" ? "↑↓ select · ␣ mark · a mark all · ⏎ import · esc back"
      : this.inputFocus?.startsWith("label-") || this.inputFocus?.startsWith("prompt-") ? "↑↓ box · type to edit · ⏎ save the button · esc leave the box"
      : st.confirm ? "y delete · any other key keeps it"
      : st.tab === 0 ? `1-3/⇥ tab · ↑↓ select · n new · ${st.mcc ? "i import · " : ""}e edit · d delete · R/V assign · ? keys · esc back`
      : st.tab === 1 ? "1-3/⇥ tab · ↓ into the boxes · ? keys · esc back"
      : "1-3/⇥ tab · ←→ change · ? keys · esc back";
    const status = st && st.mode !== "edit" && !help ? [
      ...st.warnings.map((w) => [w, t.blocked]),
      ...(st.picker?.importing ? [[st.picker.importing, t.blocked]] : []),
      ...(st.error ? [[st.error, t.ansi1]] : []),
      ...(st.info ? [[st.info, t.ansi2]] : []),
    ] : st && !help ? st.warnings.map((w) => [w, t.blocked]) : [];
    const body = help ? this.helpView(t)
      : !st ? null
      : st.mode === "edit" ? this.profileForm(t)
      : st.mode === "import" ? this.importView(t)
      : st.tab === 1 ? this.buttonsTab(t) : st.tab === 2 ? this.mergingTab(t) : this.profileList(t);

    return v_flex().id("herdr-github").track_focus(this.handle).on_key_down((e, cx) => this.onKey(e, cx))
      // A press anywhere takes back a Merge or Close press that only asked (#51),
      // except on the button itself, whose press stops before it gets here.
      .on_mouse_down("left", (_e, cx) => { this.handle.focus(); this.cancelMerge(cx); })
      .on_size_change((size, cx) => { if (size.width !== this.width) { this.width = size.width; cx.notify(); } })
      .size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(focused ? t.accent : t.border).text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).flex_none().pl(14).pr(8).gap(6).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().font_semibold().child(title))
        // GitHub's status, for a github.com repo.
        .when(!st && !help, (el) => el.children([this.statusMark(t, wide)].filter(Boolean)))
        .when(this.loading && !st && !help, (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(Boolean(help), (el) => el.child(this.chip(t, "hg-help-close", "✕", false, (_e, cx) => { this.help = null; this.handle.focus(); cx.notify(); }).tooltip("Close the key list")))
        // Auto-pilot, on GitHub's issues: on while its mode is.
        // A long custom label is cut, with "…", rather than squeezing out the title and the buttons after it.
        .when(!st && !help && this.autopilotOffered(), (el) => el.child(this.chip(t, "hg-autopilot", wide ? div().min_w(0).truncate().child(`☑ ${this.labelOf("autopilot")}`) : "☑", ap,
          (_e, cx) => { if (!this.closeMenu(cx)) this.toggleAutopilot(cx); })
          .when(wide, (el) => el.flex_shrink(1).min_w(0).max_w(AUTOPILOT_MAX_W))
          .tooltip(ap ? `Leave ${this.labelOf("autopilot")} (p)` : `${this.labelOf("autopilot")}: check issues, then Start runs one agent on them (p)`)
          .accessibility_label(`${this.labelOf("autopilot")}${ap ? " (on)" : ""}. Activate to toggle.`)))
        // Resolve and Review are the rows' own buttons (#51); a and the commands press the selected row's.
        .when(!help, (el) => el.child(this.iconButton(t, "hg-profiles", "gear", st ? "Back to the list" : "Settings", (_e, cx) => (st ? this.closeSettings(cx) : this.openSettings(cx)), Boolean(st))))
        // How often the lists refresh (#44): a click steps to the next interval, or manual.
        .when(!st && !help && width >= INTERVAL_MIN_W, (el) => el.child(this.chip(t, "hg-interval", this.every === "manual" ? "Manual" : this.every, false,
          (_e, cx) => { if (!this.closeMenu(cx)) this.cycleRefresh(cx); }).tooltip(`${refreshNotice(this.every)} Click to change.`)
          .accessibility_label(`Refresh interval: ${this.every}. Activate to change it.`)))
        .when(!st && !help, (el) => el.child(this.iconButton(t, "hg-refresh", "refresh", "Refresh", (_e, cx) => this.refresh(cx, false, true))))
        .when(!st && !help && Boolean(this.repo?.url), (el) => el.child(this.iconButton(t, "hg-open", "external", `Open the repo on ${this.forge?.name ?? "the web"}`, (_e, cx) => this.openUrl(this.repo.url, cx)))))
      // The profile menu of the a key, Start and the commands, under the header.
      .when(!st && !help && this.menu?.anchor === "header", (el) => el.child(h_flex().flex_none().px(8).py(6).justify_end().border_b(1).border_color(t.border)
        .child(this.menuList(t))))
      .when(Boolean(st) && !help && st?.mode === "list", (el) => el.child(this.tabStrip(t)))
      .when(Boolean(body), (el) => el.child(body)
        .when(status.length > 0, (el) => el.child(v_flex().flex_none().px(14).py(8).gap(4).border_t(1).border_color(t.border).text_size(12)
          .children(status.map(([text, color]) => div().text_color(color).child(text))))))
      .when(!body, (el) => el
        .child(h_flex().flex_none().p(6).gap(4).border_b(1).border_color(t.border)
          .child(this.segment(t, "prs", this.forge?.prs ?? "Pull requests", this.prs.length))
          .child(this.segment(t, "issues", "Issues", this.issues.length)))
        .child(div().flex_1().min_h(0).relative()
          .when(items.length > 0, (el) => el
            // A plain scroll area, not a virtual list: a virtual list's rows can't have
            // their own click handlers, and each row has several (open, its buttons).
            // At most LIMIT rows, so drawing them all is cheap.
            .child(v_flex().id(`hg-list-${view}`).size_full().overflow_y_scroll().pt(6)
              .children(items.map((x, i) => div().pb(1).px(6).child(view === "prs" ? this.prRow(t, x, i) : this.issueRow(t, x, i)))))
            .child(Scrollbar.vertical(`hg-list-${view}`).viewport_from_layout().absolute().inset_0()))
          .when(!items.length, (el) => el.child(div().p(14).text_color(failed ? t.ansi1 : t.dim).child(empty))))
        .when(items.length >= LIMIT, (el) => el.child(div().flex_none().px(14).py(4).text_size(11).text_color(t.dim).child(`Showing the ${LIMIT} most recent`)))
        .when(Boolean(this.notice), (el) => el.child(v_flex().flex_none().px(14).py(8).gap(4).border_t(1).border_color(t.border).text_size(12)
          .child(div().text_color(tones[this.notice.tone] ?? t.foreground).child(this.notice.text))
          .when(Boolean(this.notice.url), (el) => el.child(div().id("hg-notice-url").text_color(t.accent).cursor_pointer().truncate()
            .on_click((_e, cx) => { if (!this.closeMenu(cx)) this.openUrl(this.notice.url, cx); }).child(this.notice.url))))))
      // In Auto-pilot mode its Start bar takes the key hints' place.
      .when(!body && ap && !this.menu && !armed, (el) => el.child(this.autopilotBar(t)))
      // Settings' keys wrap onto a second line rather than being cut.
      .when(Boolean(body) || !ap || Boolean(this.menu) || Boolean(armed), (el) => el.child(div().flex_none().min_h(24).px(14).flex().items_center().border_t(1).border_color(t.border).text_size(10.5)
        .text_color(armed ? t.blocked : focused ? t.muted : t.dim)
        .when(!body, (el) => el.h(24).truncate()).when(Boolean(body), (el) => el.py(4))
        .child(armed ? askingHint(armed, this.forge?.mergeMethod?.(this.repo), this.mergeMode()) : focused || help ? hints : "Click here for keys")));
  }
}
