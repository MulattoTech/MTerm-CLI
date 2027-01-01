// SPDX-License-Identifier: MIT
// Runs a built pack worker without the MTerm host. For measuring and debugging only: no pins, no admission.
// Usage: node packs/bench/direct.mjs DIST PACK TOOL JSON_FILE_OR_TEXT
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

export function direct(dist, pack, tool, input) {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const child = spawn(process.execPath, [path.join(dist, 'packs', pack, 'worker.mjs')], {
      cwd: path.join(dist, 'packs', pack),
      stdio: ['pipe', 'pipe', 'inherit'],
      windowsHide: true,
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.on('close', (code) => {
      if (code) return reject(new Error(`worker exit ${code}`));
      const result = JSON.parse(out).result;
      resolve({
        text: result.text.join(''),
        wire: JSON.stringify(result),
        ms: Math.round(performance.now() - started),
      });
    });
    child.stdin.write(
      JSON.stringify({ protocol: 'direct', id: '1', pack, version: '0', tool, arguments: input }) + '\n',
    );
  });
}
if (process.argv[1]?.endsWith('direct.mjs')) {
  const [, , dist, pack, tool, raw] = process.argv;
  const r = await direct(
    path.resolve(dist),
    pack,
    tool,
    JSON.parse(fs.existsSync(raw) ? fs.readFileSync(raw, 'utf8') : raw),
  );
  console.log(r.text);
  console.error(`[${r.text.length} chars, ${r.ms} ms]`);
}
