// A read-only rendered Markdown pane. Props: {file} or {tab, file}; with `tab`, the file
// the link handler last chose for that tab wins, so one pane per tab is reused.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, TextView } from "gpui-base";
import { exec, props, theme, readTextFile, watchFolder, window, checking, panes, run } from "herdr";
import { MOD, label as pathLabel, resolve, tabFile, setTabFile } from "./paths.js";

const POLL_MS = 3000;

export default class Report extends View {
  init(_props, cx) {
    this.file = null;
    this.text = null;
    this.error = null;
    this.sinceRead = 0;
    if (checking()) { this.file = props()?.file ?? null; this.text = "# Report\n\nPreview."; return; }
    cx.timer.every(250, (cx) => this.tick(cx));
    this.tick(cx);
  }

  want() {
    const p = props() ?? {};
    return tabFile(p.tab) ?? p.file ?? null;
  }

  tick(cx) {
    const want = this.want();
    this.sinceRead += 250;
    if (want !== this.file) {
      this.file = want; this.text = null; this.error = null; this.named = null;
      this.load(cx, true);
      this.watch(cx);
    } else if (this.file && this.sinceRead >= POLL_MS && window()?.visible !== false) {
      this.load(cx, false);
    }
    this.nameTab();
  }

  // Names this tab's Report pane after the file, so the pane header shows it.
  nameTab() {
    const tab = props()?.tab;
    if (!tab || !this.file || this.named === this.file) return;
    const pane = panes().find((p) => p.tab === tab && p.mod === MOD);
    if (!pane) return;
    this.named = this.file;
    const name = this.file.split("/").pop();
    if (pane.name !== name) run("pane.rename", { pane: pane.pane, name });
  }

  // Reloads when the file's folder reports a change; the visible-only poll covers missed events.
  watch(cx) {
    this.watching?.cancel();
    this.watching = null;
    const file = this.file;
    if (!file) return;
    const dir = file.replace(/\/[^/]*$/, "");
    cx.spawn(async (cx) => {
      while (this.file === file) {
        const w = (this.watching = watchFolder(dir));
        let paths;
        try { paths = await w; } catch { return; }
        if (this.file !== file || paths.length === 0) return;
        if (paths.includes(file) || paths.includes(dir)) this.load(cx, false);
      }
    });
  }

  load(cx, fresh) {
    this.sinceRead = 0;
    const file = this.file;
    if (!file) { cx.notify(); return; }
    cx.spawn(async (cx) => {
      const text = await readTextFile(file).catch(() => null);
      if (file !== this.file) return;
      const error = text === null ? "File not found or unreadable" : null;
      if (!fresh && text === this.text && error === this.error) return;
      this.text = text; this.error = error; this.version = (this.version ?? 0) + 1;
      cx.notify();
    });
  }

  openLink(url) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(url) && !url.startsWith("file:")) { exec("xdg-open", [url]); return; }
    const dir = this.file?.replace(/\/[^/]*$/, "");
    const path = resolve(url.replace(/^file:\/\/(localhost)?/, "").replace(/#.*$/, ""), dir);
    if (!path) return;
    if (/\.md$/i.test(path) && props()?.tab) setTabFile(props().tab, path);
    else exec("xdg-open", [path]);
  }

  openInZed() {
    const file = this.file;
    if (!file) return;
    exec("sh", ["-c", 'z=$(command -v zed || echo "$HOME/.local/bin/zed"); "$z" "$1"', "sh", file]);
  }

  render(_cx) {
    const t = theme();
    const file = this.file;
    const label = file ? pathLabel(file) : "No report";
    const body = this.error
      ? div().p(16).text_color(t.blocked).child(`${this.error}: ${file}`)
      : this.text === null
        ? div().p(16).text_color(t.dim).child(file ? "Loading…" : "No report selected")
        : TextView.markdown(`bento-report-${this.version}`, this.text).selectable(true).scrollable(false).raw_html(false)
            .text_size(14).on_link_click((url) => this.openLink(url));
    return v_flex().id("root").size_full().bg(t.background).text_color(t.foreground)
      .child(h_flex().h(28).px(10).gap(8).items_center().border_b(1).border_color(t.border).bg(t.surface)
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child(label))
        .when(Boolean(file), (el) => el.child(div().id("bento-report-zed").px(6).rounded(4).cursor_pointer()
          .text_size(12).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => this.openInZed()).child("Open in Zed"))))
      .child(div().id("bento-report-body").flex_1().min_h(0).overflow_y_scrollbar().px(16).py(14).child(body));
  }
}
