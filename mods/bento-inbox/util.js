// Helpers shared by the Inbox and Clean up.
import { div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { exec, home, notify } from "herdr";

export const ICONS = "mods/bento-inbox/icons";

// A folder relative to ~/worktrees or ~/projects, else ~/…
export function where(folder) {
  const h = home();
  for (const root of [`${h}/worktrees/`, `${h}/projects/`]) if (folder.startsWith(root)) return folder.slice(root.length);
  return folder === h ? "~" : folder.startsWith(`${h}/`) ? `~/${folder.slice(h.length + 1)}` : folder;
}

// Same leading-marker cleanup as the shipped Agents list: drop status glyphs programs put in titles.
export const clean = s => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

export function agentName(a, tab) {
  if (a.pane_name) return a.pane_name;
  if (tab?.named) return tab.name;
  const title = clean(a.title);
  const telling = title && title !== a.address && title !== a.program?.name && !/^[~/]/.test(title) && !title.includes("@");
  return telling ? title : a.program?.name || a.tab_name || a.address;
}

export function appIcon(program, size, t) {
  if (!program?.icon) return null;
  return program.tint ? svg(program.icon).size(size).flex_none().text_color(t.muted) : image(program.icon).size(size).flex_none();
}

export function mark(t, status) {
  const slot = h_flex().w(14).h(14).flex_none().items_center().justify_center();
  if (status === "blocked") return slot.rounded(4).bg(t.blocked + "26").text_color(t.blocked).text_size(10).font_semibold().child("!");
  if (status === "working") return slot.child(svg(`${ICONS}/spinner.svg`).size(12).text_color(t.working).spin(900));
  if (status === "done") return slot.child(div().size(7).rounded_full().bg(t.done));
  return slot.child(div().size(7).rounded_full().border(1.5).border_color(t.idle ?? t.dim));
}

// A small bordered text button that doesn't let its press reach the row under it.
export function button(t, id, label, tip, onClick) {
  return div().id(id).h(20).px(7).flex_none().rounded(5).text_size(11).font_medium()
    .flex().items_center().text_color(t.muted).border(1).border_color(t.border).bg(t.surface)
    .hover(s => s.bg(t.raised).text_color(t.foreground)).cursor_pointer().when(Boolean(tip), el => el.tooltip(tip))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); cx.notify(); })
    .child(label);
}

export function iconButton(t, id, icon, tip, onClick) {
  return h_flex().id(id).size(20).flex_none().rounded(5).items_center().justify_center().text_color(t.dim)
    .hover(s => s.bg(t.raised).text_color(t.foreground)).cursor_pointer().tooltip(tip)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); cx.notify(); })
    .child(svg(`${ICONS}/${icon}.svg`).size(13));
}

// Opens a folder's repo root (else the folder) in Zed. Local folders only.
// The project a folder belongs to: ~/worktrees/<org>/<repo>/<branch>, ~/projects/playground or
// ~/projects/<org>/<repo>; elsewhere null (the caller falls back to the git top level).
export function projectRoot(dir) {
  const h = home();
  const under = (root, depth) => {
    if (!dir.startsWith(root + "/")) return null;
    const parts = dir.slice(root.length + 1).split("/");
    return parts.length >= depth ? `${root}/${parts.slice(0, depth).join("/")}` : null;
  };
  if (dir === `${h}/projects/playground` || dir.startsWith(`${h}/projects/playground/`)) return `${h}/projects/playground`;
  return under(`${h}/worktrees`, 3) ?? under(`${h}/projects`, 2);
}

export async function openInZed(dir) {
  if (!dir) return notify({ title: "Open in Zed", body: "No folder here.", level: "warning" });
  const r = await exec("sh", ["-c", 'd=$(git -C "$1" rev-parse --show-toplevel 2>/dev/null) || d=$1; '
    + 'z=$(command -v zed || command -v zeditor || echo "$HOME/.local/bin/zed"); "$z" "$d"', "sh", projectRoot(dir) ?? dir]);
  if (r.code !== 0) notify({ title: "Open in Zed failed", body: (r.stderr || r.stdout || `exit ${r.code}`).trim(), level: "error" });
}
