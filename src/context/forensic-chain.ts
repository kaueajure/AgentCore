import { sha256 } from './capture.js';

export type ForensicScope = {
  attemptId: string;
  planDigest: string;
  workspaceDigest: string;
};

export function forensicChain(scope: ForensicScope, events: unknown[]) {
  let previous = sha256(JSON.stringify(scope));
  const entries = events.map((event, index) => {
    const data = { sequence: index + 1, previous, event };
    previous = sha256(JSON.stringify(data));
    return { ...data, digest: previous };
  });
  return { schemaVersion: 1, scope, entries, head: previous };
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
