# Bento

A Herdr App layout for running many Claude Code agents at once and seeing only the ones that need you. There are no tabs. A sidebar Inbox lists every agent, grouped by what it's doing, and clicking a row brings that agent's terminal into the work area. A row of panel buttons above the work area swaps the terminals for full-size panels: Automations (saved sessions), PRs (a GitHub-style PR reader with a file tree and syntax-coloured diffs), Worktrees and Usage. A thin status bar at the bottom shows CPU, memory and disk.

![Bento](preview.png)

## What you see

Left to right: a 268px sidebar, the work column, and a 0px invisible block (`bento-keys`).

**Sidebar** (268px column, top to bottom):
- **Top row, 46px.** Right-aligned, two 26px icon buttons using the shipped `workspace-chrome` glyphs: search (opens the command palette) and the sidebar toggle. When the sidebar is folded narrow, only the toggle shows, centred.
- **Inbox header, 32px.**
  - Left: a space picker, a 24px-high `font_medium` 12px dim label showing the current space's name. It opens a popup listing every space as a 28px row, plus "New space".
  - Right: a 26px Clean up button with a `brush-cleaning` icon.
- **Inbox list** (fills the rest, scrolls). Sections in this order:
  - **Pinned:** foreground colour; no header unless there are pinned agents.
  - **Needs you:** `theme().blocked`. Agents with status blocked or done, and idle ones whose snooze ran out.
  - **Working:** `theme().working`.
  - **Pending:** `theme().muted`. Queued threads that have no tab yet: name, then folder and branch (or, in `blocked`, why it couldn't start). Hovering shows Start now (`play`) and Cancel (`x`).
  - **Idle:** `theme().muted`.
  - **Snoozed:** folded by default.
  - **Settled:** dim; folded by default, 12px extra space above.

  A section header is 24px high, 11.5px text: a `font_medium` label, then a dim count, and for the foldable ones a 12px chevron on the right.
- **Agent row, 42px, rounded 7px:**
  - 15px program icon. For settled and snoozed rows it is at 60% opacity.
  - Two lines. First, the agent name at 13px: foreground, or muted when settled, snoozed, or idle and not focused. Second, at 11.5px, either the agent's PR as `repo#N` in `theme().accent` (plus a dim "merged", "closed" or "draft"), or its folder relative to `~/worktrees` or `~/repos` (else `~/…`), dim.
  - Right side: the age since its last status change at 11px dim, "until Mon 09:00" for a snoozed row, or "snoozed" for one whose snooze ran out.
  - A 14px status mark:

    | Status | Mark |
    |---|---|
    | working | 12px spinner in `working`, spinning every 900ms |
    | blocked | a 14px rounded square, `blocked` at 15% alpha, with a bold "!" |
    | done | a filled 7px `done` dot |
    | idle | a hollow 7px ring |
  - The focused agent's row has `theme().selected` behind it.
- **Footer, 32px:** the shipped `sheet-side` with `part: "foot"`.
- **Narrow sidebar (< 160px).** The Inbox becomes a rail of 36×28px buttons, each showing an icon and a status mark.

**Work column** (top to bottom):
- **Bar, 46px:** `bento-tabs`, with no tabs and no + button. On the right are four panel buttons (icon and label): Automations (`zap`), PRs (`pr`), Worktrees (`git-branch`), Usage (`gauge`).
- **Body:** the `main` block (terminals) and a `panel` column. They are never shown together: while a panel is open, `main` is hidden and the panel fills the body.
- **Status bar, 32px:** a top border on `theme().background`, laid out with 14px padding and 18px gaps. It has three stats, CPU, MEM and DISK. Each one is:
  - an 11px dim label;
  - a 30px-wide percentage;
  - a 36×3px bar.

  Below 75% the number is foreground and the bar muted. From 75% both are `working`, from 90% both are `blocked`.

**Panels** (all share the `panel-body` stack):
- **Automations.** A list of saved sessions: name, prompt, agent icon and folder, each with Run, Edit and Delete, plus a New button.
- **PRs.**
  - **The list** has two groups: "Needs your review" (heading `#3fb950`) and "Changes requested" (heading `#f85149`). Each row shows the title, then `org/repo#N · author · age`.
  - **The PR page** opens beside the list when you click a row.
    - Header: the title, a state pill (24px, rounded 12, white text on `#238636` open, `#8957e5` merged, `#da3633` closed, `#6e7681` draft), author avatar, head → base branch chips, the `org/repo#N` link, +/− counts and labels.
    - Top-right of the header: Open in Zed, New session, ✕.
  - **Tabs** (counts in each; the active one has a 2px foreground underline):
    - Conversation: a reviewers box, then timeline cards (description, comments, reviews).
    - Checks: a table with each check's state dot and duration. Colours: pass `#3fb950`, fail `#f85149`, pending `#d29922`, skipped `#6e7681`.
    - Files: a folder tree (220–600px wide, sized to the longest name) beside a single-file diff. The diff has 20px rows in 12px monospace, old and new line numbers, and green/red row tints.
    - Steps: the same diff regrouped by an agent into explained steps. A 380px step list (Overview first; the selected step shows its text) sits beside that step's hunks, under a row per file. Has a Generate/Regenerate button, and an amber banner when the PR has changed since.
  - **Bar above the diff:** tree toggle, ‹ › (previous and next file), the path, Full file (only for a local diff), and a source label ("local", "GitHub", "local · highlighting…" or "local · plain").
- **Worktrees.** Repos as headings. Under each, one row per checkout:
  - a branch icon, the name (or "main") with the branch beneath, and chips: "N changed", "N unpushed", "#N open|draft|merged|closed", the sessions running there, "finished";
  - the age;
  - on hover, Zed, New session and Remove.
- **Usage.** Claude plan limits (Session, Weekly, and Weekly · <model>) as bars with percentages and reset times, with a Refresh button.

**Dialogs:**
- **New session:** 600×300. Agent picker, a prompt box that grows and scrolls, folder picker, an optional Branch field, Start.
- **Automation editor:** 600×340. The same dialog with a Name field; it says Save instead of Start.
- **Switcher:** 440 wide, up to 560 tall. The Inbox's rows with the picked one highlighted.
- **Clean up:** two sections, Settled and Idle shells, each with a Close all button on its header and a close button on every 40px row.

## How it behaves

**Agents**
- An agent appears in the Inbox once it reports a status. Within a section, rows are ordered by how long since they changed.
- Clicking a row focuses the agent (`agent.focus`), even when it is already the focused agent, and closes any open panel.
- Hovering a row replaces its age with controls:
  - Zed (opens the repo root of the agent's folder);
  - Pin, or Unpin;
  - Snooze (a popup with "1 day" = next working day at 09:00, or "1 week" = next Monday at 09:00);
  - a bordered "Settle" text button (not shown while working).

  A settled row shows "Unsettle" instead. A snoozed row shows a "Wake now" alarm icon, and clicking it also wakes it.
- **Pinned** uses Herdr's `terminal.pin`; Pinned rows stay in the order they were pinned.
- **Snooze** only hides. The agent wakes at its time, or as soon as it becomes blocked or done, is pinned, is settled, or goes away. An idle agent whose time ran out stays under Needs you until it is opened, starts working, or is pinned, settled or snoozed again; Wake now puts it straight back under Idle.
- **Settle** (`ctrl-alt-s`, or the row button) settles the tab. If the agent is an idle or done Claude Code session, it also ends it with `/exit` after saving its session id, leaving the shell. Unsettling, or opening the tab, runs `claude --resume <id>` in that shell, keeping the original flags. Tabs settled and unchanged for 24 hours close on their own; the tab in view and a space's last tab never do.
- **Clean up** (`ctrl-alt-r`, or the header button) offers to close settled tabs and shells idle at their prompt.

**Moving between agents**
- `ctrl-tab` and `ctrl-shift-tab` (also `ctrl-pagedown`/`ctrl-pageup` and `alt-down`/`alt-up`) step through agents in Inbox order: pinned, needs you, working, idle. They skip snoozed and settled agents, since focusing a settled tab unsettles it.
- With the sidebar hidden, the same keys open the switcher instead. Keep holding ctrl and tap tab to move the highlight; releasing ctrl switches to it, Enter switches too, and Escape cancels.

**Starting sessions**
- **New session** (`ctrl-alt-n`):
  - Enter and shift-enter add a newline; ctrl-enter starts.
  - The agent picker lists every agent program Herdr knows about that is installed (Claude Code first).
  - The folder picker offers `~/repos/home`, the folder of the session in view, up to 5 recent picks, and Browse…
  - The Branch field shows only for Claude Code and a folder inside `~/repos/<org>/<repo>`. With a branch, the session starts in `~/worktrees/<org>/<repo>/<branch>` if that exists, otherwise as `claude --worktree <branch>` in the repo.
  - The session opens as a new tab in the "home" space without taking focus.
- **Automations:** Run starts the saved session the same way and names the tab after the automation.

**Panels**
- The panel buttons and `ctrl-alt-a` / `ctrl-alt-p` / `ctrl-alt-w` / `ctrl-alt-u` toggle each panel. Pressing again, switching agent or clicking an Inbox row closes it.
- PRs and Worktrees load when first shown, then again on refresh or when shown after more than 2 minutes. Nothing refreshes in the background. Usage refreshes every 30 minutes while the window is visible.
- **PR page keys** (only while the page has focus):
  - On the Files tab: `j`/`k` go to the next or previous file, opening folders and scrolling the tree; `t` shows or hides the tree.
  - Full file switches between hunks and the whole file.
- **PR page buttons:**
  - Open in Zed checks the PR branch out in a worktree (cloning the repo if needed) and opens it in Zed; the icon spins meanwhile.
  - New session opens the New session dialog with "Review <url>" (or "Address the requested changes on <url>") already in the prompt.
- **Worktrees:** Remove asks "Remove?" before removing. It is disabled for a checkout with uncommitted changes and never offered for the primary clone. A finished worktree is one whose PR is merged or closed.

**Links and other keys**
- Ctrl-click a `.md` path in a terminal to open a Report pane beside it that renders the Markdown. Paths are tried as given, then from the terminal's folder, then from `~/repos/home`.
- Ctrl-click a folder path to open its project in Zed: `~/repos/home`, `~/repos/<org>/<repo>` or `~/worktrees/<org>/<repo>/<branch>`, else the git top level.
- `ctrl-alt-o` opens the focused pane's project in Zed.
- `ctrl-alt-z` (Zen) hides the sidebar, the bar and the status bar; pressing it again shows exactly what it hid.
- `ctrl-shift-t` is unbound in this layout, since there are no tabs to show a new one.

## Built from

**Layout** (`layouts/bento.json`): a `layout.clone` of Herdr's `main` (0.1.21), keeping its `options` (pane gaps).

```
root (row)
├─ sidebar (column, 268px)
│  ├─ sidebar-top       block 46px   bento-top
│  ├─ inbox             block        bento-inbox            (part: inbox, the default)
│  └─ sidebar-footer    block 32px   sheet-side {part: "foot"}
├─ work (column)
│  ├─ tabs              block 46px   bento-tabs
│  ├─ work-body (row)
│  │  ├─ sheet-left-margin  row 8px, hidden
│  │  ├─ sheet (row)
│  │  │  ├─ main        block (terminals)
│  │  │  └─ panel       column {weight: 1}, hidden
│  │  │     └─ panel-body  stack
│  │  │        files (files {bare}), changes (changes {bare}),
│  │  │        automations (bento-inbox {part: "automations"}),
│  │  │        review (bento-prs), usage (bento-usage), worktrees (bento-worktrees)
│  │  └─ sheet-right-margin row 8px
│  └─ work-bottom       row 32px → bento-stats block
└─ bento-keys           block 0px    bento-inbox {part: "keys"}
```

**Mods.** All of them use `place: "none"`.

| Mod | What it does |
|---|---|
| `bento-inbox` | One mod with several roles, chosen by `props.part`: `inbox` (sidebar), `keys` (receives commands and runs timers), `session`, `cleanup` and `switcher` (dialogs), and `automations` (panel). Files: `main.js`, `session.js`, `automations.js`, `sleep.js`, `pending.js`, `cleanup.js`, `util.js`. Commands: `settle`, `cleanup`, `zed`, `session`, `next`, `prev`, `zen`. |
| `bento-tabs` | A clone of `sheet-tabs` with no tab element, no overflow chips, no + button and no window buttons. `enabled = ["automations", "review", "worktrees", "usage"]`. Commands: `automations`, `prs`, `worktrees`, `usage`. Hides `main` while a panel shows. |
| `bento-top` | The sidebar's top row. `sidebar.js` is copied from `sheet-side`. |
| `bento-prs` | PRs. Files: `main.js` (the list), `preview.js` (loading), `page.js` (the page), `syntax.js` and `languages.js` (tree-sitter), `checkout.js` (Open in Zed), `avatars.js`, `walkthrough.js`, `hunks.js` and `check.py` (the Steps tab). |
| `bento-worktrees` | Runs `wt-prune --dry-run --json` and draws the result. |
| `bento-usage` | `probe.py` starts a promptless `claude -p --input-format stream-json` with no session persistence, MCP or hooks, and sends the `get_usage` control request. |
| `bento-stats` | Reads `/proc/stat`, `/proc/meminfo` and `df -Pk /` in one `sh` call every 5 seconds while `window().visible`. |
| `bento-reports` | Link handler for `(?i)\.md$`, plus the Report pane (`TextView.markdown`). |
| `bento-folders` | Link handler for every file link; passes on anything that isn't a local folder. |

`link_handlers` order: `bento-reports`, then `bento-folders`.

**Shipped mods it uses:** `sheet-side` (footer), `files` and `changes` (in the stack, not enabled), and the `workspace-chrome` glyphs.

**`herdr` functions:**
- `agents`, `spaces`, `panes`, `layout`, `focused`, `theme`, `window`, `home`;
- `shared`/`setShared`, `setAgentOrder`, `openOverlay`/`closeOverlay`, `props`, `knownAgents`, `pickFolder`, `checking`, `notify`, `exec`, `run`.

**Commands it runs:**
- `agent.focus`, `tab.new {space, folder, argv, task, focus: false}`, `space.new`;
- `tab.settle`/`tab.unsettle`, `tab.close`, `pane.close`, `terminal.pin`, `space.select`/`space.rename`/`space.close`;
- `layout.show`/`layout.hide`/`layout.select`/`layout.resize` (sidebar, tabs, work-bottom, main, panel), `app.palette`.

**Programs:**

| Program | Used for |
|---|---|
| `gh` | `search prs`, `api graphql`, `pr view`/`diff`/`checkout`, `repo clone` |
| `git` | everything local |
| `hc` | send and get, for sleeping and resuming agents |
| `zed` / `zeditor` | opening projects |
| `xdg-open` | GitHub links |
| `curl` | avatars, query files |
| `tree-sitter` | highlighting |
| `python3` | `probe.py` |
| `wt-status`, `wt-prune` | the Worktrees panel (in `bin/`, linked onto `PATH`) |
| `herdr-thread` | queues a thread for Pending (in `bin/`, linked onto `PATH`) |

**Keys** (`keys.json`, section `layout:bento`):

| Key | Command |
|---|---|
| `ctrl-alt-s` | `bento-inbox.settle` |
| `ctrl-alt-r` | `bento-inbox.cleanup` |
| `ctrl-alt-o` | `bento-inbox.zed` |
| `ctrl-alt-n` | `bento-inbox.session` |
| `ctrl-tab`, `ctrl-pagedown`, `alt-down` | `bento-inbox.next` |
| `ctrl-shift-tab`, `ctrl-pageup`, `alt-up` | `bento-inbox.prev` |
| `ctrl-alt-a` | `bento-tabs.automations` |
| `ctrl-alt-p` | `bento-tabs.prs` |
| `ctrl-alt-w` | `bento-tabs.worktrees` |
| `ctrl-alt-u` | `bento-tabs.usage` |
| `ctrl-alt-z` | `bento-inbox.zen` |
| `ctrl-shift-t` | `terminal` (unbinds it) |

**Art.** 13–15px stroke SVG icons (Lucide style) in each mod's `icons/`: pin, pin-off, alarm-clock(-off), zed, terminal, trash, zap, pr, git-branch, gauge, brush-cleaning, spinner, chevrons, check, x, dot, merge, message, skip, panel-left.

## Watch out

**Keys and commands**
- **Keys need an always-shown block.** Mod commands only reach copies that are shown, and hidden blocks don't render. `bento-keys` must be a 0px block directly in `root`, never inside the sidebar or anything Zen hides.
- **Next/previous can't use `agent.next`.** Herdr appends agents missing from `setAgentOrder`, so it would land on settled tabs and unsettle them. Step through the Inbox's own list.

**Switcher and dialogs**
- **The switcher has no close hook.** It writes a heartbeat into shared state; `step()` treats a heartbeat older than 2 seconds as closed. Switch on ctrl release with `on_modifiers_changed`.
- **Start the session before `closeOverlay`.** Closing a dialog drops its pending callbacks.
- In a popup inside a dialog, use `anchor("top_left")`. `bottom_left` opens upward and gets cut off.

**Agents and sleep**
- **The folder comes from the pane.** A row's folder and PR use the pane's live `cwd`, which follows Claude into a worktree. `hc get`'s `cwd` is the shell's and doesn't.
- **Sleep only works in a shell wrapper.** The terminal must be one (`bash -ic '"$@"; exec "$0" -i'`, which is how `tab.new {argv}` starts it), so `/exit` leaves a shell. Resume only when that shell is at its prompt (`foreground.pid == pid`). Read the session id from `~/.claude/sessions/<pid>.json` before exiting.
- **Snooze must not exit the agent**, or it can't wake when the agent needs you.

**Rendering and refresh**
- **Don't refresh from inside render directly.** Panels refresh from `render` with `cx.timer.after(0, …)`: `cx.spawn` runs synchronously up to its first await, and `cx.notify()` inside render throws.
- **Every `setShared` re-renders every mod.** Write only when the value changes.
- **Hover state can flicker the PR page.** Keeping hover state on the PR list re-rendered the open page on every move. Use plain `.hover()` styles there.
- **Reserve the height of hover buttons.** In Worktrees rows, a fixed 22px-high slot for the hover actions keeps the row from growing when they appear.

**The PR page**
- **`image()` only loads files inside the app folder**, so avatars are cached in `data/bento-prs/avatars/`.
- **`TextView.markdown` shows HTML as literal text.** Strip HTML from PR bodies. Headings render at normal weight.
- **Local diffs:**
  - `git fetch origin pull/N/head <base>` only when `headRefOid` or `baseRefOid` is missing locally, then `git diff -M base...head`;
  - this lifts `gh pr view`'s 100-file limit;
  - never change the primary clone's branch.
- **Highlighting:**
  - Herdr's `PATH` lacks nvm, and the npm `tree-sitter` is a Node script, so find the native binary through a login shell;
  - highlight whole file versions (merge base and head), not hunks, or multi-line comments break;
  - with no clone, no CLI or no grammar, fall back to plain text.
- **The diff needs one fixed row height.** It is a `v_virtual_list`; rows truncate and scroll sideways instead of wrapping.
- **Use fixed GitHub colours** on the PR page and list headings. `theme().done` is blue in some themes.

**Herdr limits**
- **`herdr-app check` only loads the mod.** Bad method names, missing `fs` functions (there is no `fs.stat`) and bad icon paths fail at run time; check `mods/<name>/*.error` and a screenshot.
- **`fs/promises`** has only readFile, writeFile, readdir, exists, unlink, rmdir and mkdir, and only under `~/.config/herdr-app`.
- **Mods can't import each other's files.** `projectRoot()` is duplicated in `bento-inbox/util.js` and `bento-folders/link.js`.

**Assumptions about the setup**
- Repos live at `~/repos/<org>/<repo>`, worktrees at `~/worktrees/<org>/<repo>/<branch>`, the scratch folder is `~/repos/home`, and there is a space named "home".
- A Claude Code WorktreeCreate hook makes worktrees at that path.
- Linux, `gh` signed in, Zed installed.
- PRs older than 365 days are hidden.

**Unused:** the `files` and `changes` blocks are in the stack but have no buttons.

## Done when

- [ ] `herdr-app check` passes for every `bento-*` mod, `layout.switch {name: "bento"}` shows the sidebar, bar and status bar, and `herdr-app status` lists no errors.
- [ ] Starting two Claude sessions with `ctrl-alt-n` puts two rows in Working, each showing its folder relative to `~/repos` and a spinner. When one finishes, it moves to Needs you with a filled dot.
- [ ] `ctrl-tab` focuses the next agent in Inbox order. With the sidebar hidden (`ctrl-shift-b`), it opens the switcher, and releasing ctrl switches.
- [ ] Settle on an idle Claude row: the row goes under Settled and the pane drops to a shell prompt. Unsettle, and `claude --resume` brings the same conversation back.
- [ ] Snooze "1 day" shows "until <next working day> 09:00" under Snoozed, and the row comes back when the agent blocks.
- [ ] Each of `ctrl-alt-a/p/w/u` shows its panel in place of the terminals; pressing it again restores them.
- [ ] In PRs, clicking a PR whose repo is cloned shows the page. Files shows "local" with coloured syntax for a supported language, and `j`/`k`/`t` work.
- [ ] Ctrl-click on a `.md` path opens a Report pane; on a folder, it opens Zed at the project root.
- [ ] The status bar updates CPU every 5 seconds; `ctrl-alt-z` hides and restores the sidebar, bar and status bar.
