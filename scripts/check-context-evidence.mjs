import assert from 'node:assert/strict';
import process from 'node:process';
import { assessAttempt } from './context-pilot-evidence.mjs';

const counts = { prepare: 2, compile: 10, bundle: 0, finalize: 1 };
const tool = 'agentcore_read_progress';
const common = {
  tool,
  projectDigest: 'project',
  originalDigest: 'capture',
  connectionId: 'session',
  mode: 'progress',
};
const base = {
  observed: {
    exitCode: 0,
    timedOut: false,
    process: { started: true },
    diagnostics: { modelFinished: true, modelOutputObserved: true },
    progress: {
      turnStarted: true,
      progressAttempted: 1,
      progressCalls: [{ digest: 'response' }],
      interpretation: counts,
      interpretationObserved: true,
      interpretationFollowsResponse: true,
    },
  },
  audit: [
    { ...common, event: 'catalog-served' },
    {
      ...common,
      view: 'default',
      decision: 'filtered',
      outputContentDigest: 'response',
    },
  ],
  expected: counts,
  candidateProduced: true,
  runnerCompleted: true,
  protocolVerified: true,
  captureDigest: 'capture',
  projectDigest: 'project',
  mode: 'progress',
  verification: { passed: true },
};
const successful = assessAttempt(base);
const clone = (value) => JSON.parse(JSON.stringify(value));
assert.equal(successful.experimentalEligibility.eligible, true);
assert.equal(successful.evidence.compactOnlyInterpretation, true);
assert.equal(successful.evidence.efficiencyComparisonVerified, 'unavailable');
assert.equal(successful.providerContextDelivery, 'unavailable');
function test(field, value, modify) {
  const input = clone(base);
  modify(input);
  const result = assessAttempt(input);
  assert.equal(result.states[field], value, field);
  assert.equal(result.experimentalEligibility.eligible, false, field);
}
test('modelCompleted', 'unknown', ({ observed }) => {
  observed.diagnostics.modelFinished = null;
});
test('modelCompleted', false, ({ observed }) => {
  observed.diagnostics.modelFinished = false;
});
test('modelStarted', 'unknown', ({ observed }) => {
  observed.diagnostics = { modelFinished: null, modelOutputObserved: false };
});
test('mcpDiscovered', 'unknown', (input) => {
  input.audit.shift();
});
test('mcpCalled', false, ({ observed }) => {
  observed.progress.progressAttempted = 0;
  observed.progress.progressCalls = [];
});
test('mcpResponseReceived', false, ({ observed }) => {
  observed.progress.progressCalls = [];
});
test('responseDigestMatched', false, ({ observed }) => {
  observed.progress.progressCalls[0].digest = 'mismatch';
});
test('interpretationPassed', false, ({ observed }) => {
  observed.progress.interpretation.compile++;
});
test('candidateProduced', false, (input) => {
  input.candidateProduced = false;
});
test('independentVerificationPassed', false, (input) => {
  input.verification.passed = false;
});
test('independentVerificationPassed', 'unknown', (input) => {
  delete input.verification;
});
test('runnerCompleted', false, (input) => {
  input.runnerCompleted = false;
});
test('mcpDiscovered', 'unknown', (input) => {
  input.audit = null;
});
const restored = clone(base);
restored.audit.push({
  ...common,
  view: 'original',
  decision: 'pass-through',
  outputContentDigest: 'original',
});
restored.observed.progress.progressCalls.push({ digest: 'original' });
assert.equal(assessAttempt(restored).evidence.compactOnlyInterpretation, false);
const originalFirst = clone(base);
originalFirst.audit[1].view = 'original';
assert.equal(
  assessAttempt(originalFirst).experimentalEligibility.eligible,
  false,
);
process.stdout.write(
  'Independent lifecycle, progress attribution, failure and eligibility checks passed.\n',
);
