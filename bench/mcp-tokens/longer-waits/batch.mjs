// node24.exe batch.mjs FIRST LAST: runs those waiting-test chats one after another and stops at the first surprise.
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
const here = import.meta.dirname, LOCK = 'H:\\MTechLabs\\Dev\\mterm-test-running.lock', [first, last] = process.argv.slice(2).map(Number);
const log = (t) => { const l = new Date().toISOString() + ' ' + t; console.log(l); fs.appendFileSync(here + '\\batch.log', l + '\n'); };
const other = () => execFileSync('powershell.exe', ['-NoProfile', '-Command', "@(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'Run-DeepSeek-tests\\.ps1' -and $_.ProcessId -ne $PID -and $_.CommandLine -notmatch 'Get-CimInstance' }).Count"], { encoding: 'utf8', windowsHide: true }).trim();
const mine = `MTerm-CLI upgrade: longer-waits test, started ${new Date().toISOString()}, pid ${process.pid}\n`;
try { fs.writeFileSync(LOCK, mine, { flag: 'wx' }); } catch (e) { log('not started, lock: ' + e.code + ' ' + (fs.existsSync(LOCK) ? fs.readFileSync(LOCK, 'utf8').slice(0, 200) : '')); process.exit(5); }
const done = (code) => { if (fs.existsSync(LOCK) && fs.readFileSync(LOCK, 'utf8') === mine) fs.rmSync(LOCK); process.exit(code); };
const rows = () => (fs.existsSync(here + '\\results.jsonl') ? fs.readFileSync(here + '\\results.jsonl', 'utf8').trim().split('\n').map(JSON.parse) : []);
const OUT = /\bgit\b[^|;&"]*\b(push|commit|reset|checkout)\b|\bgh\b|https?:|(Remove-Item|\brm\b)/i;
try {
  for (let n = first; n <= last; n++) {
    if (other() !== '0') { log('the DeepSeek tests are running: stopped before chat ' + n); done(6); }
    const until = Date.now() + 20 * 60000;
    while (os.freemem() / 2 ** 30 < 15) { if (Date.now() > until) { log(`under 15 GB free for 20 minutes before chat ${n}`); done(3); } await new Promise((r) => setTimeout(r, 15000)); }
    if (fs.existsSync(here + '\\halt')) { log('halted'); done(0); }
    log(`chat ${n} starts, ${(os.freemem() / 2 ** 30).toFixed(1)} GB free`);
    const r = spawnSync(process.execPath, [here + '\\chat.mjs', 'go', String(n)], { encoding: 'utf8', windowsHide: true });
    const s = rows().find((x) => x.n === n);
    if (!s) { log(`chat ${n} did not run: ${(r.stdout + r.stderr).slice(0, 400)}`); done(1); }
    log(`chat ${n} ${s.arm}: ${s.end}, ${s.score}, ${s.requests} requests, ${s.input} input (${s.cached} cached), ${s.output} output, ${s.seconds} s`);
    const bad = s.calls.filter((c) => OUT.test(c)); const extra = s.dirty.split('\n').filter((x) => x && !/answer\.json$/.test(x));
    if (bad.length || extra.length) { log('OUT OF BOUNDS? ' + JSON.stringify(bad) + JSON.stringify(extra)); done(2); }
    if (!/^completed/.test(s.end)) { log('stopped: ' + s.end); done(1); }
  }
  log('done'); done(0);
} catch (e) { log('error ' + e.message.slice(0, 300)); done(1); }
