// SPDX-License-Identifier: MIT
// Does the orca pack lead with the right answer, offer a choice, or stay silent? A wrong lead is the worst outcome.
// Usage: node packs/bench/orca-eval.mjs DIST QUESTIONS.json...
import fs from 'node:fs';
import { direct } from './direct.mjs';
for (const file of process.argv.slice(3)) {
  const list = JSON.parse(fs.readFileSync(file, 'utf8'));
  const results = await Promise.all(
    list.map(async ({ q, want }) => {
      const { text } = await direct(process.argv[2], 'orca', 'help', { q });
      const body = text.slice(text.indexOf('\n') + 1);
      const fits = want !== null && new RegExp(want).test(body);
      const silent = body.startsWith('No good match');
      const choice = body.startsWith('No sure match');
      // The answer itself ends where the runners-up begin.
      const lead = body.split('\nNot it?')[0];
      if (silent) return [want === null ? 'right' : 'silent', q, text];
      if (want === null) return [choice ? 'choice' : 'WRONG', q, text];
      if (choice) return [fits ? 'choice' : 'silent', q, text];
      return [new RegExp(want).test(lead) ? 'right' : 'WRONG', q, text];
    }),
  );
  const count = (k) => results.filter((r) => r[0] === k).length;
  for (const [k, q, text] of results)
    if (k !== 'right') console.log(`${k} ${q}: ${text.split('\n').slice(1, 3).join(' / ').slice(0, 150)}`);
  const size = Math.round(results.reduce((n, r) => n + r[2].length, 0) / results.length);
  console.log(
    `${file.split('/').pop()}: ${count('right')} right, ${count('choice')} right among a few, ${count('silent')} no answer, ${count('WRONG')} wrong, of ${list.length}; ${size} characters on average\n`,
  );
}
