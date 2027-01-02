// SPDX-License-Identifier: MIT
// AI-Change: 2027-01-01-bench-deepseek-runners (Anthropic / Claude; self-reported)
// Opens one DeepSeek Harness chat in its ACP profile, the way an orchestrator does, with a per-run --patch file.
// `run` starts a paid model; `look` asks none. Every request to leave the sandbox is refused and listed.
// Usage: node packs/bench/runs/acp.mjs look|run DSH_JS CHECKOUT PATCH [TASK_FILE]
// ACP_ROUTE picks the model route (default deepseek-account, the saved sign-in); ACP_MODEL the model.
import fs from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';

const [, , step, dsh, checkout, patch, taskFile] = process.argv;
const model = JSON.stringify([
  process.env.ACP_ROUTE ?? 'deepseek-account',
  process.env.ACP_MODEL ?? 'deepseek-flash',
]);
const child = spawn(process.execPath, [dsh, '--profile', 'acp', '--patch', patch], {
  cwd: checkout,
  stdio: ['pipe', 'pipe', 'pipe'],
  windowsHide: true,
});
let errors = '';
child.stderr.on('data', (d) => (errors = (errors + d).slice(-3000)));
const open = new Map();
const send = (m) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
let id = 0;
const ask = (method, params, ms = 60000) =>
  new Promise((resolve, reject) => {
    const n = ++id;
    const timer = setTimeout(() => reject(new Error(`${method} gave no answer in time`)), ms);
    open.set(n, (m) => {
      clearTimeout(timer);
      if (m.error) reject(new Error(`${method}: ${JSON.stringify(m.error).slice(0, 600)}`));
      else resolve(m.result);
    });
    send({ id: n, method, params });
  });
const refused = [];
let rest = '';
child.stdout.setEncoding('utf8').on('data', (d) => {
  rest += d;
  for (let i; (i = rest.indexOf('\n')) >= 0; rest = rest.slice(i + 1)) {
    let m;
    try {
      m = JSON.parse(rest.slice(0, i));
    } catch {
      continue;
    }
    if (m.id !== undefined && !m.method) {
      open.get(m.id)?.(m);
      open.delete(m.id);
    } else if (m.method === 'session/request_permission') {
      const no = m.params.options?.find((o) => /reject/.test(o.kind));
      refused.push(String(m.params.toolCall?.title ?? '').slice(0, 200));
      const outcome = no ? { outcome: 'selected', optionId: no.optionId } : { outcome: 'cancelled' };
      send({ id: m.id, result: { outcome } });
    } else if (m.id !== undefined) send({ id: m.id, error: { code: -32601, message: 'not offered' } });
  }
});
// Ends only the process started here and its children.
const end = (code) => {
  if (process.platform === 'win32')
    spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true });
  else child.kill();
  process.exit(code);
};
const settle = (ms) => new Promise((r) => setTimeout(r, Number(process.env.ACP_SETTLE_MS ?? ms)));
try {
  await ask('initialize', { protocolVersion: 1, clientCapabilities: {} });
  const session = await ask('session/new', { cwd: checkout, mcpServers: [] });
  if (step === 'look') {
    console.log('options', JSON.stringify(session.configOptions ?? null).slice(0, 3500));
    await settle(4000);
    console.log('stderr', errors);
  }
  if (step === 'run') {
    const option = (session.configOptions ?? []).find((o) => o.id === 'model' || o.category === 'model');
    const pick = (option?.options ?? []).flatMap((o) => o.options ?? [o]).find((o) => o.value === model);
    if (!pick) throw new Error('the model is not offered');
    await ask('session/set_config_option', {
      sessionId: session.sessionId,
      configId: option.id,
      value: pick.value,
    });
    // Tool servers connect after the chat has opened.
    await settle(8000);
    const prompt = [{ type: 'text', text: fs.readFileSync(taskFile, 'utf8') }];
    const done = await ask('session/prompt', { sessionId: session.sessionId, prompt }, 12 * 60000);
    console.log(JSON.stringify({ stop: done.stopReason, refused }));
  }
  end(0);
} catch (error) {
  console.log(`FAILED ${error.message}\n${errors.slice(-1200)}`);
  end(1);
}
