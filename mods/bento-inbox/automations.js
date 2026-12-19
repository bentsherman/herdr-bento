// Automations panel: saved sessions (prompt, agent, folder, branch) started with one click.
// Edited in the New session dialog (props.automation); stored in shared state (see session.js).
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { knownAgents, notify, openOverlay, setShared } from "herdr";
import { ICONS, appIcon, iconButton, where } from "./util.js";
import { AUTOMATIONS, automations, launch } from "./session.js";

export function editAutomation(id = "new") {
  openOverlay({ mod: "bento-inbox", kind: "dialog", width: 600, height: 340, props: { part: "session", automation: id } });
}

function ago(at) {
  const m = Math.round((Date.now() - at) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)}h ago`;
  return `${Math.round(m / 1440)}d ago`;
}

export class Automations {
  init(cx) {
    this.confirm = null;
    this.hovered = null;
    // Icons come from Herdr's agent list (saved entries keep only key, name and argv).
    this.known = new Map();
    cx?.spawn(async cx => {
      try { this.known = new Map((await knownAgents()).map(a => [a.key, a])); } catch {}
      cx.notify();
    });
  }

  start(a) {
    launch({ task: a.task, argv: a.agent?.run ?? ["claude"], agentKey: a.agent?.key ?? "claude", folder: a.folder, branch: a.branch, name: a.name })
      .then(() => setShared(AUTOMATIONS, automations().map(x => x.id === a.id ? { ...x, ran: Date.now() } : x)))
      .catch(e => notify({ title: `Couldn't start ${a.name}`, body: String(e?.message ?? e), level: "error" }));
  }

  remove(a, cx) {
    if (this.confirm !== a.id) { this.confirm = a.id; cx.timer.after(3000, cx => { this.confirm = null; cx.notify(); }); return; }
    this.confirm = null;
    setShared(AUTOMATIONS, automations().filter(x => x.id !== a.id));
  }

  row(t, a) {
    const meta = [a.agent?.name ?? "Claude Code", where(a.folder), a.branch].filter(Boolean).join(" · ");
    const deleting = this.confirm === a.id;
    return h_flex().id(`bento-automation-${a.id}`).px(12).py(8).gap(10).items_start().rounded(8).flex_none()
      .hover(s => s.bg(t.hover)).cursor_pointer().on_click(() => editAutomation(a.id)).tooltip("Edit")
      .on_hover((over, cx) => { if (over) this.hovered = a.id; else if (this.hovered === a.id) this.hovered = null; cx.notify(); })
      .child(div().pt(2).size(16).flex_none().children([appIcon(this.known.get(a.agent?.key ?? "claude"), 16, t)].filter(Boolean)))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().gap(8).items_center()
          .child(div().truncate().text_size(13).font_medium().text_color(t.foreground).child(a.name))
          .when(Boolean(a.ran), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(`ran ${ago(a.ran)}`))))
        .child(div().truncate().text_size(11.5).text_color(t.muted).child(a.task.split("\n")[0]))
        .child(div().truncate().text_size(11).text_color(t.dim).child(meta)))
      .child(h_flex().gap(2).flex_none().items_center()
        .when(deleting || this.hovered === a.id, el => el.child(iconButton(t, `bento-automation-del-${a.id}`, "trash", deleting ? "Click again to delete" : "Delete", cx => this.remove(a, cx))
          .size(26).when(deleting, el => el.text_color(t.blocked))))
        .child(h_flex().id(`bento-automation-run-${a.id}`).h(26).px(9).gap(6).items_center().rounded(6)
          .border_1().border_color(t.border).text_size(12).text_color(t.foreground).cursor_pointer()
          .hover(s => s.bg(t.raised)).tooltip("Start a session from this")
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => { cx.stop_propagation(); this.start(a); })
          .child(svg(`${ICONS}/play.svg`).size(11)).child("Run")));
  }

  render(t) {
    const list = automations();
    const header = h_flex().h(36).px(12).gap(8).flex_none().items_center().max_w(720)
      .child(div().text_size(12.5).font_medium().text_color(t.foreground).child("Automations"))
      .child(div().flex_1())
      .child(h_flex().id("bento-automation-new").h(24).px(8).gap(5).items_center().rounded(5).text_size(12)
        .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .on_click(() => editAutomation())
        .child(svg(`${ICONS}/plus.svg`).size(12)).child("New"));
    const body = v_flex().id("bento-automations-body").flex_1().min_h(0).px(4).pb(8).gap(1).max_w(720).overflow_y_scrollbar().mode("hover");
    const empty = div().px(12).py(8).text_size(12).text_color(t.dim)
      .child("Save a prompt, agent and folder here to start it again with one click.");
    return v_flex().size_full().child(header).child(body.children(list.length ? list.map(a => this.row(t, a)) : [empty]));
  }
}
