const unknown = 'unknown';
const outcome = (value) => value ?? unknown;

export function assessAttempt({
  observed,
  audit,
  expected,
  candidateProduced,
  runnerCompleted,
  protocolVerified,
  captureDigest,
  projectDigest,
  mode,
  verification,
}) {
  const progress = observed?.progress;
  const records = audit?.filter(
    (record) =>
      record?.tool === 'agentcore_read_progress' &&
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
  const digestsMatch =
    clientCalls?.length > 0 && calls?.length > 0
      ? clientCalls.length === calls.length &&
        new Set(records.map(({ connectionId }) => connectionId)).size === 1 &&
        clientCalls.every(
          ({ digest }, index) =>
            typeof digest === 'string' &&
            digest === calls[index].outputContentDigest,
        )
      : unknown;
  const primaryViewMatches = defaultView
    ? defaultView.view === 'default' &&
      defaultView.decision ===
        (mode === 'progress' ? 'filtered' : 'pass-through')
    : unknown;
  const modelCompleted = outcome(
    progress && observed.diagnostics.modelFinished,
  );
  const callsObserved =
    progress && (progress.progressAttempted > 0 || clientCalls.length > 0);
  const states = {
    runnerCompleted,
    modelStarted: progress?.turnStarted
      ? outcome(
          observed.diagnostics.modelOutputObserved ||
            observed.diagnostics.modelFinished === true
            ? true
            : null,
        )
      : observed?.process?.started === false
        ? false
        : unknown,
    modelCompleted,
    mcpDiscovered: offered?.length ? true : unknown,
    mcpCalled: callsObserved
      ? true
      : modelCompleted !== unknown
        ? false
        : unknown,
    mcpResponseReceived: outcome(
      clientCalls?.length || (callsObserved && modelCompleted !== unknown)
        ? clientCalls.some(({ digest }) => digest !== null)
        : null,
    ),
    responseDigestMatched: digestsMatch,
    interpretationPassed: progress?.interpretationObserved
      ? Boolean(
          progress.interpretation &&
          Object.entries(expected).every(
            ([key, count]) => progress.interpretation[key] === count,
          ),
        )
      : unknown,
    candidateProduced: outcome(candidateProduced),
    independentVerificationPassed: outcome(verification?.passed),
  };
  const originalRequests = calls
    ? calls.filter(({ view }) => view === 'original').length
    : null;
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
            originalRequests === null ? unknown : originalRequests === 0,
          )
        : 'unavailable',
    independentTaskVerified: states.independentVerificationPassed,
    providerContextVerified: 'unavailable',
    efficiencyComparisonVerified: 'unavailable',
  };
  const requirements = {
    ...states,
    protocolVerified: evidence.protocolVerified,
    primaryViewMatches,
    interpretationFollowsResponse,
    cleanClientExit: observed
      ? observed.exitCode === 0 && !observed.timedOut
      : unknown,
  };
  const reasons = Object.entries(requirements)
    .filter(([, value]) => value !== true)
    .map(([field, value]) => ({
      field,
      status: value === false ? 'failed' : 'unknown',
    }));
  return {
    states,
    evidence,
    originalRequests,
    primaryViewMatches,
    experimentalEligibility: { eligible: reasons.length === 0, reasons },
    providerContextDelivery: 'unavailable',
  };
}

function stages(...values) {
  if (values.includes(false)) return false;
  return values.every((value) => value === true) ? true : unknown;
}
