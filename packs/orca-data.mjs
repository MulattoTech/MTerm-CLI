// SPDX-License-Identifier: MIT
// Turns a captured Orca CLI registry (M-TechLabs/Orca-Knowledge, cli/<version>) into the orca pack's pinned data files.
// Usage: node packs/orca-data.mjs <path-to-cli/version> ; run again when Orca is upgraded.
import fs from 'node:fs';
import path from 'node:path';
import { fact, split, usage } from './orca-commands.mjs';

const from = path.resolve(process.argv[2] ?? '');
const out = path.join(import.meta.dirname, 'src', 'orca');
const registry = JSON.parse(fs.readFileSync(path.join(from, 'registry.json'), 'utf8'));
const commands = registry.commands.map(fact);
// Commands with help text that the registry leaves out, such as "bot item show".
const extra = path.join(from, 'supplement');
for (const f of fs.existsSync(extra) ? fs.readdirSync(extra).filter((n) => n.endsWith('.txt')) : []) {
  const name = f.slice(0, -4).split('__').join(' ');
  if (commands.some((c) => c.c === name)) continue;
  const text = fs.readFileSync(path.join(extra, f), 'utf8');
  const block = (title) =>
    new RegExp(`^${title}:\\s*([\\s\\S]*?)(?=\\n\\n[A-Z][a-z]+:|$(?![\\s\\S]))`, 'm').exec(text)?.[1].trim();
  const notes = (block('Notes') ?? '')
    .split(/\n\s*(?:-\s+)?/)
    .map((l) => l.replace(/^-\s+/, '').trim())
    .filter(Boolean);
  const u = block('Usage') ?? /^(?:Usage: )?(orca .+)$/m.exec(text)?.[1];
  if (!u) throw new Error('No usage in ' + f);
  commands.push({
    c: name,
    u: usage(u.split('\n\n')[0]),
    s:
      text
        .split('\n')
        .find((l) => l.trim() && !/^orca |^Usage/.test(l))
        ?.trim() ?? '',
    ...(notes.length && { n: notes }),
  });
}
for (const f of fs.readdirSync(out)) if (/^commands-\d+\.json$/.test(f)) fs.unlinkSync(path.join(out, f));
const files = split(commands);
for (const [name, text] of files) fs.writeFileSync(path.join(out, name), text);
const guide = fs
  .readFileSync(path.join(from, 'guides', 'orchestration', 'full.md'), 'utf8')
  .replace(/<!--[\s\S]*?-->/g, '');
const sections = [];
for (const line of guide.split(/\r?\n/)) {
  const h = /^#{1,3} (.+)/.exec(line);
  if (h) sections.push({ t: h[1], x: '' });
  else if (sections.length) sections.at(-1).x += line + '\n';
}
fs.writeFileSync(
  path.join(out, 'guide.json'),
  '[\n' +
    sections
      .map((s) => ({ t: s.t, x: s.x.trim().replaceAll('ORCA ', 'orca ') }))
      .filter((s) => s.x)
      .map((s) => JSON.stringify(s))
      .join(',\n') +
    '\n]\n',
);
fs.writeFileSync(
  path.join(out, 'index.json'),
  JSON.stringify({ orcaVersion: path.basename(from), commandFiles: [...files.keys()] }, null, 2) + '\n',
);
fs.copyFileSync(path.join(from, 'github', 'LICENSE'), path.join(out, 'ORCA-LICENSE.txt'));
console.log(files.size, 'command files,', commands.length, 'commands,', sections.length, 'guide sections');
