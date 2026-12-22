// New session: a prompt box that starts an agent (Claude Code by default) with it as the first message,
// in a chosen folder (~/repos/home by default), as a new tab of the home space, without leaving the tab in view.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea, InputState, Input, Popup } from "gpui-base";
import * as fs from "fs/promises";
import { closeOverlay, focused, home, knownAgents, notify, panes, pickFolder, props, run, setShared, shared, spaces } from "herdr";
import { ICONS, appIcon, projectRoot, where } from "./util.js";

const CLAUDE = { key: "claude", name: "Claude Code", run: ["claude"], installed: true };

const RECENT = 5;

export const launchFolder = () => `${home()}/repos/home`;

/** @param {string} task */
export function startSession(task, argv = CLAUDE.run, folder = launchFolder(), name = undefined) {
  // Every session goes in the home space; its `folder` is where it was made.
  const space = spaces().find(s => !s.machine && s.folder === launchFolder()) ?? spaces().find(s => !s.machine && s.name === "home");
  const args = { argv, ...(task ? { task } : {}), focus: false, ...(name ? { name } : {}) };
  try {
    if (space) run("tab.new", { ...args, space: space.id, folder });
    else run("space.new", { ...args, folder, machine: "" });
    return true;
  } catch (e) {
    notify({ title: "Couldn't start the session", body: String(e?.message ?? e), level: "error" });
    return false;
  }
}

// The repo a branch can be made in: the folder's ~/repos/<org>/<repo> (a worktree folder already has its branch).
export function branchRepo(folder, agentKey) {
  if (agentKey !== CLAUDE.key) return null;
  const root = projectRoot(folder), h = home();
  const m = root?.startsWith(`${h}/repos/`) && root.match(/\/repos\/([^/]+)\/([^/]+)$/);
  if (!m || m[1] === "home") return null;
  return { rel: `${m[1]}/${m[2]}`, path: `${h}/repos/${m[1]}/${m[2]}` };
}

// Starts `task` with `argv` in `folder`, or in a worktree of its repo on `branch` (Claude Code only).
// The worktree hook can't reuse an existing folder, so an existing worktree is opened directly.
export async function launch({ task, argv, agentKey, folder, branch, name }) {
  const repo = branch ? branchRepo(folder, agentKey) : null;
  if (!repo) return startSession(task, argv, folder, name);
  const dir = `${home()}/worktrees/${repo.rel}/${branch.replaceAll("/", "-")}`;
  if (await fs.exists(dir).catch(() => false)) return startSession(task, argv, dir, name);
  return startSession(task, [...argv, "--worktree", branch], repo.path, name);
}

// Saved sessions, started from the Automations panel: [{id, name, task, agent: {key, name, run}, folder, branch, ran}].
export const AUTOMATIONS = "bento-inbox.automations";
export const automations = () => shared(AUTOMATIONS) ?? [];

export class NewSession {
  init(cx) {
    // A fixed-size dialog: the textarea fills what's left and scrolls past that.
    this.input = TextareaState.new({ placeholder: "What should the agent work on?" });
    // Automation mode (props.automation: an id, or "new"): edits a saved session instead of starting one.
    const id = props()?.automation;
    this.saved = id ? automations().find(a => a.id === id) ?? { id: `a${Date.now()}` } : null;
    if (this.saved) {
      this.name = InputState.new({ placeholder: "Name" });
      if (this.saved.name) this.name.set_value(this.saved.name);
      this.name.on("change", (_e, cx) => cx.notify());
    }
    const text = this.saved?.task ?? props()?.text;
    if (text) this.input.set_value(text);
    // Enter and shift-enter add a newline; ctrl-enter (`secondary`) starts.
    this.input.on("submit", e => { if (e?.secondary) this.submit(); });
    this.input.focus();
    cx.timer.after(300, () => this.input.focus());
    // Herdr's startable agents (programs.json entries with `run`); the last one picked is remembered.
    this.agents = [CLAUDE];
    this.agentKey = this.saved?.agent?.key ?? localStorage.getItem("session.agent") ?? CLAUDE.key;
    this.agentsOpen = false;
    // Folder: home, the session in view's folder, recent picks, or Browse…
    this.recent = JSON.parse(localStorage.getItem("session.folders") ?? "[]");
    const f = focused();
    this.here = spaces().find(s => s.id === f?.space)?.machine ? null : (f?.cwd ?? panes().find(p => p.focused)?.cwd ?? null);
    this.folder = this.saved?.folder ?? props()?.folder ?? launchFolder();
    this.foldersOpen = false;
    // Optional branch (Claude Code only): starts the session in ~/worktrees/<org>/<repo>/<branch> via `claude --worktree`.
    this.branch = InputState.new({ placeholder: "New branch (optional)" });
    if (this.saved?.branch) this.branch.set_value(this.saved.branch);
    this.branch.on("change", (_e, cx) => cx.notify());
    cx.spawn(async cx => {
      try {
        const known = await knownAgents();
        if (known.length) this.agents = [...known].sort((a, b) => (b.key === "claude") - (a.key === "claude") || b.installed - a.installed);
      } catch {}
      cx.notify();
    });
  }

  agent() {
    const a = this.agents.find(a => a.key === this.agentKey && a.installed);
    return a ?? this.agents.find(a => a.key === CLAUDE.key) ?? CLAUDE;
  }

  pick(a, cx) {
    this.agentKey = a.key;
    if (!this.saved) localStorage.setItem("session.agent", a.key);
    this.agentsOpen = false;
    this.input.focus();
    cx.notify();
  }

  // A borderless chip that opens a list.
  chip(t, id, icon, label, open, toggle) {
    return h_flex().id(id).h(28).px(8).gap(6).items_center().rounded(6).cursor_pointer().min_w(0)
      .text_size(12.5).text_color(t.muted).when(open, el => el.bg(t.hover).text_color(t.foreground))
      .hover(s => s.bg(t.hover).text_color(t.foreground)).on_click(toggle)
      .child(icon).child(div().min_w(0).truncate().child(label))
      .child(svg(`${ICONS}/chevron-down.svg`).size(12).flex_none().text_color(t.dim));
  }

  picker(t) {
    const current = this.agent();
    const trigger = this.chip(t, "bento-session-agent", appIcon(current, 14, t), current.name, this.agentsOpen,
      (_e, cx) => { this.agentsOpen = !this.agentsOpen; this.foldersOpen = false; cx.notify(); });
    const option = a => h_flex().id(`bento-session-agent-${a.key}`).h(30).px(9).gap(10).items_center().rounded(6).flex_none()
      .text_size(12.5).text_color(a.installed ? t.foreground : t.dim)
      .when(a.key === current.key, el => el.bg(t.selected))
      .when(a.installed, el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => this.pick(a, cx)))
      .child(appIcon(a, 14, t)).child(div().flex_1().child(a.name))
      .when(!a.installed, el => el.child(div().text_size(11).text_color(t.dim).child("not installed")));
    const list = v_flex().id("bento-session-agents").w(260).max_h(240).overflow_y_scroll().p(4).gap(1).rounded(8)
      .border_1().border_color(t.border).bg(t.popover).shadow_lg()
      .on_mouse_down_out((_e, cx) => { this.agentsOpen = false; cx.notify(); })
      .children(this.agents.map(option));
    return Popup.new("bento-session-agent-popup", trigger).anchor("bottom_left")
      .when(this.agentsOpen, el => el.content(list));
  }

  folders() {
    const seen = new Set();
    const add = (path, label) => path && !seen.has(path) && seen.add(path) ? [{ path, label }] : [];
    return [
      ...add(launchFolder(), "Default"),
      ...add(this.here, "This session's folder"),
      ...this.recent.flatMap(p => add(p, "Recent")),
      ...add(this.folder, "Chosen"),
    ];
  }

  chooseFolder(path, cx) {
    this.folder = path;
    this.foldersOpen = false;
    this.input.focus();
    cx.notify();
  }

  folderPicker(t) {
    const trigger = this.chip(t, "bento-session-folder", svg(`${ICONS}/folder.svg`).size(14).flex_none(), where(this.folder), this.foldersOpen,
      (_e, cx) => { this.foldersOpen = !this.foldersOpen; this.agentsOpen = false; cx.notify(); }).tooltip(this.folder);
    const row = (id, main, sub, hint, on, click) => h_flex().id(id).py(5).px(9).gap(10).items_center().rounded(6).flex_none()
      .text_size(12.5).cursor_pointer().hover(s => s.bg(t.hover)).when(on, el => el.bg(t.selected)).on_click(click)
      .child(v_flex().flex_1().min_w(0).child(div().truncate().child(main))
        .when(Boolean(sub), el => el.child(div().truncate().text_size(11).text_color(t.dim).child(sub))))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(hint));
    const list = v_flex().id("bento-session-folders").w(400).max_h(240).overflow_y_scroll().p(4).gap(1).rounded(8)
      .border_1().border_color(t.border).bg(t.popover).shadow_lg()
      .on_mouse_down_out((_e, cx) => { this.foldersOpen = false; cx.notify(); })
      .children(this.folders().map((f, i) => row(`bento-session-folder-${i}`, where(f.path), f.path.replace(home(), "~"), f.label, f.path === this.folder,
        (_e, cx) => this.chooseFolder(f.path, cx))))
      .child(row("bento-session-folder-browse", "Browse…", null, "", false, (_e, cx) => {
        this.foldersOpen = false;
        cx.notify();
        cx.spawn(async cx => {
          const path = await pickFolder({ prompt: "Choose" }).catch(() => null);
          if (path) this.chooseFolder(path, cx);
        });
      }));
    return Popup.new("bento-session-folder-popup", trigger).anchor("bottom_left")
      .when(this.foldersOpen, el => el.content(list));
  }

  branchRepo() {
    return branchRepo(this.folder, this.agent().key);
  }

  branchError() {
    const b = this.branch.value().trim();
    if (!b) return null;
    if (b.length > 64) return "64 characters max";
    if (!/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(b) || b.includes("..") || /^[-.]|\.lock$|\.$/.test(b)) return "Not a valid branch name";
    return null;
  }

  submit() {
    const task = this.input.value().trim();
    // ctrl-enter can arrive both as the textarea's submit and as a key event: start once.
    // An empty prompt starts the agent with no first message; a saved session needs one.
    if ((!task && this.saved) || this.started || this.branchError()) return;
    this.started = true;
    const folder = this.folder;
    if (folder !== launchFolder())
      localStorage.setItem("session.folders", JSON.stringify([folder, ...this.recent.filter(p => p !== folder)].slice(0, RECENT)));
    const overlay = props().overlay;
    const a = this.agent(), branch = this.branchRepo() ? this.branch.value().trim() : "";
    if (this.saved) {
      const name = this.name.value().trim() || task.split("\n")[0].slice(0, 40);
      const entry = { ...this.saved, name, task, agent: { key: a.key, name: a.name, run: a.run }, folder, branch };
      const list = automations();
      setShared(AUTOMATIONS, list.some(x => x.id === entry.id) ? list.map(x => x.id === entry.id ? entry : x) : [...list, entry]);
      return closeOverlay(overlay);
    }
    // Close only after starting: closing ends this copy, and with it any pending callback.
    launch({ task: task || undefined, argv: a.run, agentKey: a.key, folder, branch }).finally(() => closeOverlay(overlay));
  }

  key(e, cx) {
    if (e.key === "escape" && (this.agentsOpen || this.foldersOpen)) { this.agentsOpen = this.foldersOpen = false; cx.notify(); cx.stop_propagation(); }
    else if (e.key === "escape") { closeOverlay(props().overlay); cx.stop_propagation(); }
    else if (e.key === "enter" && (e.modifiers?.control || e.modifiers?.platform)) { this.submit(); cx.stop_propagation(); }
  }

  branchField(t) {
    const error = this.branchError();
    return h_flex().id("bento-session-branch").w(190).flex_shrink(1).min_w(110).h(28).ml(4).px(8).gap(6).items_center().rounded(6)
      .border_1().border_color(error ? t.blocked : t.border).cursor_text()
      .tooltip(error ?? `Start in a new worktree of ${this.branchRepo().rel} on this branch (or the existing one)`)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(svg(`${ICONS}/git-branch.svg`).size(13).flex_none().text_color(t.dim))
      .child(Input.new(this.branch).flex_1().min_w(0).h_full().text_size(12.5).text_color(t.foreground));
  }

  render(t) {
    return v_flex().id("bento-session").size_full().bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => this.key(e, cx))
      .when(Boolean(this.saved), el => el.child(h_flex().px(18).pt(14).pb(2).flex_none()
        .child(Input.new(this.name).flex_1().text_size(14).font_medium().text_color(t.foreground))))
      .child(Textarea.new(this.input).w_full().flex_1().min_h(0).px(18).pt(16).pb(8).bg(t.popover).text_size(13.5))
      .child(h_flex().px(10).pb(10).gap(2).items_center()
        .child(div().flex_none().child(this.picker(t)))
        .child(div().min_w(0).flex_shrink(1).child(this.folderPicker(t)))
        .when(Boolean(this.branchRepo()), el => el.child(this.branchField(t)))
        .child(div().flex_1())
        .child(h_flex().id("bento-session-start").h(30).px(12).gap(8).flex_none().items_center().rounded(7)
          .bg(t.solid).text_color(t.solid_foreground).text_size(12.5).font_medium().cursor_pointer()
          .hover(s => s.opacity(0.88)).on_click(() => this.submit())
          .child(this.saved ? "Save" : "Start").child(div().text_size(11.5).opacity(0.6).child("Ctrl+↵"))));
  }
}
