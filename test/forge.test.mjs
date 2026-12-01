// The Herdr app mod's shared rules (mods/herdr-github/forge.js), loaded as the app
// loads them: an ES module with no imports.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const source = readFileSync(new URL("../mods/herdr-github/forge.js", import.meta.url));
const F = await import(`data:text/javascript;base64,${source.toString("base64")}`);

test("forge.js imports cleanly and clean() drops line separators and zero-width characters", () => {
  assert.equal(typeof F.findSkill, "function");
  assert.equal(F.clean("a b c​d﻿e\x07f"), "a b c d e f");
  assert.equal(F.clean("a &amp; b"), "a & b");
});

test("promptFor: Claude Code, directly or through mcc, takes the skill as a slash command", () => {
  const action = { noun: "issue", number: 7 };
  assert.equal(F.promptFor("mcc", "idd:issue-resolver", action), "/idd:issue-resolver 7");
  assert.equal(F.promptFor("claude", "issue-resolver", action), "/issue-resolver 7");
  assert.equal(F.promptFor("codex", "issue-resolver", action), "Use the issue-resolver skill on issue #7.");
  assert.throws(() => F.promptFor("mcc", "issue-resolver", { number: "7; id" }));
});

// An io over a map of files: path → text. dirs lists the folders right under a path.
function fakeIo(files, extra = {}) {
  return {
    home: "/h",
    read: (p) => (p in files ? files[p] : null),
    dirs: (p) => [...new Set(Object.keys(files).filter((f) => f.startsWith(`${p}/`)).map((f) => `${p}/${f.slice(p.length + 1).split("/")[0]}`))]
      .filter((d) => !(d in files)),
    ...extra,
  };
}

test("findSkill for mcc looks in the mcc profile's folder: skills, then its plugins", async () => {
  const work = "/h/.mcc/profiles/work";
  // A skill in the profile's own skills folder.
  let io = fakeIo({ [`${work}/skills/issue-resolver/SKILL.md`]: "x" }, { claudeDir: work });
  assert.equal(await F.findSkill("mcc", "issue-resolver", "/repo", io), "issue-resolver");
  // Not there for plain Claude Code (~/.claude), nor without the folder.
  assert.equal(await F.findSkill("claude", "issue-resolver", "/repo", fakeIo({ [`${work}/skills/issue-resolver/SKILL.md`]: "x" })), null);
  // From a plugin installed and enabled in that profile: under the plugin's name.
  const cache = `${work}/plugins/cache/market/idd/1.0.0`;
  const files = {
    [`${cache}/skills/issue-pr-review/SKILL.md`]: "x",
    [`${cache}/.claude-plugin/plugin.json`]: JSON.stringify({ name: "idd" }),
    [`${work}/plugins/installed_plugins.json`]: JSON.stringify({ plugins: { "idd@market": [{ scope: "user", installPath: cache }] } }),
    [`${work}/settings.json`]: JSON.stringify({ enabledPlugins: { "idd@market": true } }),
  };
  io = fakeIo(files, { claudeDir: work });
  assert.equal(await F.findSkill("mcc", "issue-pr-review", "/repo", io), "idd:issue-pr-review");
  // Disabled in that profile's settings: missing.
  io = fakeIo({ ...files, [`${work}/settings.json`]: JSON.stringify({ enabledPlugins: { "idd@market": false } }) }, { claudeDir: work });
  assert.equal(await F.findSkill("mcc", "issue-pr-review", "/repo", io), null);
  // ~/.claude's plugins are not the mcc profile's.
  const home = Object.fromEntries(Object.entries(files).map(([k, v]) => [k.replace(work, "/h/.claude"), v.replaceAll(work, "/h/.claude")]));
  assert.equal(await F.findSkill("mcc", "issue-pr-review", "/repo", fakeIo(home, { claudeDir: work })), null);
  assert.equal(await F.findSkill("claude", "issue-pr-review", "/repo", fakeIo(home)), "idd:issue-pr-review");
  // Plugins are Claude's only.
  assert.equal(await F.findSkill("codex", "issue-pr-review", "/repo", io), null);
});

// The app mod's launch path, built from a real plan: profiles.js buildLaunch.
const profilesSource = readFileSync(new URL("../mods/herdr-github/profiles.js", import.meta.url));
const P = await import(`data:text/javascript;base64,${profilesSource.toString("base64")}`);

test("tabStart: an agent starts with its programs.json run, the profile's flags, and the prompt as its first message", () => {
  const plan = P.buildLaunch({ id: "c", name: "C", harness: "codex", model: "gpt-5", thinking: "high" }, "Use the issue-resolver skill on issue #7.");
  assert.deepEqual(F.tabStart(plan, ["codex", "--no-daemon"], "Use the issue-resolver skill on issue #7."), {
    argv: ["codex", "--no-daemon", "-m", "gpt-5", "-c", 'model_reasoning_effort="high"'],
    task: "Use the issue-resolver skill on issue #7.",
  });
  // An empty model and thinking level add nothing: the harness's own defaults hold.
  const bare = P.buildLaunch({ id: "c", name: "C", harness: "claude" }, "/issue-resolver 7");
  assert.deepEqual(F.tabStart(bare, ["claude"], "/issue-resolver 7"), { argv: ["claude"], task: "/issue-resolver 7" });
  // The run is copied, not changed.
  const run = ["pi"];
  F.tabStart(P.buildLaunch({ id: "p", name: "P", harness: "pi", thinking: "low" }, "x"), run, "x");
  assert.deepEqual(run, ["pi"]);
});

test("tabStart: mcc runs its own command line, prompt last, with no first message to send", () => {
  const plan = P.buildLaunch({ id: "m", name: "M", harness: "mcc", model: "opus", thinking: "max" }, "/idd:issue-resolver 7");
  const start = F.tabStart(plan, ["claude"], "/idd:issue-resolver 7");
  assert.deepEqual(start, { argv: ["mcc", "run", "--", "--model", "opus", "--effort", "max", "/idd:issue-resolver 7"], task: null });
  // The default profile, with nothing assigned.
  assert.deepEqual(F.tabStart(P.buildLaunch(P.DEFAULT_PROFILE, "/issue-pr-review 3"), undefined, "/issue-pr-review 3"),
    { argv: ["mcc", "run", "--", "/issue-pr-review 3"], task: null });
});

test("tabStart: a custom prompt, its {number}s filled in, is the first message, or mcc's last word", () => {
  const template = "Fix issue #{number} on a branch, then open a PR that closes #{number}; don't merge it";
  const text = P.expandPrompt(template, 7);
  assert.equal(text, "Fix issue #7 on a branch, then open a PR that closes #7; don't merge it");
  // An agent: the same start as with the skill, the prompt as the tab's task.
  const codex = P.buildLaunch({ id: "c", name: "C", harness: "codex", model: "gpt-5" }, text);
  assert.deepEqual(F.tabStart(codex, ["codex"], text), { argv: ["codex", "-m", "gpt-5"], task: text });
  // mcc: one argv word, the last, as typed; no first message to send.
  const mcc = P.buildLaunch(P.DEFAULT_PROFILE, P.expandPrompt("Review #{number}: $(id) `id` it's é", 3));
  assert.deepEqual(F.tabStart(mcc, undefined, "x"), { argv: ["mcc", "run", "--", "Review #3: $(id) `id` it's é"], task: null });
  // The number is an integer or nothing is built; a prompt that can't be sent isn't started.
  assert.throws(() => P.expandPrompt(template, "7; id"), /not a number/);
  assert.throws(() => P.buildLaunch(P.DEFAULT_PROFILE, P.expandPrompt("-{number}", 7)), /Invalid prompt/);
});

test("tabStart: Mistral Vibe, which herdr has no kind for, runs as its own command, the prompt its last word", () => {
  const text = "Use the issue-resolver skill on issue #7.";
  const withModel = P.buildLaunch({ id: "v", name: "V", harness: "vibe", model: "mistral-medium-3.5" }, text);
  assert.deepEqual(F.tabStart(withModel, undefined, text), { argv: ["env", "VIBE_ACTIVE_MODEL=mistral-medium-3.5", "vibe", text], task: null });
  assert.deepEqual(F.tabStart(P.buildLaunch({ id: "v", name: "V", harness: "vibe" }, text), undefined, text), { argv: ["vibe", text], task: null });
});

test("tabStart: an agent herdr has no run for is refused", () => {
  const plan = P.buildLaunch({ id: "o", name: "O", harness: "opencode" }, "x");
  for (const run of [undefined, null, [], [""], [3], "opencode"]) {
    assert.throws(() => F.tabStart(plan, run, "x"), /doesn't know how to start opencode/, JSON.stringify(run));
  }
});

test("tabStart: OpenCode starts with its run alone and gets the prompt as a first message, never as an argument (#29)", () => {
  // A plain argument is OpenCode's start folder, so the prompt must never be one.
  const text = "Use the issue-resolver skill on issue #7.";
  const plan = P.buildLaunch({ id: "o", name: "O", harness: "opencode" }, text);
  const start = F.tabStart(plan, ["opencode"], text);
  assert.deepEqual(start, { argv: ["opencode"], task: text });
  assert.ok(!start.argv.includes(text));
});

test("main.js imports only what forge.js and profiles.js export", () => {
  const main = readFileSync(new URL("../mods/herdr-github/main.js", import.meta.url), "utf8");
  for (const [file, mod] of [["./forge.js", F], ["./profiles.js", P]]) {
    const m = new RegExp(`import \\{([^}]*)\\} from "${file.replace(".", "\\.")}"`).exec(main);
    assert.ok(m, `main.js imports ${file}`);
    const names = m[1].split(",").map((n) => n.trim()).filter(Boolean);
    assert.ok(names.length);
    for (const n of names) assert.ok(n in mod, `${file} exports ${n}`);
  }
});

// ── Opening the agent in a split of the current tab (#26) ──────────────────

const pane = (id, tab, extra = {}) => ({ pane: id, tab, terminal: `t-${id}`, ...extra });

test("chooseAnchor: the pane the panel follows, else a terminal pane in its tab, never a mod pane", () => {
  const list = [pane("p1", "tab1"), pane("p2", "tab1"), pane("p9", "tab2"), { pane: "m1", tab: "tab1", terminal: null, mod: "herdr-github" }];
  // The followed pane.
  assert.equal(F.chooseAnchor({ tab: "tab1", pane: "p2" }, list), list[1]);
  // A mod pane is skipped for the first terminal pane in its tab.
  assert.equal(F.chooseAnchor({ tab: "tab1", pane: "m1" }, list), list[0]);
  // No pane followed, or it closed: the first terminal pane in the tab, not another tab's.
  assert.equal(F.chooseAnchor({ tab: "tab2", pane: null }, list), list[2]);
  assert.equal(F.chooseAnchor({ tab: "tab2", pane: "gone" }, list), list[2]);
  // Nothing to split.
  assert.equal(F.chooseAnchor({ tab: "tab3", pane: null }, list), null);
  assert.equal(F.chooseAnchor({ tab: "tab1", pane: null }, [list[3]]), null);
  assert.equal(F.chooseAnchor(null, list), null);
  assert.equal(F.chooseAnchor({ tab: "tab1", pane: "p1" }, undefined), null);
});

test("localId: a remote id loses its machine/ prefix, a local one stays", () => {
  assert.equal(F.localId("tab7"), "tab7");
  assert.equal(F.localId("omachi/tab7"), "tab7");
  assert.equal(F.localId(null), null);
});

test("pickNewTerminal: the one new terminal labelled with the tab, on its machine, or null", () => {
  const t = (address, tab) => ({ address, labels: { "herdr.space": "s1", "herdr.tab": tab } });
  const before = ["t1", "t2"];
  const old = [t("t1", "tab1"), t("t2", "tab1")];
  // One new terminal in the tab.
  assert.equal(F.pickNewTerminal(before, [...old, t("t3", "tab1")], "tab1").address, "t3");
  // None new.
  assert.equal(F.pickNewTerminal(before, old, "tab1"), null);
  // Two new: never a guess.
  assert.equal(F.pickNewTerminal(before, [...old, t("t3", "tab1"), t("t4", "tab1")], "tab1"), null);
  // A new terminal in another tab doesn't count.
  assert.equal(F.pickNewTerminal(before, [...old, t("t3", "tab2")], "tab1"), null);
  assert.equal(F.pickNewTerminal(before, [...old, t("t3", "tab2"), t("t4", "tab1")], "tab1").address, "t4");
  // A remote tab: its id has the machine/ prefix, the labels don't, the address does.
  assert.equal(F.pickNewTerminal(["omachi/t1"], [t("omachi/t1", "tab1"), t("omachi/t5", "tab1")], "omachi/tab1").address, "omachi/t5");
  // The same local tab id on another machine isn't the tab.
  assert.equal(F.pickNewTerminal(before, [...old, t("t3", "tab1")], "omachi/tab1"), null);
  assert.equal(F.pickNewTerminal([], [t("omachi/t5", "tab1")], "tab1"), null);
  // No tab, no labels.
  assert.equal(F.pickNewTerminal(before, [...old, t("t3", "tab1")], null), null);
  assert.equal(F.pickNewTerminal(before, [...old, { address: "t3" }], "tab1"), null);
});

test("unpickedNotice: no new terminal means the pane didn't open, never that the agent started", () => {
  const t = (address, tab) => ({ address, labels: { "herdr.space": "s1", "herdr.tab": tab } });
  const before = ["t1", "t2"];
  const old = [t("t1", "tab1"), t("t2", "tab1")];
  const prompt = "Use the issue-pr-review skill on pull request #30";
  // terminal.open failed (Herdr's toast), so no terminal is new anywhere.
  const none = F.unpickedNotice("OpenCode", prompt, before, old);
  assert.equal(none, `OpenCode didn't start in a new pane. Herdr may not find its program: check Herdr's message, or the profile's harness. When OpenCode runs, send it: ${prompt}`);
  assert.doesNotMatch(none, /Started|started in a new pane/);
  assert.doesNotMatch(none, /Send it yourself in the new pane/);
  assert.equal(F.unpickedNotice("OpenCode", prompt, before, undefined), none);
  // A terminal is new, but not exactly one in the tab: the pane may be open.
  const many = `Started OpenCode in a new pane, but can't tell which terminal it is. Send it yourself in the new pane: ${prompt}`;
  assert.equal(F.unpickedNotice("OpenCode", prompt, before, [...old, t("t3", "tab1"), t("t4", "tab1")]), many);
  assert.equal(F.unpickedNotice("OpenCode", prompt, before, [...old, t("t3", "tab2")]), many);
  assert.equal(F.unpickedNotice("OpenCode", prompt, before, [...old, { address: "t3" }]), many);
});

test("main.js says the pane didn't open through unpickedNotice when it finds no terminal", () => {
  const main = readFileSync(new URL("../mods/herdr-github/main.js", import.meta.url), "utf8");
  assert.match(main, /if \(!terminal\) return say\("error", unpickedNotice\(who, text, before, terminals\(\)\)\);/);
  assert.doesNotMatch(main, /return say\("error", `Started \$\{who\} in a new pane, but can't tell/);
});

test("isReadyToSend: only an idle agent takes its first message", () => {
  assert.equal(F.isReadyToSend("idle"), true);
  for (const status of ["working", "blocked", "done", null, undefined]) assert.equal(F.isReadyToSend(status), false, String(status));
});

test("main.js splits the current tab to the right of the anchor pane, and opens no tab", () => {
  const main = readFileSync(new URL("../mods/herdr-github/main.js", import.meta.url), "utf8");
  assert.doesNotMatch(main, /run\("tab\.new"/);
  assert.match(main, /run\("pane\.focus", \{ pane: anchor\.pane \}\);\s*run\("terminal\.open", \{ argv: start\.argv, folder: root, place: "right" \}\)/);
  // The prompt is sent only to an idle agent.
  assert.match(main, /hc\(\["send", "--if", "idle", address, task\]\)/);
});

test("nextNotice: another launch's progress never hides an error; an error or the same launch replaces it", () => {
  const n = (tone, from, text = tone) => ({ tone, text, url: null, from });
  const errA = n("error", 1, "Send it yourself in the new pane: /issue-resolver 12");
  // Nothing up yet.
  assert.equal(F.nextNotice(null, n("info", 1)).tone, "info");
  // Info or ok from launch 2 over launch 1's error: the error stays.
  assert.equal(F.nextNotice(errA, n("info", 2)), errA);
  assert.equal(F.nextNotice(errA, n("ok", 2)), errA);
  // So does an error not from a launch, such as "Can't start an agent".
  const errNone = n("error", null);
  assert.equal(F.nextNotice(errNone, n("info", 3)), errNone);
  // An error replaces info, and a newer error an older one.
  const errB = n("error", 2);
  assert.equal(F.nextNotice(n("info", 1), errB), errB);
  assert.equal(F.nextNotice(errA, errB), errB);
  // A launch's own later message replaces its own earlier one, even an error.
  const okA = n("ok", 1);
  assert.equal(F.nextNotice(n("info", 1), okA), okA);
  assert.equal(F.nextNotice(errA, okA), okA);
  // Info replaces info or ok, whoever said it.
  const infoB = n("info", 2);
  assert.equal(F.nextNotice(okA, infoB), infoB);
});

test("keepsNotice: a key leaves up only progress, while a launch or a prompt is still under way", () => {
  const info = { tone: "info", text: "Its prompt goes once it is ready: /issue-resolver 12" };
  assert.equal(F.keepsNotice(info, true), true);
  assert.equal(F.keepsNotice(info, false), false);
  assert.equal(F.keepsNotice({ tone: "error", text: "x" }, true), false);
  assert.equal(F.keepsNotice({ tone: "ok", text: "x" }, true), false);
  assert.equal(F.keepsNotice(null, true), false);
});

test("several launches in a row all split the same tab, and each picks only its own new terminal (#26)", () => {
  const t = (address, tab) => ({ address, labels: { "herdr.space": "s1", "herdr.tab": tab } });
  // Another tab's terminal pane comes first, so a split that ignored the tab would go there.
  const panesNow = [pane("q1", "tab2"), pane("p1", "tab1"), { pane: "m1", tab: "tab1", terminal: null, mod: "herdr-github" }];
  const termsNow = [t("t-q1", "tab2"), t("t-p1", "tab1")];
  // What terminal.open does: a new pane right of the anchor, in its tab, focused,
  // so the panel follows it.
  const open = (anchor, id) => {
    panesNow.push(pane(id, anchor.tab));
    termsNow.push(t(`t-${id}`, anchor.tab));
    return { tab: anchor.tab, pane: id };
  };
  // The panel has the keyboard: it follows no pane, only its tab.
  let loc = { tab: "tab1", pane: null };
  const picked = [];
  let firstBefore = null;
  for (const id of ["p2", "p3", "p4"]) {
    const anchor = F.chooseAnchor(loc, panesNow);
    assert.ok(anchor, `an anchor for ${id}`);
    assert.equal(anchor.tab, "tab1", `${id} splits tab1`);
    const before = termsNow.map((x) => x.address);
    firstBefore ??= before;
    loc = open(anchor, id);
    const terminal = F.pickNewTerminal(before, termsNow, anchor.tab);
    assert.equal(terminal?.address, `t-${id}`, `${id}'s own terminal`);
    picked.push(terminal.address);
    // The second launch follows the new pane; the third is pressed from the panel again.
    if (id === "p3") loc = { tab: "tab1", pane: "m1" };
  }
  assert.deepEqual(picked, ["t-p2", "t-p3", "t-p4"]);
  // Every new pane is in tab1, and no tab was added.
  assert.deepEqual(panesNow.filter((p) => p.tab === "tab1" && !p.mod).map((p) => p.pane), ["p1", "p2", "p3", "p4"]);
  assert.deepEqual([...new Set(panesNow.map((p) => p.tab))], ["tab2", "tab1"]);
  // Without a fresh snapshot per launch, the earlier launches' terminals look new too.
  assert.equal(F.pickNewTerminal(firstBefore, termsNow, "tab1"), null);
});

test("main.js keeps every notice through nextNotice, by launch, and counts prompts still to be sent", () => {
  const main = readFileSync(new URL("../mods/herdr-github/main.js", import.meta.url), "utf8");
  assert.match(main, /say\(tone, text, url = null, from = null\) \{ this\.notice = nextNotice\(this\.notice, \{ tone, text, url, from \}\); \}/);
  assert.match(main, /this\.delivering\+\+;\s*cx\.spawn\(/);
  assert.match(main, /finally \{ this\.delivering--; cx\.notify\(\); \}/);
  assert.match(main, /keepsNotice\(this\.notice, this\.acting \|\| this\.delivering > 0\)/);
  // A new launch clears the notice before its first word, so its progress shows.
  assert.match(main, /const id = \+\+this\.launches, say = [^\n]*\n(\s*\/\/[^\n]*\n)*\s*this\.notice = null;\n\s*if \(!root\) return say\(/);
  // Inside a launch, every notice carries the launch's id: this.say is called only by its say.
  const body = main.slice(main.indexOf("async launch("), main.indexOf("async readStore("));
  assert.deepEqual(body.match(/this\.say\([^)]*\)/g), ["this.say(tone, text, url, id)"]);
});

// ── Refresh (#42) ───────────────────────────────────────────────────────────

test("refreshGate: a running refresh blocks the timer's until it ends or hangs; a new folder replaces it at once", () => {
  const gate = F.refreshGate();
  const a = gate.begin(1000, {}, 300, 50);
  assert.equal(a, 1);
  assert.equal(gate.running, true);
  // Still running, not hung: the timer's refresh waits.
  assert.equal(gate.begin(1200, {}, 300, 50), null);
  // Hung (300 ms here): the next one starts.
  const b = gate.begin(1300, {}, 300, 50);
  assert.equal(b, 2);
  // A new folder: right away, even with the grace not over.
  const c = gate.begin(1301, { moved: true }, 300, 50);
  assert.equal(c, 3);
  assert.equal(gate.current(a), false);
  assert.equal(gate.current(c), true);
  // A replaced refresh ending changes nothing: the latest one is still running.
  assert.equal(gate.end(a), false);
  assert.equal(gate.end(b), false);
  assert.equal(gate.running, true);
  assert.equal(gate.begin(1302, {}, 300, 50), null);
  assert.equal(gate.end(c), true);
  assert.equal(gate.running, false);
  assert.equal(gate.begin(1303, {}, 300, 50), 4);
});

test("refreshGate: a press starts one at once when none runs, and replaces a running one only after the grace (#45)", () => {
  const gate = F.refreshGate();
  // None running: the press starts one right away.
  assert.equal(gate.begin(1000, { press: true }, 300, 50), 1);
  // Pressed again within the grace: nothing new starts, the running one goes on.
  assert.equal(gate.begin(1001, { press: true }, 300, 50), null);
  assert.equal(gate.begin(1049, { press: true }, 300, 50), null);
  assert.equal(gate.current(1), true);
  // Past the grace, a press replaces it: a refresh that never ends doesn't hold the panel (#42).
  assert.equal(gate.begin(1050, { press: true }, 300, 50), 2);
  assert.equal(gate.current(1), false);
  // The grace starts again from the new refresh.
  assert.equal(gate.begin(1060, { press: true }, 300, 50), null);
  // Ended: the next press starts one at once, grace or not.
  assert.equal(gate.end(2), true);
  assert.equal(gate.begin(1061, { press: true }, 300, 50), 3);
});

test("refreshGate: a burst of presses, as held r repeats, starts at most one refresh per grace (#45)", () => {
  const gate = F.refreshGate();
  // 30 presses a second for 10 s while the refresh never ends, with the default grace.
  let starts = 0;
  for (let t = 0; t <= 10000; t += 33) if (gate.begin(t, { press: true }) !== null) starts++;
  assert.ok(F.REFRESH.graceMs >= 1000, "a grace of at least a second");
  assert.ok(starts <= 1 + Math.floor(10000 / F.REFRESH.graceMs), `${starts} refreshes`);
  assert.ok(starts >= 2, "a hung refresh is still replaced");
  // The grace is far shorter than the hung limit: a press still recovers from a hung refresh long before the timer would.
  assert.ok(F.REFRESH.graceMs * 10 <= F.REFRESH.hungMs);
});

test("refreshGate: the limit is past the slowest real refresh, four steps of a 60 s timeout", () => {
  assert.ok(F.REFRESH.hungMs > 4 * 60000);
  const gate = F.refreshGate();
  gate.begin(0);
  assert.equal(gate.begin(4 * 60000), null);
  assert.equal(gate.begin(F.REFRESH.hungMs), 2);
});

// An exec over scripted answers: by program and first argument, or hold, which never answers.
function fakeExec(answers) {
  const calls = [];
  const exec = (cmd, args, opts) => {
    calls.push([cmd, ...args, opts.cwd]);
    const a = answers[`${cmd} ${args[0]}`] ?? answers[cmd];
    if (a === "hold") return new Promise(() => {});
    if (a instanceof Error) return Promise.reject(a);
    return Promise.resolve({ code: 0, stdout: "", stderr: "", ...a });
  };
  return { exec, calls };
}

const GH = {
  "git rev-parse": { stdout: "/r\n" },
  "git remote": { stdout: "origin\tgit@github.com:o/p.git (fetch)\n" },
  "gh repo": { stdout: JSON.stringify({ nameWithOwner: "o/p", url: "https://github.com/o/p" }) },
  "gh pr": { stdout: "[]" },
  "gh issue": { stdout: "[]" },
  "gh label": { stdout: "[]" },
};

test("readRepo: reads the repo, its lists and the forge, and remembers which forge answered", async () => {
  const { exec, calls } = fakeExec(GH);
  const forges = new Map();
  const found = await F.readRepo({ cwd: "/r/sub", exec, forges, current: () => true });
  assert.equal(found.root, "/r");
  assert.equal(found.forge, F.FORGES.github);
  assert.equal(found.fetched, true);
  assert.equal(found.error, null);
  assert.deepEqual([found.prs, found.issues], [[], []]);
  assert.equal(forges.get("|github.com"), "github");
  // git runs in the folder, then in the root; gh in the root.
  assert.equal(calls[0].at(-1), "/r/sub");
  assert.ok(calls.slice(1).every((c) => c.at(-1) === "/r"));
});

test("readRepo: says what's wrong with the folder, and why it couldn't be read", async () => {
  const no = await F.readRepo({ cwd: "/x", exec: fakeExec({ git: { code: 128 } }).exec, forges: new Map(), current: () => true });
  assert.equal(no.error, "Not a git repository");
  const local = await F.readRepo({ cwd: "/x", exec: fakeExec({ git: { stdout: "/x\n" } }).exec, forges: new Map(), current: () => true });
  assert.equal(local.error, "No GitHub or GitLab remote");
  assert.equal(local.root, "/x");
  const away = await F.readRepo({ cwd: "/x", on: "box", exec: fakeExec({ git: new Error("unreachable") }).exec, forges: new Map(), current: () => true });
  assert.deepEqual(away, { error: "Can't reach box: unreachable" });
});

test("readRepo: a refresh replaced while it ran answers nothing, whichever step it was on", async () => {
  for (const step of ["git rev-parse", "git remote", "gh repo"]) {
    let wanted = true;
    const { exec } = fakeExec(GH);
    // Replaced while this step runs.
    const slow = (cmd, args, opts) => { if (`${cmd} ${args[0]}` === step) wanted = false; return exec(cmd, args, opts); };
    const forges = new Map();
    assert.equal(await F.readRepo({ cwd: "/r", exec: slow, forges, current: () => wanted }), null, step);
    assert.equal(forges.size, 0, step);
  }
  // Nor an error from a step that failed after it was replaced.
  let wanted = true;
  const failing = () => { wanted = false; return Promise.reject(new Error("gone")); };
  assert.equal(await F.readRepo({ cwd: "/r", exec: failing, forges: new Map(), current: () => wanted }), null);
});

test("main.js refreshes through the gate: the buttons press, a new folder moves, and only the latest stops the spinner", () => {
  const main = readFileSync(new URL("../mods/herdr-github/main.js", import.meta.url), "utf8");
  const fn = main.slice(main.indexOf("refresh(cx, fromRender = false, force = false) {"));
  const refresh = fn.slice(0, fn.indexOf("\n  }\n") + 4);
  assert.doesNotMatch(refresh, /if \(this\.loading\) return/);
  // A press and a new folder stay apart: only the folder skips the grace (#45).
  assert.match(refresh, /const n = this\.gate\.begin\(Date\.now\(\), \{ press: force, moved \}\);\s*if \(n === null\) return;/);
  assert.match(refresh, /const current = \(\) => this\.gate\.current\(n\) && keyOf\(this\.loc\) === context;/);
  assert.match(refresh, /if \(!found \|\| !current\(\)\) return;/);
  assert.match(refresh, /finally \{\n(\s*\/\/[^\n]*\n)*\s*if \(this\.gate\.end\(n\)\) this\.loading = false;/);
  assert.doesNotMatch(refresh, /finally \{ this\.loading = false;/);
  // The refresh button, r and the refresh command force one; the timer doesn't.
  assert.match(main, /else if \(c === "refresh"\) this\.refresh\(cx, false, true\);/);
  assert.match(main, /else if \(k === "r"\) this\.refresh\(cx, false, true\);/);
  assert.match(main, /"Refresh", \(_e, cx\) => this\.refresh\(cx, false, true\)\)/);
  // The timer doesn't press: it never replaces a running refresh before it hangs.
  assert.match(main, /cx\.timer\.every\(TICK_MS, \(cx\) => \{ if \(this\.visible\(\) && refreshDue\(this\.every, this\.fetchedAt, Date\.now\(\)\)\) this\.refresh\(cx\); \}\);/);
});

// ── Refresh interval (#44) ──────────────────────────────────────────────────

test("main.js refreshes on its own only when the chosen interval says so, and never in manual (#44)", () => {
  const main = readFileSync(new URL("../mods/herdr-github/main.js", import.meta.url), "utf8");
  assert.doesNotMatch(main, /\bSTALE\b/);
  // Both timed paths, the timer and render's check, ask refreshDue; a new folder still loads at once.
  const tick = Number(/const TICK_MS = (\d+);/.exec(main)?.[1]);
  assert.ok(tick > 0 && tick <= 30000 / 3, `a tick of ${tick} ms against the 30 s interval`);
  assert.match(main, /cx\.timer\.every\(TICK_MS, \(cx\) => \{ if \(this\.visible\(\) && refreshDue\(this\.every, this\.fetchedAt, Date\.now\(\)\)\)/);
  assert.match(main, /if \(this\.visible\(\) && \(keyOf\(this\.loc\) !== this\.context \|\| refreshDue\(this\.every, this\.fetchedAt, Date\.now\(\)\)\)\) this\.refresh\(cx, true\);/);
  assert.equal(main.match(/refreshDue\(/g).length, 2);
});

test("main.js keeps the interval, and t, the header's interval button and the interval command step it (#44)", () => {
  const main = readFileSync(new URL("../mods/herdr-github/main.js", import.meta.url), "utf8");
  // Read back when the panel opens, as the view is; anything unknown is the default.
  assert.match(main, /this\.every = parseRefresh\(localStorage\.getItem\("refresh"\)\);/);
  const fn = main.slice(main.indexOf("  cycleRefresh(cx) {"));
  const cycle = fn.slice(0, fn.indexOf("\n  }\n") + 4);
  assert.match(cycle, /this\.every = nextRefresh\(this\.every\);\s*localStorage\.setItem\("refresh", this\.every\);/);
  assert.match(cycle, /this\.say\("ok", refreshNotice\(this\.every\)\);/);
  assert.match(main, /else if \(k === "t"\) this\.cycleRefresh\(cx\);/);
  assert.match(main, /else if \(c === "interval"\) this\.cycleRefresh\(cx\);/);
  assert.match(main, /this\.chip\(t, "hg-interval", this\.every === "manual" \? "Manual" : this\.every, false,\s*\(_e, cx\) => \{ if \(!this\.closeMenu\(cx\)\) this\.cycleRefresh\(cx\); \}\)/);
  // Named for a screen reader, and left out of a narrow header, where t still works.
  assert.match(main, /\.accessibility_label\(`Refresh interval: \$\{this\.every\}\. Activate to change it\.`\)/);
  assert.match(main, /\.when\(!st && !help && width >= INTERVAL_MIN_W, \(el\) => el\.child\(this\.chip\(t, "hg-interval"/);
  assert.match(main, /const width = this\.width \?\? 368, wide = width >= WIDE_W;/);
  // Its key hints show the interval at any width, in room reckoned from the panel's (#47).
  assert.match(main, /: !st \? listHints\(\{[^\n]*every: this\.every, room: hintRoom\(width\) \}\)/);
  // The refresh button still presses, in manual too.
  assert.match(main, /"Refresh", \(_e, cx\) => this\.refresh\(cx, false, true\)\)/);
});

// ── The plugin's version and commit (#49) ──────────────────────────────────

test("main.js looks up its commit once, in its own folder on this computer, and shows it in the profiles view (#49)", () => {
  const main = readFileSync(new URL("../mods/herdr-github/main.js", import.meta.url), "utf8");
  assert.match(main, /import \{[^}]*\bappHome\b[^}]*\} from "herdr";/);
  // Once per load of the code, by the first copy's init: git on this computer (no
  // `on`), in the mod's folder under the app's; a failure is unknown.
  assert.match(main, /^let commitLookup = null;$/m);
  const fn = main.slice(main.indexOf("  init(_props, cx) {"));
  const init = fn.slice(0, fn.indexOf("\n  }\n") + 4);
  assert.match(init, /this\.commit = undefined;\s*commitLookup \?\?= exec\("git", COMMIT_ARGS, \{ cwd: `\$\{appHome\(\)\}\/mods\/\$\{MOD\}`, timeout: 5000 \}\)\.then\(\(r\) => parseCommit\(r, `mods\/\$\{MOD\}\/`\), \(\) => null\);/);
  assert.match(init, /cx\.spawn\(async \(cx\) => \{ this\.commit = await commitLookup; cx\.notify\(\); \}\);/);
  assert.equal(main.match(/COMMIT_ARGS/g).length, 2, "imported, and run once");
  assert.equal(main.match(/commitLookup = /g).length, 1, "set in one place only");
  assert.match(main, /const MOD = "herdr-github";/);
  // The profile list's last line: it keeps its height when the list overflows.
  const list = main.slice(main.indexOf("  profileList(t) {"));
  assert.match(list.slice(0, list.indexOf("\n  }\n")), /\.child\(div\(\)\.flex_none\(\)[^\n]*\.truncate\(\)[^\n]*\.child\(versionLine\(PLUGIN_VERSION, this\.commit\)\)\);$/);
});

// ── Merging a pull request (#51) ────────────────────────────────────────────

test("mergeStrategy: squash, else a merge commit, else rebase, as the repo allows; null when none is allowed or gh didn't say", () => {
  for (const squash of [true, false]) for (const merge of [true, false]) for (const rebase of [true, false]) {
    const want = squash ? "squash" : merge ? "merge" : rebase ? "rebase" : null;
    assert.equal(F.mergeStrategy({ merges: { squash, merge, rebase } }), want, JSON.stringify({ squash, merge, rebase }));
  }
  // Unknown is never allowed: no repo, no merges, or values that aren't true.
  for (const repo of [null, undefined, {}, { name: "o/p" }, { merges: null }, { merges: {} }, { merges: { squash: "true", merge: 1, rebase: undefined } }]) {
    assert.equal(F.mergeStrategy(repo), null, JSON.stringify(repo));
  }
  assert.deepEqual(F.MERGE_NAMES, { squash: "squash", merge: "merge commit", rebase: "rebase" });
});

test("mergeArgs: the number, the method's flag, and the head to match when it's a commit hash; nothing else", () => {
  const sha1 = "0123456789abcdef0123456789abcdef01234567", sha256 = "ab".repeat(32);
  assert.deepEqual(F.mergeArgs(12, "squash", sha1), ["pr", "merge", "12", "--squash", "--match-head-commit", sha1]);
  assert.deepEqual(F.mergeArgs(12, "merge", sha256), ["pr", "merge", "12", "--merge", "--match-head-commit", sha256]);
  assert.deepEqual(F.mergeArgs(12, "rebase", sha1), ["pr", "merge", "12", "--rebase", "--match-head-commit", sha1]);
  // No head, or one that isn't a lowercase hash, leaves the check out rather than pass it on.
  for (const head of [undefined, null, "", "abc123", sha1.toUpperCase().replace(/[0-9]/g, "A"), `${sha1} --admin`, `--admin`, sha1.slice(0, 39), 12]) {
    assert.deepEqual(F.mergeArgs(12, "squash", head), ["pr", "merge", "12", "--squash"], String(head));
  }
  // Integers only: never text from a title or body.
  for (const n of [0, -1, 1.5, "12", "12; rm -rf ~", NaN, Infinity, 2 ** 53, null, undefined]) {
    assert.throws(() => F.mergeArgs(n, "squash", sha1), /not a number/, String(n));
  }
  for (const s of ["SQUASH", "--squash", "auto", "admin", "", undefined, null, "squash; id", "toString", "__proto__", "constructor"]) {
    assert.throws(() => F.mergeArgs(12, s, sha1), /not a merge method/, String(s));
  }
  // Never the flags that touch your local branches or wait for checks.
  for (const s of ["squash", "merge", "rebase"]) {
    const args = F.mergeArgs(12, s, sha1);
    for (const flag of ["--delete-branch", "-d", "--auto", "--admin"]) assert.ok(!args.includes(flag), `${s} ${flag}`);
  }
});

test("mergeGuard: a refresh that began before a merge finished doesn't list it again; one that began after is gh's word on it", () => {
  const g = F.mergeGuard(), pr = (number) => ({ number });
  const list = [pr(10), pr(12), pr(13)];
  const stale = g.begin();
  g.add("/r", 12);
  // The refresh that was running when #12 was merged answers with it still open.
  assert.deepEqual(g.filter(list, "/r", stale).map((p) => p.number), [10, 13]);
  // Another repo's #12 is another pull request.
  assert.deepEqual(g.filter(list, "/other", stale).map((p) => p.number), [10, 12, 13]);
  // A refresh begun after the merge: gh's answer stands, and the merge is forgotten,
  // so an older answer can't bring it back later either way.
  const fresh = g.begin();
  assert.deepEqual(g.filter([pr(10), pr(13)], "/r", fresh).map((p) => p.number), [10, 13]);
  assert.deepEqual(g.filter(list, "/r", stale).map((p) => p.number), [10, 12, 13]);
  // Still listed after a merge (a merge queue, say): shown, not hidden for good.
  const g2 = F.mergeGuard();
  g2.add("/r", 12);
  assert.deepEqual(g2.filter(list, "/r", g2.begin()).map((p) => p.number), [10, 12, 13]);
  assert.deepEqual(g.filter(undefined, "/r", fresh), []);
});

test("readRepo: the repo's merge methods and each pull request's head commit come through", async () => {
  assert.match(F.FORGES.github.repoArgs.join(" "), /--json nameWithOwner,url,squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed,deleteBranchOnMerge,defaultBranchRef$/);
  assert.ok(F.FORGES.github.prArgs.at(-1).split(",").includes("headRefOid"));
  const head = "f".repeat(40);
  const { exec } = fakeExec({
    ...GH,
    "gh repo": { stdout: JSON.stringify({ nameWithOwner: "o/p", url: "https://github.com/o/p", squashMergeAllowed: false, mergeCommitAllowed: false, rebaseMergeAllowed: true }) },
    "gh pr": { stdout: JSON.stringify([{ number: 4, title: "t", headRefName: "b", headRefOid: head, url: "u" }]) },
  });
  const found = await F.readRepo({ cwd: "/r", exec, forges: new Map(), current: () => true });
  assert.deepEqual(found.repo, { name: "o/p", url: "https://github.com/o/p", merges: { squash: false, merge: false, rebase: true }, autoDelete: false, defaultBranch: null });
  assert.equal(found.prs[0].head, head);
  assert.equal(F.mergeStrategy(found.repo), "rebase");
  assert.deepEqual(F.mergeArgs(found.prs[0].number, F.mergeStrategy(found.repo), found.prs[0].head), ["pr", "merge", "4", "--rebase", "--match-head-commit", head]);
  // GitLab's repo names none: glab merges by the project's own method.
  assert.equal(F.mergeStrategy(F.FORGES.gitlab.repo({ path_with_namespace: "g/p", web_url: "u" })), null);
  assert.equal(F.FORGES.gitlab.mergeMethod(), "the project's merge method");
});

test("panel.js's copy of the merge rules is forge.js's", () => {
  const panel = createRequire(import.meta.url)("../panel.js");
  assert.deepEqual(panel.FORGES.github.repoArgs, F.FORGES.github.repoArgs);
  assert.deepEqual(panel.FORGES.github.prArgs, F.FORGES.github.prArgs);
  const r = { nameWithOwner: "o/p", url: "u", squashMergeAllowed: true, mergeCommitAllowed: false, rebaseMergeAllowed: true };
  assert.deepEqual(panel.FORGES.github.repo(r), F.FORGES.github.repo(r));
  for (const merges of [{ squash: true }, { merge: true }, { rebase: true }, {}, null]) {
    assert.equal(panel.mergeStrategy({ merges }), F.mergeStrategy({ merges }));
  }
  for (const [n, s, h] of [[3, "squash", "a".repeat(40)], [3, "merge", "x"], [3, "rebase", null]]) assert.deepEqual(panel.mergeArgs(n, s, h), F.mergeArgs(n, s, h));
  for (const [n, s] of [["3", "squash"], [3, "admin"]]) {
    assert.throws(() => panel.mergeArgs(n, s));
    assert.throws(() => F.mergeArgs(n, s));
  }
});

test("main.js has no Resolve or Review button in its header, and a Merge chip on each GitHub pull request row (#51)", () => {
  const main = readFileSync(new URL("../mods/herdr-github/main.js", import.meta.url), "utf8");
  // The header's button is gone: a and the commands press the selected row's action.
  assert.doesNotMatch(main, /id\("hg-act"\)/);
  assert.doesNotMatch(main, /this\.act\(cx, view, this\.sel\[view\], "header"\)/);
  assert.match(main, /else if \(k === "a"\) this\.act\(cx, this\.view, this\.sel\[this\.view\], "header"\);/);
  assert.match(main, /else if \(c === "resolve" \|\| c === "review" \|\| c === "act"\) \{ this\.handle\.focus\(\); this\.act\(cx, this\.view, this\.sel\[this\.view\], "header"\); \}/);
  // The rows' own Review and Resolve buttons, and beside a pull request's, its Merge
  // chip, on GitLab too; beside an issue's, its Close chip.
  const body = (head) => { const fn = main.slice(main.indexOf(head)); return fn.slice(0, fn.indexOf("\n  }\n")); };
  assert.match(main, /this\.rowChip\(t, `hg-\$\{view\}-act-\$\{item\.number\}`/);
  assert.match(main, /\.when\(merge, \(el\) => el\.child\(this\.mergeChip\(t, item\.number\)\)\)/);
  assert.match(main, /\.when\(close, \(el\) => el\.child\(this\.closeChip\(t, item\.number\)\)\)/);
  // Each row's buttons: none in Auto-pilot mode, where an issue row is its checkbox.
  const row = body("  row(t, index, item, rowIcon, iconColor, meta, trailing) {");
  assert.match(row, /const merge = !ap && view === "prs" && this\.mergeable\(item\), close = !ap && view === "issues" && this\.closable\(item\);/);
  assert.match(row, /this\.layoutRow\(item, buttons, menu\)/);
  // Merge or Close moves to a line of its own when its asking form won't fit beside the
  // action, reckoned from the asking form so a press doesn't change the row's height;
  // the row counts that line.
  assert.match(row, /const asking = merge \? `Confirm merge \$\{this\.forge\?\.mark \?\? "#"\}\$\{item\.number\}` : close \? `Confirm close #\$\{item\.number\}` : null;/);
  assert.match(row, /const split = Boolean\(action && asking\) && chipWidth\(`\$\{action\.label\} #\$\{action\.number\}`\) \+ 6 \+ chipWidth\(asking\) > \(this\.width \?\? 368\) - 50;/);
  assert.match(row, /const buttons = split \? 2 : action \|\| merge \|\| close \? 1 : 0;/);
  assert.match(row, /\.when\(!split, asks\)\)\)\s*\.when\(split, \(el\) => el\.child\(asks\(line\(\)\)\)\)/);
  assert.match(main, /buttons \* \(GAP \+ ACT_H\)/);
  assert.match(main, /const chipWidth = \(label\) => 18 \+ Math\.ceil\(label\.length \* 11\.5 \* 0\.58\);/);
  const chip = body("  rowChip(t, id, label, tip, armed, press) {");
  assert.match(chip, /div\(\)\.id\(id\)/);
  // Its press and click stop there, so the row doesn't open in the browser as well.
  assert.match(chip, /\.on_mouse_down\("left", \(_e, cx\) => cx\.stop_propagation\(\)\)/);
  assert.match(chip, /\.on_click\(\(_e, cx\) => \{ cx\.stop_propagation\(\); this\.handle\.focus\(\); if \(!this\.closeMenu\(cx\)\) press\(cx\); \}\)/);
  assert.match(body("  mergeChip(t, number) {"), /this\.rowChip\(t, `hg-prs-merge-\$\{number\}`, merging \? `Merging \$\{ref\}…` : armed \? `Confirm merge \$\{ref\}` : `Merge \$\{ref\}`, tip, armed, \(cx\) => this\.pressMerge\(cx, number\)\)/);
  assert.match(body("  closeChip(t, number) {"), /this\.rowChip\(t, `hg-issues-close-\$\{number\}`, closing \? `Closing #\$\{number\}…` : armed \? `Confirm close #\$\{number\}` : `Close #\$\{number\}`, tip, armed, \(cx\) => this\.pressClose\(cx, number\)\)/);
});

test("main.js merges through the forge's CLI on the repo's machine, once a second press confirms, and keeps a merged pull request out of a stale refresh (#51)", () => {
  const main = readFileSync(new URL("../mods/herdr-github/main.js", import.meta.url), "utf8");
  const body = (head) => { const fn = main.slice(main.indexOf(head)); return fn.slice(0, fn.indexOf("\n  }\n")); };
  const press = body("  pressMerge(cx, number) {");
  assert.match(press, /if \(this\.acting \|\| this\.menu\) return;/);
  // The second press merges only what the first one asked about, in the same repo,
  // at the head the first press saw (#51).
  assert.match(press, /const armed = this\.armedFor\(number\);\s*if \(armed\) \{\s*this\.confirm = null;\s*(\/\/[^\n]*\n\s*)*return this\.merge\(cx, number, armed\.head\);\s*\}/);
  assert.match(press, /this\.confirm = \{ kind: "merge", number, root: this\.root, head: this\.prs\[index\]\.head \?\? null, mark: this\.forge\.mark \};/);
  // The first press leaves the notice alone, so the list keeps its height and the
  // second press lands on Confirm merge; the key hints' line asks instead (#51).
  const asks = press.slice(press.indexOf("const method = this.forge.mergeMethod(this.repo);"));
  const [noStrategy, ask] = asks.split("} else {");
  assert.match(noStrategy, /this\.notice = null;\s*this\.say\("error", noMerge\(/);
  assert.doesNotMatch(ask, /this\.notice|this\.say\(/);
  assert.doesNotMatch(press.slice(0, press.indexOf("const method")), /this\.notice|this\.say\(/);
  assert.doesNotMatch(body("  cancelMerge(cx) {"), /this\.notice/);
  const render = body("  render(cx) {");
  assert.match(render, /const armed = !this\.menu && !st && !help && this\.confirm && this\.confirm\.root === this\.root \? this\.confirm : null;/);
  assert.match(render, /\.child\(armed \? askingHint\(armed, this\.forge\?\.mergeMethod\?\.\(this\.repo\), this\.mergeMode\(\)\) : focused \|\| help \? hints : "Click here for keys"\)\)\);/);
  assert.match(main, /armedFor\(number\) \{ return this\.confirm\?\.kind === "merge" && this\.confirm\.number === number && this\.confirm\.root === this\.root \? this\.confirm : null; \}/);
  assert.match(body("  mergeChip(t, number) {"), /const armed = Boolean\(this\.armedFor\(number\)\)/);
  const merge = body("  merge(cx, number, head) {");
  // By the forge's own rules (gh, or glab on GitLab), in the merge mode read now.
  assert.match(merge, /const mode = this\.mergeMode\(\), listed = \{ \.\.\.pr, head \};\s*const args = forge\.mergeArgs\(number, repo, head, mode\);\s*this\.acting = true;\s*this\.merging = \{ root, number \};/);
  assert.doesNotMatch(merge, /pr\.head/);
  assert.match(merge, /exec\(forge\.cli, a, \{ cwd: root, on \}\)\.catch\(\(e\) => \(\{ code: -1, stdout: "", stderr: cantRun\(forge\.cli, e\) \}\)\)/);
  // Only a pull request the forge says is merged leaves the list.
  assert.match(merge, /const view = await sh\(forge\.viewArgs\(number\)\);/);
  assert.match(merge, /merged = forge\.merged\(JSON\.parse\(view\.stdout\)\)/);
  assert.match(merge, /if \(merged === true\) \{\s*(\/\/[^\n]*\n\s*)*this\.merges\.add\(root, number\);/);
  assert.match(merge, /else if \(merged === false\) this\.say\("ok", `\$\{ref\} will merge when its checks pass or the queue reaches it`\);/);
  // In the merge mode that deletes, the branch goes and the checkout is tidied, with
  // git asking no password.
  assert.match(merge, /if \(mode === "delete"\) \{\s*const branch = await deleteBranch\(forge, sh, ref, repo, listed,/);
  assert.match(merge, /exec\("env", \["GIT_TERMINAL_PROMPT=0", "git", \.\.\.a\], \{ cwd: root, on, timeout: 60000 \}\)/);
  assert.match(merge, /mergedNotice\(branch, await localCleanup\(git, repo, listed\)\)/);
  assert.match(merge, /this\.acting = false;\s*this\.merging = null;\s*if \(done\) this\.refresh\(cx, false, true\);/);
  // The refresh drops what was merged or closed since it began, before the lists are taken.
  const refresh = body("  refresh(cx, fromRender = false, force = false) {");
  assert.match(refresh, /if \(n === null\) return;\n(\s*\/\/[^\n]*\n)*\s*const began = this\.merges\.begin\(\), closeBegan = this\.closes\.begin\(\);/);
  assert.match(refresh, /if \(found\.fetched\) \{\s*found\.prs = this\.merges\.filter\(found\.prs, found\.root, began\);\s*found\.issues = this\.closes\.filter\(found\.issues, found\.root, closeBegan\);/);
  assert.ok(refresh.indexOf("this.closes.filter(") < refresh.indexOf("Object.assign(this, found);"));
  // A move to another folder takes back a press that asked (#51), and leaves Auto-pilot.
  assert.match(refresh, /if \(moved\) \{\s*(\/\/[^\n]*\n\s*)*this\.dropAutopilot\(\);\s*(\/\/[^\n]*\n\s*)*Object\.assign\(this, \{ context, [^\n]*, confirm: null \}\);/);
  // Any key, command or press elsewhere takes back a press that only asked.
  assert.match(main, /\.on_mouse_down\("left", \(_e, cx\) => \{ this\.handle\.focus\(\); this\.cancelMerge\(cx\); \}\)/);
  assert.match(body("  onKey(e, cx) {"), /this\.cancelMerge\(cx\);/);
  assert.match(main, /const c = await nextCommand\(\);\n(\s*\/\/[^\n]*\n)*\s*this\.cancelMerge\(cx\);/);
});

test("main.js closes an issue through the forge's CLI on a second press, and keeps it out of a stale refresh", () => {
  const main = readFileSync(new URL("../mods/herdr-github/main.js", import.meta.url), "utf8");
  const body = (head) => { const fn = main.slice(main.indexOf(head)); return fn.slice(0, fn.indexOf("\n  }\n")); };
  const press = body("  pressClose(cx, number) {");
  assert.match(press, /if \(this\.acting \|\| this\.menu\) return;/);
  assert.match(press, /if \(this\.closeArmedFor\(number\)\) \{\s*this\.confirm = null;\s*return this\.closeIssue\(cx, number\);\s*\}/);
  assert.match(press, /this\.confirm = \{ kind: "close", number, root: this\.root, head: null, mark: "#" \};/);
  // The first press touches no notice: the key hints ask.
  assert.doesNotMatch(press, /this\.notice|this\.say\(/);
  assert.match(main, /closeArmedFor\(number\) \{ return this\.confirm\?\.kind === "close" && this\.confirm\.number === number && this\.confirm\.root === this\.root \? this\.confirm : null; \}/);
  const close = body("  closeIssue(cx, number) {");
  assert.match(close, /const args = forge\.closeArgs\(number\);\s*this\.acting = true;\s*this\.closing = \{ root, number \};\s*this\.say\("info", `Closing \$\{ref\}…`\);/);
  assert.match(close, /r = await exec\(forge\.cli, args, \{ cwd: root, on \}\);/);
  assert.match(close, /this\.closes\.add\(root, number\);/);
  assert.match(close, /this\.closing = null;\s*if \(closed\) this\.refresh\(cx, false, true\);/);
  // y answers the question; m and c ask about the selected row.
  const key = body("  onKey(e, cx) {");
  assert.match(key, /if \(k === "y" && this\.confirm\) \{\s*const c = this\.confirm;\s*if \(c\.kind === "close"\) this\.pressClose\(cx, c\.number\); else this\.pressMerge\(cx, c\.number\);/);
  assert.ok(key.indexOf('k === "y" && this.confirm') < key.indexOf("this.cancelMerge(cx);"), "y is read before any key takes the question back");
  assert.match(key, /else if \(k === "m"\) \{ const p = this\.view === "prs" \? this\.selected\(\) : null; if \(p\) this\.pressMerge\(cx, p\.number\); \}/);
  assert.match(key, /else if \(k === "c"\) \{ const i = this\.view === "issues" && !ap \? this\.selected\(\) : null; if \(i\) this\.pressClose\(cx, i\.number\); \}/);
});

test("main.js keeps the merge mode in its own storage, Delete the branch by default", () => {
  const main = readFileSync(new URL("../mods/herdr-github/main.js", import.meta.url), "utf8");
  assert.match(main, /mergeMode\(\) \{ return parseMergeMode\(localStorage\.getItem\("merge"\)\); \}/);
  assert.match(main, /localStorage\.setItem\("merge", next\);/);
  assert.match(main, /const TABS = \["Profiles", "Buttons", "Merging"\];/);
  assert.match(main, /\["delete", "keep"\]\.map\(\(v\) => this\.chip\(t, `hg-merge-\$\{v\}`, MERGE_MODES\[v\], mode === v,/);
});

test("main.js runs Auto-pilot on the checked issues, in the list's order, with the profile Resolve starts", () => {
  const main = readFileSync(new URL("../mods/herdr-github/main.js", import.meta.url), "utf8");
  const body = (head) => { const fn = main.slice(main.indexOf(head)); return fn.slice(0, fn.indexOf("\n  }\n")); };
  assert.match(main, /autopilotOffered\(\) \{ return this\.view === "issues" && this\.forge\?\.id === "github"; \}/);
  assert.match(body("  checked() {"), /checkedNumbers\(this\.issues, this\.autopilot\.checked\)/);
  const start = body("  startAutopilot(cx) {");
  assert.match(start, /const numbers = this\.checked\(\);\s*if \(!numbers\.length \|\| this\.acting \|\| this\.menu\) return;/);
  assert.match(start, /profileChoices\(store, "resolve"\)/);
  assert.match(start, /resolvePrompt\(store, "autopilot"\)/);
  // Leaving it when it started, and on another list or repo, saying how many were unchecked.
  assert.match(body("  async start(action, profile, template, cx) {"), /if \(started && action\.numbers\) this\.leaveAutopilot\(\);/);
  assert.match(body("  pick(view, cx) {"), /if \(view !== "issues"\) this\.dropAutopilot\(\);/);
  assert.match(body("  dropAutopilot() {"), /leftAutopilot\(this\.labelOf\("autopilot"\), n\)/);
  // A prompt too long once its numbers are in is refused before anything runs.
  const launch = main.slice(main.indexOf("  async launch("), main.indexOf("  async deliver("));
  assert.match(launch, /autopilotTooLong\(custom, action\.numbers, PROMPT_LABELS\.autopilot, PROMPT_MAX\)/);
  assert.ok(launch.indexOf("autopilotTooLong(") < launch.indexOf('run("terminal.open"'));
  // Its pane is named as the terminal panel names it.
  assert.match(launch, /run\("pane\.rename", \{ pane: pane\.pane, name: paneLabel\(action\) \}\)/);
  // p, enter, space and x; the command; the header's ☑.
  const key = body("  onKey(e, cx) {");
  assert.match(key, /else if \(ap && k === "enter"\) this\.startAutopilot\(cx\);/);
  assert.match(key, /else if \(ap && \(k === "space" \|\| k === "x"\)\) this\.toggleCheck\(this\.sel\.issues, cx\);/);
  assert.match(key, /else if \(k === "p"\) this\.toggleAutopilot\(cx\);/);
  assert.match(main, /else if \(c === "autopilot"\)/);
  // From WIDE_W a long custom label is cut rather than squeezing out the title and the buttons after it.
  assert.match(main, /this\.chip\(t, "hg-autopilot", wide \? div\(\)\.min_w\(0\)\.truncate\(\)\.child\(`☑ \$\{this\.labelOf\("autopilot"\)\}`\) : "☑", ap,/);
  assert.match(main, /\.when\(wide, \(el\) => el\.flex_shrink\(1\)\.min_w\(0\)\.max_w\(AUTOPILOT_MAX_W\)\)/);
  assert.match(main, /const AUTOPILOT_MAX_W = 120;/);
  // Glyph-only in a narrow header, so named for a screen reader.
  assert.match(main, /\.accessibility_label\(`\$\{this\.labelOf\("autopilot"\)\}\$\{ap \? " \(on\)" : ""\}\. Activate to toggle\.`\)/);
});

test("main.js shows GitHub's status for a github.com repo, read at most once a minute and never while checked", () => {
  const main = readFileSync(new URL("../mods/herdr-github/main.js", import.meta.url), "utf8");
  const body = (head) => { const fn = main.slice(main.indexOf(head)); return fn.slice(0, fn.indexOf("\n  }\n")); };
  const poll = body("  pollStatus(cx) {");
  assert.match(poll, /if \(checking\(\) \|\| this\.statusing \|\| this\.settings \|\| !this\.visible\(\) \|\| !onGitHubCom\(this\.host, this\.repo\?\.url\) \|\| !statusDue\(this\.status, Date\.now\(\)\)\) return;/);
  assert.match(poll, /Promise\.race\(\[this\.readStatus\(\)\.catch\(\(\) => null\), cx\.sleep\(STATUS_TIMEOUT\)\.then\(\(\) => null\)\]\)/);
  assert.match(poll, /let state = "unknown";/);
  const read = body("  async readStatus() {");
  assert.match(read, /if \(typeof fetch === "function"\)/);
  assert.match(read, /exec\("curl", \["-fsS", "--max-time"/);
  // A fetch that can't reach it falls back to curl, rather than the status staying unknown.
  assert.match(read, /try \{\s*const r = await fetch\(STATUS_URL\);\s*return r\.ok \? await r\.json\(\) : null;\s*\} catch \{\}/);
  // ? opens the key list from the profile menu too.
  assert.match(body("  menuKey(k, cx, m2 = {}) {"), /if \(k === "\?" \|\| \(k === "\/" && m2\.shift\)\) this\.help = "menu";/);
  // Its mark is a glyph alone in a narrow header, so it's named for a screen reader.
  assert.match(body("  statusMark(t, wide) {"), /\.accessibility_label\(`GitHub status: \$\{s\.word\}`\)/);
});

test("main.js keeps what it doesn't show of a profile when it saves one: args and the mcc profile", () => {
  const main = readFileSync(new URL("../mods/herdr-github/main.js", import.meta.url), "utf8");
  const body = (head) => { const fn = main.slice(main.indexOf(head)); return fn.slice(0, fn.indexOf("\n  }\n")); };
  const save = body("  saveForm(cx) {");
  assert.match(save, /const args = f\.args\.split\(\/\\s\+\/\)\.filter\(Boolean\);/);
  assert.match(save, /validateArgs\(args\)/);
  assert.match(save, /const profile = \{ id: f\.id\.trim\(\), name: f\.name\.trim\(\), harness: f\.harness, mccProfile: f\.mccProfile, model: f\.model\.trim\(\), thinking: f\.thinking, \.\.\.\(args\.length \? \{ args \} : \{\}\) \};/);
  assert.match(save, /this\.change\(\(store\) => upsertProfile\(store, profile, f\.prev\)/);
  // Another harness leaves the mcc profile behind.
  assert.match(body("  pickChoice(key, value, cx) {"), /if \(f\.harness !== "mcc"\) f\.mccProfile = "";/);
  // A button's label and prompt go in one write, built from the store it is handed.
  assert.match(body("  saveButton(action, cx) {"), /this\.change\(\(s\) => changed\.reduce\(\(store, f\) => f\.set\(store, action, typed\[f\.key\]\), s\)/);
  // The import builds its profiles from the store the write is handed too.
  assert.match(body("  importSelected(cx) {"), /this\.change\(\(s\) => build\(s\)\.store, info, cx,/);
  // Test runs buildCheck's steps on the space's machine with a 15 s timeout.
  const test = body("  testForm(cx) {");
  assert.match(test, /check = buildCheck\(profile\)/);
  assert.match(test, /r = await exec\(check\.bin, step\.args, \{ cwd, on, timeout: TEST_MS \}\);/);
  assert.match(main, /const TEST_MS = 15000;/);
  // A launch looks for an imported profile's skills in its own mcc profile.
  assert.match(main, /exec\("mcc", \["env", "-q", "--shell", "bash", \.\.\.\(profile\.mccProfile \? \[profile\.mccProfile\] : \[\]\)\], \{ cwd: root, on, timeout: 10000 \}\)/);
  assert.match(main, /const COMMANDS = \{ vibe: "vibe", devin: "devin", opencode: "opencode" \};/);
});

test("main.js offers each harness's models as a chip row, with an add box, Add and Remove that save through change (#54)", () => {
  const main = readFileSync(new URL("../mods/herdr-github/main.js", import.meta.url), "utf8");
  const body = (head) => { const fn = main.slice(main.indexOf(head)); return fn.slice(0, fn.indexOf("\n  }\n")); };
  // It imports the model helpers; the import check above makes sure they exist.
  const imports = /import \{([^}]*)\} from "\.\/profiles\.js"/.exec(main)[1].split(",").map((n) => n.trim());
  for (const n of ["takesModel", "isCustomModel", "modelChoices", "modelKeep", "stepChoice", "addCustomModel", "removeCustomModel"]) assert.ok(imports.includes(n), n);
  // Model is a choice now, not a text field.
  assert.match(main, /const TEXT_FIELDS = \["name", "id", "args"\];/);
  assert.doesNotMatch(main, /this\.field\(t, "model"/);
  assert.match(body("  profileForm(t) {"), /\.child\(this\.modelField\(t\)\)/);
  // Its choices: the harness's, yours, and the edited profile's own, in a chip row
  // whose chips go by their place.
  assert.match(body("  modelValues(f) {"), /modelChoices\(f\.harness, st\.store, modelKeep\(st\.modelFrom, f\.harness\)\)/);
  const field = body("  modelField(t) {");
  assert.match(field, /this\.choices\(t, "Model \(optional\)", "model", this\.modelValues\(f\)/);
  assert.match(field, /\(_v, i\) => i/);
  assert.match(field, /id\("hg-model-new"\)/);
  assert.match(field, /Input\.new\(this\.modelInput\)/);
  assert.match(field, /this\.chip\(t, "hg-model-add", "Add", false, \(_e, cx\) => this\.addOwnModel\(cx\)\)/);
  assert.match(field, /\.when\(own, \(el\) => el\.child\(this\.chip\(t, "hg-model-remove", "Remove", false, \(_e, cx\) => this\.removeOwnModel\(cx\)\)\)\)/);
  assert.match(field, /if \(!takes\)/);
  // Both write through change, which saves only while the file holds what was read.
  assert.match(body("  addOwnModel(cx) {"), /this\.change\(\(s\) => addCustomModel\(s, harness, m\)/);
  assert.match(body("  removeOwnModel(cx) {"), /this\.change\(\(s\) => removeCustomModel\(s, harness, m\)/);
  // Once added, focus leaves the add box for Model, as the terminal leaves add mode,
  // so the next enter saves the profile instead of adding an empty model.
  assert.match(body("  addOwnModel(cx) {"), /if \(this\.settings === st && st\.form === f && this\.inputFocus === "add-model"\) \{\s*this\.inputFocus = null;\s*this\.handle\.focus\(\);/);
  // Removing the edited profile's own model keeps it chosen, so saving keeps it.
  assert.match(body("  removeOwnModel(cx) {"), /m !== modelKeep\(st\.modelFrom, harness\)\) f\.model = "";/);
  // A new harness resets a model it doesn't take; ← and → step through the models.
  assert.match(body("  pickChoice(key, value, cx) {"), /if \(!this\.modelValues\(f\)\.includes\(f\.model\)\) f\.model = "";/);
  assert.match(body("  stepChoice(by, cx) {"), /key === "model" \? this\.modelValues\(f\)/);
  // The add box's enter adds, and its esc goes back to the form, not the list.
  assert.match(main, /this\.modelInput\.on\("submit", \(_e, cx\) => this\.addOwnModel\(cx\)\);/);
  assert.match(body("  settingsKey(k, m, cx) {"), /if \(k === "escape" && typing && \(st\.mode !== "edit" \|\| this\.inputFocus === "add-model"\)\)/);
  // Its key hints say so while it has the keys, as the terminal's do, before the form's own.
  const hints = /const hints = [\s\S]*?;\n/.exec(body("  render(cx) {"))[0];
  assert.match(hints, /st\.mode === "edit" && this\.inputFocus === "add-model" \? "↑↓ field · type the model · ⏎ add · esc to Model"/);
  assert.ok(hints.indexOf('this.inputFocus === "add-model"') < hints.indexOf("⏎ save · esc back"));
  // A long model's chip fits the row: it shrinks, its name truncates, "custom" stays
  // after it, and the tooltip holds the full name. Only the model row does this.
  assert.match(body("  choices(t, "), /\.when\(Boolean\(fit\), \(el\) => el\.flex_shrink\(1\)\.min_w\(0\)\.max_w_full\(\)\.tooltip\(fit\(v\)\)\)/);
  assert.match(field, /div\(\)\.min_w\(0\)\.truncate\(\)\.child\(v \|\| "harness default"\)/);
  assert.match(field, /isCustomModel\(st\.store, f\.harness, v\), \(el\) => el\.child\(div\(\)\.flex_none\(\)[^\n]*"· custom"/);
  assert.match(field, /"← → to change", \(v\) => v \|\| "harness default"\);/);
  const form = body("  profileForm(t) {");
  assert.match(form, /this\.choices\(t, "Harness", "harness", HARNESSES, \(h\) => HARNESS_NAMES\[h\]\)\)/);
  assert.match(form, /this\.choices\(t, "Thinking \(optional\)", "thinking", levels, \(v\) => v \|\| "harness default"\)/);
});

// ── The rules the app took from the terminal panel (rex-github parity) ─────────

test("FORGES: GitHub's repo and pull requests carry what a merge's branch deletion needs; GitLab's merge request its head", () => {
  assert.deepEqual(F.FORGES.github.repo({ nameWithOwner: "o/p", url: "u", squashMergeAllowed: true, deleteBranchOnMerge: true, defaultBranchRef: { name: "main" } }),
    { name: "o/p", url: "u", merges: { squash: true, merge: undefined, rebase: undefined }, autoDelete: true, defaultBranch: "main" });
  assert.equal(F.FORGES.github.repo({ defaultBranchRef: null }).defaultBranch, null);
  assert.ok(F.FORGES.github.prArgs.at(-1).split(",").includes("isCrossRepository"));
  assert.ok(F.FORGES.github.prArgs.at(-1).split(",").includes("baseRefName"));
  const pr = F.FORGES.github.toPr({ number: 3, title: "t", isCrossRepository: false, baseRefName: "main", headRefName: "b" });
  assert.equal(pr.cross, false);
  assert.equal(pr.base, "main");
  assert.equal(F.FORGES.github.toPr({ number: 3, title: "t" }).cross, null);
  assert.equal(F.FORGES.gitlab.toPr({ iid: 3, title: "t", sha: "f".repeat(40) }).head, "f".repeat(40));
  // Merging, closing and asking what became of a merge, by the number alone.
  const head = "a".repeat(40), repo = { merges: { rebase: true } };
  assert.deepEqual(F.FORGES.github.mergeArgs(3, repo, head), ["pr", "merge", "3", "--rebase", "--match-head-commit", head]);
  assert.equal(F.FORGES.github.mergeMethod(repo), "rebase");
  assert.equal(F.FORGES.github.mergeMethod({}), null);
  assert.deepEqual(F.FORGES.github.viewArgs(3), ["pr", "view", "3", "--json", "state"]);
  assert.deepEqual(F.FORGES.gitlab.viewArgs(3), ["mr", "view", "3", "--output", "json"]);
  assert.deepEqual(F.FORGES.github.closeArgs(12), ["issue", "close", "12"]);
  assert.deepEqual(F.FORGES.gitlab.closeArgs(12), ["issue", "close", "12"]);
  for (const f of [F.FORGES.github, F.FORGES.gitlab]) {
    assert.throws(() => f.closeArgs("12; rm"));
    assert.throws(() => f.viewArgs(0));
  }
  assert.equal(F.FORGES.github.merged({ state: "MERGED" }), true);
  assert.equal(F.FORGES.github.merged({ state: "OPEN" }), false);
  assert.equal(F.FORGES.github.merged({ state: "CLOSED" }), null);
  assert.equal(F.FORGES.gitlab.merged({ state: "merged" }), true);
  assert.equal(F.FORGES.gitlab.merged({ state: "opened" }), false);
  assert.equal(F.FORGES.gitlab.merged(null), null);
  assert.equal(F.FORGES.github.mark, "#");
  assert.equal(F.FORGES.gitlab.mark, "!");
  assert.equal(F.FORGES.gitlab.branchDelete, undefined, "GitLab deletes its own branch, with --remove-source-branch");
});

test("gitlabMergeArgs: --yes, the branch removed unless the mode keeps it, and the head when it's a commit", () => {
  const head = "b".repeat(40);
  assert.deepEqual(F.gitlabMergeArgs(4, head), ["mr", "merge", "4", "--yes", "--remove-source-branch", "--sha", head]);
  assert.deepEqual(F.gitlabMergeArgs(4, null, "keep"), ["mr", "merge", "4", "--yes"]);
  assert.deepEqual(F.gitlabMergeArgs(4, "not-a-sha", "delete"), ["mr", "merge", "4", "--yes", "--remove-source-branch"]);
  assert.deepEqual(F.FORGES.gitlab.mergeArgs(4, null, head, "keep"), ["mr", "merge", "4", "--yes", "--sha", head]);
  assert.throws(() => F.gitlabMergeArgs("4"));
  assert.throws(() => F.gitlabMergeArgs(-1));
});

test("parseMergeMode: keep only when it says keep; anything else deletes", () => {
  assert.equal(F.parseMergeMode("keep"), "keep");
  assert.equal(F.parseMergeMode(" keep\n"), "keep");
  for (const v of ["delete", "", null, undefined, "Keep", "kept", 1]) assert.equal(F.parseMergeMode(v), "delete");
  assert.deepEqual(Object.keys(F.MERGE_MODES), ["delete", "keep"]);
});

test("isBranchName, isRepoName and hostOf: only what git, gh and a URL would take", () => {
  for (const b of ["main", "feat/x", "fix-12", "a.b", "user/feat/deep"]) assert.ok(F.isBranchName(b), b);
  for (const b of ["", "-x", "/x", "x/", "x.", "a..b", "a//b", "a@{1}", "@", "a b", "a~1", "a^", "a:b", "a?", "a*", "a[", "a\\b", ".x", "x/.y", "x.lock", "a/b.lock", "x".repeat(256), null, 3]) {
    assert.equal(F.isBranchName(b), false, String(b));
  }
  assert.ok(F.isRepoName("o/p"));
  assert.ok(F.isRepoName("my-org/my.repo_1"));
  for (const n of ["o", "o/p/q", "./p", "o/..", "o p/x", "", null]) assert.equal(F.isRepoName(n), false, String(n));
  assert.equal(F.hostOf("https://github.com/o/p"), "github.com");
  assert.equal(F.hostOf("https://GHE.Example.com:8443/o/p"), "ghe.example.com:8443");
  assert.equal(F.hostOf("https://user@github.com/o/p"), "github.com");
  assert.equal(F.hostOf("http://h.example"), "h.example");
  for (const u of ["git@github.com:o/p", "ssh://github.com/o/p", "https://-bad/o", "https:///o", "", null, "https://a b/c"]) assert.equal(F.hostOf(u), null, String(u));
});

test("branchDelete: only a merged branch of this repo, never a fork's, its base or the default, and not when GitHub deletes it", () => {
  const repo = { name: "o/p", url: "https://github.com/o/p", autoDelete: false, defaultBranch: "main" };
  const pr = { branch: "feat/a b%", cross: false, base: "main" };
  assert.deepEqual(F.branchDelete(repo, { ...pr, branch: "feat/x" }), { args: ["api", "--hostname", "github.com", "-X", "DELETE", "repos/o/p/git/refs/heads/feat/x"] });
  assert.deepEqual(F.branchDelete(repo, { ...pr, branch: "feat/é" }).args.at(-1), "repos/o/p/git/refs/heads/feat/%C3%A9");
  assert.equal(F.branchDelete({ ...repo, autoDelete: true }, pr), null);
  assert.deepEqual(F.branchDelete(repo, { ...pr, branch: "x", cross: true }), { kept: "it's in a fork" });
  assert.deepEqual(F.branchDelete(repo, { ...pr, branch: "x", cross: null }), { kept: "gh didn't say whether it's in a fork" });
  assert.deepEqual(F.branchDelete(repo, pr), { kept: "its name isn't one git takes" });
  assert.deepEqual(F.branchDelete({ ...repo, defaultBranch: null }, { ...pr, branch: "x" }), { kept: "gh didn't say which branch is the default" });
  assert.deepEqual(F.branchDelete(repo, { ...pr, branch: "x", base: null }), { kept: "gh didn't say which branch is the default" });
  assert.deepEqual(F.branchDelete(repo, { ...pr, branch: "main", base: "dev" }), { kept: "it's the branch it merged into, or the default one" });
  assert.deepEqual(F.branchDelete(repo, { ...pr, branch: "dev", base: "dev" }), { kept: "it's the branch it merged into, or the default one" });
  assert.deepEqual(F.branchDelete({ ...repo, name: "o/p/q" }, { ...pr, branch: "x" }), { kept: "the repo's name or host can't be read" });
  assert.deepEqual(F.branchDelete({ ...repo, url: "git@github.com:o/p" }, { ...pr, branch: "x" }), { kept: "the repo's name or host can't be read" });
  // GitHub Enterprise: its own host.
  assert.equal(F.branchDelete({ ...repo, url: "https://ghe.example.com/o/p" }, { ...pr, branch: "x" }).args[2], "ghe.example.com");
});

test("panel.js's copy of the branch, merge and close rules is forge.js's", () => {
  const panel = createRequire(import.meta.url)("../panel.js");
  const repo = { name: "o/p", url: "https://github.com/o/p", autoDelete: false, defaultBranch: "main" };
  for (const pr of [{ branch: "x", cross: false, base: "main" }, { branch: "x", cross: true, base: "main" }, { branch: "main", cross: false, base: "main" }, { branch: "-x", cross: false, base: "main" }, { branch: "x", cross: null, base: "main" }]) {
    assert.deepEqual(panel.branchDelete(repo, pr), F.branchDelete(repo, pr));
    assert.deepEqual(panel.branchDelete({ ...repo, autoDelete: true }, pr), F.branchDelete({ ...repo, autoDelete: true }, pr));
  }
  const head = "c".repeat(40);
  for (const mode of ["delete", "keep"]) assert.deepEqual(panel.FORGES.gitlab.mergeArgs(7, null, head, mode), F.FORGES.gitlab.mergeArgs(7, null, head, mode));
  for (const id of ["github", "gitlab"]) {
    assert.deepEqual(panel.FORGES[id].viewArgs(7), F.FORGES[id].viewArgs(7));
    assert.deepEqual(panel.FORGES[id].closeArgs(7), F.FORGES[id].closeArgs(7));
    for (const state of ["MERGED", "OPEN", "merged", "opened", "closed"]) assert.equal(panel.FORGES[id].merged({ state }), F.FORGES[id].merged({ state }));
    assert.equal(panel.FORGES[id].mark, F.FORGES[id].mark);
  }
  const r = { nameWithOwner: "o/p", url: "u", squashMergeAllowed: true, deleteBranchOnMerge: true, defaultBranchRef: { name: "trunk" } };
  assert.deepEqual(panel.FORGES.github.repo(r), F.FORGES.github.repo(r));
  const p = { number: 1, title: "t", body: "b", isCrossRepository: false, baseRefName: "main", headRefName: "x", headRefOid: head, updatedAt: "2026-01-01T00:00:00Z", url: "u" };
  assert.deepEqual(panel.FORGES.github.toPr(p), F.FORGES.github.toPr(p));
  const m = { iid: 2, title: "t", description: "d", source_branch: "x", sha: head, updated_at: "2026-01-01T00:00:00Z", web_url: "u" };
  assert.deepEqual(panel.FORGES.gitlab.toPr(m), F.FORGES.gitlab.toPr(m));
  for (const a of [{ key: "resolve", number: 12 }, { key: "autopilot", numbers: [3] }, { key: "autopilot", numbers: [3, 4, 5] }, { key: "autopilot", numbers: [3, 4, 5, 6, 7] }]) {
    assert.equal(panel.paneLabel(a), F.paneLabel(a));
  }
  for (const [kind, skill, action, template] of [["mcc", "idd:auto-pilot", { numbers: [12, 15] }, null], ["codex", "auto-pilot", { numbers: [1] }, null], ["pi", null, { numbers: [1, 2] }, "go {numbers}"], ["claude", "issue-resolver", { number: 7, noun: "issue" }, null], ["claude", null, { number: 7 }, "fix {number}"]]) {
    assert.equal(panel.promptFor(kind, skill, action, template), F.promptFor(kind, skill, action, template));
  }
});

test("deleteBranch: deletes the merged branch on the forge and says how it went; a branch already gone counts as deleted", async () => {
  const repo = { name: "o/p", url: "https://github.com/o/p", autoDelete: false, defaultBranch: "main" };
  const pr = { branch: "feat/x", cross: false, base: "main" };
  const calls = [], said = [];
  const sh = (answer) => async (args) => { calls.push(args); return answer; };
  assert.deepEqual(await F.deleteBranch(F.FORGES.github, sh({ code: 0, stdout: "", stderr: "" }), "#4", repo, pr, (t) => said.push(t)), ["ok", "Merged #4 and deleted its branch feat/x"]);
  assert.deepEqual(calls[0], ["api", "--hostname", "github.com", "-X", "DELETE", "repos/o/p/git/refs/heads/feat/x"]);
  assert.deepEqual(said, ["Merged #4; deleting its branch feat/x…"]);
  assert.deepEqual(await F.deleteBranch(F.FORGES.github, sh({ code: 1, stdout: "", stderr: "HTTP 422: Reference does not exist" }), "#4", repo, pr), ["ok", "Merged #4; its branch feat/x was already deleted"]);
  assert.deepEqual(await F.deleteBranch(F.FORGES.github, sh({ code: 1, stdout: "", stderr: "HTTP 403: forbidden\nmore" }), "#4", repo, pr), ["error", "Merged #4, but couldn't delete its branch feat/x: HTTP 403: forbidden"]);
  // Nothing runs when it stays, when the repo deletes it, or on GitLab.
  calls.length = 0;
  assert.deepEqual(await F.deleteBranch(F.FORGES.github, sh(null), "#4", repo, { ...pr, cross: true }), ["ok", "Merged #4 and kept its branch feat/x: it's in a fork"]);
  assert.deepEqual(await F.deleteBranch(F.FORGES.github, sh(null), "#4", { ...repo, autoDelete: true }, pr), ["ok", "Merged #4"]);
  assert.deepEqual(await F.deleteBranch(F.FORGES.gitlab, sh(null), "!4", {}, pr), ["ok", "Merged !4"]);
  assert.equal(calls.length, 0);
});

// A git that answers from a table: "branch --show-current" → { code, stdout, stderr }.
function fakeGit(table) {
  const calls = [];
  const git = async (args) => {
    const key = args.join(" ");
    calls.push(key);
    const hit = table[key] ?? Object.entries(table).find(([k]) => key.startsWith(k))?.[1];
    if (hit instanceof Error) throw hit;
    return { code: 0, stdout: "", stderr: "", ...hit };
  };
  return { git, calls };
}

test("localCleanup: on the merged branch and clean, back to the default branch, pulled, and the local copy deleted while its tip merged", async () => {
  const head = "d".repeat(40), repo = { defaultBranch: "main" }, pr = { branch: "feat/x", base: "main", head };
  // Checked out on the merged branch: switched, pulled, and the copy deleted only once it isn't checked out.
  let g = fakeGit({ "branch --show-current": { stdout: "feat/x\n" }, "rev-parse": { stdout: head + "\n" } });
  assert.deepEqual(await F.localCleanup(g.git, repo, pr), [{ text: "switched to main", failed: false }, { text: "pulled main", failed: false }, { text: "deleted the local feat/x", failed: false }]);
  assert.deepEqual(g.calls, ["branch --show-current", "status --porcelain", "switch main", "pull --ff-only --prune", "rev-parse --verify --quiet refs/heads/feat/x", "branch -D -- feat/x"]);
  // Uncommitted changes: it stays, and only the deleted branches are pruned.
  g = fakeGit({ "branch --show-current": { stdout: "feat/x" }, "status --porcelain": { stdout: " M a.js\n" } });
  assert.deepEqual(await F.localCleanup(g.git, repo, pr), [{ text: "stayed on feat/x: it has uncommitted changes", failed: false }]);
  assert.deepEqual(g.calls, ["branch --show-current", "status --porcelain", "fetch --prune"]);
  // On another branch: fetch --prune, and a copy whose tip moved since is kept.
  g = fakeGit({ "branch --show-current": { stdout: "other" }, "rev-parse": { stdout: "e".repeat(40) } });
  assert.deepEqual(await F.localCleanup(g.git, repo, pr), [{ text: "kept the local feat/x: its tip isn't the commit that merged", failed: false }]);
  assert.deepEqual(g.calls, ["branch --show-current", "fetch --prune", "rev-parse --verify --quiet refs/heads/feat/x"]);
  // No local copy: nothing to delete.
  g = fakeGit({ "branch --show-current": { stdout: "main" }, "rev-parse": { code: 1 } });
  assert.deepEqual(await F.localCleanup(g.git, repo, pr), [{ text: "pulled main", failed: false }]);
});

test("localCleanup: says which step failed with git's reason, never touches the default branch, and does nothing it can't check", async () => {
  const head = "d".repeat(40), pr = { branch: "feat/x", base: "main", head };
  let g = fakeGit({ "branch --show-current": { stdout: "feat/x" }, "switch": { code: 1, stderr: "hint: x\nerror: Your local changes would be overwritten\n" } });
  const steps = await F.localCleanup(g.git, { defaultBranch: "main" }, pr);
  assert.deepEqual(steps[0], { text: "couldn't switch to main: error: Your local changes would be overwritten", failed: true });
  assert.equal(g.calls.includes("branch -D -- feat/x"), false, "a branch still checked out is never deleted");
  g = fakeGit({ "branch --show-current": { stdout: "main" }, "pull": { code: 1, stderr: "From github.com:o/p\nfatal: Not possible to fast-forward, aborting.\n" }, "rev-parse": { code: 1 } });
  assert.deepEqual(await F.localCleanup(g.git, { defaultBranch: "main" }, pr), [{ text: "couldn't pull main: fatal: Not possible to fast-forward, aborting.", failed: true }]);
  // The default branch isn't known (GitLab): it stays, prunes, and deletes no local branch.
  g = fakeGit({ "branch --show-current": { stdout: "feat/x" } });
  assert.deepEqual(await F.localCleanup(g.git, { defaultBranch: null }, pr), [{ text: "stayed on feat/x: the default branch isn't known", failed: false }]);
  assert.deepEqual(g.calls, ["branch --show-current", "fetch --prune"]);
  // The branch it merged into, the default one, or a name git doesn't take: nothing runs.
  for (const p of [{ ...pr, branch: "main" }, { ...pr, branch: "dev", base: "dev" }, { ...pr, branch: "-rf" }]) {
    g = fakeGit({});
    assert.deepEqual(await F.localCleanup(g.git, { defaultBranch: "main" }, p), []);
    assert.deepEqual(g.calls, []);
  }
  // git that can't start, or a checkout it can't read.
  g = fakeGit({ "branch --show-current": new Error("spawn git ENOENT") });
  assert.deepEqual(await F.localCleanup(g.git, { defaultBranch: "main" }, pr), [{ text: "couldn't read the checkout: git isn't installed", failed: true }]);
  // A failed step makes the merge's notice an error, the merge still said first.
  assert.deepEqual(F.mergedNotice(["ok", "Merged #4 and deleted its branch x"], [{ text: "switched to main", failed: false }, { text: "couldn't pull main: fatal: x", failed: true }]),
    ["error", "Merged #4 and deleted its branch x; switched to main; couldn't pull main: fatal: x"]);
  assert.deepEqual(F.mergedNotice(["ok", "Merged #4"], []), ["ok", "Merged #4"]);
  assert.deepEqual(F.mergedNotice(["error", "Merged #4, but"], [{ text: "pulled main", failed: false }]), ["error", "Merged #4, but; pulled main"]);
});

test("askingHint: the key hints' line asks for the second press, naming the method and what becomes of the branch", () => {
  assert.equal(F.askingHint({ kind: "merge", number: 4, mark: "#" }, "squash", "delete"), "Merge #4 (squash, deletes branch)? y · else cancels");
  assert.equal(F.askingHint({ kind: "merge", number: 3, mark: "!" }, "the project's merge method", "keep"), "Merge !3 (the project's merge method, keeps branch)? y · else cancels");
  assert.equal(F.askingHint({ kind: "close", number: 12 }, null, "delete"), "Close #12? y · else cancels");
});

test("askingHint: at the app's default 368 px the cut line still says what becomes of the branch", async () => {
  const { hintRoom } = await import("../mods/herdr-github/profiles.js");
  const room = hintRoom(368);
  // A squash, deleting, fits whole; for every method and mode the branch's fate is inside the room.
  assert.ok(F.askingHint({ kind: "merge", number: 123, mark: "#" }, "squash", "delete").length <= room);
  assert.ok(F.askingHint({ kind: "close", number: 1234 }, null, "delete").length <= room);
  for (const method of [...Object.values(F.MERGE_NAMES), "the project's merge method"]) {
    for (const [mode, fate] of [["delete", "deletes branch"], ["keep", "keeps branch"]]) {
      const hint = F.askingHint({ kind: "merge", number: 12, mark: "#" }, method, mode);
      assert.ok(hint.indexOf(fate) + fate.length <= room, `${hint} is cut before "${fate}" in ${room} characters`);
      assert.ok(!hint.includes(mode === "keep" ? "deletes" : "keeps"), hint);
    }
  }
});

test("Auto-pilot: the checked issues in the list's order, the ones gone unchecked, and how notices and panes name them", () => {
  const issues = [{ number: 15 }, { number: 3 }, { number: 12 }, { number: "x" }];
  assert.deepEqual(F.checkedNumbers(issues, new Set([12, 15, 99])), [15, 12]);
  assert.deepEqual(F.checkedNumbers(issues, new Set()), []);
  assert.deepEqual(F.checkedNumbers(null, new Set([1])), []);
  const checked = new Set([3, 12, 99]);
  assert.equal(F.pruneChecked(checked, issues), 1);
  assert.deepEqual([...checked], [3, 12]);
  assert.equal(F.issueList([7]), "issue #7");
  assert.equal(F.issueList([1, 2, 3, 4]), "issues #1, #2, #3, #4");
  assert.equal(F.issueList([1, 2, 3, 4, 5]), "issues #1, #2, #3 and 2 more");
  assert.equal(F.paneLabel({ key: "resolve", number: 12 }), "resolve-12");
  assert.equal(F.paneLabel({ key: "autopilot", numbers: [12, 15] }), "autopilot-12-15");
  assert.equal(F.paneLabel({ key: "autopilot", numbers: [12, 15, 16, 17] }), "autopilot-12+3");
  assert.equal(F.leftAutopilot("Auto-pilot", 0), null);
  assert.equal(F.leftAutopilot("Batch", 1), "Left Batch: 1 checked issue unchecked.");
  assert.equal(F.leftAutopilot("Auto-pilot", 3), "Left Auto-pilot: 3 checked issues unchecked.");
  assert.equal(F.autopilotTooLong("x".repeat(500), [1], "Auto-pilot prompt", 500), null);
  assert.equal(F.autopilotTooLong("x".repeat(501), [1, 2], "Auto-pilot prompt", 500), "The Auto-pilot prompt is 501 characters with 2 issues in it, more than 500: check fewer issues, or shorten it");
  assert.deepEqual(F.AUTOPILOT, { label: "Auto-pilot", key: "autopilot", verb: "auto-pilot", skill: "auto-pilot", noun: "issues", button: "Start", profiles: "Resolve" });
});

test("promptFor: Auto-pilot's skill takes --issues 12,15, or your prompt its {numbers}; a custom prompt its {number}", () => {
  assert.equal(F.promptFor("mcc", "idd:auto-pilot", { numbers: [12, 15] }), "/idd:auto-pilot --issues 12,15");
  assert.equal(F.promptFor("claude", "auto-pilot", { numbers: [3] }), "/auto-pilot --issues 3");
  assert.equal(F.promptFor("devin", "auto-pilot", { numbers: [12, 15] }), "Use the auto-pilot skill with --issues 12,15.");
  assert.equal(F.promptFor("codex", null, { numbers: [1, 2] }, "Work on {numbers}, then {numbers}"), "Work on 1,2, then 1,2");
  assert.equal(F.promptFor("pi", null, { number: 9, noun: "issue" }, "Fix #{number} now"), "Fix #9 now");
  assert.throws(() => F.promptFor("mcc", "auto-pilot", { numbers: [] }));
  assert.throws(() => F.promptFor("mcc", "auto-pilot", { numbers: [1, "2; x"] }));
  assert.throws(() => F.promptFor("mcc", null, { number: 0 }, "x {number}"));
});

test("findSkill looks in Devin's own folders too", async () => {
  for (const dir of ["/h/.config/devin/skills", "/h/.config/cognition/skills", "/h/.cognition/skills", "/repo/.cognition/skills", "/repo/.devin/skills"]) {
    assert.equal(await F.findSkill("devin", "issue-resolver", "/repo", fakeIo({ [dir + "/issue-resolver/SKILL.md"]: "x" })), "issue-resolver", dir);
  }
  assert.equal(await F.findSkill("devin", "issue-resolver", "/repo", fakeIo({})), null);
});

test("GitHub's status: githubstatus.com's indicator, a mark of its own for each, for github.com only, read once a minute", () => {
  assert.equal(F.statusState({ status: { indicator: "none" } }), "none");
  assert.equal(F.statusState({ status: { indicator: "critical" } }), "critical");
  for (const j of [null, {}, { status: {} }, { status: { indicator: "weird" } }, { status: { indicator: "__proto__" } }, { status: { indicator: 3 } }]) assert.equal(F.statusState(j), "unknown");
  assert.deepEqual(Object.fromEntries(Object.entries(F.STATUS).map(([k, v]) => [k, v.mark])), { none: "●", minor: "▲", major: "✕", critical: "✕", maintenance: "◆", unknown: "?" });
  assert.equal(F.STATUS.unknown.word, "Status unknown");
  assert.equal(F.STATUS_URL, "https://www.githubstatus.com/api/v2/status.json");
  assert.equal(F.STATUS_TIMEOUT, 10000);
  assert.ok(F.onGitHubCom("github.com", null));
  assert.ok(F.onGitHubCom("my-alias", "https://github.com/o/p"));
  assert.equal(F.onGitHubCom("ghe.example.com", "https://ghe.example.com/o/p"), false);
  assert.equal(F.onGitHubCom("gitlab.com", "https://gitlab.com/g/p"), false);
  assert.equal(F.onGitHubCom(null, null), false);
  assert.ok(F.statusDue(null, 0));
  assert.equal(F.statusDue({ at: 1000 }, 1000 + F.STATUS_POLL - 1), false);
  assert.ok(F.statusDue({ at: 1000 }, 1000 + F.STATUS_POLL));
});

test("listHints: a and what it acts on first, then p, ? keys, m merge or c close, and t with the interval in view at any width", () => {
  const all = F.listHints({ action: { key: "resolve", number: 12 }, pilot: true, press: "c close #12", every: "1m" });
  assert.equal(all, "a resolve #12 · ↑↓ select · ⏎ open · p auto-pilot · ⇥ switch · ? keys · c close #12 · s settings · r refresh · t interval: 1m · o repo · esc close");
  const none = F.listHints({ every: "manual" });
  assert.equal(none, "↑↓ select · ⏎ open · ⇥ switch · ? keys · s settings · r refresh · t interval: manual · o repo · esc close");
  // Narrower, t's bare choice and ? keys move up until they show whole.
  for (const room of [100, 60, 40, 20, 8]) {
    const line = F.listHints({ action: { key: "review", number: 3 }, pilot: false, press: "m merge #3", every: "5m", room });
    const shows = (hint) => [...line].length <= room || [...line.slice(0, line.indexOf(hint) + hint.length)].length < room;
    assert.ok(line.includes("t 5m") || line.includes("t interval: 5m"), line);
    if (room >= 20) assert.ok(shows("? keys") && (shows("t 5m") || shows("t interval: 5m")), `room ${room}: ${line}`);
  }
  assert.equal(F.autopilotHints(), F.AUTOPILOT_KEYS[0]);
  assert.equal(F.autopilotHints(20), "⏎▶ · ␣☑ · esc✕ · ?");
  assert.equal(F.autopilotHints(0), F.AUTOPILOT_KEYS.at(-1));
});

test("KEYMAP: each view's keys for the key list, no key twice in a view, and a title for each", () => {
  for (const [mode, rows] of Object.entries(F.KEYMAP)) {
    assert.ok(F.HELP_TITLES[mode], mode);
    const keys = rows.flatMap(([k]) => k.split(" "));
    assert.equal(new Set(keys).size, keys.length, `${mode}: ${keys.join(" ")}`);
    for (const [k, does] of rows) assert.ok(k && does, mode);
  }
  for (const k of ["m", "c", "y", "p", "?", "a", "s", "r", "t", "o", "⏎"]) assert.ok(F.KEYMAP.main.some(([keys]) => keys.split(" ").includes(k)), k);
});

test("paneFor: the one pane showing a new terminal in its tab, by id with or without the machine prefix", () => {
  const panes = [{ pane: "p1", terminal: "t1", tab: "a" }, { pane: "p2", terminal: "t2", tab: "a" }, { pane: "p3", terminal: "box/t9", tab: "box/b" }, { pane: "p4", terminal: null, mod: "herdr-github", tab: "a" }];
  assert.equal(F.paneFor({ address: "t2" }, panes, "a").pane, "p2");
  assert.equal(F.paneFor({ address: "box/t9" }, panes, "box/b").pane, "p3");
  assert.equal(F.paneFor({ address: "t2" }, panes, "b"), null);
  assert.equal(F.paneFor({ address: "t7" }, panes, "a"), null);
  assert.equal(F.paneFor(null, panes, "a"), null);
  assert.equal(F.paneFor({ address: "t1" }, [...panes, { pane: "p5", terminal: "t1", tab: "a" }], "a"), null, "never a guess");
});
