// Clean up (part "cleanup", opened as a dialog by bento-inbox.cleanup): settled tabs and idle shells outside the tab
// in view, each with Close, and Close all per group. Everything is checked again right before it closes.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, focused, hc, home, notify, panes, run, spaces, terminals } from "herdr";
import { ICONS, agentName, appIcon, button, clean } from "./util.js";
import { sleeping } from "./sleep.js";

const SHELL = /^-?(zsh|bash|fish|sh|dash|ksh|tcsh|nu)$/;

// At its prompt: the terminal's own shell leads its foreground process group, so nothing runs in front of it.
// No answer counts as busy. Background jobs (`cmd &`) and a half-typed command line don't show here.
async function atPrompt(terminal) {
  try {
    const { code, stdout } = await hc(["get", terminal, "--json"]);
    if (code !== 0) return false;
    const k = JSON.parse(stdout);
    return k.state === "live" && k.status == null && k.foreground?.pid === k.pid && SHELL.test(k.foreground?.name ?? "");
  } catch { return false; }
}

// What could go, from live data alone. Shells still need atPrompt.
function scope() {
  const view = focused()?.tab;
  const ags = agents();
  const agentAt = new Set(ags.map(a => a.address));
  const parents = new Set(terminals().filter(k => k.state === "live" && k.parent).map(k => k.parent));
  const ps = panes();
  const settled = [];
  for (const space of spaces()) {
    for (const tab of space.tabs) {
      const mine = ags.filter(a => a.tab === tab.id);
      // A settled tab whose agent went back to work isn't put away any more.
      if (!tab.settled || tab.id === view || mine.some(a => a.status === "working")) continue;
      settled.push({ tab, space, agents: mine, panes: ps.filter(p => p.tab === tab.id).length });
    }
  }
  const settledTabs = new Set(settled.map(e => e.tab.id));
  const spaceOf = new Map(spaces().flatMap(s => s.tabs.map(tab => [tab.id, s])));
  const shells = ps.filter(p => p.terminal && p.tab !== view && !settledTabs.has(p.tab) && spaceOf.has(p.tab)
    && p.status == null && !agentAt.has(p.terminal) && p.program?.shell && !parents.has(p.terminal))
    .map(p => ({ pane: p, space: spaceOf.get(p.tab) }));
  return { settled, shells };
}

export const STALE_MS = 24 * 3600000;

// Closes tabs settled and unchanged for STALE_MS. Their conversations stay resumable and worktrees stay on disk.
// A space keeps its last tab, since closing that would close the space.
export function closeStale(now = Date.now()) {
  const left = new Map(spaces().map(s => [s.id, s.tabs.length]));
  let closed = 0;
  for (const { tab, space } of scope().settled) {
    const quiet = Math.max(tab.settled_at ?? Infinity, tab.changed_at ?? 0);
    if (now - quiet < STALE_MS || left.get(space.id) <= 1) continue;
    run("tab.close", { id: tab.id, confirmed: true });
    left.set(space.id, left.get(space.id) - 1);
    closed++;
  }
  if (closed) notify({ title: "Closed settled sessions", body: `${closed} settled for over a day.`, level: "info" });
}

const tilde = path => path && path.startsWith(home()) ? "~" + path.slice(home().length) : path ?? "";

export class CleanUp {
  constructor() {
    this.idle = new Set();
    this.scanned = false;
    this.closing = new Set();
  }

  init(cx) {
    this.scan(cx);
    cx.timer.every(3000, cx => this.scan(cx));
  }

  scan(cx) {
    cx.spawn(async cx => {
      const { shells } = scope();
      const ok = await Promise.all(shells.map(e => atPrompt(e.pane.terminal)));
      this.idle = new Set(shells.filter((_e, i) => ok[i]).map(e => e.pane.terminal));
      this.scanned = true;
      cx.notify();
    });
  }

  rows() {
    const { settled, shells } = scope();
    return { settled, shells: shells.filter(e => this.idle.has(e.pane.terminal)) };
  }

  closeSettled(ids) {
    const still = new Set(scope().settled.map(e => e.tab.id));
    // confirmed: a space's last tab takes the space with it; this dialog already asked.
    for (const id of ids) if (still.has(id)) run("tab.close", { id, confirmed: true });
  }

  closeShells(list, cx) {
    for (const p of list) this.closing.add(p.terminal);
    cx.spawn(async cx => {
      const now = new Map(scope().shells.map(e => [e.pane.pane, e.pane.terminal]));
      const ok = await Promise.all(list.map(p => now.get(p.pane) === p.terminal ? atPrompt(p.terminal) : false));
      const go = new Set(list.filter((_p, i) => ok[i]).map(p => p.pane));
      const ps = panes();
      for (const tab of new Set(ps.filter(p => go.has(p.pane)).map(p => p.tab))) {
        const mine = ps.filter(p => p.tab === tab);
        if (mine.every(p => go.has(p.pane))) run("tab.close", { id: tab, confirmed: true });
        else for (const p of mine) if (go.has(p.pane)) run("pane.close", { pane: p.pane });
      }
      for (const p of list) this.closing.delete(p.terminal);
      this.scan(cx);
      cx.notify();
    });
  }

  header(t, id, label, count, onAll) {
    return h_flex().id(`bento-clean-${id}`).mt(10).h(24).px(4).gap(6).items_center().text_size(11.5)
      .child(div().font_medium().text_color(t.muted).child(label))
      .child(div().text_color(t.dim).child(String(count)))
      .child(div().flex_1())
      .child(button(t, `bento-clean-${id}-all`, "Close all", null, onAll));
  }

  row(t, id, icon, name, detail, onClose) {
    return h_flex().id(id).h(40).px(6).gap(10).items_center().rounded(7).hover(s => s.bg(t.hover))
      .child(icon ? div().w(16).flex_none().child(icon) : div().w(16).flex_none())
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().truncate().text_size(13).text_color(t.foreground).child(name))
        .child(div().truncate().text_size(11.5).text_color(t.dim).child(detail)))
      .child(onClose ? button(t, `${id}-close`, "Close", null, onClose) : div().text_size(11).text_color(t.dim).child("Closing"));
  }

  render(t, onEsc) {
    const { settled, shells } = this.rows();
    const lastTab = (space, n) => space.tabs.length === n ? " · closes the space" : "";
    const body = [];
    if (settled.length) {
      body.push(this.header(t, "settled", "Settled", settled.length, () => this.closeSettled(settled.map(e => e.tab.id))));
      for (const e of settled) {
        const asleep = Object.entries(sleeping()).filter(([address]) => panes().some(p => p.terminal === address && p.tab === e.tab.id)).map(([, s]) => s);
        const name = e.agents.length ? e.agents.map(a => agentName(a, e.tab)).join(", ")
          : asleep.length ? asleep.map(s => s.name).join(", ") : e.tab.named ? e.tab.name : `Tab ${e.tab.name}`;
        const extra = e.panes > e.agents.length ? ` · ${e.panes} panes` : "";
        body.push(this.row(t, `bento-clean-tab-${e.tab.id}`, appIcon(e.agents[0]?.program ?? asleep[0]?.program, 15, t), name,
          `${e.space.name}${extra}${lastTab(e.space, 1)}`, () => this.closeSettled([e.tab.id])));
      }
    }
    if (shells.length) {
      body.push(this.header(t, "shells", "Idle shells", shells.length, cx => this.closeShells(shells.map(e => e.pane), cx)));
      for (const { pane: p, space } of shells) {
        const alone = panes().filter(x => x.tab === p.tab).length === 1;
        const tab = space.tabs.find(c => c.id === p.tab);
        const name = p.name || (alone && tab?.named ? tab.name : clean(p.title)) || p.program?.name || p.terminal;
        body.push(this.row(t, `bento-clean-pane-${p.pane}`, svg(`${ICONS}/terminal.svg`).size(15).text_color(t.muted), name,
          `${space.name} · ${tilde(p.cwd)}${alone ? lastTab(space, 1) : ""}`,
          this.closing.has(p.terminal) ? null : cx => this.closeShells([p], cx)));
      }
    }
    if (!body.length) {
      body.push(div().px(4).pt(10).pb(6).text_size(13).text_color(t.muted)
        .child(this.scanned ? "Nothing to clean up: no settled tabs or idle shells outside this tab." : "Looking for idle shells…"));
    }
    return v_flex().id("bento-clean").size_full().p(16).pt(14).rounded(8).bg(t.popover).text_size(13)
      .child(h_flex().items_center().gap(8)
        .child(svg(`${ICONS}/brush-cleaning.svg`).size(15).text_color(t.muted))
        .child(div().flex_1().text_size(15).font_semibold().text_color(t.foreground).child("Clean up"))
        .child(div().id("bento-clean-esc").text_size(11).text_color(t.dim).cursor_pointer().hover(s => s.text_color(t.foreground))
          .on_click(onEsc).child("Esc")))
      .child(v_flex().id("bento-clean-body").max_h(420).overflow_y_scrollbar().children(body));
  }
}
