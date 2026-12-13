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
  candidateExists: true,
  candidateChanged: true,
  runnerCompleted: true,
  protocolVerified: true,
  captureDigest: 'capture',
  projectDigest: 'project',
  mode: 'progress',
  verification: { performed: true, passed: true },
};
const successful = assessAttempt(base);
const clone = (value) => JSON.parse(JSON.stringify(value));
assert.equal(successful.experimentalEligibility.eligible, true);
assert.equal(successful.states.verificationPerformed, true);
assert.equal(successful.taskSucceeded, true);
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
const noOutput = clone(base);
noOutput.observed.diagnostics = {
  modelFinished: false,
  modelOutputObserved: false,
};
assert.equal(assessAttempt(noOutput).states.modelStarted, true);
assert.equal(assessAttempt(noOutput).states.modelOutputObserved, false);
test('mcpDiscovered', 'unknown', (input) => {
  input.audit.shift();
});
test('mcpCalled', false, ({ observed, audit }) => {
  observed.progress.progressAttempted = 0;
  observed.progress.progressCalls = [];
  audit.pop();
});
test('mcpCalled', 'conflicting', ({ observed }) => {
  observed.progress.progressAttempted = 0;
  observed.progress.progressCalls = [];
});
test('mcpResponseReceived', false, ({ observed }) => {
  observed.progress.progressCalls = [];
});
test('responseDigestMatched', 'conflicting', ({ observed }) => {
  observed.progress.progressCalls[0].digest = 'mismatch';
});
test('interpretationPassed', false, ({ observed }) => {
  observed.progress.interpretation.compile++;
});
test('candidateExists', false, (input) => {
  input.candidateExists = false;
  input.candidateChanged = 'unknown';
  delete input.verification;
});
const rejected = clone(base);
rejected.candidateChanged = false;
rejected.verification.passed = false;
const failure = assessAttempt(rejected);
assert.equal(failure.states.candidateChanged, false);
assert.equal(failure.states.verificationPerformed, true);
assert.equal(failure.states.verificationPassed, false);
assert.equal(failure.taskSucceeded, false);
assert.equal(failure.trialEvidenceEligible, true);
test('verificationPerformed', false, (input) => {
  delete input.verification;
});
test('runnerCompleted', false, (input) => {
  input.runnerCompleted = false;
});
test('mcpDiscovered', 'unknown', (input) => {
  input.audit = null;
});
test('mcpDiscovered', 'conflicting', (input) => {
  input.audit[0].projectDigest = 'foreign-project';
});
const missingAudit = clone(base);
missingAudit.audit = null;
assert.equal(assessAttempt(missingAudit).states.mcpCalled, true);
assert.equal(assessAttempt(missingAudit).states.mcpResponseReceived, true);
const responseWithoutCall = clone(base);
responseWithoutCall.observed.progress.progressAttempted = 0;
responseWithoutCall.observed.diagnostics.modelFinished = null;
assert.equal(assessAttempt(responseWithoutCall).states.mcpCalled, 'unknown');
assert.equal(
  assessAttempt(responseWithoutCall).states.mcpResponseReceived,
  true,
);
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
const v2 = {
  ...clone(base),
  semanticContract: 'progress-v2',
  forensicStatus: 'projection-complete',
  attemptedOriginal: false,
};
const facts = {
  ...counts,
  order: ['prepare', 'compile', 'finalize'],
  mostFrequent: 'compile',
  total: 13,
};
v2.expected = facts;
v2.observed.progress.interpretation = clone(facts);
assert.deepEqual(assessAttempt(v2).indicators, {
  deliverySuccess: true,
  semanticSuccess: true,
  compactOnlySuccess: true,
  recoverySuccess: 'not-requested',
  taskSuccess: true,
  experimentalEligibility: true,
});
for (const forensicStatus of ['incomplete', 'unavailable']) {
  const assessment = assessAttempt({ ...v2, forensicStatus });
  assert.equal(assessment.indicators.deliverySuccess, true);
  assert.equal(assessment.indicators.compactOnlySuccess, 'unknown');
  assert.equal(assessment.indicators.experimentalEligibility, false);
}
const recovery = clone(v2);
recovery.observed.progress.progressAttempted++;
recovery.observed.progress.progressCalls.push({ digest: 'original' });
recovery.audit.push({
  ...common,
  view: 'original',
  outputContentDigest: 'original',
  originalContentDigest: 'original',
});
const restoredV2 = assessAttempt(recovery).indicators;
assert.equal(restoredV2.recoverySuccess, true);
assert.equal(restoredV2.compactOnlySuccess, false);
assert.equal(restoredV2.experimentalEligibility, true);
recovery.audit[2].originalContentDigest = 'different';
assert.equal(assessAttempt(recovery).indicators.recoverySuccess, false);
recovery.observed.progress.progressCalls[1].digest = 'different';
assert.equal(assessAttempt(recovery).indicators.deliverySuccess, 'conflicting');
const wrong = clone(v2);
wrong.observed.progress.interpretation.order.reverse();
assert.equal(assessAttempt(wrong).indicators.semanticSuccess, false);
assert.equal(assessAttempt(wrong).indicators.experimentalEligibility, true);
const failedTask = clone(v2);
failedTask.verification.passed = false;
assert.equal(assessAttempt(failedTask).indicators.taskSuccess, false);
assert.equal(assessAttempt(failedTask).indicators.compactOnlySuccess, false);
assert.equal(
  assessAttempt(failedTask).indicators.experimentalEligibility,
  true,
);

const sameContent = clone(v2);
sameContent.mode = 'identity';
sameContent.audit = sameContent.audit.map((row) => ({
  ...row,
  mode: 'identity',
}));
sameContent.audit[1].decision = 'pass-through';
sameContent.audit[1].sequence = 1;
sameContent.audit[1].originalContentDigest = 'response';
sameContent.audit.push({
  ...sameContent.audit[1],
  sequence: 2,
  view: 'original',
});
sameContent.observed.progress.progressAttempted = 2;
sameContent.observed.progress.progressCalls = [
  { digest: 'response', view: 'default' },
  { digest: 'response', view: 'original' },
];
assert.equal(assessAttempt(sameContent).indicators.deliverySuccess, true);
const wrongViews = clone(sameContent);
wrongViews.observed.progress.progressCalls.reverse();
assert.equal(
  assessAttempt(wrongViews).indicators.deliverySuccess,
  'conflicting',
);
const duplicateSequence = clone(sameContent);
duplicateSequence.audit[2].sequence = 1;
assert.equal(
  assessAttempt(duplicateSequence).indicators.deliverySuccess,
  'conflicting',
);
const unobservedView = clone(sameContent);
unobservedView.observed.progress.progressCalls[1].view = null;
assert.equal(
  assessAttempt(unobservedView).indicators.deliverySuccess,
  'unknown',
);
assert.equal(
  assessAttempt(unobservedView).indicators.recoverySuccess,
  'unknown',
);
assert.equal(assessAttempt(unobservedView).trialEvidenceEligible, false);
assert.equal(
  assessAttempt({ ...v2, attemptedOriginal: null }).indicators
    .compactOnlySuccess,
  'unknown',
);
