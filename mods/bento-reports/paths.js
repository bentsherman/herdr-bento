// Path helpers and the per-tab "which report is shown" map, shared by the view and link.js.
import { home, shared, setShared, spaces } from "herdr";

export const MOD = "bento-reports";
const FILES = "bento-reports.files";

export const playground = () => `${home()}/projects/playground`;

export function normalize(path) {
  const out = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop(); else out.push(part);
  }
  return "/" + out.join("/");
}

// Absolute path for `p`: `~/...` from home, relative from `base`.
export function resolve(p, base) {
  if (!p) return null;
  if (p === "~" || p.startsWith("~/")) return normalize(home() + p.slice(1));
  if (p.startsWith("/")) return normalize(p);
  return base ? normalize(`${base}/${p}`) : null;
}

export const isReport = (p) => !!p && /\.md$/i.test(p);

// The path with ~ for home.
export const label = (p) => p.startsWith(home() + "/") ? "~" + p.slice(home().length) : p;

export const tabFile = (tab) => (tab && shared(FILES)?.[tab]) || null;

// Records the report shown in `tab`, dropping entries for tabs that are gone.
export function setTabFile(tab, file) {
  const live = new Set(spaces().flatMap((s) => (s.tabs ?? []).map((t) => t.id)));
  const map = {};
  for (const [k, v] of Object.entries(shared(FILES) ?? {})) if (live.has(k)) map[k] = v;
  map[tab] = file;
  setShared(FILES, map);
}
