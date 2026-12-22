// Review queue: open PRs awaiting your review, and your PRs with changes requested (via `gh`).
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { loadPr } from "./preview.js";
import { PrPage } from "./page.js";
import { openPrInZed } from "./checkout.js";
import { checking, exec, openOverlay, theme } from "herdr";

const ICONS = "mods/bento-reviews/icons";
const FIELDS = "number,repository,title,author,updatedAt,url";
const QUERIES = [
  { id: "review", label: "Needs your review", args: ["user-review-requested:@me", "--draft=false"] },
  { id: "changes", label: "Changes requested", args: ["author:@me", "review:changes_requested"] },
];
// Showing the panel refreshes data older than this.
const STALE_MS = 2 * 60 * 1000;
const MAX_AGE_MS = 365 * 86400000;

// Keeps PRs where someone who requested changes hasn't been asked to review again.
async function awaitingMe(items) {
  if (!items.length) return items;
  const fields = items.map((pr, i) => `p${i}: resource(url: ${JSON.stringify(pr.url)}) { ... on PullRequest {
    reviewRequests(first: 50) { nodes { requestedReviewer { ... on User { login } } } }
    latestOpinionatedReviews(first: 50) { nodes { state author { login } } } } }`);
  const r = await exec("gh", ["api", "graphql", "-f", `query={ ${fields.join("\n")} }`], { timeout: 30000 });
  if (r.code !== 0) return items;
  const data = JSON.parse(r.stdout).data ?? {};
  return items.filter((_, i) => {
    const pr = data[`p${i}`];
    if (!pr) return true;
    const asked = new Set(pr.reviewRequests.nodes.map(n => n.requestedReviewer?.login).filter(Boolean));
    return pr.latestOpinionatedReviews.nodes.some(n => n.state === "CHANGES_REQUESTED" && !asked.has(n.author?.login));
  });
}

function ago(iso) {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86400000);
  return days < 1 ? "today" : `${days}d`;
}

export default class Reviews extends View {
  init(_props, cx) {
    this.groups = null;
    this.error = null;
    this.loading = false;
    // The PR shown beside the list: { url, ref, data, error, page }.
    this.preview = null;
    this.handle = cx.focus_handle();
    this.treeScroll = ScrollHandle.new();
    this.stepScroll = ScrollHandle.new();
  }

  refresh(cx) {
    if (this.loading) return;
    this.loading = true;
    cx.notify();
    cx.spawn(async cx => {
      try {
        this.groups = await Promise.all(QUERIES.map(async q => {
          const r = await exec("gh", ["search", "prs", ...q.args, "--state=open", "--json", FIELDS, "--limit", "100"], { timeout: 30000 });
          if (r.code !== 0) throw new Error(r.stderr.trim() || `gh exited ${r.code}`);
          let items = JSON.parse(r.stdout)
            .filter(pr => Date.now() - Date.parse(pr.updatedAt) < MAX_AGE_MS)
            .sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt));
          if (q.id === "changes") items = await awaitingMe(items);
          return { ...q, items };
        }));
        this.error = null;
        this.updated = Date.now();
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      this.tried = Date.now();
      this.loading = false;
      cx.notify();
    });
  }

  // Clicking the shown PR again closes the preview; reloads each time it's opened.
  select(pr, ref, cx, task) {
    if (this.preview?.url === pr.url) { this.preview = null; cx.notify(); return; }
    const preview = this.preview = { url: pr.url, ref, data: null, error: null, version: (this.preview?.version ?? 0) + 1 };
    preview.focus = () => this.handle.focus();
    preview.newSession = () => openOverlay({ mod: "bento-inbox", kind: "dialog", width: 600, height: 300,
      props: { part: "session", text: task ?? `Review ${pr.url}` } });
    preview.treeScroll = this.treeScroll;
    preview.stepScroll = this.stepScroll;
    preview.shown = () => this.preview === preview;
    preview.page = new PrPage(preview);
    cx.notify();
    cx.spawn(async cx => {
      try { preview.data = await loadPr(pr.url); } catch (e) { preview.error = String(e?.message ?? e); }
      if (this.preview === preview) cx.notify();
    });
  }

  previewPane(t, cx) {
    const p = this.preview;
    const body = p.error ? div().p(18).text_color(t.blocked).child(`Couldn't load: ${p.error}`)
      : p.data === null ? div().p(18).text_color(t.dim).child("Loading…")
      : p.page.render(t, cx);
    const button = (id, label, tip, click) => div().id(id).px(6).py(2).rounded(4).cursor_pointer().text_size(12)
      .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip(tip).on_click(click).child(label);
    // On the Files and Steps tabs: j / k move through files or steps, t shows or hides the side pane.
    return div().relative().flex_1().min_w(0).h_full().min_h(0).border_l(1).border_color(t.border)
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (!["files", "steps"].includes(p.page.tab) || e.modifiers?.control || e.modifiers?.alt || e.modifiers?.platform) return;
        if (e.key === "j" || e.key === "k") { p.page.step(e.key === "j" ? 1 : -1, cx); cx.stop_propagation(); }
        else if (e.key === "t") { p.page.toggleTree(cx); cx.stop_propagation(); }
      })
      .child(body)
      .child(h_flex().absolute().top(10).right(10).gap(2).items_center()
        .when(Boolean(p.data), el => el.child(h_flex().id("bento-pr-zed").size(22).rounded(4).items_center().justify_center().cursor_pointer().text_color(t.muted)
          .hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip(p.opening ? "Opening in Zed…" : "Open the PR's branch in Zed (worktree)")
          .on_click((_e, cx) => {
            if (p.opening) return;
            p.opening = true;
            cx.notify();
            cx.spawn(async cx => { await openPrInZed(p.data).catch(() => {}); p.opening = false; cx.notify(); });
          })
          .child(svg(`${ICONS}/${p.opening ? "refresh" : "zed"}.svg`).size(13).when(Boolean(p.opening), el => el.spin(900)))))
        .child(h_flex().id("bento-pr-session").size(22).rounded(4).items_center().justify_center().cursor_pointer().text_color(t.muted)
          .hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip("New session about this PR")
          .on_click(() => p.newSession()).child(svg(`${ICONS}/terminal.svg`).size(13)))
        .child(button("bento-pr-close", "✕", "Close preview", (_e, cx) => { this.preview = null; cx.notify(); })));
  }

  row(t, g, pr) {
    const key = `${g.id}-${pr.url}`;
    const ref = `${pr.repository.name}#${pr.number}`;
    const who = g.id === "review" ? `by ${pr.author.login}` : "your PR";
    const on = this.preview?.url === pr.url;
    return h_flex().id(`bento-pr-${key}`).px(8).py(5).gap(8).flex_none().items_start().rounded(7)
      .when(on, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
      .on_click((_e, cx) => this.select(pr, ref, cx, g.id === "review" ? `Review ${pr.url}` : `Address the requested changes on ${pr.url}`))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().text_size(12.5).text_color(t.foreground).truncate().child(pr.title))
        .child(div().truncate().text_size(11).text_color(t.dim).child(`${ref} · ${who} · ${ago(pr.updatedAt)}`)))
  }

  render(cx) {
    // Hidden panels don't render, so this runs when the panel is opened (and while it's open).
    // A timer, not cx.spawn: spawn runs its body at once, still inside render, where cx.notify() throws.
    if (!checking() && !this.loading && !this.queued && !(this.tried > Date.now() - STALE_MS)) {
      this.queued = true;
      cx.timer.after(0, cx => { this.queued = false; this.refresh(cx); });
    }
    const t = theme();
    const header = h_flex().h(36).px(12).gap(8).flex_none().items_center()
      .child(div().text_size(12.5).font_medium().text_color(t.foreground).child("PRs"))
      .child(div().flex_1())
      .child(h_flex().id("bento-reviews-refresh").size(22).rounded(5).items_center().justify_center()
        .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .tooltip(this.updated ? `Refresh (updated ${new Date(this.updated).toLocaleTimeString()})` : "Refresh")
        .on_click((_e, cx) => { this.tried = 0; this.refresh(cx); })
        .child(svg(`${ICONS}/refresh.svg`).size(13).when(this.loading, el => el.spin(900))));
    const note = text => div().px(12).py(8).text_size(12).text_color(t.dim).child(text);
    const body = v_flex().id("bento-reviews-list").flex_1().min_h(0).px(4).pb(8).gap(1).overflow_y_scrollbar().mode("hover");
    if (this.error) return v_flex().size_full().child(header).child(body.child(note(`Couldn't load: ${this.error}`)));
    if (!this.groups) return v_flex().size_full().child(header).child(body.child(note("Loading…")));
    const rows = [];
    for (const g of this.groups) {
      rows.push(h_flex().mt(6).h(24).px(8).gap(6).flex_none().items_center().text_size(11.5)
        .text_color(g.id === "review" ? "#3fb950" : "#f85149")
        .child(div().font_medium().child(g.label)).child(div().text_color(t.dim).child(String(g.items.length))));
      if (!g.items.length) rows.push(note("Nothing here"));
      for (const pr of g.items) rows.push(this.row(t, g, pr));
    }
    const list = v_flex().size_full().child(header).child(body.children(rows));
    if (!this.preview) return list;
    return h_flex().size_full().child(div().w(440).flex_none().h_full().child(list)).child(this.previewPane(t, cx));
  }
}
