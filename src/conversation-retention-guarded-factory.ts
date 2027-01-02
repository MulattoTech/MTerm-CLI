// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-guarded-factory (OpenAI / GPT-6; self-reported)
import { join } from 'node:path';
import { inspectWindowsConsentAcl } from './conversation-retention-acl-admission.js';
import { DurableGapAuthority } from './conversation-retention-authority.js';
import { OptInCoverageGapBridge } from './conversation-retention-gap-bridge.js';
import { LocalCoverageGapJournal } from './conversation-retention-gap-store.js';
import { SyntheticTabLifecycle } from './conversation-retention-tab-lifecycle.js';

/**
 * Source-only construction boundary for any future production capture adapter.
 * The same fixed root is used for both consent and journal. This does not grant
 * recording consent, install a listener, or capture any real browser content.
 */
export async function createGuardedCoverageGapBridge(options: {
  root: string;
  lifecycle: SyntheticTabLifecycle;
  epoch: string;
}): Promise<OptInCoverageGapBridge> {
  if (!options || typeof options.root !== 'string' || !options.root.trim())
    throw new TypeError('Valid local root required.');
  if (!(options.lifecycle instanceof SyntheticTabLifecycle))
    throw new TypeError('Valid synthetic lifecycle required.');
  if (typeof options.epoch !== 'string' || !options.epoch.trim())
    throw new TypeError('Explicit authorization epoch required.');

  const authority = new DurableGapAuthority(options.root);
  const journal = new LocalCoverageGapJournal(options.root);
  const bridge = new OptInCoverageGapBridge(options.lifecycle, journal, authority);
  await bridge.arm(options.epoch);
  return bridge;
}

/**
 * Fail-closed production-intent constructor. All three storage directories
 * must independently satisfy the strict real Windows ACL policy. Missing
 * directories are denied; no directory creation, ACL mutation or grant occurs.
 * This is still source-only and is not a runtime entry point.
 */
export async function createProductionIntentCoverageGapBridge(options: {
  root: string;
  lifecycle: SyntheticTabLifecycle;
  epoch: string;
}): Promise<OptInCoverageGapBridge> {
  if (!options || typeof options.root !== 'string' || !options.root.trim())
    throw new TypeError('Valid local root required.');
  if (!(options.lifecycle instanceof SyntheticTabLifecycle))
    throw new TypeError('Valid synthetic lifecycle required.');
  if (typeof options.epoch !== 'string' || !options.epoch.trim())
    throw new TypeError('Explicit authorization epoch required.');

  for (const path of [
    options.root,
    join(options.root, 'coverage-authority'),
    join(options.root, 'coverage-gaps'),
  ]) {
    const assessment = await inspectWindowsConsentAcl(path);
    if (!assessment.admissible) throw new Error('Consent storage ACL admission denied.');
  }
  return createGuardedCoverageGapBridge(options);
}
