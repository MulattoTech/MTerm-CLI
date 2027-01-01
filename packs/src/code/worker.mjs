// SPDX-License-Identifier: MIT
// Code lookup on top of git grep. No index and no cache: answers always match the working tree.
import fs from 'node:fs/promises';
import path from 'node:path';
import { serve, run, Budget, PackError, cut } from './pack.mjs';
import { definitions, enclosing, languageOf, signature } from './lang.mjs';

const TEST = /(^|\/)(tests?|__tests__|e2e)\/|\.(test|spec)\.\w+$|(^|\/)test_[^/]+\.py$/;
const CODE = ['*.py', '*.pyi', '*.ts', '*.tsx', '*.js', '*.jsx', '*.mjs', '*.cjs'];

async function root(dir) {
  if (!path.isAbsolute(dir ?? '')) throw new PackError('dir must be the absolute path of the checkout.');
  const top = (await run('git', ['-C', dir, 'rev-parse', '--show-toplevel'])).trim();
  return path.resolve(top);
}
const git = (top, args, okCodes = [0]) =>
  run('git', ['-C', top, '-c', 'core.quotepath=off', ...args], { okCodes });
const inside = (top, file) => {
  const full = path.resolve(top, file);
  const rel = path.relative(top, full);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new PackError('path is outside the checkout.');
  return { full, rel: rel.split(path.sep).join('/') };
};
const readLines = async (top, file) => (await fs.readFile(inside(top, file).full, 'utf8')).split(/\r?\n/);

/** git leaves \s, \d, \w and \b to the system's regex library: macOS has none of them and silently finds nothing. */
const CLASS = { s: '[:space:]', d: '0-9', w: '[:alnum:]_' };
function portable(pattern) {
  let inside = false;
  return pattern.replace(/\\(.)|[[\]]/g, (text, escaped) => {
    if (escaped === undefined) {
      inside = text === '[';
      return text;
    }
    if (CLASS[escaped]) return inside ? CLASS[escaped] : `[${CLASS[escaped]}]`;
    return escaped === 'b' && !inside && process.platform === 'darwin' ? '' : text;
  });
}
/** Working tree plus new files that are not added yet, but never ignored ones. */
async function grep(top, flags, pattern, globs) {
  const out = await git(
    top,
    ['grep', '--untracked', '-nIz', ...flags, '-e', pattern, '--', ...globs],
    [0, 1],
  );
  const hits = [];
  for (const row of out.split('\n')) {
    const a = row.indexOf('\0');
    const b = row.indexOf('\0', a + 1);
    if (a > 0 && b > 0)
      hits.push({ file: row.slice(0, a), line: Number(row.slice(a + 1, b)), text: row.slice(b + 1) });
  }
  return hits;
}
const byFile = (hits) => {
  const map = new Map();
  for (const h of hits) map.get(h.file)?.push(h) ?? map.set(h.file, [h]);
  return map;
};
const ranges = (numbers) =>
  numbers.slice(0, 8).join(',') + (numbers.length > 8 ? `,+${numbers.length - 8}` : '');

/** Where a name is defined, its source if short enough, and who uses it. */
async function symbol(a) {
  const top = await root(a.dir);
  const dotted = a.name.split('.');
  const name = dotted.at(-1);
  if (!/^[#A-Za-z_$][\w$]*$/.test(name)) throw new PackError('name must be one identifier, or Class.method.');
  const globs = a.path ? [inside(top, a.path).rel || '.'] : CODE;
  const hits = await grep(top, ['-w', '-F'], name, globs);
  if (!hits.length)
    return `No use of ${name} in tracked or new code files. Try search for text or other file types.`;
  const budget = new Budget(a.max ?? 9000);
  const files = byFile(hits);
  const defLike = new RegExp(
    `\\b(def|class|function\\*?|interface|type|enum|const|let|var)\\s+${name.replace(/\$/g, '\\$')}\\b|^${name.replace(/\$/g, '\\$')}\\s*(:[^=]+)?=|^\\s+.*\\b${name.replace(/\$/g, '\\$')}\\s*(<[^>]*>)?\\(.*[{(,]\\s*$`,
  );
  const candidates = [...files].filter(([f, hs]) => languageOf(f) && hs.some((h) => defLike.test(h.text)));
  const cache = new Map();
  const load = async (f) => {
    if (!cache.has(f)) {
      const lines = await readLines(top, f);
      cache.set(f, { lines, defs: definitions(f, lines) });
    }
    return cache.get(f);
  };
  const defs = [];
  await Promise.all(
    candidates.slice(0, 60).map(async ([f]) => {
      const { lines, defs: all } = await load(f);
      for (const d of all)
        if (d.name === name) {
          const owner = enclosing(
            all.filter((x) => x !== d && x.start < d.start),
            d.start,
          );
          if (dotted.length > 1 && owner?.name !== dotted.at(-2)) continue;
          defs.push({ f, d, lines, owner });
        }
    }),
  );
  defs.sort(
    (x, y) =>
      TEST.test(x.f) - TEST.test(y.f) || (x.d.indent ?? 0) - (y.d.indent ?? 0) || x.f.localeCompare(y.f),
  );
  const real = defs.filter((x) => !TEST.test(x.f));
  const listed = real.length ? real : defs;
  const wantBody = a.body !== false;
  for (const [i, { f, d, lines, owner }] of listed.slice(0, 8).entries()) {
    const size = d.end - d.start + 1;
    budget.add(`DEF ${f}:${d.start + 1}-${d.end + 1}${owner ? ` in ${owner.name}` : ''}`);
    const shown = Math.min(size, a.lines ?? 80);
    if (wantBody && i < (listed.length > 3 ? 1 : 3)) {
      let n = 0;
      for (; n < shown; n++) if (!budget.add(lines[d.start + n])) break;
      if (n < size) budget.note(`[${size - n} more lines; lines=${size} shows all]`);
    } else budget.add('  ' + signature(lines, d));
  }
  if (listed.length > 8) budget.note(`[${listed.length - 8} more definitions]`);
  if (!defs.length) budget.add(`No definition of ${a.name} found here (it may come from a package).`);

  const isDef = (h) => defs.some((x) => x.f === h.file && (x.d.line ?? x.d.start) + 1 === h.line);
  const uses = byFile(hits.filter((h) => !isDef(h)));
  const source = [...uses].filter(([f]) => !TEST.test(f)).sort((x, y) => y[1].length - x[1].length);
  const tests = [...uses].filter(([f]) => TEST.test(f)).sort((x, y) => y[1].length - x[1].length);
  budget.add(`USED in ${source.length} source and ${tests.length} test files`);
  const limit = a.uses ?? 12;
  await Promise.all(source.slice(0, limit).map(([f]) => load(f)));
  for (const [f, hs] of source.slice(0, limit)) {
    const { defs: all } = cache.get(f);
    const places = new Map();
    let imported = false;
    for (const h of hs) {
      if (/^\s*(import|from)\b/.test(h.text) || /\bfrom\s+['"]/.test(h.text)) {
        imported = true;
        continue;
      }
      const where = enclosing(all, h.line - 1)?.name ?? 'top level';
      places.get(where)?.push(h.line) ?? places.set(where, [h.line]);
    }
    const text =
      [...places]
        .slice(0, 6)
        .map(([w, ls]) => `${w} ${ranges(ls)}`)
        .join('; ') + (places.size > 6 ? `; +${places.size - 6} more` : '');
    if (!budget.add(`  ${f}: ${text || (imported ? 'import only' : '')}`)) break;
  }
  if (source.length > limit)
    budget.note(`  [${source.length - limit} more source files; uses=${source.length} shows all]`);
  if (tests.length)
    budget.add(
      `  tests: ${tests
        .slice(0, 8)
        .map(([f, h]) => `${f} (${h.length})`)
        .join(', ')}${tests.length > 8 ? `, +${tests.length - 8} more` : ''}`,
    );
  return budget.toString();
}

const GENERATED =
  /(^|\/)(package-lock\.json|dist|node_modules|vendor)(\/|$)|\.(json|log|svg|lock|xml|csv|html|map|snap)$/;
/** Text search, grouped by file, source before tests and docs before generated data. */
async function search(a) {
  const top = await root(a.dir);
  const flags = [a.regex ? '-E' : '-F'];
  if (a.ignoreCase) flags.push('-i');
  const hits = await grep(
    top,
    flags,
    a.regex ? portable(a.query) : a.query,
    a.path ? [inside(top, a.path).rel || '.'] : ['.'],
  ).catch((e) => {
    throw a.regex ? new PackError(`Bad extended regex? ${e.message}`) : e;
  });
  if (!hits.length) return 'No match in tracked or new files.';
  const rankOf = (f) => (GENERATED.test(f) ? 3 : /\.(md|rst|txt)$/.test(f) ? 2 : TEST.test(f) ? 1 : 0);
  const files = [...byFile(hits)].sort(
    (x, y) => rankOf(x[0]) - rankOf(y[0]) || y[1].length - x[1].length || x[0].localeCompare(y[0]),
  );
  const budget = new Budget(a.max ?? 7000);
  budget.add(`${hits.length} matches in ${files.length} files`);
  const perFile = a.perFile ?? 5;
  const quiet = [];
  for (const [i, [f, hs]] of files.entries()) {
    if (rankOf(f) === 3 && files.length > 3) {
      quiet.push(`${f} (${hs.length})`);
      continue;
    }
    const rows = hs.slice(0, perFile).map((h) => `  ${h.line}: ${cut(h.text.trim(), 180)}`);
    if (hs.length > perFile)
      rows.push(`  +${hs.length - perFile} more at ${ranges(hs.slice(perFile).map((h) => h.line))}`);
    if (!budget.add([f, ...rows].join('\n'))) {
      budget.note(
        `[${files.length - i - quiet.length} more files: ${files
          .slice(i, i + 15)
          .map(([n, h]) => `${n} (${h.length})`)
          .join(', ')}${files.length - i > 15 ? ', …' : ''}]`,
      );
      break;
    }
  }
  if (quiet.length)
    budget.note(
      `data files, not shown: ${cut(quiet.slice(0, 12).join(', '), 700)}${quiet.length > 12 ? ` and ${quiet.length - 12} more` : ''}`,
    );
  return budget.toString();
}

const firstDoc = (lines) => {
  for (const l of lines.slice(0, 12)) {
    const m = /^(?:"""|'''|\/\*\*?|\/\/|#(?!!))\s*(.+?)\s*(?:"""|'''|\*\/)?$/.exec(l.trim());
    if (m && !/SPDX|eslint|copyright|coding[:=]|^-\*-/i.test(m[1])) return cut(m[1], 90);
  }
  return '';
};

/** A file: its definitions with line ranges. A folder: what is in it, one line per file. */
async function outline(a) {
  const top = await root(a.dir);
  const { full, rel } = inside(top, a.path ?? '.');
  const stat = await fs.stat(full).catch(() => undefined);
  if (!stat) throw new PackError(`${a.path} does not exist in this checkout.`);
  const budget = new Budget(a.max ?? 9000);
  if (stat.isFile()) {
    const lines = await readLines(top, rel);
    const defs = definitions(rel, lines);
    budget.add(`${rel}, ${lines.length} lines`);
    if (!defs.length) {
      const heads = lines.flatMap((l, i) => (/^#{1,4} /.test(l) ? [`${i + 1}: ${cut(l, 120)}`] : []));
      for (const h of heads) if (!budget.add(h)) break;
      if (!heads.length) budget.add('No definitions found; read the file directly.');
      return budget.toString();
    }
    const parent = (d) =>
      enclosing(
        defs.filter((x) => x !== d && x.start < d.start),
        d.start,
      );
    let left = 0;
    const small = [];
    for (const d of defs) {
      const up = parent(d);
      // Functions nested in functions are detail; methods of a class are structure.
      if (up && up.kind !== 'class') continue;
      if (d.kind === 'const' && d.end - d.start < 3) {
        small.push(`${d.name} ${d.start + 1}`);
        continue;
      }
      if (!budget.add(`${d.start + 1}-${d.end + 1} ${up ? '  ' : ''}${signature(lines, d, 130)}`)) left++;
    }
    if (small.length) budget.add(`constants: ${cut(small.join(', '), 900)}`);
    if (left) budget.note(`[${left} more definitions; raise max]`);
    return budget.toString();
  }
  const list = (await git(top, ['ls-files', '-co', '--exclude-standard', '--', rel || '.']))
    .split('\n')
    .filter(Boolean);
  const prefix = rel ? rel + '/' : '';
  const direct = list.filter((f) => !f.slice(prefix.length).includes('/'));
  const dirs = new Map();
  for (const f of list) {
    const rest = f.slice(prefix.length);
    if (!rest.includes('/')) continue;
    const d = rest.split('/')[0];
    const e = dirs.get(d) ?? { n: 0, code: 0, subs: new Map() };
    e.n++;
    if (languageOf(f)) e.code++;
    const sub = rest.split('/')[1];
    if (rest.split('/').length > 2) e.subs.set(sub, (e.subs.get(sub) ?? 0) + 1);
    dirs.set(d, e);
  }
  budget.add(`${rel || '.'}: ${list.length} files`);
  for (const [d, e] of [...dirs].sort((x, y) => y[1].code - x[1].code)) {
    const subs = [...e.subs]
      .sort((x, y) => y[1] - x[1])
      .slice(0, 8)
      .map(([s, n]) => `${s} ${n}`);
    budget.add(
      `${d}/ ${e.n} files${e.code !== e.n ? `, ${e.code} code` : ''}${subs.length ? `: ${subs.join(', ')}` : ''}`,
    );
  }
  const code = direct.filter((f) => languageOf(f));
  const other = direct.filter((f) => !languageOf(f));
  const rows = await Promise.all(
    code.slice(0, 120).map(async (f) => {
      const lines = await readLines(top, f).catch(() => []);
      const names = definitions(f, lines)
        .filter((d) => d.indent === 0 && d.kind !== 'const' && !d.name.startsWith('_'))
        .map((d) => d.name);
      const doc = firstDoc(lines);
      return `${f.slice(prefix.length)} ${lines.length}L ${doc ? doc + ' ' : ''}${names.length ? `{${names.slice(0, 7).join(', ')}${names.length > 7 ? `, +${names.length - 7}` : ''}}` : ''}`.trimEnd();
    }),
  );
  for (const [i, r] of rows.entries())
    if (!budget.add(r)) {
      budget.note(
        `[${code.length - i} more code files: ${cut(
          code
            .slice(i)
            .map((f) => f.slice(prefix.length))
            .join(', '),
          1500,
        )}]`,
      );
      break;
    }
  if (other.length) budget.add(`other: ${cut(other.map((f) => f.slice(prefix.length)).join(', '), 600)}`);
  return budget.toString();
}

/** What a change to these files can reach: importers one and two steps away, and the tests to run. */
async function impact(a) {
  const top = await root(a.dir);
  let changed = a.files;
  if (!changed?.length) {
    const base = a.base ?? 'origin/main';
    if (!/^[\w./@{}~^-]{1,200}$/.test(base) || base.startsWith('-'))
      throw new PackError('base must be a branch or commit.');
    const merge = (await git(top, ['merge-base', base, 'HEAD'])).trim();
    changed = (await git(top, ['diff', '--name-only', merge])).split('\n').filter(Boolean);
  }
  const code = changed.map((f) => inside(top, f).rel).filter((f) => languageOf(f));
  if (!code.length) return `No Python or TypeScript file among ${changed.length} changed file(s).`;
  const all = await grep(
    top,
    ['-E'],
    String.raw`^[[:space:]]*(from|import)[[:space:]]|from[[:space:]]+['"]|require\(['"]|import\(['"]`,
    CODE,
  );
  const importers = new Map();
  const link = (target, h, names) => {
    const m = importers.get(target) ?? new Map();
    m.set(h.file, [...(m.get(h.file) ?? []), ...names]);
    importers.set(target, m);
  };
  const known = new Set(
    (await git(top, ['ls-files', '-co', '--exclude-standard', '--', ...CODE])).split('\n'),
  );
  const module = (dotted) => {
    const p = dotted.replace(/\./g, '/');
    return known.has(p + '.py') ? p + '.py' : known.has(p + '/__init__.py') ? p + '/__init__.py' : undefined;
  };
  for (const h of all) {
    if (languageOf(h.file) === 'py') {
      const f = /^\s*from\s+(\.*)([\w.]*)\s+import\s+(.+)/.exec(h.text);
      if (f) {
        const here = h.file
          .split('/')
          .slice(0, -f[1].length || undefined)
          .join('.');
        const base = f[1] ? [here, f[2]].filter(Boolean).join('.') : f[2];
        const names = f[3]
          .replace(/[()#].*$/, '')
          .split(',')
          .map((s) => s.trim().split(/\s+as\s+/)[0])
          .filter(Boolean);
        const own = module(base);
        if (own) link(own, h, names);
        for (const n of names) {
          const sub = module(`${base}.${n}`);
          if (sub) link(sub, h, []);
        }
      } else
        for (const part of (/^\s*import\s+(.+)/.exec(h.text)?.[1] ?? '').split(',')) {
          const m = module(part.trim().split(/\s+/)[0]);
          if (m) link(m, h, []);
        }
    } else {
      const s = /(?:from\s+|require\(|import\(|import\s+)['"](\.[^'"]+)['"]/.exec(h.text)?.[1];
      if (!s) continue;
      const p = path.posix.normalize(path.posix.join(path.posix.dirname(h.file), s));
      const hit = [
        p,
        ...['.ts', '.tsx', '.js', '.jsx', '.mjs', '/index.ts', '/index.tsx'].flatMap((x) => [
          p + x,
          p.replace(/\.js$/, '') + x,
        ]),
      ].find((c) => known.has(c));
      if (hit)
        link(
          hit,
          h,
          [...(/\{([^}]*)\}/.exec(h.text)?.[1] ?? '').split(',')].map((x) => x.trim()).filter(Boolean),
        );
    }
  }
  const budget = new Budget(a.max ?? 7000);
  const tests = new Map();
  const first = new Set();
  for (const f of code) {
    const users = [...(importers.get(f) ?? [])].filter(([u]) => !code.includes(u));
    const src = users.filter(([u]) => !TEST.test(u));
    for (const [u] of users) if (TEST.test(u)) tests.set(u, 1);
    if (TEST.test(f)) {
      tests.set(f, 0);
      continue;
    }
    for (const [u] of src) first.add(u);
    budget.add(`${f}: imported by ${src.length} source, ${users.length - src.length} test files`);
    for (const [u, names] of src.slice(0, 12))
      budget.add(`  ${u}${names.length ? ` uses ${cut([...new Set(names)].join(', '), 120)}` : ''}`);
    if (src.length > 12)
      budget.note(
        `  [${src.length - 12} more: ${cut(
          src
            .slice(12)
            .map(([u]) => u)
            .join(', '),
          600,
        )}]`,
      );
  }
  const second = new Set();
  for (const f of first)
    for (const [u] of importers.get(f) ?? [])
      if (TEST.test(u)) tests.has(u) || tests.set(u, 2);
      else if (!first.has(u) && !code.includes(u)) second.add(u);
  if (second.size)
    budget.add(`two steps away: ${second.size} source files: ${cut([...second].join(', '), 500)}`);
  const near = [...tests].filter(([, d]) => d < 2).map(([t]) => t);
  const far = tests.size - near.length;
  budget.add(
    near.length
      ? `tests to run first (${near.length}):\n  ${cut(near.join('\n  '), 2500)}`
      : 'No test imports these files directly.',
  );
  if (far) budget.add(`${far} more test files reach them through one importer.`);
  budget.add('Found from import lines; dynamic imports and string routes are not seen.');
  return budget.toString();
}

await serve({ symbol, search, outline, impact });
