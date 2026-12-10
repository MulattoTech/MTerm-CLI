// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { RefineEngine } from '../dist/quality/refine-pipeline.js';

const initial = 'const value = 1;\n';
const refine = (patch = {}) =>
  RefineEngine.run({
    path: 'fixture.js',
    originalText: initial,
    proposedContent: initial,
    autoFormat: false,
    ...patch,
  });

test('explicitly skipped checks are unknown rather than clean', async () => {
  const r = await refine({ runLinter: false });
  assert.equal(r.ok, true);
  assert.equal(r.syntaxValid, true);
  assert.equal(r.lintClean, null);
  assert.equal(r.lintStatus, 'not_requested');
  assert.equal(r.typeCheckClean, null);
  assert.equal(r.typeCheckStatus, 'not_requested');
  assert.ok(!r.stagesPassed.includes('pass-4:lint-clean'));
  assert.ok(!r.stagesPassed.includes('pass-5:typecheck-clean'));
});

test('a selected heuristic lint pass is distinct from an unrequested typecheck', async () => {
  const r = await refine({ runLinter: true });
  assert.equal(r.ok, true);
  assert.equal(r.lintClean, true);
  assert.equal(r.lintStatus, 'passed');
  assert.equal(r.typeCheckClean, null);
  assert.equal(r.typeCheckStatus, 'not_requested');
});

test('requested but inapplicable typecheck does not falsely report a clean compiler result', async () => {
  const r = await refine({ runTypeCheck: true });
  assert.equal(r.ok, true); // preserve existing non-TypeScript refinement admission
  assert.equal(r.typeCheckClean, null);
  assert.equal(r.typeCheckStatus, 'not_applicable');
  assert.ok(!r.stagesPassed.includes('pass-5:typecheck-clean'));
});

test('a requested TypeScript check without process admission remains blocked', async () => {
  const r = await refine({ path: 'fixture.ts', runTypeCheck: true, runLinter: false });
  assert.equal(r.ok, false);
  assert.equal(r.typeCheckClean, null);
  assert.equal(r.typeCheckStatus, 'unavailable');
  assert.equal(r.lintStatus, 'not_requested');
  assert.ok(!r.stagesPassed.includes('pass-5:typecheck-clean'));
});

test('early syntax and patch failures explicitly report unreached checks', async () => {
  for (const patch of [{ proposedContent: 'const value = ;' }, { proposedPatch: 'not a unified diff' }]) {
    const r = await refine(patch);
    assert.equal(r.ok, false);
    assert.equal(r.lintClean, null);
    assert.equal(r.typeCheckClean, null);
    assert.equal(r.lintStatus, 'not_reached');
    assert.equal(r.typeCheckStatus, 'not_reached');
  }
});
