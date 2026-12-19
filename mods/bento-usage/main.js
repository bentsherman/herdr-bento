// Usage: Claude Code's plan limits (session, weekly, per-model) and extra spend, from `probe.py`.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, theme, window } from "herdr";

const ICONS = "mods/bento-usage/icons";
const REFRESH_MS = 30 * 60 * 1000;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = n => String(n).padStart(2, "0");

function label(l) {
  if (l.kind === "session") return "Session";
  if (l.kind === "weekly_all") return "Weekly";
  const scope = l.scope?.model?.display_name ?? l.scope?.surface ?? l.scope_key;
  return scope ? `Weekly · ${scope}` : l.kind.replace(/_/g, " ");
}

function resets(iso) {
  if (!iso) return "";
  const d = new Date(iso), mins = Math.max(0, Math.round((d.getTime() - Date.now()) / 60000));
  const left = mins >= 1440 ? `${Math.floor(mins / 1440)}d ${Math.floor(mins % 1440 / 60)}h`
    : mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
  return `resets ${DAYS[d.getDay()]} ${pad(d.getHours())}:${pad(d.getMinutes())} (in ${left})`;
}

const money = m => m ? `${(m.amount_minor / 10 ** (m.exponent ?? 2)).toFixed(m.exponent ?? 2)} ${m.currency}` : null;

export default class Usage extends View {
  init(_props, cx) {
    this.data = null;
    this.error = null;
    this.loading = false;
    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(REFRESH_MS, cx => { if (window()?.visible !== false) this.refresh(cx); });
    // Reset countdowns only.
    cx.timer.every(60000, cx => { if (window()?.visible) cx.notify(); });
  }

  refresh(cx) {
    if (this.loading) return;
    this.loading = true;
    cx.notify();
    cx.spawn(async cx => {
      try {
        const r = await exec("python3", ["-I", `${appHome()}/mods/bento-usage/probe.py`], { timeout: 60000 });
        if (r.code !== 0) throw new Error(r.stderr.trim() || `probe exited ${r.code}`);
        this.data = JSON.parse(r.stdout);
        this.error = null;
        this.updated = Date.now();
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      this.loading = false;
      cx.notify();
    });
  }

  bar(t, id, title, percent, detail, color) {
    return v_flex().id(id).gap(6).px(16).py(10).flex_none()
      .child(h_flex().gap(8).items_center().text_size(12.5)
        .child(div().font_medium().text_color(t.foreground).child(title))
        .child(div().flex_1())
        .child(div().text_color(t.foreground).child(`${Math.round(percent)}%`)))
      .child(div().h(6).w_full().rounded(3).bg(t.border)
        .child(div().h_full().rounded(3).bg(color).w(`${Math.min(100, Math.max(0, percent))}%`)))
      .when(Boolean(detail), el => el.child(div().text_size(11.5).text_color(t.dim).child(detail)));
  }

  render() {
    const t = theme();
    const header = h_flex().h(36).px(12).gap(8).flex_none().items_center()
      .child(div().text_size(12.5).font_medium().text_color(t.foreground).child("Usage"))
      .when(Boolean(this.data?.subscription_type), el => el.child(div().text_size(11.5).text_color(t.dim).child(`Claude ${this.data.subscription_type}`)))
      .child(div().flex_1())
      .child(h_flex().id("bento-usage-refresh").size(22).rounded(5).items_center().justify_center()
        .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
        .tooltip(this.updated ? `Refresh (updated ${new Date(this.updated).toLocaleTimeString()})` : "Refresh")
        .on_click((_e, cx) => this.refresh(cx))
        .child(svg(`${ICONS}/refresh.svg`).size(13).when(this.loading, el => el.spin(900))));
    const note = text => div().px(16).py(8).text_size(12).text_color(t.dim).child(text);
    const body = v_flex().id("bento-usage-body").flex_1().min_h(0).pb(8).max_w(560).overflow_y_scrollbar().mode("hover");
    const page = content => v_flex().size_full().child(header).child(body.children(content));
    if (this.error && !this.data) return page([note(`Couldn't load: ${this.error}`)]);
    if (!this.data) return page([note("Loading…")]);
    const rl = this.data.rate_limits;
    if (!this.data.rate_limits_available || !rl) return page([note("No plan limits for this login (API key?).")]);
    const meter = rl.meter ?? { warning: 75, critical: 90 };
    const color = p => p >= meter.critical ? t.blocked : p >= meter.warning ? t.working : t.accent;
    const rows = (rl.limits ?? []).map((l, i) => {
      const p = l.percent_precise ?? l.percent ?? 0;
      return this.bar(t, `limit-${i}`, label(l), p, resets(l.resets_at), color(p));
    });
    const spend = rl.spend;
    if (spend?.enabled) {
      const used = money(spend.used), limit = money(spend.limit);
      rows.push(limit
        ? this.bar(t, "spend", "Extra usage", spend.percent ?? 0, `${used} of ${limit} this month`, color(spend.percent ?? 0))
        : h_flex().px(16).py(10).gap(8).text_size(12.5).flex_none()
          .child(div().font_medium().text_color(t.foreground).child("Extra usage"))
          .child(div().flex_1())
          .child(div().text_color(t.foreground).child(`${used ?? "0"} this month`)));
    }
    if (this.error) rows.push(note(`Last refresh failed: ${this.error}`));
    return page(rows);
  }
}
