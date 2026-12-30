# Bento

A [Herdr App](https://herdr.dev) layout for running many Claude Code agents in parallel and keeping only the ones that need you in view. Herdr App 0.1.21 on Linux.

## What you get

- **Inbox sidebar.** Agents grouped into Pinned, Needs you, Working and Idle, then folded Snoozed and Settled sections. Each row shows the agent's PR (`org/repo#N`) or its folder. Hover a row to open it in Zed, pin it, snooze it (until the next working day or next Monday, when it comes back under Needs you) or settle it. The header has a space picker and Clean up (settled tabs and idle shells).
- **Settle puts Claude to sleep.** Settling an idle Claude Code session exits it, and opening it again resumes the conversation in the same folder. Settled tabs close after 24 hours.
- **Threads and a max.** An agent (or you) queues sessions with `herdr-thread --name "fix login" --folder ~/repos/org/repo [--branch fix-login] "prompt"`. They wait under Pending in the Inbox and start, oldest first, while fewer threads than **Max threads** (Settings > Look, 1 by default) are working. Sessions you start any other way neither wait nor count. Hover a pending row to start it now or cancel it.
- **Switcher.** With the sidebar hidden, `ctrl-tab` opens the Inbox as a modal: hold ctrl, tap tab, and release to switch.
- **New session** (`ctrl-alt-n`). A prompt box (leave it empty to just open the agent) with an agent picker, a folder picker with recents and, for a repo under `~/repos`, an optional branch that starts Claude in a new worktree (`claude --worktree`).
- **Panels** that replace the terminals while open:
  - **Automations** (`ctrl-alt-a`): saved sessions (prompt, agent, folder, branch) you start with one click, e.g. a weekly digest or a review queue.
  - **PRs** (`ctrl-alt-p`): pull requests waiting for your review, and your own with changes requested. Click one for a PR page beside the list: header (Open in Zed and New session buttons at its top right; Open in Zed checks the PR's branch out in a worktree, cloning the repo if needed), then Conversation (description, reviewers, timeline), Checks, Files and Steps tabs. Files shows a folder tree beside one file's diff (`t` shows or hides the tree, `j`/`k` for next/previous file); when the repo is cloned at `~/repos/<org>/<repo>` the diff comes from the clone, which adds Full file. Steps shows the same diff as a walkthrough instead: an agent regroups the hunks into ordered steps, each with a short explanation beside its part of the diff (`j`/`k` for next/previous step, click a file's name for its whole diff). Generate starts a session in a background tab, which settles when it's done; the result is kept, and after new commits it still applies, with changed and added hunks marked, until you Regenerate it.
  - **Worktrees** (`ctrl-alt-w`): every clone and worktree with branch, changes, unpushed commits and PR. Remove one, clean up merged ones, open it in Zed or start a session there.
  - **Usage** (`ctrl-alt-u`): Claude plan limits and reset times.
- **Links.** Ctrl-click a `.md` path in a terminal to preview it in a pane beside it, or below it if the terminal is already in a side-by-side split. Ctrl-click a folder to open its project in Zed.
- **Status bar.** CPU, memory and disk use.
- **Zen** (`ctrl-alt-z`). Hides the sidebar, top bar and status bar.

## Keys

| Key | Does |
|---|---|
| `ctrl-alt-n` | New session |
| `ctrl-tab` / `ctrl-shift-tab` (also `ctrl-pagedown`/`ctrl-pageup`, `alt-down`/`alt-up`) | Next / previous agent in Inbox order; the switcher when the sidebar is hidden |
| `ctrl-alt-s` | Settle or unsettle the tab in view |
| `ctrl-alt-r` | Clean up |
| `ctrl-alt-o` | Open the focused pane's project in Zed |
| `ctrl-alt-a` / `ctrl-alt-p` / `ctrl-alt-w` / `ctrl-alt-u` | Automations / PRs / Worktrees / Usage panel |
| `ctrl-alt-z` | Zen |
| `ctrl-shift-b` | Show or hide the sidebar (Herdr's) |
| `ctrl-shift-z` | Zoom the focused pane (Herdr's) |

## Assumptions

Bento is built around one person's setup:

- Repos at `~/repos/<org>/<repo>` and worktrees at `~/worktrees/<org>/<repo>/<branch>`. Sessions start in `~/repos/home` by default.
- Claude Code with a WorktreeCreate hook that creates worktrees at that path (for New session's branch field).
- `gh` (authenticated), `jq`, `python3`, `git` and [Zed](https://zed.dev) on `PATH`. `bin/wt-status` and `bin/wt-prune` must be on `PATH` for the Worktrees panel, and `bin/herdr-thread` for agents to start threads.
- Optional, for syntax colours in PR diffs: the [tree-sitter CLI](https://tree-sitter.github.io/tree-sitter/creating-parsers/1-getting-started.html) (e.g. `npm install -g tree-sitter-cli`) and a C compiler. Grammars are fetched and built on first use; languages from installed Zed extensions are picked up automatically, others come from `mods/bento-prs/languages.js`.

## Install

This repo is a Herdr config folder: `layouts/bento.json`, `mods/bento-*`, `keys.json` and `bin/`. Copy them into `~/.config/herdr-app` (merging `keys.json` into yours), link the `bin/` scripts onto your `PATH`, and switch to the layout with `ctrl-shift-l`.

Implementation notes are in [docs/internals.md](docs/internals.md), and every piece of saved state is listed in [docs/storage.md](docs/storage.md).
