// Threads waiting for a free slot. `bin/herdr-thread` writes one file per thread; the keys copy starts the oldest
// while fewer than the maximum are working. The Inbox lists them under Pending.
import * as fs from "fs/promises";
import { agents, home, knownAgents, layoutOptions, notify, panes, spaces } from "herdr";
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
    if (!await launch({ task: p.task, argv: agent.run, agentKey: agent.key, folder: p.folder, branch: p.branch, name: p.name })) throw new Error("Herdr couldn't open its tab");
    return true;
  } catch (e) {
    const { file, ...rest } = p, error = String(e?.message ?? e);
    await fs.writeFile(file, JSON.stringify({ ...rest, error }));
    notify({ title: `Couldn't start ${p.name}`, body: error, level: "error" });
    return false;
  }
}

const local = () => { const remote = new Set(spaces().filter(s => s.machine).map(s => s.id)); return agents().filter(a => !remote.has(a.space)); };

// Only the keys copy has one. `max` is null for no limit.
export class Launcher {
  made = Date.now();
  starting = [];     // when each thread that hasn't reported yet was started
  seen = new Set();  // agents that aren't one of those

  async tick() {
    // Nothing is listed yet while Herdr starts up, which would look like every slot is free.
    const now = Date.now(), list = local();
    if (!panes().length || now - this.made < 10000) return;
    for (const a of list) if (a.status !== "idle" && !this.seen.has(a.address)) { this.seen.add(a.address); this.starting.shift(); }
    this.starting = this.starting.filter(at => now - at < STARTING_MS);
    const choice = layoutOptions().max_agents;
    const max = choice === "none" ? Infinity : Number(choice) || 4;
    if (list.filter(a => a.status === "working").length + this.starting.length >= max) return;
    const next = (await pending()).find(p => !p.error);
    if (!next) return;
    for (const a of list) this.seen.add(a.address);
    if (await start(next)) this.starting.push(now);
  }
}
