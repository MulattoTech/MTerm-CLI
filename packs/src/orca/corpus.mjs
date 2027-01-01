// SPDX-License-Identifier: MIT
// Reads the owner's local Orca corpus through the index its own knowledge-v1/query.py builds. Read-only, pinned, optional.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { passage } from './match.mjs';

const sha = (data) => createHash('sha256').update(data).digest('hex');
// Captured help and bundled guides describe the build itself; the website may be ahead of it or behind it.
const TRUST = { cli: 0, skills: 0, policy: 1, technical: 1, web: 1, community: 2, release: 2, source: 3 };
const SCOPE = {
  cli: 'captured help',
  skills: 'bundled guide',
  web: 'Orca website',
  technical: 'Orca technical docs',
  source: 'Orca source code',
  release: 'release notes',
  community: 'community finding',
  policy: 'corpus guidance',
};

/** Installed version, read from the app package. Nothing is started. */
export async function installedVersion(places) {
  for (const dir of places ?? (process.env.PATH ?? process.env.Path ?? '').split(path.delimiter)) {
    for (const name of ['orca.exe', 'orca'])
      try {
        const real = await fs.realpath(path.join(dir, name));
        const file = await fs.open(path.join(path.dirname(real), '..', 'app.asar'), 'r');
        try {
          const head = Buffer.alloc(16);
          await file.read(head, 0, 16, 0);
          const size = head.readUInt32LE(12);
          if (size > 64 << 20) continue;
          const json = Buffer.alloc(size);
          await file.read(json, 0, size, 16);
          const entry = JSON.parse(json.toString('utf8')).files['package.json'];
          const body = Buffer.alloc(entry.size);
          await file.read(body, 0, entry.size, 8 + head.readUInt32LE(4) + Number(entry.offset));
          return JSON.parse(body.toString('utf8')).version;
        } finally {
          await file.close();
        }
      } catch {
        // Not an Orca folder, or a layout this reader does not know.
      }
  }
  return undefined;
}

export async function searchCorpus(
  { dir, manifestSha256 },
  terms,
  weights,
  { limit = 1, chars = 900, least = 0.7, code = false } = {},
) {
  const manifestBytes = await fs.readFile(path.join(dir, 'PUBLIC-MANIFEST.json')).catch(() => undefined);
  if (!manifestBytes) return { problem: 'the local corpus is not there any more' };
  if (sha(manifestBytes) !== manifestSha256)
    return { problem: 'the local corpus changed since this pack was built; rebuild the pack' };
  const manifest = JSON.parse(manifestBytes.toString('utf8').replace(/^\uFEFF/, ''));
  process.removeAllListeners('warning');
  process.on('warning', () => {});
  const { DatabaseSync } = await import('node:sqlite');
  let db;
  try {
    db = new DatabaseSync(path.join(dir, 'knowledge-v1', 'search.sqlite'), { readOnly: true });
  } catch {
    return { problem: 'the corpus index is not built (python knowledge-v1/query.py build)' };
  }
  let rows;
  let total;
  try {
    total = db.prepare('select count(*) n from sections').get().n;
    const match = (joiner) =>
      terms.map((t) => `"${t.replaceAll('"', '')}"${t.length > 3 ? '*' : ''}`).join(joiner);
    const find =
      db.prepare(`select sections.heading, sections.path, sections.start, sections.end, files.sha256, files.scope,
      files.url, files.version, bm25(search,0,8,1,3,0,0) rank from search join sections on search.id=sections.id
      join files on sections.path=files.path where search match ? and (files.scope!='release' or files.version=(select value from meta where key='version'))
      order by rank limit 40`);
    rows = find.all(match(' AND '));
    if (rows.length < 5 && terms.length > 1) rows.push(...find.all(match(' OR ')));
  } catch {
    return { problem: 'the corpus index has a layout this pack does not know' };
  } finally {
    db.close();
  }
  const hits = [];
  const seen = new Set();
  for (const row of rows) {
    // The index stores absolute paths of the folder it was built in.
    const rel = /(?:^|[\\/])((?:cli|snapshots|knowledge-v1)[\\/].+)$/
      .exec(row.path)?.[1]
      .split('\\')
      .join('/');
    if (!rel) continue;
    const bytes = await fs.readFile(path.join(dir, rel)).catch(() => undefined);
    if (!bytes || sha(bytes) !== row.sha256 || (manifest[rel] && manifest[rel] !== row.sha256)) continue;
    const body = bytes
      .toString('utf8')
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .slice(row.start - 1, row.end);
    const text = body.join('\n');
    if (row.scope === 'source' && !code) continue;
    const found = passage(text, terms, weights, chars);
    const share = Math.max(found.share, 0);
    const key = row.heading.toLowerCase() + text.length;
    if (share < least || seen.has(key)) continue;
    seen.add(key);
    hits.push({ rel, row, text: found.text, share });
  }
  hits.sort(
    (a, b) =>
      Math.round(10 * (b.share - a.share)) ||
      TRUST[a.row.scope] - TRUST[b.row.scope] ||
      a.row.rank - b.row.rank,
  );
  return {
    total,
    hits: hits.slice(0, limit).map(({ rel, row, text, share }) => ({
      title: row.heading,
      text,
      share,
      source: `${SCOPE[row.scope] ?? row.scope}, ${rel}:${row.start}-${row.end}`,
      version: row.version,
      kind: row.scope,
    })),
  };
}
