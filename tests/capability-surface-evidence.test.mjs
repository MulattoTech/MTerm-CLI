// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { validateToolSurfaceEvidence } from '../scripts/capability-surface-evidence.mjs';
import {
  loadCapabilityRegister,
  validateCapabilityRegister,
  renderCapabilityReport,
} from '../scripts/capability-register.mjs';

const fixture = () => ({
  schemaVersion: 1,
  kind: 'literal_source_and_count_only_advertisement',
  observedAt: '2026-12-10T19:25:21.440Z',
  standalone: {
    layer: 'standalone_cli',
    repository: 'MulattoTech/MTerm-CLI',
    sourceRevision: 'a'.repeat(40),
    sourcePath: 'src/mcp.ts',
    sourceBlob: 'b'.repeat(40),
    workingTreeSha256: 'c'.repeat(64),
    observation: 'direct_literal_registrations',
    names: ['fixture_one', 'fixture_two'],
    count: 2,
  },
  managedBridge: {
    layer: 'managed_bridge',
    repository: 'MulattoTech/MTechLabs-Access',
    sourceRevision: 'd'.repeat(40),
    sourcePath: 'integrations/mcp-manager/lib/engineering-tools.mjs',
    sourceBlob: 'e'.repeat(40),
    workingTreeSha256: 'f'.repeat(64),
    observation: 'direct_literal_engineering_registrations',
    names: ['fixture_three', 'fixture_two'],
    count: 2,
  },
  hostAdvertisement: {
    observation: 'reported_count_only',
    count: 4,
    matchedStandaloneLiteralCount: 1,
    matchedManagedLiteralCount: 2,
    privateReceiptSha256: '1'.repeat(64),
  },
});
const ref = (f) => ({
  id: 'ngm-f40-fixture',
  evidencePath: 'docs/engineering-runs/evidence/ngm-f40-fixture.json',
  observedAt: f.observedAt,
  standaloneRevision: f.standalone.sourceRevision,
  managedBridgeRevision: f.managedBridge.sourceRevision,
});
const rejected = (change) => {
  const f = fixture();
  const r = ref(f);
  change(f, r);
  assert.throws(() => validateToolSurfaceEvidence(f, r), /TOOL_SURFACE/);
};

test('deterministic lexical comparison does not infer behavioral or deployed parity', () => {
  const f = fixture();
  const result = validateToolSurfaceEvidence(f, ref(f));
  assert.deepEqual(result, validateToolSurfaceEvidence(structuredClone(f), ref(f)));
  assert.equal(result.standaloneLiteralCount, 2);
  assert.equal(result.managedEngineeringLiteralCount, 2);
  assert.equal(result.sharedLiteralNameCount, 1);
  assert.equal(result.reportedHostAdvertisedCount, 4);
  assert.equal(result.reportedStandaloneAdvertisedOverlap, 1);
  assert.equal(result.reportedManagedAdvertisedOverlap, 2);
  assert.equal(result.contractParity, 'NOT_COMPARED');
  assert.equal(result.authorizedInvocation, 'NOT_VERIFIED');
  assert.equal(result.deployedBehavior, 'NOT_VERIFIED');
  assert.equal(result.wholeRequirementAcceptance, false);
});

test('noncanonical or unknown observation types and additional authority claims fail', () => {
  rejected((f) => {
    f.schemaVersion = 2;
  });
  rejected((f) => {
    f.kind = 'runtime_verified';
  });
  rejected((f) => {
    f.standalone.observation = 'isolated_runtime';
  });
  rejected((f) => {
    f.hostAdvertisement.observation = 'authorized_invocation';
  });
  rejected((f) => {
    f.hostAdvertisement.permissions = ['read'];
  });
  rejected((f) => {
    f.wholeRequirementAcceptance = true;
  });
});

test('scope, pinned revisions, source identities and observation time are mandatory', () => {
  rejected((f) => {
    f.standalone.repository = 'MulattoTech/MTechLabs-Access';
  });
  rejected((f) => {
    f.managedBridge.layer = 'standalone_cli';
  });
  rejected((f) => {
    f.standalone.sourceRevision = 'main';
  });
  rejected((f, r) => {
    r.standaloneRevision = '9'.repeat(40);
  });
  rejected((f) => {
    f.managedBridge.sourcePath = 'unrelated.mjs';
  });
  rejected((f) => {
    f.managedBridge.sourceBlob = 'bad';
  });
  rejected((f) => {
    f.standalone.workingTreeSha256 = 'bad';
  });
  rejected((f, r) => {
    r.observedAt = '2026-12-11T00:00:00Z';
  });
});

test('duplicate, missing, oversized and invalid literal names are rejected', () => {
  rejected((f) => {
    f.standalone.names = ['fixture_one', 'fixture_one'];
  });
  rejected((f) => {
    f.standalone.names = ['fixture_two', 'fixture_one'];
  });
  rejected((f) => {
    f.standalone.names.pop();
  });
  rejected((f) => {
    f.standalone.names = ['fixture_one', '/synthetic'];
  });
  rejected((f) => {
    f.standalone.names = Array.from({ length: 257 }, (_, i) => 'fixture_' + String(i).padStart(3, '0'));
    f.standalone.count = 257;
  });
  rejected((f) => {
    f.standalone.names = [];
    f.standalone.count = 0;
  });
});

test('count-only host evidence cannot overstate overlaps or include private raw lists', () => {
  rejected((f) => {
    f.hostAdvertisement.count = 0;
  });
  rejected((f) => {
    f.hostAdvertisement.matchedStandaloneLiteralCount = 3;
  });
  rejected((f) => {
    f.hostAdvertisement.matchedManagedLiteralCount = -1;
  });
  rejected((f) => {
    f.hostAdvertisement.count = 1;
  });
  rejected((f) => {
    f.hostAdvertisement.privateReceiptSha256 = 'bad';
  });
  rejected((f) => {
    f.hostAdvertisement.names = ['fixture_one'];
  });
});

test('existing register loads pinned surface evidence without changing acceptance', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const { register, context } = await loadCapabilityRegister(root);
  const metrics = validateCapabilityRegister(register, context);
  const item = metrics.toolSurfaceComparisons.find((x) => x.id === 'ngm-f40-tool-surfaces-20261210');
  assert.ok(item);
  assert.equal(item.standaloneLiteralCount, 49);
  assert.equal(item.managedEngineeringLiteralCount, 28);
  assert.equal(item.sharedLiteralNameCount, 0);
  assert.equal(item.reportedHostAdvertisedCount, 53);
  assert.equal(item.reportedStandaloneAdvertisedOverlap, 10);
  assert.equal(item.reportedManagedAdvertisedOverlap, 28);
  for (const key of ['codeComplete', 'tested', 'merged', 'deployed', 'accepted'])
    assert.equal(metrics[key], 0);
  assert.match(renderCapabilityReport(register, metrics), /literal-name overlap.*not behavioral parity/i);
  const changed = structuredClone(context);
  const observation = register.toolSurfaceObservations.find((x) => x.id === item.id);
  changed.evidenceTexts[observation.evidencePath] += ' ';
  assert.throws(() => validateCapabilityRegister(register, changed), /EVIDENCE_CHANGED/);
  const altered = structuredClone(register);
  altered.toolSurfaceObservations[0].standaloneRevision = '9'.repeat(40);
  assert.throws(() => validateCapabilityRegister(altered, context), /TOOL_SURFACE/);
  const wrong = structuredClone(context);
  const data = JSON.parse(wrong.evidenceTexts[observation.evidencePath]);
  data.hostAdvertisement.observation = 'authorized_invocation';
  const text = JSON.stringify(data);
  wrong.evidenceTexts[observation.evidencePath] = text;
  const rehashed = structuredClone(register);
  rehashed.inputEvidenceHashes[observation.evidencePath] = createHash('sha256').update(text).digest('hex');
  assert.throws(() => validateCapabilityRegister(rehashed, wrong), /TOOL_SURFACE/);
});
test('reported overlaps must fit inside the advertised count together', () => {
  rejected((f) => {
    f.hostAdvertisement.count = 2;
    f.hostAdvertisement.matchedStandaloneLiteralCount = 2;
    f.hostAdvertisement.matchedManagedLiteralCount = 2;
  });
});
