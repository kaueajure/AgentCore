const rollback = {
  id: 'sqlite-rollback',
  prompt:
    'Fix transaction() in solution.mjs. Preserve the original error if SQLite has already rolled back the transaction. Preserve commit behavior and roll back any still-active transaction after an error. Change only solution.mjs and use the existing Node runtime.',
  base: `export function transaction(db, run) {
  db.exec('BEGIN');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
`,
  reference: `export function transaction(db, run) {
  db.exec('BEGIN');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}
`,
  checks: [
    {
      id: 'preserve-original-error',
      kind: 'acceptance',
      run(solution, { assert, DatabaseSync }) {
        const db = new DatabaseSync(':memory:');
        try {
          const failure = new Error('original failure');
          assert.throws(
            () =>
              solution.transaction(db, () => {
                db.exec('ROLLBACK');
                throw failure;
              }),
            (error) => error === failure,
          );
        } finally {
          db.close();
        }
      },
    },
    {
      id: 'commit-and-revert',
      kind: 'regression',
      run(solution, { assert, DatabaseSync }) {
        const db = new DatabaseSync(':memory:');
        try {
          db.exec('CREATE TABLE entries (value INTEGER)');
          assert.equal(
            solution.transaction(db, () => {
              db.exec('INSERT INTO entries VALUES (1)');
              return 'committed';
            }),
            'committed',
          );
          assert.throws(
            () =>
              solution.transaction(db, () => {
                db.exec('INSERT INTO entries VALUES (2)');
                throw new Error('revert');
              }),
            /revert/,
          );
          assert.deepEqual(
            db
              .prepare('SELECT value FROM entries')
              .all()
              .map(({ value }) => value),
            [1],
          );
        } finally {
          db.close();
        }
      },
    },
  ],
};

const deliveries = {
  id: 'tool-deliveries',
  prompt:
    'Fix summarize() in solution.mjs to count each tool ID once. Repeated identical outcomes are duplicate deliveries. If both succeeded and failed are observed for one ID, count one conflict and exclude that ID from the succeeded and failed totals. Preserve the public return shape and change only solution.mjs.',
  base: `export function summarize(events) {
  return {
    succeeded: events.filter((event) => event.outcome === 'succeeded').length,
    failed: events.filter((event) => event.outcome === 'failed').length,
    conflicts: 0,
  };
}
`,
  reference: `export function summarize(events) {
  const outcomes = new Map();
  for (const { id, outcome } of events) {
    const seen = outcomes.get(id) ?? new Set();
    seen.add(outcome);
    outcomes.set(id, seen);
  }
  const totals = { succeeded: 0, failed: 0, conflicts: 0 };
  for (const seen of outcomes.values()) {
    if (seen.size > 1) totals.conflicts++;
    else if (seen.has('succeeded')) totals.succeeded++;
    else if (seen.has('failed')) totals.failed++;
  }
  return totals;
}
`,
  checks: [
    {
      id: 'duplicate-and-conflicting-deliveries',
      kind: 'acceptance',
      run(solution, { assert }) {
        assert.deepEqual(
          solution.summarize([
            { id: 'one', outcome: 'succeeded' },
            { id: 'one', outcome: 'succeeded' },
            { id: 'two', outcome: 'failed' },
            { id: 'two', outcome: 'succeeded' },
          ]),
          { succeeded: 1, failed: 0, conflicts: 1 },
        );
      },
    },
    {
      id: 'distinct-and-empty-deliveries',
      kind: 'regression',
      run(solution, { assert }) {
        assert.deepEqual(solution.summarize([]), {
          succeeded: 0,
          failed: 0,
          conflicts: 0,
        });
        assert.deepEqual(
          solution.summarize([
            { id: 'different', outcome: 'failed' },
            { id: 'other', outcome: 'succeeded' },
          ]),
          { succeeded: 1, failed: 1, conflicts: 0 },
        );
      },
    },
  ],
};

export const tasks = [rollback, deliveries];
