// SPDX-License-Identifier: MIT
// Shapes Orca's command list into the orca pack's facts. Used for the pinned data and for a build against an installed Orca.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

// Help, output-format and pairing flags repeat on almost every command and only add length.
export const usage = (u) =>
  u.replace(/ \[--(json|full|help)\]/g, '').replace(/ \[--(environment|pairing-code) <[^>]*>\]/g, '');
export const fact = (c) => ({
  c: c.command,
  u: usage(c.usage),
  s: c.summary,
  ...(c.aliases.length && { a: c.aliases.map(String) }),
  ...(c.examples.length && { e: c.examples.slice(0, 1) }),
  ...(c.notes.length && { n: c.notes }),
});

/** Data files of at most 62 KB each: a pack file may not pass 64 KiB. */
export function split(commands) {
  const files = new Map();
  let batch = [];
  let size = 0;
  const flush = () => {
    if (batch.length) files.set(`commands-${files.size + 1}.json`, '[\n' + batch.join(',\n') + '\n]\n');
    batch = [];
    size = 0;
  };
  for (const c of commands) {
    const line = JSON.stringify(c);
    const n = Buffer.byteLength(line) + 2;
    if (size + n > 62000) flush();
    batch.push(line);
    size += n;
  }
  flush();
  return files;
}

/** The command list an Orca CLI prints about itself. Offline: it starts nothing and needs no running Orca. */
export function installed(cli) {
  const run = (...args) =>
    execFileSync(cli, args, { encoding: 'utf8', maxBuffer: 64 << 20, windowsHide: true });
  return { version: run('--version').trim(), ...JSON.parse(run('agent-context', '--json')) };
}
export const captured = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

/** Every command line in the recipes that this Orca would refuse: an unknown command or an unknown flag. */
export function refused(recipes, commands) {
  const byName = new Map(commands.flatMap((c) => [c.command, ...c.aliases.map(String)].map((n) => [n, c])));
  const bad = [];
  for (const { id, text } of recipes)
    for (const line of text.split(/\n|(?<= )(?=orca )/).filter((l) => l.startsWith('orca '))) {
      const words = line.slice(5).split(/\s+/);
      let n = words.length;
      while (n && !byName.has(words.slice(0, n).join(' '))) n--;
      if (!n) {
        bad.push(`${id}: no such command: ${line}`);
        continue;
      }
      const { flags } = byName.get(words.slice(0, n).join(' '));
      for (const [, flag] of line.matchAll(/(?<=[\s[(|])--([a-z][a-z-]*)/g))
        if (!flags.includes(flag)) bad.push(`${id}: no --${flag}: ${line}`);
    }
  return bad;
}
