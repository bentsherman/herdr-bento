# Bento internals

What a maintainer would get wrong without being told. Saved state is in [storage.md](storage.md); Herdr's API is in `~/.config/herdr-app/AGENTS.md`, `herdr.d.ts` and `gpui-kit.d.ts`.

## Layout (`layouts/bento.json`)

A `layout.clone` of Herdr's `main` (0.1.21). It still names the shipped `sheet-side` (sidebar footer), `sheet-pane`, `files` and `changes`, so those keep getting Herdr's updates.

- `root` row: `sidebar` column (`bento-top`, `bento-inbox`, `sheet-side` foot), `work` column (`bento-tabs`, `work-body`, `work-bottom` with `bento-stats`), and `bento-keys`.
- **`bento-keys` must stay a 0px block directly in `root`.** It is the invisible `bento-inbox` copy (`part: "keys"`) that receives every `layout:bento` key command. Mod commands only reach shown copies, and hidden blocks don't render, so anywhere that can be hidden (sidebar, Zen) would turn the keys off.
- `panel` (Automations, PRs, Worktrees, Usage in the `panel-body` stack) is `{"weight": 1}`. `bento-tabs` hides `main` while a panel shows, so a panel replaces the terminals rather than splitting with them. Switching tabs or clicking an Inbox row closes it.
- `link_handlers`: `bento-reports` (Markdown files), then `bento-folders` (folders).

## Clones of shipped mods

- `bento-tabs` is `sheet-tabs` with three changes: no tab element, overflow chips or + button; no window buttons; `enabled = ["review", "worktrees", "usage"]` for the panel buttons (Files and Changes are left out). A Herdr update means re-cloning `sheet-tabs` and redoing these.
- `bento-top` is new, but its `sidebar.js` is a copy of `sheet-side`'s, as is `bento-tabs/sidebar.js`.
- Mods can't import from each other, so `projectRoot()` exists in both `bento-inbox/util.js` and `bento-folders/link.js`. Change both.

## bento-inbox

One mod, several roles by `props.part`: the sidebar list (default `inbox`), `keys`, `cleanup` (dialog), `session` (New session dialog, also the Automations editor), `switcher` (dialog), `automations` (panel).

- Rows come from `agents()` filtered to agents with a pane. Order: Pinned (Herdr's `terminal.pin`; the mod only keeps the order), then Needs you (blocked, done), Working, Idle by `since`. `setAgentOrder` publishes it.
- Next/previous use the Inbox's own order, not `agent.next`: Herdr appends agents missing from `setAgentOrder`, so `agent.next` would reach settled ones, and focusing a settled tab unsettles it.
- A row's second line is the PR for the pane's live `cwd` and `branch` (`gh pr view`, skipped on main/master/detached; re-run when the branch changes or after 5 min). The pane `cwd` follows an agent into a worktree; `hc get`'s `cwd` is the shell's and doesn't.
- Snooze is hide-only and ends at its time, or when the agent needs you, is pinned, settled or gone. It must not exit the agent, or "wakes when it needs you" can't happen. When the time runs out on an idle agent it goes under Needs you (`bento-inbox.woken`), since its status alone would drop it into Idle unnoticed.
- Settle (`sleep.js`) exits idle/done Claude Code agents with `hc send <t> /exit`, after reading the session id from `~/.claude/sessions/<pid>.json`. It only does this when the terminal is a shell wrapper (`bash -ic '"$@"; exec "$0" -i'`, how `tab.new {argv}` starts them), so the pane survives as a shell. The Inbox copy polls every 2 s and resumes a sleeper whose tab is no longer settled with `cd <cwd> && claude [kept flags] --resume <id>`, but only if the shell is at its prompt. `claude --resume <id>` finds the session from any folder.
- Threads (`pending.js`): `bin/herdr-thread` writes one JSON file per thread, because mod commands take no arguments and `tab.new` can't be intercepted. The keys copy looks every 2 s and starts the oldest through `launch()` while fewer started threads are working (not blocked, done or idle) than the layout option `max_threads`; other sessions don't count. `tab.new` returns no id, so a started thread is matched to its tab by name (`bento-inbox.threads`), and it holds its slot until its agent first reports, or for 2 min. Deleting the file is what claims a thread, so it can't start twice; a failed start writes it back with `error`, and only Start now retries it. Nothing starts in the first 10 s or before panes are listed, when every slot would look free. It only runs while the Bento layout is active.
- Clean up: "at its prompt" is `hc get <t> --json` with `foreground.pid == pid`. `closeStale()` (keys copy, every 10 min) closes tabs settled and unchanged for 24 h, never the tab in view or a space's last tab.
- Switcher: the keys copy opens it when `sidebar` is hidden. The dialog has no close hook, so it heartbeats into shared state and `step()` treats a heartbeat older than 2 s as closed. It switches on ctrl release (`on_modifiers_changed`).
- New session: `tab.new {space, folder, argv, task, focus: false}` in the home space (found by folder, else by name); an empty prompt omits `task`, so the agent opens with no first message. Automations still require a prompt. The branch field shows only for Claude Code and a folder under `~/repos/<org>/<repo>`. If `~/worktrees/<org>/<repo>/<branch>` exists the session starts there; otherwise `claude --worktree <branch>` runs in the repo and the user's WorktreeCreate hook makes it. Start the session before `closeOverlay`, since closing ends the dialog's pending callbacks.
- Automations (`automations.js`) live in the Inbox mod to share `launch()` and the New session dialog, which edits one when opened with `props.automation` (an id or `"new"`) and saves instead of starting. Run calls `launch()` with the saved argv and names the tab after the automation. Saved agents keep only key, name and argv; icons come from `knownAgents()`, and `appIcon` returns null without one, which must not be passed to `.child()`.

## Panels

- Hidden blocks don't render and can't receive commands, so PRs and Worktrees refresh from `render(cx)` when shown and the last attempt is over 2 min old. Use `cx.timer.after(0, …)`: `cx.spawn` runs its body immediately, still inside render, where `cx.notify()` throws. There is no background refresh; the refresh button sets the last attempt to 0.
- PRs (`bento-prs`): two `gh search prs` (review requested from me, not teams; my PRs with changes requested) and one GraphQL call that drops PRs whose blocking reviewer was re-requested. PRs not updated in 365 days are hidden. The PR page: `preview.js` loads `gh pr view` (HTML stripped, since `TextView.markdown` doesn't render it) and, on the first visit to Files or Steps, the diff: from `~/repos/<org>/<repo>` when it's a clone (`git fetch origin pull/N/head <base>` only if `headRefOid`/`baseRefOid` are missing, then `git diff base...head`, which also lifts GitHub's 100-file and 20k-line limits), else `gh pr diff`; `page.js` draws it with GitHub's fixed state colours; `avatars.js` curls `github.com/<login>.png` once per login into `data/bento-prs/avatars/`, because `image()` only loads files inside the app folder. Open in Zed (`checkout.js`, one shell script): clone `~/repos/<org>/<repo>` with `gh repo clone` if missing; use the worktree that already has the PR's branch (the primary clone included), else add `~/worktrees/<org>/<repo>/<branch>` detached and run `gh pr checkout N` in it, which handles fork PRs and sets the upstream; an existing clean worktree is updated the same way, a dirty one is left alone with a warning. Syntax colours (`syntax.js`): like GitHub, each whole file version (merge base and head, via `git show`) is run through `tree-sitter query <highlights.scm> --captures`, and diff rows take their line's captures, so multi-line comments and strings are right even when they start outside a hunk. Languages: installed Zed extensions first (grammar pin from `extension.toml`, `languages/<lang>/highlights.scm`), then `languages.js` (Zed's own pins and queries for its built-ins). Grammars are cloned at the pinned commit and built once into `data/bento-prs/grammars/<name>-<rev>.so`. The CLI is looked up through a login shell, because Herdr's PATH lacks nvm's, and the npm package's `tree-sitter` is a Node script beside the native binary, so the binary is used directly. No clone, no CLI, or an unknown language means plain text. The diff is a `v_virtual_list` with one fixed row height (rows truncate and scroll sideways instead of wrapping), so whole files stay cheap. Its rows can't have handlers (`on_click` in a virtual list's renderer throws, and the list just stays blank): use the list's `on_item_click`.
- PR walkthrough (`walkthrough.js`, the Steps tab): Generate writes the diff with each hunk labelled `[h1]`, `[h2]`… (a file without hunks gets one label) and starts a normal session (not `claude -p`) of the first installed agent in `knownAgents()`, which Herdr sorts by how often you pick them, with that agent's own defaults, that writes `{summary, steps: [{title, summary, hunks}]}`. `check.py` enforces the shape and that every hunk is in exactly one step; the session runs it before finishing, and Bento runs it again before showing anything. Runs are named by PR and time, not by commit: `hunks.js` compares the run's own diff with the current one, so a push, rebase or new base all work the same way. Hunks with the same edits keep their step, a hunk that differs takes the place of one its file lost (marked changed), and the rest go in a last step, so the code shown is always current and complete. The newest valid run is shown, also while a newer one is being written (looked for every 3 s, given up on after 5 minutes). Generate also adds the session to `bento-prs.settle`; the Inbox's keys copy settles its tab (found by name, since `run` returns no id) once the JSON exists and the agent is done, unless the tab is in view. Step text sits in the side pane because virtual-list rows need heights known in advance.
- Worktrees (`bento-worktrees`): runs `wt-prune --dry-run --json` with `~/.local/bin` on `PATH`. A worktree is finished when its branch's latest PR is merged or closed and contains the worktree's `HEAD`, which also covers squash merges.
- Usage (`bento-usage`): `probe.py` starts a promptless `claude -p` with stream-json, no session persistence, MCP or hooks, and sends the experimental `get_usage` control request; there is no model call. `--bare` can't be used because it skips OAuth.

## Links

- `bento-reports`: any existing `.md`, tried as given, from the terminal's folder, then from `~/repos/home`. One Report pane per tab, focused on each click; it splits right if the clicked terminal has at least 3 columns per row (`cols`/`rows` from `hc get`) or its size can't be read, else down; there is no command to change a pane's props, so the shown file is a tab -> path map in shared state.
- `bento-folders`: matches every file link and passes on anything that isn't a local directory. Zed opens the project root (`projectRoot`), not the subfolder.

## Zen and the status bar

- Zen hides `sidebar`, `tabs` and `work-bottom`, saving which ones it hid; pressing again shows exactly those. It leaves splits alone; `pane.zoom` is the one-pane view.
- `bento-stats` reads `/proc` and `df -Pk /` in one `sh` call every 5 s while `window().visible`. CPU is the delta between two reads.

## Herdr quirks

- `herdr-app check` only loads a mod: a missing method (`line_clamp`), a missing `fs` function (there is no `fs.stat`) or a bad icon path only fails at run time. Check `mods/<name>/*.error` and look at a screenshot.
- `fs.readFile` returns bytes without `"utf8"`, and `JSON.parse` of those throws.
- `fs/promises` has readFile, writeFile, readdir, exists, unlink, rmdir and mkdir, and nothing else.
- Every `setShared` re-renders every mod. Write only on change.
- `TextView.markdown` renders headings and `**bold**` at normal weight; there's no style option for it.
- The runtime's `toLocaleString` ignores options, so dates are formatted by hand.
- In a popup inside a dialog, `anchor("bottom_left")` opens upward and gets cut off; use `top_left`.
