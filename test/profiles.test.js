"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const P = require("../profiles.cjs");

const SOURCE = path.join(__dirname, "..", "mods", "herdr-github", "profiles.js");
// The app mod's ES module itself, loaded the way it has no imports to resolve.
const esm = () => import(`data:text/javascript;base64,${fs.readFileSync(SOURCE).toString("base64")}`);

const ok = (p) => ({ id: "p", name: "Profile", ...p });
const PROMPT = "/issue-resolver 12";

test("a valid profile for each harness passes; empty model and thinking are fine", () => {
  for (const harness of P.HARNESSES) {
    assert.deepEqual(P.validateProfile(ok({ harness })), [], harness);
    assert.deepEqual(P.validateProfile(ok({ harness, model: "", thinking: null })), [], harness);
  }
  assert.deepEqual(P.validateProfile(ok({ harness: "pi", model: "anthropic/claude-sonnet-4.5", thinking: "minimal" })), []);
  assert.deepEqual(P.validateProfile(ok({ harness: "codex", model: "gpt-5.1-codex@latest+x:y_z" })), []);
  assert.deepEqual(P.validateProfile(P.DEFAULT_PROFILE), []);
});

test("ids, names, harnesses, models and thinking levels outside their rules are refused", () => {
  for (const id of ["", "-x", "A", "a b", "a_b", "x".repeat(33), 5, undefined]) assert.ok(P.validateProfile(ok({ id, harness: "claude" })).some((e) => e.startsWith("Id")), String(id));
  for (const name of ["", "   ", "x".repeat(41), "a\nb", "a\x1b[2Jb", undefined]) assert.ok(P.validateProfile(ok({ name, harness: "claude" })).some((e) => e.startsWith("Name")), JSON.stringify(name));
  for (const harness of ["gemini", "", undefined, "Claude"]) assert.ok(P.validateProfile(ok({ harness })).some((e) => e.startsWith("Harness")), String(harness));
  // Shell text never fits a model or a thinking level.
  const shell = ["$(id)", "a;id", "a`id`", "a'b", "a\nb", "a b", "-x", "opus[1m]", 'a"b', "a|b", "a&b", "a>b", "~x", "a\\b"];
  for (const harness of P.HARNESSES) {
    for (const v of shell) {
      assert.ok(P.validateProfile(ok({ harness, model: v })).some((e) => e.startsWith("Model")), `${harness} model ${JSON.stringify(v)}`);
      assert.ok(P.validateProfile(ok({ harness, thinking: v })).some((e) => e.startsWith("Thinking")), `${harness} thinking ${JSON.stringify(v)}`);
    }
  }
  // Each harness takes its own levels only.
  assert.ok(P.validateProfile(ok({ harness: "codex", thinking: "max" })).length);
  assert.ok(P.validateProfile(ok({ harness: "claude", thinking: "minimal" })).length);
  assert.deepEqual(P.validateProfile(ok({ harness: "pi", thinking: "off" })), []);
  assert.deepEqual(P.validateProfile(ok({ harness: "opencode", thinking: "high" })), [], "OpenCode ignores the level, so it is kept");
  assert.deepEqual(P.validateProfile(null), ["A profile must be an object"]);
});

test("each harness's launch: flags after --, or mcc run with the prompt last", () => {
  const launch = (p) => P.buildLaunch(ok(p), PROMPT);
  assert.deepEqual(launch({ harness: "claude", model: "sonnet", thinking: "high" }), { mode: "agent", kind: "claude", extraArgs: ["--model", "sonnet", "--effort", "high"], warnings: [] });
  assert.deepEqual(launch({ harness: "codex", model: "gpt-5", thinking: "xhigh" }).extraArgs, ["-m", "gpt-5", "-c", 'model_reasoning_effort="xhigh"']);
  assert.deepEqual(launch({ harness: "pi", model: "m", thinking: "off" }).extraArgs, ["--model", "m", "--thinking", "off"]);
  assert.deepEqual(launch({ harness: "mcc", model: "opus", thinking: "max" }), { mode: "command", argv: ["mcc", "run", "--", "--model", "opus", "--effort", "max", PROMPT], warnings: [] });
  // Empty model and thinking: no flags, so the harness's own defaults hold.
  for (const harness of ["claude", "codex", "pi", "opencode"]) assert.deepEqual(launch({ harness, model: "", thinking: "" }).extraArgs, [], harness);
  assert.deepEqual(launch({ harness: "vibe", model: "", thinking: "" }).argv, ["vibe", PROMPT]);
  assert.deepEqual(launch({ harness: "mcc" }).argv, ["mcc", "run", "--", PROMPT]);
  assert.deepEqual(launch({ harness: "claude", model: "sonnet" }).extraArgs, ["--model", "sonnet"]);
  assert.deepEqual(launch({ harness: "codex", thinking: "low" }).extraArgs, ["-c", 'model_reasoning_effort="low"']);
});

test("OpenCode without a model starts as an agent, with no flags", () => {
  assert.deepEqual(P.buildLaunch(ok({ harness: "opencode" }), PROMPT), { mode: "agent", kind: "opencode", extraArgs: [], warnings: [] });
});

test("OpenCode with a model runs as a command, its model in OPENCODE_CONFIG_CONTENT, on its own server", () => {
  // Its TUI has no --model flag, and the background service doesn't read the variable.
  assert.deepEqual(P.buildLaunch(ok({ harness: "opencode", model: "opencode/hy4-flash-free" }), PROMPT), {
    mode: "command",
    argv: ["env", 'OPENCODE_CONFIG_CONTENT={"model":"opencode/hy4-flash-free"}', "opencode", "--standalone", "--prompt", PROMPT],
    warnings: [],
  });
});

test("OpenCode says it ignores a thinking level, with or without a model", () => {
  const why = "OpenCode ignores this profile's thinking level: it has no flag for it when it starts";
  assert.deepEqual(P.buildLaunch(ok({ harness: "opencode", thinking: "high" }), PROMPT).warnings, [why]);
  const l = P.buildLaunch(ok({ harness: "opencode", model: "a/b", thinking: "high" }), PROMPT);
  assert.deepEqual([l.mode, l.argv.at(-3), l.warnings], ["command", "--standalone", [why]]);
});

test("Mistral Vibe runs as a command, its model in VIBE_ACTIVE_MODEL, with no thinking levels", () => {
  // herdr has no agent kind for Vibe, and its --model flag works only in headless mode.
  assert.deepEqual(P.buildLaunch(ok({ harness: "vibe", model: "mistral-medium-3.5" }), PROMPT),
    { mode: "command", argv: ["env", "VIBE_ACTIVE_MODEL=mistral-medium-3.5", "vibe", PROMPT], warnings: [] });
  assert.equal(P.HARNESS_NAMES.vibe, "Mistral Vibe");
  assert.deepEqual(P.THINKING.vibe, []);
  // Its thinking level is set per model in Vibe's own config: the profile takes none.
  for (const thinking of ["high", "off", "max"]) {
    assert.deepEqual(P.validateProfile(ok({ harness: "vibe", thinking })), ["Thinking: not available for this harness"], thinking);
  }
  // A model is one env(1) word: no = or space can split it.
  for (const model of ["a=b", "a b", "-x"]) assert.ok(P.validateProfile(ok({ harness: "vibe", model })).some((e) => e.startsWith("Model")), model);
});

test("Devin runs as a command, its model after --model and its prompt after --, with no thinking levels", () => {
  // herdr has no agent kind for Devin, and it reads a word before -- as a path to open in Devin Desktop.
  assert.deepEqual(P.buildLaunch(ok({ harness: "devin", model: "claude-opus-5.5" }), PROMPT),
    { mode: "command", argv: ["devin", "--model", "claude-opus-5.5", "--", PROMPT], warnings: [] });
  assert.deepEqual(P.buildLaunch(ok({ harness: "devin" }), PROMPT), { mode: "command", argv: ["devin", "--", PROMPT], warnings: [] });
  assert.equal(P.HARNESS_NAMES.devin, "Devin");
  assert.deepEqual(P.THINKING.devin, []);
  // Its thinking level is part of the model's name: the profile takes none.
  for (const thinking of ["high", "off", "max"]) {
    assert.deepEqual(P.validateProfile(ok({ harness: "devin", thinking })), ["Thinking: not available for this harness"], thinking);
  }
  assert.deepEqual(P.validateProfile(ok({ harness: "devin", model: "claude-opus-5-5-high" })), []);
});

test("buildLaunch checks its own input and throws on a bad profile or prompt", () => {
  for (const bad of ["$(id)", "a;id", "a`id`", "a'b", "a\nb", "a b"]) {
    for (const harness of P.HARNESSES) {
      assert.throws(() => P.buildLaunch({ id: "x", name: "X", harness, model: bad }, PROMPT), /Invalid profile/);
      assert.throws(() => P.buildLaunch({ id: "x", name: "X", harness, thinking: bad }, PROMPT), /Invalid profile/);
    }
  }
  // A prompt is one argument that no shell reads, so shell text in it is just text
  // (#20: custom prompts); it goes last, as is.
  for (const text of ["$(id)", "a;id", "a`id`", "a'b", "a b", 'say "hi" & | > < ~ * ? é 日本']) {
    const prompt = `/issue-resolver ${text}`;
    assert.deepEqual(P.buildLaunch(P.DEFAULT_PROFILE, prompt).argv, ["mcc", "run", "--", prompt], text);
    assert.equal(P.buildLaunch({ id: "c", name: "C", harness: "claude" }, prompt).mode, "agent", text);
  }
  // What a pane's shell, the agent's input box or a flag parser would take for more
  // than text never gets through: line breaks, control, invisible and bidi
  // characters, a backslash, a leading - ! or #, nothing at all, or too much.
  const refused = {
    "a\nb": /no control/, "a\rb": /no control/, "a\tb": /no control/, "a\x1b[2Jb": /no control/, "a\x7fb": /no control/,
    "a\u2028b": /no control/, "a\u2029b": /no control/, "a\u200bb": /no control/, "a\u202eb": /no control/, "a\ufeffb": /no control/,
    "a\u2066b": /no control/, "a\ue000b": /no control/, "a\ud800b": /no control/, "a\\b": /backslashes/,
    "-x 12": /can't start with/, "!id": /can't start with/, "# 12": /can't start with/, "  -x": /can't start with/,
    "": /can't be empty/, "   ": /can't be empty/, ["x".repeat(501)]: /at most 500/,
    // At either end too: the text is sent as is, not trimmed.
    "a\n": /no control/, "\tx": /no control/, "x\t": /no control/, "\ufeffx": /no control/, "x\u2028": /no control/,
    "\rx": /no control/, "x\v": /no control/, "\fx": /no control/, "\u2029x": /no control/,
    "x ": /no spaces at either end/, " x": /no spaces at either end/, "x\u00a0": /no spaces at either end/, "\u3000x": /no spaces at either end/,
  };
  for (const [prompt, why] of Object.entries(refused)) {
    assert.throws(() => P.buildLaunch(P.DEFAULT_PROFILE, prompt), (e) => e.message.startsWith("Invalid prompt: ") && why.test(e.message), JSON.stringify(prompt));
    assert.ok(P.validatePrompt(prompt).some((r) => why.test(r)), JSON.stringify(prompt));
  }
  assert.deepEqual(P.validatePrompt("x".repeat(500)), []);
  assert.deepEqual(P.validatePrompt("\u{1d538}".repeat(500)), [], "characters, not UTF-16 units");
  for (const v of [null, undefined, 12, ["a"]]) assert.throws(() => P.buildLaunch(P.DEFAULT_PROFILE, v), /Invalid prompt: must be text/);
  assert.throws(() => P.buildLaunch(null, PROMPT), /Invalid profile/);
  // The IDD skills' own prompts, for every harness, still pass.
  for (const prompt of [PROMPT, "/idd:issue-pr-review 4", "Use the idd:issue-pr-review skill on pull request #4.", "Use the issue-resolver skill on issue #9007199254740991."]) {
    assert.deepEqual(P.validatePrompt(prompt), [], prompt);
  }
  assert.equal(P.buildLaunch(P.DEFAULT_PROFILE, "Use the idd:issue-pr-review skill on pull request #4.").mode, "command");
});

test("an action with no profile, or a missing one, gets Claude Code via mcc run", () => {
  assert.deepEqual({ ...P.DEFAULT_PROFILE }, { id: "default", name: "Claude Code via mcc run", harness: "mcc" });
  assert.equal(P.resolveProfile(P.emptyStore(), "resolve"), P.DEFAULT_PROFILE);
  assert.equal(P.resolveProfile(undefined, "review"), P.DEFAULT_PROFILE);
  const mine = ok({ id: "mine", harness: "pi" });
  const store = { ...P.emptyStore(), profiles: [mine], assign: { resolve: "mine", review: "gone" } };
  assert.equal(P.resolveProfile(store, "resolve"), mine);
  assert.equal(P.resolveProfile(store, "review"), P.DEFAULT_PROFILE);
});

test("profileChoices: the default alone with no profiles; the default first, then every profile", () => {
  // Nothing to choose: one entry, the default.
  assert.deepEqual(P.profileChoices(P.emptyStore(), "resolve"), { entries: [P.DEFAULT_PROFILE], sel: 0 });
  assert.deepEqual(P.profileChoices(undefined, "review"), { entries: [P.DEFAULT_PROFILE], sel: 0 });
  const a = ok({ id: "a", name: "A", harness: "pi" }), b = ok({ id: "b", name: "B", harness: "codex" });
  const store = { ...P.emptyStore(), profiles: [a, b], assign: { resolve: "b", review: null } };
  const { entries } = P.profileChoices(store, "resolve");
  assert.deepEqual(entries.map((p) => p.id), ["default", "a", "b"]);
  assert.equal(entries[0], P.DEFAULT_PROFILE);
});

test("profileChoices highlights the action's own profile; none, or a missing one, highlights the default", () => {
  const a = ok({ id: "a", name: "A", harness: "pi" }), b = ok({ id: "b", name: "B", harness: "codex" });
  const store = { ...P.emptyStore(), profiles: [a, b], assign: { resolve: "b", review: "a" } };
  assert.equal(P.profileChoices(store, "resolve").sel, 2);
  assert.equal(P.profileChoices(store, "review").sel, 1);
  assert.equal(P.profileChoices({ ...store, assign: { resolve: null, review: null } }, "resolve").sel, 0);
  assert.equal(P.profileChoices({ ...store, assign: { resolve: "gone", review: null } }, "resolve").sel, 0);
});

test("findChoice finds the default and your profiles by id, and nothing for an unknown one", () => {
  const a = ok({ id: "a", name: "A", harness: "pi" });
  const store = { ...P.emptyStore(), profiles: [a] };
  assert.equal(P.findChoice(store, "default"), P.DEFAULT_PROFILE);
  assert.equal(P.findChoice(P.emptyStore(), "default"), P.DEFAULT_PROFILE);
  assert.equal(P.findChoice(store, "a"), a);
  assert.equal(P.findChoice(store, "gone"), null);
  assert.equal(P.findChoice(P.emptyStore(), "a"), null);
  assert.equal(P.findChoice(undefined, "a"), null);
});

test("the store path is one fixed file under home, whatever the environment says", async () => {
  const E = await esm();
  for (const home of ["/home/me", "/home/me/", "/Users/a b"]) {
    const file = `${home.replace(/\/$/, "")}/.config/herdr/plugins/config/herdr-github/profiles.json`;
    assert.equal(P.storePath(home), file);
    assert.equal(E.storePath(home), file);
  }
  const before = { XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, HERDR_PLUGIN_CONFIG_DIR: process.env.HERDR_PLUGIN_CONFIG_DIR };
  Object.assign(process.env, { XDG_CONFIG_HOME: "/elsewhere", HERDR_PLUGIN_CONFIG_DIR: "/other" });
  try { assert.equal(P.storePath("/h"), "/h/.config/herdr/plugins/config/herdr-github/profiles.json"); }
  finally { for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  assert.throws(() => P.storePath(""));
});

test("parseStore: no file is empty; bad JSON or another version is read only", () => {
  for (const text of [null, undefined, "", "  \n"]) assert.deepEqual(P.parseStore(text), { store: P.emptyStore(), warnings: [], readOnly: false });
  for (const text of ["{", "[]", "null", "42"]) {
    const r = P.parseStore(text);
    assert.equal(r.readOnly, true, text);
    assert.deepEqual(r.store, P.emptyStore());
    assert.match(r.warnings[0], /isn't valid JSON/);
  }
  // Version 2 holds custom prompts (#20), version 3 custom models (#24), version 4
  // the Auto-pilot prompt and version 5 a profile's args, version 6 button labels, version 7
  // a profile imported from mcc, and all are read; a newer one is read only.
  const newer = P.parseStore(JSON.stringify({ version: 8, profiles: [ok({ harness: "pi" })], assign: { resolve: "p" } }));
  assert.equal(newer.readOnly, true);
  assert.equal(newer.warnings[0], "The profiles file is version 8, saved by a newer herdr-github than this panel, which reads up to version 7: update herdr-github if needed, then close and reopen the panel to edit it. Until then it is read only here");
  assert.equal(P.resolveProfile(newer.store, "resolve").harness, "pi");
});

test("parseStore skips bad, duplicate and reserved profiles, drops a missing assignment, and is then read only", () => {
  const text = JSON.stringify({
    version: 1,
    profiles: [
      ok({ id: "a", harness: "codex", model: "gpt-5", extra: "dropped" }),
      ok({ id: "b", harness: "claude", model: "$(id)" }),
      ok({ id: "a", harness: "pi" }),
      ok({ id: "default", harness: "claude" }),
      "nonsense",
      ok({ id: "c", harness: "opencode", model: "" }),
    ],
    assign: { resolve: "b", review: "c" },
  });
  const { store, warnings, readOnly } = P.parseStore(text);
  // Saving would erase the skipped profiles and what they're assigned to.
  assert.equal(readOnly, true);
  assert.match(warnings[0], /read only here: fix or remove them to save/);
  assert.deepEqual(store.profiles, [{ id: "a", name: "Profile", harness: "codex", model: "gpt-5" }, { id: "c", name: "Profile", harness: "opencode" }]);
  assert.deepEqual(store.assign, { resolve: null, review: "c" });
  assert.equal(warnings.length, 6);
  assert.ok(warnings.some((w) => /"b".*Model/.test(w)));
  assert.ok(warnings.some((w) => /used twice/.test(w)));
  assert.ok(warnings.some((w) => /reserved/.test(w)));
  assert.ok(warnings.some((w) => /#5/.test(w)));
  assert.ok(warnings.some((w) => /resolve action's profile isn't there/.test(w)));
  // Only a missing assignment, or nothing wrong: still writable.
  const dangling = P.parseStore(JSON.stringify({ version: 1, profiles: [ok({ id: "a", harness: "pi" })], assign: { resolve: "gone" } }));
  assert.equal(dangling.readOnly, false);
  assert.equal(dangling.warnings.length, 1);
  // Profiles that aren't a list are read only too.
  const notList = P.parseStore(JSON.stringify({ version: 1, profiles: { a: 1 } }));
  assert.equal(notList.readOnly, true);
  assert.match(notList.warnings[0], /read only here/);
  // Another version says so first, and only once (version 2 is read since custom prompts, 3 since custom models, 4 since the Auto-pilot prompt, 5 since launch args, 6 since button labels, 7 since mcc import).
  const both = P.parseStore(JSON.stringify({ version: 8, profiles: ["x"] }));
  assert.match(both.warnings[0], /version 8/);
  assert.ok(!both.warnings.some((w) => /fix or remove them/.test(w)));
  // What it writes, it reads back the same.
  const again = P.parseStore(P.serializeStore(store));
  assert.deepEqual(again, { store, warnings: [], readOnly: false });
  assert.match(P.serializeStore(store), /^\{\n {2}"version": 1,/);
});

test("upsert, remove and assign keep the assignments consistent", () => {
  let s = P.upsertProfile(P.emptyStore(), ok({ id: "a", harness: "claude", model: "" }));
  assert.deepEqual(s.profiles, [{ id: "a", name: "Profile", harness: "claude" }]);
  s = P.assignProfile(P.assignProfile(s, "resolve", "a"), "review", "a");
  // Renaming the id carries its assignments.
  s = P.upsertProfile(s, ok({ id: "b", harness: "pi" }), "a");
  assert.deepEqual(s.profiles.map((p) => p.id), ["b"]);
  assert.deepEqual(s.assign, { resolve: "b", review: "b" });
  assert.throws(() => P.upsertProfile(s, ok({ id: "b", harness: "pi" })), /already exists/);
  assert.throws(() => P.upsertProfile(s, ok({ id: "default", harness: "pi" })), /reserved/);
  assert.throws(() => P.upsertProfile(s, ok({ id: "c", harness: "pi", model: "a b" })), /Model/);
  assert.throws(() => P.assignProfile(s, "resolve", "nope"), /No profile/);
  assert.throws(() => P.assignProfile(s, "merge", "b"), /No action/);
  assert.deepEqual(P.assignProfile(s, "review", "default").assign, { resolve: "b", review: null });
  const removed = P.removeProfile(s, "b");
  assert.deepEqual(removed, { ...P.emptyStore(), profiles: [], assign: { resolve: null, review: null } });
  assert.equal(s.profiles.length, 1, "the store passed in is left as it was");
});

test("a custom prompt fills in {number}, each time it appears, with an integer only", () => {
  assert.equal(P.expandPrompt("/issue-resolver {number}", 12), PROMPT);
  assert.equal(P.expandPrompt("Fix #{number}, then open a PR that closes #{number}.", 7), "Fix #7, then open a PR that closes #7.");
  assert.equal(P.expandPrompt("{number}{number}", 9007199254740991), "90071992547409919007199254740991");
  // Nothing else is a placeholder.
  assert.equal(P.expandPrompt("{title} {NUMBER} {number", 3), "{title} {NUMBER} {number");
  for (const n of [0, -1, 1.5, NaN, "12", "12; id", 2 ** 53, null]) assert.throws(() => P.expandPrompt("x {number}", n), /not a number/, String(n));
  assert.throws(() => P.expandPrompt(null, 1), /No prompt/);
});

test("setPrompt keeps a custom prompt per action, trimmed, and empty goes back to the default", () => {
  let s = P.setPrompt(P.emptyStore(), "resolve", "  Don't merge #{number}: $(id) `id` & é 日本  ");
  assert.deepEqual(s.prompts, { resolve: "Don't merge #{number}: $(id) `id` & é 日本", review: null, autopilot: null });
  assert.equal(P.resolvePrompt(s, "resolve"), "Don't merge #{number}: $(id) `id` & é 日本");
  assert.equal(P.resolvePrompt(s, "review"), null);
  s = P.setPrompt(s, "review", "Review {number}");
  assert.deepEqual(s.prompts, { resolve: "Don't merge #{number}: $(id) `id` & é 日本", review: "Review {number}", autopilot: null });
  for (const empty of ["", "   ", null, undefined]) assert.equal(P.setPrompt(s, "review", empty).prompts.review, null, JSON.stringify(empty));
  assert.equal(P.resolvePrompt(undefined, "resolve"), null);
  assert.equal(P.resolvePrompt({ profiles: [], assign: {} }, "resolve"), null, "a store from before prompts");
  assert.throws(() => P.setPrompt(s, "merge", "x {number}"), /No action merge/);
  // Refused with the field's name first, so a view shows it under that field.
  const refused = {
    "Fix it": /^Resolve prompt: must contain \{number\}/,
    "a\nb {number}": /^Resolve prompt: no control/,
    "a\tb {number}": /^Resolve prompt: no control/,
    "a\u2028 {number}": /^Resolve prompt: no control/,
    "a\u200b {number}": /^Resolve prompt: no control/,
    "C:\\x {number}": /^Resolve prompt: no control.*backslashes/,
    "-p {number}": /^Resolve prompt: can't start with/,
    "!{number}": /^Resolve prompt: can't start with/,
    "#{number}": /^Resolve prompt: can't start with/,
    // 485 + a 16-digit number is 501: too long once filled in, though 493 as typed.
    [`${"x".repeat(485)}{number}`]: /^Resolve prompt: at most 500 characters, with the number filled in$/,
  };
  for (const [text, why] of Object.entries(refused)) assert.throws(() => P.setPrompt(s, "resolve", text), (e) => why.test(e.message), JSON.stringify(text));
  assert.equal(P.setPrompt(s, "resolve", `${"x".repeat(484)}{number}`).prompts.resolve.length, 492);
  // Two reasons, each named, as the profile form splits them.
  assert.throws(() => P.setPrompt(s, "review", "-x"), { message: "Review prompt: must contain {number}, where the number goes; Review prompt: can't start with -, ! or #" });
  assert.deepEqual(P.validatePromptTemplate("x {number}"), []);
  assert.deepEqual(P.validatePromptTemplate(5), ["must be text"]);
  assert.equal(s.prompts.review, "Review {number}", "the store passed in is left as it was");
});

test("prompts: version 1 without them, version 2 with them, and a bad one makes the file read only", () => {
  const base = P.upsertProfile(P.emptyStore(), ok({ id: "a", harness: "pi" }));
  // No prompt: version 1 as before, with no prompts key, so older panels still save.
  const v1 = P.serializeStore(base);
  assert.deepEqual(JSON.parse(v1), { version: 1, profiles: [{ id: "a", name: "Profile", harness: "pi" }], assign: { resolve: null, review: null } });
  assert.deepEqual(P.parseStore(v1), { store: base, warnings: [], readOnly: false });
  // A prompt: version 2, read back the same.
  const custom = P.setPrompt(base, "review", "Review PR #{number} without merging it");
  const v2 = P.serializeStore(custom);
  assert.deepEqual(JSON.parse(v2), { ...JSON.parse(v1), version: 2, prompts: { resolve: null, review: "Review PR #{number} without merging it" } });
  assert.deepEqual(P.parseStore(v2), { store: custom, warnings: [], readOnly: false });
  // Cleared again: back to version 1, the key gone.
  assert.equal(P.serializeStore(P.setPrompt(custom, "review", "")), v1);
  // Profiles, assignments and deletes keep the prompts.
  let s = P.assignProfile(custom, "resolve", "a");
  s = P.upsertProfile(P.upsertProfile(s, ok({ id: "b", harness: "codex" })), ok({ id: "a2", harness: "pi" }), "a");
  s = P.removeProfile(s, "b");
  assert.deepEqual(s.prompts, custom.prompts);
  assert.deepEqual(s.assign, { resolve: "a2", review: null });
  // A hand-edited prompt it can't use: skipped, its action sends the default, and the
  // file is read only so saving doesn't erase it. The other prompt still counts.
  const hand = (prompts, version = 2) => P.parseStore(JSON.stringify({ version, profiles: [], assign: {}, prompts }));
  let r = hand({ resolve: "No number here", review: "Review {number}" });
  assert.equal(r.readOnly, true);
  assert.deepEqual(r.warnings, [
    "A prompt in the file can't be used (see below), so it is read only here: fix or remove it to save",
    "Skipped the Resolve prompt: must contain {number}, where the number goes",
  ]);
  assert.deepEqual(r.store.prompts, { resolve: null, review: "Review {number}", autopilot: null });
  r = hand({ review: "a\u202e{number}" });
  assert.equal(r.readOnly, true);
  assert.match(r.warnings[1], /^Skipped the Review prompt: no control/);
  for (const prompts of [[], "x", 5]) {
    r = hand(prompts);
    assert.equal(r.readOnly, true, JSON.stringify(prompts));
    assert.equal(r.warnings[1], "The profiles file's prompts aren't an object");
  }
  r = hand({ resolve: 42 });
  assert.equal(r.readOnly, true);
  assert.equal(r.warnings[1], "Skipped the Resolve prompt: must be text");
  // Null, missing or empty is the default; a prompt is read from a version 1 file too.
  assert.deepEqual(hand({ resolve: null, review: "  " }), { store: P.emptyStore(), warnings: [], readOnly: false });
  assert.deepEqual(hand({ resolve: " Go {number} " }, 1).store.prompts, { resolve: "Go {number}", review: null, autopilot: null });
  // A skipped profile says so first, and once.
  r = P.parseStore(JSON.stringify({ version: 2, profiles: ["x"], prompts: { resolve: "x" } }));
  assert.match(r.warnings[0], /Some profiles in the file can't be used/);
  assert.ok(!r.warnings.some((w) => /A prompt in the file/.test(w)));
  // A newer version is read only, with its prompts still read.
  r = hand({ resolve: "Go {number}" }, 8);
  assert.equal(r.readOnly, true);
  assert.equal(r.store.prompts.resolve, "Go {number}");
});

test("mcc env's output names the profile folder, ~/.claude for the default, else nothing", () => {
  // What `mcc env -q --shell bash` prints, as is.
  assert.equal(P.parseMccEnv("export CLAUDE_CONFIG_DIR='/Users/me/.mcc/profiles/work'\nunset MCC_PROFILE\n", "/Users/me"), "/Users/me/.mcc/profiles/work");
  assert.equal(P.parseMccEnv("unset CLAUDE_CONFIG_DIR\nunset MCC_PROFILE\n", "/Users/me"), "/Users/me/.claude");
  assert.equal(P.parseMccEnv("export CLAUDE_CONFIG_DIR='/x/it'\\''s here'\r\n", "/h"), "/x/it's here");
  for (const text of ["", "unset MCC_PROFILE\n", "garbage", "export CLAUDE_CONFIG_DIR=\"/x\"", "export CLAUDE_CONFIG_DIR='relative/dir'", "export CLAUDE_CONFIG_DIR='/x'; rm -rf ~", null]) {
    assert.equal(P.parseMccEnv(text, "/h"), null, JSON.stringify(text));
  }
});

// A POSIX shell's reading of single-quoted words: what `pane run` types is run so.
function splitShell(line) {
  const words = [];
  let i = 0;
  while (i < line.length) {
    if (line[i] === " ") { i++; continue; }
    let word = "";
    while (i < line.length && line[i] !== " ") {
      if (line[i] === "'") { const end = line.indexOf("'", i + 1); assert.ok(end > i, `unclosed quote in ${line}`); word += line.slice(i + 1, end); i = end + 1; }
      else if (line[i] === "\\") { word += line[i + 1]; i += 2; }
      else assert.fail(`unquoted ${JSON.stringify(line[i])} in ${line}`);
    }
    words.push(word);
  }
  return words;
}

test("shellJoin quotes every word so a shell reads back the same words", () => {
  const argv = ["/opt/my tools/mcc", "run", "--", "--model", "opus", "it's", "$(id)", "a`b`", "x;y", "new\nline", "", PROMPT];
  const line = P.shellJoin(argv);
  assert.deepEqual(splitShell(line), argv);
  // Each custom prompt buildLaunch takes reaches mcc as one word, as typed.
  for (const text of ["Don't merge #12: $(id); `id` & echo \"x\" > /tmp/y é 日本", "a'b", "''", "it's {12}", "* ? ~ | < > $HOME ${x}"]) {
    const plan = P.buildLaunch(P.DEFAULT_PROFILE, text);
    assert.deepEqual(splitShell(P.shellJoin(plan.argv)), ["mcc", "run", "--", text], text);
  }
  assert.equal(P.shellQuote("it's"), "'it'\\''s'");
  assert.equal(P.shellJoin(P.buildLaunch(P.DEFAULT_PROFILE, PROMPT).argv), "'mcc' 'run' '--' '/issue-resolver 12'");
});

// ── Models (#24) ────────────────────────────────────────────────────────────

test("refresh intervals: 30s, 1m, 5m, 15m or manual, 1m by default; anything else read back is the default", () => {
  assert.deepEqual(P.REFRESH_CHOICES, ["30s", "1m", "5m", "15m", "manual"]);
  assert.equal(P.DEFAULT_REFRESH, "1m");
  for (const c of P.REFRESH_CHOICES) assert.equal(P.parseRefresh(c), c);
  assert.equal(P.parseRefresh("5m\n"), "5m");
  for (const bad of [null, undefined, "", "2m", "MANUAL", "0", 30000, {}]) assert.equal(P.parseRefresh(bad), "1m", String(bad));
});

test("nextRefresh steps through every choice, back to the first after manual", () => {
  const seen = [];
  let c = "30s";
  for (let i = 0; i < P.REFRESH_CHOICES.length; i++) { seen.push(c); c = P.nextRefresh(c); }
  assert.deepEqual(seen, P.REFRESH_CHOICES);
  assert.equal(c, "30s");
  assert.equal(P.nextRefresh("junk"), "5m");
});

test("refreshDue: due once the chosen interval has passed since the last fetch, and never in manual", () => {
  const now = 10_000_000;
  for (const [c, ms] of [["30s", 30000], ["1m", 60000], ["5m", 300000], ["15m", 900000]]) {
    assert.equal(P.refreshDue(c, now - ms + 1, now), false, c);
    assert.equal(P.refreshDue(c, now - ms, now), true, c);
  }
  assert.equal(P.refreshDue("manual", 0, now), false);
  assert.equal(P.refreshDue("manual", -Infinity, now), false);
  // An unknown choice is the default's minute.
  assert.equal(P.refreshDue("junk", now - 60000, now), true);
});

test("the interval's label and notice say what it does", () => {
  assert.equal(P.refreshLabel("5m"), "interval: 5m");
  assert.equal(P.refreshLabel("manual"), "interval: manual");
  assert.equal(P.refreshLabel("junk"), "interval: 1m");
  assert.match(P.refreshNotice("30s"), /^Refreshes every 30 seconds while on screen, and on r/);
  assert.match(P.refreshNotice("1m"), /every minute/);
  assert.match(P.refreshNotice("manual"), /^Refreshes only when you ask: r or the refresh button\. A new folder still loads\.$/);
});

// The terminal panel's and the app's key hints (#47), and where t's hint ends in them.
const TERM = { close: "q close", lead: " " }, APP = { close: "esc close" };
const tEnd = (text, choice) => {
  const m = new RegExp(`t (?:interval: )?${choice}(?!\\w)`).exec(text);
  return m ? [...text.slice(0, m.index + m[0].length)].length : Infinity;
};
// What the terminal's fit and the app's truncate show of a line in `room` cells.
const cut = (text, room) => ([...text].length <= room ? text : [...text].slice(0, room - 1).join("") + "…");

test("the key hints are as they were when they fit: t and the interval after r refresh (#47)", async () => {
  for (const M of [P, await esm()]) {
    assert.equal(M.keyHints({ ...TERM, every: "1m", room: 120 }),
      " ↑↓ select · ⏎ open · ⇥ switch · s profiles · r refresh · t interval: 1m · o repo · q close");
    assert.equal(M.keyHints({ ...TERM, action: "resolve", every: "1m", room: 120 }),
      " ↑↓ select · ⏎ open · a resolve · ⇥ switch · s profiles · r refresh · t interval: 1m · o repo · q close");
    assert.equal(M.keyHints({ ...APP, action: "review", every: "manual", room: 120 }),
      "↑↓ select · ⏎ open · a review · ⇥ switch · s profiles · r refresh · t interval: manual · o repo · esc close");
    // With no room given, all of them.
    assert.equal(M.keyHints({ ...APP, every: "junk" }), "↑↓ select · ⏎ open · ⇥ switch · s profiles · r refresh · t interval: 1m · o repo · esc close");
  }
});

test("too narrow for that, t and the bare interval come after ⏎ open, then first, so they show whole at any width (#47)", async () => {
  for (const M of [P, await esm()]) {
    // The smallest room for each form, and one less: t's hint ends one cell before the "…".
    for (const [hints, room, form] of [
      [TERM, 73, " ↑↓ select · ⏎ open · ⇥ switch · s profiles · r refresh · t interval: 1m · o repo · q close"],
      [TERM, 72, " ↑↓ select · ⏎ open · t 1m · ⇥ switch · s profiles · r refresh · o repo · q close"],
      [TERM, 27, " ↑↓ select · ⏎ open · t 1m · ⇥ switch · s profiles · r refresh · o repo · q close"],
      [TERM, 26, " t 1m · ↑↓ select · ⏎ open · ⇥ switch · s profiles · r refresh · o repo · q close"],
      [{ ...TERM, action: "resolve" }, 85, " ↑↓ select · ⏎ open · a resolve · ⇥ switch · s profiles · r refresh · t interval: 1m · o repo · q close"],
      [{ ...TERM, action: "resolve" }, 84, " ↑↓ select · ⏎ open · a resolve · t 1m · ⇥ switch · s profiles · r refresh · o repo · q close"],
      [{ ...TERM, action: "resolve" }, 39, " ↑↓ select · ⏎ open · a resolve · t 1m · ⇥ switch · s profiles · r refresh · o repo · q close"],
      [{ ...TERM, action: "resolve" }, 38, " t 1m · ↑↓ select · ⏎ open · a resolve · ⇥ switch · s profiles · r refresh · o repo · q close"],
    ]) assert.equal(M.keyHints({ ...hints, every: "1m", room }), form, `${room}`);
    assert.equal(M.keyHints({ ...APP, action: "review", every: "manual", room: 3 }),
      "t manual · ↑↓ select · ⏎ open · a review · ⇥ switch · s profiles · r refresh · o repo · esc close");
    assert.equal(M.keyHints({ ...APP, every: "15m", room: 0 }), "t 15m · ↑↓ select · ⏎ open · ⇥ switch · s profiles · r refresh · o repo · esc close");
    // Whatever the room, what shows of the line has t and the interval whole.
    for (const choice of M.REFRESH_CHOICES) for (const action of [null, "resolve", "review"]) for (const hints of [TERM, APP]) {
      for (let room = 10; room <= 130; room++) {
        const shown = cut(M.keyHints({ ...hints, action, every: choice, room }), room);
        assert.ok(tEnd(shown, choice) <= room, `${choice} ${action} ${room}: ${shown}`);
      }
    }
  }
});

test("the app's key hints have room for t and the interval at 455, 340, 280 and 200 px, and all of them at 600 (#47)", async () => {
  for (const M of [P, await esm()]) {
    assert.deepEqual([600, 455, 368, 340, 280, 200, 28, 0].map(M.hintRoom), [93, 70, 55, 51, 41, 28, 0, 0]);
    for (const px of [455, 340, 280, 200]) for (const choice of M.REFRESH_CHOICES) for (const action of [null, "resolve"]) {
      const room = M.hintRoom(px), shown = cut(M.keyHints({ ...APP, action, every: choice, room }), room);
      assert.ok(tEnd(shown, choice) <= room, `${px} px ${choice} ${action}: ${shown}`);
    }
    assert.equal(M.keyHints({ ...APP, action: "resolve", every: "1m", room: M.hintRoom(600) }),
      "↑↓ select · ⏎ open · a resolve · ⇥ switch · s profiles · r refresh · t interval: 1m · o repo · esc close");
  }
});

// ── The plugin's version and commit (#49) ───────────────────────────────────

const H40 = "ff6822fe22be21f7436214d631e8226f2e848e69", B40 = "afcb452501d124458edbdb6c9043f293e11c43c6";
const answer = (stdout, code = 0) => ({ code, stdout, stderr: "" });
// Git's answer to COMMIT_ARGS asked in a folder at `prefix` in the repo.
const revParse = (prefix, hash = H40, blob = B40) => answer(`${prefix}\n${hash}\n${blob}\n`);

test("the version is the one herdr-plugin.toml releases", () => {
  const toml = fs.readFileSync(path.join(__dirname, "..", "herdr-plugin.toml"), "utf8");
  const version = /^version = "([^"]+)"$/m.exec(toml)?.[1];
  assert.ok(version, "herdr-plugin.toml has a version");
  assert.equal(P.PLUGIN_VERSION, version);
});

test("parseCommit: the short hash only when git answered for the plugin's own folder, in a repo with its manifest", () => {
  assert.deepEqual(P.COMMIT_ARGS, ["rev-parse", "--show-prefix", "HEAD", "HEAD:herdr-plugin.toml"]);
  assert.equal(P.parseCommit(revParse(""), ""), "ff6822f");
  assert.equal(P.parseCommit(revParse("mods/herdr-github/"), "mods/herdr-github/"), "ff6822f");
  // SHA-256 repos, and no final line break.
  assert.equal(P.parseCommit(revParse("", "a".repeat(64), "b".repeat(64)), ""), "aaaaaaa");
  assert.equal(P.parseCommit(answer(`\n${H40}\n${B40}`), ""), "ff6822f");
  // Another folder of the repo, or a repo around a copy with no .git: never its hash.
  assert.equal(P.parseCommit(revParse("mods/herdr-github/"), ""), null);
  assert.equal(P.parseCommit(revParse(""), "mods/herdr-github/"), null);
  assert.equal(P.parseCommit(revParse("herdr-app/mods/herdr-github/"), "mods/herdr-github/"), null);
  // No manifest at the repo's root: git exits non-zero, after printing the hash.
  assert.equal(P.parseCommit(answer(`\n${H40}\nHEAD:herdr-plugin.toml\n`, 128), ""), null);
  assert.equal(P.parseCommit(answer(`\n${H40}\nHEAD:herdr-plugin.toml\n`), ""), null);
  // Whatever it printed, git didn't succeed.
  assert.equal(P.parseCommit(answer(`\n${H40}\n${B40}\n`, 1), ""), null);
  // Not a repo, no git, or anything else.
  for (const r of [answer("", 128), answer(""), answer("\n"), answer(`\n${H40}\n`), answer(`\n${H40}\n${B40}\n${B40}\n`),
    revParse("", H40.toUpperCase()), revParse("", H40.slice(0, 39)), revParse("", `${H40}x`), revParse("", "not a hash"),
    { code: 0, stdout: null }, null, undefined]) {
    assert.equal(P.parseCommit(r, ""), null, JSON.stringify(r));
  }
});

test("versionLine: the version, then the commit, commit unknown, or nothing while it's looked up", () => {
  assert.equal(P.versionLine("0.6.0", "ff6822f"), "herdr-github v0.6.0 · ff6822f");
  assert.equal(P.versionLine("0.6.0", null), "herdr-github v0.6.0 · commit unknown");
  assert.equal(P.versionLine("0.6.0", undefined), "herdr-github v0.6.0");
});

test("versionLine: longer than its room, it drops the plugin's name and keeps the commit", () => {
  // It fits: the whole line.
  assert.equal(P.versionLine("0.6.0", "ff6822f", 29), "herdr-github v0.6.0 · ff6822f");
  assert.equal(P.versionLine("0.6.0", null, 36), "herdr-github v0.6.0 · commit unknown");
  // One short: the version and what's after it.
  assert.equal(P.versionLine("0.6.0", "ff6822f", 28), "v0.6.0 · ff6822f");
  assert.equal(P.versionLine("0.6.0", null, 35), "v0.6.0 · commit unknown");
  assert.equal(P.versionLine("0.6.0", undefined, 10), "v0.6.0");
  // Shorter still, the caller cuts it.
  assert.equal(P.versionLine("0.6.0", "ff6822f", 4), "v0.6.0 · ff6822f");
});

// ── Models (#54) ────────────────────────────────────────────────────────────

test("MODELS: a list for each harness, none built in for OpenCode, which still takes one, each a valid model", () => {
  assert.deepEqual(Object.keys(P.MODELS).sort(), [...P.HARNESSES].sort());
  for (const h of P.HARNESSES) {
    if (h === "opencode") { assert.deepEqual(P.MODELS[h], []); assert.equal(P.takesModel(h), true); continue; }
    assert.ok(P.MODELS[h].length > 0, h);
    assert.equal(P.takesModel(h), true, h);
    assert.equal(new Set(P.MODELS[h]).size, P.MODELS[h].length, `${h} lists a model twice`);
    for (const m of P.MODELS[h]) assert.deepEqual(P.validateProfile(ok({ harness: h, model: m })), [], `${h} ${m}`);
  }
  assert.deepEqual(P.MODELS.vibe, ["mistral-large-4-0-3", "mistral-medium-3.5", "glm-5-3", "zai-glm-5-3-flash"]);
  assert.equal(P.takesModel("gemini"), false);
});

test("modelChoices: the default first, the harness's models, yours once, then the profile's own when unlisted", () => {
  assert.deepEqual(P.modelChoices("vibe", P.emptyStore()), ["", ...P.MODELS.vibe]);
  const store = { ...P.emptyStore(), customModels: { pi: ["openai/x", P.MODELS.pi[0], "openai/y"], vibe: ["mine"] } };
  // A model of yours that is also built in shows once, where the built-in one is.
  assert.deepEqual(P.modelChoices("pi", store), ["", ...P.MODELS.pi, "openai/x", "openai/y"]);
  // The profile's own model: added when neither list has it, never twice.
  assert.deepEqual(P.modelChoices("pi", store, "local/z"), ["", ...P.MODELS.pi, "openai/x", "openai/y", "local/z"]);
  assert.deepEqual(P.modelChoices("pi", store, "openai/x"), ["", ...P.MODELS.pi, "openai/x", "openai/y"]);
  assert.deepEqual(P.modelChoices("pi", store, P.MODELS.pi[1]), ["", ...P.MODELS.pi, "openai/x", "openai/y"]);
  // OpenCode offers the default only, and a profile's own model so it shows unchanged.
  assert.deepEqual(P.modelChoices("opencode", store), [""]);
  assert.deepEqual(P.modelChoices("opencode", store, "m"), ["", "m"]);
  // A store from before #54, or none, has no models of yours.
  assert.deepEqual(P.modelChoices("claude", { profiles: [] }), ["", ...P.MODELS.claude]);
  assert.deepEqual(P.modelChoices("claude", null, ""), ["", ...P.MODELS.claude]);
  // Which of them are yours: not a built-in one, even when you added it too.
  assert.equal(P.isCustomModel(store, "pi", "openai/x"), true);
  assert.equal(P.isCustomModel(store, "pi", P.MODELS.pi[0]), false);
  assert.equal(P.isCustomModel(store, "vibe", "openai/x"), false);
  assert.equal(P.isCustomModel(store, "pi", ""), false);
});

test("modelKeep and stepChoice: the profile's own model on its harness only, and the step round the list", () => {
  const from = { harness: "codex", model: "gpt-5" };
  assert.equal(P.modelKeep(from, "codex"), "gpt-5");
  assert.equal(P.modelKeep(from, "pi"), "");
  assert.equal(P.modelKeep(null, "codex"), "");
  assert.equal(P.modelKeep({ harness: "codex" }, "codex"), "");
  const list = ["", "a", "b"];
  assert.equal(P.stepChoice(list, "", 1), "a");
  assert.equal(P.stepChoice(list, "b", 1), "");
  assert.equal(P.stepChoice(list, "", -1), "b");
  assert.equal(P.stepChoice(list, "gone", 1), "");
  assert.equal(P.stepChoice([], "x", 1), "x");
});

test("addCustomModel: trimmed, checked as a profile's model is, never twice, and provider/model for OpenCode", () => {
  const base = P.upsertProfile(P.emptyStore(), ok({ id: "a", harness: "pi" }));
  const s = P.addCustomModel(base, "pi", "  openai/gpt-x ");
  assert.deepEqual(s.customModels, { pi: ["openai/gpt-x"] });
  assert.deepEqual(base.customModels, {}, "the store passed in is left as it was");
  assert.deepEqual(P.addCustomModel(s, "pi", "openai/gpt-y").customModels, { pi: ["openai/gpt-x", "openai/gpt-y"] });
  assert.deepEqual(s.profiles, base.profiles);
  // The same reason as a profile's model, for shell text, aliases and nothing at all.
  const rule = P.validateProfile(ok({ harness: "claude", model: "opus[1m]" }))[0];
  assert.equal(rule, "Model: letters, digits and . _ : / @ + - only, starting with a letter or digit");
  for (const bad of ["opus[1m]", "$(id)", "a b", "-x", "", "   ", null, 5]) assert.throws(() => P.addCustomModel(base, "claude", bad), { message: rule }, JSON.stringify(bad));
  // Already offered, built in or yours.
  assert.throws(() => P.addCustomModel(base, "claude", "opus"), { message: "Model: opus is already offered for Claude Code" });
  assert.throws(() => P.addCustomModel(s, "pi", "openai/gpt-x"), { message: "Model: openai/gpt-x is already offered for Pi" });
  // The same name for another harness is fine.
  assert.deepEqual(P.addCustomModel(s, "codex", "openai/gpt-x").customModels, { pi: ["openai/gpt-x"], codex: ["openai/gpt-x"] });
  assert.throws(() => P.addCustomModel(base, "opencode", "m"), { message: "Model: OpenCode takes provider/model, as `opencode models` lists them" });
  assert.deepEqual(P.addCustomModel(base, "opencode", "anthropic/claude-opus-5-5").customModels, { opencode: ["anthropic/claude-opus-5-5"] });
  assert.throws(() => P.addCustomModel(base, "gemini", "m"), /^Error: Harness: one of/);
});

test("removeCustomModel: one of yours goes, a built-in one stays, and profiles keep the model they use", () => {
  let s = P.upsertProfile(P.emptyStore(), ok({ id: "a", harness: "pi", model: "openai/x" }));
  s = P.addCustomModel(P.addCustomModel(s, "pi", "openai/x"), "pi", "openai/y");
  const r = P.removeCustomModel(s, "pi", "openai/x");
  assert.deepEqual(r.customModels, { pi: ["openai/y"] });
  assert.deepEqual(r.profiles, [{ id: "a", name: "Profile", harness: "pi", model: "openai/x" }]);
  assert.deepEqual(s.customModels, { pi: ["openai/x", "openai/y"] }, "the store passed in is left as it was");
  // The last one gone takes the harness's list with it.
  assert.deepEqual(P.removeCustomModel(r, "pi", "openai/y").customModels, {});
  assert.throws(() => P.removeCustomModel(s, "pi", P.MODELS.pi[0]), { message: `Model: ${P.MODELS.pi[0]} is built in, so it can't be removed` });
  assert.throws(() => P.removeCustomModel(s, "pi", "local/z"), { message: "Model: local/z isn't one you added, so it can't be removed" });
  assert.throws(() => P.removeCustomModel(s, "pi", ""), { message: "Model: choose one you added to remove it" });
  assert.throws(() => P.removeCustomModel(s, "opencode", "m"), { message: "Model: m isn't one you added, so it can't be removed" });
  // One you added that a release then built in can still be removed from the file.
  const both = { ...P.emptyStore(), customModels: { claude: ["opus", "mine"] } };
  assert.deepEqual(P.removeCustomModel(both, "claude", "opus").customModels, { claude: ["mine"] });
});

test("the store: version 3 only with models of yours; the last one gone writes it as before", () => {
  const base = P.upsertProfile(P.emptyStore(), ok({ id: "a", harness: "pi" }));
  const v1 = P.serializeStore(base);
  // Without models of yours, byte for byte what was written before #54.
  assert.equal(v1, `${JSON.stringify({ version: 1, profiles: [{ id: "a", name: "Profile", harness: "pi" }], assign: { resolve: null, review: null } }, null, 2)}\n`);
  const prompted = P.setPrompt(base, "review", "Review {number}");
  const v2 = P.serializeStore(prompted);
  assert.equal(v2, `${JSON.stringify({ version: 2, profiles: [{ id: "a", name: "Profile", harness: "pi" }], assign: { resolve: null, review: null }, prompts: { resolve: null, review: "Review {number}" } }, null, 2)}\n`);
  // With one: version 3, its prompts and models, read back the same.
  const custom = P.addCustomModel(P.addCustomModel(base, "vibe", "my-vibe"), "pi", "openai/x");
  const v3 = P.serializeStore(custom);
  assert.deepEqual(JSON.parse(v3), { ...JSON.parse(v1), version: 3, prompts: { resolve: null, review: null }, customModels: { pi: ["openai/x"], vibe: ["my-vibe"] } });
  assert.deepEqual(P.parseStore(v3), { store: custom, warnings: [], readOnly: false });
  const both = P.serializeStore(P.addCustomModel(prompted, "pi", "openai/x"));
  assert.deepEqual(P.parseStore(both).store.prompts, prompted.prompts);
  // Removing the last one: back to version 1, or 2 with a prompt, with no models key.
  assert.equal(P.serializeStore(P.removeCustomModel(P.removeCustomModel(custom, "pi", "openai/x"), "vibe", "my-vibe")), v1);
  assert.equal(P.serializeStore(P.removeCustomModel(P.addCustomModel(prompted, "pi", "openai/x"), "pi", "openai/x")), v2);
  // An empty list for a harness is no model of yours.
  assert.equal(P.serializeStore({ ...base, customModels: { pi: [] } }), v1);
  // Profiles, assignments and prompts keep the models.
  let s = P.assignProfile(custom, "resolve", "a");
  s = P.setPrompt(P.removeProfile(P.upsertProfile(s, ok({ id: "b", harness: "codex" })), "b"), "resolve", "Go {number}");
  assert.deepEqual(s.customModels, custom.customModels);
});

test("custom models it can't use are skipped, and make the file read only", () => {
  const hand = (customModels) => P.parseStore(JSON.stringify({ version: 3, profiles: [], assign: {}, customModels }));
  const first = "A custom model in the file can't be used (see below), so it is read only here: fix or remove it to save";
  const cases = [
    [{ nope: ["x"] }, 'Skipped the custom models of "nope": there is no such harness'],
    [{ "\u001b[31m": ["x"] }, "Skipped the custom models of a harness: there is no such harness"],
    [{ codex: "gpt" }, "Skipped the custom models of Codex: they aren't a list"],
    [{ codex: ["ok", "opus[1m]"] }, "Skipped the custom models of Codex: #2: Model: letters, digits and . _ : / @ + - only, starting with a letter or digit"],
    [{ codex: ["ok", 5] }, "Skipped the custom models of Codex: #2: Model: letters, digits and . _ : / @ + - only, starting with a letter or digit"],
    [{ codex: ["ok", "ok"] }, "Skipped the custom models of Codex: ok is listed twice"],
  ];
  for (const [models, why] of cases) {
    const r = hand(models);
    assert.equal(r.readOnly, true, JSON.stringify(models));
    assert.deepEqual(r.warnings, [first, why], JSON.stringify(models));
  }
  // OpenCode's are read like any other harness's.
  assert.deepEqual(hand({ opencode: ["opencode/big-pickle"] }), { store: { ...P.emptyStore(), customModels: { opencode: ["opencode/big-pickle"] } }, warnings: [], readOnly: false });
  // What can be used is still offered.
  assert.deepEqual(hand({ codex: ["ok", "opus[1m]"] }).store.customModels, { codex: ["ok"] });
  for (const models of [[], "x", 5]) {
    const r = hand(models);
    assert.equal(r.readOnly, true);
    assert.deepEqual(r.warnings, [first, "The profiles file's custom models aren't an object"]);
  }
  // Null or missing is none.
  assert.deepEqual(hand(null), { store: { ...P.emptyStore() }, warnings: [], readOnly: false });
  // Also built in: read, no warning, still writable.
  assert.deepEqual(hand({ claude: ["opus", "mine"] }), { store: { ...P.emptyStore(), customModels: { claude: ["opus", "mine"] } }, warnings: [], readOnly: false });
  // Like prompts, custom models are read from an older version's file too (edited by hand).
  const v = (customModels, version) => P.parseStore(JSON.stringify({ version, profiles: [], assign: {}, customModels }));
  assert.deepEqual(v({ pi: ["openai/x"] }, 1), { store: { ...P.emptyStore(), customModels: { pi: ["openai/x"] } }, warnings: [], readOnly: false });
  // A newer version is read only, with its custom models still read.
  const newer = v({ pi: ["openai/x"] }, 8);
  assert.equal(newer.readOnly, true);
  assert.match(newer.warnings[0], /^The profiles file is version 8, saved by a newer herdr-github/);
  assert.deepEqual(newer.store.customModels, { pi: ["openai/x"] });
  // A skipped profile says so first, and once.
  const r = P.parseStore(JSON.stringify({ version: 3, profiles: ["x"], customModels: { nope: [] } }));
  assert.match(r.warnings[0], /Some profiles in the file can't be used/);
  assert.ok(!r.warnings.some((w) => w === first));
});

// ── Auto-pilot ────────────────────────────────────────────────────────

test("the store: custom models are kept under customModels, as rex-extensions' github extension keeps them", () => {
  // A version 3 file as rex-extensions writes it reads as writable, with its model.
  const theirs = JSON.stringify({ version: 3, profiles: [], assign: { resolve: null, review: null }, prompts: { resolve: null, review: null }, customModels: { pi: ["x/y"] } });
  const r = P.parseStore(theirs);
  assert.deepEqual(r, { store: { ...P.emptyStore(), customModels: { pi: ["x/y"] } }, warnings: [], readOnly: false });
  assert.deepEqual(P.modelChoices("pi", r.store).slice(-1), ["x/y"]);
  // Saved again, it is the same file: customModels intact, no "models" key.
  const saved = JSON.parse(P.serializeStore(r.store));
  assert.deepEqual(saved, JSON.parse(theirs));
  assert.equal(Object.hasOwn(saved, "models"), false);
  assert.equal(P.serializeStore(r.store), `${JSON.stringify(JSON.parse(theirs), null, 2)}\n`);
});

test("expandNumbers fills each {numbers} with the issues' numbers, comma-separated in the order given, integers only", () => {
  assert.equal(P.expandNumbers("/auto-pilot --issues {numbers}", [12, 15]), "/auto-pilot --issues 12,15");
  assert.equal(P.expandNumbers("{numbers} then {numbers}", [15, 3, 12]), "15,3,12 then 15,3,12");
  assert.equal(P.expandNumbers("only {numbers}", [7]), "only 7");
  // {number} is Resolve's and Review's token, not Auto-pilot's: it stays as written.
  assert.equal(P.expandNumbers("{number} {NUMBERS} {numbers", [1]), "{number} {NUMBERS} {numbers");
  for (const numbers of [[], [0], [-1], [1.5], [NaN], ["12"], [12, "13; id"], [2 ** 53], [null], null, undefined, 12, "12,13"]) {
    assert.throws(() => P.expandNumbers("x {numbers}", numbers), /not a list of numbers/, JSON.stringify(numbers));
  }
  assert.throws(() => P.expandNumbers(null, [1]), /No prompt/);
  assert.equal(P.PROMPT_LIST_TOKEN, "{numbers}");
  assert.deepEqual(P.PROMPT_KEYS, ["resolve", "review", "autopilot"]);
  assert.deepEqual(P.ACTION_KEYS, ["resolve", "review"], "profiles are still assigned to Resolve and Review only");
});

test("an Auto-pilot prompt needs {numbers}; Resolve and Review still need {number}", () => {
  assert.deepEqual(P.validatePromptTemplate("Auto-pilot {numbers}", "autopilot"), []);
  assert.deepEqual(P.validatePromptTemplate("Fix {number}", "autopilot"), ["must contain {numbers}, where the issues' numbers go"]);
  assert.deepEqual(P.validatePromptTemplate("Fix {numbers}", "resolve"), ["must contain {number}, where the number goes"]);
  assert.deepEqual(P.validatePromptTemplate("Fix {numbers}", "review"), ["must contain {number}, where the number goes"]);
  assert.deepEqual(P.validatePromptTemplate("Fix {number}"), [], "with no key, as Resolve and Review");
  assert.deepEqual(P.validatePromptTemplate(5, "autopilot"), ["must be text"]);
  // Checked as sent, with one longest number in it: 484 + 16 digits is 500.
  assert.deepEqual(P.validatePromptTemplate(`${"x".repeat(484)}{numbers}`, "autopilot"), []);
  assert.match(P.validatePromptTemplate(`${"x".repeat(485)}{numbers}`, "autopilot")[0], /at most 500 characters/);
  assert.match(P.validatePromptTemplate("-x {numbers}", "autopilot")[0], /can't start with/);
});

test("setPrompt keeps the Auto-pilot prompt beside the others, with its own name in its reasons", () => {
  let s = P.setPrompt(P.emptyStore(), "autopilot", "  Run /auto-pilot on {numbers}, one PR each  ");
  assert.deepEqual(s.prompts, { resolve: null, review: null, autopilot: "Run /auto-pilot on {numbers}, one PR each" });
  assert.equal(P.resolvePrompt(s, "autopilot"), "Run /auto-pilot on {numbers}, one PR each");
  assert.equal(P.resolvePrompt(s, "resolve"), null);
  s = P.setPrompt(s, "resolve", "Fix {number}");
  assert.deepEqual(s.prompts, { resolve: "Fix {number}", review: null, autopilot: "Run /auto-pilot on {numbers}, one PR each" });
  assert.equal(P.setPrompt(s, "autopilot", "").prompts.autopilot, null);
  assert.throws(() => P.setPrompt(s, "autopilot", "Fix {number}"), { message: "Auto-pilot prompt: must contain {numbers}, where the issues' numbers go" });
  assert.throws(() => P.setPrompt(s, "autopilot", "a\nb {numbers}"), /^Error: Auto-pilot prompt: no control/);
  // Still not a profile action.
  assert.throws(() => P.assignProfile(s, "autopilot", null), /No action autopilot/);
  assert.equal(P.resolvePrompt({ profiles: [], assign: {}, prompts: { resolve: null, review: null } }, "autopilot"), null, "a store from before version 4");
});

test("serializeStore writes version 4 only with an Auto-pilot prompt, never below it, and reads it back", () => {
  const base = P.upsertProfile(P.emptyStore(), ok({ id: "a", harness: "pi" }));
  const v1 = P.serializeStore(base);
  const ap = "Auto-pilot {numbers} please";
  // The bytes of a store without one are those of before the Auto-pilot prompt: versions 1, 2 and 3.
  assert.equal(v1, '{\n  "version": 1,\n  "profiles": [\n    {\n      "id": "a",\n      "name": "Profile",\n      "harness": "pi"\n    }\n  ],\n  "assign": {\n    "resolve": null,\n    "review": null\n  }\n}\n');
  const v2 = P.serializeStore(P.setPrompt(base, "review", "Review {number}"));
  assert.deepEqual(Object.keys(JSON.parse(v2).prompts), ["resolve", "review"]);
  assert.equal(JSON.parse(v2).version, 2);
  const v3 = P.serializeStore(P.addCustomModel(base, "pi", "x/y"));
  assert.deepEqual(JSON.parse(v3), { ...JSON.parse(v1), version: 3, prompts: { resolve: null, review: null }, customModels: { pi: ["x/y"] } });
  // An Auto-pilot prompt alone: version 4, with every prompt and the custom models.
  const withAp = P.setPrompt(base, "autopilot", ap);
  const v4 = P.serializeStore(withAp);
  assert.deepEqual(JSON.parse(v4), { ...JSON.parse(v1), version: 4, prompts: { resolve: null, review: null, autopilot: ap }, customModels: {} });
  assert.deepEqual(P.parseStore(v4), { store: withAp, warnings: [], readOnly: false });
  // With a custom model and a Resolve prompt too, still version 4, holding all of them.
  const all = P.addCustomModel(P.setPrompt(withAp, "resolve", "Go {number}"), "pi", "x/y");
  const parsed = JSON.parse(P.serializeStore(all));
  assert.deepEqual(parsed, { ...JSON.parse(v1), version: 4, prompts: { resolve: "Go {number}", review: null, autopilot: ap }, customModels: { pi: ["x/y"] } });
  assert.deepEqual(P.parseStore(P.serializeStore(all)).store, all);
  // The Auto-pilot prompt cleared: back to the lowest version that holds the rest,
  // with no "autopilot" key, byte for byte as before.
  assert.equal(P.serializeStore(P.setPrompt(withAp, "autopilot", "")), v1);
  assert.equal(P.serializeStore(P.setPrompt(all, "autopilot", null)), P.serializeStore(P.addCustomModel(P.setPrompt(base, "resolve", "Go {number}"), "pi", "x/y")));
  for (const store of [base, P.setPrompt(base, "review", "Review {number}"), P.addCustomModel(base, "pi", "x/y"), { ...base, prompts: { resolve: null, review: null } }]) {
    const text = P.serializeStore(store);
    assert.ok(JSON.parse(text).version < 4 && !text.includes("autopilot"), text);
  }
});

test("a hand-edited Auto-pilot prompt it can't use is skipped and makes the file read only", () => {
  const hand = (prompts, version = 4) => P.parseStore(JSON.stringify({ version, profiles: [], assign: {}, prompts }));
  let r = hand({ autopilot: "Fix {number}" });
  assert.equal(r.readOnly, true);
  assert.deepEqual(r.warnings, [
    "A prompt in the file can't be used (see below), so it is read only here: fix or remove it to save",
    "Skipped the Auto-pilot prompt: must contain {numbers}, where the issues' numbers go",
  ]);
  assert.equal(r.store.prompts.autopilot, null);
  r = hand({ autopilot: " Go {numbers} " });
  assert.deepEqual(r, { store: { ...P.emptyStore(), prompts: { resolve: null, review: null, autopilot: "Go {numbers}" } }, warnings: [], readOnly: false });
  // Version 4 is read, 5 since launch args, 6 since button labels and 7 since mcc import; 8 is newer, read only.
  assert.equal(hand({}, 4).readOnly, false);
  assert.equal(hand({}, 5).readOnly, false);
  assert.equal(hand({}, 6).readOnly, false);
  assert.equal(hand({}, 7).readOnly, false);
  assert.equal(hand({}, 8).readOnly, true);
  assert.equal(P.STORE_VERSION, 7);
});

test("buildCheck names the commands that check a profile can start: --version, mcc's account, and Pi's or OpenCode's models", () => {
  const steps = (p) => P.buildCheck(p).steps.map((s) => [s.kind, ...s.args].join(" "));
  for (const harness of ["claude", "codex", "vibe"]) {
    assert.deepEqual(P.buildCheck({ harness }), { bin: harness, steps: [{ kind: "version", args: ["--version"] }], modelChecked: null });
    // These have no list of the models they can start: the model isn't checked.
    const withModel = P.buildCheck({ harness, model: P.MODELS[harness][0], thinking: P.THINKING[harness][0] });
    assert.deepEqual([withModel.bin, withModel.steps.length, withModel.modelChecked], [harness, 1, false]);
  }
  assert.deepEqual(steps({ harness: "mcc", model: "opus", thinking: "high" }), ["version --version", "account env -q --shell bash"]);
  assert.equal(P.buildCheck({ harness: "mcc", model: "opus" }).modelChecked, false);
  assert.deepEqual(steps({ harness: "pi" }), ["version --version"]);
  assert.deepEqual(steps({ harness: "pi", model: "anthropic/claude-opus-5-5" }), ["version --version", "models --list-models"]);
  assert.deepEqual(steps({ harness: "opencode", model: "opencode/big-pickle" }), ["version --version", "models models"]);
  assert.equal(P.buildCheck({ harness: "opencode", model: "opencode/big-pickle" }).modelChecked, true);
  // Devin lists its models in-process, so the Test starts no background daemon.
  assert.deepEqual(steps({ harness: "devin" }), ["version --version"]);
  assert.deepEqual(steps({ harness: "devin", model: "swe-2" }), ["version --version", "models models list --process-model in-process"]);
  assert.deepEqual([P.buildCheck({ harness: "devin", model: "swe-2" }).bin, P.buildCheck({ harness: "devin", model: "swe-2" }).modelChecked], ["devin", true]);
  // Only the harness, model and thinking level are checked: a profile with no name or id yet can be tested.
  assert.doesNotThrow(() => P.buildCheck({ id: "", name: "", harness: "claude" }));
});

test("buildCheck throws the reasons of a harness, model or thinking level that can't start, field by field", () => {
  assert.throws(() => P.buildCheck(null), /^Error: Harness: /);
  assert.throws(() => P.buildCheck({ harness: "bash" }), /^Error: Harness: one of /);
  assert.throws(() => P.buildCheck({ harness: "claude", model: "--dangerous" }), /^Error: Model: /);
  assert.throws(() => P.buildCheck({ harness: "codex", thinking: "max" }), /^Error: Thinking: one of low, medium, high, xhigh$/);
  assert.throws(() => P.buildCheck({ harness: "codex", model: "a b", thinking: "max" }), /^Error: Model: .*; Thinking: /);
});

test("listsModel finds a model in OpenCode's and Pi's model lists, and nothing else", () => {
  const opencode = "opencode/big-pickle\nopenai/gpt-5.5\n";
  assert.equal(P.listsModel("opencode", opencode, "openai/gpt-5.5"), true);
  assert.equal(P.listsModel("opencode", opencode, "openai/gpt-5"), false);
  assert.equal(P.listsModel("opencode", opencode, "gpt-5.5"), false);
  const pi = [
    "provider             model                         context  max-out  thinking  images",
    "anthropic            claude-opus-5-5               1M       128K     yes       yes   ",
    "groq                 openai/gpt-oss-120b           131K     65K      yes       no    ",
  ].join("\n");
  assert.equal(P.listsModel("pi", pi, "anthropic/claude-opus-5-5"), true);
  assert.equal(P.listsModel("pi", pi, "claude-opus-5-5"), true);
  assert.equal(P.listsModel("pi", pi, "groq/openai/gpt-oss-120b"), true);
  assert.equal(P.listsModel("pi", pi, "openai/gpt-oss-120b"), true);
  assert.equal(P.listsModel("pi", pi, "anthropic/claude-haiku-5-5"), false);
  assert.equal(P.listsModel("pi", pi, "openai/claude-opus-5-5"), false);
  // The table's heading isn't a model, and no list holds an empty one.
  assert.equal(P.listsModel("pi", pi, "provider/model"), false);
  assert.equal(P.listsModel("pi", pi, ""), false);
  assert.equal(P.listsModel("opencode", null, "openai/gpt-5.5"), false);
  assert.equal(P.listsModel("codex", "gpt-5.5\n", "gpt-5.5"), false);
});

test("listsModel finds a Devin family, alias or model's own name in `devin models list`", () => {
  // As Devin 3000.14 prints it, cut short.
  const devin = [
    "Available models (54 families)",
    "",
    "Adaptive (adaptive)",
    "  adaptive                                     Adaptive  [$0.5 / 1M Input · $2 / 1M Output]",
    "",
    "SWE-2 (swe-2)",
    "  aliases: swe",
    "  swe-2-high                                   SWE-2 High  [262K context, Free]",
    "",
    "Claude Opus 5.5 (claude-opus-5.5)",
    "  claude-opus-5-5-high                         Claude Opus 5.5 High  [1M context, $4 / 1M Input]",
    "",
    "Claude Sonnet 5 (claude-sonnet-5)",
    "  aliases: claude, sonnet",
    "  claude-sonnet-5-medium                       Claude Sonnet 5 Medium  [1M context, $3 / 1M Input]",
    "",
    "Pass a family slug, alias, or model UID to `--model` (e.g. `--model opus`)",
    "or switch models in a session with `/model <name>`.",
  ].join("\n");
  for (const m of ["adaptive", "swe-2", "swe", "swe-2-high", "claude-opus-5.5", "claude-opus-5-5-high", "claude", "sonnet", "claude-sonnet-5-medium"]) {
    assert.equal(P.listsModel("devin", devin, m), true, m);
  }
  // Not a heading's words, a description, or what the closing hint names.
  for (const m of ["Adaptive", "SWE-2", "aliases:", "Claude", "opus", "claude-opus-5-5", "claude-opus", ""]) {
    assert.equal(P.listsModel("devin", devin, m), false, m);
  }
});

// ── A profile's own launch arguments ──────────────────────────────────

test("a profile's args go after its model and thinking flags, and before the prompt, for every harness", () => {
  const launch = (p) => P.buildLaunch(ok({ ...p, args: ["--a", "b=1"] }), PROMPT);
  assert.deepEqual(launch({ harness: "mcc", model: "opus", thinking: "max" }),
    { mode: "command", argv: ["mcc", "run", "--", "--model", "opus", "--effort", "max", "--a", "b=1", PROMPT], warnings: [] });
  assert.deepEqual(launch({ harness: "claude", model: "sonnet", thinking: "high" }),
    { mode: "agent", kind: "claude", extraArgs: ["--model", "sonnet", "--effort", "high", "--a", "b=1"], warnings: [] });
  assert.deepEqual(launch({ harness: "codex", model: "gpt-5", thinking: "low" }).extraArgs, ["-m", "gpt-5", "-c", 'model_reasoning_effort="low"', "--a", "b=1"]);
  assert.deepEqual(launch({ harness: "pi", model: "m", thinking: "off" }).extraArgs, ["--model", "m", "--thinking", "off", "--a", "b=1"]);
  // Devin's prompt must follow --, so the args come before it.
  assert.deepEqual(launch({ harness: "devin", model: "swe-2" }).argv, ["devin", "--model", "swe-2", "--a", "b=1", "--", PROMPT]);
  assert.deepEqual(launch({ harness: "devin" }).argv, ["devin", "--a", "b=1", "--", PROMPT]);
  // OpenCode without a model is an agent: its args are its extraArgs (the panel adds --prompt after them).
  assert.deepEqual(launch({ harness: "opencode" }), { mode: "agent", kind: "opencode", extraArgs: ["--a", "b=1"], warnings: [] });
  // With a model, after --standalone and before --prompt, never before env or the command.
  assert.deepEqual(launch({ harness: "opencode", model: "a/b" }).argv,
    ["env", 'OPENCODE_CONFIG_CONTENT={"model":"a/b"}', "opencode", "--standalone", "--a", "b=1", "--prompt", PROMPT]);
  // Mistral Vibe: after vibe, with or without env's variable before it.
  assert.deepEqual(launch({ harness: "vibe" }).argv, ["vibe", "--a", "b=1", PROMPT]);
  assert.deepEqual(launch({ harness: "vibe", model: "glm-5-3" }).argv, ["env", "VIBE_ACTIVE_MODEL=glm-5-3", "vibe", "--a", "b=1", PROMPT]);
  // With no model or thinking, the args alone; each word stays one word, in its order.
  assert.deepEqual(launch({ harness: "claude" }).extraArgs, ["--a", "b=1"]);
  assert.deepEqual(P.buildLaunch(ok({ harness: "claude", args: ["--permission-mode", "bypassPermissions"] }), PROMPT).extraArgs, ["--permission-mode", "bypassPermissions"]);
  assert.deepEqual(P.buildLaunch(ok({ harness: "mcc", args: ["--dangerously-skip-permissions"] }), PROMPT).argv, ["mcc", "run", "--", "--dangerously-skip-permissions", PROMPT]);
});

test("a profile without args, or with an empty list, starts exactly as before", () => {
  // What each harness started before launch args, for a profile with a model and thinking level and one without.
  const before = [
    [{ harness: "mcc", model: "opus", thinking: "max" }, { mode: "command", argv: ["mcc", "run", "--", "--model", "opus", "--effort", "max", PROMPT], warnings: [] }],
    [{ harness: "mcc" }, { mode: "command", argv: ["mcc", "run", "--", PROMPT], warnings: [] }],
    [{ harness: "claude", model: "sonnet", thinking: "high" }, { mode: "agent", kind: "claude", extraArgs: ["--model", "sonnet", "--effort", "high"], warnings: [] }],
    [{ harness: "claude" }, { mode: "agent", kind: "claude", extraArgs: [], warnings: [] }],
    [{ harness: "codex", model: "gpt-5", thinking: "low" }, { mode: "agent", kind: "codex", extraArgs: ["-m", "gpt-5", "-c", 'model_reasoning_effort="low"'], warnings: [] }],
    [{ harness: "pi", model: "m", thinking: "off" }, { mode: "agent", kind: "pi", extraArgs: ["--model", "m", "--thinking", "off"], warnings: [] }],
    [{ harness: "opencode" }, { mode: "agent", kind: "opencode", extraArgs: [], warnings: [] }],
    [{ harness: "opencode", model: "a/b" }, { mode: "command", argv: ["env", 'OPENCODE_CONFIG_CONTENT={"model":"a/b"}', "opencode", "--standalone", "--prompt", PROMPT], warnings: [] }],
    [{ harness: "vibe" }, { mode: "command", argv: ["vibe", PROMPT], warnings: [] }],
    [{ harness: "vibe", model: "glm-5-3" }, { mode: "command", argv: ["env", "VIBE_ACTIVE_MODEL=glm-5-3", "vibe", PROMPT], warnings: [] }],
    [{ harness: "devin", model: "swe-2" }, { mode: "command", argv: ["devin", "--model", "swe-2", "--", PROMPT], warnings: [] }],
    [{ harness: "devin" }, { mode: "command", argv: ["devin", "--", PROMPT], warnings: [] }],
  ];
  for (const [p, plan] of before) {
    for (const args of [undefined, null, []]) {
      assert.deepEqual(P.buildLaunch(ok({ ...p, ...(args === undefined ? {} : { args }) }), PROMPT), plan, `${JSON.stringify(p)} args ${JSON.stringify(args)}`);
    }
  }
  assert.deepEqual(P.buildLaunch(P.DEFAULT_PROFILE, PROMPT).argv, ["mcc", "run", "--", PROMPT]);
});

test("validateArgs takes flags, values, quotes and =, and refuses what would break the command line", () => {
  for (const args of [["--dangerously-skip-permissions"], ["--permission-mode", "bypassPermissions"], ["-c", "model_reasoning_effort=high"],
    ["-c", 'model_reasoning_effort="high"'], ["--name", "it's"], ["-x"], ["é日本"], Array(P.ARGS_MAX_WORDS).fill("-v"), ["x".repeat(P.ARGS_WORD_MAX)], []]) {
    assert.deepEqual(P.validateArgs(args), [], JSON.stringify(args));
    assert.deepEqual(P.validateProfile(ok({ harness: "claude", args })), [], JSON.stringify(args));
  }
  const refused = [
    [["--"], /word 1 is --/],
    [["-v", ""], /word 2 is empty/],
    [["a b"], /word 1 has a space/],
    [["a\tb"], /word 1 has a space/],
    [["a\x1b[2Jb"], /word 1 has a space, a control/],
    [["a\nb"], /control/],
    [["a b"], /control/],
    [["a b"], /control/],
    [["a​b"], /control/],
    [["a\\b"], /backslash/],
    [Array(P.ARGS_MAX_WORDS + 1).fill("-v"), new RegExp(`at most ${P.ARGS_MAX_WORDS} words`)],
    [["x".repeat(P.ARGS_WORD_MAX + 1)], new RegExp(`longer than ${P.ARGS_WORD_MAX} characters`)],
    [["-v", 3], /word 2 must be text/],
    ["--verbose", /must be a list of words/],
    [{ 0: "-v" }, /must be a list of words/],
  ];
  for (const [args, why] of refused) {
    const errors = P.validateProfile(ok({ harness: "claude", args }));
    assert.ok(errors.length && errors.every((e) => e.startsWith("Args: ")), `${JSON.stringify(args)}: ${errors}`);
    assert.ok(errors.some((e) => why.test(e)), `${JSON.stringify(args)}: ${errors}`);
    // One reason a part: the form splits them on "; ", and none quotes the word.
    for (const e of errors) assert.ok(!e.includes("; ") && !/[\x00-\x1f]/.test(e), e);
    assert.throws(() => P.buildLaunch(ok({ harness: "claude", args }), PROMPT), /^Error: Invalid profile: Args: /);
  }
  // Absent or null is no args.
  assert.deepEqual(P.validateProfile(ok({ harness: "claude", args: null })), []);
});

test("normalizeProfile keeps a non-empty list of args, a copy, and drops an empty one", () => {
  const args = ["--a", "b"];
  const kept = P.normalizeProfile(ok({ harness: "pi", args }));
  assert.deepEqual(kept, { id: "p", name: "Profile", harness: "pi", args: ["--a", "b"] });
  assert.notEqual(kept.args, args);
  for (const none of [[], null, undefined]) assert.deepEqual(P.normalizeProfile(ok({ harness: "pi", args: none })), { id: "p", name: "Profile", harness: "pi" });
  // Args that aren't a list are kept, so they are refused rather than dropped.
  assert.equal(P.normalizeProfile(ok({ harness: "pi", args: "--a" })).args, "--a");
  assert.deepEqual(P.upsertProfile(P.emptyStore(), ok({ harness: "pi", args: [] })).profiles, [{ id: "p", name: "Profile", harness: "pi" }]);
  assert.throws(() => P.upsertProfile(P.emptyStore(), ok({ harness: "pi", args: ["--"] })), /^Error: Args: word 1 is --/);
});

test("serializeStore writes version 5 only with a profile's args, reads them back, and goes back down without", () => {
  const base = P.upsertProfile(P.emptyStore(), ok({ id: "a", harness: "pi" }));
  // Without args, the bytes and version of before launch args.
  const v1 = P.serializeStore(base);
  assert.equal(v1, '{\n  "version": 1,\n  "profiles": [\n    {\n      "id": "a",\n      "name": "Profile",\n      "harness": "pi"\n    }\n  ],\n  "assign": {\n    "resolve": null,\n    "review": null\n  }\n}\n');
  assert.equal(P.serializeStore(P.upsertProfile(base, ok({ id: "a", harness: "pi", args: [] }), "a")), v1);
  const withAp = P.setPrompt(base, "autopilot", "Go {numbers}");
  assert.equal(JSON.parse(P.serializeStore(withAp)).version, 4);
  // With args: version 5, a superset of version 4, the args last in their profile.
  const withArgs = P.upsertProfile(base, ok({ id: "a", harness: "pi", thinking: "high", args: ["--x", "y=1"] }), "a");
  const v5 = P.serializeStore(withArgs);
  assert.deepEqual(JSON.parse(v5), {
    version: 5,
    profiles: [{ id: "a", name: "Profile", harness: "pi", thinking: "high", args: ["--x", "y=1"] }],
    assign: { resolve: null, review: null },
    prompts: { resolve: null, review: null, autopilot: null },
    customModels: {},
  });
  assert.deepEqual(Object.keys(JSON.parse(v5).profiles[0]), ["id", "name", "harness", "thinking", "args"]);
  // Read back the same, after a restart: the store is the file.
  assert.deepEqual(P.parseStore(v5), { store: withArgs, warnings: [], readOnly: false });
  assert.equal(P.serializeStore(P.parseStore(v5).store), v5);
  // With everything else too, still version 5, holding all of it.
  const all = P.addCustomModel(P.setPrompt(P.setPrompt(withArgs, "autopilot", "Go {numbers}"), "resolve", "Fix {number}"), "pi", "x/y");
  const parsed = JSON.parse(P.serializeStore(all));
  assert.equal(parsed.version, 5);
  assert.deepEqual(parsed.prompts, { resolve: "Fix {number}", review: null, autopilot: "Go {numbers}" });
  assert.deepEqual(parsed.customModels, { pi: ["x/y"] });
  assert.deepEqual(P.parseStore(P.serializeStore(all)).store, all);
  // The args removed: back to the lowest version that holds the rest, byte for byte.
  const cleared = P.upsertProfile(withArgs, ok({ id: "a", harness: "pi", thinking: "high" }), "a");
  assert.equal(JSON.parse(P.serializeStore(cleared)).version, 1);
  assert.ok(!P.serializeStore(cleared).includes("args"));
  assert.equal(P.serializeStore(P.removeProfile(withArgs, "a")), P.serializeStore(P.removeProfile(base, "a")));
});

test("args it can't use make their profile skipped and the file read only; a newer version stays read only", () => {
  const hand = (args, version = 5) => P.parseStore(JSON.stringify({ version, profiles: [ok({ id: "a", harness: "claude", args })], assign: { resolve: "a" } }));
  for (const args of ["--verbose", ["--"], ["a\\b"], [""], [1], ["a\x1b[2Jb"], Array(P.ARGS_MAX_WORDS + 1).fill("-v")]) {
    const r = hand(args);
    assert.equal(r.readOnly, true, JSON.stringify(args));
    assert.deepEqual(r.store.profiles, [], JSON.stringify(args));
    assert.equal(r.warnings[0], "Some profiles in the file can't be used (see below), so it is read only here: fix or remove them to save");
    assert.match(r.warnings[1], /^Skipped profile "a": Args: /);
    assert.ok(!r.warnings.some((w) => w.includes("\x1b")), "a word from the file never reaches the screen");
  }
  // Good args are read, from version 5 and, written by hand, from an older version too.
  for (const version of [5, 1]) {
    assert.deepEqual(hand(["--x"], version), { store: { ...P.emptyStore(), profiles: [{ id: "a", name: "Profile", harness: "claude", args: ["--x"] }], assign: { resolve: "a", review: null } }, warnings: [], readOnly: false });
  }
  // An empty list is no args, and doesn't make the file read only.
  assert.deepEqual(hand([]).store.profiles, [{ id: "a", name: "Profile", harness: "claude" }]);
  assert.equal(hand([]).readOnly, false);
  // A newer version is still read only, its args read.
  const newer = hand(["--x"], 8);
  assert.equal(newer.readOnly, true);
  assert.match(newer.warnings[0], /version 8, saved by a newer herdr-github than this panel/);
  assert.deepEqual(newer.store.profiles[0].args, ["--x"]);
});

// ── Button labels ───────────────────────────────────────────────────────────

test("validateLabel takes one short printable line, and refuses what can't be drawn as it is", () => {
  for (const good of ["Fix", "Security review", "Ship it 🚀", "Résoudre", "x".repeat(P.LABEL_MAX)]) assert.deepEqual(P.validateLabel(good), [], good);
  assert.deepEqual(P.validateLabel(""), ["can't be empty"]);
  assert.deepEqual(P.validateLabel("   "), ["can't be empty"]);
  assert.deepEqual(P.validateLabel(" Fix"), ["no spaces at either end"]);
  assert.deepEqual(P.validateLabel("x".repeat(P.LABEL_MAX + 1)), [`at most ${P.LABEL_MAX} characters`]);
  for (const bad of ["a\x1b[2Jb", "a\nb", "a\tb", "a\\b", "a‮b", "a​b"]) {
    assert.deepEqual(P.validateLabel(bad), ["no control, invisible or private-use characters, line breaks or backslashes"], JSON.stringify(bad));
  }
  assert.deepEqual(P.validateLabel(12), ["must be text"]);
});

test("setLabel keeps a label per button, trimmed, and empty goes back to the button's own name", () => {
  let s = P.emptyStore();
  for (const a of P.LABEL_KEYS) assert.equal(P.buttonLabel(s, a), P.DEFAULT_LABELS[a]);
  s = P.setLabel(s, "resolve", "  Fix  ");
  s = P.setLabel(s, "autopilot", "Fix all");
  assert.deepEqual(s.labels, { resolve: "Fix", review: null, autopilot: "Fix all" });
  assert.equal(P.buttonLabel(s, "resolve"), "Fix");
  assert.equal(P.buttonLabel(s, "review"), "Review");
  assert.equal(P.resolveLabel(s, "review"), null);
  // The prompts and profiles are left as they are.
  assert.deepEqual(s.prompts, P.emptyStore().prompts);
  s = P.setLabel(s, "resolve", "");
  assert.equal(P.resolveLabel(s, "resolve"), null);
  s = P.setLabel(s, "autopilot", null);
  assert.deepEqual(s.labels, { resolve: null, review: null, autopilot: null });
  // Each reason starts with the field's name, for the editor to show under it.
  assert.throws(() => P.setLabel(s, "review", "a\\b"), { message: "Review label: no control, invisible or private-use characters, line breaks or backslashes" });
  assert.throws(() => P.setLabel(s, "autopilot", "x".repeat(30)), { message: `Auto-pilot label: at most ${P.LABEL_MAX} characters` });
  assert.throws(() => P.setLabel(s, "merge", "x"), /No action merge/);
  // A store from before labels has none: every button shows its name.
  assert.equal(P.buttonLabel({ version: 1, profiles: [], assign: {} }, "resolve"), "Resolve");
});

test("serializeStore writes version 6 only with a label, a superset of version 5, and goes back down without", () => {
  const base = P.upsertProfile(P.emptyStore(), { id: "a", name: "A", harness: "claude" });
  const v1 = P.serializeStore(base);
  // A label: version 6, holding everything, the labels last.
  const labelled = P.setLabel(base, "review", "Security review");
  const text = P.serializeStore(labelled);
  assert.deepEqual(JSON.parse(text), {
    version: 6, profiles: [{ id: "a", name: "A", harness: "claude" }], assign: { resolve: null, review: null },
    prompts: { resolve: null, review: null, autopilot: null }, customModels: {}, labels: { resolve: null, review: "Security review", autopilot: null },
  });
  assert.deepEqual(Object.keys(JSON.parse(text)).at(-1), "labels");
  // Read back as it was, and not read only.
  const back = P.parseStore(text);
  assert.equal(back.readOnly, false);
  assert.deepEqual(back.warnings, []);
  assert.deepEqual(back.store.labels, labelled.labels);
  assert.equal(P.serializeStore(back.store), text);
  // With args, prompts and models too: still version 6, holding them all.
  let all = P.upsertProfile(labelled, { id: "a", name: "A", harness: "claude", args: ["--x"] }, "a");
  all = P.setPrompt(P.setPrompt(all, "resolve", "Fix {number}"), "autopilot", "Go {numbers}");
  all = P.addCustomModel(all, "claude", "my-model");
  const full = JSON.parse(P.serializeStore(all));
  assert.equal(full.version, 6);
  assert.deepEqual(full.profiles[0].args, ["--x"]);
  assert.deepEqual(full.prompts, { resolve: "Fix {number}", review: null, autopilot: "Go {numbers}" });
  assert.deepEqual(full.customModels, { claude: ["my-model"] });
  assert.deepEqual(full.labels, { resolve: null, review: "Security review", autopilot: null });
  // Cleared, the file goes back to the version it was, byte for byte.
  assert.equal(P.serializeStore(P.setLabel(labelled, "review", "")), v1);
});

test("a hand-edited label it can't use is skipped and makes the file read only; good ones are read", () => {
  const hand = (labels, version = 6) => P.parseStore(JSON.stringify({ version, profiles: [], assign: {}, labels }));
  for (const [labels, warning] of [
    [{ resolve: "a\x1b[2Jb" }, "Skipped the Resolve label: no control, invisible or private-use characters, line breaks or backslashes"],
    [{ review: 7 }, "Skipped the Review label: must be text"],
    [{ autopilot: "x".repeat(40) }, `Skipped the Auto-pilot label: at most ${P.LABEL_MAX} characters`],
  ]) {
    const r = hand(labels);
    assert.equal(r.readOnly, true, JSON.stringify(labels));
    assert.deepEqual(r.store.labels, { resolve: null, review: null, autopilot: null });
    assert.equal(r.warnings[0], "A button label in the file can't be used (see below), so it is read only here: fix or remove it to save");
    assert.equal(r.warnings[1], warning);
    assert.ok(!r.warnings.some((w) => w.includes("\x1b")), "a label from the file never reaches the screen");
  }
  const notObject = hand(["Fix"]);
  assert.equal(notObject.readOnly, true);
  assert.ok(notObject.warnings.includes("The profiles file's labels aren't an object"));
  // Good ones are read trimmed; empty and null ones are no label.
  const r = hand({ resolve: " Fix ", review: "", autopilot: null });
  assert.deepEqual(r, { store: { ...P.emptyStore(), labels: { resolve: "Fix", review: null, autopilot: null } }, warnings: [], readOnly: false });
});

// ── Profiles imported from mcc ────────────────────────────────────────

test("an mcc profile is a safe name on Claude Code via mcc run only; default is mcc's own", () => {
  for (const mccProfile of ["work", "default", "cvp-api", "cs_konal", "Lab.2", "_x", "x".repeat(64)]) {
    assert.deepEqual(P.validateProfile(ok({ harness: "mcc", mccProfile })), [], mccProfile);
  }
  assert.deepEqual(P.validateProfile(ok({ harness: "mcc", mccProfile: "" })), [], "empty is none");
  // Nothing mcc would read as a flag, nothing a shell would read, nothing it can't draw.
  for (const mccProfile of ["-x", "--all", "a b", "a'b", 'a"b', "$(id)", "a;id", "a/b", "é", "a\x1b[2Jb", "x".repeat(65), 5, ["work"]]) {
    assert.deepEqual(P.validateProfile(ok({ harness: "mcc", mccProfile })), ["Mcc profile: letters, digits and . _ - only, starting with a letter, digit or _"], JSON.stringify(mccProfile));
  }
  // Another harness would start another account than the profile says.
  for (const harness of P.HARNESSES.filter((h) => h !== "mcc")) {
    assert.deepEqual(P.validateProfile(ok({ harness, mccProfile: "work" })), ["Mcc profile: only Claude Code via mcc run starts one"], harness);
  }
});

test("an imported profile starts mcc run --profile <name>, before -- and its flags; one without starts as before", () => {
  const launch = (p) => P.buildLaunch(ok({ harness: "mcc", ...p }), PROMPT).argv;
  assert.deepEqual(launch({ mccProfile: "work" }), ["mcc", "run", "--profile", "work", "--", PROMPT]);
  assert.deepEqual(launch({ mccProfile: "default", model: "opus", thinking: "high", args: ["--verbose"] }),
    ["mcc", "run", "--profile", "default", "--", "--model", "opus", "--effort", "high", "--verbose", PROMPT]);
  assert.deepEqual(launch({}), ["mcc", "run", "--", PROMPT]);
  assert.deepEqual(launch({ mccProfile: "" }), ["mcc", "run", "--", PROMPT]);
  // Checked again: a name that isn't safe never reaches the command line.
  assert.throws(() => launch({ mccProfile: "--dangerously-skip-permissions" }), /^Error: Invalid profile: Mcc profile: /);
  assert.throws(() => P.buildLaunch(ok({ harness: "claude", mccProfile: "work" }), PROMPT), /^Error: Invalid profile: Mcc profile: only /);
});

test("buildCheck's account step names an imported profile's own mcc profile", () => {
  const steps = (p) => P.buildCheck(p).steps.map((s) => [s.kind, ...s.args].join(" "));
  assert.deepEqual(steps({ harness: "mcc", mccProfile: "work" }), ["version --version", "account env -q --shell bash work"]);
  assert.deepEqual(steps({ harness: "mcc" }), ["version --version", "account env -q --shell bash"]);
  assert.throws(() => P.buildCheck({ harness: "mcc", mccProfile: "-x" }), /^Error: Mcc profile: /);
});

test("serializeStore writes version 7 only with an imported profile, a superset of version 6, and goes back down without", () => {
  const plain = P.upsertProfile(P.emptyStore(), { id: "a", name: "A", harness: "claude" });
  const v1 = P.serializeStore(plain);
  const imported = P.upsertProfile(plain, { id: "work", name: "mcc work", harness: "mcc", mccProfile: "work", model: "opus", thinking: "high" });
  const text = P.serializeStore(imported);
  assert.deepEqual(JSON.parse(text), {
    version: 7,
    profiles: [{ id: "a", name: "A", harness: "claude" }, { id: "work", name: "mcc work", harness: "mcc", mccProfile: "work", model: "opus", thinking: "high" }],
    assign: { resolve: null, review: null }, prompts: { resolve: null, review: null, autopilot: null }, customModels: {}, labels: { resolve: null, review: null, autopilot: null },
  });
  // Read back as it was, and not read only.
  const back = P.parseStore(text);
  assert.deepEqual([back.readOnly, back.warnings], [false, []]);
  assert.deepEqual(back.store.profiles, imported.profiles);
  assert.equal(P.serializeStore(back.store), text);
  // With a label and args too: still version 7, holding them all.
  const all = P.setLabel(P.upsertProfile(imported, { ...imported.profiles[1], args: ["--x"] }, "work"), "resolve", "Fix");
  const full = JSON.parse(P.serializeStore(all));
  assert.equal(full.version, 7);
  assert.deepEqual([full.profiles[1].mccProfile, full.profiles[1].args, full.labels.resolve], ["work", ["--x"], "Fix"]);
  // Removed, the file goes back to the version it was, byte for byte.
  assert.equal(P.serializeStore(P.removeProfile(imported, "work")), v1);
  // A bad mcc profile in the file skips its profile and makes the file read only.
  const bad = P.parseStore(text.replace('"mccProfile": "work"', '"mccProfile": "-x"'));
  assert.equal(bad.readOnly, true);
  assert.deepEqual(bad.store.profiles.map((p) => p.id), ["a"]);
  assert.match(bad.warnings[1], /^Skipped profile "work": Mcc profile: /);
});

test("parseMccUsage lists mcc's Claude Code profiles, without Devin's or a name it can't pass on, and refuses another schema", () => {
  const usage = (profiles, schema = 2) => JSON.stringify({ schema, profiles, updated_at: "2026-11-24T10:00:00Z" });
  assert.deepEqual(P.parseMccUsage(usage([
    { name: "cskonal", provider: "claude", is_default: false, usage: {} },
    { name: "default", provider: "claude", is_default: true },
    { name: "cvp-api", provider: "claude", auth: "api_key" },
    { name: "devin", provider: "devin", is_default: false },
    { name: "old" },
    { name: "-x" }, { name: "a b" }, { name: "x\x1b[2J" }, { name: "日本" }, { name: 5 }, null, "work",
  ])), [{ name: "cskonal", isDefault: false }, { name: "default", isDefault: true }, { name: "cvp-api", isDefault: false }, { name: "old", isDefault: false }]);
  assert.deepEqual(P.parseMccUsage(usage([])), []);
  for (const text of [usage([], 1), usage([], "2"), JSON.stringify({ schema: 2 }), JSON.stringify({ schema: 2, profiles: {} }), "not json", "", "null"]) {
    assert.throws(() => P.parseMccUsage(text), /^Error: unexpected mcc output \(schema [12?]\); update mcc$/, text);
  }
});

test("importedProfile: the mcc profile's model and thinking level from its settings, an id of its name, and none twice", () => {
  const store = P.emptyStore();
  // What a plain mcc run of it starts with: its settings.json's model and effortLevel.
  assert.deepEqual(P.importedProfile("work", { model: "opus", effortLevel: "high", theme: "dark" }, store),
    { id: "work", name: "mcc work", harness: "mcc", mccProfile: "work", model: "opus", thinking: "high" });
  // One it can't pass on is left empty, which still starts the profile's own; so is no settings.json.
  assert.deepEqual(P.importedProfile("work", { model: "opus[1m]", effortLevel: "ultra" }, store), { id: "work", name: "mcc work", harness: "mcc", mccProfile: "work" });
  for (const settings of [null, {}, [], "opus", { model: 5, effortLevel: ["high"] }]) {
    assert.deepEqual(P.importedProfile("work", settings, store), { id: "work", name: "mcc work", harness: "mcc", mccProfile: "work" }, JSON.stringify(settings));
  }
  // "default" is the built-in profile's id; other characters become -.
  assert.equal(P.importedProfile("default", null, store).id, "mcc-default");
  assert.equal(P.importedProfile("Default", null, store).id, "mcc-default");
  assert.deepEqual(["Lab.2", "cs_konal", "_x", "__", "A-B"].map((n) => P.importedProfile(n, null, store).id), ["lab-2", "cs-konal", "x", "mcc-profile", "a-b"]);
  // An id taken already gets -2, -3…, kept within 32 characters.
  let s = P.upsertProfile(P.upsertProfile(store, { id: "work", name: "Work", harness: "codex" }), { id: "work-2", name: "W2", harness: "pi" });
  assert.equal(P.importedProfile("work", null, s).id, "work-3");
  const long = "x".repeat(64);
  assert.equal(P.importedProfile(long, null, store).id, "x".repeat(32));
  s = P.upsertProfile(store, { id: "x".repeat(32), name: "X", harness: "pi" });
  assert.equal(P.importedProfile(long, null, s).id, `${"x".repeat(30)}-2`);
  // The name is at most 40 characters, and every imported profile is valid.
  assert.equal(P.importedProfile(long, null, store).name, `mcc ${"x".repeat(36)}`);
  for (const n of ["work", "default", long, "_x", "Lab.2"]) assert.deepEqual(P.validateProfile(P.importedProfile(n, { model: "sonnet", effortLevel: "max" }, store)), [], n);
  // A name it can't pass on isn't imported.
  for (const n of ["-x", "a b", "", null]) assert.throws(() => P.importedProfile(n, null, store), /^Error: Mcc profile: /, String(n));
});

// ── A file newer than the panel ───────────────────────────────────────

test("a file from a newer herdr-github says to reopen the panel, and is read only; another bad version says what it did", () => {
  const next = P.STORE_VERSION + 1;
  const newer = P.parseStore(JSON.stringify({ version: next, profiles: [ok({ harness: "pi" })] }));
  assert.equal(newer.readOnly, true);
  assert.equal(newer.warnings[0], `The profiles file is version ${next}, saved by a newer herdr-github than this panel, which reads up to version ${P.STORE_VERSION}: update herdr-github if needed, then close and reopen the panel to edit it. Until then it is read only here`);
  assert.equal(newer.store.profiles[0].harness, "pi");
  // A version that isn't a whole number newer than this one keeps saying what it is.
  for (const [version, shown] of [["7", '"7"'], [7.5, "7.5"], [0, "0"], [-1, "-1"], [null, "null"], [undefined, "null"]]) {
    const r = P.parseStore(JSON.stringify({ version, profiles: [] }));
    assert.equal(r.readOnly, true, shown);
    assert.equal(r.warnings[0], `The profiles file is version ${shown}, not 1, 2, 3, 4, 5, 6 or 7: it is read only here`, shown);
  }
});

test("a version 7 file with an imported profile is edited, added to and removed from, and stays writable", () => {
  const v7 = P.serializeStore(P.upsertProfile(P.upsertProfile(P.emptyStore(), { id: "a", name: "A", harness: "claude" }), { id: "work", name: "mcc work", harness: "mcc", mccProfile: "work", model: "opus" }));
  const read = P.parseStore(v7);
  assert.deepEqual([JSON.parse(v7).version, read.readOnly, read.warnings], [7, false, []]);
  const again = (store) => { const r = P.parseStore(P.serializeStore(store)); assert.deepEqual([r.readOnly, r.warnings], [false, []]); return r.store; };
  // Edited: the imported profile keeps its mcc profile.
  let store = again(P.upsertProfile(read.store, { ...read.store.profiles[1], name: "mcc work!" }, "work"));
  assert.deepEqual(store.profiles[1], { id: "work", name: "mcc work!", harness: "mcc", mccProfile: "work", model: "opus" });
  // Added.
  store = again(P.upsertProfile(store, { id: "b", name: "B", harness: "pi" }));
  assert.deepEqual(store.profiles.map((p) => p.id), ["a", "work", "b"]);
  // Removed.
  store = again(P.removeProfile(store, "a"));
  assert.deepEqual(store.profiles.map((p) => p.id), ["work", "b"]);
  assert.equal(JSON.parse(P.serializeStore(store)).version, 7);
});

test("the CommonJS copy behaves as the app mod's module", async () => {
  const E = await esm();
  assert.deepEqual(Object.keys(E).sort(), Object.keys(P).sort());
  for (const k of ["HARNESSES", "HARNESS_NAMES", "THINKING", "MODELS", "ACTION_KEYS", "DEFAULT_PROFILE", "STORE_VERSION"]) assert.deepEqual(E[k], P[k], k);
  const profiles = [ok({ harness: "codex", model: "gpt-5", thinking: "high" }), ok({ harness: "mcc", thinking: "max" }), ok({ harness: "opencode", model: "m" }), ok({ harness: "claude", model: "a b" })];
  for (const p of profiles) {
    assert.deepEqual(E.validateProfile(p), P.validateProfile(p));
    let a, b;
    try { a = E.buildLaunch(p, PROMPT); } catch (e) { a = e.message; }
    try { b = P.buildLaunch(p, PROMPT); } catch (e) { b = e.message; }
    assert.deepEqual(a, b);
  }
  const text = JSON.stringify({ version: 1, profiles, assign: { resolve: "p" } });
  assert.deepEqual(E.parseStore(text), P.parseStore(text));
  for (const k of ["PROMPT_MAX", "PROMPT_TOKEN", "PROMPT_LABELS"]) assert.deepEqual(E[k], P[k], k);
  const prompts = JSON.stringify({ version: 2, profiles: [], assign: {}, prompts: { resolve: "Go {number}", review: "bad" } });
  assert.deepEqual(E.parseStore(prompts), P.parseStore(prompts));
  for (const t of ["Go {number}", "-x", "a\u2028{number}", "a\\{number}", `${"x".repeat(485)}{number}`, 7]) {
    assert.deepEqual(E.validatePromptTemplate(t), P.validatePromptTemplate(t), JSON.stringify(t));
    assert.deepEqual(E.validatePrompt(t), P.validatePrompt(t), JSON.stringify(t));
    let a, b;
    try { a = E.serializeStore(E.setPrompt(E.emptyStore(), "resolve", t)); } catch (e) { a = e.message; }
    try { b = P.serializeStore(P.setPrompt(P.emptyStore(), "resolve", t)); } catch (e) { b = e.message; }
    assert.equal(a, b, JSON.stringify(t));
  }
  assert.equal(E.expandPrompt("#{number} {number}", 5), P.expandPrompt("#{number} {number}", 5));
  assert.equal(E.resolvePrompt(E.setPrompt(E.emptyStore(), "review", "R {number}"), "review"), P.resolvePrompt(P.setPrompt(P.emptyStore(), "review", "R {number}"), "review"));
  assert.equal(E.parseMccEnv("unset CLAUDE_CONFIG_DIR", "/h"), P.parseMccEnv("unset CLAUDE_CONFIG_DIR", "/h"));
  const store = { ...P.emptyStore(), profiles: [ok({ id: "a", harness: "pi" })], assign: { resolve: "a", review: null } };
  for (const action of ["resolve", "review"]) assert.deepEqual(E.profileChoices(store, action), P.profileChoices(store, action), action);
  for (const id of ["default", "a", "gone"]) assert.deepEqual(E.findChoice(store, id), P.findChoice(store, id), id);
  for (const k of ["PLUGIN_VERSION", "COMMIT_ARGS"]) assert.deepEqual(E[k], P[k], k);
  for (const [r, prefix] of [[revParse(""), ""], [revParse("mods/herdr-github/"), "mods/herdr-github/"], [revParse("x/"), ""], [answer("", 128), ""]]) {
    assert.equal(E.parseCommit(r, prefix), P.parseCommit(r, prefix), JSON.stringify(r));
  }
  for (const c of ["ff6822f", null, undefined]) {
    for (const room of [undefined, 40, 30, 20]) assert.equal(E.versionLine(P.PLUGIN_VERSION, c, room), P.versionLine(P.PLUGIN_VERSION, c, room), `${c} ${room}`);
  }
  // Models (#54).
  assert.deepEqual(E.MODELS, P.MODELS);
  const own = P.addCustomModel(P.emptyStore(), "pi", "openai/x");
  for (const h of P.HARNESSES) {
    assert.equal(E.takesModel(h), P.takesModel(h), h);
    assert.deepEqual(E.modelChoices(h, own, "kept"), P.modelChoices(h, own, "kept"), h);
    assert.equal(E.isCustomModel(own, h, "openai/x"), P.isCustomModel(own, h, "openai/x"), h);
    assert.deepEqual(E.customModels(own, h), P.customModels(own, h), h);
    for (const [fn, m] of [["addCustomModel", "openai/y"], ["addCustomModel", "opus[1m]"], ["removeCustomModel", "openai/x"], ["removeCustomModel", "opus"]]) {
      let a, b;
      try { a = E.serializeStore(E[fn](own, h, m)); } catch (e) { a = e.message; }
      try { b = P.serializeStore(P[fn](own, h, m)); } catch (e) { b = e.message; }
      assert.equal(a, b, `${fn} ${h} ${m}`);
    }
  }
  assert.equal(E.modelKeep({ harness: "pi", model: "x" }, "pi"), P.modelKeep({ harness: "pi", model: "x" }, "pi"));
  assert.equal(E.stepChoice(["", "a"], "a", 1), P.stepChoice(["", "a"], "a", 1));
  const models = JSON.stringify({ version: 3, profiles: [], assign: {}, customModels: { pi: ["ok/1", "bad model"], opencode: ["m"] } });
  assert.deepEqual(E.parseStore(models), P.parseStore(models));
});

test("profiles.cjs is up to date with the app mod's profiles.js", () => {
  const out = execFileSync(process.execPath, [path.join(__dirname, "..", "scripts", "sync-profiles.mjs"), "--check"], { encoding: "utf8" });
  assert.match(out, /profiles\.cjs matches/);
  assert.match(fs.readFileSync(path.join(__dirname, "..", "profiles.cjs"), "utf8"), /^\/\/ GENERATED from mods\/herdr-github\/profiles\.js/);
});
