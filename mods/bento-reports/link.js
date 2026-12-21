// Ctrl-click on a Markdown file opens it in a Report pane
// beside the clicked terminal (below it unless the terminal is wide), reusing
// the tab's Report pane if it has one. Either way the Report pane takes focus.
import { hc, panes, run, readTextFile } from "herdr";
import { MOD, homeFolder, resolve, isReport, setTabFile } from "./paths.js";

// Strips a `:line[:col]` or `#L..` suffix from the raw text.
const bare = (raw) => raw.replace(/^file:\/\/(localhost)?/, "").replace(/(#L\d.*|:\d+(-\d+)?(:\d+)?)$/, "");

async function find(link, source) {
  const raw = bare(link.raw ?? "");
  const seen = new Set();
  const candidates = [link.path, resolve(raw, source.cwd), resolve(raw, homeFolder())]
    .filter((p) => isReport(p) && !seen.has(p) && seen.add(p));
  for (const p of candidates) if ((await readTextFile(p).catch(() => null)) !== null) return p;
  return null;
}

// Columns per row above which a terminal splits right. A full-width terminal is about 4-4.5,
// half of one about 2.25 (cells are about twice as tall as wide, so square is 2).
const WIDE = 3;

// Right for a wide terminal, else down; right if its size can't be read.
async function splitDirection(terminal) {
  try {
    const { cols, rows } = JSON.parse((await hc(["get", terminal, "--json"])).stdout);
    return cols < rows * WIDE ? "down" : "right";
  } catch { return "right"; }
}

export async function handleLink({ link, source }) {
  if (link.kind !== "file" || source.machine || !source.pane || !source.tab) return "pass";
  const file = await find(link, source);
  if (!file) return "pass";

  setTabFile(source.tab, file);
  // The tab's Report pane picks the new file up from shared state; the pane names itself.
  const report = () => panes().find((p) => p.tab === source.tab && p.mod === MOD);
  const direction = report() ? null : await splitDirection(source.terminal);
  // Looked up again: another click may have opened the pane while the size was being read.
  const existing = report();
  if (existing) run("pane.focus", { pane: existing.pane });
  else run("pane.split", { direction, pane: source.pane, mod: MOD, props: { tab: source.tab, file } });
  return "handled";
}
