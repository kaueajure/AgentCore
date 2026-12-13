import { projectionComplete } from '../dist/context/forensic-chain.js';

const unknown = 'unknown';
const outcome = (value) => value ?? unknown;

export function assessAttempt({
  observed,
  audit,
  expected,
  candidateExists,
  candidateChanged,
  runnerCompleted,
  protocolVerified,
  captureDigest,
  projectDigest,
  mode,
  verification,
  semanticContract,
  forensicStatus,
  attemptedOriginal,
}) {
  const semanticV2 = semanticContract === 'progress-v2';
  const completeProjection = [projectionComplete, 'complete'].includes(
    forensicStatus,
  );
  const progress = observed?.progress;
  const progressAudit = audit?.filter(
    (record) => record?.tool === 'agentcore_read_progress',
  );
  const records = progressAudit?.filter(
    (record) =>
      record.projectDigest === projectDigest &&
      record.originalDigest === captureDigest &&
      record.mode === mode,
  );
  const calls = records?.filter((record) => record.event === undefined);
  const offered = records?.filter(
    (record) => record.event === 'catalog-served',
  );
  const clientCalls = progress?.progressCalls;
  const defaultView = calls?.[0];
  const auditScopeConflicts = records?.length !== progressAudit?.length;
  const hasClientViews = clientCalls?.some((call) => 'view' in call);
  const digestsMatch = auditScopeConflicts
    ? 'conflicting'
    : clientCalls?.length > 0 && calls?.length > 0
      ? clientCalls.length === calls.length &&
        new Set(records.map(({ connectionId }) => connectionId)).size === 1 &&
        clientCalls.every(
          ({ digest }, index) =>
            typeof digest === 'string' &&
            digest === calls[index].outputContentDigest,
        )
        ? hasClientViews
          ? matchViews(clientCalls, calls)
          : true
        : 'conflicting'
      : unknown;
  const primaryViewMatches = defaultView
    ? defaultView.view === 'default' &&
      defaultView.decision ===
        (mode === 'progress' ? 'filtered' : 'pass-through')
    : unknown;
  const modelCompleted = outcome(
    progress && observed.diagnostics.modelFinished,
  );
  const callsObserved = progress && progress.progressAttempted > 0;
  const completeClientTrace = Boolean(progress && modelCompleted !== unknown);
  const verificationPerformed =
    verification?.performed === true &&
    typeof verification.passed === 'boolean';
  const verificationPassed = verificationPerformed
    ? verification.passed
    : unknown;
  const states = {
    runnerCompleted,
    modelStarted: progress?.turnStarted
      ? true
      : observed?.process?.started === false || completeClientTrace
        ? false
        : unknown,
    modelOutputObserved: outcome(
      progress && observed.diagnostics.modelOutputObserved,
    ),
    modelCompleted,
    mcpDiscovered: auditScopeConflicts
      ? 'conflicting'
      : offered?.length
        ? new Set(offered.map(({ connectionId }) => connectionId)).size === 1
          ? true
          : 'conflicting'
        : unknown,
    mcpCalled: callsObserved
      ? true
      : completeClientTrace
        ? calls?.length || clientCalls?.length
          ? 'conflicting'
          : false
        : unknown,
    mcpResponseReceived: outcome(
      clientCalls?.some(({ digest }) => typeof digest === 'string')
        ? true
        : clientCalls?.length || (callsObserved && completeClientTrace)
          ? false
          : null,
    ),
    responseDigestMatched: digestsMatch,
    interpretationPassed: progress?.interpretationObserved
      ? Boolean(
          progress.interpretation &&
          Object.entries(expected).every(([key, value]) =>
            Array.isArray(value)
              ? Array.isArray(progress.interpretation[key]) &&
                value.length === progress.interpretation[key].length &&
                value.every(
                  (phase, index) =>
                    phase === progress.interpretation[key][index],
                )
              : progress.interpretation[key] === value,
          ),
        )
      : unknown,
    candidateExists: outcome(candidateExists),
    candidateChanged: outcome(candidateChanged),
    verificationPerformed,
    verificationPassed,
    taskSucceeded: verificationPassed,
  };
  const originalRequests = calls
    ? calls.filter(({ view }) => view === 'original').length
    : null;
  const originalResponses = calls?.filter(({ view }) => view === 'original');
  const requestedOriginal = originalRequests > 0 || attemptedOriginal === true;
  const noOriginal = requestedOriginal
    ? false
    : originalRequests === 0 &&
        completeProjection &&
        attemptedOriginal === false &&
        progress?.progressAttempted === clientCalls?.length &&
        digestsMatch === true
      ? true
      : unknown;
  const interpretationFollowsResponse = outcome(
    progress?.interpretationFollowsResponse,
  );
  const evidence = {
    protocolVerified: outcome(protocolVerified),
    clientDeliveryVerified: stages(
      states.mcpResponseReceived,
      states.responseDigestMatched,
    ),
    behavioralInterpretationVerified: stages(
      states.interpretationPassed,
      states.responseDigestMatched,
      primaryViewMatches,
      interpretationFollowsResponse,
    ),
    compactOnlyInterpretation:
      mode === 'progress'
        ? stages(
            states.interpretationPassed,
            states.responseDigestMatched,
            primaryViewMatches,
            interpretationFollowsResponse,
            semanticV2
              ? noOriginal
              : originalRequests === null
                ? unknown
                : originalRequests === 0,
            ...(semanticV2 ? [verificationPassed] : []),
          )
        : 'unavailable',
    independentTaskVerified: states.verificationPerformed,
    providerContextVerified: 'unavailable',
    efficiencyComparisonVerified: 'unavailable',
  };
  const requirements = {
    runnerCompleted: states.runnerCompleted,
    modelStarted: states.modelStarted,
    modelCompleted: states.modelCompleted,
    mcpDiscovered: states.mcpDiscovered,
    mcpCalled: states.mcpCalled,
    mcpResponseReceived: states.mcpResponseReceived,
    responseDigestMatched: states.responseDigestMatched,
    interpretationPassed: states.interpretationPassed,
    candidateExists: states.candidateExists,
    verificationPerformed,
    protocolVerified: evidence.protocolVerified,
    primaryViewMatches,
    interpretationFollowsResponse,
    cleanClientExit: observed
      ? observed.exitCode === 0 && !observed.timedOut
      : unknown,
    ...(semanticV2 ? { forensicTraceComplete: completeProjection } : {}),
  };
  if (semanticV2) {
    delete requirements.interpretationPassed;
    delete requirements.interpretationFollowsResponse;
  }
  const reasons = Object.entries(requirements)
    .filter(([, value]) => value !== true)
    .map(([field, value]) => ({
      field,
      status:
        value === false
          ? 'failed'
          : value === 'conflicting'
            ? value
            : 'unknown',
    }));
  return {
    states,
    evidence,
    originalRequests,
    primaryViewMatches,
    trialEvidenceEligible: reasons.length === 0,
    taskSucceeded: verificationPassed,
    ...(semanticV2
      ? {
          indicators: {
            deliverySuccess: evidence.clientDeliveryVerified,
            semanticSuccess: evidence.behavioralInterpretationVerified,
            compactOnlySuccess: evidence.compactOnlyInterpretation,
            recoverySuccess: requestedOriginal
              ? digestsMatch !== true
                ? digestsMatch
                : originalResponses?.length
                  ? originalResponses.every(
                      (record) =>
                        record.outputContentDigest ===
                        record.originalContentDigest,
                    )
                  : completeClientTrace
                    ? false
                    : unknown
              : noOriginal === true
                ? 'not-requested'
                : unknown,
            taskSuccess: verificationPassed,
            experimentalEligibility: reasons.length === 0,
          },
        }
      : {}),
    experimentalEligibility: { eligible: reasons.length === 0, reasons },
    providerContextDelivery: 'unavailable',
  };
}

function matchViews(client, server) {
  if (
    server.some(
      ({ sequence, view }, index) =>
        !Number.isSafeInteger(sequence) ||
        sequence <= (index === 0 ? 0 : server[index - 1].sequence) ||
        !['default', 'original'].includes(view) ||
        (['default', 'original'].includes(client[index].view) &&
          client[index].view !== view),
    )
  )
    return 'conflicting';
  return client.every(({ view }) => ['default', 'original'].includes(view))
    ? true
    : unknown;
}

function stages(...values) {
  if (values.includes('conflicting')) return 'conflicting';
  if (values.includes(false)) return false;
  return values.every((value) => value === true) ? true : unknown;
}
