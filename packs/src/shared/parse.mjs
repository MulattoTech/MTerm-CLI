// SPDX-License-Identifier: MIT
// Turns a raw CI or test log into the part that explains the failure. Pure text in, plain data out.
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const STAMP = /^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/;
const RULE = /^=+ (.+?) =+$/;

export const clean = (raw) => raw.split(/\r?\n/).map((l) => l.replace(STAMP, '').replace(ANSI, '').trimEnd());

/** GitHub Actions: keep only the steps that ended in an error. Other logs come back whole. */
export function failedSteps(lines) {
  const steps = [];
  let start = 0;
  let name = '';
  for (let i = 0; i < lines.length; i++) {
    const run = /^##\[group\]Run (.+)/.exec(lines[i]);
    if (run) {
      start = i;
      name = run[1];
    }
    if (/^##\[error\]/.test(lines[i])) {
      const last = steps.at(-1);
      if (last && last.start === start) last.end = i + 1;
      else steps.push({ name, start, end: i + 1 });
    }
  }
  if (!steps.length) return [{ name: '', lines }];
  return steps.map((s) => {
    let body = lines.slice(s.start, s.end);
    // Drop the echoed script and env block at the top of the step.
    const end = body.findIndex((l) => l === '##[endgroup]');
    if (s.name && end >= 0) body = body.slice(end + 1);
    return { name: s.name, lines: body };
  });
}

/** pytest: one entry per FAILURES/ERRORS block plus the closing summary. */
export function pytest(lines) {
  const failures = [];
  const named = [];
  let section = '';
  let block;
  let summary = '';
  // One step can run pytest more than once. The closing line of a run that failed beats that of a later one that passed.
  const close = (text) => {
    if (!/\b(failed|errors?)\b/.test(summary) || /\b(failed|errors?)\b/.test(text)) summary = text;
  };
  for (const line of lines) {
    const rule = RULE.exec(line);
    if (rule) {
      section = rule[1];
      block = undefined;
      if (/\b(failed|passed|errors?)\b.* in [\d.]+s/.test(section)) close(section);
      continue;
    }
    if (/^\d+ (failed|passed|error)\b.* in [\d.]+s/.test(line)) {
      close(line);
      continue;
    }
    if (section === 'FAILURES' || section === 'ERRORS') {
      const title = /^_+ (.+?) _+$/.exec(line);
      // "_ _ _ _" only separates traceback frames.
      if (title && !/^[_ ]+$/.test(line)) {
        block = { title: title[1], lines: [] };
        failures.push(block);
      } else block?.lines.push(line);
    } else if (/^short test summary/.test(section)) {
      const hit = /^(?:SUB)?(FAILED|ERROR)(\(.*?\))? (\S+?)(?: - (.*))?$/.exec(line);
      if (hit) named.push({ id: hit[3], reason: hit[4] ?? '' });
    }
  }
  return { failures, named, summary };
}

const cap = (l, n = 260) => (l.length > n ? l.slice(0, n) + '…' : l);

/** Keeps the assertion, where it happened and the code right above it. `hidden` counts what was left out. */
export function condense(lines, { errorLines = 14, context = 7, outputLines = 3 } = {}) {
  const keep = new Set();
  const firstCapture = lines.findIndex((l) => /^-+ Captured .+ -+$/.test(l));
  const body = firstCapture < 0 ? lines.length : firstCapture;
  const pointers = [];
  const errors = [];
  for (let i = 0; i < body; i++) {
    const l = lines[i];
    if (/^> /.test(l)) pointers.push(i);
    else if (/^E( |$)/.test(l)) errors.push(i);
    else if (/^\S.*:\d+: /.test(l) || /^\S+\.\w+:\d+:?$/.test(l)) keep.add(i);
  }
  const last = pointers.at(-1);
  for (const p of pointers) keep.add(p);
  // The test's own frame comes first and the raising frame last; both keep some code above the arrow.
  for (const p of new Set([pointers[0], last]))
    if (p !== undefined) for (let i = Math.max(0, p - context); i < p; i++) if (lines[i].trim()) keep.add(i);
  const limit = errors.length > errorLines + 3 ? errorLines : errors.length;
  for (const e of errors.slice(0, limit)) keep.add(e);
  if (!pointers.length && !errors.length) for (let i = Math.max(0, body - 25); i < body; i++) keep.add(i);
  for (let i = body; i < lines.length; i++) {
    if (!/^-+ Captured .+ -+$/.test(lines[i])) continue;
    let end = i + 1;
    while (end < lines.length && !/^-+ Captured .+ -+$/.test(lines[end])) end++;
    keep.add(i);
    // Output that looks like trouble first, then the newest lines.
    const range = [];
    for (let j = i + 1; j < end; j++) if (lines[j].trim()) range.push(j);
    const loud = range.filter((j) => /\b(error|exception|critical|traceback|fatal)\b/i.test(lines[j]));
    for (const j of [...loud.slice(-outputLines), ...range.slice(-outputLines)]) keep.add(j);
    i = end - 1;
  }
  const out = [];
  let previous = -1;
  let hidden = 0;
  for (const i of [...keep].sort((a, b) => a - b)) {
    const skipped = lines.slice(previous + 1, i).filter((l) => l.trim()).length;
    hidden += skipped;
    if (skipped && out.length) out.push(`  [${skipped} lines]`);
    out.push(cap(lines[i]));
    previous = i;
  }
  const tail = lines.slice(previous + 1).filter((l) => l.trim()).length;
  hidden += tail;
  if (tail && out.length) out.push(`  [${tail} lines]`);
  return { lines: out, hidden };
}

const LOUD =
  /(\berror\b|\bfail(ed|ure|s)?\b|\bFAIL\b|✗|✖|×|❯|^not ok|Traceback|[A-Z]\w+(Error|Exception)\b|npm ERR!|\bTS\d{4}\b|\bfatal\b|did not|must (be|not)|not found|denied|timed? ?out|mismatch|differs?|unexpected|missing)/i;
const QUIET =
  /(0 errors?\b|0 failed|no errors|errors? 0\b|if-no-files-found|continue-on-error|##\[(group|endgroup|debug)\]|^shell: |^\s*(✔|✓|√|ok \d)|^(Get|Hit|Ign):\d)/i;

/** Anything that is not pytest: loud lines with a little context, then the end of the step. */
export function generic(lines, { tail = 12, around = 2, maxLoud = 60 } = {}) {
  let text = lines.filter((l) => l.trim());
  const total = text.length;
  // node --test repeats every failure in full after this marker; what precedes it is the pass list.
  const marker = text.findIndex((l) => /^\S* ?failing tests:$/.test(l));
  if (marker > 0) text = text.slice(marker);
  const keep = new Set();
  let loud = 0;
  const seen = new Set();
  text.forEach((l, i) => {
    if (!LOUD.test(l) || QUIET.test(l) || seen.has(l) || loud >= maxLoud) return;
    seen.add(l);
    loud++;
    for (let j = Math.max(0, i - around); j <= Math.min(text.length - 1, i + around); j++) keep.add(j);
  });
  for (let j = Math.max(0, text.length - tail); j < text.length; j++) keep.add(j);
  const out = [];
  let previous = -1;
  for (const i of [...keep].sort((a, b) => a - b)) {
    if (i - previous > 1) out.push(`  [${i - previous - 1} lines]`);
    out.push(cap(text[i], 300));
    previous = i;
  }
  return { lines: out, hidden: total - keep.size };
}

export function analyse(raw) {
  const steps = failedSteps(clean(raw));
  return steps.map((step) => {
    const result = pytest(step.lines);
    if (result.failures.length || result.named.length) return { step: step.name, kind: 'pytest', ...result };
    return { step: step.name, kind: 'text', lines: step.lines };
  });
}
