// GitHub avatars, downloaded once per login into the data folder (images only load from the app's own folder).
import { div, image } from "gpui-kit";
import * as fs from "fs/promises";
import { appHome, exec } from "herdr";

const DIR = "data/bento-reviews/avatars";
const state = {};
const file = login => `${DIR}/${login.replace(/[^\w-]/g, "_")}.png`;

function load(login, cx) {
  state[login] = "loading";
  cx.spawn(async cx => {
    const path = `${appHome()}/${file(login)}`;
    let ok = await fs.exists(path).catch(() => false);
    if (!ok) {
      await fs.mkdir(`${appHome()}/${DIR}`, { recursive: true }).catch(() => {});
      const r = await exec("curl", ["-sfL", "--max-time", "10", "-o", path, `https://github.com/${login}.png?size=64`]).catch(() => null);
      ok = r?.code === 0;
    }
    state[login] = ok ? "ready" : "missing";
    if (ok) cx.notify();
  });
}

// The login's picture, or a tinted initial until (or unless) it's downloaded.
export function avatar(login, size, t, cx) {
  login = login || "?";
  if (state[login] === undefined && !/\[bot\]$|^\?$/.test(login) && cx) load(login, cx);
  if (state[login] === "ready") return image(file(login)).size(size).flex_none().rounded(size / 2);
  const colors = [t.ansi1, t.ansi2, t.ansi3, t.ansi4, t.ansi5, t.ansi6];
  const color = colors[[...login].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % colors.length];
  return div().size(size).flex_none().rounded(size / 2).flex().items_center().justify_center().bg(color + "33")
    .text_size(Math.round(size * 0.5)).font_medium().text_color(color).child(login[0].toUpperCase());
}
