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
async function named(top, wanted, globs, budget, seen) {
  const dotted = wanted.split('.');
  const name = dotted.at(-1);
  const hits = await grep(top, ['-w', '-F'], name, globs);
  if (!hits.length) return budget.add(`${wanted}: no use in tracked or new code files.`);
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
  // A field, a dictionary key or an error code has no definition of its own: its lines say more.
  if (!defs.length) return found(top, dotted.length > 1 ? wanted : name, globs, budget);
  const real = defs.filter((x) => !TEST.test(x.f));
  const listed = real.length ? real : defs;
  // Who uses it is asked as often as what it does, so a long definition must not crowd that out.
  const bodies = new Budget(Math.max(400, budget.left - 1500));
  for (const [i, { f, d, lines, owner }] of listed.slice(0, 8).entries()) {
    const title = `== ${f}:${d.start + 1}-${d.end + 1} ${name}${owner ? ` in ${owner.name}` : ''}`;
    if (i < (listed.length > 3 ? 1 : 3)) block(bodies, seen, f, lines, d.start, d.end, title, 120);
    else bodies.add(`${title}\n  ${signature(lines, d)}`);
  }
  budget.note(bodies.toString());
  if (listed.length > 8) budget.note(`[${listed.length - 8} more definitions]`);

  const isDef = (h) => defs.some((x) => x.f === h.file && (x.d.line ?? x.d.start) + 1 === h.line);
  const uses = byFile(hits.filter((h) => !isDef(h)));
  const source = [...uses].filter(([f]) => !TEST.test(f)).sort((x, y) => y[1].length - x[1].length);
  const tests = [...uses].filter(([f]) => TEST.test(f)).sort((x, y) => y[1].length - x[1].length);
  budget.add(`${name} is used in ${source.length} source and ${tests.length} test files`);
  const limit = 10;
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
  if (source.length > limit) budget.note(`  [${source.length - limit} more source files]`);
  if (tests.length)
    budget.add(
      `  tests: ${tests
        .slice(0, 8)
        .map(([f, h]) => `${f} (${h.length})`)
        .join(', ')}${tests.length > 8 ? `, +${tests.length - 8} more` : ''}`,
    );
}

const GENERATED =
  /(^|\/)(package-lock\.json|dist|node_modules|vendor)(\/|$)|\.(json|log|svg|lock|xml|csv|html|map|snap)$/;
/** Text search, grouped by file and function, source before tests and docs before generated data. */
async function found(top, query, globs, budget) {
  const regex = /[\\^$.|?*+()[\]{}]/.test(query);
  const search = (flag, q) => grep(top, [flag], q, globs.length ? globs : ['.']);
  let hits = regex ? await search('-E', portable(query)).catch(() => undefined) : await search('-F', query);
  // "price(" is no valid pattern, and "a.b()" is usually meant literally.
  if (regex && !hits?.length) hits = await search('-F', query);
  if (!hits.length) return budget.add(`"${query}": no match in tracked or new files.`);
  const rankOf = (f) => (GENERATED.test(f) ? 3 : /\.(md|rst|txt)$/.test(f) ? 2 : TEST.test(f) ? 1 : 0);
  const files = [...byFile(hits)].sort(
    (x, y) => rankOf(x[0]) - rankOf(y[0]) || y[1].length - x[1].length || x[0].localeCompare(y[0]),
  );
  budget.add(`"${query}": ${hits.length} matches in ${files.length} files`);
  const perFile = files.length > 12 ? 3 : files.length > 3 ? 6 : 20;
  const quiet = [];
  let listed = 0;
  for (const [f, hs] of files) {
    if (rankOf(f) === 3 && files.length > 3) {
      quiet.push(`${f} (${hs.length})`);
      continue;
    }
    const rows = [f];
    if (languageOf(f) && listed < 25) {
      // Every hit under the function that holds it, with its extent, so the next read can ask for exactly that.
      const lines = await readLines(top, f);
      const defs = definitions(f, lines);
      const held = new Map();
      for (const h of hs) {
        const d = enclosing(defs, h.line - 1);
        held.get(d)?.push(h) ?? held.set(d, [h]);
      }
      let shown = 0;
      for (const [d, own] of held) {
        const some = own.slice(0, Math.max(0, Math.min(perFile - shown, files.length > 3 ? 2 : 5)));
        shown += some.length;
        const extent = d && d.end > d.start ? `${d.name} ${d.start + 1}-${d.end + 1}` : undefined;
        const others = own.slice(some.length).map((h) => h.line);
        if (extent) rows.push(`  ${extent}${others.length ? ` (also ${ranges(others)})` : ''}`);
        for (const h of some) rows.push(`  ${extent ? '  ' : ''}${h.line}: ${cut(h.text.trim(), 140)}`);
        if (!extent && others.length) rows.push(`  also ${ranges(others)}`);
      }
      if (rows.length > 45)
        rows.splice(
          45,
          rows.length,
          `  [${rows.length - 45} more rows; in=["${f}"] with fewer words shows them]`,
        );
    } else {
      rows.push(...hs.slice(0, perFile).map((h) => `  ${h.line}: ${cut(h.text.trim(), 140)}`));
      if (hs.length > perFile)
        rows.push(`  +${hs.length - perFile} more at ${ranges(hs.slice(perFile).map((h) => h.line))}`);
    }
    if (!budget.add(rows.join('\n'))) break;
    listed++;
  }
  const rest = files.length - listed - quiet.length;
  if (rest > 0)
    budget.note(
      `[${rest} more files: ${cut(
        files
          .filter(([f]) => rankOf(f) < 3 || files.length <= 3)
          .slice(listed, listed + 10)
          .map(([f, h]) => `${f} (${h.length})`)
          .join(', '),
        500,
      )}]`,
    );
  if (quiet.length) budget.note(`[data files: ${cut(quiet.join(', '), 300)}]`);
}

/** Prints lines once per answer; a part that was already printed is only pointed to. */
function block(budget, seen, f, lines, from, to, title, most) {
  const done = seen.get(f) ?? new Uint8Array(lines.length);
  seen.set(f, done);
  let fresh = false;
  for (let i = from; i <= to; i++) if (!done[i]) fresh = true;
  if (!fresh) return budget.add(`${title} (shown above)`);
  budget.add(title);
  let i = from;
  for (; i <= to && i - from < most; i++) {
    if (!budget.add(cut(lines[i], 600))) break;
    done[i] = 1;
  }
  if (i <= to) budget.note(`[cut; "${f}:${i + 1}-${to + 1}" shows the rest]`);
  return i > to;
}

const pattern = (text) => {
  try {
    return new RegExp(text, 'i');
  } catch {
    return new RegExp(text.replace(/[\\^$.|?*+()[\]{}]/g, '\\$&'), 'i');
  }
};
const headings = (lines) =>
  lines.flatMap((l, i) => (/^#{1,4}\s+\S/.test(l) ? [{ name: l.replace(/^#+\s*/, ''), start: i }] : []));
/** What a long file is made of: definitions for code, headed sections for Markdown, else nothing. */
function partsOf(f, lines) {
  if (languageOf(f)) {
    const defs = definitions(f, lines).filter((d) => d.end - d.start > 0 || d.kind !== 'const');
    // A class is given by its methods, so one matching method does not bring the whole class.
    return defs.filter(
      (d) => d.kind !== 'class' || !defs.some((x) => x !== d && x.start > d.start && x.end <= d.end),
    );
  }
  if (!/\.(md|rst)$/.test(f)) return [];
  const all = headings(lines);
  return all.map((h, i) => ({ ...h, end: (all[i + 1]?.start ?? lines.length) - 1 }));
}
const outline = (f, lines, parts) =>
  parts
    .map((d) => `  ${d.start + 1}-${d.end + 1} ${languageOf(f) ? signature(lines, d, 110) : d.name}`)
    .join('\n');

/** A file whole when it is short; otherwise the parts that match "about" whole and the rest as one line each. */
function whole(f, lines, about, budget, seen) {
  const last = lines.length - 1;
  const size = lines.reduce((n, l) => n + Math.min(l.length, 600) + 1, 0);
  if (size + 120 < budget.left && (!about || size < 6000))
    return block(budget, seen, f, lines, 0, last, `== ${f} (whole, ${lines.length} lines)`, 1e9);
  const parts = partsOf(f, lines);
  if (about) {
    // Each matching line brings the smallest part around it, or the lines near it when that part is long.
    const pieces = [];
    for (let i = 0; i <= last; i++) {
      if (!about.test(lines[i]) || pieces.at(-1)?.to >= i) continue;
      const d = parts
        .filter((x) => x.start <= i && i <= x.end)
        .sort((x, y) => x.end - x.start - (y.end - y.start))[0];
      const [from, to] =
        d && d.end - d.start < 120 ? [d.start, d.end] : [Math.max(0, i - 4), Math.min(last, i + 10)];
      if (pieces.length && from <= pieces.at(-1).to) pieces.at(-1).to = Math.max(to, pieces.at(-1).to);
      else pieces.push({ from, to });
    }
    budget.add(
      `== ${f} (${lines.length} lines; ${pieces.length ? 'the parts that match' : 'nothing matches "about"'})`,
    );
    const left = [];
    for (const { from, to } of pieces) {
      const text = lines.slice(from, to + 1).join('\n');
      if (text.length + 300 > budget.left) left.push(`${from + 1}-${to + 1}`);
      else block(budget, seen, f, lines, from, to, `-- ${from + 1}-${to + 1}`, 1e9);
    }
    if (left.length) budget.note(`[also matching, no room: ${cut(left.join(', '), 300)}]`);
    const other = parts.filter((d) => !pieces.some((x) => x.from <= d.end && d.start <= x.to));
    if (other.length)
      budget.note(`[other parts]\n${cut(outline(f, lines, other), pieces.length ? 1500 : 3000)}`);
    return;
  }
  // No hint about what matters: from the top, then what the rest holds.
  const keep = Math.min(2500, parts.length * 60);
  const top = new Budget(Math.max(500, budget.left - keep - 200));
  let i = 0;
  while (i <= last && top.add(cut(lines[i], 600))) i++;
  const done = seen.get(f) ?? new Uint8Array(lines.length);
  seen.set(f, done.fill(1, 0, i));
  budget.add(`== ${f}:1-${i} of ${lines.length} lines\n${top}`);
  const rest = parts.filter((d) => d.end >= i);
  budget.note(
    `[not shown: ${i + 1}-${lines.length}; ask with about="words" or "${f}:${i + 1}-${lines.length}"]` +
      (rest.length ? `\n${cut(outline(f, lines, rest), 2500)}` : ''),
  );
}

/** Several things to read in one answer: files, line ranges, definitions by name, or text to find. */
async function read(a) {
  const top = await root(a.dir);
  const budget = new Budget(a.max ?? 24000);
  const about = a.about ? pattern(a.about) : undefined;
  const scope = (a.in ?? []).map((p) => inside(top, p).rel || '.');
  const seen = new Map();
  let tracked;
  const files = async () =>
    (tracked ??= (await git(top, ['ls-files', '-co', '--exclude-standard'])).split('\n'));
  /** The file a caller means: a path from the root, or the end of exactly one path. */
  const locate = async (p) => {
    let rel = p.replace(/\\/g, '/');
    if (path.isAbsolute(p)) rel = inside(top, p).rel;
    else inside(top, rel);
    const stat = await fs.stat(path.join(top, rel)).catch(() => undefined);
    if (stat) return { rel: rel.replace(/^\.\//, ''), dir: stat.isDirectory() };
    if (!/[/.]/.test(rel)) return {};
    const like = (await files()).filter((f) => f.endsWith('/' + rel.replace(/^.*\.\.\//, '')));
    return like.length === 1 ? { rel: like[0] } : { like };
  };
  for (const [i, raw] of a.want.entries()) {
    const w = raw.trim();
    const share = Math.floor(budget.left / (a.want.length - i));
    const isText = /\s|[|()^$*?]/.test(w) && !/^\S+:\d+(-\d+)?$/.test(w);
    const part = new Budget(Math.max(400, isText ? Math.min(share, 6500) : share));
    const at = /^(.+?):(\d+)(?:-(\d+))?$/.exec(w);
    const member = /^([^#\s]+)#([\w$.]+)$/.exec(w);
    const target = at?.[1] ?? member?.[1] ?? w;
    const file = /\s|[|()^$*?]/.test(target) ? {} : await locate(target);
    if (file.dir) {
      const under = (await files()).filter(
        (f) => f.startsWith(file.rel.replace(/\/?$/, '/')) || file.rel === '.',
      );
      part.add(
        `== ${file.rel}/ ${under.length} files\n${cut(under.join('\n'), Math.min(5000, part.left - 80))}`,
      );
    } else if (file.rel) {
      const lines = await readLines(top, file.rel);
      if (lines.length > 1 && !lines.at(-1)) lines.pop();
      if (member) {
        const names = member[2].split('.');
        const defs = definitions(file.rel, lines).filter((d) => d.name === names.at(-1));
        if (!defs.length)
          part.add(
            `${file.rel}: no definition of ${member[2]}\n${cut(outline(file.rel, lines, partsOf(file.rel, lines)), 2000)}`,
          );
        for (const d of defs.slice(0, 3))
          block(
            part,
            seen,
            file.rel,
            lines,
            d.start,
            d.end,
            `== ${file.rel}:${d.start + 1}-${d.end + 1} ${d.name}`,
            1e9,
          );
      } else if (at) {
        const from = Math.min(Number(at[2]), lines.length) - 1;
        const d = at[3] ? undefined : enclosing(definitions(file.rel, lines), from);
        const first = Math.max(0, at[3] ? from : (d?.start ?? from - 15));
        const to = Math.min(lines.length - 1, at[3] ? Number(at[3]) - 1 : (d?.end ?? from + 25));
        block(part, seen, file.rel, lines, first, to, `== ${file.rel}:${first + 1}-${to + 1}`, 1e9);
      } else whole(file.rel, lines, about, part, seen);
    } else if (file.like?.length)
      part.add(`${w}: several files end like this: ${cut(file.like.join(', '), 800)}`);
    else if (!isText && /\.(pyi?|[mc]?[tj]sx?|md|json|ya?ml|toml|txt|css|html|sql|sh|ps1)$/.test(target))
      part.add(`${target}: no such file in this checkout.`);
    else if (/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(w))
      await named(top, w, scope.length ? scope : CODE, part, seen);
    else await found(top, w, scope, part);
    budget.note(part.toString());
    if (budget.left < 400 && i + 1 < a.want.length) {
      budget.note(`[no room left for: ${a.want.slice(i + 1).join(', ')}; ask again for these]`);
      break;
    }
  }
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

await serve({ read, impact });
