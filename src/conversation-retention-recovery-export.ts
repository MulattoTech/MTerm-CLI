// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-recovery-export (OpenAI / GPT-6; self-reported)
import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, open, realpath, unlink } from 'node:fs/promises';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { buildLocalRecoveryPacket } from './conversation-retention-recovery-packet.js';
import { safeArchiveFolderName } from './conversation-retention.js';

const MAX_EXPORT_BYTES = 256 * 1024;

export interface LocalRecoveryExportRequest {
  archiveRoot: string;
  conversationId: string;
  exportDirectory: string;
  explicitOwnerRequest: boolean;
}

export interface LocalRecoveryExportResult {
  path: string;
  sha256: string;
  bytes: number;
}

/** Export only on explicit request; never overwrite and never automatically upload. */
export async function exportLocalRecoveryPacket(
  request: LocalRecoveryExportRequest,
): Promise<LocalRecoveryExportResult> {
  if (request.explicitOwnerRequest !== true) throw new Error('Explicit owner request required.');
  const directory = request.exportDirectory;
  if (!directory || !isAbsolute(directory)) throw new Error('Absolute export directory required.');
  const normalized = resolve(directory);
  // Every existing path component must be an ordinary directory, not a link or junction.
  const root = parse(normalized).root;
  let cursor = root;
  for (const component of relative(root, normalized).split(sep).filter(Boolean)) {
    cursor = join(cursor, component);
    const stat = await lstat(cursor);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error('Export directory contains a link or non-directory component.');
    }
  }
  // On Windows a junction is normally a symbolic link; realpath also detects other redirects.
  if (resolve(await realpath(normalized)).toLowerCase() !== normalized.toLowerCase()) {
    throw new Error('Export directory redirects to another path.');
  }
  const packet = await buildLocalRecoveryPacket(request.archiveRoot, request.conversationId);
  const payload = Buffer.from(JSON.stringify(packet, null, 2) + '\n', 'utf8');
  if (payload.length > MAX_EXPORT_BYTES) throw new Error('Recovery export exceeds size limit.');
  const path = join(
    normalized,
    `chat-continuity-${safeArchiveFolderName('', request.conversationId)}.recovery.v1.json`,
  );
  const temp = join(normalized, `.${randomUUID()}.recovery.tmp`);
  let created = false;
  try {
    const handle = await open(temp, 'wx', 0o600);
    created = true;
    try {
      await handle.writeFile(payload);
      await handle.sync();
    } finally {
      await handle.close();
    }
    // Hard-link publication is atomic and fails if the destination already exists.
    await link(temp, path);
  } finally {
    if (created) await unlink(temp);
  }
  return {
    path,
    sha256: createHash('sha256').update(payload).digest('hex'),
    bytes: payload.length,
  };
}
