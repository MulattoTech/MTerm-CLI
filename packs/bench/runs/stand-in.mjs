// SPDX-License-Identifier: MIT
// AI-Change: 2027-01-01-bench-deepseek-runners (Anthropic / Claude; self-reported)
// Rehearses a run with a stand-in model on this computer and a made-up key, in a harness home of its own:
// nothing is billed and no sign-in is used. PROFILES_DIR is a copy of the harness's profiles folder without secrets.
// PLAN_FILE is JSON: [["tool name pattern", {input}], ...], asked for one after another.
// Usage: node packs/bench/runs/stand-in.mjs DSH_JS PROFILES_DIR CHECKOUT PATCH TASK_FILE PLAN_FILE
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const [, , dsh, profiles, checkout, patch, taskFile, planFile] = process.argv;
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mterm-stand-in-'));
fs.cpSync(profiles, path.join(home, 'profiles'), { recursive: true });
fs.writeFileSync(path.join(home, 'profiles', 'acp', 'cordis.patch.yml'), '[]\n');
const plan = JSON.parse(fs.readFileSync(planFile, 'utf8'));
const seen = [];
let step = 0;
let tools;
const server = http.createServer((request, response) => {
  let body = '';
  request.on('data', (d) => (body += d));
  request.on('end', () => {
    if (!request.url.includes('/messages') || request.url.includes('count'))
      return response.writeHead(200, { 'content-type': 'application/json' }).end('{"data":[]}');
    const asked = JSON.parse(body);
    tools ??= asked.tools?.map((t) => t.name) ?? [];
    const last = JSON.stringify(asked.messages.at(-1)).match(/"tool_result".*/)?.[0];
    if (last) seen.push(`   -> ${last.replace(/\\n/g, ' ').slice(0, 420)}`);
    let call;
    while (!call && step < plan.length) {
      const [pattern, input] = plan[step++];
      const tool = asked.tools.find((t) => new RegExp(pattern).test(t.name));
      if (tool) call = { name: tool.name, input };
      else seen.push(`NOT OFFERED ${pattern}`);
    }
    if (call) seen.push(`CALL ${call.name} ${JSON.stringify(call.input).slice(0, 160)}`);
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const event = (type, data) =>
      response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    const usage = { input_tokens: 11, output_tokens: 1 };
    const id = `m${step}`;
    event('message_start', {
      message: { id, type: 'message', role: 'assistant', model: 'mock', content: [], usage },
    });
    event('content_block_start', {
      index: 0,
      content_block: call
        ? { type: 'tool_use', id: `toolu_${step}`, name: call.name, input: {} }
        : { type: 'text', text: '' },
    });
    event('content_block_delta', {
      index: 0,
      delta: call
        ? { type: 'input_json_delta', partial_json: JSON.stringify(call.input) }
        : { type: 'text_delta', text: 'ok' },
    });
    event('content_block_stop', { index: 0 });
    event('message_delta', {
      delta: { stop_reason: call ? 'tool_use' : 'end_turn' },
      usage: { output_tokens: 3 },
    });
    event('message_stop', {});
    response.end();
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const chat = spawn(
  process.execPath,
  [path.join(import.meta.dirname, 'acp.mjs'), 'run', dsh, checkout, patch, taskFile],
  {
    windowsHide: true,
    env: {
      ...process.env,
      DSH_HOME: home,
      DEEPSEEK_API_KEY: 'not-a-key',
      DEEPSEEK_BASE_URL: `http://127.0.0.1:${server.address().port}`,
      ACP_ROUTE: 'deepseek-official',
    },
  },
);
let text = '';
chat.stdout.on('data', (d) => (text += d));
chat.stderr.on('data', (d) => (text += d));
chat.on('close', (code) => {
  console.log(
    `exit ${code}, ${tools?.length ?? 0} tools\n${tools?.join(' ') ?? ''}\n${seen.join('\n')}\n${text}`,
  );
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(code ?? 1);
});
