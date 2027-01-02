// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-owner-command (OpenAI / GPT-6; self-reported)
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lstat, readFile } from 'node:fs/promises';
import { PairingSecretStore, WindowsDpapiProtector } from './conversation-retention-secret.js';
import { OwnerConversationStatus } from './conversation-retention-admin.js';
import { OwnerGapConsentAdministration } from './conversation-retention-consent-admin.js';
// Absolute system path, so a planted executable cannot answer for this.
const WHOAMI = (process.env.SystemRoot ?? 'C:\\Windows') + '\\System32\\whoami.exe';

const exec = promisify(execFile);
const SID = /^S-1-(?:\d+-){2,}\d+$/;

async function currentWindowsSid(): Promise<string> {
  if (process.platform !== 'win32') throw new Error('Unavailable OS identity.');
  const { stdout } = await exec(WHOAMI, ['/user', '/fo', 'csv', '/nh'], {
    windowsHide: true,
    timeout: 5000,
    maxBuffer: 4096,
    encoding: 'utf8',
  });
  const sid = stdout.match(/S-1-(?:\d+-){2,}\d+/)?.[0];
  if (!sid || !SID.test(sid)) throw new Error('Unavailable OS identity.');
  return sid;
}

export async function runOwnerStatus(options: {
  /** Trusted host configuration; never supplied by a request or production argv. */
  localRoot: string;
  ownerSidFile: string;
  args: readonly string[];
}): Promise<{ exitCode: number; output: string }> {
  const denied = { exitCode: 1, output: JSON.stringify({ ok: false, error: 'unauthorized' }) };
  if (options.args.length !== 1 || options.args[0] !== 'status') {
    return { exitCode: 2, output: JSON.stringify({ ok: false, error: 'invalid_request' }) };
  }
  try {
    const stat = await lstat(options.ownerSidFile);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 8 || stat.size > 128) return denied;
    const expected = (await readFile(options.ownerSidFile, 'utf8')).trim();
    if (!SID.test(expected)) return denied;
    const actual = await currentWindowsSid();
    if (actual !== expected) return denied;
    const admin = new OwnerConversationStatus({
      localRoot: options.localRoot,
      store: new PairingSecretStore(options.localRoot, new WindowsDpapiProtector()),
      ownerCheck: () => true, // authorized by trusted OS identity, never the request
    });
    const status = await admin.execute({ type: 'status' });
    return { exitCode: status.ok ? 0 : 1, output: JSON.stringify(status) };
  } catch {
    return denied;
  }
}

async function matchesPinnedOwnerSid(ownerSidFile: string): Promise<boolean> {
  const stat = await lstat(ownerSidFile);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 8 || stat.size > 128) return false;
  const expected = (await readFile(ownerSidFile, 'utf8')).trim();
  if (!SID.test(expected)) return false;
  return (await currentWindowsSid()) === expected;
}

/**
 * Source-only, status-only consent command. No grant/revoke/exclude routes and
 * no production CLI registration. SID parity alone is not process attestation.
 */
export async function runOwnerGapConsentStatus(options: {
  localRoot: string;
  ownerSidFile: string;
  args: readonly string[];
}): Promise<{ exitCode: number; output: string }> {
  const denied = { exitCode: 1, output: JSON.stringify({ ok: false, error: 'unauthorized' }) };
  if (!Array.isArray(options.args) || options.args.length !== 1 || options.args[0] !== 'status')
    return { exitCode: 2, output: JSON.stringify({ ok: false, error: 'invalid_request' }) };
  try {
    if (!(await matchesPinnedOwnerSid(options.ownerSidFile))) return denied;
    const admin = new OwnerGapConsentAdministration({
      localRoot: options.localRoot,
      ownerCheck: () => true,
    });
    const result = await admin.execute({ type: 'status' });
    return { exitCode: result.ok ? 0 : 1, output: JSON.stringify(result) };
  } catch {
    return denied;
  }
}
