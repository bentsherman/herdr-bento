// The PR page beside the list: header, then Conversation / Checks / Files / Steps tabs.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, TextView, Scrollbar, v_virtual_list } from "gpui-base";
import { exec, settings } from "herdr";
import { avatar } from "./avatars.js";
import { loadDiff, loadFullFile } from "./preview.js";
import { colorOf, highlight, segments } from "./syntax.js";
import { generate, loadWalkthrough } from "./walkthrough.js";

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
const STEPS_W = 380, POLL_MS = 3000;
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
    // Steps tab: the walkthrough, and the step in view (-1 is the overview).
    this.walk = null;
    this.walkError = null;
    this.at = -1;
  }

  md(id, text, size = 13.5) {
    return TextView.markdown(`bento-pr-${id}-${this.p.version}`, text).selectable(true).scrollable(false)
      .raw_html(false).text_size(size).on_link_click(open);
  }

  select(tab, cx) {
    this.tab = tab;
    if (tab === "files" || tab === "steps") {
      if (!this.diff && !this.diffError) this.loadDiff(cx);
      else if (tab === "steps" && this.diff && this.diff !== "loading") this.loadWalk(cx);
    }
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
      if (this.diff && this.tab === "steps") this.loadWalk(cx);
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
      .child(tab("files", "Files", pr.changedFiles))
      .child(tab("steps", "Steps", this.walk?.steps?.length ?? 0));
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

  // Loads the walkthrough, checking again every few seconds while a session is writing it.
  loadWalk(cx) {
    if (this.walkLoading) return;
    this.walkLoading = true;
    cx.spawn(async cx => {
      try {
        const path = this.walk?.path;
        this.walk = await loadWalkthrough(this.p.data, this.diff.files, this.walk?.steps ? this.walk : null);
        if (path && this.walk.path !== path) this.at = -1;
        this.walkError = null;
      } catch (e) { this.walkError = String(e?.message ?? e); }
      this.walkLoading = false;
      if (this.walk?.working && !this.polling) {
        this.polling = true;
        cx.timer.after(POLL_MS, cx => {
          this.polling = false;
          if (this.p.shown() && this.tab === "steps") this.loadWalk(cx);
        });
      }
      cx.notify();
    });
  }

  // A finished walkthrough stays up until the new one is ready.
  generate(cx) {
    this.walk = { ...this.walk, working: true };
    this.walkError = null;
    cx.notify();
    cx.spawn(async cx => {
      try { await generate(this.p.data, this.diff); }
      catch (e) { this.walk = { ...this.walk, working: false }; this.walkError = String(e?.message ?? e); cx.notify(); return; }
      this.loadWalk(cx);
    });
  }

  goTo(i, cx) {
    this.at = i;
    this.p.focus?.();
    this.p.stepScroll?.scroll_to_item(i + 1);
    cx.notify();
  }

  // Moves through steps, or files in tree order.
  step(delta, cx) {
    if (this.tab === "steps") {
      if (this.walk?.steps) this.goTo(Math.min(this.walk.steps.length - 1, Math.max(-1, this.at + delta)), cx);
      return;
    }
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

  // Colours files one after another, dropping the rest once `wanted` says they're out of view.
  startHighlight(files, cx, wanted = () => true) {
    const d = this.diff;
    cx.timer.after(0, cx => cx.spawn(async cx => {
      for (const f of files) {
        if (!wanted()) return;
        if (this.hl[f.path] !== undefined) continue;
        this.hl[f.path] = "loading";
        cx.notify();
        try {
          const [o, n] = await Promise.all([
            f.status === "added" ? null : highlight(d.repo, d.base, f.from ?? f.path),
            f.status === "deleted" ? null : highlight(d.repo, d.head, f.path)]);
          this.hl[f.path] = o || n ? { old: o, new: n } : { none: true };
        } catch (e) { this.hl[f.path] = { error: String(e?.message ?? e) }; }
        cx.notify();
      }
    }));
  }

  colors(path) {
    const s = this.hl[path];
    return s && s !== "loading" && !s.error && !s.none ? s : null;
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
    if (r.kind === "@") return div().w_full().h(ROW_H).flex_none().px(12).truncate().bg(r.changed ? GH.pending + "33" : t.raised)
      .text_color(r.changed ? t.foreground : t.dim).child(`@@ ${r.changed ? "[changed since this walkthrough] " : ""}${r.text}`);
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
    if (local && f.rows && this.hl[f.path] === undefined) this.startHighlight([f], cx);
    const state = local ? this.hl[f.path] : undefined;
    const hl = this.colors(f.path);
    const label = !local ? "GitHub" : state === "loading" ? "local · highlighting…" : state?.error ? "local · plain" : "local";
    const button = (...args) => this.button(t, ...args);
    const bar = this.bar(t)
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
    const id = `bento-pr-diff-${this.p.version}-${f.path}-${Array.isArray(full) ? "full" : "diff"}`;
    return v_flex().flex_1().min_w(0).h_full().min_h(0).child(bar).child(this.diffList(id, rows, r => this.diffRow(t, r, hl)));
  }

  button(t, id, label, tip, on, click) {
    return div().id(id).px(7).py(2).rounded(5).cursor_pointer().text_size(11.5)
      .text_color(on ? t.foreground : t.muted).when(on, el => el.bg(t.raised)).hover(s => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tip).on_click(click).child(label);
  }

  // The start of the bar above a diff: the side pane toggle.
  bar(t) {
    const what = this.tab === "steps" ? "steps" : "files";
    return h_flex().h(34).flex_none().px(10).gap(6).items_center().border_b(1).border_color(t.border)
      .child(div().id("bento-pr-tree-toggle").size(22).flex_none().rounded(5).flex().items_center().justify_center().cursor_pointer()
        .when(this.treeOpen, el => el.bg(t.raised)).hover(s => s.bg(t.hover)).tooltip(`${this.treeOpen ? "Hide" : "Show"} ${what} (t)`)
        .on_click((_e, cx) => this.toggleTree(cx)).child(icon("panel-left", 14, this.treeOpen ? t.foreground : t.muted)));
  }

  // Rows are rebuilt every frame and can't have handlers of their own, so clicks come through `click(row, cx)`.
  diffList(id, rows, draw, click) {
    rows.longest ??= rows.reduce((n, r) => Math.max(n, r.text.length), 0);
    return div().flex_1().min_h(0).relative().font_family(settings().font_family).text_size(DIFF_SIZE)
      .child(div().id(`${id}-x`).size_full().overflow_x_scrollbar()
        .child(div().w_full().min_w(Math.ceil(rows.longest * CHAR_W) + GUTTER * 2 + 60).h_full()
          .child(v_virtual_list(id, rows.length, ROW_H, i => String(i),
            range => rows.slice(range.start, range.end).map(r => draw(r))).size_full()
            .when(Boolean(click), el => el.on_item_click((key, cx) => click(rows[+key], cx))))))
      .child(Scrollbar.vertical(id).viewport_from_layout().absolute().inset_0());
  }

  // Overview, then every step; the one in view shows its summary, which stays put while its diff scrolls.
  stepsPane(t) {
    const row = (i, title, meta, s) => {
      const on = this.at === i;
      return v_flex().flex_none().border_b(1).border_color(t.border).when(on, el => el.bg(t.surface))
        .child(h_flex().id(`bento-pr-step-${i}`).px(12).py(7).gap(8).items_start().cursor_pointer().text_size(12.5)
          .when(on, el => el.bg(t.selected)).hover(x => x.bg(t.hover)).on_click((_e, cx) => this.goTo(i, cx))
          .child(div().w(18).flex_none().text_right().text_color(t.dim).child(i < 0 ? "" : String(i + 1)))
          .child(div().flex_1().min_w(0).text_color(on ? t.foreground : t.muted).child(title))
          .child(h_flex().flex_none().gap(5).text_size(11).text_color(t.dim).children(meta)))
        .when(on && Boolean(s), el => el.child(div().px(14).py(10).child(this.md(`step-${i}`, s?.summary ?? "", 13))));
    };
    const { steps } = this.walk;
    return div().w(STEPS_W).flex_none().h_full().min_h(0).border_r(1).border_color(t.border)
      .child(v_flex().id(`bento-pr-steps-${this.p.version}`).when(Boolean(this.p.stepScroll), el => el.track_scroll(this.p.stepScroll))
        .size_full().overflow_y_scrollbar()
        .child(row(-1, "Overview", [`${steps.length} steps`], null))
        .children(steps.map((s, i) => row(i, s.title, [
          s.additions > 0 && div().text_color(GH.pass).child(`+${s.additions}`),
          s.deletions > 0 && div().text_color(GH.fail).child(`−${s.deletions}`)].filter(Boolean), s))));
  }

  steps(t, cx) {
    const w = this.walk, ready = Boolean(w?.steps);
    const s = ready ? w.steps[this.at] : null;
    const bar = this.bar(t).when(ready, el => el
      .child(this.button(t, "bento-pr-prev", "‹", "Previous step (k)", false, (_e, cx) => this.step(-1, cx)))
      .child(this.button(t, "bento-pr-next", "›", "Next step (j)", false, (_e, cx) => this.step(1, cx)))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(s ? `${this.at + 1}. ${s.title}` : "Overview"))
      .when(Boolean(s), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(`${s?.files.length} ${s?.files.length === 1 ? "file" : "files"}`)))
      .child(w.working ? div().flex_none().px(7).text_size(11.5).text_color(t.dim).child("Regenerating…")
        : this.button(t, "bento-pr-regenerate", "Regenerate", "Write a new walkthrough of the current diff", false, (_e, cx) => this.generate(cx))));
    const n = (k, what) => k > 0 && `${k} ${k === 1 ? "hunk" : "hunks"} ${what}`;
    const drift = ready && [n(w.changed, "changed"), n(w.added, "added")].filter(Boolean).join(" and ");
    const warning = this.walkError ? `Walkthrough failed: ${this.walkError}` : w?.failed ? "The last walkthrough didn't finish; this is the one before."
      : drift ? `The PR's diff has moved on since this walkthrough: ${drift}. The code shown is current, but the explanations may not be.` : null;
    const page = body => v_flex().flex_1().min_w(0).h_full().min_h(0).child(bar)
      .when(ready && Boolean(warning), el => el.child(div().flex_none().px(12).py(6).bg(GH.pending + "22").border_b(1).border_color(t.border)
        .text_size(12).text_color(t.foreground).child(warning ?? "")))
      .child(body);
    if (!ready) return h_flex().flex_1().min_h(0).child(page(this.noWalk(t)));
    let body;
    if (!s) {
      body = div().id(`bento-pr-overview-${this.p.version}`).flex_1().min_h(0).overflow_y_scrollbar().px(18).py(14)
        .child(div().max_w(760).child(this.md("overview", w.summary)));
    } else {
      const at = this.at;
      if (this.diff.source === "local" && this.hlStep !== s) {
        this.hlStep = s;
        this.startHighlight(s.files, cx, () => this.at === at);
      }
      // Each row takes the colours of the file it's under.
      if (!s.owned) { let f = null; for (const r of s.rows) { if (r.kind === "file") f = r.file; else r.path = f.path; } s.owned = true; }
      body = this.diffList(`bento-pr-step-diff-${this.p.version}-${at}`, s.rows, r => r.kind === "file" ? this.fileRow(t, r.file) : this.diffRow(t, r, this.colors(r.path)),
        (r, cx) => { if (r.kind === "file") this.openFile(r.file, cx); });
    }
    return h_flex().flex_1().min_h(0).when(this.treeOpen, el => el.child(this.stepsPane(t))).child(page(body));
  }

  // From a file's row in a step to its whole diff.
  openFile(f, cx) {
    this.file = f.path;
    this.p.focus?.();
    this.select("files", cx);
    this.scrollTree(this.fileList());
  }

  fileRow(t, f) {
    return h_flex().w_full().h(ROW_H).flex_none().px(12).gap(8).items_center().bg(t.selected).cursor_pointer()
      .child(div().truncate().font_medium().text_color(FILE_TINT[f.status] ?? t.foreground).child(f.from ? `${f.from} → ${f.path}` : f.path));
  }

  noWalk(t) {
    const w = this.walk, working = w?.working;
    const note = text => div().text_size(12.5).text_color(t.muted).child(text);
    const box = v_flex().px(18).py(16).gap(12).items_start();
    if (this.walkError) box.child(div().text_size(12.5).text_color(t.blocked).child(`Walkthrough failed: ${this.walkError}`));
    if (!this.diff || this.diff === "loading" || (!w && !this.walkError)) return box.child(note("Loading…"));
    return box
      .child(note(working ? "The walkthrough is being written in a background tab. It opens here when it's ready."
        : w?.failed ? "The last walkthrough didn't finish."
        : "Regroup this diff into explained steps."))
      .child(h_flex().id("bento-pr-generate").h(28).px(12).items_center().rounded(6).cursor_pointer().text_size(12.5).font_medium()
        .bg(working ? t.raised : t.solid).text_color(working ? t.muted : t.solid_foreground)
        .hover(s => s.opacity(0.88)).on_click((_e, cx) => this.generate(cx)).child(working ? "Start again" : "Generate"));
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
    if (this.tab === "files" || this.tab === "steps") return v_flex().size_full().min_h(0).child(top)
      .child(this.tab === "steps" && !this.diffError ? this.steps(t, cx) : this.files(t, cx));
    return v_flex().size_full().min_h(0).child(top)
      .child(div().id(`bento-pr-body-${this.tab}-${this.p.version}`).flex_1().min_h(0).overflow_y_scrollbar().px(18).py(14)
        .child(this.tab === "checks" ? this.checks(t, pr) : this.conversation(t, pr, cx)));
  }
}
