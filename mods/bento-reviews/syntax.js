// Syntax colours for diffs with tree-sitter, the way GitHub does it: each whole file version is
// highlighted, then diff rows take the colours of their line. Languages come from installed Zed
// extensions first (their grammar pin and highlights.scm), then from languages.js. Grammars are
// built once with the tree-sitter CLI into data/bento-reviews/grammars.
import * as fs from "fs/promises";
import { appHome, exec, home } from "herdr";
import { LANGUAGES } from "./languages.js";

const DIR = () => `${appHome()}/data/bento-reviews/grammars`;
const ZED_DIRS = () => [`${home()}/.local/share/zed/extensions/installed`, `${home()}/Library/Application Support/Zed/extensions/installed`];

// Capture names to theme colours; a name falls back to its prefix (function.call -> function).
const COLORS = {
  keyword: "ansi5", label: "ansi5", conditional: "ansi5", repeat: "ansi5", include: "ansi5", exception: "ansi5",
  string: "ansi2", character: "ansi2", "string.escape": "ansi6", "string.regex": "ansi6", "string.special": "ansi6",
  comment: "dim", preproc: "dim",
  function: "ansi4", method: "ansi4", tag: "ansi4", title: "ansi4", link_uri: "ansi4", link_text: "ansi4",
  type: "ansi3", constructor: "ansi3", attribute: "ansi3", enum: "ansi3", namespace: "ansi3",
  number: "ansi6", float: "ansi6", boolean: "ansi6", constant: "ansi6",
  "variable.special": "ansi1", "variable.builtin": "ansi1",
};

export function colorOf(name, t) {
  for (let n = name; n; n = n.includes(".") ? n.slice(0, n.lastIndexOf(".")) : "")
    if (n in COLORS) return t[COLORS[n]];
  return null;
}

const str = (text, key) => new RegExp(`^${key}\\s*=\\s*"([^"]*)"`, "m").exec(text)?.[1];
const list = (text, key) => {
  const m = new RegExp(`^${key}\\s*=\\s*\\[([\\s\\S]*?)\\]`, "m").exec(text);
  return m ? [...m[1].matchAll(/"([^"]*)"/g)].map(x => x[1]) : [];
};
const read = path => fs.readFile(path, "utf8").catch(() => null);

// Languages from installed Zed extensions: grammar pins from extension.toml, file types and
// highlights.scm from languages/<lang>/.
async function zedLanguages() {
  const out = [];
  for (const root of ZED_DIRS()) {
    for (const ext of await fs.readdir(root).catch(() => [])) {
      const manifest = await read(`${root}/${ext}/extension.toml`);
      if (!manifest) continue;
      const grammars = {};
      for (const section of manifest.split(/^(?=\[)/m)) {
        const name = /^\[grammars\.([\w-]+)\]/.exec(section)?.[1];
        const repo = name && str(section, "repository"), rev = name && (str(section, "rev") ?? str(section, "commit"));
        if (repo && rev) grammars[name] = { repo, rev, ...(str(section, "path") ? { path: str(section, "path") } : {}) };
      }
      for (const lang of await fs.readdir(`${root}/${ext}/languages`).catch(() => [])) {
        const dir = `${root}/${ext}/languages/${lang}`, config = await read(`${dir}/config.toml`);
        const name = config && str(config, "grammar");
        if (!name || !grammars[name] || !await fs.exists(`${dir}/highlights.scm`)) continue;
        out.push({ name, suffixes: list(config, "path_suffixes"), grammar: grammars[name], queries: { file: `${dir}/highlights.scm` }, from: `Zed ${ext}` });
      }
    }
  }
  return out;
}

let catalog = null;
const languages = () => catalog ??= zedLanguages().catch(() => []).then(zed => [...zed, ...LANGUAGES]);

// The language whose longest suffix matches the file name; Zed's come first on a tie.
export async function languageOf(path) {
  const file = path.split("/").pop();
  let best = null, size = 0;
  for (const l of await languages())
    for (const s of l.suffixes)
      if ((file === s || file.endsWith(`.${s}`)) && s.length > size) { best = l; size = s.length; }
  return best;
}

let cli = null;
// { bin, node }: the CLI found on the login shell's PATH (Herdr's own PATH may lack nvm's). npm
// installs it as a Node script beside the native binary, so prefer the binary; `node` is the
// folder holding node, which `tree-sitter generate` needs for grammars without a parser.c.
const treeSitter = () => cli ??= (async () => {
  const r = await exec("bash", ["-lic", `p=$(command -v tree-sitter) || exit 1; r=$(readlink -f "$p"); d=$(dirname "$r")
    [ -x "$d/tree-sitter" ] && ! head -c 2 "$d/tree-sitter" | grep -q '#!' && r="$d/tree-sitter"
    echo "BIN=$r"; echo "NODE=$(dirname "$(command -v node 2>/dev/null || echo /)")"`]).catch(() => null);
  const bin = /^BIN=(.+)$/m.exec(r?.stdout ?? "")?.[1];
  return bin ? { bin, node: /^NODE=(.+)$/m.exec(r.stdout)?.[1] ?? "/" } : null;
})();

async function sh(script, args, timeout = 120000) {
  const r = await exec("sh", ["-c", script, "sh", ...args], { timeout });
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || `exited ${r.code}`);
  return r.stdout;
}

const builds = new Map();
// The built grammar library, fetching and compiling it the first time.
async function grammarLib(lang) {
  const g = lang.grammar, key = `${lang.name}-${g.rev.slice(0, 12)}`, so = `${DIR()}/${key}.so`;
  if (await fs.exists(so)) return so;
  if (!builds.has(key)) builds.set(key, (async () => {
    const ts = await treeSitter();
    if (!ts) throw new Error("tree-sitter CLI not found");
    const url = /^https?:/.test(g.repo) ? g.repo : `https://github.com/${g.repo}`;
    await sh(`set -e; export PATH="$7:$PATH"; rm -rf "$1"; mkdir -p "$1"; cd "$1"; git init -q; git fetch -q --depth 1 "$2" "$3"; git checkout -q FETCH_HEAD
      cd "./$4"; [ -f src/parser.c ] || "$5" generate >/dev/null; "$5" build -o "$6" .; cd /; rm -rf "$1"`,
      [`${DIR()}/src-${key}`, url, g.rev, g.path ?? ".", ts.bin, so, ts.node], 300000);
    return so;
  })().finally(() => builds.delete(key)));
  return builds.get(key);
}

async function queryFile(lang) {
  const q = lang.queries;
  if (q.file) return q.file;
  const file = `${DIR()}/${lang.name}-${q.rev.slice(0, 12)}.scm`;
  if (!await fs.exists(file)) {
    await fs.mkdir(DIR(), { recursive: true });
    await sh(`curl -sfL --max-time 30 -o "$1" "$2"`, [file, `https://raw.githubusercontent.com/${q.repo}/${q.rev}/${q.path}`]);
  }
  return file;
}

const CAPTURE = /^\s+pattern:\s*(\d+), capture: \d+ - ([\w.@-]+), start: \((\d+), (\d+)\), end: \((\d+), (\d+)\)/;

// A file version's captures by line: Map(line -> [{ from, to, name, pattern, size }]) with byte
// columns (`to` Infinity when the capture runs past the line). Null when no language matches.
export async function highlight(repo, oid, path) {
  const lang = await languageOf(path);
  if (!lang) return null;
  await fs.mkdir(DIR(), { recursive: true });
  const [so, scm, ts] = await Promise.all([grammarLib(lang), queryFile(lang), treeSitter()]);
  const tmp = `${DIR()}/tmp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const out = await sh(`git -C "$1" show "$2:$3" > "$4" && "$5" query -l "$6" --lang-name "$7" "$8" "$4" --captures; s=$?; rm -f "$4"; exit $s`,
    [repo, oid, path, tmp, ts?.bin, so, lang.name, scm], 60000);
  const lines = new Map();
  for (const text of out.split("\n")) {
    const m = CAPTURE.exec(text);
    if (!m) continue;
    const [pattern, name, sr, sc, er, ec] = [+m[1], m[2], +m[3], +m[4], +m[5], +m[6]];
    const size = (er - sr) * 1e6 + (ec - sc);
    for (let l = sr; l <= er; l++) {
      const from = l === sr ? sc : 0, to = l === er ? ec : Infinity;
      if (to <= from) continue;
      if (!lines.has(l)) lines.set(l, []);
      lines.get(l).push({ from, to, name, pattern, size });
    }
  }
  return lines;
}

// One line's coloured pieces, [{ text, name }], with tabs expanded like the diff rows.
// Wider captures paint first so nested ones win; among equals the later pattern wins, as in Zed.
export function segments(raw, spans) {
  const n = raw.length, bytes = new Array(n);
  for (let i = 0, b = 0; i < n; i++) {
    bytes[i] = b;
    const c = raw.charCodeAt(i);
    b += c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c < 0xdc00 ? 4 : c >= 0xdc00 && c < 0xe000 ? 0 : 3;
  }
  const names = new Array(n).fill(null);
  for (const s of [...spans].sort((a, b) => b.size - a.size || a.pattern - b.pattern))
    for (let i = 0; i < n; i++) if (bytes[i] >= s.from && bytes[i] < s.to) names[i] = s.name;
  const segs = [];
  for (let i = 0, col = 0; i < n; i++) {
    let ch = raw[i];
    if (ch === "\t") { const w = 4 - col % 4; ch = " ".repeat(w); col += w; } else col++;
    const last = segs.at(-1);
    if (last && last.name === names[i]) last.text += ch; else segs.push({ text: ch, name: names[i] });
  }
  return segs;
}
