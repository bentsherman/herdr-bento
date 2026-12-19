import { View, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layout, run, theme } from "herdr";
import { SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, findNode, rememberWidth, sidebarMode, toggleSidebar } from "./sidebar.js";

// Sidebar top row: a search icon (command palette) and the sidebar toggle, in place of sheet-side's search field.
export default class BentTop extends View {
  button(t, id, glyph, label, action) {
    return h_flex().id(id).size(26).flex_none().items_center().justify_center().rounded(7)
      .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().tooltip(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action)
      .child(svg(`mods/workspace-chrome/${glyph}.svg`).size(15).flex_none());
  }

  render() {
    const t = theme(), root = layout(), node = findNode(root, SIDEBAR.id);
    rememberWidth(root, node);
    const narrow = !expanded(node?.size?.px ?? DEFAULT_SIDEBAR_WIDTH);
    const label = narrow ? "Expand sidebar" : sidebarMode() === "hide" ? "Hide sidebar" : "Fold sidebar";
    const toggle = this.button(t, "bento-top-toggle", "sidebar", label, toggleSidebar);
    if (narrow) return h_flex().size_full().pt(11).justify_center().items_center().child(toggle);
    return h_flex().size_full().pt(11).pl(10).pr(8).gap(3).items_center().justify_end()
      .child(this.button(t, "bento-top-search", "search", "Search or run", () => run("app.palette")))
      .child(toggle);
  }
}
