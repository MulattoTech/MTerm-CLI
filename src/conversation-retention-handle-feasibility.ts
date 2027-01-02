// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-handle-feasibility (OpenAI / GPT-6; self-reported)
import { lstat, open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

export type ReadOnlyHandleFeasibility =
  | {
      opened: false;
      reason: 'unavailable';
      nativeFileIdInfoVerified: false;
      authorizesMutation: false;
    }
  | {
      opened: true;
      handleStatDirectory: true;
      identityAtObservation: 'matched' | 'mismatched' | 'unavailable';
      nativeFileIdInfoVerified: false;
      authorizesMutation: false;
    };

const unavailable = (): ReadOnlyHandleFeasibility => ({
  opened: false,
  reason: 'unavailable',
  nativeFileIdInfoVerified: false,
  authorizesMutation: false,
});

type DirectoryIdentity = { dev: bigint; ino: bigint };
const sameIdentity = (left: DirectoryIdentity, right: DirectoryIdentity): boolean =>
  left.dev === right.dev && left.ino === right.ino;

/**
 * Read-only feasibility evidence only. A Node FileHandle does not establish
 * Win32 FILE_ID_INFO verification, handle-relative mutations, or ACL authority.
 */
export async function probeReadOnlyDirectoryHandle(
  directoryPath: string,
): Promise<ReadOnlyHandleFeasibility> {
  if (typeof directoryPath !== 'string' || !isAbsolute(directoryPath)) {
    throw new TypeError('Expected an absolute local path');
  }
  if (process.platform !== 'win32') return unavailable();

  try {
    const before = await lstat(directoryPath, { bigint: true });
    if (!before.isDirectory() || before.isSymbolicLink()) return unavailable();

    const handle = await open(directoryPath, 'r');
    try {
      const pinned = await handle.stat({ bigint: true });
      if (!pinned.isDirectory()) return unavailable();
      let identityAtObservation: 'matched' | 'mismatched' | 'unavailable' = 'unavailable';
      try {
        const after = await lstat(directoryPath, { bigint: true });
        identityAtObservation =
          after.isDirectory() &&
          !after.isSymbolicLink() &&
          sameIdentity(before, pinned) &&
          sameIdentity(pinned, after)
            ? 'matched'
            : 'mismatched';
      } catch {
        identityAtObservation = 'unavailable';
      }
      return {
        opened: true,
        handleStatDirectory: true,
        identityAtObservation,
        nativeFileIdInfoVerified: false,
        authorizesMutation: false,
      };
    } finally {
      await handle.close();
    }
  } catch {
    return unavailable();
  }
}
