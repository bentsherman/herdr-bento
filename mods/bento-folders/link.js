// Ctrl-click on a folder path in a local terminal opens its project in Zed; anything else passes.
import { exec, home } from "herdr";

// The project a folder belongs to: ~/worktrees/<org>/<repo>/<branch>, ~/projects/playground or
// ~/projects/<org>/<repo>; elsewhere null (the caller falls back to the git top level).
function projectRoot(dir) {
  const h = home();
  const under = (root, depth) => {
    if (!dir.startsWith(root + "/")) return null;
    const parts = dir.slice(root.length + 1).split("/");
    return parts.length >= depth ? `${root}/${parts.slice(0, depth).join("/")}` : null;
  };
  if (dir === `${h}/projects/playground` || dir.startsWith(`${h}/projects/playground/`)) return `${h}/projects/playground`;
  return under(`${h}/worktrees`, 3) ?? under(`${h}/projects`, 2);
}

function resolve(p, base) {
  if (!p) return null;
  if (p === "~" || p.startsWith("~/")) p = home() + p.slice(1);
  else if (!p.startsWith("/")) { if (!base) return null; p = `${base}/${p}`; }
  return p.replace(/\/+$/, "") || "/";
}

const isDir = async (p) => !!p && (await exec("test", ["-d", p]).catch(() => null))?.code === 0;

export async function handleLink({ link, source }) {
  if (link.kind !== "file" || source.machine) return "pass";
  const raw = (link.raw ?? "").replace(/^file:\/\/(localhost)?/, "");
  // Herdr's match can run past the path into the rest of a command (`dir && grep …`): try up to the first space too.
  const candidates = [link.path, resolve(raw, source.cwd), resolve(raw.split(/\s/)[0].replace(/[),;:]+$/, ""), source.cwd)];
  let path = null;
  for (const p of candidates) if (await isDir(p)) { path = p; break; }
  if (!path) return "pass";
  exec("sh", ["-c", 'd=$(git -C "$1" rev-parse --show-toplevel 2>/dev/null) || d=$1; '
    + 'z=$(command -v zed || command -v zeditor || echo "$HOME/.local/bin/zed"); "$z" "$d"', "sh", projectRoot(path) ?? path]);
  return "handled";
}
