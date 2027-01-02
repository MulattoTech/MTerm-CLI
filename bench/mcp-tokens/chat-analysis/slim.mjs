// Makes measure2.mjs from measure.mjs: same counting, but keeps only numbers in memory and yields to the trial's memory needs.
import fs from 'node:fs';
const d = import.meta.dirname;
let s = fs.readFileSync(d + '\\measure.mjs', 'utf8');
const rep = (a, b) => { if (!s.includes(a)) throw new Error('missing: ' + a.slice(0, 60)); s = s.replace(a, b); };
rep(`const txt = (v)`, `const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function room() { for (;;) { const g = os.freemem() / 2 ** 30; if (g >= 10 && !(g >= 12.5 && g <= 13.5)) return; await wait(5000); } }
function slimRes(S, e) { const t = e.text; e.ch = t.length; e.oh = h(t); e.bad = e.err || /(exit(ed)? (with )?code:? ?[1-9]|Exit code [1-9]|Process exited with code [1-9])/.test(t.slice(0, 400)); S.lines ??= new Set(); e.lc = 0; e.dl = 0; for (const l of t.split('\\n')) { const x = l.trim(); if (x.length < 25) continue; e.lc += x.length; const lh = h(x); if (S.lines.has(lh)) e.dl += x.length; else if (S.lines.size < 400000) S.lines.add(lh); } delete e.text; S.ev.push(e); }
function slimCall(S, e) { e.cat = catOf(e.name, e.input); e.ich = e.input.length; e.key = h(e.name + e.input); e.input = Buffer.from(e.input.slice(0, 400)).toString(); S.ev.push(e); }
const txt = (v)`);
rep(`e.cat = catOf(e.name, e.input); pend.push({ cat: 'agent\\'s own text and commands', ch: e.input.length });`, `pend.push({ cat: 'agent\\'s own text and commands', ch: e.ich });`);
rep(`const ch = e.text.length;`, `const ch = e.ch;`);
rep(`const key = h(c.name + c.input), oh = h(e.text);`, `const oh = e.oh;`);
rep(`for (const l of e.text.split('\\n')) { const t = l.trim(); if (t.length < 25) continue; a.lineChars += t.length; const lh = h(t); if (lines.has(lh)) a.dupLines += t.length; else lines.add(lh); }`, `a.lineChars += e.lc; a.dupLines += e.dl;`);
rep(`if (e.err || /(exit(ed)? (with )?code:? ?[1-9]|Exit code [1-9]|Process exited with code [1-9])/.test(e.text.slice(0, 400)))`, `if (e.bad)`);
s = s.replace(/S\.ev\.push\((\{ k: 'res'[^}]*\})\)/g, 'slimRes(S, $1)').replace(/S\.ev\.push\((\{ k: 'call'.*?, ts \})\)/g, 'slimCall(S, $1)');
rep(`{ await codex(f); if`, `{ await room(); await codex(f); if`);
s = s.replace(/% 400/, '% 300');
fs.writeFileSync(d + '\\measure2.mjs', s);
