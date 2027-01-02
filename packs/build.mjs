// SPDX-License-Identifier: MIT
// Builds the five packs into one folder, registers them there and writes ready client settings per job.
// Usage: node packs/build.mjs --out ABS_DIR [--corpus ABS_ORCA_KNOWLEDGE_DIR] [--orca ABS_ORCA_CLI_OR_JSON]
//   [--packs test-logs,pr-review,orca]
// --orca takes the commands from the Orca on this computer, so the orca pack answers for that version.
// --packs leaves every other pack out of the build and of the client settings.
// Writes only inside --out. Nothing is installed in a client.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { captured, fact, installed, refused, split } from './orca-commands.mjs';

const here = import.meta.dirname;
const repo = path.dirname(here);
const option = (name) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? undefined : process.argv[i + 1];
};
const outArg = option('--out');
if (!outArg || !path.isAbsolute(outArg)) throw new Error('--out needs an absolute folder.');
const out = path.resolve(outArg);
const corpus = option('--corpus');
const orca = option('--orca');
if (Number(process.versions.node.split('.')[0]) !== 24)
  throw new Error('Build with Node 24: packs run on the Node that builds their client settings.');
const sha = (data) => createHash('sha256').update(data).digest('hex');
const commit = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

const SHARED = {
  'test-logs': ['pack.mjs', 'logs.mjs', 'parse.mjs'],
  github: ['pack.mjs', 'github.mjs'],
  'pr-review': ['pack.mjs', 'github.mjs', 'logs.mjs', 'parse.mjs'],
  code: ['pack.mjs', 'git-lock.mjs'],
  orca: ['pack.mjs'],
};
/** Which packs an agent needs for its job. Fewer tools cost less context on every turn. */
export const JOBS = {
  build: ['code', 'test-logs', 'orca'],
  review: ['pr-review', 'code', 'test-logs'],
  'fix-ci': ['test-logs', 'github', 'code'],
  lead: ['orca', 'github'],
  // For Codex outside an orchestrator: one profile with everything that fits an ordinary coding chat.
  codex: ['code', 'pr-review', 'test-logs', 'github'],
};

const only = option('--packs')?.split(',') ?? Object.keys(SHARED);
const unknown = only.filter((id) => !SHARED[id]);
if (unknown.length)
  throw new Error(`No such pack: ${unknown.join(', ')}. Packs: ${Object.keys(SHARED).join(', ')}.`);

/** Puts the installed Orca's own command list in the payload; guide text and hidden commands stay from the pinned version. */
function useInstalled(payload, from) {
  const json = (name) => JSON.parse(payload.get(name).toString('utf8'));
  const { version, commands } = from.endsWith('.json') ? captured(from) : installed(from);
  if (!/^\d+\.\d+\.\d+/.test(version)) throw new Error(`Not an Orca version: ${version}`);
  const bad = refused(json('recipes.json'), commands);
  if (bad.length) throw new Error(`Orca ${version} would refuse these recipe lines:\n${bad.join('\n')}`);
  const index = json('index.json');
  const names = new Set(commands.map((c) => c.command));
  const hidden = index.commandFiles.flatMap(json).filter((c) => !names.has(c.c));
  for (const name of index.commandFiles) payload.delete(name);
  const files = split([...commands.map(fact), ...hidden.map((c) => ({ ...c, v: index.orcaVersion }))]);
  for (const [name, text] of files) payload.set(name, Buffer.from(text));
  const next = { orcaVersion: version, textVersion: index.orcaVersion, commandFiles: [...files.keys()] };
  payload.set('index.json', Buffer.from(JSON.stringify(next, null, 2) + '\n'));
}

const registry = { schemaVersion: 1, packs: [] };
for (const [id, shared] of Object.entries(SHARED).filter(([id]) => only.includes(id))) {
  const source = path.join(here, 'src', id);
  const target = path.join(out, 'packs', id);
  fs.mkdirSync(target, { recursive: true });
  const { tools, version } = JSON.parse(fs.readFileSync(path.join(source, 'pack.json'), 'utf8'));
  const payload = new Map(shared.map((f) => [f, fs.readFileSync(path.join(here, 'src', 'shared', f))]));
  for (const f of fs.readdirSync(source).sort())
    if (f !== 'pack.json') payload.set(f, fs.readFileSync(path.join(source, f)));
  if (id === 'orca' && orca) useInstalled(payload, orca);
  if (id === 'orca' && corpus) {
    // The website captures in the corpus carry no licence of their own, so they are read where they are, not copied.
    const dir = path.resolve(corpus);
    const index = JSON.parse(payload.get('index.json').toString('utf8'));
    const manifestSha256 = sha(fs.readFileSync(path.join(dir, 'PUBLIC-MANIFEST.json')));
    payload.set(
      'index.json',
      Buffer.from(JSON.stringify({ ...index, corpus: { dir, manifestSha256 } }, null, 2) + '\n'),
    );
  }
  const files = [];
  for (const [name, data] of payload) {
    if (data.length > 65536) throw new Error(`${id}/${name} is larger than the 64 KiB file limit.`);
    fs.writeFileSync(path.join(target, name), data);
    files.push({ path: name, sha256: sha(data) });
  }
  const manifest = JSON.stringify(
    {
      manifestVersion: 1,
      abiVersion: 1,
      id,
      version,
      source: { url: 'https://github.com/MulattoTech/MTerm-CLI', commit, license: 'MIT' },
      runtime: { kind: 'node-stdio-once', nodeMajor: 24, entry: 'worker.mjs' },
      platforms: ['win32-x64', 'linux-x64', 'darwin-arm64', 'darwin-x64'],
      dependencies: [],
      files,
      permissions: ['execute-unsandboxed'],
      tools,
    },
    null,
    1,
  );
  const manifestPath = path.join(target, 'manifest.json');
  fs.writeFileSync(manifestPath, manifest);
  registry.packs.push({ id, version, manifestPath, manifestSha256: sha(manifest) });
}
const registryPath = path.join(out, 'registry.json');
fs.writeFileSync(registryPath, JSON.stringify(registry, null, 2) + '\n');

const cli = path.join(repo, 'bin', 'mterm-cli.js');
const clients = path.join(out, 'clients');
fs.mkdirSync(clients, { recursive: true });
const toml = (s) => JSON.stringify(s);
for (const [job, all] of Object.entries(JOBS)) {
  const packs = all.filter((p) => only.includes(p));
  if (!packs.length) continue;
  const args = [cli, 'mcp', '--stdio', '--packs-only', '--root', out, '--pack-registry', registryPath];
  args.push('--allow-exec', ...packs.flatMap((p) => ['--allow-pack', p]));
  // Codex's code mode turns dashes in tool names into underscores; the router's short names have none.
  if (job === 'codex') args.push('--router');
  // alwaysLoad: Claude Code otherwise lists only the names, and the agent spends a turn on ToolSearch first.
  const server = { command: process.execPath, args, alwaysLoad: true };
  fs.writeFileSync(
    path.join(clients, `${job}.mcp.json`),
    JSON.stringify({ mcpServers: { mterm: server } }, null, 2) + '\n',
  );
  // Packs cannot declare themselves read-only in ABI 1, so Codex would ask before (or refuse) every call.
  // env_vars: gh finds its login through these.
  fs.writeFileSync(
    path.join(clients, `${job}.codex.toml`),
    [
      '[mcp_servers.mterm]',
      `command = ${toml(process.execPath)}`,
      `args = [${args.map(toml).join(', ')}]`,
      'env_vars = ["APPDATA", "LOCALAPPDATA", "USERPROFILE", "HOME"]',
      'default_tools_approval_mode = "approve"',
      '',
    ].join('\n'),
  );
  // dsh --patch FILE adds the server to any profile. JSON strings are valid YAML.
  fs.writeFileSync(
    path.join(clients, `${job}.dsh.yml`),
    [
      '- insert:',
      '    - id: mcp-mterm',
      "      name: '@deepseek-ai/dsh-mcp-client'",
      '      config:',
      '        serverName: mterm',
      '        transport: stdio',
      `        command: ${toml(process.execPath)}`,
      `        args: [${args.map(toml).join(', ')}]`,
      '',
    ].join('\n'),
  );
}
// The same tools from any shell, for agents without MCP: mterm-pack code read dir=ABS_DIR want=create_app
const callArgs = ['packs', 'call', '--registry', registryPath, '--allow-exec'];
fs.writeFileSync(
  path.join(out, 'mterm-pack.cmd'),
  `@"${process.execPath}" "${cli}" ${callArgs.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')} %*\r\n`,
);
const quoted = [process.execPath, cli, ...callArgs].map((a) => `'${a.replaceAll("'", `'\\''`)}'`).join(' ');
fs.writeFileSync(path.join(out, 'mterm-pack'), `#!/bin/sh\nexec ${quoted} "$@"\n`, { mode: 0o755 });
console.log(
  JSON.stringify(
    {
      commit,
      registry: registryPath,
      clients,
      packs: registry.packs.map((p) => `${p.id}@${p.version} ${p.manifestSha256.slice(0, 12)}`),
    },
    null,
    2,
  ),
);
