// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { RefineEngine } from '../dist/quality/refine-pipeline.js';

test('refinement reports the existing case-sensitive compiler-check applicability without claiming compiler execution', async () => {
  const initial = 'const value = 1;\n';
  for (const path of ['fixture.ts', 'fixture.d.ts']) {
    const result = await RefineEngine.run({
      path,
      originalText: initial,
      autoFormat: false,
      runLinter: false,
      runTypeCheck: true,
    });
    assert.equal(result.ok, false);
    assert.equal(result.typeCheckStatus, 'unavailable');
    assert.equal(result.typeCheckClean, null);
    assert.ok(result.stagesPassed.includes('pass-5:typecheck-unavailable'));
  }
  for (const path of ['fixture.TS', 'fixture.mts', 'fixture.cts', 'fixture.js']) {
    const result = await RefineEngine.run({
      path,
      originalText: initial,
      autoFormat: false,
      runLinter: false,
      runTypeCheck: true,
    });
    assert.equal(result.syntaxValid, true);
    assert.equal(result.typeCheckStatus, 'not_applicable');
    assert.equal(result.typeCheckClean, null);
    assert.ok(!result.stagesPassed.includes('pass-5:typecheck-clean'));
  }
  const unsupported = await RefineEngine.run({
    path: 'fixture.tsx',
    originalText: initial,
    autoFormat: false,
    runLinter: false,
    runTypeCheck: true,
  });
  assert.equal(unsupported.ok, false);
  assert.equal(unsupported.typeCheckStatus, 'not_reached');
  assert.equal(unsupported.typeCheckClean, null);
});
