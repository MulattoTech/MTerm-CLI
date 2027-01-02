// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-native-host (OpenAI / GPT-6; self-reported)
import {
  NativeMessageDecoder,
  NativePairingVerifier,
  encodeNativeMessage,
} from './conversation-retention-native-protocol.js';
import { LocalRecorderGate } from './conversation-retention-gate.js';
import type { ConversationEnvelope } from './conversation-retention-recorder.js';
import type { ConversationObservation } from './conversation-retention.js';

type State = 'new' | 'challenge' | 'paired' | 'closed';
type NativeRequest =
  | { type: 'hello' }
  | { type: 'proof'; extensionId: string; nonce: string; proof: string }
  | { type: 'record'; nonce: string; envelope: ConversationEnvelope; observation: ConversationObservation }
  | { type: 'ping' };

export class NativeHostSession {
  private state: State = 'new';
  private readonly decoder = new NativeMessageDecoder();
  private readonly verifier: NativePairingVerifier;
  private readonly gate: LocalRecorderGate;
  private sessionToken: string | undefined;

  constructor(options: { localRoot: string; secret: Buffer; extensionId: string; clock?: () => number }) {
    this.verifier = new NativePairingVerifier({
      secret: options.secret,
      extensionId: options.extensionId,
      clock: options.clock,
    });
    this.gate = new LocalRecorderGate(options.localRoot, options.clock);
  }

  get recordingEnabled(): boolean {
    return this.state === 'paired' && this.sessionToken !== undefined && this.gate.sessionActive;
  }

  /** Only call from a trusted owner-controlled host command after explicit opt-in. */
  enableRecording(): void {
    if (this.state !== 'paired') throw new Error('Native host not authenticated.');
    this.gate.enable();
    this.sessionToken = this.gate.issueSession({ durationMs: 60_000 });
  }

  disableRecording(): void {
    this.sessionToken = undefined;
    this.gate.disable();
  }

  finishInput(): void {
    try {
      this.decoder.finish();
    } finally {
      this.close();
    }
  }

  close(): void {
    this.state = 'closed';
    this.disableRecording();
    this.verifier.dispose();
  }

  async receive(bytes: Buffer): Promise<Buffer[]> {
    if (this.state === 'closed') return [encodeNativeMessage({ ok: false, error: 'closed' })];
    let messages: unknown[];
    try {
      messages = this.decoder.push(bytes);
    } catch (error) {
      this.close();
      throw error;
    }
    const responses: Buffer[] = [];
    for (const value of messages) {
      const response = await this.handle(value as NativeRequest);
      responses.push(encodeNativeMessage(response));
    }
    return responses;
  }

  private async handle(request: NativeRequest): Promise<Record<string, unknown>> {
    if (!request || typeof request !== 'object' || typeof request.type !== 'string') {
      return { ok: false, error: 'invalid_request' };
    }
    if (this.state === 'closed') return { ok: false, error: 'closed' };
    if (request.type === 'hello' && this.state === 'new') {
      const challenge = this.verifier.issueChallenge();
      this.state = 'challenge';
      return { type: 'challenge', ...challenge };
    }
    if (request.type === 'proof' && this.state === 'challenge') {
      try {
        this.verifier.verify(request);
        this.state = 'paired';
        return { ok: true, type: 'paired' };
      } catch {
        this.close();
        return { ok: false, error: 'pairing_rejected' };
      }
    }
    if (request.type === 'record' && this.state === 'paired' && this.sessionToken) {
      try {
        const result = await this.gate.submit({
          session: this.sessionToken,
          nonce: request.nonce,
          origin: 'https://chatgpt.com',
          envelope: request.envelope,
          observation: request.observation,
        });
        return { ok: true, outcome: result.outcome };
      } catch {
        return { ok: false, error: 'record_rejected' };
      }
    }
    if (request.type === 'ping' && this.state === 'paired') return { ok: true, type: 'pong' };
    return { ok: false, error: 'invalid_state' };
  }
}
