// SPDX-License-Identifier: MIT
// Does the orca pack answer real questions, and does it stay silent when it should? Usage: node packs/bench/orca-eval.mjs DIST [QUESTIONS.json] [show]
import fs from 'node:fs';
import path from 'node:path';
import { direct } from './direct.mjs';
const list = JSON.parse(
  fs.readFileSync(
    path.resolve(process.argv[3] ?? path.join(import.meta.dirname, 'orca-questions.json')),
    'utf8',
  ),
);
let right = 0;
let chars = 0;
for (const { q, want } of list) {
  const { text } = await direct(process.argv[2], 'orca', 'help', { q });
  const silent = text.includes('No good match');
  const ok = want === null ? silent : !silent && new RegExp(want, 's').test(text);
  const cited = silent || /source: /.test(text);
  if (ok && cited) right++;
  chars += text.length;
  if (!ok || !cited || process.argv[4])
    console.log(`${ok ? 'ok  ' : 'MISS'} ${q}\n${text.slice(0, process.argv[4] ? 300 : 500)}\n`);
}
console.log(`${right} of ${list.length} right, ${Math.round(chars / list.length)} characters on average`);
