// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-acl-admission (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { assessConsentAcl, inspectWindowsConsentAcl } from '../dist/conversation-retention-acl-admission.js';
import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ownerSid = 'S-1-5-21-111-222-333-1001';
const base = () => ({
  ownerSid,
  aclOwnerSid: ownerSid,
  protected: true,
  entries: [
    { sid: ownerSid, type: 'Allow', rights: 'FullControl', inherited: false },
    { sid: 'S-1-5-18', type: 'Allow', rights: 'FullControl', inherited: false },
    { sid: 'S-1-5-32-544', type: 'Allow', rights: 'FullControl', inherited: false },
  ],
});

test('protected owner/system/admin synthetic descriptor is admitted', () => {
  assert.deepEqual(assessConsentAcl(base()), { admissible: true, reason: 'approved' });
});
test('inherited or untrusted ACL entries fail closed', () => {
  assert.equal(assessConsentAcl({ ...base(), protected: false }).admissible, false);
  assert.equal(
    assessConsentAcl({
      ...base(),
      entries: [...base().entries, { sid: 'S-1-5-32-545', type: 'Allow', rights: 'Read', inherited: true }],
    }).admissible,
    false,
  );
  assert.equal(
    assessConsentAcl({
      ...base(),
      entries: [
        ...base().entries,
        { sid: 'S-1-5-21-444-555-666-1002', type: 'Allow', rights: 'Modify', inherited: false },
      ],
    }).admissible,
    false,
  );
});
test('wrong owner, denial ACE or malformed input refuse admission', () => {
  assert.equal(assessConsentAcl({ ...base(), aclOwnerSid: 'S-1-5-18' }).admissible, false);
  assert.equal(
    assessConsentAcl({
      ...base(),
      entries: [...base().entries, { sid: ownerSid, type: 'Deny', rights: 'Read', inherited: false }],
    }).admissible,
    false,
  );
  for (const value of [null, {}, { ...base(), entries: 'wrong' }, { ...base(), entries: [] }])
    assert.equal(assessConsentAcl(value).admissible, false);
});
test('live disposable Windows root is inspected read-only, not implicitly approved', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'mterm-acl-admission-')));
  const result = await inspectWindowsConsentAcl(directory);
  assert.equal(typeof result.admissible, 'boolean');
  assert.equal(result.admissible, false);
  assert.ok(!JSON.stringify(result).includes(directory));
  assert.ok(
    ['unprotected_acl', 'untrusted_access', 'inspection_unavailable', 'identity_mismatch'].includes(
      result.reason,
    ),
  );
});
