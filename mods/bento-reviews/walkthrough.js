// PR walkthroughs: the diff's hunks regrouped into explained steps, written as JSON by an agent session.
// Each run is a labelled diff and the JSON written for it, in data/bento-reviews/walkthroughs.
import * as fs from "fs/promises";
import { appHome, exec, home, knownAgents, run, setShared, shared, spaces } from "herdr";
import { labelled, place } from "./hunks.js";

const DIR = () => `${appHome()}/data/bento-reviews/walkthroughs`;
const CHECK = () => `${appHome()}/mods/bento-reviews/check.py`;
// A run without a valid JSON after this long is given up on.
const GIVE_UP_MS = 5 * 60000;
// Read by bento-inbox: [{ name, file, at }], sessions to settle once `file` exists and the agent is done.
const SETTLE = "bento-reviews.settle";
const KEEP_DAYS = 7;

const prefix = pr => `${pr.ref.replace(/[/#]/g, "-")}-`;

const prompt = (pr, repo, path) => `Create a walkthrough of this PR: ${pr.url}

The diff is in ${path}.diff, with every hunk labelled [h1], [h2], and so on.${repo ? ` There is a local clone at ${repo} (read only: don't change its checkout).` : ""}

Write the walkthrough to ${path}.json:

{ "summary": "...", "steps": [{ "title": "...", "summary": "...", "hunks": ["h1", "h2"] }] }

It replaces the file-by-file diff: the reader sees each step's title and summary, next to its hunks in the order you list them. Every hunk must be in exactly one step. Summaries are Markdown. Check with:

python3 ${CHECK()} ${path}.diff ${path}.json

When it passes, reply with just "done".`;

// The PR's runs, newest first, as { path, at }.
async function runs(pr) {
  const names = await fs.readdir(DIR()).catch(() => []), p = prefix(pr);
  return names.filter(n => n.startsWith(p) && /^\d+\.diff$/.test(n.slice(p.length)))
    .map(n => ({ path: `${DIR()}/${n.slice(0, -5)}`, at: parseInt(n.slice(p.length), 10) })).sort((a, b) => b.at - a.at);
}

// The newest finished walkthrough fitted to `files`: { path, summary, steps, changed, added }, without `steps` when there
// is none. `working`: a newer one is being written; `failed`: the newest never finished. `shown` is reused if still newest.
export async function loadWalkthrough(pr, files, shown) {
  const all = await runs(pr);
  let working = false, failed = false;
  for (const r of all) {
    if (r.path === shown?.path) return { ...shown, working, failed };
    const ok = await fs.exists(`${r.path}.json`) && (await exec("python3", [CHECK(), `${r.path}.diff`, `${r.path}.json`])).code === 0;
    if (ok) {
      // Opening one keeps it from being pruned.
      await exec("touch", [`${r.path}.diff`, `${r.path}.json`]);
      const [diff, json] = await Promise.all([fs.readFile(`${r.path}.diff`, "utf8"), fs.readFile(`${r.path}.json`, "utf8")]);
      return { path: r.path, ...shape(JSON.parse(json), diff, files), working, failed };
    }
    if (r === all[0]) { working = Date.now() - r.at < GIVE_UP_MS; failed = !working; }
  }
  return { working, failed };
}

// Steps get their hunks as rows for one list, with a row for each change of file.
function shape({ summary, steps }, diff, files) {
  const { at, added, changed } = place(diff, files);
  const step = (title, summary, hunks) => {
    const rows = [], touched = new Set();
    let last = null;
    for (const h of hunks) {
      if (h.file !== last) rows.push({ kind: "file", file: h.file, text: h.file.path });
      last = h.file;
      touched.add(h.file);
      if (!h.rows.length) rows.push({ kind: "@", text: "Binary file or rename only", changed: h.changed });
      for (const r of h.rows) rows.push(r.kind === "@" ? { ...r, changed: h.changed } : r);
    }
    const count = k => rows.filter(r => r.kind === k).length;
    return { title: title.replace(/`/g, ""), summary, rows, files: [...touched], additions: count("+"), deletions: count("-") };
  };
  // A step whose hunks have all left the diff is dropped.
  const out = steps.map(s => step(s.title, s.summary, s.hunks.flatMap(l => at.get(l) ?? []))).filter(s => s.rows.length);
  if (added.length) out.push(step("New since this walkthrough", "These changes came after the walkthrough was written, so no step explains them.", added));
  return { summary, steps: out, changed, added: added.length };
}

// Starts a normal agent session in the background, as a new tab of the home space. The Inbox settles it when it's done.
export async function generate(pr, diff) {
  // Herdr lists the agent you start most first; it runs with its own default model and settings.
  const agent = (await knownAgents()).find(a => a.installed);
  if (!agent) throw new Error("no agent installed");
  const path = `${DIR()}/${prefix(pr)}${Date.now()}`, folder = `${home()}/repos/home`;
  await fs.mkdir(DIR(), { recursive: true });
  await exec("find", [DIR(), "-type", "f", "-mtime", `+${KEEP_DAYS}`, "-delete"]);
  await fs.writeFile(`${path}.diff`, labelled(diff.files));
  const args = { argv: agent.run, task: prompt(pr, diff.repo, path), focus: false, folder, name: `Walkthrough ${pr.ref.split("/").pop()}` };
  const space = spaces().find(s => !s.machine && s.folder === folder) ?? spaces().find(s => !s.machine && s.name === "home");
  try {
    if (space) run("tab.new", { ...args, space: space.id });
    else run("space.new", { ...args, machine: "" });
    setShared(SETTLE, [...(shared(SETTLE) ?? []), { name: args.name, file: `${path}.json`, at: Date.now() }]);
  } catch (e) {
    await fs.unlink(`${path}.diff`);
    throw e;
  }
}
