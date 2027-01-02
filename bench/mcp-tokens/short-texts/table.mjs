// One line per model chat: node table.mjs
import fs from 'node:fs';
for (const s of fs.readFileSync(import.meta.dirname + '\\results-models.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l))) {
  const u = s.final?.usage; let bad = '';
  if (u) { s.input = u.inputTokens + u.cachedReadTokens; s.cached = u.cachedReadTokens; s.output = u.outputTokens; s.requests = new Set(s.usage).size; }
  if (s.errors) bad = fs.readFileSync(`${import.meta.dirname}\\model-${s.n}\\log.jsonl`, 'utf8').split('\n').filter((l) => /^\{"call".*"bad"/.test(l)).join(' ').slice(0, 500);
  console.log([s.n, s.app, s.model, s.texts, s.start.slice(11, 19), s.seconds, s.score, s.errors, s.calls.length, s.requests, s.input, s.cached, s.output].join(' | ') + (bad ? '\n   ' + bad : ''));
}
