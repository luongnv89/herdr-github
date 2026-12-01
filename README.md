# herdr-github

The open pull requests and issues of the repo you're in, in a side pane of [herdr](https://herdr.dev). Works with GitHub and GitLab, including self-hosted GitLab and GitHub Enterprise.

![The panel in herdr, showing this repo's open issues: the selected issue with its Resolve button and its URL](docs/preview.svg)

*The issues list, on this repo. The selected issue shows its Resolve button and its URL. This picture was taken before the header's Resolve and Review button was removed (#51) and before the features ported from rex-extensions were added: the header now has `☑ Auto-pilot`, `⚙ Settings`, `↻ Refresh` and `↗ GitHub` on a line of their own under the repo's name, with GitHub's status at the end of the repo's line, and each issue also has a Close button.*

Each row shows the title (up to 2 lines), the description (up to 3 lines) and a meta line:

- **Pull requests** (merge requests on GitLab): number, author and branch, a Draft chip, the review state (Approved, Changes requested, Review), the checks (✓ passed, ● pending, ✗ failed) and the age.
- **Issues:** number and author, up to 3 labels in their colors, and the age.

The selected row also shows its URL on one more line.

On GitLab, merge requests show as `!123` and have no checks mark: the list doesn't carry pipeline status. Their review state shows Changes requested and Review, but not Approved.

Click a pull request or issue, or select it and press enter, to open it in your browser. Clicking needs `ui.mouse_capture = true` in your herdr config. On a remote machine, see [Remote machines](#remote-machines).

On GitHub, each issue has a **Resolve** button and each pull request a **Review** button, which start an agent on it. Which agent, model and thinking level is up to you: see [Agent profiles](#agent-profiles). So is the prompt it gets, and the button's label: see [Custom prompts](#custom-prompts). Each pull request, and each merge request on GitLab, also has a **Merge** button, which merges it once you press it a second time and, unless you choose otherwise, deletes its branch: see [Merge a pull request](#merge-a-pull-request). Each issue, on GitHub and GitLab, has a **Close** button, which closes it without resolving it, also once you press it a second time: see [Close an issue](#close-an-issue). On GitHub's issues, **Auto-pilot** (`☑` in the header, or `p`) puts a checkbox on every issue and runs one agent on the ones you check, with the IDD `auto-pilot` skill or a prompt of your own: see [Auto-pilot several issues](#auto-pilot-several-issues). Every button has a key, and `?` lists the keys of the view you're in.

The repo also holds the same panel for the Herdr desktop app, in `mods/herdr-github` (see [Herdr app](#herdr-app)). The terminal panel is the twin of the GitHub panel in [Whole Herdr](https://github.com/luongnv89/whole-herdr), a layout for the Herdr desktop app, and of the [GitHub panel in rex-extensions](https://github.com/luongnv89/rex-extensions/tree/main/github), the same panel for Rex, where Auto-pilot, the Close button, the merge mode, Settings' tabs, button labels, launch arguments, the Devin harness, profile tests, the import from mcc and GitHub's status first came.

## Screenshots

These are of this repo, taken by scripts (see [Take the screenshots again](#take-the-screenshots-again)). The terminal panel's issues list is at the top of this page. They were taken before the features ported from rex-extensions were added, so they don't show Auto-pilot, the Close buttons, Settings' tabs or GitHub's status; the captions say where a picture no longer matches.

### Terminal panel

![The panel's pull requests list for this repo](docs/screenshots/pull-requests.svg)

*The pull requests list. A pull request's row is like an issue's, with a Review button instead of Resolve, and now a Merge button beside it. This picture was taken before the Merge button was added, the header's Review button was removed (#51), and the header's buttons got their labels. With none open, the list says so.*

![The profile menu that a Resolve click opens under the button, listing the built-in Claude Code via mcc run and three example profiles](docs/screenshots/resolve.svg)

*A Resolve click, with profiles of your own: a menu of them opens under the button, the profile assigned to Resolve chosen. Enter starts it; esc starts nothing. `a` now opens the same menu at the bottom of the panel, just above the key hints.*

![The agent profiles view, listing the built-in profile, three example profiles with what each starts and which action uses it, and the Resolve and Review prompts](docs/screenshots/profiles.svg)

*The profiles view (`s`, or `⚙` in the header): what each profile starts, which one Resolve and Review use, and the prompt each sends. The profiles are examples. This picture was taken before the profiles view became Settings, with a **Profiles**, a **Buttons** and a **Merging** tab: the profiles are now on **Profiles**, and each button's label and prompt, Auto-pilot's included, on **Buttons**.*

### The Herdr app's panel

<img src="docs/screenshots/app-issues.png" width="420" alt="The Herdr app's panel showing this repo's open issues: the selected issue with its Resolve button">

*The issues list in the Herdr app, on this repo. The selected issue shows its Resolve button. This picture was taken before the header's Resolve and Review button was removed (#51), and before the Close buttons and Auto-pilot were added: the header now has the Auto-pilot (on GitHub's issues), settings, interval, refresh and open buttons, and GitHub's status for a github.com repo.*

<img src="docs/screenshots/app-resolve.png" width="420" alt="The menu of profiles that a Resolve click opens at the top of the app's panel, listing the built-in Claude Code via mcc run and three example profiles, the one assigned to Resolve chosen">

*Resolve with `a` (or the `resolve` command) in the app: the menu of profiles opens at the top of the panel, the profile assigned to Resolve chosen.*

<img src="docs/screenshots/app-profiles.png" width="420" alt="The app's agent profiles view, listing the built-in profile, three example profiles with what each starts and which action uses it, and the Resolve and Review prompts">

*The profiles view in the app (`⚙` in the header): the same profiles and prompts as the terminal panel, from the same file. The profiles are examples. This picture was taken before the profiles view became Settings, with its **Profiles**, **Buttons** and **Merging** tabs.*

## Install

```sh
herdr plugin install luongnv89/herdr-github
```

Then bind a key to it:

```sh
herdr plugin action invoke herdr-github.bind-key
```

This adds `prefix+i` to herdr's `config.toml` and reloads the config. The file is the one herdr reads: `HERDR_CONFIG_PATH` when that's set, else `$XDG_CONFIG_HOME/herdr/config.toml`, else `~/.config/herdr/config.toml`. If `prefix+i` is taken, it uses the first free `prefix+` letter instead, and it says which key it picked. If the panel already has a key, it changes nothing. If `herdr config check` already reports problems with the config, it changes nothing, exits 1 and quotes the first problem: fix the config, then run it again. If the check rejects the new binding, it leaves the config as it was and exits 1. It saves the old config next to it, as `config.toml.bak-herdr-github`. To choose the key yourself, run `node bind-key.js prefix+x` in the plugin folder (`herdr plugin list` shows where that is); it refuses a key that's already in use. Or add the binding by hand:

```toml
[[keys.command]]
key = "prefix+i"
type = "plugin_action"
command = "herdr-github.toggle"
description = "PR and issue panel"
```

Then run `herdr server reload-config`. Herdr plugins can't declare keys in their manifest, so installing the plugin doesn't bind one. Without a key, run `herdr plugin action invoke herdr-github.toggle`.

To update, run `herdr plugin update herdr-github`. To remove it, run `herdr plugin uninstall herdr-github`.

## Use

Press the key in any pane. The panel opens on the right, about a third of the tab wide. Press the key again in that tab to close it.

- **Which repo:** the folder of the last pane you focused in the panel's tab. It follows you when you `cd` or move to another pane.
- **Which site:** read from the repo's `origin` remote (or its first remote). A host name containing `github` uses `gh`, one containing `gitlab` uses `glab`, and any other host tries `gh`, then `glab`.
- **Keys:**
  - `↑`/`↓` or `j`/`k` select, page up/down jump, `g`/`G` go to the top or bottom;
  - enter opens the selected row in your browser;
  - tab or `←`/`→` switches between pull requests and issues, `1` and `2` choose one;
  - `r` refreshes, `t` changes how often the panel refreshes on its own (see **Fetching** below), `o` opens the repo on GitHub or GitLab;
  - `a` resolves the selected issue, or reviews the selected pull request, with an agent, as the selected row's button does (see [Resolve and review with an agent](#resolve-and-review-with-an-agent)). The key hints start with what it acts on, such as `a resolve #12` or `a review #34`. With more than one profile it opens a menu of them, in the terminal at the bottom of the panel, just above the key hints, and in the app under the header: `↑`/`↓` or `j`/`k` choose, enter starts the one chosen, and esc or `q` closes the menu without starting anything;
  - `m` presses the selected pull request's **Merge #N** button, and `c` the selected issue's **Close #N** button; both ask first, and `y` confirms (see [Merge a pull request](#merge-a-pull-request) and [Close an issue](#close-an-issue));
  - `s` opens the settings: the agent profiles, each button's label and prompt, and the merge mode, each on a tab of its own (see [Agent profiles](#agent-profiles));
  - `p`, on GitHub's issues, turns Auto-pilot mode on or off. In it, space or `x` checks or unchecks the selected issue, enter is **Start** (it does nothing while no issue is checked), and esc or `q` leave the mode, unchecking everything, rather than close the panel (see [Auto-pilot several issues](#auto-pilot-several-issues));
  - `?` lists every key of the view you're in: the lists, Auto-pilot, the profile menu, the settings or the import from mcc (see [Import from mcc](#import-from-mcc)), and in the app the profile form too. `?`, esc or `q` closes the list, and no other key reaches the view under it. The key hints say `? keys`, and keep it in view in a narrow pane as they keep `t` (see **Fetching** below); where there's room they also name `m merge #N` or `c close #N` for the selected row;
  - `q` or esc closes the panel. While a Merge or Close press is asking, they only take the question back.

  Every button has a key, so the panel works without a mouse.
- **Header buttons:** **☑ Auto-pilot** (GitHub's issues only), **⚙ Settings**, **↻ Refresh**, and **↗ GitHub** or **↗ GitLab**, which opens the repo.
  - **Terminal panel:** they sit on a line of their own under the repo's name, each with its label. In a narrower pane the labels drop from the right, leaving those buttons' icons. In a pane too narrow for even the first label, or shorter than 12 lines, the buttons are bare icons at the end of the repo's line, which leaves the list that line.
  - **Herdr app:** they stay on the header's one line, as icons, with the interval button between the gear and refresh (see [Herdr app](#herdr-app)). In a panel 430 pixels wide or wider, `☑` reads **☑ Auto-pilot**.
- **Mouse:** click a row to open it (in Auto-pilot mode, to check or uncheck it), click the switch to change lists, click a row's `Resolve #N`, `Review #N`, `Merge #N` or `Close #N` button, a header button, **▶ Start** or **✕ Cancel** in Auto-pilot mode, a profile in the menu the Resolve, Review and Start buttons open, and scroll with the wheel. In the terminal, a click on a header button's label presses it too. This needs `ui.mouse_capture = true` in your herdr config. On a remote machine, Ctrl-click the selected row's URL instead (see [Remote machines](#remote-machines)).
- **When a row can't be opened:** the panel shows why in red, a hint to Ctrl- or Cmd-click the URL, and the whole URL above the key hints. The URL is a terminal hyperlink too. Any key, or the next open, clears it.
- **Fetching:** when the repo changes, on `r` or `↻`, and, while the panel's tab is on screen, at the interval you choose: every 30 seconds, minute (the default), 5 or 15 minutes, or never (manual), when it refreshes only when you ask. A new folder is still read in manual, so the lists are never another repo's. `t` steps through the intervals; the key hints show the one in use (`t interval: 1m`), and the panel says what it does. When `t interval: 1m` would be cut off, they shorten it to `t 1m` and move it up after `⏎ open` (or the `a` key), or to the front of the line, so `t` and the interval stay in view however narrow the pane; the hints after it may still be cut. Each panel keeps its own interval for the next time it opens. A panel in a tab you aren't looking at doesn't fetch.
- **Pressing refresh again:** while a refresh runs, `r` or `↻` starts another only once the running one has had 3 seconds, so pressing again, or holding `r`, doesn't pile up `git` and `gh` calls. With none running, it starts one at once. A refresh that never finishes is still replaced by the next press after those 3 seconds, and a change of folder replaces it at once.
- **GitHub's status:** for a repo on github.com, the header shows GitHub's own status, from [githubstatus.com](https://www.githubstatus.com): **● Operational** in green, **▲ Degraded** in yellow, **✕ Outage** in red, **◆ Maintenance** in cyan, or a dim **? Status unknown** when it can't be read, so an outage is in view without leaving herdr. In the terminal it ends the repo's line: the word while the repo's whole name fits beside it, else the mark alone, and none in a pane too narrow to keep the repo's name beside the mark. In the app it follows the title: the mark, and its word in a panel 430 pixels wide or wider. It's read once the panel knows the repo is on github.com, then again once the answer is a minute old, only while the panel is on screen, and given up on after 10 seconds. It stays while `gh` can't read the repo, as in an outage, and there is none for GitHub Enterprise or GitLab.
- **Lists:** the 50 most recently opened of each on GitHub, and the 50 most recently updated on GitLab. The panel remembers which list you chose.

## Resolve and review with an agent

On GitHub, every issue row ends with a **Resolve #N** button, next to its **Close #N** button (see [Close an issue](#close-an-issue)), and every pull request row with a **Review #N** button, next to its **Merge #N** button (see [Merge a pull request](#merge-a-pull-request)). `a` presses the selected row's Resolve or Review button; the header has none. Resolve hands the issue to the `issue-resolver` skill, Review hands the pull request to `issue-pr-review`, unless you wrote your own prompt for the action (see [Custom prompts](#custom-prompts)). The agent that starts is the one in the profile you choose; with no profiles of your own, it's Claude Code started through `mcc run` (see [Agent profiles](#agent-profiles)).

### Choose the profile

With no profiles of your own, only the built-in one, a click or `a` starts it right away. With one or more of your own, a click or `a` first opens a menu that lists every profile, the built-in **Claude Code via mcc run** first, with the one assigned to the action highlighted (the built-in one when none is):

- **Terminal panel:** a click opens the menu under the row's **Resolve #N** or **Review #N** button you clicked; when there's no room under the button, it opens above it. `a` opens it at the bottom of the panel, on the list's last lines, just above the notice and the key hints, lined up with the selected row's button (at the right edge when that button is out of view). That keeps it in view on a phone over remote access, which shows only the bottom of the pane, above its keyboard. A menu longer than the room scrolls, with `↑` or `↓` on its border when there are more profiles that way. `↑`/`↓` or `j`/`k` move the highlight, enter starts the highlighted profile, and a click on a profile starts that one; the key hints under the menu say so. Esc, `q`, the mouse wheel or a click anywhere else closes the menu and starts nothing: a click on a row then doesn't open it in your browser.
- **Herdr app:** the menu opens under a row's button when you click it, and under the header for `a`, Auto-pilot's **Start** and the `resolve`, `review` and `act` commands, so it's in view however the list is scrolled. The same keys work, and a click on a profile starts it. Esc, `q`, or a click on a row, the switch or a header button closes it and starts nothing.

Whichever profile you choose, the action's custom prompt is sent, if it has one. The panel reads the profiles file again when you choose: if the profile was deleted meanwhile, or the row left the list in a refresh, nothing starts and the panel says why. Choosing doesn't change which profile is assigned to the action.

### What it runs

Once the profile is known, the panel:

1. takes the action's custom prompt from the profiles file, if it has one;
2. checks that the skill is installed for that agent: `issue-resolver` for an issue, `issue-pr-review` for a pull request, `auto-pilot` for Auto-pilot (not with a custom prompt);
3. opens a new pane to the right of your agent, side by side, in the repo's folder: to the right of the agent in the pane the panel follows, else of one in the panel's tab, else of the pane the panel follows (`herdr agent list`, then `herdr pane split --direction right`);
4. starts the profile's agent there, with its model, thinking level and launch arguments, and sends it the skill and the number: for Claude `/issue-resolver 12` or `/issue-pr-review 34`; other agents get "Use the issue-resolver skill on issue #12." With a custom prompt, it sends that prompt with the number filled in. Nothing from the title or description goes into the prompt. In the terminal, an agent that `herdr agent start` starts is named after what it works on, such as `resolve-12`, `review-34` or `autopilot-12-15`; in the app, the new pane is.

Claude Code, Codex, Pi and OpenCode start with `herdr agent start`, with the profile's flags after `--`. Through mcc, the panel types `mcc run -- [flags] /issue-resolver 12` into the new pane's shell (with mcc's full path), every word quoted, or `mcc run --profile <name> -- [flags] …` for a profile imported from mcc (see [Import from mcc](#import-from-mcc)), and Claude Code takes the prompt as its first message. herdr has no agent kind for Mistral Vibe or Devin, and OpenCode takes a model only through its environment, so the panel types those into the new pane's shell the same way, after checking that `vibe` or `devin` is installed: `vibe <prompt>`, or `env VIBE_ACTIVE_MODEL=M vibe <prompt>` when the profile has a model; `devin -- <prompt>`, or `devin --model M -- <prompt>`; and, for an OpenCode profile with a model, `env OPENCODE_CONFIG_CONTENT={"model":"M"} opencode --standalone --prompt <prompt>`. Each takes the prompt as its first message. herdr doesn't follow these as agents, so the panel says it opened Vibe, Devin or OpenCode rather than that it is working: if it asks something first, such as whether you trust the folder, answer it in the new pane, and the prompt then runs.

Your own agent and its conversation are left alone. The panel shows what it is doing above the key hints, in yellow while it starts the agent, green once the agent is working on the prompt, and red with the reason when something fails. A pane whose agent failed to start is closed again.

If the new agent asks you something first, such as whether you trust the folder, the pane stays open and the panel waits up to 5 minutes for your answer, then sends the prompt. If the prompt is typed but the agent doesn't act on it, the panel presses Enter once more.

mcc can ask something before Claude Code starts, such as what to do about a usage limit. The panel waits up to a minute for herdr to see Claude Code in the new pane, then up to 30 seconds for it to settle. It says "Started" only when Claude Code is idle or working; otherwise it says **Answer mcc in the new pane: it is waiting there, maybe asking about a usage limit**. Answer mcc there, and Claude Code then works on the prompt.

If the skill isn't installed, nothing starts and the panel points you to [luongnv.com/idd](https://luongnv.com/idd) to install the skills. It looks for `<skill>/SKILL.md` in the `skills` folder of `~/.claude`, `~/.agents`, `~/.codex`, `~/.cognition` and `~/.<agent>`, and of the same folders in the repo, and for Devin also in `~/.config/devin/skills` and `~/.config/cognition/skills`. For Claude it also looks in the plugins you have installed and not disabled (`~/.claude/plugins/installed_plugins.json`, `enabledPlugins` in `~/.claude/settings.json` and the repo's `.claude/settings*.json`), and in synced plugins, and sends a plugin's skill under the plugin's name, such as `/idd:issue-resolver 12`. For mcc, it runs `mcc env -q --shell bash` in the repo to find the Claude Code folder `mcc run` would use there, such as `~/.mcc/profiles/work`, and looks in that folder's `skills` too, and for plugins in that folder instead of `~/.claude`. For a profile imported from mcc, it runs `mcc env -q --shell bash <name>`, so it looks in that mcc profile's own folder.

The Resolve and Review buttons don't show on GitLab, because both skills work through `gh`. The Merge and Close buttons do (see [Merge a pull request](#merge-a-pull-request) and [Close an issue](#close-an-issue)).

## Auto-pilot several issues

On GitHub, in the issues list, the header has a **☑ Auto-pilot** button before **⚙ Settings** (a bare `☑` where there's no room for its label). Click it, or press `p`, to enter Auto-pilot mode; in the app, `keys.json` can also send `herdr-github:autopilot`:

- **Check the issues.** Every issue row shows a checkbox, `☐`, in place of its icon, and its Resolve and Close buttons step aside. Click a row, or select it and press space or `x`, to check it (`☑`) or uncheck it. A click on a row opens nothing in this mode.
- **Start.** The key hints give way to a bar with **▶ Start** and **✕ Cancel**. Start is dimmed and does nothing until you check an issue; it then reads **▶ Start N**, N being how many are checked. Click it, or press enter, to run one agent on all of them; in this mode enter starts rather than opens, so the bar's key hints begin with `⏎ start`. In a narrow pane they shorten to each key by the glyph of what it presses, such as `⏎▶ · ␣☑ · q✕ ?`, so they still name the keys that start, check and cancel, and `?` for the list of keys. Start appears only in this mode.
- **What it runs.** By default, the IDD `auto-pilot` skill on exactly the issues you checked, in the list's order, not the order you checked them in: for Claude Code (directly or through mcc) `/auto-pilot --issues 12,15`, or `/idd:auto-pilot --issues 12,15` when Claude Code has it from the idd plugin; other agents get "Use the auto-pilot skill with --issues 12,15." It starts the profile Resolve would: with profiles of your own, Start first opens the profile menu, with Resolve's profile highlighted, at the bottom of the panel in the terminal, as `a` does, and under the header in the app. The new agent is named `autopilot-12-15` (`autopilot-12+4` for more than three issues), and the rest goes as for Resolve (see [What it runs](#what-it-runs)). Without the skill, nothing starts and the panel points you to [luongnv.com/idd](https://luongnv.com/idd). You can send your own prompt instead (see [Auto-pilot's prompt](#auto-pilots-prompt)).
- **Leaving the mode.** Once the agent's pane is open, the panel leaves the mode and unchecks everything. **Cancel**, `☑` or `p` again, esc or `q` leave it too, unchecking everything; esc and `q` don't close the panel while it's on. Switching to the pull requests, or to another repo, leaves it as well; when that unchecks any issue, a notice says how many ("Left Auto-pilot: 2 checked issues unchecked."). When a start fails, the mode stays, with the issues still checked, so you can try again.
- **The list moves on.** An issue that leaves the list, closed from the panel or elsewhere and gone in a refresh, is no longer checked; Start's count says how many are. While the repo can't be read, as when you're offline, what is checked stays checked.

## Merge a pull request

Every pull request row has a **Merge #N** button, in the terminal panel and in the Herdr app. On GitHub it sits next to the row's **Review #N** button, or in a narrow terminal pane on a line of its own under it; on GitLab, where rows have no Review button, every merge request has a **Merge !N** button on a line of its own.

- **Press it twice.** The first press only asks: the button turns into **Confirm merge #N** in the same place, and the panel says which merge method it will use and whether the branch goes with it, as in `(squash, then delete its branch)` or `(squash, keeping its branch)`. In the terminal that is a notice above the key hints (the list scrolls only when the notice would cover the button); in the app it is the key hints' line, which is always there and as tall, so the list doesn't move under your second press. A second press on that button merges that pull request, and only that one. In the terminal, a second press within 0.4 seconds of the first is taken for a double click and only keeps the question. From the keyboard, `m` presses the selected pull request's Merge button and `y` confirms; `m` pressed again never merges, so holding it down doesn't either. Any other key or click, including esc and `q`, including a press on another row's Merge button, takes the question back and merges nothing, and so does a move to another folder or repo. In the terminal, the scroll wheel doesn't.
- **The method.** On GitHub the panel reads which merge methods the repo allows (`gh repo view`) and uses squash when it's allowed, else a merge commit, else rebase. When the repo allows none of them, or `gh` doesn't say, the button stays, and a press says why and merges nothing. On GitLab the panel passes no method, so the project's own merge method applies.
- **Only the commit you saw.** The merge passes the pull request's head commit, as the list showed it at the first press, to `gh pr merge --match-head-commit` (`glab mr merge --sha` on GitLab), so the forge refuses the merge if someone pushed to the branch since then, even when a refresh between the two presses read the new commit. Look again, and press Merge again. When the CLI lists no head commit for the pull request, or one that isn't a commit hash, the merge runs without this check.
- **What you see.** The panel says `Merging #N…` (`!N` on GitLab) while the CLI runs, and the pull request's button reads **Merging #N…** and takes no press, until the panel knows how the merge went. It then reads the pull request's state (`gh pr view`, `glab mr view`) and says:
  - `Merged #N` when it's merged: the pull request leaves the list at once, and a refresh that was already running when the merge finished doesn't bring it back. In the merge mode that deletes the branch, it says `Merged #N and deleted its branch B`, or why the branch was kept, followed by what it did in your checkout, such as `; switched to main; pulled main; deleted the local B` (see [Delete the branch](#delete-the-branch));
  - `#N will merge when its checks pass or the queue reaches it` when it's still open: the merge was accepted, but GitHub put it in a merge queue or set it to merge once its required checks pass, or GitLab set it to merge when its pipeline succeeds. It stays in the list until it's merged;
  - `Merge sent for #N; refreshing to see its state` when the state can't be read;
  - `Can't merge #N:` and the first line of the CLI's reason, such as a required check or review that's missing, in red. The pull request stays in the list.

  The button reads **Merge #N** again when the pull request stays in the list, whether the merge was refused or is still waiting. After a merge the CLI accepted, the panel reads the list again.
- **One thing at a time.** While a merge runs, Resolve, Review, `a`, Close and the other Merge buttons do nothing, and while an agent starts, Merge does nothing.

The merge runs `gh pr merge <number> --squash` (or `--merge`, `--rebase`) `--match-head-commit <commit>`, or `glab mr merge <number> --yes --remove-source-branch --sha <commit>` (without `--remove-source-branch` in the mode that keeps the branch), in the repo's folder, on the space's machine in the app. It never passes `--delete-branch` to `gh`, nor `--auto` or `--admin`. It's built from the number, the method and the commit only, never from a title or a description. You need the rights to merge in the repo; the CLI says when you don't.

### Delete the branch

On the settings' **Merging** tab (see [Edit them](#edit-them)), **After a merge** says what becomes of a pull request's branch once it merges: **Delete the branch**, the default, or **Keep the branch**. Before this setting, the panel never deleted a branch; it now does by default, so choose **Keep the branch** to go on as before.

- **Delete the branch.** On GitHub, once `gh pr view` says the pull request merged, the panel deletes its branch on GitHub with `gh api --hostname <host> -X DELETE repos/<owner>/<repo>/git/refs/heads/<branch>`, then tidies your checkout (see [Back on main](#back-on-main)). The branch is kept, and the notice says why, when the pull request comes from a fork, or `gh` doesn't say whether it does; when the branch is the one it merged into or the repo's default branch, or `gh` doesn't say which that is; or when the branch, the repo's name or its host isn't one the panel can pass safely. When the repo already deletes merged branches itself (GitHub's **Automatically delete head branches**), the panel leaves it to GitHub. A branch already gone counts as deleted. When the delete fails for another reason, such as missing rights or a protected branch, the notice says `Merged #N, but couldn't delete its branch B:` and the reason, in red: the pull request is merged all the same and leaves the list. On GitLab the panel passes `--remove-source-branch`, so GitLab deletes the branch itself when the merge request merges, also when it waits for its pipeline first.
- **Keep the branch.** The panel never deletes the branch, and leaves your checkout as it is. The forge's own settings still apply: GitHub's **Automatically delete head branches**, or a merge request's **Delete source branch** box on GitLab.

In either mode, a merge that fails, is still waiting for checks or a merge queue, or whose state can't be read deletes nothing. The mode is read again at every merge, so it stays after the panel or herdr restarts. Each surface keeps its own:

- **Terminal panel:** in the `merge` file of its herdr state folder (`HERDR_PLUGIN_STATE_DIR`, which is `~/.local/state/herdr/plugins/herdr-github/` on macOS), on the machine where its herdr server runs. Anything but `keep` in that file means delete; delete the file to go back to deleting merged branches.
- **Herdr app:** in the app's own storage for the mod, on your computer, even for a space on another machine.

Changing the mode in one doesn't change it in the other.

#### Back on main

In the mode that deletes the branch, once the pull request merged, the panel also runs `git` in the repo's folder, so you end on an up-to-date default branch with no copy of the merged branch left:

- **Switch.** When your checkout is on the merged branch, it runs `git switch <default branch>`, `main` for most repos.
- **Pull.** Once on the default branch, it runs `git pull --ff-only --prune`, which brings in the merge and drops the remote-tracking branches whose branch is gone. When you were already on the default branch, it pulls it too, unless it has uncommitted changes: then it doesn't pull, and only prunes. Otherwise it only runs `git fetch --prune`.
- **Delete the local branch.** When the default branch is known and the merged branch has a local copy that isn't checked out, it runs `git branch -D -- <branch>`. `-D`, since a squash merge leaves the branch unmerged as git sees it, but only while its tip is still the commit that merged: a branch with commits that didn't merge is kept, and the notice says so.

What it did is added to the notice, as in `Merged #12 and deleted its branch b12; switched to main; pulled main; deleted the local b12`. The panel leaves your checkout on the merged branch, and says why, when it has uncommitted changes (untracked files included), or when the default branch isn't known, as on GitLab, whose CLI doesn't say; then no local branch is deleted either, since it could be the default one. It never deletes the branch the pull request merged into or the default branch, never moves the default branch past its own commits (`--ff-only`), and on any other branch you're on it switches and pulls nothing. git itself refuses to delete a branch checked out in another worktree. `git` runs with `GIT_TERMINAL_PROMPT=0`, so a remote that asks for a password, or an ssh key's passphrase, fails rather than prompts over the panel: the terminal panel runs it without a terminal of its own, and the app runs it as `env GIT_TERMINAL_PROMPT=0 git …` on the space's machine. A step that fails, such as a pull that can't fast-forward or a branch checked out in another worktree, is said in red with git's reason, and the merge stands. The panel doesn't use `gh pr merge --delete-branch` for this: a failure in its local part would make a merge that went through look like one that failed.

## Close an issue

Every issue row has a **Close #N** button, in the terminal panel and in the Herdr app, to close an issue you won't resolve: a duplicate, one that's obsolete, or one you won't fix. On GitHub it sits next to the row's **Resolve #N** button, or in a narrow terminal pane on a line of its own under it; on GitLab, where rows have no Resolve button, it's on a line of its own.

- **Press it twice.** Closing an issue is hard to undo from the panel and changes it for everyone, so it asks first, the way Merge does. The first press only asks: the button turns into **Confirm close #N**, in the same place, and the panel says `Press Confirm close #N or y to close it`, in a notice in the terminal and on the key hints' line in the app. A second press on that button closes that issue, and only that one; in the terminal, a second press within 0.4 seconds of the first is taken for a double click and only keeps the question. From the keyboard, `c` presses the selected issue's Close button and `y` confirms; `c` pressed again never closes. `c` does nothing in Auto-pilot mode, where Close steps aside. Any other key or click, including esc and `q`, including a press on another row's Close or Merge button, takes the question back and closes nothing. When the panel moves to another repo, the question is taken back too.
- **Only a close.** Confirming starts no agent and opens no pull request: the panel runs the close command and nothing else.
- **What you see.** The panel says `Closing #N…` while the CLI runs, and the issue's button reads **Closing #N…**. Then it says:
  - `Closed #N` when the CLI closed it: the issue leaves the list at once, and a refresh that was already running when the close finished doesn't bring it back;
  - `Can't close #N:` and the first line of the CLI's reason, such as missing rights, in red. The issue stays in the list and its button reads **Close #N** again.
- **One thing at a time.** While a close runs, Resolve, Review, `a`, Merge and the other Close buttons do nothing, and while a merge runs or an agent starts, Close does nothing.

The close runs `gh issue close <number>`, or `glab issue close <number>` on GitLab, in the repo's folder, on the space's machine in the app. It's built from the number only, never from a title or a description, and it passes no reason or comment, so GitHub records the issue as closed as completed. You need the rights to close issues in the repo; the CLI says when you don't.

## Custom prompts

Resolve and Review can each send a prompt you write instead of the IDD skill's, and so can Auto-pilot (see [Auto-pilot's prompt](#auto-pilots-prompt)). Write it with `{number}` where the issue's or pull request's number goes, such as:

```
Fix issue #{number} on a new branch, add a test, and open a pull request that closes it. Don't merge it.
```

`{number}` is required, can appear more than once, and is the only placeholder: the row's title and description never go into the prompt. The prompt is sent as written, as one argument, to every harness: through mcc, Mistral Vibe, Devin and OpenCode with a model it is the last word of the command line (quoted, so `$`, quotes and backticks are just text), and other agents get it as their first message. A custom prompt is trimmed and has to:

- contain `{number}`;
- not start with `-`, `!` or `#`, which a harness would read as a flag, a shell command or a note;
- not hold a backslash, a line break, or a control, invisible (zero-width, bidi), private-use or unassigned character;
- be at most 500 characters with the longest number filled in.

A custom prompt needs no skill, so the panels don't look for one: the agent starts even when the IDD skills aren't installed. With mcc, `mcc` still has to be installed: for the terminal panel on your `PATH` or where its installers put it (see [Import from mcc](#import-from-mcc)), for the app on the space's machine. Since the prompt goes as written to every harness, `/issue-resolver {number}` runs the skill only on Claude Code (directly or through mcc); another agent reads it as plain text. A skill Claude Code has from a plugin needs the plugin's name, such as `/idd:issue-resolver {number}`.

Leave the prompt empty to send the default again: the skill and the number, as above.

The prompts are edited on the settings' **Buttons** tab, each with its button's label (see [Button labels](#button-labels)):

- **Terminal panel:** press `s`, then `2` (or tab) for **Buttons**. It has a **Resolve**, **Review** and **Auto-pilot** row, each showing its button as it reads, then the prompt it sends, and, at its right, `default` (dim) or, when the label or the prompt is your own, `custom`; the selected row keeps it, before its **Edit** button. `↑`/`↓` or the mouse wheel select one; `e` or enter (or the selected row's **Edit** button) opens the button's editor, with its **Label** and **Prompt** fields together, on **Prompt**. `↑`/`↓` or tab (or a click on a field) go to the other field. Type the prompt, then enter (or **Save**) saves both fields at once, and esc (or **Cancel**) goes back; with neither changed, nothing is written. A field that can't be saved shows why under it, and then neither is saved. Empty it, or click **Use default** or press ctrl-r (shown as `^R default` while the field you are on has a value of your own), to send the default again: that empties only the field you are on, and saves the other as you typed it. In a short pane, the wheel scrolls the editor down to its buttons. With bracketed paste, pasting types the text into the field being edited, in this editor or a profile's form, with its line breaks and tabs as spaces, since no field holds one; nothing pasted is read as a key, and anywhere else a paste does nothing. In a terminal without bracketed paste the paste arrives as keys: in a field, a line break in it saves the prompt or the form as enter does, and the rest of the paste is dropped rather than run as commands in the view that follows; outside a field, it is indistinguishable from typing.
- **Herdr app:** click the gear, or press `s`, then the **Buttons** tab (or `2`). Each of **Resolve**, **Review** and **Auto-pilot** has a card saying how its button reads and what it sends, `default` or `custom`, a **Label** box and a **Prompt** box, each empty for the default, with **Use default** beside it while it holds your own, and a **Save** button. `↓` or enter from the tab goes into the first box, and `↑`/`↓` move between the boxes. Type into one, then enter or **Save** saves both boxes of that button in one write, and only what changed; a label or prompt that can't be saved shows why under its box, and then neither is saved. Keys typed into a box stay in it; esc leaves the box. The Resolve and Review buttons' tooltips say when they send your prompt.

The prompts are kept in the profiles file (see [Where they're kept](#where-theyre-kept)), so both panels send the same ones.

### Auto-pilot's prompt

Auto-pilot's prompt works the same way, edited in the **Auto-pilot** row or card, but with `{numbers}` where the checked issues' numbers go, separated by commas with no spaces, in the list's order (`12,15`), such as:

```
/idd:auto-pilot --issues {numbers}
```

`{numbers}` is required, and `{number}` isn't a placeholder in it. The same rules apply, checked when you save it with one longest number filled in, and again when you press Start with the numbers of the issues you checked: a prompt longer than 500 characters with them is refused before anything runs, and the panel says to check fewer issues or shorten it. Left empty, Start sends the default, `/auto-pilot --issues {numbers}` as Claude Code takes it. It goes with the profile Resolve starts.

### Button labels

With a prompt of your own, the button can say what it does. On the **Buttons** tab, each button's label is edited with its prompt: in the terminal, the **Label** field is `↑` above **Prompt** in the button's editor; in the app, it's the **Label** box above the **Prompt** box. Type the label, then enter saves it, with the prompt. Leave it empty, or click **Use default** (or press ctrl-r on it in the terminal), to show the button's own name again.

A label changes only the text on its button: an issue's **Resolve #N**, a pull request's **Review #N** and the header's **☑ Auto-pilot**. It also changes the profile menu the button opens, the **Left Auto-pilot** notice, and the names the settings give the action (in what they say when its prompt is saved, its profile's tag and **Use for …**). What the button starts stays the same: its prompt, profile and agent's name (`resolve-12`, `autopilot-12-15`). So do Auto-pilot's **▶ Start** and the key hints, such as `a resolve #12`. For example, with the Resolve prompt `Fix #{number}, tests first` and the label `Fix with tests`, each issue shows **Fix with tests #N**. A label is up to 24 characters on one line, with no backslash or control characters, and no invisible characters. A label that can't be saved shows why under it.

The rows read the labels when the panel opens, on each refresh (`r`, or the panel's own), and when you save one in the settings, so a label saved in one panel shows in the other at its next refresh.

## Agent profiles

A profile says which agent Resolve, Review or Auto-pilot starts:

- **Name** and **id**: the id is 1 to 32 lowercase letters, digits or `-`. `default` is taken.
- **Harness**: Claude Code via `mcc run`, Claude Code, Codex, Pi, OpenCode, Mistral Vibe or Devin.
- **Model** (optional): chosen from the models the harness takes, or one you added (see [Models](#models)). Left at **harness default**, the harness uses its own default.
- **Thinking** (optional): only the levels the harness takes. Left empty, the harness uses its own default.
- **Args** (optional): launch arguments of your own, passed to the harness when the agent starts (see [Launch arguments](#launch-arguments)). Left empty, the profile starts as it would without them.
- **mcc profile** (only on a profile imported from mcc): the mcc profile it starts, with `mcc run --profile` (see [Import from mcc](#import-from-mcc)). The form has no field for it.

Resolve and Review each have their own profile: the one their menu highlights, ready for enter (see [Choose the profile](#choose-the-profile)), and Auto-pilot starts Resolve's. With none assigned, or when the assigned profile is deleted, that is the built-in **Claude Code via mcc run** profile, with no model or thinking flag. The built-in profile can be assigned but not changed or deleted.

How the fields become flags:

| Harness | Model | Thinking | Levels |
|---|---|---|---|
| Claude Code via `mcc run` | `--model M` | `--effort L` | low, medium, high, xhigh, max |
| Claude Code | `--model M` | `--effort L` | low, medium, high, xhigh, max |
| Codex | `-m M` | `-c model_reasoning_effort="L"` | low, medium, high, xhigh |
| Pi | `--model M` | `--thinking L` | off, minimal, low, medium, high, xhigh, max |
| OpenCode | `OPENCODE_CONFIG_CONTENT={"model":"M"}` (environment), with `--standalone` | none | none |
| Mistral Vibe | `VIBE_ACTIVE_MODEL=M` (environment) | none | none |
| Devin | `--model M` | none (part of the model's name) | none |

OpenCode's interactive command has no `--model` flag, so the panel passes the model as a one-line OpenCode config in the `OPENCODE_CONFIG_CONTENT` environment variable, and runs OpenCode as its own command, `env OPENCODE_CONFIG_CONTENT={"model":"M"} opencode --standalone --prompt <prompt>`, rather than through `herdr agent start`. OpenCode normally connects to its background service, which doesn't read that variable, so with a model the panel adds `--standalone`: OpenCode runs its own server for that pane. Its sessions are still listed with the others (`opencode session list`). Without a model, OpenCode starts as before, with its own default. The model is `provider/model`, as `opencode models` lists them, such as `opencode/big-pickle`. A model OpenCode doesn't know isn't an error: OpenCode starts its default model, while the panel's notice still names the model you set. OpenCode has no thinking flag when it starts interactively, so a thinking level on an OpenCode profile (one set in the file) is ignored. The profile form says so, and so does the notice when the agent starts.

Mistral Vibe's `--model` flag works only in headless mode, so the model goes in the `VIBE_ACTIVE_MODEL` environment variable instead, which Vibe reads when it starts interactively. The model is a name from Vibe's own model list, the one `/model` shows in Vibe: in Vibe 3.1.2, `mistral-large-4-0-3`, `mistral-medium-3.5`, `glm-5-3` and `zai-glm-5-3-flash`, the four the form offers. Other names for the same models, such as `mistral-large-4` from Mistral's online model catalog, aren't accepted. An alias Vibe doesn't know isn't an error: Vibe starts its default model and says so in its pane. Vibe sets the thinking level per model in its own `~/.vibe/config.toml`, so a Mistral Vibe profile takes none. Vibe finds the IDD skills in `~/.vibe/skills`, `~/.agents/skills` and the same folders in the repo, which are among the folders the panel looks in.

Devin, Cognition's Devin CLI, takes its prompt after `--`: `devin` reads a word before it as a path to open in Devin Desktop, and stops with `neither a known subcommand nor an existing path` when there is none. herdr has no agent kind for Devin, so the panel runs `devin [--model M] -- <prompt>` as its own command, as it runs Vibe. `--model` takes a family, an alias or a model's own name, as `devin models list` prints them. Its thinking level is part of the model's name, such as `claude-opus-5-5-high` or `gpt-6-sol-none`, so a Devin profile takes no thinking level: pick the level in the model, or a family such as `claude-opus-5.5` for its default level. Devin's short aliases (`opus`, `sonnet`, `fable`, `gpt`) name older models than the families of the same name, so the form doesn't offer them. Nor does it offer `adaptive`, though `devin models list` prints it: Adaptive routes each request to a model Devin picks, such as `swe-2-max`, so a profile with it never starts the model it names. Devin finds the IDD skills in `~/.config/devin/skills`, `~/.config/cognition/skills`, `~/.agents/skills` and a repo's `.devin/skills`, `.cognition/skills` or `.agents/skills`; the panel looks in the ones under your home folder and in the repo's `.cognition/skills` and `.agents/skills`.

A model, offered or added, is letters, digits and `. _ : / @ + -`, starting with a letter or digit. Spaces, quotes and other shell characters are refused, and so are aliases with brackets such as `opus[1m]`: use the full model name instead.

### Launch arguments

The form's **Args** field holds flags of your own for the harness, such as Claude Code's `--dangerously-skip-permissions` to skip its permission prompts, or `-c model_reasoning_effort=high` on a Codex profile for a thinking level set your own way. Type them on one line, separated by spaces: they are saved as a list of words, and each word is passed to the harness as it is. For the harnesses `herdr agent start` starts, they go after `--` as separate arguments; for those the panel types into the new pane's shell, each word is quoted, so a word can't contain a space, quote characters stay in the word (`-c key="v"` passes `key="v"`, quotes included), and `$`, `*` or `;` are just characters. They go after the profile's model and thinking flags:

| Harness | Command, with Args `A` |
|---|---|
| Claude Code via `mcc run` | `mcc run [--profile <name>] -- [model and thinking flags] A <prompt>` |
| Claude Code, Codex, Pi, OpenCode without a model | `herdr agent start … -- [model and thinking flags] A`, then the prompt as the first message (in the app, the `run` of `programs.json` followed by the flags) |
| OpenCode with a model | `env OPENCODE_CONFIG_CONTENT=… opencode --standalone A --prompt <prompt>` |
| Mistral Vibe | `vibe A <prompt>`, or with a model `env VIBE_ACTIVE_MODEL=M vibe A <prompt>` |
| Devin | `devin [--model M] A -- <prompt>` |

Where the prompt follows them on the command line, a flag that takes a value can't be the last word: `--permission-mode` alone would take the prompt as its mode, while `--permission-mode bypassPermissions` works. To set a thinking level of your own, leave **Thinking** unset; otherwise the built-in flag comes first and yours after it, and which one counts is up to the harness. A profile holds up to 16 words of up to 200 characters each. A word can't be `--` on its own (it would move the prompt for `mcc run` and Devin), and can't hold a backslash, a line break, or a control or invisible character. A word that can't be used shows why under the field, by its place (`Args: word 3 …`). The panel doesn't check that the harness knows a flag: one it doesn't know shows in the agent's pane when it starts. Clear the field and save to remove them.

### Models

The form's **Model** field is a choice, like **Harness** and **Thinking**: **harness default** first, then the models the plugin ships for the selected harness, then the ones you added for it. Changing the harness changes the list. A model the old harness offers and the new one doesn't goes back to **harness default**.

| Harness | Built-in models |
|---|---|
| Claude Code via `mcc run`, Claude Code | `fable`, `opus`, `sonnet`, `haiku`, `claude-fable-5-2`, `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5` |
| Codex | `gpt-6.1-sol`, `gpt-6-astra`, `gpt-6-sol`, `gpt-6-luna`, `gpt-5.6-sol`, `gpt-6.1-terra`, `gpt-5.6-terra`, `gpt-5.6-luna`, `gpt-5.5` |
| Pi | `anthropic/claude-fable-5-2`, `anthropic/claude-opus-5-5`, `anthropic/claude-sonnet-5-5`, `anthropic/claude-haiku-5-5` |
| OpenCode | none: add yours, as `provider/model` from `opencode models` |
| Mistral Vibe | `mistral-large-4-0-3`, `mistral-medium-3.5`, `glm-5-3`, `zai-glm-5-3-flash` |
| Devin | `swe-2`, `claude-fable-5.2`, `claude-opus-5.5`, `claude-sonnet-5.5`, `claude-haiku-5.5`, `gpt-6.2-astra`, `gpt-6-sol`, `gemini-4-carbon` |

The lists are kept by hand in `mods/herdr-github/profiles.js` (`MODELS`). `codex debug models --bundled`, `pi --list-models` and `devin models list` print the models Codex, Pi and Devin know, so those can be refreshed from them (Devin's are its family names); Claude Code and Mistral Vibe have no command that lists theirs. OpenCode ships none: its models depend on the providers you signed in to.

To use a model that isn't listed, add it: in the terminal, select **Model**, press `+`, type its name and press enter; in the app, type it in the box under the models and press enter or **Add** (or `+` on Model to go to the box). It is checked by the rule above (and, for OpenCode, must be `provider/model`), added for that harness and chosen. From then on both panels offer it for that harness, after the built-in ones, marked **custom**. To remove a model you added, choose it and press `-` (or **Remove** in the app); built-in models can't be removed. Removing it takes it off the list only: a profile that uses it keeps it, and still starts with it. Added models are saved at once, in the profiles file (see [Where they're kept](#where-theyre-kept)), under the same rules as the profiles. Pi takes `provider/id`, and which other providers it has depends on your setup: add those as your own.

A profile whose model is in neither list, made before the lists or edited in the file, still loads and starts as before: the form shows its model as it is and keeps it, also when you change the harness.

### Edit them

Press `s`, or click **⚙ Settings** (the gear in the app). The settings have three tabs: **Profiles**, **Buttons** (each button's label and prompt, edited together; see [Custom prompts](#custom-prompts) and [Button labels](#button-labels)) and **Merging** (what a merge does with the branch; see [Delete the branch](#delete-the-branch)). They open on **Profiles**. `1` to `3` open a tab, tab the next one and shift-tab the previous one, and a click on a tab's name opens it. A change is saved as you make it, so it stays when you switch tabs or close the settings. `?` lists the keys of the view you're in.

- **Terminal panel:** the tab showing is inverted in the strip under the header, and only its settings show; `→` or `l` also open the next tab and `←` or `h` the previous one (going round), and in a pane narrower than 28 columns the tabs not showing keep only their number. `↑`/`↓` and the mouse wheel go through the rows of the tab showing, and stop at its first and last. On **Profiles**, `↑`/`↓` select a profile, `n` adds one, `i` imports one from mcc when mcc is installed (see [Import from mcc](#import-from-mcc)), `e` or enter edits it, `d` deletes it (`y` confirms; a key or click that opens a tab takes the question back), `R` assigns it to Resolve and `V` to Review. `n` and `i` work from every tab; **+ New** and **+ Import** show in the header on **Profiles** only. With the mouse, click a profile to select it; it then shows **Use for Resolve**, **Use for Review**, **Edit** and **Delete** buttons (the default profile only the first two). On **Merging**, select **After a merge** and press `e` or enter, or click its **Change** button, to switch between **Delete the branch** and **Keep the branch**. In the form, `↑`/`↓` or tab move between fields, `←`/`→` or space step through the harness, model and thinking choices, on **Model** `+` adds a model and `-` removes one you added, typing edits a text field (**Name**, **Id** and **Args**; one longer than the pane shows its end while you type, after a "…"), enter (or the **Save** button) saves and esc (or **Cancel**, or `✕`) goes back. Ctrl-t (or the **Test** button) tests the profile as the form holds it (see [Test a profile](#test-a-profile)). A field that can't be saved shows why under it. Keys typed into a field stay in the field: `q` doesn't close the panel. Esc in the list goes back to the rows. In a narrow pane the key hints wrap onto more lines.
- **Herdr app:** the tabs are a strip under the header. On **Profiles**, each profile has **Use for Resolve**, **Use for Review**, **Edit** and **Delete** buttons (**Delete** asks, with **Delete** and **Keep**); **+ New profile** adds one, and **+ Import** imports from mcc when mcc runs on the space's machine. The same keys as in the terminal panel work: `↑`/`↓` (or `j`/`k`) select a profile, `n`, `i`, `e` or enter, `d` (`y` confirms, any other key keeps it), `R` and `V`. On **Merging**, click **Delete the branch** or **Keep the branch**, or press `←`/`→`, space, enter or `e` to switch. The form has text fields for the name, id and args, and buttons for the harness, model and thinking level that offer only the allowed values, then **Save**, **Test** and **Cancel**. In the form, `↑`/`↓` move between fields, `←`/`→` or space step through the harness, model or thinking level the keys are on (it is framed), `+` on Model goes to the add box and `-` removes the chosen model of yours, and enter saves. The app has no ctrl-t: use **Test**. Keys typed into a text field stay in it. Esc goes from the form back to the list, and from the list back to the rows. The bar at the bottom shows the keys.

A profile that can't be saved shows why, in red, and nothing is written.

At the end of **Profiles**, both panels show the plugin's version and the commit it was built from, such as `herdr-github v0.6.0 · ff6822f`. In a terminal pane too narrow for all of it, the line drops the `herdr-github` name and keeps the version and commit. The commit is the one the plugin's own folder is at when the panel opens, read with `git`. When that can't be told, as in a copied folder that isn't in a clone of this repo, the line says `commit unknown` instead.

### Import from mcc

When mcc is installed, **Profiles** shows **+ Import** and `i` imports. The terminal panel looks for `mcc` at `$MCC_BIN` when that is the full path of an executable file, else on the panel's `PATH`, else in `~/.local/bin`, `~/.cargo/bin`, `/opt/homebrew/bin` and `/usr/local/bin`, since the `PATH` herdr's server starts the panel with may be thinner than your shell's; a stale or relative `$MCC_BIN` is passed over. In a terminal pane narrower than 32 columns, **+ Import** gives way so **⚙ Settings** stays whole, and `i` still imports. The app runs `mcc` on the space's machine, and shows **+ Import** once `mcc --version` works there. Without mcc, the settings show neither and work as before.

Press `i` or click **+ Import**: the panel runs `mcc usage --json-v2` and lists mcc's Claude Code profiles, tagged `default` for mcc's default and `imported` once one of your profiles starts it. Each row starts with a box: `[ ]` (`☐` in the app), `[x]` (`☑`) once marked, or `✓` once imported. Devin profiles aren't listed, since `mcc run` starts Claude Code only. `↑`/`↓` select one, space (or its **Mark** button in the terminal, a click on it in the app) marks or unmarks it, `a` (or **Mark all** in the app) marks every one not imported yet, or none when they all are, enter or the **Import** button imports the marked ones, or with none marked the selected one, `?` lists these keys, and esc, `q` (or `✕` in the terminal, **Cancel** in the app) goes back to the settings. With some marked, the button says how many, such as **Import 3**; one imported already can't be marked.

Several marked are imported one after the other, the status saying which, such as `Importing work from mcc… (2 of 3)`, and saved together in one write. If some can't be imported, the others still are: the message names each one that failed with its reason, and the picker stays open with those still marked, to try again.

An imported profile is a **Claude Code via mcc run** profile that starts that mcc profile, whatever the repo's is: `mcc run --profile <name> -- [flags] <prompt>`. Its name is `mcc <name>`, and its id is the mcc profile's name in lowercase, with other characters as `-`: mcc's `default` becomes `mcc-default`, and an id already taken gets `-2`, `-3` and so on. Its model and thinking level are the `model` and `effortLevel` of that profile's `settings.json`, in the folder `mcc env -q --shell bash <name>` names: what a plain `mcc run` of it starts with. A value the profile can't hold, such as `opus[1m]`, is left at the harness default, which still starts that profile's own, since `--profile` pins its folder. An mcc profile imported already isn't imported again, and a read-only profiles file isn't written.

The imported profile is then one of yours: assign it to Resolve or Review, or pick it in the profile menu, and edit its name, model, thinking level and args. Its form says which mcc profile it starts. Changing its harness leaves the mcc profile behind. With `--profile`, mcc doesn't check the profile's usage limits before it starts.

### Test a profile

The profile form's **Test** button, or ctrl-t in the terminal, checks that the profile's agent can start with the harness, model and thinking level in the form, without starting it and without saving anything. It runs, in the repo's folder (on the space's machine in the app), commands that only print and exit, never with a prompt, so no agent works on anything and no tokens are spent:

- `<harness> --version` for every harness (`mcc`, `claude`, `codex`, `pi`, `opencode`, `vibe` or `devin`), found on your `PATH` (in the terminal, mcc also where its installers put it; see [Import from mcc](#import-from-mcc)): the command is there and runs;
- for Claude Code via `mcc run`, `mcc env -q --shell bash`: mcc finds the Claude Code account it would use in the repo, as Resolve and Review read it; for a profile imported from mcc, `mcc env -q --shell bash <name>`: mcc finds that mcc profile;
- with a model, for Pi `pi --list-models`, for OpenCode `opencode models` and for Devin `devin models list --process-model in-process` (so no background daemon starts): the model is one they list, for Devin as a family, an alias or a model's own name. That matters most for OpenCode, which starts its default model when it doesn't know the profile's.

Each command gets 15 seconds. The settings say `Testing OpenCode…` (or the harness you chose) while they run, then, in green, what passed, as in `Test passed: opencode runs (opencode v2.3.2), and it lists the model openai/gpt-5.5. Nothing was saved.`, or, in red, the first check that failed and why: the command isn't on your `PATH`, a command failed (with the first line it printed) or didn't answer in time, mcc found no account, or the model isn't listed. A harness, model or thinking level the profile can't take shows its reason under the field, and nothing runs. Claude Code, Codex and Mistral Vibe have no list of the models they can start, and no harness says whether a thinking level works until it starts, so a passed test says when the model or thinking level is checked only when the agent starts. The name and id aren't tested: a new profile can be tested before you name it. Nor are the profile's **Args**: a passed test says they are checked only when the agent starts. Press **Test** again after changing the harness, model or thinking level: a result shown goes once you change them, and one that comes back after you changed them, or left the form, isn't shown. A model still being typed isn't added by the test: add it first.

### Where they're kept

Both panels read and write the same file:

```
~/.config/herdr/plugins/config/herdr-github/profiles.json
```

The file is per machine: it lives on the machine where the panel runs. The terminal panel uses the file on the machine where its herdr server runs, so under `herdr --remote` or over ssh that's the remote machine's file. The app always uses the file on your own computer, even for a space on another machine. On one computer, a profile you make in one panel is there in the other.

The panels read the file when the settings open, on every Resolve, Review or Start click, and on each refresh (for the button labels), and write it only while it still holds what they read. If the other panel changed it in the meantime, nothing is written, the view reads it again and asks you to make your change again. A file that isn't valid JSON, or is from a newer version of the panel, is shown read only and never overwritten; until you fix or delete it, the actions use the default. A file from a newer version says so: "The profiles file is version N, saved by a newer herdr-github than this panel, which reads up to version 7: update herdr-github if needed, then close and reopen the panel to edit it." That happens most often when a panel was opened before you updated herdr-github, and a newer panel then saved the file. A file with a profile that can't be used (one edited by hand with a bad model, say) is read only too, so saving doesn't erase that profile or what it's assigned to: the view says which profile and why, the actions assigned to it use the default, and the other profiles still work. Fix or remove it in the file to save again. The same goes for a custom prompt, a button label or an added model that can't be used: the file is read only until you fix it in the file, and meanwhile that action sends the default prompt, or that button shows its own name.

A file is written in the lowest version that holds what's in it, byte for byte as before, so a panel from before a feature keeps reading a file that doesn't use it. Each version holds what the one before it does, and more:

| Version | What it adds |
|---|---|
| 1 | the profiles and which one Resolve and Review start |
| 2 | a custom prompt for Resolve or Review (`prompts`) |
| 3 | a model you added (`customModels`, by harness, such as `{ "pi": ["openai/gpt-5.5"] }`) |
| 4 | a custom Auto-pilot prompt (`"autopilot"` among the `prompts`) |
| 5 | a profile's launch arguments (`"args": ["--dangerously-skip-permissions"]` in that profile) |
| 6 | a button label of your own (`"labels": {"resolve": "Fix with tests", "review": null, "autopilot": null}`) |
| 7 | a profile imported from mcc (`"mccProfile": "work"` in that profile) |

A panel from before a version shows a file of that version read only and never overwrites it, so it never drops what it can't hold. An older panel can still start an imported profile, but as a plain `mcc run --` with the repo's mcc profile rather than the imported one, so update every panel that uses the file together. The format is the one [rex-extensions' GitHub panel](https://github.com/luongnv89/rex-extensions/tree/main/github) uses for its own `~/.config/rex-github/profiles.json`, so you can copy profiles between the two.

## Herdr app

`mods/herdr-github` is the same panel as a Herdr app mod: the same rows, the same per-row Resolve, Review, Merge and Close buttons, the same Auto-pilot, the same settings and profiles, and the same default. It reads the repo with `gh` or `glab` on the space's machine. Where it differs from the terminal panel, the sections above say so; in short:

- the profile menu opens under the header for `a`, Auto-pilot's **Start** and the commands, and under the row's button for a click;
- the Merge and Close questions go on the key hints' line, not in a notice, and a second click confirms however soon it comes;
- the header stays on one line, with icons, and GitHub's status as its mark (its word too in a panel 430 pixels wide or wider);
- the merge mode is kept in the app's own storage, apart from the terminal panel's;
- `git`, `gh`, `glab` and `mcc` run on the space's machine, `git` as `env GIT_TERMINAL_PROMPT=0 git …`;
- there is no ctrl-t: the profile form's **Test** button tests a profile.

To install it, link the folder into the app's mods folder (`~/.config/herdr-app`, or `$HERDR_APP_HOME` when that's set):

```sh
git clone https://github.com/luongnv89/herdr-github
ln -s "$PWD/herdr-github/mods/herdr-github" "${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/herdr-github"
```

Or copy the folder there instead of linking it. The first time the app sees the folder, it docks the panel on the right. In a copied folder, saving a file reloads the panel. The app doesn't see changes made through a link, so after editing a linked folder, or a `git pull` in the clone, make the link again (`ln -sfn` with the same two paths) or restart the app. To update, `git pull` in the clone and make the link again, or copy the folder again if you copied it.

If you use your own layout, the app may dock the panel as a column of its own, or not show it. Check `~/.config/herdr-app/layouts/<your layout>.json` for a block with `"mod": "herdr-github"`, and put it where you want it, for example in place of another panel in the side stack.

In the app, a Resolve, Review or Start click (after you choose a profile, when there's more than one; see [Choose the profile](#choose-the-profile)) splits the tab you're in: the agent opens in a new pane to the right of the pane the panel follows (else to the right of the first terminal pane in that tab), as Cmd+D splits, in the repo's folder, and the other panes stay open. The new pane is named after what it works on, such as `resolve-12` or `autopilot-12-15`. Start several one after another and their panes all go in that tab; you can start the next one as soon as the last one's pane is open. Claude Code, Codex, Pi and OpenCode without a model start with the `run` the app's `programs.json` gives them, followed by the profile's flags and launch arguments. The app sends them the prompt as their first message (`hc send`) once the agent is idle, so a question it asks first, such as whether you trust the folder, never gets the prompt as its answer: answer it in the new pane, and the prompt follows. The app waits up to 5 minutes for that. A notice that a prompt wasn't sent stays up until you press a key or start another Resolve or Review, even when another agent gets its prompt meanwhile. mcc starts as `mcc run -- [flags] /issue-resolver 12` (`mcc run --profile <name> -- …` for a profile imported from mcc). Mistral Vibe, Devin and OpenCode with a model, which the app has no `run` for, start as their own command, after the app checks with `--version` that `vibe`, `devin` or `opencode` is installed: `vibe <prompt>` or `env VIBE_ACTIVE_MODEL=M vibe <prompt>`, `devin [--model M] -- <prompt>`, and `env OPENCODE_CONFIG_CONTENT={"model":"M"} opencode --standalone --prompt <prompt>`. With a custom prompt, that prompt takes the place of `/issue-resolver 12`, and `mcc env` runs only to check that mcc is there. For a space on another machine, the agent, `mcc env` and the skill lookup run on that machine, while the profiles and prompts come from your computer. The app doesn't say when mcc, Vibe, Devin or OpenCode with a model is ready, so for them the panel says it opened the pane, not that the agent started: if mcc asks something first, such as about a usage limit, or the agent whether you trust the folder, answer it in the new pane.

In the app, the interval button in the header (`1m`, or `Manual`) changes the refresh interval as `t` does. A panel narrower than 340 pixels leaves the button out, to keep room for the title and the other buttons; `t` still works, and the key hints still show the interval in use.

Besides its own `localStorage` (which list you chose, the refresh interval and the merge mode), the app mod writes only the profiles file, and runs `mkdir -p` for its folder the first time it saves one. When it opens, it runs `git rev-parse` once in its own folder, on your computer, for the commit Settings shows. For GitHub's status, it requests `https://www.githubstatus.com/api/v2/status.json` with the app's `fetch`, or, when that can't, with `curl` on your computer.

`keys.json` can send the panel `herdr-github:focus`, `herdr-github:refresh`, `herdr-github:interval` (the next refresh interval), `herdr-github:resolve` (or `review`, `act`), `herdr-github:autopilot` (Auto-pilot mode on or off, on GitHub's issues) and `herdr-github:settings`.

## Remote machines

A click or enter runs `open` (macOS) or `xdg-open` (Linux) on the computer where the panel runs, which is the computer where its herdr server runs. When that is a remote machine, it usually has no browser, so the panel shows the reason and the URL instead of opening it. To open a row on your own computer:

- **`herdr --remote`, or a pane on a saved SSH machine:** select the row, then Ctrl-click the URL shown under it. herdr opens a plain `https://` URL in the browser of the computer running the herdr client, which is yours. herdr 0.9.5 doesn't do this for terminal hyperlinks (OSC 8), so Ctrl-clicking the title does nothing. The URL has to fit on one line: in a panel too narrow for it, the panel breaks it after `https://` so it can't open a cut-off address, and you need to widen the panel to Ctrl-click it.
- **You `ssh` in, then run `herdr` there:** select and copy the URL the panel shows. Mouse capture sends your clicks to herdr, so hold your terminal's bypass modifier while you drag, for example Shift, or Option in some macOS terminals.
- **A remote Mac:** `open` works there, so the row opens in a browser on that Mac's own screen, not yours.

A plain click on a remote machine still can't open a browser on your computer.

## Needs

- herdr 0.9.5 or later, on macOS or Linux.
- Node 18 or later, as `node` on the `PATH` of the herdr server.
- For Resolve, Review and Auto-pilot with the default profile, `mcc` on that `PATH` or where its installers put it (see [Import from mcc](#import-from-mcc)), with the skills installed for the Claude Code profile it starts. Other profiles need their own agent installed instead.
- For GitHub repos, [`gh`](https://cli.github.com), logged in (`gh auth login`; add `--hostname` for GitHub Enterprise).
- For GitLab repos, [`glab`](https://gitlab.com/gitlab-org/cli), logged in (`glab auth login`; add `--hostname` for a self-hosted GitLab).
- For GitHub's status, HTTPS access to `www.githubstatus.com` from the machine where the herdr server runs (your computer, for the app); without it, the status shows as unknown and the rest of the panel works as before.

## What it runs

A herdr plugin runs as your user, with no sandbox. This one:

- runs `git` in the repo's folder to find its remote, then `gh` or `glab` there to read the repo and its open pull requests (or merge requests) and issues;
- for a repo on github.com, while the panel's tab is on screen: requests `https://www.githubstatus.com/api/v2/status.json` with Node's `fetch`, once the last answer is a minute old, giving up after 10 seconds. The request carries no token and nothing of the repo (see [Use](#use));
- when you press a pull request's Merge button a second time: runs `gh pr merge` then `gh pr view` (`glab mr merge`, with `--remove-source-branch` unless the merge mode keeps the branch, then `glab mr view` on GitLab) in the repo's folder for that pull request, and on GitHub, once it merged and when the merge mode deletes the branch, `gh api --hostname <host> -X DELETE repos/<owner>/<repo>/git/refs/heads/<branch>` to delete its branch on GitHub, then, in that mode on GitHub and GitLab, `git branch --show-current`, `git status --porcelain`, `git switch`, `git pull --ff-only --prune` or `git fetch --prune`, `git rev-parse --verify` and `git branch -D` in the repo's folder to end on an up-to-date default branch (see [Merge a pull request](#merge-a-pull-request) and [Back on main](#back-on-main));
- when you press an issue's Close button a second time: runs `gh issue close` (`glab issue close` on GitLab) in the repo's folder for that issue (see [Close an issue](#close-an-issue));
- runs `git rev-parse` once in its own folder when it starts, for the commit Settings shows;
- runs `herdr` to find the focused pane, and to open, resize and close its own pane;
- when you click Resolve, Review or Start, or press `a`: reads the profiles file, runs `herdr` to list the agents and split a new pane to the right of your agent (or of the pane the panel follows), then either starts the profile's agent in it (`herdr agent start`) and sends it the skill and the number, or your custom prompt, or, for mcc, runs `mcc env` in the repo (with the mcc profile's name for a profile imported from mcc) and types `mcc run -- … <prompt>` into the new pane (`herdr pane run`), or, for Mistral Vibe, Devin and OpenCode with a model, types their command into it the same way; it closes that pane again if `herdr agent start` or `herdr pane run` fails, except while the agent is asking you something. It reads the skill folders listed under [Resolve and review with an agent](#resolve-and-review-with-an-agent). With a custom prompt it doesn't run `mcc env` or read the skill folders;
- runs `open` (macOS) or `xdg-open` (Linux) when you open a row or the repo, on the computer where its herdr server runs (see [Remote machines](#remote-machines));
- when you run `bind-key`: runs `herdr --default-config` and `herdr config check` to find a free key and check the config, adds one `[[keys.command]]` binding to herdr's `config.toml` (see [Install](#install)), saves the old config next to it as `config.toml.bak-herdr-github`, runs `herdr server reload-config`, and shows the result as a herdr notification;
- when you press `i` or **+ Import** in the settings: runs `mcc usage --json-v2`, then, for each profile you import, `mcc env -q --shell bash <name>`, each stopped after 15 seconds, and reads that profile's `settings.json` (see [Import from mcc](#import-from-mcc));
- when you press **Test** (or ctrl-t) in the profile form: runs the profile's command with `--version`, and for mcc `mcc env -q --shell bash` (with the mcc profile's name for an imported one), and with a model `pi --list-models`, `opencode models` or `devin models list --process-model in-process`, in the repo's folder, each stopped after 15 seconds; it writes nothing and opens no pane (see [Test a profile](#test-a-profile));
- when you save, import a profile, or add or remove a model, in the settings: writes `~/.config/herdr/plugins/config/herdr-github/profiles.json`, creating its folder if needed, through a temporary file next to it (see [Where they're kept](#where-theyre-kept));
- otherwise writes only under its herdr state folder (`~/.local/state/herdr/plugins/herdr-github/` on macOS): which list you chose, the refresh interval, the merge mode (`merge`: `delete` or `keep`), and the ids of its open panes.

It sends nothing anywhere except through `gh` to GitHub, or `glab` to GitLab, the status request to githubstatus.com above, and, after a merge that deletes the branch, `git pull` or `git fetch` from the repo's remote. The app mod runs the same commands on the space's machine, as [Herdr app](#herdr-app) says.

## Troubleshooting

- **"Not a git repository":** the focused pane's folder isn't inside a git repo. `cd` into one, or focus a pane that is.
- **A `gh` or `glab` error in red:** run the same command in that folder, for example `gh pr list` or `glab mr list`, to see the full message. Most often the CLI isn't logged in.
- **"gh isn't installed" or "glab isn't installed":** the repo's site needs that CLI on the `PATH` of the herdr server. Install it (see [Needs](#needs)) and log in.
- **"No GitHub or GitLab remote":** the repo has no remote, or only a local-path one. Pull requests and issues live on a hosting site, so there is nothing to list.
- **Grey label dots on GitLab:** the label colors come from `glab label list`, which failed. Check `glab auth status`.
- **`? Status unknown` in the header:** the panel couldn't read `https://www.githubstatus.com/api/v2/status.json` within 10 seconds, or the answer named no state it knows. Check that the machine of the herdr server (your computer, for the app) reaches it, for example with `curl -sS https://www.githubstatus.com/api/v2/status.json`. The panel tries again a minute later.
- **A row doesn't open, and the panel shows its URL with a red reason:** `open` or `xdg-open` is missing or failed, most often because the panel runs on a remote machine. See [Remote machines](#remote-machines).
- **"Can't merge #N:" in red:** the CLI's reason follows. Most often a required check or review is missing, you don't have the rights to merge, or the branch moved since the first press: refresh, look again, and press Merge again. "The repo allows no squash, merge commit or rebase" means `gh repo view` reported none of them allowed.
- **"#N will merge when its checks pass or the queue reaches it":** the merge was accepted but is waiting, in a merge queue or for required checks (on GitLab, for the pipeline). The pull request leaves the list once it's merged, and nothing is deleted until then.
- **"Merged #N, but couldn't delete its branch":** the merge went through, but GitHub refused to delete the branch, most often for missing rights or a protected branch. Delete it on GitHub yourself, or choose **Keep the branch** on the settings' **Merging** tab.
- **"Merged #N and kept its branch":** the branch is a fork's, the one it merged into or the repo's default branch, or `gh` didn't say which; the reason follows. Nothing is wrong: the panel never deletes those.
- **A merge leaves your checkout on the merged branch:** it has uncommitted changes, untracked files included, or the default branch isn't known (always on GitLab); the notice says which. Commit or stash, then switch yourself.
- **"Can't close #N:" in red:** the CLI's reason follows. Most often you don't have the rights to close issues in the repo, or the issue was already closed or deleted: refresh and look again.
- **"The issue-resolver skill isn't installed" or "The issue-pr-review skill isn't installed":** install the skills from [luongnv.com/idd](https://luongnv.com/idd) for the agent named in the message, then try again.
- **"Claude Code isn't ready in the new pane" (or Codex, Pi, OpenCode) or "Send it yourself in the new pane":** the agent didn't take the prompt, for example because its startup question went unanswered for 5 minutes. Answer it, then type the command the notice shows, such as `/issue-resolver 12`.
- **"No agent in this tab and no pane to start one next to":** the panel opens the new pane to the right of your agent, or of the pane it follows. Click a pane in the panel's tab, then try again.
- **"No pane to split" (in the app):** the app opens the new pane to the right of the pane the panel follows, or of the first terminal pane in its tab. Click a terminal pane, then try again.
- **"can't tell which terminal it is" (in the app):** the agent's pane opened, but the app didn't find exactly one new terminal in the tab, so it sent nothing. Type the prompt the notice shows into the new pane.
- **"didn't start in a new pane" (in the app):** no new pane opened, most often because Herdr can't find the agent's program, and Herdr shows its own message (`terminal.open failed`). Herdr checks the agent is installed in a login shell, which reads `~/.zshrc`, but starts it with herdr-core's own `PATH`, which doesn't. Link the program into a folder on that `PATH`, such as `~/.local/bin` (`ln -s ~/.opencode/bin/opencode ~/.local/bin/`), or pick another profile. Once the agent runs, type the prompt the notice shows.
- **"mcc isn't on your PATH":** the default profile starts Claude Code through `mcc run`. Install mcc on the machine where the panel runs, or assign another profile to Resolve or Review (`s`, or the gear in the app).
- **"The issue-resolver skill isn't found for mcc":** `mcc env -q --shell bash`, run in the repo, didn't name a Claude Code folder. Run it there yourself to see why. For a profile imported from mcc, it's `mcc env -q --shell bash NAME` with its mcc profile's name.
- **"mcc can't find the mcc profile NAME":** the profile was imported from mcc profile NAME, which was renamed or deleted in mcc since. Open the settings and import it again (`i`), or assign another profile to Resolve or Review.
- **"Can't list mcc's profiles" or "Can't import NAME":** the mcc command named in the message failed, with its reason. Importing several, it names each one that failed, as `Can't import a: …; b: …`. Run `mcc usage --json-v2` or `mcc env NAME` yourself to see more. "unexpected mcc output (schema N); update mcc" means this mcc is older than the panel: update it.
- **"Answer mcc in the new pane":** mcc asked something before starting Claude Code, most often about a usage limit. Answer it in the new pane; Claude Code then works on the prompt.
- **"The profiles changed elsewhere and were read again":** the other panel saved the profiles file after this one read it. Make your change again.
- **"The profiles file isn't valid JSON" or "is version N":** the file is read only until you fix or delete it, and the actions use the default meanwhile. A herdr-github from before this version says "is version N" once the file holds something it can't, such as launch arguments, a button label, an Auto-pilot prompt or an imported profile (see [Where they're kept](#where-theyre-kept)): update it, or clear those in an up-to-date panel.
- **"The profiles file is version N, saved by a newer herdr-github than this panel":** this panel was opened before herdr-github was updated, and a newer panel has since saved the file, or another machine's newer herdr-github wrote it. Update herdr-github if needed, then close and reopen the panel to edit it.
- **"Resolve prompt: must contain {number}" (or another reason under a prompt):** a custom prompt needs `{number}` where the number goes, and has to fit the rules under [Custom prompts](#custom-prompts). Nothing is saved until it does. The Auto-pilot prompt needs `{numbers}` instead.
- **"The Auto-pilot prompt is N characters with M issues in it, more than 500":** your Auto-pilot prompt, with the checked issues' numbers filled in, is too long to send. Uncheck some issues, or shorten the prompt.
- **"A prompt in the file can't be used":** a prompt edited by hand in the profiles file breaks those rules. Its action sends the default meanwhile, and the file is read only: fix or remove the prompt in the file.
- **"Mistral Vibe (vibe) isn't on your PATH" or "Devin (devin) isn't on your PATH":** install the agent on the machine it runs on, or link its program into a folder on that `PATH`, such as `~/.local/bin`, or pick another profile.
- **Mistral Vibe starts with another model than the profile's:** Vibe didn't know the model alias, so it started its default model; its pane says which. Use an alias from Vibe's model list (`/model` in Vibe), or leave the model empty.
- **An OpenCode profile starts another model than its own:** OpenCode didn't know the model, so it started its default. Use a `provider/model` that `opencode models` lists; **Test** checks it.
- **A custom prompt like `/issue-resolver {number}` does nothing on Codex, Pi, OpenCode, Mistral Vibe or Devin:** a custom prompt is sent as written, and only Claude Code runs a `/skill` as a command. Write it as prose for other agents, such as `Use the issue-resolver skill on issue #{number}.`, or leave it empty for the default.
- **Saved SSH machines and `herdr --remote`:** the panel runs `git`, `gh` and `glab` on the computer where its herdr server runs. Ctrl-clicking the selected row's URL there to open it on your own computer hasn't been tested live yet.

## Develop

```sh
git clone https://github.com/luongnv89/herdr-github
cd herdr-github
herdr plugin link "$PWD"
node --test
```

A linked plugin runs straight from your folder, so a change shows the next time the panel opens. `node panel.js` also runs the panel in any terminal, for the current folder.

- `herdr-plugin.toml`: the manifest, with two actions (`toggle`, `bind-key`) and one pane (`panel`).
- `toggle.js`: opens the panel beside the focused pane, or closes it.
- `bind-key.js`: binds a key to `toggle` in herdr's config.
- `panel.js`: the panel itself. Plain Node, no npm packages.
- `mods/herdr-github/`: the Herdr app mod. `main.js` is the panel, `forge.js` its rules for rows, forges and agent actions, and `profiles.js` the agent profiles, shared with `panel.js`.
- `scripts/capture-screenshots.mjs`: takes the README's pictures of the terminal panel (see [Take the screenshots again](#take-the-screenshots-again)). `scripts/ansi-svg.mjs` turns a frame of the panel into an SVG. `scripts/capture-app-screenshots.mjs` takes the pictures of the Herdr app's panel.
- `profiles.cjs`: the terminal panel's copy of `mods/herdr-github/profiles.js`, generated. Edit `profiles.js`, then run `node scripts/sync-profiles.mjs`. CI fails when the two differ (`node scripts/sync-profiles.mjs --check`).
- `test/`: unit tests for the text and row rendering, for reading GitHub and GitLab JSON, for which row a click opens, for what a failed open shows and how URLs and links are drawn, for what Resolve and Review run for each harness, with stand-ins for `herdr` and `mcc`, for the profiles and their file, for the version and commit Settings shows, for the Merge and Close buttons, what a merge runs and how it deletes the branch and tidies the checkout, with stand-ins for `git`, `gh` and `glab`, for Auto-pilot, the key list and the header's buttons, for GitHub's status, for the settings' tabs, button labels, launch arguments, profile tests and the import from mcc, for the app mod's rules, for which key `bind-key` picks and how it edits the config, for how a frame of the panel becomes an SVG, and for what the app's screenshots set up and when they count a frame as settled.

`mods/herdr-github/gpui-kit.d.ts` is written by the app's runtime each time the mod runs, and is not in git.

### Take the screenshots again

`docs/preview.svg` and the SVGs in `docs/screenshots/` are of the terminal panel on this repo. To take them again:

```sh
node scripts/capture-screenshots.mjs
```

It needs `gh`, logged in. It reads this repo's open issues and pull requests live, draws each view 64 columns wide, and writes it as an SVG: nothing is edited by hand. It runs only `git` and `gh`, so it never starts an agent or opens a browser. The Resolve menu and the profiles picture show example profiles from a temporary home folder, never yours. The Resolve menu needs at least one open issue or pull request: with none, or when `gh` can't read the repo, the script writes nothing, says why and exits 1. Ages, such as `3d`, are as of when you run it.

The PNGs in `docs/screenshots/` (`app-*.png`) are of the Herdr app's panel on this repo. To take them again, on a Mac with Herdr installed:

```sh
node scripts/capture-app-screenshots.mjs
```

It needs `gh`, logged in, and at least one open issue. The app draws each picture itself (`herdr-app shot`), and the script crops the panel out of it: nothing is edited by hand. It runs a second Herdr app with its own home folder and its own herdr-core, in a temporary folder that it deletes at the end, so your window, spaces, terminals and profiles are never touched. That app shows example profiles, and it can't start an agent: the programs the profiles start are stand-ins there that refuse to run, first on the PATH even in a login shell. Its window stays off screen. An off-screen window draws only for its first few seconds, so each picture is a fresh launch, and the script checks that every picture shows what it should: it waits for the panel to settle, which a loading panel never does, then for a panel command to change it. When a launch doesn't get that far, it tries again, up to 3 times. When a picture can't be taken, or `gh` can't read the repo, it writes nothing, says why and exits 1. Ctrl+C stops it the same way: it stops the app and its herdr-core, deletes the temporary folder and exits 130. It doesn't run in CI, which has no Herdr app.

## License

[MIT](LICENSE)
