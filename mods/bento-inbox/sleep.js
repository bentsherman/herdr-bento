// Settled Claude Code sessions sleep: Claude exits (`/exit`) and the pane's shell stays. When the tab is unsettled
// (clicking its row, Unsettle, or going to it any other way), the shell runs `claude --resume <id>` in its last folder.
// Records (terminal address -> session) live in shared state so every copy of the mod sees them.
import { agents, hc, home, panes, setShared, shared, spaces } from "herdr";
import * as fs from "fs/promises";

const SLEEPING = "bento-inbox.sleeping";
export const sleeping = () => ({ ...(shared(SLEEPING) ?? {}) });
const save = map => setShared(SLEEPING, map);

const SHELLS = ["bash", "zsh", "sh", "fish"];
const base = p => String(p ?? "").split("/").pop();
const quote = s => `'${String(s).replaceAll("'", `'\\''`)}'`;
const SESSION_ID = /^[0-9a-f-]{36}$/;

// Flags worth keeping on resume; the prompt, --worktree and --resume are not.
const WITH_VALUE = new Set(["--model", "--permission-mode", "--effort"]);
const ALONE = new Set(["--dangerously-skip-permissions"]);
function options(argv) {
  const out = [];
  for (let i = 1; i < argv.length; i++) {
    if (WITH_VALUE.has(argv[i]) && i + 1 < argv.length) out.push(argv[i], argv[++i]);
    else if (ALONE.has(argv[i])) out.push(argv[i]);
  }
  return out;
}

async function get(address) {
  const r = await hc(["get", address, "--json"]).catch(() => null);
  try { return r?.code === 0 ? JSON.parse(r.stdout) : null; } catch { return null; }
}

// Exits an idle Claude Code agent if its terminal has a shell to fall back to. Blocked or working agents are left alone.
export async function sleep(a, name) {
  if (a.program?.key !== "claude" || !["idle", "done"].includes(a.status)) return;
  const x = await get(a.address);
  const fg = x?.foreground;
  if (x?.state !== "live" || !fg?.pid || fg.pid === x.pid || base(fg.argv?.[0]) !== "claude" || !SHELLS.includes(base(x.argv?.[0]))) return;
  let session = null;
  try { session = JSON.parse(await fs.readFile(`${home()}/.claude/sessions/${fg.pid}.json`, "utf8")); } catch {}
  if (session?.pid !== fg.pid || !SESSION_ID.test(session.sessionId ?? "")) return;
  // Unsettled again while looking things up: keep it running.
  if (!spaces().flatMap(s => s.tabs).find(t => t.id === a.tab)?.settled) return;
  save({ ...sleeping(), [a.address]: { id: session.sessionId, cwd: session.cwd ?? fg.cwd, name, program: a.program, options: options(fg.argv), at: Date.now() } });
  const r = await hc(["send", a.address, "/exit"]).catch(() => null);
  if (r?.code !== 0) forget(a.address);
}

function forget(address) {
  const map = sleeping();
  if (map[address]) { delete map[address]; save(map); }
}

// Resumes sleepers whose tab is no longer settled, and drops records of closed terminals.
export async function wakeUnsettled() {
  const map = sleeping();
  const all = panes();
  if (!all.length) return;
  const tabs = new Map(spaces().flatMap(s => s.tabs.map(t => [t.id, t])));
  const live = new Set(agents().map(a => a.address));
  for (const [address, s] of Object.entries(map)) {
    const pane = all.find(p => p.terminal === address);
    if (!pane) { forget(address); continue; }
    if (tabs.get(pane.tab)?.settled) continue;
    forget(address);
    if (live.has(address)) continue;
    const x = await get(address);
    // Only type into a shell sitting at its prompt.
    if (x?.state !== "live" || x.foreground?.pid !== x.pid) continue;
    await hc(["send", address, `cd ${quote(s.cwd)} && claude ${[...s.options, "--resume", s.id].map(quote).join(" ")}`]).catch(() => null);
  }
}

// Settled rows for sleepers, shaped like agents for the Inbox.
export function sleepers() {
  const live = new Set(agents().map(a => a.address));
  const tabs = new Map(spaces().flatMap(s => s.tabs.map(t => [t.id, { ...t, space: s }])));
  return Object.entries(sleeping()).flatMap(([address, s]) => {
    const pane = panes().find(p => p.terminal === address);
    const tab = pane && tabs.get(pane.tab);
    if (!tab?.settled || live.has(address)) return [];
    const a = { address, pane: pane.pane, tab: tab.id, space: tab.space.id, space_name: tab.space.name, program: s.program,
      status: "idle", since: s.at, title: s.name, pane_name: s.name, seq: 0, focused: false, pinned: false, sleeping: s };
    return [{ a, tab }];
  });
}
