// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-secret (OpenAI / GPT-6; self-reported)
import { randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdir, open, readFile, rename, lstat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { lockOwnerRecord } from './conversation-retention-lock.js';
// Absolute system paths, so a planted executable cannot answer for these.
const PWSH = (process.env.ProgramFiles ?? 'C:\\Program Files') + '\\PowerShell\\7\\pwsh.exe';

export interface SecretProtector {
  seal(plain: Buffer): Promise<Buffer>;
  open(protectedBytes: Buffer): Promise<Buffer>;
}

/** Windows CurrentUser DPAPI via a child PowerShell process; secret travels only over stdin/stdout. */
export class WindowsDpapiProtector implements SecretProtector {
  async seal(plain: Buffer): Promise<Buffer> {
    return this.run('Protect', plain);
  }
  async open(protectedBytes: Buffer): Promise<Buffer> {
    return this.run('Unprotect', protectedBytes);
  }

  private async run(mode: 'Protect' | 'Unprotect', value: Buffer): Promise<Buffer> {
    if (process.platform !== 'win32') throw new Error('Windows DPAPI unavailable.');
    const script = [
      "$ErrorActionPreference='Stop'",
      'Add-Type -AssemblyName System.Security.Cryptography.ProtectedData',
      '$inputBytes=[Convert]::FromBase64String([Console]::In.ReadLine())',
      `$result=[System.Security.Cryptography.ProtectedData]::${mode}($inputBytes,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser)`,
      '[Console]::Out.WriteLine([Convert]::ToBase64String($result))',
    ].join('; ');
    return new Promise<Buffer>((resolve, reject) => {
      const child = spawn(PWSH, ['-NoProfile', '-NonInteractive', '-Command', script], {
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
      });
      let output = '';
      const timer = setTimeout(() => child.kill(), 15_000);
      child.stdout.on('data', (part: Buffer) => {
        output += part.toString('utf8');
        if (output.length > 8192) child.kill();
      });
      child.on('error', () => {
        clearTimeout(timer);
        reject(new Error('DPAPI provider unavailable.'));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code !== 0 || !/^[A-Za-z0-9+/=]+\s*$/.test(output)) {
          reject(new Error('DPAPI operation failed.'));
          return;
        }
        resolve(Buffer.from(output.trim(), 'base64'));
      });
      child.stdin.end(value.toString('base64') + '\n');
    });
  }
}

type State = {
  schemaVersion: 1;
  generation: number;
  state: 'active' | 'revoked';
  protected: string | null;
};

export class PairingSecretStore {
  private readonly path: string;
  private readonly lock: string;

  constructor(
    private readonly root: string,
    private readonly protector: SecretProtector,
  ) {
    this.path = join(root, 'pairing-secret.v1.json');
    this.lock = join(root, 'pairing-secret.v1.lock');
  }

  async create(): Promise<{ generation: number }> {
    return this.withLock(async () => {
      try {
        await lstat(this.path);
        throw new Error('Pairing secret already exists.');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      const secret = randomBytes(32);
      try {
        const sealed = await this.protector.seal(secret);
        await this.writeState({
          schemaVersion: 1,
          generation: 1,
          state: 'active',
          protected: sealed.toString('base64'),
        });
      } finally {
        secret.fill(0);
      }
      return { generation: 1 };
    });
  }

  async inspectState(): Promise<{ generation: number; state: 'active' | 'revoked' }> {
    const current = await this.readState();
    return { generation: current.generation, state: current.state };
  }

  async load(): Promise<Buffer> {
    const state = await this.readState();
    if (state.state !== 'active' || !state.protected) throw new Error('Pairing secret revoked.');
    const value = await this.protector.open(Buffer.from(state.protected, 'base64'));
    if (value.length !== 32) throw new Error('Invalid decrypted pairing secret.');
    return value;
  }

  /**
   * Run one native command under the same exclusive mutation lock as rotate/revoke.
   * A busy lock fails closed; callers may retry deliberately after the in-flight command ends.
   */
  async withActiveGeneration<T>(generation: number, action: () => Promise<T>): Promise<T> {
    return this.withLock(async () => {
      const state = await this.readState();
      if (state.state !== 'active' || state.generation !== generation) {
        throw new Error('Pairing credential changed or revoked.');
      }
      return action();
    });
  }

  async rotate(): Promise<{ generation: number }> {
    return this.withLock(async () => {
      const old = await this.readState();
      if (old.state !== 'active') throw new Error('Pairing secret revoked.');
      const secret = randomBytes(32);
      try {
        const sealed = await this.protector.seal(secret);
        const next = old.generation + 1;
        await this.writeState({
          schemaVersion: 1,
          generation: next,
          state: 'active',
          protected: sealed.toString('base64'),
        });
        return { generation: next };
      } finally {
        secret.fill(0);
      }
    });
  }

  async revoke(): Promise<void> {
    await this.withLock(async () => {
      const old = await this.readState();
      await this.writeState({
        schemaVersion: 1,
        generation: old.generation + 1,
        state: 'revoked',
        protected: null,
      });
    });
  }

  private async readState(): Promise<State> {
    const stat = await lstat(this.path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 8192) throw new Error('Unsafe secret store.');
    const value = JSON.parse(await readFile(this.path, 'utf8')) as State;
    if (
      value.schemaVersion !== 1 ||
      !Number.isSafeInteger(value.generation) ||
      value.generation < 1 ||
      (value.state !== 'active' && value.state !== 'revoked') ||
      (value.state === 'active' &&
        (typeof value.protected !== 'string' || !/^[A-Za-z0-9+/=]+$/.test(value.protected)))
    ) {
      throw new Error('Invalid pairing secret state.');
    }
    return value;
  }

  private async writeState(state: State): Promise<void> {
    const stage = join(this.root, '.pairing-secret-' + randomUUID() + '.tmp');
    const file = await open(stage, 'wx', 0o600);
    try {
      await file.writeFile(JSON.stringify(state) + '\n');
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(stage, this.path);
  }

  private async withLock<T>(action: () => Promise<T>): Promise<T> {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const file = await open(this.lock, 'wx', 0o600); // no stale-lock auto-steal
    try {
      await file.writeFile(JSON.stringify(lockOwnerRecord()) + '\n');
      await file.sync();
      return await action();
    } finally {
      await file.close();
      await unlink(this.lock);
    }
  }
}
