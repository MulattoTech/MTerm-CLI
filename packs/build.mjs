// SPDX-License-Identifier: MIT
// Builds the five packs into one folder, registers them there and writes ready client settings per job.
// Usage: node packs/build.mjs --out ABS_DIR [--orca-notes ABS_FILE]
// Writes only inside --out. Nothing is installed in a client.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const here = import.meta.dirname;
const repo = path.dirname(here);
const option = (name) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? undefined : process.argv[i + 1];
};
const outArg = option('--out');
if (!outArg || !path.isAbsolute(outArg)) throw new Error('--out needs an absolute folder.');
const out = path.resolve(outArg);
const notes = option('--orca-notes');
const sha = (data) => createHash('sha256').update(data).digest('hex');
const commit = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

const SHARED = {
  'test-logs': ['pack.mjs'],
  github: ['pack.mjs', 'github.mjs'],
  'pr-review': ['pack.mjs', 'github.mjs'],
  code: ['pack.mjs'],
  orca: ['pack.mjs'],
};
/** Which packs an agent needs for its job. Fewer tools cost less context on every turn. */
export const JOBS = {
  build: ['code', 'test-logs', 'orca'],
  review: ['pr-review', 'code', 'test-logs'],
  'fix-ci': ['test-logs', 'github', 'code'],
  lead: ['orca', 'github'],
};

const registry = { schemaVersion: 1, packs: [] };
for (const [id, shared] of Object.entries(SHARED)) {
  const source = path.join(here, 'src', id);
  const target = path.join(out, 'packs', id);
  fs.mkdirSync(target, { recursive: true });
  const { tools, version } = JSON.parse(fs.readFileSync(path.join(source, 'pack.json'), 'utf8'));
  const payload = new Map(shared.map((f) => [f, fs.readFileSync(path.join(here, 'src', 'shared', f))]));
  for (const f of fs.readdirSync(source).sort())
    if (f !== 'pack.json') payload.set(f, fs.readFileSync(path.join(source, f)));
  if (id === 'orca' && notes) {
    const index = JSON.parse(payload.get('index.json').toString('utf8'));
    payload.set(
      'index.json',
      Buffer.from(JSON.stringify({ ...index, notesFile: path.resolve(notes) }, null, 2) + '\n'),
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
for (const [job, packs] of Object.entries(JOBS)) {
  const args = [
    cli,
    'mcp',
    '--stdio',
    '--packs-only',
    '--root',
    out,
    '--pack-registry',
    registryPath,
    '--allow-exec',
    ...packs.flatMap((p) => ['--allow-pack', p]),
  ];
  fs.writeFileSync(
    path.join(clients, `${job}.mcp.json`),
    JSON.stringify({ mcpServers: { mterm: { command: process.execPath, args } } }, null, 2) + '\n',
  );
  const toml = (s) => JSON.stringify(s);
  fs.writeFileSync(
    path.join(clients, `${job}.codex.toml`),
    `[mcp_servers.mterm]\ncommand = ${toml(process.execPath)}\nargs = [${args.map(toml).join(', ')}]\n`,
  );
}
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
