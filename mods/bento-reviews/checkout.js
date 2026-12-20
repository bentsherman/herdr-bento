// Opens a PR's branch in Zed: clones ~/projects/<org>/<repo> if needed, then reuses the worktree
// that already has the branch, or adds ~/worktrees/<org>/<repo>/<branch> (`/` -> `-`), and brings
// it up to date with `gh pr checkout` when it has no local changes.
import { exec, notify } from "herdr";

const SCRIPT = `
set -e
repo="$HOME/projects/$1"; branch="$2"; dir="$HOME/worktrees/$1/$(printf %s "$branch" | tr / -)"
if [ ! -d "$repo/.git" ]; then mkdir -p "$(dirname "$repo")"; gh repo clone "$1" "$repo" -- -q; fi
existing=$(git -C "$repo" worktree list --porcelain | awk -v b="branch refs/heads/$branch" '/^worktree /{w=substr($0,10)} $0==b {print w; exit}')
if [ -n "$existing" ]; then dir="$existing"
elif [ ! -d "$dir" ]; then mkdir -p "$(dirname "$dir")"; git -C "$repo" worktree add -q --detach "$dir"; fi
cd "$dir"
if [ -n "$(git status --porcelain)" ]; then echo "NOTE=Has local changes, so it wasn't updated."
elif ! out=$(gh pr checkout "$3" 2>&1); then echo "NOTE=Couldn't update: $(printf %s "$out" | tail -1)"; fi
echo "DIR=$dir"
z=$(command -v zed || command -v zeditor || echo "$HOME/.local/bin/zed")
"$z" "$dir"
`;

export async function openPrInZed(pr) {
  const r = await exec("sh", ["-c", SCRIPT, "sh", pr.ref.split("#")[0], pr.headRefName, String(pr.number)], { timeout: 300000 });
  const note = /^NOTE=(.+)$/m.exec(r.stdout)?.[1], dir = /^DIR=(.+)$/m.exec(r.stdout)?.[1];
  if (r.code !== 0) notify({ title: "Open in Zed failed", body: (r.stderr || r.stdout || `exit ${r.code}`).trim().split("\n").pop(), level: "error" });
  else if (note) notify({ title: `Opened ${dir?.replace(/^\/home\/[^/]+/, "~")}`, body: note, level: "warning" });
}
