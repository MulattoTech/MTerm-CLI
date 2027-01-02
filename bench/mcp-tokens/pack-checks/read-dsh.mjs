// Reads the newest DeepSeek chat of a workspace: tools offered, size of the first request, pack calls, final words.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const { readSession } = await import(pathToFileURL(path.join(import.meta.dirname, 'MTerm-CLI/packs/bench/runs/collect.mjs')));
const ws = process.argv[2];
const dir = path.join(os.homedir(), '.dsh', 'sessions', `--${ws.replace(/[:\\/]+/g, '-')}--`);
const files = fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.zstd')).map((f) => path.join(dir, f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
const ev = readSession(files[0]);
console.log(files[0], ev.at(-1).type);
const tools = ev.find((e) => e.type === 'request/header')?.data.header.tools ?? [];
const names = tools.map((t) => t.name ?? t.function?.name);
console.log('tools', names.length, '| packs:', names.filter((n) => /mterm_pack/.test(n)).join(', '), '| gateway tools:', names.filter((n) => /desktop-commander/.test(n)).length);
const find = (v, out = []) => { if (v && typeof v === 'object') { if (Object.keys(v).some((k) => /cache_read|cacheRead|input_tokens|inputTokens|prompt_tokens|cachedTokens/.test(k))) out.push(v); Object.values(v).forEach((x) => find(x, out)); } return out; };
const seen = new Set();
for (const e of ev) if (/assistant|response|usage|turn\/end/.test(e.type)) for (const u of find(e.data)) { const s = JSON.stringify(u); if (!seen.has(s)) { seen.add(s); console.log('usage', e.type, s.slice(0, 260)); } }
for (const e of ev) {
  if (e.type === 'tool/call') console.log('CALL', e.data.name, JSON.stringify(e.data.arguments).slice(0, 160));
  if (/^tool\/(result|end)/.test(e.type)) console.log('ANSWER', (e.data.message?.content ?? []).map((x) => x.text).join(' ').slice(0, 260));
  if (e.type === 'assistant/message') console.log('SAYS', JSON.stringify((e.data.message?.content ?? []).filter((x) => x.type === 'text').map((x) => x.text)).slice(0, 900));
}
