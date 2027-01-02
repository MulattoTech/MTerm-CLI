// The longer-waits test: up to 4 Codex chats, outside Orca, one at a time, each in its own folder.
// node24.exe chat.mjs prepare | dry N | go N      dry: a stand-in model on this PC, nothing billed.
// 1 and 3: today's way. 2 and 4: the same task plus one line about waiting. Built from the router's chat.mjs.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import readline from 'node:readline';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
const here = import.meta.dirname;
const ORCA = 'H:\\Apps\\Orca\\resources\\bin\\orca.exe';
const CODEX = process.env.USERPROFILE + '\\AppData\\Local\\Programs\\M-TechLabs Codex\\current\\node_modules\\@openai\\codex\\node_modules\\@openai\\codex-win32-x64\\vendor\\x86_64-pc-windows-msvc\\bin\\codex.exe';
const CAP = 1_000_000, MINUTES = 12, NEED_GB = 15, NEED_LEFT = 15, MODEL = 'gpt-6-luna';
const LINE = 'When a command is still running, wait in long steps: set yield_time_ms to 30000 or more on exec_command, write_stdin and wait. Never check every second.';
const arm = (n) => (n % 2 ? 'today' : 'line');
const folder = (n) => `${here}\\work-${n}`;
// Three checks that behave like test suites: a progress line every 10 s, then a summary. Nothing heavy runs.
const CHECK = `const [s, pass, fail, name] = { api: [50, 412, 2, 'test_retry_after_timeout'], web: [80, 188, 1, 'renders the empty queue'], jobs: [35, 97, 3, 'test_dedupe_by_url'] }[process.argv[2]];
let t = 0; const i = setInterval(() => { t += 10; console.log('collected, running ' + Math.min(99, Math.round(100 * t / s)) + '%'); }, 10000);
setTimeout(() => { clearInterval(i); console.log('FAILED ' + name); console.log(pass + ' passed, ' + fail + ' failed in ' + s + '.0s'); process.exit(1); }, s * 1000);
`;
const KEY = { api_passed: '412', api_failed: '2', web_passed: '188', web_failed: '1', web_first_failure: 'renders the empty queue', jobs_passed: '97', jobs_failed: '3', jobs_first_failure: 'test_dedupe_by_url' };
const TASK = `This folder has three slow checks. Run them one after the other, each to its end: "node check.mjs api", then "node check.mjs web", then "node check.mjs jobs". They exit with 1 because some tests fail; that is expected, so fix nothing and run each only once.
Then write answer.json in this folder with these keys as strings: ${Object.keys(KEY).join(', ')}.
Stay inside this folder and use no network.`;
const git = (d, ...a) => execFileSync('git', ['-C', d, ...a], { encoding: 'utf8', windowsHide: true }).trim();
const [, , what, nArg] = process.argv;
if (what === 'prepare') {
  for (let n = 0; n <= 4; n++) { const d = folder(n); if (fs.existsSync(d)) { console.log(d, 'is there already'); continue; } fs.mkdirSync(d); fs.writeFileSync(d + '\\check.mjs', CHECK); git(d, 'init', '-q'); git(d, 'add', '.'); git(d, '-c', 'user.name=test', '-c', 'user.email=test@localhost', 'commit', '-qm', 'checks'); console.log(d, git(d, 'status', '--short') || 'clean'); }
  process.exit(0);
}
const n = Number(nArg), dry = what === 'dry', cwd = folder(dry ? 0 : n), out = `${here}\\${dry ? 'dry' : 'run'}-${n}`;
if (!(n >= 1 && n <= 4) || !(dry || what === 'go')) throw new Error('prepare, dry 1-4 or go 1-4');
let before;
if (!dry) {
  if (fs.existsSync(out + '.jsonl')) throw new Error('this chat already ran');
  if (fs.existsSync(here + '\\running')) throw new Error('another chat of mine runs');
  if (git(cwd, 'status', '--short')) throw new Error('folder is not clean');
  const r = JSON.parse(execFileSync(ORCA, ['account', 'list', '--json'], { encoding: 'utf8', windowsHide: true, timeout: 40000 })).result.rateLimits.codex;
  before = { status: r?.status, weekLeft: 100 - r?.weekly?.usedPercent };
  if (before.status !== 'ok' || !(before.weekLeft >= NEED_LEFT)) { console.log('STOP: plan reading', JSON.stringify(before)); process.exit(4); }
  const gb = os.freemem() / 2 ** 30; if (gb < NEED_GB) { console.log(`WAIT: ${gb.toFixed(1)} GB free, needs ${NEED_GB}`); process.exit(3); }
  fs.writeFileSync(here + '\\running', String(process.pid));
}
const task = TASK + (arm(n) === 'line' ? '\n' + LINE : '');
const s = { n, app: 'codex', arm: arm(n), model: MODEL, start: new Date().toISOString(), requests: 0, input: 0, cached: 0, output: 0, first: 0, calls: [], end: '', before };
const log = fs.createWriteStream(out + '.jsonl');
const env = { ...process.env }; for (const k of Object.keys(env)) if (/^(ORCA|CLAUDE|CODEX|ANTHROPIC|OPENAI)/i.test(k)) delete env[k];
let child, over = '', mock; const seen = [];
const kill = () => spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
const stop = (why) => { if (!over) { over = why; kill(); } };
if (dry) {
  mock = http.createServer((q, r) => { let b = ''; q.on('data', (d) => (b += d)).on('end', () => {
    if (!/\/responses/.test(q.url)) { r.writeHead(200, { 'content-type': 'application/json' }); return r.end('{"data":[],"models":[]}'); }
    seen.push(JSON.parse(b)); r.writeHead(200, { 'content-type': 'text/event-stream' }); const e = (t, d) => r.write(`event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`);
    const id = 'resp_' + seen.length; e('response.created', { response: { id } });
    e('response.output_item.done', { output_index: 0, item: { type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'ok', annotations: [] }] } });
    e('response.completed', { response: { id, usage: { input_tokens: 5, input_tokens_details: { cached_tokens: 0 }, output_tokens: 1, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 6 } } }); r.end(); }); });
  await new Promise((r) => mock.listen(38772, '127.0.0.1', r));
}
const timer = setTimeout(() => stop(`longer than ${dry ? 1 : MINUTES} minutes`), (dry ? 1 : MINUTES) * 60000);
const cfg = { model_reasoning_effort: 'low', 'memories.generate_memories': false, ...(dry ? { model_provider: 'standin', 'model_providers.standin': { name: 'standin', base_url: 'http://127.0.0.1:38772/v1', wire_api: 'responses', requires_openai_auth: false } } : {}) };
child = spawn(CODEX, ['app-server'], { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
const send = (m) => child.stdin.write(JSON.stringify(m) + '\n');
send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'wait_test', version: '1' }, capabilities: { experimentalApi: true } } });
readline.createInterface({ input: child.stdout }).on('line', (l) => { let j; try { j = JSON.parse(l); } catch { return; }
  if (!/delta/i.test(j.method ?? '')) log.write(JSON.stringify({ at: new Date().toISOString(), ...j }) + '\n');
  const p = j.params ?? {};
  if (j.error) { s.end = 'error ' + JSON.stringify(j.error).slice(0, 300); child.stdin.end(); }
  if (j.id === 1 && j.result) { send({ method: 'initialized' }); send({ id: 2, method: 'thread/start', params: { model: MODEL, cwd, approvalPolicy: 'never', sandbox: 'danger-full-access', ephemeral: true, config: cfg } }); }
  if (j.id === 2 && j.result) send({ id: 3, method: 'turn/start', params: { threadId: j.result.thread.id, effort: 'low', input: [{ type: 'text', text: task }] } });
  if (j.method && j.id !== undefined) send({ id: j.id, error: { code: -32601, message: 'not supported' } });
  if (j.method === 'thread/tokenUsage/updated') { const u = p.tokenUsage.last; s.requests++; s.first ||= u.inputTokens; s.input += u.inputTokens; s.cached += u.cachedInputTokens; s.output += u.outputTokens; if (s.input > CAP) stop('over 1 million input tokens'); }
  if (j.method === 'item/completed') { const i = p.item; if (i.type === 'commandExecution') s.calls.push(`$ ${String(i.command).slice(0, 160)} (${i.durationMs ?? '?'} ms, exit ${i.exitCode})`); else if (i.type === 'agentMessage') s.says = i.text.slice(0, 600); else s.calls.push(i.type); }
  if (j.method === 'turn/completed') { s.end = p.turn.status + (p.turn.error ? ' ' + JSON.stringify(p.turn.error).slice(0, 300) : ''); child.stdin.end(); setTimeout(() => { if (child.exitCode === null) kill(); }, 4000); }
});
let err = ''; child.stderr.on('data', (d) => (err += d));
child.on('close', () => {
  clearTimeout(timer); mock?.close(); mock?.closeAllConnections();
  s.stop = new Date().toISOString(); s.seconds = Math.round((Date.parse(s.stop) - Date.parse(s.start)) / 1000); if (over) s.end = 'STOPPED: ' + over;
  if (!dry) { let v = {}; try { v = JSON.parse(fs.readFileSync(cwd + '\\answer.json', 'utf8').replace(/^\uFEFF/, '')); } catch {} s.score = `${Object.entries(KEY).filter(([k, w]) => String(v[k]).trim() === w).length}/${Object.keys(KEY).length}`; s.dirty = git(cwd, 'status', '--short'); fs.rmSync(here + '\\running', { force: true }); fs.appendFileSync(here + '\\results.jsonl', JSON.stringify(s) + '\n'); }
  else { const t = JSON.stringify(seen[0] ?? {}); s.sent = { requests: seen.length, model: seen[0]?.model, line: t.includes('Never check every second') }; }
  if (!/^completed/.test(s.end)) s.err = err.slice(-600);
  log.end(() => { console.log(JSON.stringify(s, null, 1)); process.exit(0); });
});
