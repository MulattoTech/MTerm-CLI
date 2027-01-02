// SPDX-License-Identifier: MIT
// Modified: 2027-01-01-code-github-codex-packs; packs route adds the sentence that names the code and GitHub tools.
// Modified: 2027-01-01-pack-router; name the pack tool for a job's text, and describe a larger MCP server for the router.
// Modified: 2026-12-31-orca-tool-packs; call one approved pack tool from a shell.
// Modified: 2026-11-08-aug011-update-check; retain immutable verified payload snapshots and expose a read-only registry version.
// Modified: 2026-11-08-aug003-registry-persistence; preserve commit and lock-cleanup outcomes.
// Modified: 2026-11-08-aug012-resource-budgets; share native admission and cancellation, honor the owner runtime ceiling.
// Modified: 2026-11-08-aug003-pack-catalog; bounded discovery and connection-owned selection.
// AI-Change: 2026-11-07-aug001-pack-boundary (OpenAI / GPT-6 Astra Pro; self-reported)
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { FileService, FileWriteCleanupError } from './files.js';
import { ProcessService } from './processes.js';
import { RootPolicy } from './policy.js';
import { cancelled, fail, safeError, ToolError } from './errors.js';

const PROTOCOL = 'mterm-pack-stdio/1';
const MAX_BYTES = 65536;
const packId = z
  .string()
  .max(24)
  .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const version = z
  .string()
  .max(80)
  .regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/);
const relativeFile = z
  .string()
  .max(240)
  .refine((s) =>
    s.split('/').every((part) => /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(part) && !/[ .]$/.test(part)),
  );
const manifestSchema = z.strictObject({
  manifestVersion: z.literal(1),
  abiVersion: z.number().int(),
  id: packId,
  version,
  source: z.strictObject({
    url: z
      .string()
      .max(2048)
      .url()
      .refine((s) => {
        const u = new URL(s);
        return u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash;
      }),
    commit: z.string().regex(/^[a-f0-9]{40}$/),
    license: z
      .string()
      .min(1)
      .max(80)
      .regex(/^[A-Za-z0-9.+() -]+$/),
  }),
  runtime: z.strictObject({
    kind: z.literal('node-stdio-once'),
    nodeMajor: z.number().int(),
    entry: relativeFile,
  }),
  platforms: z.array(z.string().min(1).max(40)).min(1).max(16),
  dependencies: z
    .array(z.strictObject({ name: z.string().min(1).max(128), version, license: z.string().min(1).max(80) }))
    .max(32),
  files: z
    .array(z.strictObject({ path: relativeFile, sha256: digest }))
    .min(1)
    .max(16),
  permissions: z.array(z.string().min(1).max(80)).max(16),
  tools: z
    .array(
      z.strictObject({
        name: z
          .string()
          .max(24)
          .regex(/^[a-z][a-z0-9_]*$/),
        description: z
          .string()
          .min(1)
          .max(512)
          .regex(/^[^\x00-\x1f\x7f]*$/),
        inputSchema: z.record(z.string(), z.unknown()),
        outputSchema: z.record(z.string(), z.unknown()),
        timeoutMs: z.number().int().min(100).max(30000),
      }),
    )
    .min(1)
    .max(16),
});
type Manifest = z.infer<typeof manifestSchema>;
const registrationSchema = z.strictObject({
  id: packId,
  version,
  manifestPath: z.string().min(1).max(4096).refine(path.isAbsolute),
  manifestSha256: digest,
});
type Registration = z.infer<typeof registrationSchema>;
const registrySchema = z.strictObject({
  schemaVersion: z.literal(1),
  packs: z.array(registrationSchema).max(16),
});
type Registry = z.infer<typeof registrySchema>;

function json(text: string, code: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    fail(code, 'Expected a bounded JSON document.');
  }
}
function parsed<T>(schema: z.ZodType<T>, value: unknown, code: string): T {
  const result = schema.safeParse(value);
  if (!result.success) fail(code, 'Document does not match the supported contract.');
  return result.data;
}
function absolute(file: string): string {
  if (!path.isAbsolute(file) || file.length > 4096 || /[\x00-\x1f\x7f]/.test(file))
    fail('INVALID_PATH', 'Choose an explicit absolute file path.');
  return path.resolve(file);
}
function unique(values: string[], code: string) {
  if (new Set(values).size !== values.length) fail(code, 'Duplicate identifiers are not supported.');
}

/** A small, explicit JSON Schema subset: no references, code, regexes or remote resolution. */
function compileSchema(value: unknown, depth = 0, budget = { nodes: 0 }): z.ZodType {
  if (depth > 4 || ++budget.nodes > 128 || !value || typeof value !== 'object' || Array.isArray(value))
    fail('PACK_SCHEMA', 'Schema exceeds the supported structure limits.');
  const s = value as Record<string, unknown>;
  const allowed: Record<string, string[]> = {
    object: ['type', 'properties', 'required', 'additionalProperties'],
    string: ['type', 'minLength', 'maxLength'],
    number: ['type', 'minimum', 'maximum'],
    integer: ['type', 'minimum', 'maximum'],
    boolean: ['type'],
    array: ['type', 'items', 'minItems', 'maxItems'],
  };
  const keys = typeof s.type === 'string' && Object.hasOwn(allowed, s.type) ? allowed[s.type]! : undefined;
  if (!keys || Object.keys(s).some((key) => !keys.includes(key)))
    fail('PACK_SCHEMA', 'Unsupported schema type or keyword.');
  const limit = (key: string, fallback: number, ceiling: number) => {
    const n = s[key] ?? fallback;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > ceiling)
      fail('PACK_SCHEMA', 'Schema limit is invalid.');
    return n;
  };
  if (s.type === 'object') {
    if (
      s.additionalProperties !== false ||
      !s.properties ||
      typeof s.properties !== 'object' ||
      Array.isArray(s.properties) ||
      !Array.isArray(s.required) ||
      s.required.some((key) => typeof key !== 'string')
    )
      fail('PACK_SCHEMA', 'Objects require properties, required and additionalProperties:false.');
    const properties = s.properties as Record<string, unknown>;
    const names = Object.keys(properties);
    const required = s.required as string[];
    if (
      names.length > 32 ||
      names.some(
        (name) =>
          !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(name) ||
          ['constructor', 'prototype', '__proto__'].includes(name),
      ) ||
      required.some((name) => !Object.hasOwn(properties, name))
    )
      fail('PACK_SCHEMA', 'Invalid object property or required key.');
    unique(required, 'PACK_SCHEMA');
    const shape: Record<string, z.ZodType> = Object.create(null);
    for (const name of names) {
      const schema = compileSchema(properties[name], depth + 1, budget);
      shape[name] = required.includes(name) ? schema : schema.optional();
    }
    return z.strictObject(shape);
  }
  if (s.type === 'string') {
    const min = limit('minLength', 0, 4096),
      max = limit('maxLength', 4096, 4096);
    if (min > max) fail('PACK_SCHEMA', 'Invalid string bounds.');
    return z.string().min(min).max(max);
  }
  if (s.type === 'array') {
    const min = limit('minItems', 0, 64),
      max = limit('maxItems', 64, 64);
    if (min > max) fail('PACK_SCHEMA', 'Invalid array bounds.');
    return z
      .array(compileSchema(s.items, depth + 1, budget))
      .min(min)
      .max(max);
  }
  if (s.type === 'boolean') return z.boolean();
  let number = s.type === 'integer' ? z.number().int() : z.number();
  for (const key of ['minimum', 'maximum']) {
    if (s[key] !== undefined && (typeof s[key] !== 'number' || !Number.isFinite(s[key])))
      fail('PACK_SCHEMA', 'Numeric bounds must be finite.');
  }
  if (s.minimum !== undefined) number = number.min(s.minimum as number);
  if (s.maximum !== undefined) number = number.max(s.maximum as number);
  if (typeof s.minimum === 'number' && typeof s.maximum === 'number' && s.minimum > s.maximum)
    fail('PACK_SCHEMA', 'Invalid numeric bounds.');
  return number;
}
function objectSchema(value: unknown): z.ZodObject {
  const schema = compileSchema(value);
  if (!(schema instanceof z.ZodObject)) fail('PACK_SCHEMA', 'Tool input and output must be objects.');
  return schema;
}

function catalogBudget(signal?: AbortSignal, deadline = Infinity) {
  cancelled(signal);
  if (performance.now() >= deadline)
    fail(
      'PACK_CATALOG_TIMEOUT',
      'Catalog validation exceeded its deadline; the previous snapshot is unchanged.',
    );
}

export async function capturePack(
  input: { manifestPath: string; manifestSha256: string },
  owner?: RootPolicy,
  signal?: AbortSignal,
  deadline = Infinity,
) {
  catalogBudget(signal, deadline);
  parsed(digest, input.manifestSha256, 'PACK_PIN');
  const selected = absolute(input.manifestPath);
  const file = owner ? await owner.resolve(selected) : selected;
  catalogBudget(signal, deadline);
  const files = await FileService.create(path.dirname(file), { maxBytes: MAX_BYTES });
  catalogBudget(signal, deadline);
  const read = await files.read({ path: file });
  catalogBudget(signal, deadline);
  if (read.version !== input.manifestSha256)
    fail('PACK_PIN', 'Manifest does not match the owner-selected SHA-256.');
  const manifest = parsed(manifestSchema, json(read.text, 'PACK_MANIFEST'), 'PACK_MANIFEST');
  if (manifest.abiVersion !== 1) fail('PACK_ABI', 'Only optional-pack ABI version 1 is supported.');
  if (manifest.runtime.nodeMajor !== 24 || Number(process.versions.node.split('.')[0]) !== 24)
    fail('PACK_RUNTIME', 'This pack boundary requires the selected Node.js 24 runtime.');
  if (
    !['win32-x64', 'linux-x64', 'darwin-arm64', 'darwin-x64'].includes(
      `${process.platform}-${process.arch}`,
    ) ||
    !manifest.platforms.includes(`${process.platform}-${process.arch}`)
  )
    fail('PACK_PLATFORM', 'Pack does not support this operating system and architecture.');
  if (manifest.permissions.length !== 1 || manifest.permissions[0] !== 'execute-unsandboxed')
    fail('PACK_PERMISSION', 'Version 1 supports only explicitly approved unsandboxed execution.');
  if (manifest.dependencies.length)
    fail('PACK_DEPENDENCY', 'External pack dependencies are not supported by this runtime.');
  unique(
    manifest.files.map((item) => item.path.toLowerCase()),
    'PACK_MANIFEST',
  );
  unique(
    manifest.tools.map((item) => item.name),
    'PACK_MANIFEST',
  );
  unique(manifest.platforms, 'PACK_MANIFEST');
  if (
    !manifest.runtime.entry.endsWith('.mjs') ||
    !manifest.files.some((item) => item.path === manifest.runtime.entry)
  )
    fail('PACK_MANIFEST', 'The .mjs entry must occur in the pinned file list.');
  for (const tool of manifest.tools) {
    objectSchema(tool.inputSchema);
    objectSchema(tool.outputSchema);
  }
  const payloadSnapshots: Readonly<{
    path: string;
    fullPath: string;
    sha256: string;
    bytes: number;
    text: string;
  }>[] = [];
  for (const item of manifest.files) {
    catalogBudget(signal, deadline);
    const target = path.resolve(files.policy.root, item.path);
    if (owner) await owner.resolve(target);
    catalogBudget(signal, deadline);
    const payload = await files.read({ path: target });
    catalogBudget(signal, deadline);
    if (payload.version !== item.sha256)
      fail('PACK_INTEGRITY', 'A declared payload file does not match its SHA-256.');
    // Full fatal UTF-8 reads preserve BOM/CRLF. Capture these verified bytes, never a second pathname read.
    const bytes = Buffer.from(payload.text, 'utf8');
    if (
      bytes.length !== payload.bytes ||
      createHash('sha256').update(bytes).digest('hex') !== payload.version
    )
      fail('PACK_INTEGRITY', 'The captured payload does not preserve the verified raw bytes.');
    payloadSnapshots.push(
      Object.freeze({
        path: item.path,
        fullPath: path.resolve(files.policy.root, payload.path),
        sha256: payload.version,
        bytes: payload.bytes,
        text: payload.text,
      }),
    );
  }
  const result = {
    manifest,
    manifestPath: await files.policy.resolve(file),
    manifestSha256: read.version,
    entry: await files.policy.resolve(manifest.runtime.entry),
    root: files.policy.root,
  };
  catalogBudget(signal, deadline);
  return { checked: result, payload: Object.freeze(payloadSnapshots) };
}

export async function inspectPack(
  input: { manifestPath: string; manifestSha256: string },
  owner?: RootPolicy,
  signal?: AbortSignal,
  deadline = Infinity,
) {
  return (await capturePack(input, owner, signal, deadline)).checked;
}

async function registryStore(file: string, write = false) {
  const selected = absolute(file);
  const files = await FileService.create(path.dirname(selected), { allowWrite: write, maxBytes: MAX_BYTES });
  return { files, file: await files.policy.resolve(selected, true) };
}
async function readStore(store: Awaited<ReturnType<typeof registryStore>>) {
  try {
    const read = await store.files.read({ path: store.file });
    const registry = parsed(registrySchema, json(read.text, 'PACK_REGISTRY'), 'PACK_REGISTRY');
    unique(
      registry.packs.map((item) => item.id),
      'PACK_REGISTRY',
    );
    return { registry, version: read.version };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return { registry: { schemaVersion: 1, packs: [] } as Registry, version: 'missing' };
  }
}
export async function readRegistrySnapshot(file: string, owner?: RootPolicy) {
  const selected = owner ? await owner.resolve(absolute(file), true) : file;
  const store = await registryStore(selected);
  return { path: store.file, ...(await readStore(store)) };
}
export async function readRegistry(file: string): Promise<Registry> {
  return (await readRegistrySnapshot(file)).registry;
}
type RegistryPhase =
  | 'lock-parent'
  | 'lock-acquire'
  | 'lock-identity'
  | 'read'
  | 'transform'
  | 'write'
  | 'lock-close'
  | 'lock-check'
  | 'lock-unlink';
type RegistryCommit = 'not_confirmed' | 'committed' | 'unchanged';
type RegistryCleanup = { phase: RegistryPhase; code: string };
function registryError(error: unknown) {
  const code = (error as NodeJS.ErrnoException)?.code;
  // These OS codes have fixed local diagnostics, never an arbitrary error body.
  if (code === 'EBUSY' || code === 'EIO' || code === 'ENOSPC' || code === 'EMFILE' || code === 'ENFILE')
    return { code, message: 'Operating-system file operation failed (' + code + ').' };
  return safeError(error);
}
function registryOutcome(
  primary: { phase: RegistryPhase; error: ReturnType<typeof safeError> } | undefined,
  commit: RegistryCommit,
  lock: 'removed' | 'retained' | 'not_acquired',
  cleanup: RegistryCleanup[],
) {
  const phase = primary?.phase ?? cleanup[0]!.phase;
  const code = primary?.error.code ?? 'PACK_REGISTRY_CLEANUP';
  const secondary = cleanup.length
    ? ' Cleanup failed: ' + cleanup.map((item) => item.phase + ' (' + item.code + ')').join('; ') + '.'
    : '';
  const message =
    'Registry ' +
    phase +
    ' failed (' +
    code +
    '); commit=' +
    commit +
    '; lock=' +
    lock +
    '. ' +
    (primary?.error.message ?? 'The registry outcome must be inspected before another apply.') +
    secondary;
  return Object.assign(new ToolError(code, message), {
    registryOutcome: Object.freeze({
      phase,
      commit,
      lock,
      cleanup: Object.freeze(cleanup.map((item) => Object.freeze({ ...item }))),
    }),
  });
}
async function changeRegistry(file: string, apply: boolean, transform: (registry: Registry) => Registry) {
  const store = await registryStore(file, apply);
  let phase: RegistryPhase = 'read';
  let commit: RegistryCommit = 'not_confirmed';
  const change = async () => {
    phase = 'read';
    const old = await readStore(store);
    phase = 'transform';
    const next = parsed(registrySchema, transform(old.registry), 'PACK_REGISTRY');
    unique(
      next.packs.map((item) => item.id),
      'PACK_REGISTRY',
    );
    const changed = JSON.stringify(next) !== JSON.stringify(old.registry);
    if (apply && changed) {
      phase = 'write';
      try {
        await store.files.write({
          path: store.file,
          expectedVersion: old.version,
          text: JSON.stringify(next, null, 2) + '\n',
        });
      } catch (error) {
        if (error instanceof FileWriteCleanupError) commit = 'committed';
        throw error;
      }
      commit = 'committed';
    } else {
      commit = 'unchanged';
    }
    return { schemaVersion: 1, applied: apply, changed, registry: store.file, packs: next.packs };
  };
  if (!apply) return change();
  const lock = await store.files.policy.resolve(store.file + '.lock', true);
  const parentPath = path.dirname(lock);
  const parent = await fs.lstat(parentPath);
  const checkParent = async () => {
    const checked = await store.files.policy.resolve(parentPath);
    const current = await fs.lstat(parentPath);
    if (
      path.relative(parentPath, checked) !== '' ||
      path.relative(parentPath, await fs.realpath(parentPath)) !== '' ||
      !current.isDirectory() ||
      current.isSymbolicLink() ||
      current.dev !== parent.dev ||
      current.ino !== parent.ino
    )
      fail('PACK_REGISTRY_LOCK_CHANGED', 'Registry lock parent identity changed.');
  };
  await checkParent();
  const handle = await fs.open(lock, 'wx', 0o600).catch((error) => {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      fail('PACK_REGISTRY_BUSY', 'Registry is locked; inspect the owning operation before retrying.');
    throw registryOutcome({ phase: 'lock-acquire', error: registryError(error) }, commit, 'not_acquired', []);
  });
  let identity: Awaited<ReturnType<typeof handle.stat>> | undefined;
  let primary: { phase: RegistryPhase; error: ReturnType<typeof safeError> } | undefined;
  let result: Awaited<ReturnType<typeof change>> | undefined;
  const cleanup: RegistryCleanup[] = [];
  let closed = false;
  let removed = false;
  try {
    phase = 'lock-identity';
    identity = await handle.stat();
    result = await change();
  } catch (error) {
    primary = { phase, error: registryError(error) };
  }
  // Even identity inspection failure must close the handle. Missing identity
  // never authorizes pathname deletion; preserve the primary operation outcome.
  try {
    await handle.close();
    closed = true;
  } catch (error) {
    cleanup.push({ phase: 'lock-close', code: registryError(error).code });
  }
  if (closed && identity) {
    const attempts = process.platform === 'win32' ? 5 : 1;
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        await checkParent();
        const checked = await store.files.policy.resolve(lock);
        const current = await fs.lstat(lock);
        if (
          path.relative(lock, checked) !== '' ||
          !current.isFile() ||
          current.isSymbolicLink() ||
          current.nlink !== 1 ||
          current.dev !== identity.dev ||
          current.ino !== identity.ino ||
          current.mode !== identity.mode ||
          current.size !== identity.size ||
          current.mtimeMs !== identity.mtimeMs
        )
          fail('PACK_REGISTRY_LOCK_CHANGED', 'Registry lock identity changed before cleanup.');
      } catch (error) {
        const safe = registryError(error);
        cleanup.push({
          phase: 'lock-check',
          code: ['LINK_REJECTED', 'OUTSIDE_ROOT', 'ENOENT'].includes(safe.code)
            ? 'PACK_REGISTRY_LOCK_CHANGED'
            : safe.code,
        });
        break;
      }
      try {
        await fs.unlink(lock);
        removed = true;
        break;
      } catch (error) {
        const code = registryError(error).code;
        if (attempt === attempts - 1 || (code !== 'EPERM' && code !== 'EBUSY')) {
          cleanup.push({ phase: 'lock-unlink', code });
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 25 * 2 ** attempt));
      }
    }
  }
  if (primary || cleanup.length)
    throw registryOutcome(primary, commit, removed ? 'removed' : 'retained', cleanup);
  return result!;
}

/** key=value words, typed by the tool's own schema, so no shell has to quote JSON. */
function callArguments(schema: Record<string, unknown>, words: string[]): Record<string, unknown> {
  const properties = (schema.properties ?? {}) as Record<
    string,
    { type?: string; items?: { type?: string } }
  >;
  const scalar = (type: string | undefined, value: string) => {
    if (type === 'boolean') return value === 'true' ? true : value === 'false' ? false : value;
    if (type === 'integer' || type === 'number') return value.trim() === '' ? value : Number(value);
    // The worker runs in the pack folder, so a relative path is resolved where the caller stands.
    return /^\.{1,2}($|[\\/])/.test(value) ? path.resolve(value) : value;
  };
  const result: Record<string, unknown> = Object.create(null);
  for (const word of words) {
    const at = word.indexOf('=');
    const key = word.slice(0, at);
    if (at < 1 || !Object.hasOwn(properties, key) || Object.hasOwn(result, key))
      fail('USAGE', 'Pass each input once as key=value. Inputs: ' + Object.keys(properties).join(', ') + '.');
    const value = word.slice(at + 1);
    const property = properties[key]!;
    result[key] =
      property.type === 'array'
        ? value.split(',').map((item) => scalar(property.items?.type, item))
        : scalar(property.type, value);
  }
  return { ...result };
}

/** Same admission, pins and limits as the MCP host: an approved registry entry, run once. */
async function callPack(args: string[]): Promise<number> {
  const roots: string[] = [];
  let registry: string | undefined;
  let allowExec = false;
  let i = 0;
  for (; i < args.length && args[i]!.startsWith('--'); i++) {
    if (args[i] === '--allow-exec') allowExec = true;
    else if (args[i] === '--registry' && !registry && args[i + 1]) registry = absolute(args[++i]!);
    else if (args[i] === '--root' && args[i + 1]) roots.push(absolute(args[++i]!));
    else fail('USAGE', 'Unknown, repeated or incomplete pack option.');
  }
  const [id, name, ...words] = args.slice(i);
  if (!registry || !id || !name)
    fail(
      'USAGE',
      'Use packs call --registry ABS_FILE --allow-exec [--root ABS_DIR] PACK TOOL [key=value ...].',
    );
  const jobs = await ProcessService.create(roots.length ? roots : [path.dirname(registry)], { allowExec });
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const catalog = await PackCatalog.create({ registry, allowPacks: [id], jobs });
    const tool = catalog.tools.find((item) => item.packId === id && item.name.endsWith('__' + name));
    if (!tool) {
      const reason = catalog.describe().diagnostics.find((item) => !item.id || item.id === id)?.error;
      fail(reason?.code ?? 'PACK_TOOL', reason?.message ?? 'No such pack or tool in this registry.');
    }
    const parsedInput = tool.inputSchema.safeParse(
      callArguments(effectiveSchema(tool.inputSchema, 'input') as Record<string, unknown>, words),
    );
    if (!parsedInput.success)
      fail(
        'USAGE',
        'Invalid input: ' +
          parsedInput.error.issues
            .slice(0, 4)
            .map((issue) => issue.path.join('.') + ' ' + issue.message)
            .join('; '),
      );
    const result = await tool.invoke(parsedInput.data, controller.signal);
    const text = result.text;
    // Text results are printed as text: escaped JSON would cost the reader more than it tells.
    console.log(
      Object.keys(result).length === 1 && Array.isArray(text)
        ? text.join('')
        : JSON.stringify(result, null, 2),
    );
    return 0;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    await jobs.close();
  }
}

/** Prints what to put in a job's text: the pack call that fits it, and the standing sentence when code or github is among the packs. */
async function routeMain(args: string[]): Promise<number> {
  const rest = [...args];
  const option = (name: string) => {
    const at = rest.indexOf(name);
    return at < 0 ? undefined : (rest.splice(at, 2)[1] ?? '');
  };
  const packs = option('--packs')?.split(',') ?? ['test-logs', 'pr-review', 'orca'];
  const repo = option('--repo');
  const dir = option('--dir');
  const json = rest.includes('--json');
  const codex = rest.includes('--codex');
  const [file, ...extra] = rest.filter((a) => a !== '--json' && a !== '--codex');
  if (
    !file ||
    extra.length ||
    packs.some((id) => !packId.safeParse(id).success) ||
    (repo !== undefined && !/^[\w.-]+\/[\w.-]+$/.test(repo)) ||
    (dir !== undefined && (!path.isAbsolute(dir) || /[\r\n]/.test(dir)))
  )
    fail(
      'USAGE',
      'Use packs route [--packs ID,ID] [--repo OWNER/NAME] [--dir ABS_CHECKOUT] [--codex|--json] FILE, or - to read the job from stdin.',
    );
  let text = '';
  if (file === '-') for await (const chunk of process.stdin.setEncoding('utf8')) text += chunk;
  else text = await fs.readFile(path.resolve(file), 'utf8');
  const { routeJob, routeLine } = await import('./pack-router.js');
  const picks = routeJob(text, packs, repo);
  if (json) console.log(JSON.stringify(picks));
  else {
    const line = routeLine(picks, codex ? 'mterm' : undefined, {
      packs,
      ...(dir ? { dir } : {}),
      ...(repo ? { repo } : {}),
    });
    if (line) console.log(line);
  }
  return 0;
}

export async function packsMain(args: string[]): Promise<number> {
  if (args[0] === 'call') return callPack(args.slice(1));
  if (args[0] === 'route') return routeMain(args.slice(1));
  if (args[0] === 'update') return (await import('./pack-updates.js')).packUpdateMain(args.slice(1));
  if (args[0] === 'help' || args[0] === '--help' || args.length === 0) {
    console.log(
      'Optional local packs (ABI 1)\n  packs inspect --manifest ABS_FILE --sha256 SHA256\n  packs install --manifest ABS_FILE --sha256 SHA256 --registry ABS_FILE [--apply]\n  packs uninstall --id ID --registry ABS_FILE [--apply]\n  packs list --registry ABS_FILE\n  packs call --registry ABS_FILE --allow-exec [--root ABS_DIR] PACK TOOL [key=value ...]\n  packs route [--packs ID,ID] [--repo OWNER/NAME] [--dir ABS_CHECKOUT] [--codex|--json] FILE|-\n  packs update --check --root ABS_DIR --manifest ABS_FILE --sha256 SHA256 --registry ABS_FILE --provenance ABS_FILE --provenance-sha256 SHA256\nUpdate checks compare selected local snapshots without installation or activation.\nInstall/uninstall preview by default; --apply changes only local registration. No download, dependency installation or execution.\nMCP execution additionally requires --pack-registry ABS_FILE --allow-exec --allow-pack ID; runs as your OS user without an OS sandbox.',
    );
    return 0;
  }
  const operation = args[0];
  const permitted: Record<string, string[]> = {
    inspect: ['--manifest', '--sha256'],
    install: ['--manifest', '--sha256', '--registry', '--apply'],
    uninstall: ['--id', '--registry', '--apply'],
    list: ['--registry'],
  };
  if (!operation || !Object.hasOwn(permitted, operation))
    fail('USAGE', 'Use packs inspect|install|uninstall|list|call|route|help.');
  const options = new Map<string, string>();
  for (let i = 1; i < args.length; i++) {
    const key = args[i]!;
    if (!permitted[operation]!.includes(key) || options.has(key))
      fail('USAGE', 'Unknown or repeated pack option.');
    const value = key === '--apply' ? 'true' : args[++i];
    if (!value || value.startsWith('--')) fail('USAGE', 'Pack option requires a value.');
    options.set(key, value);
  }
  const required = (key: string) => {
    const value = options.get(key);
    if (!value) fail('USAGE', 'Missing required pack option.');
    return value;
  };
  let result: unknown;
  if (operation === 'list') result = await readRegistry(required('--registry'));
  else if (operation === 'uninstall') {
    const id = parsed(packId, required('--id'), 'PACK_MANIFEST');
    result = await changeRegistry(required('--registry'), options.has('--apply'), (registry) => ({
      ...registry,
      packs: registry.packs.filter((item) => item.id !== id),
    }));
  } else {
    const checked = await inspectPack({
      manifestPath: required('--manifest'),
      manifestSha256: required('--sha256'),
    });
    if (operation === 'inspect')
      result = { schemaVersion: 1, ...checked, compatible: true, osSandbox: false, licenseVerified: false };
    else {
      const registration: Registration = {
        id: checked.manifest.id,
        version: checked.manifest.version,
        manifestPath: checked.manifestPath,
        manifestSha256: checked.manifestSha256,
      };
      result = await changeRegistry(required('--registry'), options.has('--apply'), (registry) => {
        const existing = registry.packs.find((item) => item.id === registration.id);
        if (existing && JSON.stringify(existing) !== JSON.stringify(registration))
          fail(
            'PACK_CONFLICT',
            'Pack ID already has a different registration; explicitly unregister it first.',
          );
        return existing ? registry : { ...registry, packs: [...registry.packs, registration] };
      });
    }
  }
  console.log(JSON.stringify(result, null, 2));
  return 0;
}

type PackTool = {
  packId: string;
  name: string;
  description: string;
  inputSchema: z.ZodObject;
  outputSchema: z.ZodObject;
  metadata: Record<string, unknown>;
  invoke: (args: unknown, signal?: AbortSignal) => Promise<Record<string, unknown>>;
};
type CatalogOptions = { registry: string; allowPacks: readonly string[]; jobs: ProcessService };
const catalogSchemas = {
  catalog: z.strictObject({
    id: packId.optional(),
    version: version.optional(),
    manifestSha256: digest.optional(),
    expectedRevision: digest.optional(),
  }),
  select: z.strictObject({
    expectedRevision: digest,
    selections: z
      .array(z.strictObject({ id: packId, version, manifestSha256: digest, enabled: z.boolean() }))
      .min(1)
      .max(16),
  }),
  refresh: z.strictObject({
    expectedRevision: digest,
    timeoutMs: z.number().int().min(1).max(30000).default(3000),
  }),
};
type CheckedPack = Awaited<ReturnType<typeof inspectPack>>;
function effectiveSchema(schema: z.ZodObject, io: 'input' | 'output') {
  return z.toJSONSchema(schema, { io });
}
type CompiledTool = {
  tool: Manifest['tools'][number];
  input: z.ZodObject;
  output: z.ZodObject;
  definition: {
    name: string;
    description: string;
    inputSchema: ReturnType<typeof effectiveSchema>;
    outputSchema: ReturnType<typeof effectiveSchema>;
  };
};
type CatalogEntry = {
  registration: Registration;
  ownerApproved: boolean;
  checked?: CheckedPack;
  compiled?: CompiledTool[];
  error?: ReturnType<typeof safeError>;
};
type Snapshot = {
  entries: CatalogEntry[];
  diagnostics: Array<{ id?: string; error: ReturnType<typeof safeError> }>;
};
const sameRegistration = (a: Registration, b: Registration) =>
  a.id === b.id &&
  a.version === b.version &&
  a.manifestPath === b.manifestPath &&
  a.manifestSha256 === b.manifestSha256;
function compiledTools(item: Registration, checked: CheckedPack): CompiledTool[] {
  const compiled = checked.manifest.tools.map((tool) => {
    const input = objectSchema(tool.inputSchema),
      output = objectSchema(tool.outputSchema);
    return {
      tool,
      input,
      output,
      definition: {
        name: `mterm_pack_${item.id}__${tool.name}`,
        description: `Owner-approved unsandboxed pack ${item.id}@${item.version}: ${tool.description}`,
        inputSchema: effectiveSchema(input, 'input'),
        outputSchema: effectiveSchema(output, 'output'),
      },
    };
  });
  if (Buffer.byteLength(JSON.stringify(compiled.map((tool) => tool.definition))) > 262144)
    fail('PACK_CATALOG_LIMIT', 'Effective schemas for one pack exceed 256 KiB; reduce the manifest.');
  return compiled;
}
export class PackCatalog {
  readonly schemas = catalogSchemas;
  private readonly registeredTools: PackTool[] = [];
  private readonly ceiling = new Map<string, Registration>();
  private readonly allowedPacks: Set<string>;
  private readonly instance = randomUUID();
  private generation = 0;
  private revision = '';
  private selected = new Set<string>();
  private snapshot: Snapshot = { entries: [], diagnostics: [] };
  private constructor(private readonly options: CatalogOptions) {
    this.allowedPacks = new Set(options.allowPacks);
  }
  get tools(): readonly PackTool[] {
    return this.registeredTools;
  }
  static async create(options: CatalogOptions): Promise<PackCatalog> {
    const catalog = new PackCatalog(options);
    try {
      catalog.snapshot = await catalog.readSnapshot(true, undefined, performance.now() + 3000);
      for (const entry of catalog.snapshot.entries) {
        if (!entry.ownerApproved || !entry.checked || !entry.compiled) continue;
        const item = entry.registration;
        catalog.ceiling.set(item.id, { ...item });
        catalog.selected.add(item.id);
        for (const compiled of entry.compiled) {
          catalog.registeredTools.push({
            packId: item.id,
            name: compiled.definition.name,
            description: compiled.definition.description,
            inputSchema: compiled.input,
            outputSchema: compiled.output,
            metadata: {
              'io.github.MulattoTech.MTerm-CLI/pack': {
                id: item.id,
                version: item.version,
                manifestSha256: item.manifestSha256,
                sourceCommit: entry.checked.manifest.source.commit,
                abiVersion: 1,
                protocol: PROTOCOL,
              },
            },
            invoke: (args, signal) =>
              catalog.invoke(item, compiled.tool, compiled.input, compiled.output, args, signal),
          });
        }
      }
    } catch (error) {
      catalog.snapshot = { entries: [], diagnostics: [{ error: safeError(error) }] };
    }
    catalog.advance();
    return catalog;
  }
  private async readSnapshot(
    initial: boolean,
    signal: AbortSignal | undefined,
    deadline: number,
  ): Promise<Snapshot> {
    const check = () => catalogBudget(signal, deadline);
    check();
    await this.options.jobs.policy.resolve(absolute(this.options.registry), true);
    check();
    const store = await registryStore(this.options.registry);
    check();
    const first = await readStore(store);
    check();
    const entries: CatalogEntry[] = [];
    let schemaBytes = 0;
    for (const item of first.registry.packs) {
      check();
      const entry: CatalogEntry = { registration: item, ownerApproved: false };
      const approved = this.ceiling.get(item.id);
      // Refresh observes unapproved registrations as metadata only. No payload reads or new grants.
      if (!initial && (!approved || !sameRegistration(approved, item))) {
        entry.error = {
          code: 'PACK_CEILING',
          message:
            'This exact registration was not admitted at startup. Review its pin and restart an explicitly approved host to enable it.',
        };
        entries.push(entry);
        continue;
      }
      try {
        if (!this.options.jobs.allowExec || !this.allowedPacks.has(item.id))
          fail('PACK_DENIED', 'Pack requires --allow-exec and an exact --allow-pack ID.');
        const checked = await inspectPack(item, this.options.jobs.policy, signal, deadline);
        check();
        if (checked.manifest.id !== item.id || checked.manifest.version !== item.version)
          fail('PACK_REGISTRY', 'Registry identity does not match the pinned manifest.');
        const compiled = compiledTools(item, checked);
        const bytes = Buffer.byteLength(JSON.stringify(compiled.map((tool) => tool.definition)));
        if (schemaBytes + bytes > 1048576)
          fail('PACK_CATALOG_LIMIT', 'Combined effective pack schemas exceed 1 MiB; select fewer packs.');
        schemaBytes += bytes;
        entry.checked = checked;
        entry.compiled = compiled;
        entry.ownerApproved = true;
      } catch (error) {
        check();
        if (!initial) throw error;
        entry.error = safeError(error);
      }
      entries.push(entry);
    }
    const last = await readStore(store);
    check();
    if (first.version !== last.version)
      fail('PACK_REGISTRY_CHANGED', 'Registry changed during discovery; retry an explicit refresh.');
    return { entries, diagnostics: [] };
  }
  private advance() {
    this.revision = createHash('sha256')
      .update(
        JSON.stringify({
          instance: this.instance,
          generation: ++this.generation,
          registrations: this.snapshot.entries.map((entry) => entry.registration),
          selected: [...this.selected].sort(),
        }),
      )
      .digest('hex');
  }
  private current(expected: string) {
    if (expected !== this.revision)
      fail(
        'PACK_CATALOG_STALE',
        'Catalog revision changed. Read mterm_tools_catalog and retry with its current revision.',
      );
  }
  isSelected(id: string): boolean {
    return (
      this.selected.has(id) &&
      this.snapshot.entries.some((entry) => entry.registration.id === id && entry.ownerApproved)
    );
  }
  private summary() {
    return {
      schemaVersion: 1,
      revision: this.revision,
      scope: 'stdio-connection',
      authenticatedClientIdentity: false,
      abiVersion: 1,
      protocol: PROTOCOL,
      osSandbox: false,
      licenseVerified: false,
      discovery:
        'explicit-refresh; startup execution ceiling; registration and pins rechecked before each call',
      resources: { supported: false, reason: 'ABI 1 is tools-only', entries: [] },
      prompts: { supported: false, reason: 'ABI 1 is tools-only', entries: [] },
      limits: {
        packs: 16,
        toolsPerPack: 16,
        manifestBytes: MAX_BYTES,
        detailSchemaBytes: 262144,
        combinedSchemaBytes: 1048576,
        refreshTimeoutMs: 30000,
      },
      packs: this.snapshot.entries.map((entry) => ({
        id: entry.registration.id,
        version: entry.registration.version,
        manifestSha256: entry.registration.manifestSha256,
        compatible: !!entry.checked,
        ownerApproved: entry.ownerApproved,
        selected: this.isSelected(entry.registration.id),
        ...(entry.checked
          ? { source: entry.checked.manifest.source, platforms: entry.checked.manifest.platforms }
          : {}),
        toolNames: entry.compiled?.map((tool) => tool.definition.name) ?? [],
        ...(entry.error ? { error: entry.error } : {}),
      })),
      diagnostics: [
        ...this.snapshot.diagnostics,
        ...this.snapshot.entries
          .filter((entry) => entry.error)
          .map((entry) => ({ id: entry.registration.id, error: entry.error! })),
      ],
    };
  }
  catalog(input: unknown = {}, signal?: AbortSignal) {
    cancelled(signal);
    const a = catalogSchemas.catalog.parse(input);
    if (a.expectedRevision) this.current(a.expectedRevision);
    const summary = this.summary();
    if (a.id === undefined) {
      if (a.version !== undefined || a.manifestSha256 !== undefined)
        fail('PACK_CATALOG_QUERY', 'Exact detail requires ID, version, manifestSha256 and expectedRevision.');
      return structuredClone(summary);
    }
    if (!a.version || !a.manifestSha256 || !a.expectedRevision)
      fail('PACK_CATALOG_QUERY', 'Exact detail requires ID, version, manifestSha256 and expectedRevision.');
    const entry = this.snapshot.entries.find((item) => item.registration.id === a.id);
    if (
      !entry ||
      entry.registration.version !== a.version ||
      entry.registration.manifestSha256 !== a.manifestSha256
    )
      fail(
        'PACK_VERSION',
        'The requested exact version/pin is absent from this snapshot; read the catalog again.',
      );
    const result = {
      ...summary,
      pack: {
        ...summary.packs.find((item) => item.id === a.id)!,
        tools: entry.compiled?.map((tool) => tool.definition) ?? [],
        resources: [],
        prompts: [],
      },
    };
    if (Buffer.byteLength(JSON.stringify(result)) > 393216)
      fail('PACK_CATALOG_LIMIT', 'Detail response exceeds 384 KiB; reduce manifest schema size.');
    return structuredClone(result);
  }
  select(input: unknown, signal?: AbortSignal) {
    cancelled(signal);
    const a = catalogSchemas.select.parse(input);
    this.current(a.expectedRevision);
    unique(
      a.selections.map((item) => item.id),
      'PACK_SELECTION',
    );
    for (const item of a.selections) {
      const approved = this.ceiling.get(item.id);
      const current = this.snapshot.entries.find((entry) => entry.registration.id === item.id);
      if (!approved || !current?.ownerApproved || !this.options.jobs.allowExec)
        fail(
          'PACK_DENIED',
          'Selection cannot extend the owner-approved startup ceiling; use an explicitly approved host.',
        );
      if (approved.version !== item.version || approved.manifestSha256 !== item.manifestSha256)
        fail('PACK_VERSION', 'Selection requires the exact catalog version and manifest SHA-256.');
    }
    cancelled(signal);
    for (const item of a.selections) {
      if (item.enabled) this.selected.add(item.id);
      else this.selected.delete(item.id);
    }
    this.advance();
    return this.catalog();
  }
  async refresh(input: unknown, signal?: AbortSignal) {
    const a = catalogSchemas.refresh.parse(input);
    cancelled(signal);
    this.current(a.expectedRevision);
    const deadline = performance.now() + a.timeoutMs;
    const next = await this.readSnapshot(false, signal, deadline);
    catalogBudget(signal, deadline);
    this.current(a.expectedRevision);
    // Nothing awaits between the final revision/budget checks and the state commit.
    this.selected = new Set(
      [...this.selected].filter((id) =>
        next.entries.some((entry) => entry.registration.id === id && entry.ownerApproved),
      ),
    );
    this.snapshot = next;
    this.advance();
    return this.catalog();
  }
  describe() {
    const summary = this.summary();
    return structuredClone({
      ...summary,
      configured: true,
      admitted: summary.packs
        .filter((entry) => entry.ownerApproved)
        .map(({ id, version, manifestSha256, source }) => ({ id, version, manifestSha256, source })),
    });
  }
  private async invoke(
    item: Registration,
    tool: Manifest['tools'][number],
    input: z.ZodObject,
    output: z.ZodObject,
    args: unknown,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    cancelled(signal);
    const deadline = performance.now() + tool.timeoutMs;
    const arguments_ = input.parse(args);
    if (!this.options.jobs.allowExec || !this.allowedPacks.has(item.id))
      fail('PACK_DENIED', 'Pack execution is not approved.');
    const guard = () => {
      cancelled(signal);
      if (!this.isSelected(item.id))
        fail(
          'PACK_DESELECTED',
          'This connection has deselected or lost this exact pack; inspect its catalog.',
        );
      if (performance.now() >= deadline) fail('PACK_TIMEOUT', 'Pack validation exceeded its time budget.');
    };
    guard();
    await this.options.jobs.policy.resolve(this.options.registry);
    const registered = (await readRegistry(this.options.registry)).packs.find(
      (entry) => entry.id === item.id,
    );
    if (!registered || JSON.stringify(registered) !== JSON.stringify(item))
      fail(
        'PACK_UNREGISTERED',
        'Pack registration changed; explicitly refresh the catalog. New versions require an approved host restart.',
      );
    const checked = await inspectPack(item, this.options.jobs.policy, signal);
    const id = randomUUID();
    const request =
      JSON.stringify({
        protocol: PROTOCOL,
        id,
        pack: item.id,
        version: item.version,
        tool: tool.name,
        arguments: arguments_,
      }) + '\n';
    if (Buffer.byteLength(request) > MAX_BYTES)
      fail('PACK_INPUT_LIMIT', 'Pack input exceeds the byte limit.');
    const remaining = Math.floor(deadline - performance.now());
    if (remaining < 100) fail('PACK_TIMEOUT', 'Pack validation exceeded its time budget.');
    cancelled(signal);
    const jobs = this.options.jobs;
    const session = await jobs.start(
      {
        command: process.execPath,
        args: [checked.entry],
        cwd: checked.root,
        timeoutMs: Math.min(remaining, jobs.budgets.maxRuntimeMs),
      },
      guard,
      signal,
    );
    let stdout = '',
      bytes = 0,
      cursor = 0;
    try {
      cancelled(signal);
      await jobs.input({ sessionId: session.sessionId, text: request });
      for (;;) {
        cancelled(signal);
        const state = jobs.output({ sessionId: session.sessionId, afterSeq: cursor, maxBytes: MAX_BYTES });
        if (state.timedOut || performance.now() > deadline)
          fail('PACK_TIMEOUT', 'Pack exceeded its time budget.');
        if (state.lostOutput) fail('PACK_OUTPUT_LIMIT', 'Pack output exceeded the retained byte budget.');
        for (const event of state.events) {
          bytes += Buffer.byteLength(event.text);
          if (bytes > MAX_BYTES) fail('PACK_OUTPUT_LIMIT', 'Pack output exceeded its byte budget.');
          if (event.stream === 'stdout') stdout += event.text;
        }
        cursor = state.nextSeq;
        if (!state.running && state.events.length === 0) {
          if (state.exitCode !== 0) fail('PACK_EXIT', 'Pack did not exit successfully.');
          break;
        }
        if (state.running && state.events.length === 0)
          await new Promise((resolve) => setTimeout(resolve, 20));
      }
      cancelled(signal);
      const envelope = parsed(
        z.strictObject({
          protocol: z.literal(PROTOCOL),
          id: z.literal(id),
          pack: z.literal(item.id),
          version: z.literal(item.version),
          result: z.unknown(),
        }),
        json(stdout, 'PACK_PROTOCOL'),
        'PACK_PROTOCOL',
      );
      return parsed(output, envelope.result, 'PACK_OUTPUT_SCHEMA') as Record<string, unknown>;
    } finally {
      if (jobs.output({ sessionId: session.sessionId }).running)
        await jobs.stop({ sessionId: session.sessionId });
    }
  }
}
