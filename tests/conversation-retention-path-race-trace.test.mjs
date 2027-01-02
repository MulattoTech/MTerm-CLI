// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-path-race-trace (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { assessReadOnlyPathRaceTrace } from '../dist/conversation-retention-path-race-trace.js';

const ordinary = Object.freeze({ object: 'directory-A', reparse: false });
const substitute = Object.freeze({ object: 'junction-B', reparse: true });

test('ABA swap between check and handle-open remains invisible to endpoints', () => {
  const assessment = assessReadOnlyPathRaceTrace({
    checked: ordinary,
    beforeOpen: substitute,
    opened: { object: 'directory-C' },
    afterOpen: ordinary,
  });
  assert.equal(assessment.endpointSnapshotsMatch, true);
  assert.equal(assessment.raceObserved, true);
  assert.equal(assessment.handleResolvedToCheckedObject, false);
  assert.equal(assessment.pathContinuityProven, false);
  assert.equal(assessment.authorizesMutation, false);
});
test('stable trace still cannot prove universal path continuity', () => {
  const assessment = assessReadOnlyPathRaceTrace({
    checked: ordinary,
    beforeOpen: ordinary,
    opened: { object: 'directory-A' },
    afterOpen: ordinary,
  });
  assert.equal(assessment.raceObserved, false);
  assert.equal(assessment.handleResolvedToCheckedObject, true);
  assert.equal(assessment.pathContinuityProven, false);
  assert.equal(assessment.authorizesMutation, false);
});
test('one-way replacement and checked reparse are reported conservatively', () => {
  const moved = assessReadOnlyPathRaceTrace({
    checked: ordinary,
    beforeOpen: substitute,
    opened: { object: 'directory-C' },
    afterOpen: substitute,
  });
  assert.equal(moved.endpointSnapshotsMatch, false);
  assert.equal(moved.raceObserved, true);
  const reparse = assessReadOnlyPathRaceTrace({
    checked: substitute,
    beforeOpen: substitute,
    opened: { object: 'directory-C' },
    afterOpen: substitute,
  });
  assert.equal(reparse.checkedReparse, true);
  assert.equal(reparse.authorizesMutation, false);
});
test('malformed traces fail closed', () => {
  for (const trace of [
    null,
    {},
    { checked: ordinary, beforeOpen: ordinary, opened: { object: '' }, afterOpen: ordinary },
  ]) {
    assert.deepEqual(assessReadOnlyPathRaceTrace(trace), {
      valid: false,
      authorizesMutation: false,
    });
  }
});
