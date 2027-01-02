// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-pipe (OpenAI / GPT-6; self-reported)
import { randomUUID } from 'node:crypto';
import { createServer, type Server, type Socket } from 'node:net';
import { mkdir, open, readFile, rename, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { LocalRecorderGate, type IngestRequest } from './conversation-retention-gate.js';
import { safeArchiveFolderName } from './conversation-retention.js';

const MAX_FRAME_BYTES = 1_200_000;
const POLICY_VERSION = 1;
type Policy = { schemaVersion: 1; optedOut: string[] };

/**
 * Disabled-by-default Windows named-pipe adapter. Never opens an IP/TCP port.
 * Pipe peer identity and browser origin are not proven by the claimed origin field;
 * a future extension must receive credentials only through a trusted opt-in handoff.
 */
export class RecorderNamedPipe {
  readonly path = '\\\\.\\pipe\\mterm-chat-continuity-' + randomUUID();
  private readonly gate: LocalRecorderGate;
  private readonly optedOut = new Set<string>();
  private server: Server | undefined;
  private sockets = new Set<Socket>();

  constructor(private readonly root: string) {
    this.gate = new LocalRecorderGate(root);
  }

  async start(options?: { host?: string }): Promise<void> {
    if (options) throw new TypeError('TCP host options are not supported by local recorder.');
    if (process.platform !== 'win32') throw new Error('This adapter requires Windows named pipes.');
    if (this.server) throw new Error('Recorder pipe is already started.');
    await mkdir(this.root, { recursive: true });
    await this.loadPolicy();
    const server = createServer((socket) => this.handleSocket(socket));
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.path, () => {
        server.off('error', reject);
        resolve();
      });
    });
    this.server = server;
  }

  issueSession(): string {
    return this.gate.issueSession({ durationMs: 60_000 });
  }

  enableAndIssueSession(): string {
    this.gate.enable();
    return this.issueSession();
  }

  disable(): void {
    this.gate.disable();
  }

  async optOut(id: string): Promise<void> {
    safeArchiveFolderName('', id);
    this.optedOut.add(id);
    this.gate.optOut(id); // fail closed even if persistence fails
    await this.savePolicy();
  }

  async optIn(id: string): Promise<void> {
    safeArchiveFolderName('', id);
    this.optedOut.delete(id);
    await this.savePolicy();
    this.gate.optIn(id);
  }

  async stop(): Promise<void> {
    this.disable();
    for (const socket of this.sockets) socket.destroy();
    const server = this.server;
    this.server = undefined;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private handleSocket(socket: Socket): void {
    this.sockets.add(socket);
    socket.setTimeout(5_000, () => socket.destroy());
    let content = '';
    let handled = false;
    socket.on('close', () => this.sockets.delete(socket));
    socket.on('data', (chunk: Buffer) => {
      if (handled) return;
      content += chunk.toString('utf8');
      if (Buffer.byteLength(content, 'utf8') > MAX_FRAME_BYTES) {
        handled = true;
        socket.end(JSON.stringify({ ok: false, error: 'frame_limit' }));
        return;
      }
      const newline = content.indexOf('\n');
      if (newline < 0) return;
      handled = true;
      let request: IngestRequest;
      try {
        request = JSON.parse(content.slice(0, newline)) as IngestRequest;
      } catch {
        socket.end(JSON.stringify({ ok: false, error: 'invalid_json' }));
        return;
      }
      this.gate.submit(request).then(
        (result) => socket.end(JSON.stringify({ ok: true, outcome: result.outcome })),
        () => socket.end(JSON.stringify({ ok: false, error: 'rejected' })),
      );
    });
    socket.on('error', () => {});
  }

  private async loadPolicy(): Promise<void> {
    const path = join(this.root, 'recorder-policy.v1.json');
    let text: string;
    try {
      const stat = await lstat(path);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Unsafe recorder policy file.');
      text = await readFile(path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    const parsed = JSON.parse(text) as Policy;
    if (
      parsed.schemaVersion !== POLICY_VERSION ||
      !Array.isArray(parsed.optedOut) ||
      parsed.optedOut.length > 10_000
    )
      throw new Error('Invalid recorder policy.');
    for (const id of parsed.optedOut) {
      safeArchiveFolderName('', id);
      this.optedOut.add(id);
      this.gate.optOut(id);
    }
  }

  private async savePolicy(): Promise<void> {
    const stage = join(this.root, '.recorder-policy-' + randomUUID() + '.tmp');
    const file = await open(stage, 'wx', 0o600);
    try {
      await file.writeFile(
        JSON.stringify({ schemaVersion: POLICY_VERSION, optedOut: [...this.optedOut].sort() }) + '\n',
      );
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(stage, join(this.root, 'recorder-policy.v1.json'));
  }
}
