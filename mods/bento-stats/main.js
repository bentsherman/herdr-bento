// A status bar: this computer's CPU, memory and disk (/) use, read every 5 s while the window is showing.
import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, exec, theme, window } from "herdr";

const EVERY_MS = 5000;
const SCRIPT = `head -1 /proc/stat; grep -E '^(MemTotal|MemAvailable):' /proc/meminfo; cat /proc/loadavg; nproc; df -Pk / | tail -1`;
const GB = kb => (kb / 1048576).toFixed(kb < 10485760 ? 1 : 0);

function parse(out) {
  const lines = out.trim().split("\n");
  const cpu = lines[0].split(/\s+/).slice(1).map(Number);
  const mem = Object.fromEntries(lines.slice(1, 3).map(l => { const [k, v] = l.split(/:\s+/); return [k, parseInt(v)]; }));
  const load = lines[3].split(" ").slice(0, 3).join(" ");
  const cores = parseInt(lines[4]);
  const df = lines[5].split(/\s+/);
  return {
    busy: cpu.reduce((s, x) => s + x, 0) - cpu[3] - (cpu[4] ?? 0), total: cpu.reduce((s, x) => s + x, 0),
    memUsed: mem.MemTotal - mem.MemAvailable, memTotal: mem.MemTotal, load, cores,
    diskUsed: parseInt(df[2]), diskTotal: parseInt(df[2]) + parseInt(df[3]),
  };
}

export default class BentStats extends View {
  init(_props, cx) {
    this.now = null;
    this.cpu = null;
    if (checking()) return;
    this.read(cx);
    cx.timer.every(EVERY_MS, cx => { if (window()?.visible) this.read(cx); });
  }

  read(cx) {
    if (this.reading) return;
    this.reading = true;
    cx.spawn(async cx => {
      const r = await exec("sh", ["-c", SCRIPT], { timeout: 4000 }).catch(() => null);
      this.reading = false;
      if (r?.code !== 0) return;
      let s;
      try { s = parse(r.stdout); } catch { return; }
      const prev = this.now;
      this.now = s;
      if (prev && s.total > prev.total) this.cpu = 100 * (s.busy - prev.busy) / (s.total - prev.total);
      cx.notify();
    });
  }

  stat(t, id, label, pct, tip) {
    const known = pct != null && Number.isFinite(pct);
    const p = known ? Math.max(0, Math.min(100, pct)) : 0;
    const color = !known ? t.dim : p >= 90 ? t.blocked : p >= 75 ? t.working : t.foreground;
    const bar = !known ? t.border : p >= 90 ? t.blocked : p >= 75 ? t.working : t.muted;
    return h_flex().id(id).gap(6).items_center().tooltip(tip)
      .child(div().text_size(11).text_color(t.dim).child(label))
      .child(div().w(30).text_size(11.5).text_color(color).child(known ? `${Math.round(p)}%` : "–"))
      .child(div().w(36).h(3).rounded_full().bg(t.border).child(div().h_full().rounded_full().bg(bar).w(36 * p / 100)));
  }

  render() {
    const t = theme();
    const s = this.now;
    return h_flex().size_full().px(14).gap(18).items_center().border_t(1).border_color(t.border).bg(t.background)
      .child(this.stat(t, "bento-stat-cpu", "CPU", this.cpu, s ? `CPU · ${s.cores} cores · load ${s.load}` : "CPU"))
      .child(this.stat(t, "bento-stat-mem", "MEM", s && 100 * s.memUsed / s.memTotal,
        s ? `Memory · ${GB(s.memUsed)} of ${GB(s.memTotal)} GB used` : "Memory"))
      .child(this.stat(t, "bento-stat-disk", "DISK", s && 100 * s.diskUsed / s.diskTotal,
        s ? `Disk (/) · ${GB(s.diskUsed)} of ${GB(s.diskTotal)} GB used` : "Disk"));
  }
}
