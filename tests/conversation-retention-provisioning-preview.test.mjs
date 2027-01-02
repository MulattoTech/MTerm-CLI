// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-provisioning-preview (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  previewConsentRootProvisioning,
  buildConsentProvisioningPlan,
} from '../dist/conversation-retention-provisioning-preview.js';

const root = () => mkdtemp(join(tmpdir(), 'mterm-provision-preview-'));
const reasons = ['approved', 'unprotected_acl', 'untrusted_access'];

test('pure preview produces deterministic expected trustee policy and no executable commands', () => {
  const result = buildConsentProvisioningPlan([
    { role: 'root', exists: true, reason: reasons[0] },
    { role: 'authority', exists: true, reason: reasons[1] },
    { role: 'gaps', exists: true, reason: reasons[2] },
  ]);
  assert.equal(result.ready, false);
  assert.deepEqual(result.expectedTrustees, ['CURRENT_OWNER', 'SYSTEM', 'ADMINISTRATORS']);
  assert.deepEqual(
    result.directories.map((d) => d.role),
    ['root', 'authority', 'gaps'],
  );
  assert.deepEqual(
    result.directories.map((d) => d.action),
    ['none', 'review_inheritance', 'restrict_trustees'],
  );
  assert.ok(!JSON.stringify(result).includes('icacls '));
});

test('missing directory requests a preview only, never auto-creates it', async () => {
  const directory = await root();
  const plan = await previewConsentRootProvisioning(directory);
  assert.equal(plan.ready, false);
  assert.equal(plan.directories[1].action, 'create_then_review');
  assert.equal(plan.directories[2].action, 'create_then_review');
  await assert.rejects(stat(join(directory, 'coverage-authority')), { code: 'ENOENT' });
  await assert.rejects(stat(join(directory, 'coverage-gaps')), { code: 'ENOENT' });
});

test('invalid plan shape and unknown observations fail closed', () => {
  for (const value of [[], null, [{ role: 'root', exists: true, reason: 'approved' }]])
    assert.throws(() => buildConsentProvisioningPlan(value), /Invalid/);
  const result = buildConsentProvisioningPlan([
    { role: 'root', exists: true, reason: 'inspection_unavailable' },
    { role: 'authority', exists: true, reason: 'approved' },
    { role: 'gaps', exists: true, reason: 'approved' },
  ]);
  assert.equal(result.ready, false);
  assert.equal(result.directories[0].action, 'manual_inspection');
});

test('unsafe or untrusted root arguments refuse preview', async () => {
  for (const value of ['', '.', 'relative', null])
    await assert.rejects(previewConsentRootProvisioning(value), /absolute local root/i);
});
