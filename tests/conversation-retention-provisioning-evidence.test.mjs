// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-provisioning-evidence (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, stat, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  captureReadOnlyProvisioningEvidence,
  summarizeProvisioningEvidence,
} from '../dist/conversation-retention-provisioning-evidence.js';
import { buildConsentProvisioningPlan } from '../dist/conversation-retention-provisioning-preview.js';

const root = () => mkdtemp(join(tmpdir(), 'mterm-provision-evidence-'));
const at = '2026-11-16T23:59:00.000Z';

test('canonical evidence is deterministic, nonsecret and integrity fingerprinted', () => {
  const plan = buildConsentProvisioningPlan([
    { role: 'root', exists: true, reason: 'unprotected_acl' },
    { role: 'authority', exists: false, reason: 'inspection_unavailable' },
    { role: 'gaps', exists: true, reason: 'untrusted_access' },
  ]);
  const a = summarizeProvisioningEvidence(plan, at);
  const b = summarizeProvisioningEvidence(plan, at);
  assert.deepEqual(a, b);
  assert.equal(a.schemaVersion, 1);
  assert.equal(a.ready, false);
  assert.equal(a.applied, false);
  assert.match(a.sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(
    a.directories.map((d) => d.role),
    ['root', 'authority', 'gaps'],
  );
  assert.ok(!JSON.stringify(a).includes('S-1-5-'));
});

test('tampered or malformed plans cannot be certified as evidence', () => {
  const plan = buildConsentProvisioningPlan([
    { role: 'root', exists: true, reason: 'approved' },
    { role: 'authority', exists: true, reason: 'approved' },
    { role: 'gaps', exists: true, reason: 'approved' },
  ]);
  assert.throws(() => summarizeProvisioningEvidence({ ...plan, applied: true }, at), /Invalid/);
  assert.throws(() => summarizeProvisioningEvidence(plan, 'bad'), /Invalid/);
  assert.throws(() => summarizeProvisioningEvidence({ ...plan, directories: [] }, at), /Invalid/);
});

test('real disposable Windows preview yields redacted report without creating directories', async () => {
  const directory = await root();
  const evidence = await captureReadOnlyProvisioningEvidence(directory, () => at);
  assert.equal(evidence.ready, false);
  assert.equal(evidence.directories[1].action, 'create_then_review');
  assert.equal(evidence.directories[2].action, 'create_then_review');
  assert.ok(!JSON.stringify(evidence).includes(directory));
  await assert.rejects(stat(join(directory, 'coverage-authority')), { code: 'ENOENT' });
  await assert.rejects(stat(join(directory, 'coverage-gaps')), { code: 'ENOENT' });
});

test('existing blocked fixture is not repaired, overwritten or disclosed', async () => {
  const directory = await root();
  await mkdir(join(directory, 'coverage-authority'));
  const blocked = join(directory, 'coverage-gaps');
  await writeFile(blocked, 'owned-fixture');
  const evidence = await captureReadOnlyProvisioningEvidence(directory, () => at);
  assert.equal(evidence.ready, false);
  assert.equal(evidence.directories[2].action, 'manual_inspection');
  assert.equal(await readFile(blocked, 'utf8'), 'owned-fixture');
  assert.ok(!JSON.stringify(evidence).includes(directory));
});
