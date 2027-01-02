// SPDX-License-Identifier: MIT
// Read-only, prints to the local console: a sample of real commands matching a pattern, with output sizes. Not for publishing.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
const [, , root, days, pattern, count] = process.argv;
const cut = Date.now() - Number(days) * 864e5;
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.jsonl') && fs.statSync(p).mtimeMs > cut && fs.statSync(p).size < 2e7)
      files.push(p);
  }
})(root);
const re = new RegExp(pattern, 'i');
const rows = [];
for (const f of files.sort(() => 0.5 - Math.random()).slice(0, 220)) {
  const pend = new Map();
  for await (const line of readline.createInterface({ input: fs.createReadStream(f) })) {
    if (!/function_call|custom_tool_call/.test(line)) continue;
    let p;
    try {
      p = JSON.parse(line).payload;
    } catch {
      continue;
    }
    if (/_call$/.test(p?.type ?? '')) {
      const a = String(p.arguments ?? p.input ?? '');
      if (re.test(a)) pend.set(p.call_id, a);
    } else if (pend.has(p?.call_id)) {
      const o = p.output;
      const n = (typeof o === 'string' ? o : JSON.stringify(o ?? '')).length;
      rows.push([n, pend.get(p.call_id)]);
    }
  }
}
for (const [n, a] of rows.sort(() => 0.5 - Math.random()).slice(0, Number(count)))
  console.log(n, a.replace(/\s+/g, ' ').slice(0, 420), '\n');
