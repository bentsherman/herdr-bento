# Bento's saved state

Every piece of state Bento keeps past a frame. Add a row here when you add one.

`localStorage` is per mod *and* props, so different copies of `bento-inbox` (`inbox`, `keys`, dialogs) don't share it. Anything more than one copy reads goes in `shared()`.

## Shared state (`shared()`, all mods, survives restarts)

| Key | Written by | Holds |
|---|---|---|
| `bento-inbox.pins` | Inbox | Pin order, newest first (terminal addresses). The pins themselves are Herdr's `terminal.pin`. |
| `bento-inbox.snoozes` | Inbox | Terminal address -> wake time (ms, 09:00 local). |
| `bento-inbox.woken` | Inbox | Terminal address -> when its snooze ran out. Dropped once it is opened, isn't idle, or is pinned, settled, snoozed or gone. |
| `bento-inbox.sleeping` | `sleep.js` | Terminal address -> `{id, cwd, name, program, options, at}` for Claude sessions exited on settle. Dropped on resume or when the terminal is gone. |
| `bento-inbox.threads` | `pending.js` | `[{name, at, others, tab, reported}]`: threads started from the queue, which are what Max threads counts. Dropped when their tab closes. |
| `bento-inbox.zen` | Zen | Layout ids Zen hid, or null when Zen is off. |
| `bento-inbox.automations` | Automations editor | `[{id, name, task, agent: {key, name, run}, folder, branch, ran}]`; `ran` is the last Run (ms). |
| `bento-inbox.switch` | Switcher | `{at, overlay, alive}` while the switcher is open; null otherwise. |
| `bento-prs.settle` | `walkthrough.js`; the Inbox removes | `[{name, file, at}]`: walkthrough sessions to settle once `file` exists and the agent is done. Dropped after an hour. |
| `bento-reports.files` | `bento-reports` | Tab id -> Markdown file shown in that tab's Report pane. Gone tabs are pruned. |
| `["sidebar.width","bento"]` | `bento-top`, `bento-tabs` (`sidebar.js`) | Sidebar width in px. |

## localStorage (per mod and props)

| Mod (part) | Key | Holds |
|---|---|---|
| `bento-inbox` (inbox) | `idle.open` | Whether Idle is unfolded. Settled always starts folded and isn't saved. |
| `bento-inbox` (session) | `session.agent` | Last agent picked in New session. |
| `bento-inbox` (session) | `session.folders` | Up to 5 recent folders (home isn't recorded). |
| `bento-tabs` | `panels` | Space id -> open panel. |

## Herdr's own state that Bento relies on

- Terminal pins (`terminal.pin`, label `herdr.pinned`) and tab settle (`tab.settle`, `settled_at`).
- `layout.hide`/`layout.show` hidden flags, which Herdr keeps per layout.

## Files in the app folder

- `data/bento-inbox/pending/<µs>-<pid>-<name>.json`: queued threads, `{name, folder, branch, task, error?}`, written by `bin/herdr-thread` and deleted on start or cancel. Not tracked by git.
- `data/bento-prs/grammars/`: built tree-sitter grammars (`<lang>-<rev>.so`) and downloaded `highlights.scm` files, reused across PRs. Delete a file to rebuild it. Not tracked by git.
- `data/bento-prs/avatars/<login>.png`: GitHub avatars for the PR page, downloaded once and never refreshed (delete one to fetch it again). Not tracked by git.
- `data/bento-prs/walkthroughs/<org>-<repo>-<number>-<ms>.{diff,json}`: PR walkthroughs and the labelled diffs they were written for, one pair per Generate. Generate deletes files not opened for 7 days. Not tracked by git.

## Outside Herdr

- Claude Code: `~/.claude/sessions/<pid>.json` (read on settle) and `~/.claude/projects/` (where `--resume` looks).
- Nothing is written outside `~/.config/herdr-app` except the worktrees that `wt-prune` and the Worktrees panel remove.
