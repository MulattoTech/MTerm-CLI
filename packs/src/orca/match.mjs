// SPDX-License-Identifier: MIT
// Plain word matching with rare words counting most. No model, no guess: the caller learns how much of the question was met.
const STOP = new Set(
  'a about am an and any are as at be been before by can could did do does doing done for from get go has have how i if in into is it its just keep let long make many me much my need no not of on or orca orchestration out should so some take tell than that the their them then there they this to up use used using want was way we what when where which while who whose why will with work would yes you your command commands cli happen happens safe ignore may might current currently latest running ever mean means already possible'.split(
    ' ',
  ),
);
// Words people use for what Orca's help calls something else.
const SAME = {
  delete: 'remove',
  rm: 'remove',
  rename: 'display',
  pause: 'disable',
  ps: 'list',
  ls: 'list',
  spawn: 'start',
  launch: 'start',
  docs: 'guide',
};
export const stem = (w) => {
  if (/[_-]/.test(w)) return w;
  const same = SAME[w] ?? w;
  if (same.length < 4) return same;
  if (same.length === 4) return same.replace(/([^s])s$/, '$1');
  return same.replace(/(ings?|ers?|ed|es|s|e)$/, '').replace(/(.)\1$/, '$1');
};
export const words = (s) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9_-]+/)
    .map((w) => w.replace(/^-+|-+$/g, ''))
    .filter((w) => w.length > 1 && !STOP.has(w));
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

/** How much of a command's own name the question spells out: "list bots" is bot list, not bot import sources. */
export const named = (query, name) => {
  const own = [...vocabulary(name)].filter((w) => !/[_-]/.test(w));
  return own.length ? own.filter((w) => query.includes(w)).length / own.length : 0;
};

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
