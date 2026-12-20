// Loads a PR from `gh` and shapes it for the page: header facts, timeline, checks, files, and the diff.
import * as fs from "fs/promises";
import { exec, home } from "herdr";

const FIELDS = "title,url,number,headRefOid,baseRefOid,body,author,state,isDraft,createdAt,updatedAt,mergedAt,headRefName,baseRefName,additions,deletions,"
  + "changedFiles,reviewDecision,labels,comments,reviews,reviewRequests,statusCheckRollup,files";

// Deploy previews and CI bots add noise to the conversation.
const BOTS = /\[bot\]$|^(netlify|github-actions|codecov|vercel)$/i;

// The viewer doesn't render HTML: drop comments and common layout tags.
function clean(text) {
  return (text ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<img[^>]*src="([^"]+)"[^>]*>/gi, "[image]($1)")
    .replace(/<\/?(details|summary|sub|sup|br|p|div|span|picture|source|kbd|b|i|em|strong)\b[^>]*>/gi, "")
    .trim();
}

const FAILED = ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"];

// Check runs and commit statuses as one list, failures first.
function checks(rollup) {
  const rank = { fail: 0, pending: 1, pass: 2, skip: 3 };
  return (rollup ?? []).map(c => {
    const raw = String(c.conclusion || c.state || c.status || "").toUpperCase();
    const result = ["SUCCESS", "NEUTRAL"].includes(raw) ? "pass" : raw === "SKIPPED" ? "skip" : FAILED.includes(raw) ? "fail" : "pending";
    const took = c.startedAt && c.completedAt && !c.completedAt.startsWith("0001") ? Date.parse(c.completedAt) - Date.parse(c.startedAt) : null;
    return { name: c.name ?? c.context ?? "Check", workflow: c.workflowName, result, took, url: c.detailsUrl ?? c.targetUrl };
  }).sort((a, b) => rank[a.result] - rank[b.result] || a.name.localeCompare(b.name));
}

// Each reviewer's latest verdict, plus requested reviewers who haven't answered.
function reviewers(pr) {
  const out = new Map();
  for (const r of pr.reviews ?? []) {
    const who = r.author?.login;
    if (who && who !== pr.author?.login && (r.state !== "COMMENTED" || !out.has(who))) out.set(who, r.state);
  }
  for (const q of pr.reviewRequests ?? []) {
    const who = q.login ?? q.name ?? q.slug;
    if (who) out.set(who, "REQUESTED");
  }
  return [...out].map(([login, state]) => ({ login, state }));
}

export async function loadPr(url) {
  const r = await exec("gh", ["pr", "view", url, "--json", FIELDS], { timeout: 30000 });
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n")[0] || `gh exited ${r.code}`);
  const pr = JSON.parse(r.stdout);
  const events = [
    ...(pr.reviews ?? []).filter(r => r.body?.trim() || r.state !== "COMMENTED")
      .map(r => ({ kind: "review", at: r.submittedAt, who: r.author?.login, state: r.state, body: clean(r.body) })),
    ...(pr.comments ?? []).filter(c => !BOTS.test(c.author?.login ?? ""))
      .map(c => ({ kind: "comment", at: c.createdAt, who: c.author?.login, state: "COMMENTED", body: clean(c.body) })),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return {
    ...pr,
    ref: pr.url.replace(/^https:\/\/github\.com\//, "").replace("/pull/", "#"),
    status: pr.mergedAt ? "merged" : pr.isDraft ? "draft" : pr.state === "CLOSED" ? "closed" : "open",
    body: clean(pr.body),
    events,
    checks: checks(pr.statusCheckRollup),
    reviewers: reviewers(pr),
  };
}

// The diff as [{ path, status, additions, deletions, rows }], from the local clone when there is one.
export async function loadDiff(pr) {
  const repo = await localRepo(pr);
  if (repo) {
    try {
      const files = parse(await localDiff(repo, pr));
      const base = (await git(repo, ["merge-base", pr.baseRefOid, pr.headRefOid])).trim();
      return { source: "local", repo, base, head: pr.headRefOid, files };
    } catch (_) { /* fall back to GitHub */ }
  }
  const r = await exec("gh", ["pr", "diff", pr.url], { timeout: 60000 });
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n")[0] || `gh exited ${r.code}`);
  return { source: "github", files: parse(r.stdout) };
}

// One file's diff with the whole file as context.
export async function loadFullFile(repo, pr, path) {
  return parse(await localDiff(repo, pr, 1000000, path))[0]?.rows ?? null;
}

// ~/projects/<org>/<repo>, when it's a clone.
async function localRepo(pr) {
  const [org, name] = pr.ref.split("#")[0].split("/");
  const dir = `${home()}/projects/${org}/${name}`;
  return await fs.exists(`${dir}/.git`).catch(() => false) ? dir : null;
}

const git = async (repo, args, timeout = 60000) => {
  const r = await exec("git", ["-C", repo, ...args], { timeout });
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n")[0] || `git exited ${r.code}`);
  return r.stdout;
};

// Fetches the PR's head and base commits only when missing; nothing else in the clone changes.
async function localDiff(repo, pr, context, path) {
  const have = oid => git(repo, ["cat-file", "-e", `${oid}^{commit}`]).then(() => true, () => false);
  if (!await have(pr.headRefOid) || !await have(pr.baseRefOid))
    await git(repo, ["fetch", "--quiet", "--no-tags", "origin", `pull/${pr.number}/head`, pr.baseRefName], 120000);
  const args = ["diff", "--no-color", "--no-ext-diff", "-M", `${pr.baseRefOid}...${pr.headRefOid}`];
  if (context) args.splice(2, 0, `-U${context}`);
  return git(repo, path ? [...args, "--", path] : args);
}

function parse(text) {
  const files = [];
  for (const part of text.split(/^(?=diff --git )/m)) {
    const head = /^diff --git a\/(.+?) b\/(.+)$/m.exec(part);
    if (!head) continue;
    const path = /^\+\+\+ b\/(.+)$/m.exec(part)?.[1] ?? head[2];
    const status = /^new file mode/m.test(part) ? "added" : /^deleted file mode/m.test(part) ? "deleted"
      : /^rename from/m.test(part) ? "renamed" : "modified";
    const lines = part.split("\n"), start = lines.findIndex(l => l.startsWith("@@"));
    const r = start < 0 ? [] : rows(lines.slice(start));
    files.push({ path: status === "deleted" ? head[1] : path, from: status === "renamed" ? head[1] : null, status, rows: r,
      additions: r.filter(x => x.kind === "+").length, deletions: r.filter(x => x.kind === "-").length });
  }
  return files;
}

// Text draws a tab as nothing: pad each to the next 4-column stop.
const untab = text => text.replace(/[^\t]*\t/g, s => s.slice(0, -1).padEnd((s.length - 1) - (s.length - 1) % 4 + 4));

function rows(lines) {
  let o = 0, n = 0;
  const out = [];
  for (const line of lines) {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (m) { o = +m[1]; n = +m[2]; out.push({ kind: "@", text: m[3].trim() }); continue; }
    const k = line[0], raw = line.slice(1), text = untab(raw) || " ";
    if (k === "+") out.push({ kind: "+", new: n++, text, raw });
    else if (k === "-") out.push({ kind: "-", old: o++, text, raw });
    else if (k === " ") out.push({ kind: " ", old: o++, new: n++, text, raw });
  }
  return out;
}
