// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-paired-host (OpenAI / GPT-6; self-reported)
import { NativeHostSession } from './conversation-retention-native-host.js';
import { encodeNativeMessage } from './conversation-retention-native-protocol.js';
import { PairingSecretStore } from './conversation-retention-secret.js';

/** A host session bound to one protected credential generation. */
export class PairedNativeHost {
  private closed = false;

  private constructor(
    private readonly store: PairingSecretStore,
    private readonly generation: number,
    private readonly host: NativeHostSession,
  ) {}

  static async create(options: {
    store: PairingSecretStore;
    localRoot: string;
    extensionId: string;
  }): Promise<PairedNativeHost> {
    const before = await options.store.inspectState();
    if (before.state !== 'active') throw new Error('Pairing secret revoked.');
    const secret = await options.store.load();
    try {
      const after = await options.store.inspectState();
      if (after.state !== 'active' || after.generation !== before.generation) {
        throw new Error('Pairing credential changed during session creation.');
      }
      const host = new NativeHostSession({
        localRoot: options.localRoot,
        extensionId: options.extensionId,
        secret,
      });
      return new PairedNativeHost(options.store, after.generation, host);
    } finally {
      secret.fill(0);
    }
  }

  async receive(bytes: Buffer): Promise<Buffer[]> {
    if (this.closed) return [encodeNativeMessage({ ok: false, error: 'closed' })];
    try {
      const replies = await this.store.withActiveGeneration(this.generation, () => this.host.receive(bytes));
      return this.closed ? [encodeNativeMessage({ ok: false, error: 'closed' })] : replies;
    } catch {
      this.close();
      return [encodeNativeMessage({ ok: false, error: 'credential_changed_or_revoked' })];
    }
  }

  async enableRecording(): Promise<void> {
    if (this.closed) throw new Error('Native host closed.');
    try {
      await this.store.withActiveGeneration(this.generation, async () => {
        this.host.enableRecording();
      });
    } catch {
      this.close();
      throw new Error('Pairing credential changed, revoked, or temporarily unavailable.');
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.host.close();
  }
}
