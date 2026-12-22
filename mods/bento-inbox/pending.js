// Threads waiting for a free slot. `bin/herdr-thread` writes one file per thread; the keys copy starts the oldest
// while fewer than the maximum of these threads are working. The Inbox lists them under Pending.
import * as fs from "fs/promises";
import { agents, home, knownAgents, layoutOptions, notify, panes, setShared, shared, spaces } from "herdr";
import { branchRepo, launch } from "./session.js";

const DIR = () => `${home()}/.config/herdr-app/data/bento-inbox/pending`;
// How long a started thread holds its slot without having reported that it's working (a worktree can take a while).
const STARTING_MS = 120000;

// Oldest first: file names start with the time they were queued.
export async function pending() {
  if (!await fs.exists(DIR())) return [];
  const out = [];
  for (const f of (await fs.readdir(DIR())).map(e => e.name ?? e).filter(f => f.endsWith(".json")).sort()) {
    try { out.push({ ...JSON.parse(await fs.readFile(`${DIR()}/${f}`, "utf8")), file: `${DIR()}/${f}` }); } catch {}
  }
  return out;
}

export const cancel = p => fs.unlink(p.file).catch(() => {});

// Removing the file claims the thread, so it can't start twice. A failed start puts it back with its error,
// and then only Start now tries it again.
export async function start(p) {
  try { await fs.unlink(p.file); } catch { return false; }
  try {
    const agent = (await knownAgents()).find(a => a.installed);
    if (!agent) throw new Error("No agent is installed");
    if (p.branch && !branchRepo(p.folder, agent.key)) throw new Error(`Can't make a worktree for ${p.branch} here`);
    if (!await fs.exists(p.folder)) throw new Error(`${p.folder} is gone`);
    const started = remember(p.name);
    if (!await launch({ task: p.task, argv: agent.run, agentKey: agent.key, folder: p.folder, branch: p.branch, name: p.name })) throw new Error("Herdr couldn't open its tab");
    started();
    return true;
  } catch (e) {
    const { file, ...rest } = p, error = String(e?.message ?? e);
    await fs.writeFile(file, JSON.stringify({ ...rest, error }));
    notify({ title: `Couldn't start ${p.name}`, body: error, level: "error" });
    return false;
  }
}

// Started threads, so that only they count towards the maximum: [{name, at, others, tab?, reported?}].
// `tab.new` returns no id, so a thread's tab is found by name, leaving out `others` that already had it.
const THREADS = "bento-inbox.threads";
const allTabs = () => spaces().flatMap(s => s.tabs);

function remember(name) {
  const others = allTabs().filter(t => t.name === name).map(t => t.id);
  return () => setShared(THREADS, [...(shared(THREADS) ?? []), { name, at: Date.now(), others }]);
}

// How many threads are working or still starting. Follows each one to its tab and forgets closed ones.
function busy() {
  const old = shared(THREADS) ?? [], tabs = allTabs(), status = new Map();
  for (const a of agents()) if (a.status !== "idle") status.set(a.tab, a.status === "working" ? "working" : status.get(a.tab) ?? a.status);
  const taken = new Set(old.map(e => e.tab).filter(Boolean));
  let count = 0;
  const list = [];
  for (let e of old) {
    const fresh = Date.now() - e.at < STARTING_MS;
    if (!e.tab) {
      const tab = tabs.find(t => t.name === e.name && !e.others.includes(t.id) && !taken.has(t.id));
      if (tab) { taken.add(tab.id); e = { ...e, tab: tab.id }; }
      else if (!fresh) continue;
    } else if (!tabs.some(t => t.id === e.tab)) continue;
    const now = status.get(e.tab);
    if (now && !e.reported) e = { ...e, reported: true };
    if (now === "working" || (!e.reported && fresh)) count++;
    list.push(e);
  }
  if (JSON.stringify(list) !== JSON.stringify(old)) setShared(THREADS, list);
  return count;
}

const made = Date.now();
// Starts the oldest pending thread if there's room. Only the keys copy calls it.
export async function startNext() {
  // Nothing is listed yet while Herdr starts up, which would look like no thread is working.
  if (!panes().length || Date.now() - made < 10000) return;
  const choice = layoutOptions().max_threads;
  if (busy() >= (choice === "none" ? Infinity : Number(choice) || 1)) return;
  const next = (await pending()).find(p => !p.error);
  if (next) await start(next);
}
