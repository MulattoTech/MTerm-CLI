// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-stdio (OpenAI / GPT-6; self-reported)
import type { Readable, Writable } from 'node:stream';
import { once } from 'node:events';
import { NativeHostSession } from './conversation-retention-native-host.js';

export interface NativeHostRunResult {
  reason: 'eof' | 'startup_timeout' | 'idle_timeout' | 'protocol_error';
}

/**
 * Source-only stdio harness. No executable entrypoint, pairing secret loader,
 * browser registration, network listener, or automatic recorder enablement.
 * Stdout carries ONLY framed binary replies; never diagnostics or content logs.
 */
export async function runNativeHostIO(
  input: Readable,
  output: Writable,
  host: NativeHostSession,
  options: { idleTimeoutMs: number },
): Promise<NativeHostRunResult> {
  if (
    !Number.isSafeInteger(options.idleTimeoutMs) ||
    options.idleTimeoutMs < 10 ||
    options.idleTimeoutMs > 60_000
  ) {
    throw new TypeError('Invalid Native Messaging idle timeout.');
  }
  return new Promise<NativeHostRunResult>((resolve) => {
    let settled = false;
    let receivedBytes = false;
    let pending: Promise<void> = Promise.resolve();
    let timer: ReturnType<typeof setTimeout>;

    const arm = (): void => {
      clearTimeout(timer);
      timer = setTimeout(
        () => stop(receivedBytes ? 'idle_timeout' : 'startup_timeout'),
        options.idleTimeoutMs,
      );
    };
    const stop = (reason: NativeHostRunResult['reason']): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      input.off('data', onData);
      input.off('end', onEnd);
      input.off('error', onError);
      void pending.then(async () => {
        try {
          host.finishInput();
        } catch {
          reason = 'protocol_error';
        }
        output.end();
        if (!output.writableFinished) await once(output, 'finish').catch(() => {});
        resolve({ reason });
      });
    };
    const onData = (bytes: Buffer): void => {
      if (settled) return;
      receivedBytes = true;
      arm();
      pending = pending
        .then(async () => {
          const replies = await host.receive(bytes);
          for (const reply of replies) {
            if (!output.write(reply)) await once(output, 'drain');
          }
        })
        .catch(() => stop('protocol_error'));
    };
    const onEnd = (): void => stop('eof');
    const onError = (): void => stop('protocol_error');

    input.on('data', onData);
    input.once('end', onEnd);
    input.once('error', onError);
    arm();
  });
}
