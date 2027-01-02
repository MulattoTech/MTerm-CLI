// SPDX-License-Identifier: MIT
// Explicit owner-selected knowledge root; no agent launch, network, or settings changes.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fail } from './errors.js';

const topics = new Set([
  'audit.worker-result',
  'worker.release-unknown',
  'inventory.incomplete',
  'mail.inspect',
  'recovery.uncertain',
  'workspace.retention',
  'automation.precheck',
  'resource.accounting',
  'version.authority',
]);
const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const hex = /^[0-9a-f]{64}$/;
function inside(root: string, file: string) {
  const rel = path.relative(root, file);
  return !!rel && !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
}
async function bounded(root: string, rel: string, limit: number): Promise<Buffer> {
  if (!/^[a-zA-Z0-9._/-]+$/.test(rel) || rel.split('/').some((x) => !x || x === '.' || x === '..'))
    fail('KNOWLEDGE_SCOPE', 'Invalid knowledge path.');
  const file = await fs.realpath(path.join(root, rel));
  if (!inside(root, file)) fail('KNOWLEDGE_SCOPE', 'Knowledge source is outside the pinned root.');
  const handle = await fs.open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > limit) fail('KNOWLEDGE_LIMIT', 'Knowledge source exceeds size limit.');
    const b = Buffer.alloc(limit + 1);
    const { bytesRead } = await handle.read(b, 0, b.length, 0);
    if (bytesRead > limit || bytesRead !== stat.size)
      fail('KNOWLEDGE_LIMIT', 'Knowledge source changed or exceeds size limit.');
    return b.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}
function parse(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fail('KNOWLEDGE_FORMAT', 'Malformed knowledge data.');
  }
}
function object(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail('KNOWLEDGE_FORMAT', 'Expected knowledge object.');
  return v as Record<string, unknown>;
}
export async function knowledgePreflight(rootPath: string, pin: string, version: string, topic: string) {
  if (!path.isAbsolute(rootPath) || !hex.test(pin) || !/^\d+\.\d+\.\d+$/.test(version) || !topics.has(topic))
    fail(
      'USAGE',
      'Require absolute knowledge root, lowercase manifest SHA-256, installed version and known topic.',
    );
  const root = await fs.realpath(rootPath);
  const manifestBytes = await bounded(root, 'PUBLIC-MANIFEST.json', 2_000_000);
  if (hash(manifestBytes) !== pin) fail('KNOWLEDGE_INTEGRITY', 'Pinned public manifest mismatch.');
  const manifest = object(parse(manifestBytes));
  async function checked(rel: string, limit: number) {
    const expected = Object.hasOwn(manifest, rel) ? manifest[rel] : undefined;
    if (typeof expected !== 'string' || !hex.test(expected))
      fail('KNOWLEDGE_INTEGRITY', 'Source is not manifest-bound.');
    const b = await bounded(root, rel, limit);
    if (hash(b) !== expected) fail('KNOWLEDGE_INTEGRITY', 'Knowledge source integrity mismatch.');
    return b;
  }
  const pointer = await bounded(root, 'cli/CURRENT', 128);
  if (pointer.toString('utf8').trim() !== version) fail('KNOWLEDGE_VERSION', 'Version mismatch.');
  const registry = object(parse(await checked('operational/cards.json', 128_000)));
  if (registry.version !== version || !Array.isArray(registry.topics))
    fail('KNOWLEDGE_VERSION', 'Version mismatch.');
  const matches = registry.topics.map(object).filter((c) => c.id === topic);
  if (matches.length !== 1) fail('KNOWLEDGE_FORMAT', 'Expected exactly one topic.');
  const card = matches[0]!;
  if (
    typeof card.summary !== 'string' ||
    !Array.isArray(card.refs) ||
    card.refs.length < 1 ||
    card.refs.length > 8
  )
    fail('KNOWLEDGE_FORMAT', 'Invalid bounded procedure.');
  const sources: string[] = [];
  for (const raw of card.refs) {
    const r = object(raw);
    if (
      typeof r.path !== 'string' ||
      !(r.path.startsWith('cli/' + version + '/') || r.path === 'knowledge-v1/AUTHORITY.md') ||
      !r.path.endsWith('.md') ||
      typeof r.lines !== 'string' ||
      !/^\d+(?:-\d+)?$/.test(r.lines)
    )
      fail('KNOWLEDGE_SCOPE', 'Invalid procedure citation.');
    await checked(r.path, 512_000);
    sources.push(r.path + ':' + r.lines);
  }
  const packet = {
    version,
    topic,
    mode: 'procedure',
    guidance: card.summary,
    sources,
    authority: 'Reference only; no permission or runtime proof.',
  };
  const encoded = JSON.stringify(packet);
  if (Buffer.byteLength(encoded) > 1500) fail('KNOWLEDGE_LIMIT', 'Procedure exceeds bounded response.');
  return encoded;
}
type GateOptions = {
  root: string;
  pin: string;
  version: string;
  topic: string;
  family?: string;
  enabled?: string;
  session?: string;
  fast?: string;
  mode?: string;
  offpeakStart?: string;
  offpeakEnd?: string;
};
type GateResult =
  { decision: 'skip'; reason: string } | { decision: 'inject'; reason: string; packet: string };
const skip = (reason: string): GateResult => ({ decision: 'skip', reason });
const families = new Set(['codex', 'claude', 'antigravity', 'dsh']);
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/;
export async function knowledgeGate(o: GateOptions, now = Date.now()): Promise<GateResult> {
  if (o.enabled !== 'on') return skip('disabled');
  if (o.session !== 'new') return skip('existing-or-unverified-session');
  if (o.fast !== 'off') return skip('fast-not-confirmed-off');
  if (o.mode !== 'canary') return skip('production-hold');
  if (!o.family || !families.has(o.family) || !topics.has(o.topic)) return skip('unqualified-lane');
  if (o.family === 'codex' && o.topic === 'workspace.retention') return skip('performance-regression');
  if (o.family === 'dsh') {
    const start = o.offpeakStart,
      end = o.offpeakEnd;
    if (!start || !end || !timestamp.test(start) || !timestamp.test(end)) return skip('offpeak-unconfirmed');
    const a = Date.parse(start),
      b = Date.parse(end);
    if (
      !Number.isFinite(a) ||
      !Number.isFinite(b) ||
      !Number.isFinite(now) ||
      b <= a ||
      now < a ||
      b - now < 120_000
    )
      return skip('outside-confirmed-offpeak');
  }
  if (!path.isAbsolute(o.root) || !hex.test(o.pin) || !/^\d+\.\d+\.\d+$/.test(o.version))
    fail('USAGE', 'Require absolute root, pinned manifest and version.');
  const root = await fs.realpath(o.root);
  const bytes = await bounded(root, 'PUBLIC-MANIFEST.json', 2_000_000);
  if (hash(bytes) !== o.pin) fail('KNOWLEDGE_INTEGRITY', 'Pinned public manifest mismatch.');
  const manifest = object(parse(bytes));
  const rel = 'operational/v2/promotion-matrix.json';
  const matrixBytes = await bounded(root, rel, 32_000);
  if (!Object.hasOwn(manifest, rel) || hash(matrixBytes) !== manifest[rel])
    fail('KNOWLEDGE_INTEGRITY', 'Promotion matrix integrity mismatch.');
  const matrix = object(parse(matrixBytes));
  if (
    matrix.schemaVersion !== 1 ||
    matrix.version !== o.version ||
    matrix.production !== 'hold' ||
    matrix.default !== 'no automatic injection'
  )
    fail('KNOWLEDGE_FORMAT', 'Unrecognized promotion policy.');
  const lanes = object(matrix.familyTopic);
  if (!Object.hasOwn(lanes, o.family)) return skip('unqualified-lane');
  const lane = object(lanes[o.family]);
  if (!Object.hasOwn(lane, o.topic) || lane[o.topic] !== 'next-canary-only') return skip('unqualified-lane');
  const packet = await knowledgePreflight(root, o.pin, o.version, o.topic);
  return { decision: 'inject', reason: 'matrix-qualified-canary', packet };
}
// Pure preparation only. The caller must establish the actual launch boundary and Fast state.
export async function prepareKnowledgeSpec(task: string, options: GateOptions): Promise<string> {
  const result = await knowledgeGate(options);
  return result.decision === 'inject'
    ? task + '\n\nOrca reference (not authorization):\n' + result.packet
    : task;
}
async function gateMain(args: string[]): Promise<number> {
  const allowed = new Set([
    '--root',
    '--manifest-sha256',
    '--version',
    '--topic',
    '--family',
    '--enabled',
    '--session',
    '--fast',
    '--mode',
    '--offpeak-start',
    '--offpeak-end',
  ]);
  const values = new Map<string, string>();
  if (args.length % 2 !== 0) fail('USAGE', 'Invalid gate arguments.');
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i]!,
      value = args[i + 1]!;
    if (!allowed.has(key) || values.has(key) || !value || value.startsWith('--'))
      fail('USAGE', 'Invalid gate arguments.');
    values.set(key, value);
  }
  const result = await knowledgeGate({
    root: values.get('--root') || '',
    pin: values.get('--manifest-sha256') || '',
    version: values.get('--version') || '',
    topic: values.get('--topic') || '',
    family: values.get('--family'),
    enabled: values.get('--enabled'),
    session: values.get('--session'),
    fast: values.get('--fast'),
    mode: values.get('--mode'),
    offpeakStart: values.get('--offpeak-start'),
    offpeakEnd: values.get('--offpeak-end'),
  });
  console.log(JSON.stringify(result));
  return 0;
}
export async function knowledgeMain(args: string[]): Promise<number> {
  if (args[0] === 'gate') return gateMain(args.slice(1));
  if (args.length !== 9 || args[0] !== 'preflight')
    fail(
      'USAGE',
      'Use knowledge preflight --root PATH --manifest-sha256 HASH --version VERSION --topic TOPIC.',
    );
  const values = new Map<string, string>();
  for (let i = 1; i < args.length; i += 2) {
    const key = args[i]!,
      value = args[i + 1]!;
    if (
      !['--root', '--manifest-sha256', '--version', '--topic'].includes(key) ||
      values.has(key) ||
      !value ||
      value.startsWith('--')
    )
      fail('USAGE', 'Invalid preflight arguments.');
    values.set(key, value);
  }
  console.log(
    await knowledgePreflight(
      values.get('--root')!,
      values.get('--manifest-sha256')!,
      values.get('--version')!,
      values.get('--topic')!,
    ),
  );
  return 0;
}
