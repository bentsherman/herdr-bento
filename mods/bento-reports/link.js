// Ctrl-click on a Markdown file opens it in a Report pane
// to the right of the clicked terminal, reusing the tab's Report pane if it has one.
import { panes, run, readTextFile } from "herdr";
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

export async function handleLink({ link, source }) {
  if (link.kind !== "file" || source.machine || !source.pane || !source.tab) return "pass";
  const file = await find(link, source);
  if (!file) return "pass";

  setTabFile(source.tab, file);
  // The tab's Report pane picks the new file up from shared state; the pane names itself.
  if (!panes().some((p) => p.tab === source.tab && p.mod === MOD)) {
    run("pane.split", { direction: "right", pane: source.pane, mod: MOD, props: { tab: source.tab, file } });
    run("pane.focus", { pane: source.pane });
  }
  return "handled";
}
