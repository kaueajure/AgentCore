import assert from 'node:assert/strict';
import { passesWorkflowCheck } from './workflow-test-verdict.mjs';

const outcome = (stdout, stderr = '', status = 0) => ({
  status,
  stdout,
  stderr,
});
const rows = ['.'.repeat(20), '...'];
assert.equal(passesWorkflowCheck('acceptance', outcome('.\n')), true);
assert.equal(
  passesWorkflowCheck('regression', outcome(rows.join('\n') + '\n')),
  true,
);
assert.equal(
  passesWorkflowCheck('regression', outcome(rows.join('\r\n') + '\r\n')),
  true,
);
for (const observation of [
  outcome('.'.repeat(22) + '\n'),
  outcome('.'.repeat(24) + '\n'),
  outcome(''),
  outcome('....................\n..X\n'),
  outcome(rows.join('\n'), 'unexpected diagnostic'),
  outcome(rows.join('\n'), '', 1),
  outcome(rows.join('\n'), '', null),
])
  assert.equal(passesWorkflowCheck('regression', observation), false);
