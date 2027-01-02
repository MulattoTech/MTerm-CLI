// Every call with its arguments, one line each: node calls.mjs
import fs from 'node:fs';
for (const s of fs.readFileSync(import.meta.dirname + '\\results.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l))) {
  console.log(`\n${s.n} ${s.app} ${s.texts} ${s.score} ${s.requests} req ${s.input} in ${s.seconds} s`);
  for (const l of fs.readFileSync(`${import.meta.dirname}\\chat-${s.n}\\log.jsonl`, 'utf8').split('\n')) { let j; try { j = JSON.parse(l); } catch { continue; } if (j.call) console.log(' ' + j.call + ' ' + JSON.stringify(j.args).replace(/H:[^"]*?work\\+/g, '').slice(0, 150) + (j.bad ? ' FAILED' : '')); }
}
