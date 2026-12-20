// The PR page beside the list: header, then Conversation / Checks / Files tabs.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, TextView, Scrollbar, v_virtual_list } from "gpui-base";
import { exec, settings } from "herdr";
import { avatar } from "./avatars.js";
import { loadDiff, loadFullFile } from "./preview.js";
import { colorOf, highlight, segments } from "./syntax.js";

const ICONS = "mods/bento-reviews/icons";
// GitHub's own colours, the same in every theme so they read as GitHub's.
const GH = { open: "#238636", merged: "#8957e5", closed: "#da3633", draft: "#6e7681", pass: "#3fb950", fail: "#f85149", pending: "#d29922", skip: "#6e7681" };
const STATUS = { open: ["Open", "pr"], draft: ["Draft", "pr"], merged: ["Merged", "merge"], closed: ["Closed", "pr"] };
const REVIEW = {
  APPROVED: ["approved", "check", GH.pass],
  CHANGES_REQUESTED: ["requested changes", "x", GH.fail],
  COMMENTED: ["commented", "message", null],
  DISMISSED: ["review dismissed", "skip", GH.draft],
  REQUESTED: ["review requested", "dot", GH.pending],
};
const CHECK = { pass: "check", fail: "x", pending: "dot", skip: "skip" };
// Diff rows have one fixed height so the list only draws what's on screen.
const DIFF_SIZE = 12, ROW_H = 20, CHAR_W = DIFF_SIZE * 0.62, GUTTER = 38;
const FILE_TINT = { added: GH.pass, deleted: GH.fail, renamed: GH.pending };

const icon = (name, size, color) => svg(`${ICONS}/${name}.svg`).size(size).flex_none().text_color(color);
const open = url => exec("xdg-open", [url]);

function ago(iso) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  if (s < 86400 * 60) return `${Math.round(s / 86400)}d ago`;
  return new Date(iso).toISOString().slice(0, 10);
}

const duration = ms => ms < 60000 ? `${Math.round(ms / 1000)}s` : ms < 3600000 ? `${Math.round(ms / 60000)}m` : `${(ms / 3600000).toFixed(1)}h`;

export class PrPage {
  constructor(p) {
    this.p = p;
    this.tab = "conversation";
    this.diff = null;
    this.diffError = null;
    this.file = null;
    this.closedDirs = new Set();
    this.treeOpen = true;
    this.full = {};
    // Path -> "loading", { old, new } line captures, { none } or { error }.
    this.hl = {};
  }

  md(id, text, size = 13.5) {
    return TextView.markdown(`bento-pr-${id}-${this.p.version}`, text).selectable(true).scrollable(false)
      .raw_html(false).text_size(size).on_link_click(open);
  }

  select(tab, cx) {
    this.tab = tab;
    if (tab === "files" && !this.diff && !this.diffError) this.loadDiff(cx);
    cx.notify();
  }

  loadDiff(cx) {
    this.diff = "loading";
    this.diffError = null;
    this.full = {};
    cx.spawn(async cx => {
      try { this.diff = await loadDiff(this.p.data); }
      catch (e) { this.diff = null; this.diffError = String(e?.message ?? e); }
      cx.notify();
    });
  }

  header(t, pr, cx) {
    const [label, glyph] = STATUS[pr.status];
    const chip = text => div().px(6).py(1).rounded(5).bg(t.raised).font_family(settings().font_family).text_size(11.5).text_color(t.foreground).child(text);
    return v_flex().gap(10)
      .child(div().text_size(20).font_medium().text_color(t.foreground).child(pr.title))
      .child(h_flex().gap(8).items_center().flex_wrap().text_size(12.5).text_color(t.muted)
        .child(h_flex().h(24).px(10).gap(5).items_center().rounded(12).bg(GH[pr.status]).text_color("#ffffff").font_medium()
          .child(icon(glyph, 13, "#ffffff")).child(label))
        .child(h_flex().gap(6).items_center().child(avatar(pr.author?.login, 20, t, cx))
          .child(div().font_medium().text_color(t.foreground).child(pr.author?.login ?? "?")))
        .child(h_flex().gap(5).items_center().child(chip(pr.baseRefName)).child("←").child(chip(pr.headRefName))))
      .child(h_flex().gap(6).items_center().flex_wrap().text_size(12).text_color(t.dim)
        .child(div().id("bento-pr-ref").text_color(t.muted).cursor_pointer().hover(s => s.underline()).tooltip("Open on GitHub")
          .on_click(() => open(pr.url)).child(pr.ref))
        .child(`· opened ${ago(pr.createdAt)} · updated ${ago(pr.updatedAt)} ·`)
        .child(div().text_color(GH.pass).child(`+${pr.additions}`))
        .child(div().text_color(GH.fail).child(`−${pr.deletions}`)))
      .when(pr.labels?.length > 0, el => el.child(h_flex().gap(4).flex_wrap().children(pr.labels.map(l =>
        div().px(8).py(1).rounded(10).border_1().border_color(`#${l.color}88`).bg(`#${l.color}22`).text_size(11.5).text_color(t.foreground).child(l.name)))));
  }

  tabs(t, pr) {
    const failed = pr.checks.filter(c => c.result === "fail").length;
    const tab = (id, label, count, alert) => h_flex().id(`bento-pr-tab-${id}`).h(34).mr(18).gap(6).items_center().cursor_pointer().text_size(13)
      .border_b(2).border_color(this.tab === id ? t.foreground : "#00000000")
      .text_color(this.tab === id ? t.foreground : t.muted).hover(s => s.text_color(t.foreground))
      .on_click((_e, cx) => { this.p.focus?.(); this.select(id, cx); })
      .child(label)
      .when(count > 0, el => el.child(div().px(6).rounded(8).bg(alert ? GH.fail + "33" : t.raised).text_size(11)
        .text_color(alert ? GH.fail : t.muted).child(String(count))));
    return h_flex().items_end().border_b(1).border_color(t.border)
      .child(tab("conversation", "Conversation", pr.events.length))
      .child(tab("checks", "Checks", failed || pr.checks.length, failed > 0))
      .child(tab("files", "Files", pr.changedFiles));
  }

  card(t, id, who, verb, at, body, cx, accent) {
    return v_flex().flex_none().rounded(8).border_1().border_color(accent ?? t.border).bg(t.surface).overflow_hidden()
      .child(h_flex().px(12).py(6).gap(8).items_center().bg(t.raised).text_size(12.5).border_b(body ? 1 : 0).border_color(t.border)
        .child(avatar(who, 20, t, cx))
        .child(div().font_medium().text_color(t.foreground).child(who ?? "?"))
        .child(div().text_color(t.muted).child(verb))
        .child(div().flex_1())
        .child(div().text_size(11.5).text_color(t.dim).child(ago(at))))
      .when(Boolean(body), el => el.child(div().px(12).py(10).child(this.md(id, body, 13))));
  }

  conversation(t, pr, cx) {
    const tally = state => pr.reviewers.filter(r => r.state === state).length;
    const summary = [
      [tally("APPROVED"), "approved", GH.pass], [tally("CHANGES_REQUESTED"), "requested changes", GH.fail], [tally("REQUESTED"), "pending", GH.pending],
    ].filter(([n]) => n);
    const people = pr.reviewers.length > 0 && v_flex().gap(6).p(12).rounded(8).border_1().border_color(t.border)
      .child(h_flex().gap(6).text_size(12.5).text_color(t.muted)
        .child(div().font_medium().text_color(t.foreground).child("Reviewers"))
        .children(summary.map(([n, w, c]) => div().text_color(c).child(`· ${n} ${w}`))))
      .child(h_flex().gap(14).flex_wrap().children(pr.reviewers.map(r => {
        const [verb, glyph, color] = REVIEW[r.state] ?? REVIEW.COMMENTED;
        return h_flex().gap(6).items_center().text_size(12.5).tooltip(`${r.login} ${verb}`)
          .child(avatar(r.login, 18, t, cx)).child(div().text_color(t.foreground).child(r.login)).child(icon(glyph, 13, color ?? t.dim));
      })));
    // One-line entries for reviews without text, full cards for anything with text; a line joins them.
    const line = () => div().ml(21).w(2).h(12).flex_none().bg(t.border);
    const items = [this.card(t, "body", pr.author?.login, "opened this", pr.createdAt, pr.body || "_No description._", cx)];
    pr.events.forEach((e, i) => {
      const [verb, glyph, color] = REVIEW[e.state] ?? REVIEW.COMMENTED;
      items.push(line());
      items.push(e.body
        ? this.card(t, `e${i}`, e.who, verb, e.at, e.body, cx, color && e.kind === "review" ? color + "88" : null)
        : h_flex().px(12).gap(8).items_center().text_size(12.5)
          .child(div().size(20).flex_none().rounded(10).flex().items_center().justify_center().bg((color ?? t.dim) + "33").child(icon(glyph, 12, color ?? t.dim)))
          .child(avatar(e.who, 18, t, cx))
          .child(div().font_medium().text_color(t.foreground).child(e.who ?? "?"))
          .child(div().text_color(t.muted).child(verb))
          .child(div().text_size(11.5).text_color(t.dim).child(`· ${ago(e.at)}`)));
    });
    return v_flex().gap(12).when(Boolean(people), el => el.child(people)).child(v_flex().children(items));
  }

  checks(t, pr) {
    if (!pr.checks.length) return div().text_size(13).text_color(t.muted).child("No checks reported.");
    const n = r => pr.checks.filter(c => c.result === r).length;
    const summary = [[n("fail"), "failed"], [n("pending"), "pending"], [n("pass"), "passed"], [n("skip"), "skipped"]].filter(([k]) => k).map(([k, w]) => `${k} ${w}`).join(", ");
    return v_flex().rounded(8).border_1().border_color(t.border).overflow_hidden()
      .child(h_flex().h(36).px(12).items_center().bg(t.raised).text_size(12.5).font_medium().text_color(t.foreground).child(summary))
      .children(pr.checks.map((c, i) => h_flex().id(`bento-pr-check-${i}`).min_h(38).px(12).py(5).gap(10).items_center().border_t(1).border_color(t.border)
        .when(Boolean(c.url), el => el.cursor_pointer().hover(s => s.bg(t.hover)).tooltip("Open the log on GitHub").on_click(() => open(c.url)))
        .child(icon(CHECK[c.result], 14, GH[c.result]))
        .child(v_flex().flex_1().min_w(0)
          .child(div().text_size(12.5).text_color(t.foreground).truncate().child(c.name))
          .when(Boolean(c.workflow), el => el.child(div().text_size(11.5).text_color(t.dim).truncate().child(c.workflow))))
        .when(c.took > 0 && c.result !== "skip", el => el.child(div().text_size(11.5).text_color(t.dim).child(duration(c.took))))));
  }

  // Files in tree order, with folder rows; closed folders hide their contents unless `all`.
  tree(files, all) {
    const root = { dirs: new Map(), files: [] };
    for (const f of files) {
      let n = root;
      for (const d of f.path.split("/").slice(0, -1)) {
        if (!n.dirs.has(d)) n.dirs.set(d, { dirs: new Map(), files: [] });
        n = n.dirs.get(d);
      }
      n.files.push(f);
    }
    const out = [];
    const walk = (n, depth, prefix) => {
      for (const [name, d0] of [...n.dirs].sort(([a], [b]) => a.localeCompare(b))) {
        let label = name, d = d0;
        // A folder holding only one folder shares its row: src/main/groovy.
        while (!d.files.length && d.dirs.size === 1) { const [[k, v]] = d.dirs; label += `/${k}`; d = v; }
        const path = prefix + label;
        out.push({ dir: true, label, path, depth });
        if (all || !this.closedDirs.has(path)) walk(d, depth + 1, `${path}/`);
      }
      for (const f of [...n.files].sort((a, b) => a.path.localeCompare(b.path)))
        out.push({ file: f, label: f.path.split("/").pop(), depth });
    };
    walk(root, 0, "");
    return out;
  }

  // Moves through files in tree order.
  step(delta, cx) {
    const files = this.fileList();
    const order = this.tree(files, true).filter(r => r.file).map(r => r.file.path);
    const i = order.indexOf(this.file);
    const next = order[Math.min(order.length - 1, Math.max(0, i + delta))];
    if (!next) return;
    this.file = next;
    // Open the folders above it, then bring its row into view.
    for (const dir of [...this.closedDirs]) if (next.startsWith(`${dir}/`)) this.closedDirs.delete(dir);
    this.scrollTree(files);
    cx.notify();
  }

  fileList() {
    return this.diff && this.diff !== "loading" ? this.diff.files
      : (this.p.data.files ?? []).map(f => ({ path: f.path, additions: f.additions, deletions: f.deletions, status: "modified" }));
  }

  toggleFull(f, cx) {
    if (this.full[f.path]) { delete this.full[f.path]; cx.notify(); return; }
    this.full[f.path] = "loading";
    cx.notify();
    cx.spawn(async cx => {
      try { this.full[f.path] = await loadFullFile(this.diff.repo, this.p.data, f.path) ?? f.rows; }
      catch (_) { delete this.full[f.path]; }
      cx.notify();
    });
  }

  // Wide enough for the longest row: indent, chevron, name and counts.
  treeWidth(files) {
    const w = this.tree(files, true).reduce((n, r) => Math.max(n, 8 + r.depth * 12 + 17 + r.label.length * 7.2
      + (r.file ? (String(r.file.additions).length + String(r.file.deletions).length + 2) * 6.5 + 14 : 0) + 18), 0);
    return Math.round(Math.min(600, Math.max(220, w)));
  }

  toggleTree(cx) {
    this.treeOpen = !this.treeOpen;
    if (this.treeOpen) this.scrollTree(this.fileList());
    cx.notify();
  }

  scrollTree(files) {
    const row = this.tree(files, false).findIndex(r => r.file?.path === this.file);
    if (row >= 0) this.p.treeScroll?.scroll_to_item(row);
  }

  treePane(t, items, width) {
    const list = v_flex().id(`bento-pr-tree-${this.p.version}`).when(Boolean(this.p.treeScroll), el => el.track_scroll(this.p.treeScroll))
      .size_full().overflow_y_scrollbar().py(6)
      .children(items.map((r, i) => {
        const row = h_flex().id(`bento-pr-tree-${i}`).h(24).flex_none().pr(8).gap(5).items_center().cursor_pointer().text_size(12.5)
          .pl(8 + r.depth * 12).hover(s => s.bg(t.hover));
        if (r.dir) {
          const shut = this.closedDirs.has(r.path);
          return row.text_color(t.muted)
            .on_click((_e, cx) => { if (shut) this.closedDirs.delete(r.path); else this.closedDirs.add(r.path); cx.notify(); })
            .child(icon(shut ? "chevron-right" : "chevron-down", 12, t.dim))
            .child(div().flex_1().min_w(0).truncate().child(r.label));
        }
        const f = r.file, on = f.path === this.file;
        return row.when(on, el => el.bg(t.selected)).tooltip(f.from ? `${f.path}\nrenamed from ${f.from}` : f.path)
          .on_click((_e, cx) => { this.file = f.path; this.p.focus?.(); cx.notify(); })
          .child(div().w(12).flex_none())
          .child(div().flex_1().min_w(0).truncate().text_color(FILE_TINT[f.status] ?? (on ? t.foreground : t.muted))
            .when(f.status === "deleted", el => el.line_through()).child(r.label))
          .child(div().text_size(11).text_color(GH.pass).child(f.additions ? `+${f.additions}` : ""))
          .child(div().text_size(11).text_color(GH.fail).child(f.deletions ? `−${f.deletions}` : ""));
      }));
    return div().w(width).flex_none().h_full().min_h(0).border_r(1).border_color(t.border).child(list);
  }

  startHighlight(f, cx) {
    this.hl[f.path] = "loading";
    const d = this.diff;
    cx.timer.after(0, cx => cx.spawn(async cx => {
      try {
        const [o, n] = await Promise.all([
          f.status === "added" ? null : highlight(d.repo, d.base, f.from ?? f.path),
          f.status === "deleted" ? null : highlight(d.repo, d.head, f.path)]);
        this.hl[f.path] = o || n ? { old: o, new: n } : { none: true };
      } catch (e) { this.hl[f.path] = { error: String(e?.message ?? e) }; }
      cx.notify();
    }));
  }

  code(t, r, hl) {
    const lines = hl && (r.kind === "-" ? hl.old : hl.new);
    const spans = lines?.get((r.kind === "-" ? r.old : r.new) - 1);
    if (spans && r.raw) {
      r.segs ??= segments(r.raw, spans);
      if (r.segs.length) return h_flex().flex_1().min_w(0).overflow_hidden()
        .children(r.segs.map(s => div().flex_none().text_color(colorOf(s.name, t) ?? t.foreground).child(s.text)));
    }
    return div().flex_1().min_w(0).truncate().text_color(t.foreground).child(r.text);
  }

  diffRow(t, r, hl) {
    if (r.kind === "@") return div().w_full().h(ROW_H).flex_none().px(12).truncate().bg(t.raised).text_color(t.dim).child(r.text ? `@@ ${r.text}` : "@@");
    const num = v => div().w(GUTTER).flex_none().text_right().text_color(t.dim).child(v === undefined ? "" : String(v));
    return h_flex().w_full().h(ROW_H).flex_none().gap(8)
      .when(r.kind === "+", el => el.bg(GH.pass + "22")).when(r.kind === "-", el => el.bg(GH.fail + "22"))
      .child(num(r.old)).child(num(r.new))
      .child(div().w(10).flex_none().text_color(r.kind === "+" ? GH.pass : r.kind === "-" ? GH.fail : t.dim).child(r.kind === " " ? "" : r.kind))
      .child(this.code(t, r, hl));
  }

  diffPane(t, f, cx) {
    const local = this.diff?.source === "local";
    const full = this.full[f.path];
    const rows = Array.isArray(full) ? full : f.rows;
    if (local && f.rows && this.hl[f.path] === undefined) this.startHighlight(f, cx);
    const state = local ? this.hl[f.path] : undefined;
    const hl = state && state !== "loading" && !state.error && !state.none ? state : null;
    const label = !local ? "GitHub" : state === "loading" ? "local · highlighting…" : state?.error ? "local · plain" : "local";
    const button = (id, label, tip, on, click) => div().id(id).px(7).py(2).rounded(5).cursor_pointer().text_size(11.5)
      .text_color(on ? t.foreground : t.muted).when(on, el => el.bg(t.raised)).hover(s => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tip).on_click(click).child(label);
    const bar = h_flex().h(34).flex_none().px(10).gap(6).items_center().border_b(1).border_color(t.border)
      .child(div().id("bento-pr-tree-toggle").size(22).flex_none().rounded(5).flex().items_center().justify_center().cursor_pointer()
        .when(this.treeOpen, el => el.bg(t.raised)).hover(s => s.bg(t.hover)).tooltip(this.treeOpen ? "Hide files (t)" : "Show files (t)")
        .on_click((_e, cx) => this.toggleTree(cx)).child(icon("panel-left", 14, this.treeOpen ? t.foreground : t.muted)))
      .child(button("bento-pr-prev", "‹", "Previous file (k)", false, (_e, cx) => this.step(-1, cx)))
      .child(button("bento-pr-next", "›", "Next file (j)", false, (_e, cx) => this.step(1, cx)))
      .child(div().flex_1().min_w(0).truncate().font_family(settings().font_family).text_size(12).text_color(t.foreground)
        .child(f.from ? `${f.from} → ${f.path}` : f.path))
      .when(local, el => el
        .child(button("bento-pr-full", full === "loading" ? "Loading…" : "Full file", "Show the whole file around the changes", Boolean(full), (_e, cx) => this.toggleFull(f, cx))))
      .child(div().text_size(11).text_color(t.dim).tooltip(!local ? "Diff from GitHub (no local clone)" : state?.error ? `No syntax colours: ${state.error}` : this.diff.repo).child(label));
    const note = text => div().px(14).py(12).text_size(12).text_color(t.muted).child(text);
    if (!rows) return v_flex().flex_1().min_w(0).child(bar).child(note(this.diff === "loading" ? "Loading diff…" : "No diff for this file."));
    if (!rows.length) return v_flex().flex_1().min_w(0).child(bar).child(note("Binary file or rename only."));
    rows.longest ??= rows.reduce((n, r) => Math.max(n, r.text.length), 0);
    const id = `bento-pr-diff-${this.p.version}-${f.path}-${Array.isArray(full) ? "full" : "diff"}`;
    return v_flex().flex_1().min_w(0).h_full().min_h(0).child(bar)
      .child(div().flex_1().min_h(0).relative().font_family(settings().font_family).text_size(DIFF_SIZE)
        .child(div().id(`${id}-x`).size_full().overflow_x_scrollbar()
          .child(div().w_full().min_w(Math.ceil(rows.longest * CHAR_W) + GUTTER * 2 + 60).h_full()
            .child(v_virtual_list(id, rows.length, ROW_H, i => String(i),
              range => rows.slice(range.start, range.end).map(r => this.diffRow(t, r, hl))).size_full())))
        .child(Scrollbar.vertical(id).viewport_from_layout().absolute().inset_0()));
  }

  files(t, cx) {
    const files = this.fileList();
    if (!files.length) return div().px(18).py(14).text_size(13).text_color(t.muted).child("No files changed.");
    const items = this.tree(files, false);
    if (!files.some(f => f.path === this.file)) this.file = this.tree(files, true).find(r => r.file)?.file.path;
    const f = files.find(x => x.path === this.file);
    return h_flex().flex_1().min_h(0)
      .when(this.treeOpen, el => el.child(this.treePane(t, items, this.treeWidth(files))))
      .child(this.diffError ? div().p(14).text_size(12.5).text_color(t.blocked).child(`Couldn't load the diff: ${this.diffError}`)
        : this.diffPane(t, f, cx));
  }

  render(t, cx) {
    const pr = this.p.data;
    const top = v_flex().flex_none().gap(14).pl(18).pr(72).pt(14).child(this.header(t, pr, cx)).child(this.tabs(t, pr));
    if (this.tab === "files") return v_flex().size_full().min_h(0).child(top).child(this.files(t, cx));
    return v_flex().size_full().min_h(0).child(top)
      .child(div().id(`bento-pr-body-${this.tab}-${this.p.version}`).flex_1().min_h(0).overflow_y_scrollbar().px(18).py(14)
        .child(this.tab === "checks" ? this.checks(t, pr) : this.conversation(t, pr, cx)));
  }
}
