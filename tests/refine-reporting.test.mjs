// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { RefineEngine } from '../dist/quality/refine-pipeline.js';
import { TypeChecker } from '../dist/quality/typecheck.js';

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

test('unavailable compiler reporting does not perform compiler discovery or present an error count as a completed check', async () => {
  const original = TypeChecker.checkProject;
  let calls = 0;
  TypeChecker.checkProject = async () => {
    calls++;
    throw new Error('Unexpected compiler discovery');
  };
  try {
    const r = await refine({ path: 'fixture.ts', runTypeCheck: true, runLinter: false });
    assert.equal(calls, 0);
    assert.equal(r.ok, false);
    assert.equal(r.typeCheckClean, null);
    assert.equal(r.typeCheckStatus, 'unavailable');
    assert.ok(r.stagesPassed.includes('pass-5:typecheck-unavailable'));
    assert.ok(!r.stagesPassed.some((s) => s.startsWith('pass-5:typecheck-errors-')));
    assert.match(r.failureReason, /not performed.*permission/i);
    assert.deepEqual(r.typeCheckDiagnostics, []);
  } finally {
    TypeChecker.checkProject = original;
  }
});

test('serialized review report preserves unknown clean results without changing selected-check admission', async () => {
  const skipped = JSON.parse(JSON.stringify(await refine({ runLinter: false })));
  assert.equal(skipped.ok, true);
  assert.equal(skipped.lintClean, null);
  assert.equal(skipped.typeCheckClean, null);
  assert.equal(skipped.lintStatus, 'not_requested');
  assert.equal(skipped.typeCheckStatus, 'not_requested');
  const denied = JSON.parse(JSON.stringify(await refine({ path: 'fixture.ts', runTypeCheck: true })));
  assert.equal(denied.ok, false);
  assert.equal(denied.typeCheckClean, null);
  assert.equal(denied.typeCheckStatus, 'unavailable');
  assert.ok(denied.stagesPassed.includes('pass-5:typecheck-unavailable'));
});
