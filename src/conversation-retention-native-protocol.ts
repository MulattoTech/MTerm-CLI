// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-native-protocol (OpenAI / GPT-6; self-reported)
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const MAX_PAYLOAD = 1_048_576;
const MAX_BUFFER = MAX_PAYLOAD + 4;
const EXTENSION_ID = /^[a-p]{32}$/;
const decoder = new TextDecoder('utf-8', { fatal: true });

export function encodeNativeMessage(message: object): Buffer {
  const payload = Buffer.from(JSON.stringify(message), 'utf8');
  if (payload.length === 0 || payload.length > MAX_PAYLOAD)
    throw new Error('Native message size limit exceeded.');
  const frame = Buffer.allocUnsafe(4 + payload.length);
  frame.writeUInt32LE(payload.length, 0);
  payload.copy(frame, 4);
  return frame;
}

/** Chrome Native Messaging little-endian 32-bit length + strict UTF-8 JSON. */
export class NativeMessageDecoder {
  private buffer = Buffer.alloc(0);

  push(chunk: Buffer): unknown[] {
    if (!Buffer.isBuffer(chunk)) throw new TypeError('Native input must be bytes.');
    if (chunk.length + this.buffer.length > MAX_BUFFER * 2) {
      throw new Error('Native input chunk size limit exceeded.');
    }
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const events: unknown[] = [];
    while (this.buffer.length >= 4) {
      const size = this.buffer.readUInt32LE(0);
      if (size === 0 || size > MAX_PAYLOAD) throw new Error('Native frame size limit exceeded.');
      if (this.buffer.length < size + 4) {
        if (this.buffer.length > MAX_BUFFER) throw new Error('Native frame buffer limit exceeded.');
        break;
      }
      const bytes = this.buffer.subarray(4, size + 4);
      let value: unknown;
      try {
        value = JSON.parse(decoder.decode(bytes));
      } catch {
        throw new Error('Invalid native JSON or UTF-8 frame.');
      }
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('Native JSON frame must be an object.');
      }
      events.push(value);
      this.buffer = this.buffer.subarray(4 + size);
    }
    return events;
  }

  finish(): void {
    if (this.buffer.length !== 0) throw new Error('Truncated native message frame.');
  }
}

export function computePairingProof(secret: Buffer, extensionId: string, nonce: string): string {
  if (
    !Buffer.isBuffer(secret) ||
    secret.length < 32 ||
    !EXTENSION_ID.test(extensionId) ||
    !/^[0-9a-f]{48}$/.test(nonce)
  ) {
    throw new TypeError('Invalid native pairing parameters.');
  }
  return createHmac('sha256', secret)
    .update('mterm-chat-continuity-v1\0' + extensionId + '\0' + nonce)
    .digest('hex');
}

export class NativePairingVerifier {
  private pending: { nonce: string; expiresAt: number } | undefined;
  private readonly options: { secret: Buffer; extensionId: string; clock?: () => number };
  constructor(options: { secret: Buffer; extensionId: string; clock?: () => number }) {
    if (
      !Buffer.isBuffer(options.secret) ||
      options.secret.length < 32 ||
      !EXTENSION_ID.test(options.extensionId)
    ) {
      throw new TypeError('Invalid pairing identity or secret.');
    }
    this.options = { ...options, secret: Buffer.from(options.secret) };
  }

  dispose(): void {
    this.pending = undefined;
    this.options.secret.fill(0);
  }

  issueChallenge(): { extensionId: string; nonce: string; expiresAt: number } {
    const nonce = randomBytes(24).toString('hex');
    this.pending = { nonce, expiresAt: (this.options.clock ?? Date.now)() + 30_000 };
    return { extensionId: this.options.extensionId, ...this.pending };
  }

  verify(input: { extensionId: string; nonce: string; proof: string }): true {
    if (!this.pending || input.nonce !== this.pending.nonce)
      throw new Error('Native pairing replay or unknown nonce.');
    const pending = this.pending;
    this.pending = undefined; // consume once, including a failed attempt
    if ((this.options.clock ?? Date.now)() >= pending.expiresAt)
      throw new Error('Native pairing challenge expired.');
    if (input.extensionId !== this.options.extensionId)
      throw new Error('Native extension identity mismatch.');
    const expected = Buffer.from(
      computePairingProof(this.options.secret, input.extensionId, input.nonce),
      'hex',
    );
    const supplied = Buffer.from(typeof input.proof === 'string' ? input.proof : '', 'hex');
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      throw new Error('Native pairing proof rejected.');
    }
    return true;
  }
}
