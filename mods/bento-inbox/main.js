// Bento's Inbox: pinned agents, then agents in attention order (needs you, working, idle), with settled tabs folded at the bottom.
// Parts (props.part): "inbox" the list (the whole sidebar body),
// "keys" an invisible always-shown copy that takes this layout's key commands, "cleanup" the Clean up dialog,
// "session" the New session prompt.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, Popup } from "gpui-base";
import * as fs from "fs/promises";
import { agents, checking, closeOverlay, exec, focused, home, layout, nextCommand, openOverlay, panes, props, run, setAgentOrder, setShared, shared, spaces, theme, window } from "herdr";
import { ICONS, agentName, where, appIcon, button, iconButton, mark, openInZed } from "./util.js";
import { CleanUp, closeStale } from "./cleanup.js";
import { NewSession } from "./session.js";
import { Automations } from "./automations.js";
import { sleep, sleepers, wakeUnsettled } from "./sleep.js";
import { cancel, pending, start, startNext } from "./pending.js";


const PR_TTL = 5 * 60 * 1000;

const SECTIONS = [
  { id: "needs", label: "Needs you", color: "blocked" },
  { id: "working", label: "Working", color: "working" },
  { id: "idle", label: "Idle", color: "muted" },
];
const sectionOf = status => status === "blocked" || status === "done" ? "needs" : status === "working" ? "working" : "idle";
const rank = { blocked: 0, done: 1, working: 2, idle: 3 };

// Snoozes (terminal address -> wake time in ms, 09:00 local) and pin order live in shared state, not localStorage:
// localStorage is per mod *and props*, so the keys copy (next/prev) wouldn't see what the Inbox copy saved.
const SNOOZES = "bento-inbox.snoozes", PINS = "bento-inbox.pins";
// The open switcher: { at: index into switchList(), overlay: its id, alive: its last heartbeat }.
const SWITCH = "bento-inbox.switch";
// Background sessions other mods want settled when they finish: [{ name (the tab's), file, at }].
const AUTO_SETTLE = "bento-prs.settle", AUTO_SETTLE_MS = 3600000;
// Agents whose snooze ran out (terminal address -> when), kept under Needs you until opened.
const WOKEN = "bento-inbox.woken";
const loadSnoozes = () => ({ ...(shared(SNOOZES) ?? {}) });
const saveSnoozes = map => setShared(SNOOZES, map);
const loadPins = () => [...(shared(PINS) ?? [])];
const savePins = list => setShared(PINS, list);
// One-time move of what the Inbox copy had saved in its own localStorage.
function migrateStorage() {
  const old = (key, empty) => { try { return JSON.parse(localStorage.getItem(key) ?? empty); } catch { return JSON.parse(empty); } };
  if (shared(SNOOZES) == null) setShared(SNOOZES, old("snoozes", "{}") ?? {});
  if (shared(PINS) == null) setShared(PINS, old("pins", "[]") ?? []);
  localStorage.removeItem("snoozes");
  localStorage.removeItem("pins");
}
function morning(days, ok) {
  const d = new Date();
  d.setHours(9, 0, 0, 0);
  do d.setDate(d.getDate() + 1); while (--days > 0 || !ok(d.getDay()));
  return d.getTime();
}
const SNOOZE_OPTIONS = [
  { id: "day", label: "1 day", when: () => morning(1, day => day !== 0 && day !== 6) },  // next working day
  { id: "week", label: "1 week", when: () => morning(1, day => day === 1) },             // next Monday
];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const wakeLabel = ms => { const d = new Date(ms); return `${DAYS[d.getDay()]} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

// Goes to an agent, closing the PRs panel if it covers the terminals (switching tabs closes it too,
// but not clicking the agent already in view).
function focusAgent(a) {
  const panel = findNode(layout(), "panel");
  if (panel && !panel.hidden) { run("layout.hide", { id: "panel" }); run("layout.show", { id: "main" }); }
  // A sleeping session has no agent to focus: show its pane and unsettle the tab, which resumes it.
  if (a.sleeping) { run("tab.unsettle", { id: a.tab }); run("pane.focus", { terminal: a.address }); return; }
  run("agent.focus", { terminal: a.address });
}

// Zen: hides the sidebar, top bar and status bar so the tab gets the whole window; again brings back what it hid.
// Splits stay as they are (pane.zoom, ctrl-shift-z, is the one-pane view).
const ZEN = ["sidebar", "tabs", "work-bottom"];
function zen() {
  const hid = shared("bento-inbox.zen");
  if (hid) {
    for (const id of hid) run("layout.show", { id });
    setShared("bento-inbox.zen", null);
    return;
  }
  const root = layout();
  const shown = ZEN.filter(id => findNode(root, id) && !findNode(root, id).hidden);
  setShared("bento-inbox.zen", shown);
  for (const id of shown) run("layout.hide", { id });
}

// Settle or unsettle the tab of the agent in view. A shown tab is never settled for long (showing brings it back),
// so this nearly always settles; Herdr then shows another tab of that space.
function settleInView() {
  const f = focused();
  const tabId = f?.agent ? agents().find(a => a.address === f.agent)?.tab ?? f.tab : f?.tab;
  const tab = spaces().flatMap(s => s.tabs).find(t => t.id === tabId);
  if (tab?.settled) run("tab.unsettle", { id: tab.id });
  else if (tab) settle(tab.id);
}

// The focused pane's folder, if it is on this computer.

function focusedFolder() {
  const f = focused();
  if (spaces().find(s => s.id === f?.space)?.machine) return null;
  return f?.cwd ?? panes().find(p => p.focused)?.cwd ?? null;
}

// An agent's folder, if it is on this computer.
function agentFolder(a) {
  if (spaces().find(s => s.id === a.space)?.machine) return null;
  return a.sleeping?.cwd ?? panes().find(p => p.pane === a.pane)?.cwd ?? null;
}

// Settling unpins and puts its idle Claude Code sessions to sleep (see sleep.js).
function settle(tabId) {
  const mine = agents().filter(a => a.tab === tabId);
  for (const a of mine) if (a.pinned) run("terminal.pin", { terminal: a.address, pinned: false });
  run("tab.settle", { id: tabId });
  const tab = spaces().flatMap(s => s.tabs).find(t => t.id === tabId);
  for (const a of mine) sleep(a, agentName(a, tab));
}

// Settles each once its file is written and its agent is done, unless its tab is in view. Forgotten after an hour.
async function settleFinished() {
  const finished = new Set();
  for (const e of shared(AUTO_SETTLE) ?? []) {
    if (Date.now() - e.at > AUTO_SETTLE_MS) { finished.add(e.file); continue; }
    if (!await fs.exists(e.file)) continue;
    const tab = spaces().flatMap(s => s.tabs).find(t => t.name === e.name && !t.settled && ["done", "idle"].includes(t.status));
    if (!tab) continue;
    finished.add(e.file);
    if (focused()?.tab !== tab.id) settle(tab.id);
  }
  if (finished.size) setShared(AUTO_SETTLE, (shared(AUTO_SETTLE) ?? []).filter(e => !finished.has(e.file)));
}

function age(ms) {
  if (ms == null) return "";
  const minutes = Math.floor((Date.now() - ms) / 60000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

export default class BentInbox extends View {
  // Looks up each local agent's branch PR; Herdr keeps panes' folders and branches live.
  refreshPrs(cx) {
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async cx => {
      const seen = new Map();
      for (const a of agents()) {
        const pane = !spaces().find(s => s.id === a.space)?.machine && panes().find(p => p.pane === a.pane);
        if (pane?.cwd) seen.set(pane.cwd, pane.branch);
      }
      let changed = false;
      for (const [folder, branch] of seen) if (await this.refreshPr(folder, branch)) changed = true;
      this.refreshing = false;
      if (changed) cx.notify();
    });
  }

  refreshPending(cx) {
    cx.spawn(async cx => {
      const list = await pending().catch(() => this.pending);
      if (JSON.stringify(list) === JSON.stringify(this.pending)) return;
      this.pending = list;
      cx.notify();
    });
  }

  // Next/previous agent in Inbox order, skipping settled ones (focusing one would unsettle it).
  // With the sidebar shown, goes straight to the next agent; with it hidden, opens the switcher (or moves its pick).
  step(by) {
    const list = this.switchList().map(e => e.a);
    if (!list.length) return;
    const pick = shared(SWITCH);
    // Open (its heartbeat is fresh): move the pick. A switcher closed by a click beside it stops beating.
    if (pick?.overlay && Date.now() - (pick.alive ?? 0) < 2000) return setShared(SWITCH, { ...pick, at: (pick.at + by + list.length) % list.length });
    const at = list.findIndex(a => a.focused);
    const next = at < 0 ? (by > 0 ? 0 : list.length - 1) : (at + by + list.length) % list.length;
    if (!findNode(layout(), "sidebar")?.hidden) return focusAgent(list[next]);
    setShared(SWITCH, { at: next, overlay: null, alive: Date.now() });
    const overlay = openOverlay({ mod: "bento-inbox", kind: "dialog", width: 440, props: { part: "switcher" } });
    setShared(SWITCH, { at: next, overlay, alive: Date.now() });
  }

  // The agents ctrl-tab goes through, in Inbox order: pinned, then needs you, working, idle.
  switchList() {
    const { pinned, groups } = this.model();
    return [...pinned, ...groups.flatMap(g => g.members)];
  }

  // The switcher dialog: the Inbox's rows; ctrl-tab / arrows move, releasing ctrl or Enter switches, Escape cancels.
  switcher(t) {
    const { pinned, groups } = this.model();
    const pick = shared(SWITCH);
    const at = pick?.at ?? 0;
    const end = () => { const id = shared(SWITCH)?.overlay ?? props().overlay; setShared(SWITCH, null); closeOverlay(id); };
    const go = () => {
      if (this.gone) return;
      this.gone = true;
      const e = this.switchList()[shared(SWITCH)?.at ?? 0];
      end();
      if (e) focusAgent(e.a);
    };
    const move = by => {
      const n = this.switchList().length;
      if (n) setShared(SWITCH, { ...shared(SWITCH), at: ((shared(SWITCH)?.at ?? 0) + by + n) % n });
    };
    const rows = [];
    let i = 0;
    const add = e => { const n = i++; rows.push(this.row(t, e, false, { selected: n === at, pick: () => { setShared(SWITCH, { ...shared(SWITCH), at: n }); go(); } })); };
    if (pinned.length) { rows.push(this.header(t, "sw-pinned", "Pinned", t.foreground, pinned.length, true, null)); pinned.forEach(add); }
    for (const g of groups) {
      if (!g.members.length) continue;
      rows.push(this.header(t, `sw-${g.id}`, g.label, t[g.color] ?? t.dim, g.members.length, true, null));
      g.members.forEach(add);
    }
    if (!i) rows.push(div().p(10).text_size(12).text_color(t.dim).child("No agents running."));
    return v_flex().id("bento-switcher").track_focus(this.handle).w_full().max_h(560).p(6).pt(0).bg(t.background)
      .overflow_y_scrollbar()
      .on_modifiers_changed(e => { if (!e.modifiers.control) go(); })
      .on_key_down(e => {
        if (e.key === "enter") go();
        else if (e.key === "escape") end();
        else if (e.key === "down" || (e.key === "tab" && !e.modifiers?.control && !e.modifiers?.shift)) move(1);
        else if (e.key === "up" || (e.key === "tab" && !e.modifiers?.control && e.modifiers?.shift)) move(-1);
      })
      .children(rows);
  }

  // The PR for a folder's current branch, looked up again when the branch changes or after PR_TTL.
  async refreshPr(folder, branch) {
    const old = this.prs.get(folder);
    if (old && old.branch === branch && Date.now() - old.at < PR_TTL) return false;
    let pr = null;
    if (branch && !["HEAD", "master", "main"].includes(branch)) {
      const r = await exec("gh", ["pr", "view", "--json", "number,url,state,isDraft,title,headRepository"], { cwd: folder, timeout: 20000 }).catch(() => null);
      try { if (r?.code === 0) pr = JSON.parse(r.stdout); } catch {}
    }
    this.prs.set(folder, { branch, pr, at: Date.now() });
    return old?.pr?.url !== pr?.url || old?.pr?.state !== pr?.state || old?.pr?.isDraft !== pr?.isDraft;
  }

  // The row's second line: its branch's PR (a link), else where it is.
  location(t, a) {
    const folder = agentFolder(a);
    const pr = folder && this.prs.get(folder)?.pr;
    const text = div().truncate().text_size(11.5).text_color(t.dim);
    if (!pr) return text.child(folder ? where(folder) : a.space_name);
    const state = pr.state === "MERGED" ? "merged" : pr.state === "CLOSED" ? "closed" : pr.isDraft ? "draft" : null;
    const repo = pr.url.split("/")[4];
    return h_flex().min_w(0).gap(4).items_center()
      .child(div().id(`bento-pr-${a.address}`).truncate().text_size(11.5).text_color(t.accent).cursor_pointer()
        .hover(s => s.underline()).tooltip(`${pr.title}\n${pr.url}\n${folder}`)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); exec("xdg-open", [pr.url]); })
        .child(`${repo}#${pr.number}`))
      .when(Boolean(state), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(state)));
  }

  init(_props, cx) {
    this.part = props()?.part ?? "inbox";
    this.hovered = null;
    // Settled starts collapsed every time (not remembered).
    this.settledOpen = false;
    localStorage.removeItem("settled.open");
    this.idleOpen = localStorage.getItem("idle.open") !== "false";
    if (this.part === "cleanup") {
      this.cleanup = new CleanUp();
      if (!checking()) this.cleanup.init(cx);
    }
    if (this.part === "session") {
      this.session = new NewSession();
      if (!checking()) this.session.init(cx);
    }
    if (this.part === "automations") {
      this.automations = new Automations();
      if (!checking()) this.automations.init(cx);
    }
    if (this.part === "switcher") {
      this.handle = cx.focus_handle();
      if (!checking()) {
        this.handle.focus();
        cx.timer.every(700, () => { const p = shared(SWITCH); if (p && !this.gone) setShared(SWITCH, { ...p, alive: Date.now() }); });
      }
    }
    this.prs = new Map();
    this.pending = [];
    if (this.part === "inbox" && !checking()) {
      migrateStorage();
      this.refreshPrs(cx);
      cx.timer.every(5000, cx => this.refreshPrs(cx));
      this.refreshPending(cx);
      cx.timer.every(2000, cx => this.refreshPending(cx));
      cx.timer.every(2000, () => { if (!this.waking) { this.waking = true; wakeUnsettled().finally(() => { this.waking = false; }); } });
    }
    if (this.part === "keys" && !checking()) {
      cx.timer.after(30000, () => closeStale());
      cx.timer.every(600000, () => closeStale());
      cx.timer.every(2000, () => {
        if (this.launching) return;
        this.launching = true;
        startNext().catch(e => console.error("bento-inbox pending", e)).finally(() => { this.launching = false; });
      });
      cx.timer.every(2000, () => { if (!this.settling) { this.settling = true; settleFinished().catch(() => {}).finally(() => { this.settling = false; }); } });
      cx.spawn(async cx => {
        for (;;) {
          const command = await nextCommand();
          if (command === "settle") settleInView();
          else if (command === "zen") zen();
          else if (command === "next" || command === "prev") this.step(command === "next" ? 1 : -1);
          else if (command === "cleanup") this.openCleanup();
          else if (command === "session") openOverlay({ mod: "bento-inbox", kind: "dialog", width: 600, height: 300, props: { part: "session" } });
          else if (command === "zed") cx.spawn(async () => openInZed(focusedFolder()));
          cx.notify();
        }
      });
    }
    if (this.part === "inbox" && !checking()) {
      // Ages only; status changes re-render on their own.
      cx.timer.every(60000, cx => { if (window()?.visible) cx.notify(); });
    }
  }

  // Again: a fresh scan, in place of the open one.
  openCleanup() {
    if (this.cleanupId) closeOverlay(this.cleanupId);
    this.cleanupId = openOverlay({ mod: "bento-inbox", kind: "dialog", width: 460, props: { part: "cleanup" } });
  }

  // Pin order, newest first, kept here; the pins themselves are Herdr's (terminal.pin), so they last as long as the
  // terminal and show in every list. A pin made anywhere else goes on top too.
  pinOrder(pinned) {
    const saved = loadPins();
    const live = new Set(pinned.map(e => e.a.address));
    const order = [...pinned.map(e => e.a.address).filter(x => !saved.includes(x)), ...saved.filter(x => live.has(x))];
    if (order.join("\n") !== saved.join("\n")) savePins(order);
    return order;
  }

  pin(address, on) {
    if (on) {
      savePins([address, ...loadPins().filter(x => x !== address)]);
    }
    run("terminal.pin", { terminal: address, pinned: on });
  }

  // Top-level agents in display order, grouped. Helpers without a pane stay with their parent in the shipped list.
  model() {
    const tabs = new Map(spaces().flatMap(s => s.tabs.map(tab => [tab.id, tab])));
    const paneIds = new Set(panes().map(p => p.pane));
    const list = agents().filter(a => a.pane && paneIds.has(a.pane)).map(a => ({ a, tab: tabs.get(a.tab) }));
    const order = (x, y) => (rank[x.a.status] - rank[y.a.status])
      || ((y.a.since ?? 0) - (x.a.since ?? 0)) || (y.a.seq - x.a.seq);
    // A snooze ends at its time, when the agent needs you, or when it is pinned, settled or gone.
    const snoozes = loadSnoozes(), woken = { ...(shared(WOKEN) ?? {}) }, now = Date.now();
    let changed = false, rewoken = false;
    const byAddress = new Map(list.map(e => [e.a.address, e]));
    for (const [address, at] of Object.entries(snoozes)) {
      const e = byAddress.get(address);
      if ((e || list.length) && (!e || at <= now || e.a.pinned || e.tab?.settled || e.a.status === "blocked" || e.a.status === "done")) {
        if (e && at <= now) { woken[address] = now; rewoken = true; }
        delete snoozes[address];
        changed = true;
      }
    }
    // Opening it, or anything that moves it elsewhere, ends that.
    for (const address of Object.keys(woken)) {
      const e = byAddress.get(address);
      if ((e || list.length) && (!e || e.a.focused || e.a.pinned || e.tab?.settled || e.a.status !== "idle" || snoozes[address])) {
        delete woken[address];
        rewoken = true;
      }
    }
    if (rewoken) setShared(WOKEN, woken);
    if (changed) saveSnoozes(snoozes);
    const live = list.filter(e => !e.tab?.settled && !e.a.pinned && !snoozes[e.a.address]);
    const pinned = list.filter(e => !e.tab?.settled && e.a.pinned);
    const snoozed = list.filter(e => snoozes[e.a.address]).map(e => ({ ...e, wake: snoozes[e.a.address] }))
      .sort((x, y) => x.wake - y.wake);
    // With no agents listed yet (starting up), keep the saved order as it is.
    if (pinned.length || list.length) {
      const at = this.pinOrder(pinned);
      pinned.sort((x, y) => at.indexOf(x.a.address) - at.indexOf(y.a.address));
    }
    const groups = SECTIONS.map(s => ({ ...s, members: live.filter(e => (woken[e.a.address] ? "needs" : sectionOf(e.a.status)) === s.id)
      .map(e => ({ ...e, woke: Boolean(woken[e.a.address]) })).sort(order) }));
    const settled = [...list.filter(e => e.tab?.settled), ...sleepers()]
      .sort((x, y) => (y.tab.settled_at ?? 0) - (x.tab.settled_at ?? 0));
    return { pinned, groups, snoozed, settled };
  }

  snooze(address, at) {
    const map = loadSnoozes();
    if (at) map[address] = at; else delete map[address];
    saveSnoozes(map);
  }

  // The header's space picker: switch, rename or close a space, or make a new one (the sidebar has no Spaces list).
  spaceMenu(t) {
    const open = this.spaceOpen;
    const list = spaces();
    const current = list.find(s => s.active);
    const close = cx => { this.spaceOpen = false; cx.notify(); };
    const trigger = h_flex().id("bento-space").h(24).min_w(0).px(6).gap(4).rounded(6).items_center().cursor_pointer()
      .text_size(12).font_medium().text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .tooltip("Spaces")
      .on_click((_e, cx) => { this.spaceOpen = !open; cx.notify(); })
      .child(div().truncate().child(current?.name ?? "Inbox"))
      .child(svg(`${ICONS}/chevron-down.svg`).size(12).flex_none());
    const action = (id, icon, tip, fn) => iconButton(t, id, icon, tip, cx => { fn(); close(cx); });
    const row = sp => h_flex().id(`bento-space-${sp.id}`).h(28).pl(6).pr(4).gap(8).items_center().rounded(6).cursor_pointer()
      .text_size(12.5).hover(s => s.bg(t.hover))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { run("space.select", { id: sp.id }); close(cx); })
      .child(div().size(13).flex_none().when(sp.active, el => el.child(svg(`${ICONS}/check.svg`).size(13).text_color(t.accent))))
      .child(div().flex_1().min_w(0).truncate().child(sp.name))
      .child(action(`bento-space-rename-${sp.id}`, "pencil", "Rename", () => run("space.rename", { id: sp.id })))
      .child(action(`bento-space-close-${sp.id}`, "x", "Close space", () => run("space.close", { id: sp.id })));
    const add = h_flex().id("bento-space-new").h(28).pl(6).gap(8).items_center().rounded(6).cursor_pointer()
      .text_size(12.5).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { run("space.new", {}); close(cx); })
      .child(svg(`${ICONS}/plus.svg`).size(13).flex_none()).child("New space");
    const menu = v_flex().id("bento-space-menu").w(220).p(4).gap(1).rounded(8).border_1().border_color(t.border)
      .bg(t.popover).shadow_lg().text_color(t.foreground)
      .on_mouse_down_out((_e, cx) => close(cx))
      .children(list.map(row))
      .child(div().h(1).mx(4).my(3).bg(t.border))
      .child(add);
    return Popup.new("bento-space-popup", trigger).anchor("top_left").when(open, el => el.content(menu));
  }

  // The clock's menu: 1 day (next working day) or 1 week (next Monday), at 09:00.
  snoozeButton(t, a) {
    const open = this.snoozeMenu === a.address;
    const trigger = iconButton(t, `bento-snooze-${a.address}`, "alarm-clock", "Snooze", () => { this.snoozeMenu = open ? null : a.address; });
    const option = o => h_flex().id(`bento-snooze-${o.id}-${a.address}`).h(28).px(8).gap(10).items_center().rounded(6).cursor_pointer()
      .text_size(12.5).hover(s => s.bg(t.hover))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); this.snooze(a.address, o.when()); this.snoozeMenu = null; this.hovered = null; cx.notify(); })
      .child(div().flex_1().child(o.label)).child(div().text_size(11).text_color(t.dim).child(wakeLabel(o.when())));
    const menu = v_flex().id(`bento-snooze-menu-${a.address}`).w(180).p(4).gap(1).rounded(8).border_1().border_color(t.border)
      .bg(t.popover).shadow_lg().text_color(t.foreground)
      .on_mouse_down_out((_e, cx) => { this.snoozeMenu = null; cx.notify(); })
      .children(SNOOZE_OPTIONS.map(option));
    return Popup.new(`bento-snooze-popup-${a.address}`, trigger).anchor("top_right").when(open, el => el.content(menu));
  }

  header(t, id, label, color, count, open, onToggle) {
    return h_flex().id(`bento-section-${id}`).mt(6).h(24).px(8).gap(6).flex_none().items_center().rounded(6)
      .text_size(11.5).text_color(color)
      .child(div().font_medium().child(label))
      .child(div().text_color(t.dim).child(String(count)))
      .child(div().flex_1())
      .when(Boolean(onToggle), el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click(onToggle)
        .child(svg(`${ICONS}/chevron-${open ? "down" : "right"}.svg`).size(12).text_color(t.dim)));
  }

  row(t, { a, tab, wake, woke }, settled, pick) {
    const hovered = !pick && (this.hovered === a.address || this.snoozeMenu === a.address);
    const name = agentName(a, tab);
    const done = fn => cx => { this.hovered = null; fn(cx); };
    const controls = !hovered ? null
      : settled ? [button(t, `bento-unsettle-${a.address}`, "Unsettle", "Bring this tab back", done(() => run("tab.unsettle", { id: a.tab })))]
      : wake ? [iconButton(t, `bento-wake-${a.address}`, "alarm-clock-off", "Wake now", done(() => this.snooze(a.address, null)))]
      : [
        agentFolder(a) ? iconButton(t, `bento-zed-${a.address}`, "zed", "Open its repo in Zed", done(cx => cx.spawn(async () => openInZed(agentFolder(a))))) : null,
        a.pinned
          ? iconButton(t, `bento-unpin-${a.address}`, "pin-off", "Unpin", done(() => this.pin(a.address, false)))
          : iconButton(t, `bento-pin-${a.address}`, "pin", "Pin to the top", done(() => this.pin(a.address, true))),
        !a.pinned && a.status !== "blocked" && a.status !== "done" ? this.snoozeButton(t, a) : null,
        a.status !== "working" ? button(t, `bento-settle-${a.address}`, "Settle", "Put this tab away (ctrl-alt-s)", done(() => settle(a.tab))) : null,
      ].filter(Boolean);
    const pic = appIcon(a.program, 15, t);
    const dimmed = settled || Boolean(wake) || (a.status === "idle" && !a.focused && !woke);
    return h_flex().id(`bento-agent-${a.address}`).h(42).px(8).gap(8).flex_none().items_center().rounded(7)
      .when(pick ? pick.selected : a.focused, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()
      .on_hover((over, cx) => {
        if (pick) return;
        if (over) this.hovered = a.address;
        else if (this.hovered === a.address) this.hovered = null;
        cx.notify();
      })
      .on_click(() => { if (pick) return pick.pick(); if (wake) this.snooze(a.address, null); focusAgent(a); })
      .child(pic ? div().flex_none().opacity(settled || wake ? 0.6 : 1).child(pic) : div().w(15).flex_none())
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().truncate().text_size(13).text_color(dimmed ? t.muted : t.foreground).child(name))
        .child(this.location(t, a)))
      .child(controls ? h_flex().flex_none().gap(4).items_center().children(controls)
        : div().flex_none().text_size(11).text_color(t.dim).child(wake ? `until ${wakeLabel(wake)}` : woke ? "snoozed" : age(a.since)))
      .child(mark(t, a.status));
  }

  // A thread waiting for a free slot (pending.js). It has no tab yet, so the row itself does nothing.
  pendingRow(t, p) {
    const id = p.file.split("/").pop();
    const act = fn => cx => cx.spawn(async cx => { await fn(p); this.refreshPending(cx); });
    return h_flex().id(`bento-pending-${id}`).h(42).px(8).gap(8).flex_none().items_center().rounded(7).hover(s => s.bg(t.hover))
      .tooltip(p.task.length > 600 ? `${p.task.slice(0, 600)}…` : p.task)
      .on_hover((over, cx) => {
        if (over) this.hovered = id;
        else if (this.hovered === id) this.hovered = null;
        cx.notify();
      })
      .child(div().w(15).flex_none())
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().truncate().text_size(13).text_color(t.muted).child(p.name))
        .child(div().truncate().text_size(11.5).text_color(p.error ? t.blocked : t.dim)
          .child(p.error ?? (p.branch ? `${where(p.folder)} · ${p.branch}` : where(p.folder)))))
      .when(this.hovered === id, el => el.child(h_flex().flex_none().gap(4).items_center()
        .child(iconButton(t, `bento-start-${id}`, "play", "Start now", act(start)))
        .child(iconButton(t, `bento-cancel-${id}`, "x", "Cancel", act(cancel)))));
  }

  railRow(t, { a }) {
    return h_flex().flex_none().justify_center().child(h_flex().id(`bento-agent-${a.address}`).w(36).h(28).gap(3).rounded(6)
      .items_center().justify_center().when(a.focused, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
      .tooltip(`${agentName(a, null)} · ${a.space_name}`).on_click(() => focusAgent(a))
      .child(appIcon(a.program, 15, t) ?? div()).child(mark(t, a.status)));
  }

  inbox(t) {
    const { pinned, groups, snoozed, settled } = this.model();
    const shown = [...pinned, ...groups.flatMap(g => g.members)];
    const ordered = [...shown, ...snoozed, ...settled];
    setAgentOrder(ordered.map(e => e.a.address));
    const width = findNode(layout(), "sidebar")?.size?.px ?? 268;
    if (width < 160) {
      return v_flex().id("bento-inbox").size_full().min_h(0).pt(4).gap(2).overflow_y_scrollbar().mode("hover")
        .children(shown.map(e => this.railRow(t, e)));
    }
    const rows = [];
    if (pinned.length) {
      rows.push(this.header(t, "pinned", "Pinned", t.foreground, pinned.length, true, null));
      rows.push(...pinned.map(e => this.row(t, e, false)));
    }
    for (const g of groups) {
      if (g.id === "idle" && this.pending.length) {
        rows.push(this.header(t, "pending", "Pending", t.muted, this.pending.length, true, null));
        rows.push(...this.pending.map(p => this.pendingRow(t, p)));
      }
      if (!g.members.length) continue;
      const idle = g.id === "idle";
      const open = idle ? this.idleOpen : true;
      rows.push(this.header(t, g.id, g.label, t[g.color] ?? t.dim, g.members.length, open, idle ? (_e, cx) => {
        this.idleOpen = !this.idleOpen;
        localStorage.setItem("idle.open", String(this.idleOpen));
        cx.notify();
      } : null));
      if (open) rows.push(...g.members.map(e => this.row(t, e, false)));
    }
    if (snoozed.length) {
      rows.push(this.header(t, "snoozed", "Snoozed", t.dim, snoozed.length, this.snoozedOpen, (_e, cx) => {
        this.snoozedOpen = !this.snoozedOpen;
        cx.notify();
      }).mt(12));
      if (this.snoozedOpen) rows.push(...snoozed.map(e => this.row(t, e, false)));
    }
    if (settled.length) {
      rows.push(this.header(t, "settled", "Settled", t.dim, settled.length, this.settledOpen, (_e, cx) => {
        this.settledOpen = !this.settledOpen;
        cx.notify();
      }).mt(12));
      if (this.settledOpen) rows.push(...settled.map(e => this.row(t, e, true)));
    }
    if (!ordered.length && !this.pending.length) {
      rows.push(div().px(10).pt(10).text_size(12).text_color(t.dim)
        .child("Agents show up here once they report their status."));
    }
    const head = h_flex().h(32).flex_none().pl(10).pr(10).items_center()
      .child(this.spaceMenu(t)).child(div().flex_1())
      .child(iconButton(t, "bento-cleanup", "brush-cleaning", "Clean up (ctrl-alt-r)", () => run("bento-inbox.cleanup")).size(26).rounded(6));
    return v_flex().size_full().min_h(0).child(head)
      .child(v_flex().id("bento-inbox").flex_1().min_h(0).px(8).pb(8).overflow_y_scrollbar().mode("hover").children(rows));
  }

  render() {
    const t = theme();
    if (this.part === "keys") return div().size_full();
    if (this.part === "cleanup") return this.cleanup.render(t, () => closeOverlay(props().overlay));
    if (this.part === "session") return this.session.render(t);
    if (this.part === "switcher") return this.switcher(t);
    if (this.part === "automations") return this.automations.render(t);
    return this.inbox(t);
  }
}
