// SPDX-License-Identifier: MIT
// AI-Change: 2027-01-01-pack-one-source (Anthropic / Claude; self-reported)
// Writes the gateway's copy of the packs, manager/lib/packs, from packs/src. Edit the source, then run this.
// The gateway is deployed as the manager folder alone, so it carries the files with it.
// Usage: node packs/sync-gateway.mjs
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const src = path.join(import.meta.dirname, 'src');
const target = path.join(import.meta.dirname, '..', 'manager', 'lib', 'packs');
const PACKS = ['code', 'github', 'pr-review', 'test-logs'];
const SHARED = ['git-lock.mjs', 'github.mjs', 'logs.mjs', 'pack.mjs', 'parse.mjs'];

/** Name in the gateway's one folder, and the source it comes from. */
export function gatewayFiles() {
  const files = new Map(SHARED.map((f) => [f, path.join(src, 'shared', f)]));
  // Modules the CLI and the gateway both run.
  for (const f of ['workspace.mjs', 'computer.mjs', 'tactics.mjs', 'tacticus.mjs']) files.set(f, path.join(src, '..', '..', 'src', 'shared', f));
  for (const pack of PACKS)
    for (const f of fs.readdirSync(path.join(src, pack))) {
      const name = f === 'pack.json' ? `${pack}-pack.json` : f === 'worker.mjs' ? `${pack}-worker.mjs` : f;
      if (files.has(name)) throw new Error(`Two packs have a file called ${name}.`);
      files.set(name, path.join(src, pack, f));
    }
  return files;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  fs.mkdirSync(target, { recursive: true });
  const files = gatewayFiles();
  for (const old of fs.readdirSync(target)) if (!files.has(old)) fs.rmSync(path.join(target, old));
  for (const [name, source] of files) fs.copyFileSync(source, path.join(target, name));
  console.log(`${files.size} files written to ${target}`);
}
