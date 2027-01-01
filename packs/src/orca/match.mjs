// SPDX-License-Identifier: MIT
// Plain word matching with rare words counting most. No model, no guess: the caller learns how much of the question was met.
const STOP = new Set(
  'a about am an and any are as at be been before by can could did do does doing done for from get go has have how i if in into is it its just keep let long many me much my need no not of on or orca out should so some take tell than that the their them then there they this to up use used using want was way we what when where which while who whose why will with work would yes you your command commands cli happen happens safe ignore may might current currently latest running ever mean means already possible exact exactly two three four five'.split(
    ' ',
  ),
);
// Words people use for what Orca's help calls something else.
const SAME = {
  make: 'create',
  new: 'create',
  state: 'inspect',
  delete: 'remove',
  rm: 'remove',
  erase: 'remove',
  drop: 'remove',
  rename: 'display',
  pause: 'disable',
  off: 'disable',
  ps: 'list',
  ls: 'list',
  spawn: 'start',
  launch: 'start',
  trigger: 'run',
  execute: 'run',
  docs: 'guide',
  ticket: 'issue',
  website: 'url',
  webpage: 'url',
  folder: 'path',
  disk: 'filesystem',
  directory: 'path',
  machine: 'host',
  computer: 'host',
  conversation: 'session',
  modify: 'edit',
  change: 'set',
  signin: 'login',
  past: 'history',
  previous: 'history',
  old: 'history',
  done: 'complete',
  finished: 'complete',
  alive: 'live',
  abort: 'stop',
  kick: 'start',
  vanished: 'lost',
  gone: 'lost',
  rerun: 'retry',
  redo: 'retry',
  respond: 'reply',
  tail: 'read',
  signal: 'report',
  depending: 'depends',
  dependent: 'depends',
  dependency: 'depends',
  dependencies: 'depends',
};
export const stem = (w) => {
  if (/[_-]/.test(w)) return w;
  const same = SAME[w] ?? w;
  if (same.length < 4) return same;
  if (same.length === 4) return same.replace(/([^s])s$/, '$1');
  return same.replace(/(ings?|[eo]rs?|ed|es|s|e)$/, '').replace(/(.)\1$/, '$1');
};
export const words = (s) =>
  s
    .toLowerCase()
    .replace(/\b(log|sign)(ged|s)? in\b/g, 'login')
    .replace(/\bsigned in\b/g, 'login')
    .split(/[^a-z0-9_-]+/)
    .map((w) => w.replace(/^-+|-+$/g, ''))
    // T1 or D2 is somebody's id, not a word to look up.
    .filter((w) => w.length > 1 && !STOP.has(w) && !/^[a-z]\d+$/.test(w));
/** Every form a text offers: whole flags and identifiers as well as their parts. */
export const vocabulary = (s) =>
  new Set(
    words(s).flatMap((w) => [
      stem(w),
      ...w
        .split(/[-_]/)
        .filter((p) => p.length > 1)
        .map(stem),
    ]),
  );
export const terms = (q) => [...new Set(words(q.replace(/^\s*orca(\.exe)?\s+/i, '')).map(stem))];

export class Weights {
  constructor(texts) {
    this.size = texts.length;
    this.seen = new Map();
    for (const t of texts) for (const w of vocabulary(t)) this.seen.set(w, (this.seen.get(w) ?? 0) + 1);
  }
  of(term) {
    const n = this.seen.get(term);
    // A word the corpus never uses is either filler or a sign that the question is about something else.
    if (!n) return Math.log(this.size);
    return Math.max(0.5, Math.log(this.size / n));
  }
  /** share: how much of the question's weight the text covers. */
  rate(query, strong, weak = '') {
    const a = vocabulary(strong);
    const b = weak ? vocabulary(weak) : new Set();
    let all = 0;
    let met = 0;
    let points = 0;
    for (const t of query) {
      const w = this.of(t);
      all += w;
      if (a.has(t)) {
        met += w;
        points += 3 * w;
      } else if (b.has(t)) {
        // Words deep in the notes are weaker evidence than words in the name or summary.
        met += /[_-]/.test(t) ? w : 0.75 * w;
        points += w;
      }
    }
    return { share: all ? met / all : 0, points };
  }
}

/**
 * How well a command fits a question. cover: the share of the question that its name and summary account for.
 * Words in the usage or notes only break ties, and a name the question does not mention costs a little.
 */
export function fit(weights, query, c) {
  const name = vocabulary(c.c.replaceAll('-', ' '));
  const summary = vocabulary(c.s);
  const usage = vocabulary(c.u);
  const notes = vocabulary((c.n ?? []).join(' '));
  let all = 0;
  let met = 0;
  let score = 0;
  for (const t of query) {
    const w = weights.of(t);
    all += w;
    if (name.has(t)) score += 1.2 * w;
    else if (summary.has(t)) score += w;
    else if (usage.has(t)) score += 0.5 * w;
    else if (notes.has(t)) score += 0.25 * w;
    if (name.has(t) || summary.has(t)) met += w;
    else if (usage.has(t) && /[_-]/.test(t)) met += w;
  }
  const own = [...name];
  const spelled = own.filter((w) => query.includes(w)).length / (own.length || 1);
  return { cover: all ? met / all : 0, score: all ? score / all + 0.3 * spelled : 0, spelled };
}

/** The few neighbouring paragraphs that cover the most of the question. */
export function passage(text, query, weights, chars = 900) {
  const parts = text
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .split(/\n\s*\n|\n(?=- )/)
    .map((p) => p.trim())
    .filter(Boolean);
  let best = { share: 0, points: 0, text: '' };
  for (let i = 0; i < parts.length; i++) {
    let joined = '';
    for (let j = i; j < parts.length && j < i + 4; j++) {
      joined += (joined ? '\n' : '') + parts[j];
      if (j > i && joined.length > chars) break;
      const r = weights.rate(query, joined);
      if (r.share > best.share + 0.01) best = { ...r, text: joined };
    }
  }
  if (best.text.length > chars) best.text = best.text.slice(0, chars - 1) + '…';
  return best;
}
