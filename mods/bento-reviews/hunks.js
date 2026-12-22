// Hunks as the unit of a walkthrough: labelling a diff, reading one back, and fitting old steps to a newer diff.

// Every hunk in diff order as { label, file, rows }; a file without hunks (rename, binary) counts as one.
export function hunksOf(files) {
  const out = [];
  for (const file of files) {
    let hunk = null;
    const add = () => out.push(hunk = { label: `h${out.length + 1}`, file, rows: [] });
    if (!file.rows.length) add();
    for (const r of file.rows) {
      if (r.kind === "@") add();
      hunk.rows.push(r);
    }
  }
  return out;
}

export function labelled(files) {
  let last = null;
  const out = [];
  for (const h of hunksOf(files)) {
    const f = h.file;
    if (f !== last) out.push(`=== ${f.path} (${f.status}${f.from ? ` from ${f.from}` : ""})`);
    last = f;
    if (!h.rows.length) { out.push(`[${h.label}] no text changes (binary, rename or mode)`); continue; }
    const at = k => h.rows.find(r => r[k] !== undefined)?.[k] ?? 0;
    out.push(`[${h.label}] @@ -${at("old")} +${at("new")} @@ ${h.rows[0].text}`);
    for (const r of h.rows.slice(1)) out.push(r.kind + r.raw);
  }
  return `${out.join("\n")}\n`;
}

// A labelled diff back as [{ label, path, edits }]. Diff lines start with +, - or a space, so they can't pass for headers.
function read(text) {
  const out = [];
  let path = null;
  for (const line of text.split("\n")) {
    const file = /^=== (.+) \((?:added|deleted|modified|renamed from .+|renamed)\)$/.exec(line), hunk = /^\[(h\d+)\]/.exec(line);
    if (file) path = file[1];
    else if (hunk) out.push({ label: hunk[1], path, edits: [] });
    else if (line[0] === "+" || line[0] === "-") out.at(-1)?.edits.push(line);
  }
  return out;
}

// Fits steps written for `text` (a labelled diff) to the current files. Hunks with the same edits stay where they were,
// whatever their line numbers. One that differs takes the place of a hunk its file lost, marked changed. The rest are `added`.
export function place(text, files) {
  const key = (path, edits) => `${path}\n${edits.join("\n")}`;
  const same = new Map(), lost = new Map(), at = new Map(), added = [], rest = [];
  const push = (map, k, v) => map.has(k) ? map.get(k).push(v) : map.set(k, [v]);
  const before = read(text);
  for (const h of before) push(same, key(h.path, h.edits), h.label);
  for (const h of hunksOf(files)) {
    const label = same.get(key(h.file.path, h.rows.filter(r => r.kind === "+" || r.kind === "-").map(r => r.kind + r.raw)))?.shift();
    if (label) at.set(label, [{ ...h, changed: false }]);
    else rest.push(h);
  }
  for (const h of before) if (!at.has(h.label)) push(lost, h.path, h.label);
  for (const h of rest) {
    const labels = lost.get(h.file.path);
    // The last lost hunk of a file takes any extra ones.
    if (labels) push(at, labels.length > 1 ? labels.shift() : labels[0], { ...h, changed: true });
    else added.push(h);
  }
  return { at, added, changed: rest.length - added.length };
}
