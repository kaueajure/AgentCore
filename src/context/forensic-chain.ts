import { sha256 } from './capture.js';

export type ForensicScope = {
  attemptId: string;
  planDigest: string;
  workspaceDigest: string;
};

export const forensicArtifactLimit = 2 * 1024 * 1024;
export const projectionComplete = 'projection-complete';

export function forensicCoverage(input: {
  collected: boolean;
  dropped: number;
  discardedInput: number;
  protocolFailures: number;
  transportFailures: number;
  terminalObserved: boolean;
  stderrTruncated: boolean;
}) {
  if (!input.collected) return 'unavailable';
  return input.dropped ||
    input.discardedInput ||
    input.protocolFailures ||
    input.transportFailures ||
    !input.terminalObserved ||
    input.stderrTruncated
    ? 'incomplete'
    : projectionComplete;
}

export function forensicChain(scope: ForensicScope, events: unknown[]) {
  let previous = sha256(JSON.stringify(scope));
  const entries = events.map((event, index) => {
    const data = { sequence: index + 1, previous, event };
    previous = sha256(JSON.stringify(data));
    return { ...data, digest: previous };
  });
  return { schemaVersion: 1, scope, entries, head: previous };
}

export function verifyForensicArtifact(
  body: Buffer,
  scope: ForensicScope,
  digest: string,
  auditDigest: string,
) {
  if (body.length > forensicArtifactLimit || sha256(body) !== digest)
    return false;
  try {
    const trace = JSON.parse(body.toString('utf8'));
    return (
      verifyForensicChain(trace, scope) &&
      trace.entries.at(-1)?.event?.event === 'runner.closed' &&
      trace.entries.at(-1)?.event?.auditDigest === auditDigest
    );
  } catch {
    return false;
  }
}

export function verifyForensicChain(raw: unknown, scope: ForensicScope) {
  if (
    !raw ||
    typeof raw !== 'object' ||
    !('entries' in raw) ||
    !Array.isArray(raw.entries) ||
    raw.entries.length > 520 ||
    raw.entries.some(
      (entry) => !entry || typeof entry !== 'object' || !('event' in entry),
    )
  )
    return false;
  return (
    JSON.stringify(raw) ===
    JSON.stringify(
      forensicChain(
        scope,
        raw.entries.map(({ event }) => event),
      ),
    )
  );
}
