// SPDX-License-Identifier: MIT
// AI-Change: 2027-01-01-pack-router (Anthropic / Claude; self-reported); one tool that finds and runs every tool left out of the list.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { cancelled, fail, ToolError } from './errors.js';
import { routeJob } from './pack-router.js';
import type { DesktopTextResult } from './desktop-commander-files.js';

const MAX_FILE = 262144;
const MAX_FRAME = 16777216;
const START_MS = 30000;
const toolSchema = z.object({
  name: z.string().regex(/^[A-Za-z0-9_.-]{1,128}$/),
  description: z.string().max(16384).default(''),
  inputSchema: z.record(z.string(), z.unknown()),
});
const upstreamSchema = z.strictObject({
  schemaVersion: z.literal(1),
  name: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
  command: z.string().refine(path.isAbsolute),
  args: z.array(z.string().max(4096)).max(64),
  tools: z.array(toolSchema).min(1).max(256),
});
export type Upstream = z.infer<typeof upstreamSchema>;
type Listed = z.infer<typeof toolSchema>;
type Run = (args: unknown, signal: AbortSignal) => Promise<DesktopTextResult>;
type Entry = Listed & { run: Run; pack?: string; fullName?: string };

/** The owner's description of a larger MCP server: how to start it, and its tool list as it was when the file was made. */
export async function readUpstream(file: string): Promise<Upstream> {
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > MAX_FILE)
    fail('UPSTREAM_FILE', 'The upstream file must be a JSON file of at most 256 KiB.');
  let value: unknown;
  try {
    value = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    fail('UPSTREAM_FILE', 'The upstream file is not valid JSON.');
  }
  const parsed = upstreamSchema.safeParse(value);
  if (!parsed.success) fail('UPSTREAM_FILE', 'The upstream file does not match the supported contract.');
  return parsed.data;
}

type Message = {
  id?: number | string;
  method?: string;
  result?: Record<string, unknown>;
  error?: { message?: unknown };
};
type Waiting = { resolve: (value: Record<string, unknown>) => void; reject: (error: unknown) => void };
/** A stdio MCP client for one server. The server starts at the first call, not before, and ends with this host. */
class UpstreamServer {
  private child?: ChildProcessWithoutNullStreams;
  private ready?: Promise<void>;
  private readonly waiting = new Map<number, Waiting>();
  private nextId = 0;
  private closed = false;
  constructor(private readonly upstream: Upstream) {}

  async call(name: string, args: unknown, signal: AbortSignal): Promise<DesktopTextResult> {
    await (this.ready ??= this.start());
    cancelled(signal);
    const result = await this.request('tools/call', { name, arguments: args }, signal);
    if (!Array.isArray(result.content))
      fail('UPSTREAM_ANSWER', `${this.upstream.name} sent an answer without content.`);
    return result as unknown as DesktopTextResult;
  }

  private async start(): Promise<void> {
    if (this.closed) fail('UPSTREAM_CLOSED', 'This host is shutting down.');
    const child = spawn(this.upstream.command, this.upstream.args, { stdio: 'pipe', windowsHide: true });
    this.child = child;
    const parts: string[] = [];
    let held = 0;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      const lines = chunk.split('\n');
      for (const [i, line] of lines.entries()) {
        parts.push(line);
        held += line.length;
        if (held > MAX_FRAME) return void child.kill();
        if (i === lines.length - 1) break;
        this.receive(parts.join(''));
        parts.length = 0;
        held = 0;
      }
    });
    // Drained so the server cannot stall on a full pipe; never forwarded, because it can hold private paths.
    child.stderr.resume();
    child.stdin.on('error', () => {});
    const gone = () => {
      if (this.child !== child) return;
      this.child = undefined;
      this.ready = undefined;
      for (const { reject } of this.waiting.values()) reject(this.stopped());
      this.waiting.clear();
    };
    child.on('error', gone);
    child.on('close', gone);
    const started = AbortSignal.timeout(START_MS);
    try {
      await this.request(
        'initialize',
        {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'mterm-cli', version: '0.0.1-preview.1' },
        },
        started,
      );
      this.send({ method: 'notifications/initialized' });
    } catch {
      child.kill();
      gone();
      fail(
        'UPSTREAM_START',
        `${this.upstream.name} did not start. Use your own shell or file tools for this step.`,
      );
    }
  }
  private stopped() {
    return new ToolError(
      'UPSTREAM_STOPPED',
      `${this.upstream.name} stopped before it answered. The step may have run: check before repeating it.`,
    );
  }
  private receive(line: string) {
    if (!line.trim()) return;
    let message: Message;
    try {
      message = JSON.parse(line) as Message;
    } catch {
      return;
    }
    if (message.method !== undefined) {
      // The server may ask its client things. This one offers nothing beyond an answer to ping.
      if (message.id !== undefined)
        this.send(
          message.method === 'ping'
            ? { id: message.id, result: {} }
            : { id: message.id, error: { code: -32601, message: 'Not supported' } },
        );
      return;
    }
    const waiting = this.waiting.get(message.id as number);
    if (!waiting) return;
    this.waiting.delete(message.id as number);
    if (message.error) {
      const text =
        typeof message.error.message === 'string' ? message.error.message.slice(0, 400) : 'unknown error';
      waiting.reject(new ToolError('UPSTREAM_ERROR', text));
    } else waiting.resolve(message.result ?? {});
  }
  private send(message: Record<string, unknown>) {
    this.child?.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  }
  private request(method: string, params: unknown, signal: AbortSignal) {
    const id = ++this.nextId;
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      if (!this.child) return reject(this.stopped());
      const abort = () => {
        this.waiting.delete(id);
        this.send({ method: 'notifications/cancelled', params: { requestId: id } });
        reject(new ToolError('CANCELLED', 'Operation cancelled.'));
      };
      const settle =
        <T>(done: (value: T) => void) =>
        (value: T) => {
          signal.removeEventListener('abort', abort);
          done(value);
        };
      this.waiting.set(id, { resolve: settle(resolve), reject: settle(reject) });
      signal.addEventListener('abort', abort, { once: true });
      this.send({ id, method, params });
    });
  }
  async close(): Promise<void> {
    this.closed = true;
    const child = this.child;
    if (!child) return;
    const ended = new Promise((resolve) => child.once('close', resolve).once('error', resolve));
    // An MCP server on stdio ends when its input does; the kill is for one that does not.
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 3000);
    await ended;
    clearTimeout(timer);
  }
}

// What people ask for, in the words that the tools' own descriptions lack.
const ALSO: Record<string, string> = {
  start_process: 'run command shell terminal execute script powershell cmd launch repl server',
  interact_with_process: 'type input answer prompt repl running',
  read_process_output: 'watch follow output running command',
  start_search: 'find grep rg ripgrep text string files name pattern code content',
  read_file: 'open view show cat pdf excel image docx url',
  read_multiple_files: 'several files at once',
  edit_block: 'change replace modify text in file patch',
  write_file: 'create save new file append',
  write_pdf: 'make pdf report document',
  move_file: 'rename',
  list_directory: 'folder ls dir tree',
  kill_process: 'stop end terminate program pid',
  list_processes: 'running programs tasks cpu memory usage ps what using',
  mterm_job_status: 'done finished progress state queued',
  get_file_info: 'size date stat lines count',
  mterm_system_inventory: 'hardware memory ram cpu gpu disk free space computer pc specs',
  mterm_container_list: 'docker wsl containers',
  mterm_job_submit: 'background long persistent queue',
  mterm_git_worktree_create: 'new checkout branch',
  mterm_code_references: 'callers usages who uses',
  mterm_code_symbols: 'definition where defined function class',
  mterm_repo_inspect: 'repository state status scripts',
};
const SHELL: Array<[string, string]> = [
  [
    'read github issue details criteria body comments',
    'gh issue view N -R OWNER/REPO --json title,state,body,labels,comments',
  ],
  [
    'list search find github issues',
    'gh issue list -R OWNER/REPO --search "WORDS" --json number,title,state',
  ],
  [
    'read github pull request pr details state mergeable',
    'gh pr view N -R OWNER/REPO --json title,state,headRefOid,mergeable,body',
  ],
  ['github pull request pr checks status ci', 'gh pr checks N -R OWNER/REPO'],
  [
    'list search open github pull requests prs',
    'gh pr list -R OWNER/REPO --json number,title,headRefName,isDraft',
  ],
  ['github pull request pr changed files diff', 'gh pr diff N -R OWNER/REPO --name-only'],
  ['github pull request pr review comments threads', 'gh api repos/OWNER/REPO/pulls/N/comments --paginate'],
  ['comment github issue pull request pr post', 'gh issue comment N -R OWNER/REPO --body-file FILE'],
  ['create open github pull request pr', 'gh pr create -R OWNER/REPO --draft --title "T" --body-file FILE'],
  ['create open new github issue', 'gh issue create -R OWNER/REPO --title "T" --body-file FILE'],
  ['edit update close github issue labels', 'gh issue edit N -R OWNER/REPO --add-label L'],
  [
    'github file contents at branch commit',
    'gh api "repos/OWNER/REPO/contents/PATH?ref=REF" -H "Accept: application/vnd.github.raw"',
  ],
  ['github commits branch history', 'gh api "repos/OWNER/REPO/commits?sha=BRANCH&per_page=20"'],
  ['search code across github', 'gh search code "WORDS" --repo OWNER/REPO'],
];
const STOP = new Set(
  'a an and are as at be by can do for from get give how i in into is it its me my need of on one or please some that the them there this to tool tools use using want we what when which will with you your'.split(
    ' ',
  ),
);
export function terms(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter((w) => !STOP.has(w) && (w.length > 1 || /\d/.test(w)))
    .map((w) =>
      w.length > 4 ? w.replace(/(?:ies)$/, 'y').replace(/(?:ing|ed|es|s)$/, '') : w.replace(/s$/, ''),
    );
}

const first = (text: string, max: number) => {
  const flat = text
    .replace(/^Owner-approved unsandboxed pack \S+ /, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const stop = cut.lastIndexOf('. ');
  return stop > max / 3 ? cut.slice(0, stop + 1) : cut + '...';
};
function kind(schema: Record<string, unknown>): string {
  if (Array.isArray(schema.enum))
    return schema.enum
      .map((v) => JSON.stringify(v))
      .join('|')
      .slice(0, 160);
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  const options = (schema.anyOf ?? schema.oneOf) as Record<string, unknown>[] | undefined;
  if (Array.isArray(options)) return options.map(kind).join('|').slice(0, 160);
  if (schema.type === 'array') return `[${kind((schema.items ?? {}) as Record<string, unknown>)}]`;
  return typeof schema.type === 'string' ? schema.type : 'any';
}
/** A schema as one line: all an agent needs to call it, at about a fifth of the JSON's size. */
export function signature(schema: Record<string, unknown>): string {
  const properties = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
  const required = new Set((schema.required as string[] | undefined) ?? []);
  const keys = Object.keys(properties).sort((a, b) => Number(required.has(b)) - Number(required.has(a)));
  return `{${keys.map((k) => `${k}${required.has(k) ? '' : '?'}: ${kind(properties[k]!)}`).join(', ')}}`;
}

export type PackEntry = {
  pack: string;
  shown: boolean;
  name: string;
  /** The name that the host uses without the router. */
  fullName: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run: Run;
};
export const finderSchema = z.strictObject({
  q: z.string().max(4000).optional(),
  tool: z.string().max(128).optional(),
  args: z.looseObject({}).optional(),
});
const text = (value: string): DesktopTextResult => ({ content: [{ type: 'text', text: value }] });

export class ToolFinder {
  private readonly server?: UpstreamServer;
  private readonly entries = new Map<string, Entry>();
  private readonly shown = new Map<string, PackEntry>();
  private readonly index: Array<{ name: string; counts: Map<string, number>; length: number }> = [];
  private readonly spread = new Map<string, number>();
  constructor(
    packs: readonly PackEntry[],
    private readonly upstream?: Upstream,
  ) {
    for (const entry of packs) (entry.shown ? this.shown : this.entries).set(entry.name, entry);
    if (upstream) {
      const server = (this.server = new UpstreamServer(upstream));
      for (const tool of upstream.tools)
        if (!this.entries.has(tool.name) && !this.shown.has(tool.name))
          this.entries.set(tool.name, {
            ...tool,
            run: (args, signal) => server.call(tool.name, args, signal),
          });
    }
    for (const tool of [...this.shown.values(), ...this.entries.values()]) {
      const counts = new Map<string, number>();
      const add = (words: string[], weight: number) => {
        for (const w of words) counts.set(w, Math.min(8, (counts.get(w) ?? 0) + weight));
      };
      add(terms((tool.fullName ?? tool.name).replace(/^mterm_(?:pack_)?/, '')), 3);
      add(terms(ALSO[tool.name] ?? ''), 2);
      add(terms(first(tool.description, 400)), 1);
      for (const w of counts.keys()) this.spread.set(w, (this.spread.get(w) ?? 0) + 1);
      this.index.push({ name: tool.name, counts, length: [...counts.values()].reduce((a, b) => a + b, 0) });
    }
  }
  private get packs(): string[] {
    return [...this.shown.values(), ...this.entries.values()].flatMap((e) => e.pack ?? []);
  }
  get description(): string {
    const what = this.upstream
      ? 'files, processes, searches, background jobs, math, containers, VMs, GitHub'
      : 'packs and GitHub';
    return `Finds and runs every tool not listed here: ${what}. q says what you need and returns the best tools with their inputs. Then pass tool and args to run one.`;
  }

  search(q: string, max = 3): string[] {
    const wanted = [...new Set(terms(q))];
    const mean = this.index.reduce((a, e) => a + e.length, 0) / Math.max(1, this.index.length);
    const routed = new Set(routeJob(q, this.packs).map((p) => p.tool));
    return this.index
      .map((entry) => {
        let score = routed.has(entry.name) ? 6 : 0;
        for (const w of wanted) {
          const n = entry.counts.get(w);
          if (!n) continue;
          const rarity = Math.log(1 + this.index.length / (this.spread.get(w) ?? 1));
          score += (rarity * n * 2.2) / (n + 1.2 * (0.25 + (0.75 * entry.length) / mean));
        }
        // Asked for by its own name.
        if (q.toLowerCase().includes(entry.name.toLowerCase())) score += 20;
        return { name: entry.name, score };
      })
      .filter((e) => e.score >= 2)
      .sort((a, b) => b.score - a.score || (a.name < b.name ? -1 : 1))
      .filter((e, i, all) => i < max && e.score >= all[0]!.score * 0.35)
      .map((e) => e.name);
  }
  shell(q: string): string | undefined {
    const wanted = new Set(terms(q));
    if (!['github', 'gh', 'issue', 'pr', 'pull'].some((w) => wanted.has(w))) return undefined;
    const scored = SHELL.map(([about, line]) => {
      const words = new Set(terms(about));
      const hits = [...wanted].filter((w) => words.has(w)).length;
      return { line, score: hits - words.size / 50 };
    }).sort((a, b) => b.score - a.score);
    return scored[0]!.score > 0.8 ? scored[0]!.line : undefined;
  }
  private get names(): string {
    return this.entries.size ? ` Tools I can run: ${[...this.entries.keys()].join(', ')}.` : '';
  }
  private answer(q: string): string {
    // A question that a pack answers whole needs no gh command beside it.
    const shell = routeJob(q, this.packs).length ? undefined : this.shell(q);
    // GitHub's own questions are answered by gh, so one tool beside that line is enough.
    const found = this.search(q, shell ? 1 : 3);
    const lines = shell ? [`In your shell: ${shell}`] : [];
    for (const name of found) {
      const listed = this.shown.get(name);
      const entry = listed ?? this.entries.get(name)!;
      lines.push(
        `${name}${listed ? ' (already in your tool list: call it there)' : ''}: ${first(entry.description, name === found[0] ? 320 : 140)}` +
          (listed ? '' : `\n  args ${signature(entry.inputSchema)}`),
      );
    }
    if (!lines.length) return `No tool matches that. Use your own shell or file tools.${this.names}`;
    return (
      lines.join('\n') + (found.some((n) => this.entries.has(n)) ? '\nRun one with tool and args here.' : '')
    );
  }

  async handle(input: unknown, signal: AbortSignal): Promise<DesktopTextResult> {
    const { q, tool, args } = finderSchema.parse(input);
    if (!tool) {
      if (!q?.trim())
        return {
          ...text(`Give q (what you need), or tool and args.${this.names}`),
          isError: true,
        };
      return text(this.answer(q));
    }
    // Agents pass the name the way their own app writes it, with a server in front or the dashes changed.
    const plain = (name: string) =>
      name
        .replace(/^mcp__.+?__/, '')
        .replace(/-/g, '_')
        .toLowerCase();
    const entry = [...this.entries.values(), ...this.shown.values()].find(
      (e) => plain(e.name) === plain(tool) || plain(e.fullName ?? e.name) === plain(tool),
    );
    if (!entry)
      return {
        ...text(`No tool is called ${tool.slice(0, 80)}. ${this.answer(q ?? tool.replace(/[_-]+/g, ' '))}`),
        isError: true,
      };
    const missing = ((entry.inputSchema.required as string[] | undefined) ?? []).filter(
      (key) => args?.[key] === undefined,
    );
    if (missing.length)
      return {
        ...text(`${entry.name} needs ${missing.join(', ')}. args ${signature(entry.inputSchema)}`),
        isError: true,
      };
    return entry.run(args ?? {}, signal);
  }
  async close(): Promise<void> {
    await this.server?.close();
  }
}
