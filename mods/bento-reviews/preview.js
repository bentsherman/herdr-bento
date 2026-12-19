// Builds a Markdown summary of a PR from `gh pr view`.
import { exec } from "herdr";

const FIELDS = "title,url,body,author,state,isDraft,createdAt,headRefName,baseRefName,additions,deletions,changedFiles,reviewDecision,labels,comments,reviews,statusCheckRollup,files";

// Deploy previews and CI bots add noise to the conversation.
const BOTS = /\[bot\]$|^(netlify|github-actions|codecov|vercel)$/i;

const date = iso => iso ? new Date(iso).toISOString().slice(0, 10) : "";

// The viewer doesn't render HTML: drop comments and common layout tags.
function clean(text) {
  return (text ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<img[^>]*src="([^"]+)"[^>]*>/gi, "[image]($1)")
    .replace(/<\/?(details|summary|sub|sup|br|p|div|span|picture|source|kbd|b|i|em|strong)\b[^>]*>/gi, "")
    .trim();
}

function checks(rollup) {
  const n = { passed: 0, failed: 0, pending: 0 };
  for (const c of rollup ?? []) {
    const r = (c.conclusion || c.state || "").toUpperCase();
    if (["SUCCESS", "NEUTRAL"].includes(r)) n.passed++;
    else if (["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"].includes(r)) n.failed++;
    else if (r !== "SKIPPED") n.pending++;
  }
  const parts = [n.failed && `${n.failed} failed`, n.pending && `${n.pending} pending`, n.passed && `${n.passed} passed`].filter(Boolean);
  return parts.length ? parts.join(", ") : "none";
}

// The PR as { head, events, files }: Markdown before and after the conversation, which is shown as cards.
export function toPreview(pr) {
  const state = pr.isDraft ? "Draft" : pr.state[0] + pr.state.slice(1).toLowerCase();
  const out = [
    `## ${pr.title}`,
    `[${pr.url.replace(/^https:\/\/github\.com\//, "").replace("/pull/", "#")}](${pr.url}) · ${state} · by **${pr.author?.login}** · opened ${date(pr.createdAt)}`,
    `\`${pr.headRefName}\` → \`${pr.baseRefName}\` · ${pr.changedFiles} files, +${pr.additions} −${pr.deletions}` +
      ` · checks: ${checks(pr.statusCheckRollup)}` + (pr.reviewDecision ? ` · ${pr.reviewDecision.toLowerCase().replace(/_/g, " ")}` : ""),
  ];
  if (pr.labels?.length) out.push(`Labels: ${pr.labels.map(l => `\`${l.name}\``).join(" ")}`);
  out.push("---", clean(pr.body) || "_No description._");

  const events = [
    ...(pr.reviews ?? []).filter(r => r.body?.trim() || r.state !== "COMMENTED")
      .map(r => ({ at: r.submittedAt, who: r.author?.login, what: r.state.toLowerCase().replace(/_/g, " "), body: r.body })),
    ...(pr.comments ?? []).filter(c => !BOTS.test(c.author?.login ?? "")).map(c => ({ at: c.createdAt, who: c.author?.login, what: "commented", body: c.body })),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const files = (pr.files ?? []).map(f => `- \`${f.path}\` +${f.additions} −${f.deletions}`);
  return {
    head: out.join("\n\n"),
    events: events.map(e => ({ ...e, date: date(e.at), body: clean(e.body) })),
    files: files.length ? `### Files\n\n${files.join("\n")}` : "",
  };
}

export async function loadPr(url) {
  const r = await exec("gh", ["pr", "view", url, "--json", FIELDS], { timeout: 30000 });
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n")[0] || `gh exited ${r.code}`);
  return toPreview(JSON.parse(r.stdout));
}
