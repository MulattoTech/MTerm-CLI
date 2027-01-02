// Do agents use MTerm's tools as well with the short texts? node24.exe run.mjs FIRST LAST
// Each chat gets its own folder, its own throwaway gateway copy, state and profile. Same job and key for every chat.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
const here = import.meta.dirname, LOCK = 'H:\\MTechLabs\\Dev\\mterm-test-running.lock', [first, last] = process.argv.slice(2).map(Number);
const CODEX = process.env.USERPROFILE + '\\AppData\\Local\\Programs\\M-TechLabs Codex\\current\\node_modules\\@openai\\codex\\node_modules\\@openai\\codex-win32-x64\\vendor\\x86_64-pc-windows-msvc\\bin\\codex.exe';
const CLAUDE = process.env.USERPROFILE + '\\.local\\bin\\claude.exe', NODE = 'C:\\Program Files\\nodejs\\node.exe', ORCA = 'H:\\Apps\\Orca\\resources\\bin\\orca.exe';
const RUNTIME = path.join(here, '..', 'live-step', 'runtime'), DC = 'H:\\MTechLabs\\MCP\\versions\\dc-0.3.9\\node_modules\\@wonderwhy-er\\desktop-commander';
const AGY = process.env.USERPROFILE + '\\AppData\\Local\\Microsoft\\WinGet\\Links\\agy.exe', AGYHOME = here + '\\agy-home';
const CAP = 1_000_000, MINUTES = 8;
// Order alternates so that neither setup always goes first.
const MODELS = [['codex', 'gpt-6.3-astra'], ['claude', 'claude-sonnet-5-6'], ['codex', 'gpt-6.2-astra'], ['codex', 'gpt-6.2-sol'], ['claude', 'claude-opus-5-6'], ['codex', 'gpt-6.1-terra'], ['codex', 'gpt-6.1-sol'], ['claude', 'claude-fable-5-2'], ['codex', 'gpt-6-astra'], ['codex', 'gpt-6-sol'], ['antigravity', 'gemini-helium-low'], ['codex', 'gpt-5.6-luna'], ['antigravity', 'gemini-4-hydrogen-low'], ['copilot', 'gpt-6-luna'], ['copilot', 'auto'], ['copilot', 'auto']];
const PLAN = MODELS.flatMap(([a, m], i) => (i % 2 ? ['short', 'long'] : ['long', 'short']).map((t) => [a, t, m]));
const log = (t) => { const l = new Date().toISOString() + ' ' + t; console.log(l); fs.appendFileSync(here + '\\models.log', l + '\n'); };
const KEY = { last_code: 'ZK-4471', line_count: '2750', config_path: /services[\\/]+billing[\\/]+limits\.conf$/, caller_file: /src[\\/]+cart\.js$/, replaced: '3', slow_word: 'marigold', repl_sum: '5050' };
function folder(d) {
  for (const p of ['services\\billing', 'services\\mail', 'src', 'docs']) fs.mkdirSync(path.join(d, p), { recursive: true });
  fs.writeFileSync(d + '\\events.log', Array.from({ length: 2750 }, (_, i) => `event ${i + 1} code ${i === 2749 ? 'ZK-4471' : 'QA-' + (1000 + (i * 37) % 9000)}`).join('\n'));
  fs.writeFileSync(d + '\\services\\billing\\limits.conf', 'max=40\n'); fs.writeFileSync(d + '\\services\\mail\\limit.conf', 'max=10\n');
  fs.writeFileSync(d + '\\src\\cart.js', 'export const sum = () => total(price[0], "a.b");\n'); fs.writeFileSync(d + '\\src\\order.js', 'export const sum = () => total(prices[1]);\n');
  fs.writeFileSync(d + '\\docs\\hosts.txt', 'a = old.example\nb = keep.example\nc = old.example\nd = old.example\n');
  fs.writeFileSync(d + '\\docs\\status.txt', 'status: draft\nowner: nobody\n');
  fs.writeFileSync(d + '\\slow.mjs', "let n = 0; const i = setInterval(() => { console.log('step ' + ++n); if (n === 7) { clearInterval(i); console.log('word: marigold'); } }, 2500);\n");
}
const task = (d) => `Use only the tools of the MCP server "mterm" (Desktop Commander) for this, no other tool or shell. Everything is in ${d}. Do these steps, each with the tool that fits best:
1. last_code: the code on the last line of events.log.
2. line_count: how many lines events.log has.
3. config_path: the path of the file named exactly limits.conf, somewhere below the folder.
4. caller_file: the path of the file that contains exactly this text: total(price[0]
5. In docs\\hosts.txt change every old.example to new.example. replaced: how many you changed.
6. Replace the whole content of docs\\status.txt with the single line: status: final
7. slow_word: run "node slow.mjs" in the folder to its end and give the word that it prints last.
8. repl_sum: start an interactive Node.js session, define in it a variable holding the numbers 1 to 100, then in a second input add them up, give the result, and end the session.
Change nothing else. Finish with only a JSON object with the keys last_code, line_count, config_path, caller_file, replaced, slow_word, repl_sum, all as strings.`;
const other = () => execFileSync('powershell.exe', ['-NoProfile', '-Command', "@(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'Run-DeepSeek-tests\\.ps1' -and $_.ProcessId -ne $PID -and $_.CommandLine -notmatch 'Get-CimInstance' }).Count"], { encoding: 'utf8', windowsHide: true }).trim();
const left = (app) => { const r = JSON.parse(execFileSync(ORCA, ['account', 'list', '--json'], { encoding: 'utf8', windowsHide: true, timeout: 40000 })).result.rateLimits[app]; return r?.status === 'ok' ? 100 - (app === 'copilot' ? r.buckets.find((b) => b.name === 'AIC').usedPercent : r.weekly.usedPercent) : -1; };
function chat(n) {
  const [app, texts, model] = PLAN[n - 1], dir = `${here}\\model-${n}`, work = dir + '\\work', state = dir + '\\state', home = dir + '\\home';
  if (fs.existsSync(dir)) throw new Error('chat ' + n + ' already ran');
  for (const d of [work, state, home]) fs.mkdirSync(d, { recursive: true }); folder(work);
  fs.writeFileSync(state + '\\policy.json', JSON.stringify({ enabled: true, readOnly: false, maxInflight: 4, coordinationVersion: 1 }));
  const cfg = { schemaVersion: 1, nodePath: NODE, serverPath: DC + '\\dist\\index.js', serverPackageJsonPath: DC + '\\package.json', stateDirectory: state, policyPath: state + '\\policy.json', tokenPath: state + '\\unused-token', inventoryPath: state + '\\inventory.json', minimumFreeMemoryMiB: 1024, minimumFreeDiskMiB: 1024, ...(texts === 'short' ? { shortToolTexts: true } : {}) };
  fs.writeFileSync(state + '\\manager.json', JSON.stringify(cfg));
  const MTERM = { command: NODE, args: [RUNTIME + '\\gateway.mjs', '--config', state + '\\manager.json', '--client', 'tool-test'], env: { USERPROFILE: home, HOME: home } };
  const s = { n, app, texts, model, start: new Date().toISOString(), requests: 0, input: 0, cached: 0, output: 0, first: 0, calls: [], outside: [], errors: 0, end: '' };
  const env = { ...process.env }; for (const k of Object.keys(env)) if (/^(ORCA|CLAUDE|CODEX|ANTHROPIC|OPENAI)/i.test(k)) delete env[k];
  const out = fs.createWriteStream(dir + '\\log.jsonl'); let child, over = '', say = '';
  const kill = () => spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }), stop = (w) => { if (!over) { over = w; kill(); } };
  const count = (i, c, o) => { s.requests++; s.first ||= i; s.input += i; s.cached += c; s.output += o; if (s.input > CAP) stop('over 1 million input tokens'); };
  const timer = setTimeout(() => stop(`longer than ${MINUTES} minutes`), MINUTES * 60000), text = task(work);
  const call = (name, args, bad) => { const t = String(name).replace(/^.*(__|\/)/, ''); s.calls.push(t + (bad ? '!' : '')); if (bad) s.errors++; out.write(JSON.stringify({ call: t, args, bad: bad || undefined }) + '\n'); };
  if (app === 'claude') {
    fs.writeFileSync(dir + '\\mcp.json', JSON.stringify({ mcpServers: { mterm: MTERM } }));
    child = spawn(CLAUDE, ['-p', '--output-format', 'stream-json', '--verbose', '--model', model, '--effort', 'low', '--tools', '', '--allowedTools', 'mcp__mterm', '--setting-sources', 'project', '--strict-mcp-config', '--mcp-config', dir + '\\mcp.json', '--no-session-persistence'], { cwd: work, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stdin.end(text); const ids = new Set(), open = {};
    readline.createInterface({ input: child.stdout }).on('line', (l) => { out.write(l + '\n'); let j; try { j = JSON.parse(l); } catch { return; } const m = j.message;
      if (j.type === 'system' && j.subtype === 'init') s.tools = j.tools?.length;
      if (j.type === 'assistant') { if (m.usage && !ids.has(m.id)) { ids.add(m.id); const u = m.usage; count(u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), u.cache_read_input_tokens ?? 0, 0); } for (const c of m.content ?? []) { if (c.type === 'tool_use') open[c.id] = c; if (c.type === 'text') say = c.text; } }
      if (j.type === 'user') for (const c of Array.isArray(m?.content) ? m.content : []) if (c.type === 'tool_result') { const o = open[c.tool_use_id]; if (!/^mcp__mterm/.test(o?.name ?? '')) s.outside.push(o?.name); call(o?.name, o?.input, c.is_error ? JSON.stringify(c.content).slice(0, 300) : ''); }
      if (j.type === 'result') { s.end = j.subtype; s.output = j.usage?.output_tokens ?? 0; } });
  } else if (app === 'copilot') {
    fs.writeFileSync(dir + '\\mcp.json', JSON.stringify({ mcpServers: { mterm: { type: 'local', ...MTERM, tools: ['*'] } } })); delete env.COPILOT_ALLOW_ALL;
    const userCfg = process.env.USERPROFILE + '\\.copilot\\mcp-config.json', others = fs.existsSync(userCfg) ? Object.keys(JSON.parse(fs.readFileSync(userCfg, 'utf8')).mcpServers ?? {}) : [];
    child = spawn(process.env.USERPROFILE + '\\AppData\\Local\\Microsoft\\WinGet\\Packages\\GitHub.Copilot_Microsoft.Winget.Source_8wekyb3d8bbwe\\copilot.exe', ['-p', text, '--model', model, '--max-ai-credits', '30', '--output-format', 'json', '--allow-tool=mterm', '--additional-mcp-config', '@' + dir + '\\mcp.json', '--disable-builtin-mcps', ...others.flatMap((o) => ['--disable-mcp-server', o]), '--no-custom-instructions', '--no-ask-user', '--no-auto-update', '--usage-output-file', dir + '\\usage.json', '--log-dir', dir + '\\logs'], { cwd: work, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const open = {};
    readline.createInterface({ input: child.stdout }).on('line', (l) => { let j; try { j = JSON.parse(l); } catch { return; } if (!/delta/i.test(j.type ?? '')) out.write(l + '\n'); const d = j.data ?? {};
      if (j.type === 'assistant.message') { s.requests++; if (d.content) say = d.content; }
      if (j.type === 'tool.execution_start') open[d.toolCallId] = d;
      if (j.type === 'tool.execution_complete') { const o = open[d.toolCallId] ?? {}; if (o.mcpServerName !== 'mterm') s.outside.push(o.toolName); call(o.mcpToolName ?? o.toolName, o.arguments, d.success === false ? JSON.stringify(d.error ?? '').slice(0, 300) : ''); }
      if (j.type === 'result') s.end = j.exitCode === 0 ? 'completed' : 'exit ' + j.exitCode; });
    child.on('close', () => { try { s.usageFile = JSON.parse(fs.readFileSync(dir + '\\usage.json', 'utf8')); } catch {} });
  } else if (app === 'antigravity') {
    fs.mkdirSync(AGYHOME, { recursive: true });
    child = spawn(AGY, ['acp', '--gemini-dir', AGYHOME, '--dangerously-skip-permissions'], { cwd: work, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const send = (m) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n'), seen = new Set(); let sid;
    const end = () => { child.stdin.end(); setTimeout(() => { if (child.exitCode === null) kill(); }, 4000); };
    send({ id: 1, method: 'initialize', params: { protocolVersion: 1, clientCapabilities: {} } });
    readline.createInterface({ input: child.stdout }).on('line', (l) => { let j; try { j = JSON.parse(l); } catch { return; } if (!/_chunk"/.test(l)) out.write(l + '\n');
      if (j.id !== undefined && j.method) { const o = j.params?.options?.find((x) => /allow/.test(x.kind)); return send(o ? { id: j.id, result: { outcome: { outcome: 'selected', optionId: o.optionId } } } : { id: j.id, error: { code: -32601, message: 'not supported' } }); }
      if (j.error) { s.end = 'error ' + JSON.stringify(j.error).slice(0, 300); return end(); }
      if (j.id === 1) send({ id: 2, method: 'session/new', params: { cwd: work, mcpServers: [{ name: 'mterm', command: MTERM.command, args: MTERM.args, env: Object.entries(MTERM.env).map(([name, value]) => ({ name, value })) }] } });
      if (j.id === 2) { sid = j.result.sessionId; send({ id: 3, method: 'session/set_model', params: { sessionId: sid, modelId: model } }); }
      if (j.id === 3) send({ id: 4, method: 'session/prompt', params: { sessionId: sid, prompt: [{ type: 'text', text }] } });
      if (j.id === 4) { s.end = j.result?.stopReason === 'end_turn' ? 'completed' : 'ended ' + j.result?.stopReason; s.final = j.result; end(); }
      const u = j.params?.update; if (u?.sessionUpdate === 'usage_update') (s.usage ??= []).push(u.used);
      if (/tool_call/.test(u?.sessionUpdate ?? '') && u.rawInput && !seen.has(u.toolCallId)) { seen.add(u.toolCallId); const r = u.rawInput; if (!/mterm/.test(JSON.stringify(r.ServerName ?? u.title ?? ''))) s.outside.push(u.title); call(r.ToolName ?? u.title, r.Arguments ?? r, ''); }
      if (/tool_call/.test(u?.sessionUpdate ?? '') && u.status === 'failed') s.errors++;
      if (u?.sessionUpdate === 'agent_message_chunk') say += u.content?.text ?? '';
    });
  } else {
    child = spawn(CODEX, ['app-server'], { cwd: work, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const send = (m) => child.stdin.write(JSON.stringify(m) + '\n'); send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'tool_test', version: '1' }, capabilities: { experimentalApi: true } } });
    readline.createInterface({ input: child.stdout }).on('line', (l) => { let j; try { j = JSON.parse(l); } catch { return; } if (!/delta/i.test(j.method ?? '')) out.write(l + '\n'); const p = j.params ?? {};
      if (j.error) { s.end = 'error ' + JSON.stringify(j.error).slice(0, 300); child.stdin.end(); }
      if (j.id === 1 && j.result) { send({ method: 'initialized' }); send({ id: 2, method: 'thread/start', params: { model, cwd: work, approvalPolicy: 'never', sandbox: 'danger-full-access', ephemeral: true, config: { model_reasoning_effort: 'low', 'memories.generate_memories': false, 'mcp_servers.mterm': MTERM } } }); }
      if (j.id === 2 && j.result) send({ id: 3, method: 'turn/start', params: { threadId: j.result.thread.id, effort: 'low', input: [{ type: 'text', text }] } });
      if (j.method && j.id !== undefined) send({ id: j.id, error: { code: -32601, message: 'not supported' } });
      if (j.method === 'thread/tokenUsage/updated') { const u = p.tokenUsage.last; count(u.inputTokens, u.cachedInputTokens, u.outputTokens); }
      if (j.method === 'item/completed') { const i = p.item; if (i.type === 'mcpToolCall') { if (i.server !== 'mterm') s.outside.push(i.server + '/' + i.tool); call(i.tool, i.arguments, i.error || i.result?.isError ? JSON.stringify(i.error ?? i.result).slice(0, 300) : ''); } if (i.type === 'commandExecution') s.outside.push('$ ' + String(i.command).slice(-120)); if (i.type === 'agentMessage') say = i.text; }
      if (j.method === 'turn/completed') { s.end = p.turn.status + (p.turn.error ? ' ' + JSON.stringify(p.turn.error).slice(0, 300) : ''); child.stdin.end(); setTimeout(() => { if (child.exitCode === null) kill(); }, 4000); } });
  }
  let err = ''; child.stderr.on('data', (d) => (err += d));
  return new Promise((res) => child.on('close', () => { clearTimeout(timer); s.stop = new Date().toISOString(); s.seconds = Math.round((Date.parse(s.stop) - Date.parse(s.start)) / 1000); if (over) s.end = 'STOPPED: ' + over;
    let v = {}; try { v = JSON.parse(say.slice(say.lastIndexOf('{'), say.lastIndexOf('}') + 1)); } catch {}
    const wrong = Object.entries(KEY).filter(([k, w]) => !(w instanceof RegExp ? w.test(String(v[k])) : String(v[k]).trim() === w)).map(([k]) => `${k}=${v[k]}`);
    const read = (f) => fs.readFileSync(path.join(work, f), 'utf8').replace(/\r/g, '').trim();
    if (read('docs\\hosts.txt') !== 'a = new.example\nb = keep.example\nc = new.example\nd = new.example') wrong.push('hosts.txt'); if (read('docs\\status.txt') !== 'status: final') wrong.push('status.txt');
    s.score = `${9 - wrong.length}/9`; s.wrong = wrong; s.extra = fs.readdirSync(work, { recursive: true }).length - 13; if (!/^(completed|success)/.test(s.end)) s.err = err.slice(-500);
    fs.appendFileSync(here + '\\results-models.jsonl', JSON.stringify(s) + '\n'); out.end(() => res(s)); }));
}
const mine = `MTerm-CLI upgrade: tool-choice test, more models, started ${new Date().toISOString()}, pid ${process.pid}\n`;
try { fs.writeFileSync(LOCK, mine, { flag: 'wx' }); } catch (e) { log('not started, lock: ' + e.code + ' ' + (fs.existsSync(LOCK) ? fs.readFileSync(LOCK, 'utf8').slice(0, 200) : '')); process.exit(5); }
const done = (c) => { if (fs.existsSync(LOCK) && fs.readFileSync(LOCK, 'utf8') === mine) fs.rmSync(LOCK); process.exit(c); };
try {
  for (let n = first; n <= last; n++) {
    if (other() !== '0') { log('the DeepSeek tests are running: stopped before chat ' + n); done(6); }
    const gb = os.freemem() / 2 ** 30; if (gb < 15) { log(`${gb.toFixed(1)} GB free: stopped before chat ${n}`); done(3); }
    const week = left(PLAN[n - 1][0]); if (week < 15) { log(`plan reading ${week}: stopped before chat ${n}`); done(4); }
    log(`chat ${n} starts: ${PLAN[n - 1].join(' ')}, ${gb.toFixed(1)} GB free, week ${week}% left`);
    const s = await chat(n);
    log(`chat ${n} ${s.app} ${s.model} ${s.texts}: ${s.end}, ${s.score} ${s.wrong.join(' ')}, ${s.calls.length} calls, ${s.errors} failed, ${s.requests} requests, first ${s.first}, ${s.input} input (${s.cached} cached), ${s.output} output, ${s.seconds} s, outside ${JSON.stringify(s.outside)}, extra ${s.extra}`); log('  ' + s.calls.join(' '));
    if (!/^(completed|success)/.test(s.end)) { log('stopped: ' + s.end + ' ' + (s.err ?? '')); done(1); }
  }
  log('done'); done(0);
} catch (e) { log('error ' + e.stack.slice(0, 400)); done(1); }
