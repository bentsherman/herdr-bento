// Worktrees: every checkout of the repos under ~/repos (from `wt-prune --dry-run --json`, which is
// `wt-status --json --pr` plus prune verdicts), with Remove, Clean up finished, Zed and New session here.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, checking, exec, home, notify, openOverlay, panes, run, theme } from "herdr";

const ICONS = "mods/bento-worktrees/icons";
// Showing the panel refreshes data older than this.
const STALE_MS = 2 * 60 * 1000;
const CONFIRM_MS = 4000;

// Runs one of ~/.local/bin's scripts with it on PATH (they call each other, gh and jq).
const script = (name, args, timeout) => exec("sh", ["-c", 'PATH="$HOME/.local/bin:$PATH"; exec "$@"', "sh", name, ...args], { timeout });
const tilde = p => p.startsWith(home()) ? "~" + p.slice(home().length) : p;

function age(date) {
  if (!date) return "";
  const days = Math.floor((Date.now() - Date.parse(date + "T12:00:00")) / 86400000);
  return days < 1 ? "today" : days < 30 ? `${days}d` : days < 365 ? `${Math.floor(days / 30)}mo` : `${Math.floor(days / 365)}y`;
}

// A session's name, as the Inbox shows it.
function sessionName(a) {
  const title = (a.title ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();
  const telling = title && title !== a.address && title !== a.program?.name && !/^[~/]/.test(title) && !title.includes("@");
  return a.pane_name || (telling ? title : a.tab_name || a.address);
}

// Worth showing without "Show all": repos with worktrees, or a primary clone with local work.
const busy = r => r.worktrees.some(w => !w.primary || w.dirty > 0 || w.ahead > 0);

export default class Worktrees extends View {
  init(_props, cx) {
    this.data = null;
    this.error = null;
    this.loading = false;
    this.all = false;
    this.hovered = null;
    this.confirm = null;
    this.busyPaths = new Set();
  }

  refresh(cx) {
    if (this.loading) return;
    this.loading = true;
    cx.notify();
    cx.spawn(async cx => {
      try {
        const r = await script("wt-prune", ["--dry-run", "--json"], 180000);

        if (r.code !== 0) throw new Error(r.stderr.trim() || `wt-prune exited ${r.code}`);
        this.data = JSON.parse(r.stdout);
        this.error = null;
        this.updated = Date.now();
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      this.loading = false;
      this.tried = Date.now();
      cx.notify();
    });
  }

  // Two clicks: the first arms `key` for a few seconds, the second runs `go`.
  armed(key, go, cx) {
    if (this.confirm?.key === key) { this.confirm = null; go(); return; }
    const confirm = this.confirm = { key };
    cx.timer.after(CONFIRM_MS, cx => { if (this.confirm === confirm) { this.confirm = null; cx.notify(); } });
  }

  remove(repo, w, cx) {
    this.busyPaths.add(w.path);
    cx.spawn(async cx => {
      const r = await exec("git", ["-C", repo.path, "worktree", "remove", w.path], { timeout: 60000 });
      if (r.code === 0) notify({ title: "Worktree removed", body: `${tilde(w.path)}${w.branch ? ` (branch ${w.branch} kept)` : ""}`, level: "success" });
      else notify({ title: "Couldn't remove worktree", body: (r.stderr || r.stdout).trim(), level: "error" });
      this.busyPaths.delete(w.path);
      this.tried = 0;
      this.refresh(cx);
    });
  }

  cleanUp(cx) {
    this.cleaning = true;
    cx.notify();
    cx.spawn(async cx => {
      const r = await script("wt-prune", ["--json"], 300000);
      this.cleaning = false;
      try {
        const rows = JSON.parse(r.stdout).repos.flatMap(repo => repo.worktrees.filter(w => w.prune?.result));
        const removed = rows.filter(w => w.prune.result === "removed"), failed = rows.filter(w => w.prune.result === "failed");
        notify({
          title: `Removed ${removed.length} worktree${removed.length === 1 ? "" : "s"}`,
          body: [...removed.map(w => tilde(w.path)), ...failed.map(w => `Failed: ${tilde(w.path)}`)].join("\n") || "Nothing was finished.",
          level: failed.length ? "warning" : "success",
        });
      } catch {
        notify({ title: "Clean up failed", body: (r.stderr || r.stdout || `exit ${r.code}`).trim(), level: "error" });
      }
      this.tried = 0;
      this.refresh(cx);
    });
  }

  chip(t, text, color, tip) {
    return div().flex_none().px(6).h(18).flex().items_center().rounded(4).border_1().border_color(t.border)
      .text_size(11).text_color(color).when(Boolean(tip), el => el.id(`chip-${text}-${tip}`).tooltip(tip)).child(text);
  }

  icon(t, id, name, tip, onClick, color) {
    return h_flex().id(id).size(22).flex_none().rounded(5).items_center().justify_center().text_color(color ?? t.dim)
      .hover(s => s.bg(t.raised).text_color(color ?? t.foreground)).cursor_pointer().tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); cx.notify(); })
      .child(svg(`${ICONS}/${name}.svg`).size(13));
  }

  row(t, repo, w, sessions) {
    const key = w.path, hovered = this.hovered === key, finished = w.prune?.finished;
    const chips = [];
    if (w.missing) chips.push(this.chip(t, "missing", t.blocked, "Folder gone: run git worktree prune"));
    if (finished) chips.push(this.chip(t, "finished", t.done, `${w.prune.done_by}: Clean up removes it`));
    if (w.dirty > 0) chips.push(this.chip(t, `${w.dirty} changed`, t.blocked, "Uncommitted changes"));
    if (w.ahead > 0 && !finished) chips.push(this.chip(t, `${w.ahead} unpushed`, t.working, "Commits on no remote branch"));
    if (w.pr) {
      const state = w.pr.state === "OPEN" && w.pr.draft ? "draft" : w.pr.state.toLowerCase();
      chips.push(div().id(`pr-${key}`).flex_none().px(6).h(18).flex().items_center().rounded(4).border_1().border_color(t.border)
        .text_size(11).text_color(state === "open" ? t.accent : state === "merged" ? t.done : t.muted)
        .hover(s => s.bg(t.raised)).cursor_pointer().tooltip(`Open ${w.pr.url}`)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); exec("xdg-open", [w.pr.url]); })
        .child(`#${w.pr.number} ${state}`));
    }
    for (const a of sessions) chips.push(div().id(`session-${a.address}`).flex_none().px(6).h(18).flex().items_center().rounded(4)
      .bg(t.selected).text_size(11).text_color(t.foreground).max_w(180).overflow_hidden().text_ellipsis().whitespace_nowrap()
      .hover(s => s.bg(t.hover)).cursor_pointer().tooltip("Go to this session")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); this.focusSession(a); })
      .child(sessionName(a)));
    for (const f of w.flags ?? []) chips.push(this.chip(t, f === "NAME!=BRANCH" ? "name ≠ branch" : f.toLowerCase(), t.muted));

    const removable = !w.primary && !w.missing && !(w.dirty > 0);
    const confirming = this.confirm?.key === `rm:${key}`;
    const actions = h_flex().gap(2).flex_none().items_center()
      .child(this.icon(t, `zed-${key}`, "zed", "Open in Zed", () => exec("sh", ["-c",
        'z=$(command -v zed || command -v zeditor || echo "$HOME/.local/bin/zed"); "$z" "$1"', "sh", w.path])))
      .child(this.icon(t, `session-new-${key}`, "terminal", "New session here", () => openOverlay({
        mod: "bento-inbox", kind: "dialog", width: 600, height: 300, props: { part: "session", folder: w.path } })))
      .when(!w.primary, el => el.child(confirming
        ? h_flex().id(`rm-yes-${key}`).h(22).px(8).rounded(5).items_center().bg(t.blocked).text_color(t.solid_foreground)
          .text_size(11.5).cursor_pointer().on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => { cx.stop_propagation(); this.armed(`rm:${key}`, () => this.remove(repo, w, cx), cx); cx.notify(); })
          .child("Remove?")
        : removable
          ? this.icon(t, `rm-${key}`, "trash", `Remove worktree (branch${w.ahead > 0 && !finished ? ` and its ${w.ahead} unpushed commits` : ""} kept)`,
            cx => this.armed(`rm:${key}`, () => this.remove(repo, w, cx), cx))
          : div().id(`rm-no-${key}`).size(22).flex_none().flex().items_center().justify_center().opacity(0.35).text_color(t.dim)
            .tooltip(w.dirty > 0 ? "Has uncommitted changes" : "Can't remove").child(svg(`${ICONS}/trash.svg`).size(13))));

    const title = w.primary ? "main" : w.name;
    const sub = w.primary || w.name !== (w.branch ?? "").replace(/\//g, "-") ? (w.branch ?? "detached") : null;
    return h_flex().id(`wt-${key}`).px(10).py(5).gap(10).rounded(6).flex_none().items_center()
      .when(hovered, el => el.bg(t.hover)).opacity(this.busyPaths.has(key) ? 0.5 : 1)
      .on_hover((on, cx) => { if (on) this.hovered = key; else if (this.hovered === key) this.hovered = null; cx.notify(); })
      .tooltip(w.prune && !finished ? `${tilde(w.path)}\nKept by Clean up: ${w.prune.why}` : tilde(w.path))
      .child(svg(`${ICONS}/git-branch.svg`).size(13).flex_none().text_color(w.primary ? t.dim : t.muted))
      .child(v_flex().w(260).flex_none().min_w(0)
        .child(div().text_size(12.5).text_color(w.primary ? t.muted : t.foreground).overflow_hidden().text_ellipsis().whitespace_nowrap().child(title))
        .when(Boolean(sub), el => el.child(div().text_size(11).text_color(t.dim).overflow_hidden().text_ellipsis().whitespace_nowrap().child(sub))))
      .child(h_flex().flex_1().min_w(0).gap(4).flex_wrap().children(chips))
      .child(div().w(40).flex_none().text_size(11.5).text_color(t.dim).text_right().child(age(w.date)))
      .child(div().w(76).h(22).flex_none().flex().items_center().justify_end().when(hovered || confirming, el => el.child(actions)));
  }

  focusSession(a) {
    run("layout.hide", { id: "panel" });
    run("layout.show", { id: "main" });
    run("agent.focus", { terminal: a.address });
  }

  render(cx) {
    // Hidden panels don't render, so this runs when the panel is opened (and while it's open).
    // A timer, not cx.spawn: spawn runs its body at once, still inside render, where cx.notify() throws.
    if (!checking() && !this.loading && !this.queued && !(this.tried > Date.now() - STALE_MS)) {
      this.queued = true;
      cx.timer.after(0, cx => { this.queued = false; this.refresh(cx); });
    }
    const t = theme();
    const repos = this.data?.repos ?? [];
    const shown = this.all ? repos : repos.filter(busy);
    const finished = repos.flatMap(r => r.worktrees.filter(w => w.prune?.finished));
    const confirmClean = this.confirm?.key === "clean";
    const textButton = (id, label, tip, onClick, strong) => h_flex().id(id).h(24).px(8).rounded(5).flex_none().items_center()
      .text_size(12).when(strong, el => el.bg(t.blocked).text_color(t.solid_foreground)).when(!strong, el => el.text_color(t.muted))
      .hover(s => strong ? s : s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip(tip)
      .on_click((_e, cx) => { onClick(cx); cx.notify(); }).child(label);
    const header = h_flex().h(36).px(12).gap(8).flex_none().items_center()
      .child(div().text_size(12.5).font_medium().text_color(t.foreground).child("Worktrees"))
      .when(Boolean(this.data), el => el.child(div().text_size(11.5).text_color(t.dim)
        .child(`${repos.reduce((n, r) => n + r.worktrees.filter(w => !w.primary).length, 0)} in ${repos.filter(r => r.worktrees.length > 1).length} repos`)))
      .child(div().flex_1())
      .when(Boolean(this.data), el => el.child(textButton("wt-all", this.all ? "Hide quiet repos" : `Show all repos (${repos.length})`,
        "Quiet: only the main checkout, with nothing uncommitted or unpushed", () => { this.all = !this.all; })))
      .when(finished.length > 0 || this.cleaning, el => el.child(this.cleaning
        ? textButton("wt-clean", "Cleaning up…", "Running wt-prune", () => {})
        : textButton("wt-clean", confirmClean ? `Remove ${finished.length}?` : `Clean up finished (${finished.length})`,
          finished.map(w => tilde(w.path)).join("\n") + "\nBranches are kept.", cx => this.armed("clean", () => this.cleanUp(cx), cx), confirmClean)))
      .child(h_flex().id("bento-worktrees-refresh").size(22).rounded(5).items_center().justify_center()
        .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .tooltip(this.updated ? `Refresh (updated ${new Date(this.updated).toLocaleTimeString()})` : "Refresh")
        .on_click((_e, cx) => { this.tried = 0; this.refresh(cx); })
        .child(svg(`${ICONS}/refresh.svg`).size(13).when(this.loading, el => el.spin(900))));
    const note = text => div().px(12).py(8).text_size(12).text_color(t.dim).child(text);
    const body = v_flex().id("bento-worktrees-list").flex_1().min_h(0).px(4).pb(8).gap(1).overflow_y_scrollbar().mode("hover");
    const page = content => v_flex().size_full().child(header).child(body.children(content));
    if (this.error && !this.data) return page([note(`Couldn't load: ${this.error}`)]);
    if (!this.data) return page([note("Loading… (checking every repo and its PRs takes a few seconds)")]);

    const cwd = new Map(panes().map(p => [p.pane, p.cwd]));
    const ags = agents().filter(a => cwd.get(a.pane));
    const sessionsIn = path => ags.filter(a => { const c = cwd.get(a.pane); return c === path || c.startsWith(path + "/"); });
    const rows = [];
    for (const repo of shown) {
      rows.push(h_flex().mt(8).h(24).px(10).gap(6).flex_none().items_center().text_size(11.5)
        .child(div().font_medium().text_color(t.muted).child(repo.repo)));
      for (const w of repo.worktrees) rows.push(this.row(t, repo, w, sessionsIn(w.path)));
    }
    for (const o of this.data.orphans ?? []) rows.push(note(`Orphan: ${tilde(o.path)} (its repo no longer tracks it; git worktree repair or delete)`));
    if (this.error) rows.push(note(`Last refresh failed: ${this.error}`));
    return page(rows);
  }
}
