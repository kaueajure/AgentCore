import { execFileSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { confirmWindowsAcl } from '../../src/context/windows-acl.js';

const ok = Buffer.from('AGENTCORE_ACL_OK 5\r\n');
const timeout = Object.assign(new Error('timeout'), {
  code: 'ETIMEDOUT',
  signal: 'SIGKILL',
});

it('retries an actual terminated subprocess timeout with a bounded second attempt', () => {
  const run = vi
    .fn()
    .mockImplementationOnce(() =>
      execFileSync(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
        timeout: 100,
        killSignal: 'SIGKILL',
        windowsHide: true,
      }),
    )
    .mockReturnValueOnce(ok);
  expect(confirmWindowsAcl(run, () => 0)).toEqual(ok);
  expect(run.mock.calls).toEqual([[15_000], [30_000]]);
});

it('requires a fresh confirmation and fails closed after timeout, policy denial or an empty reply', () => {
  const deny = new Error('ACL policy denied');
  const run = vi
    .fn()
    .mockImplementationOnce(() => {
      throw timeout;
    })
    .mockImplementationOnce(() => {
      throw deny;
    });
  expect(() => confirmWindowsAcl(run, () => 0)).toThrow(deny);
  const fail = vi.fn(() => {
    throw timeout;
  });
  expect(() => confirmWindowsAcl(fail, () => 0)).toThrow(timeout);
  expect(fail).toHaveBeenCalledTimes(2);
  const empty = vi.fn(() => Buffer.alloc(0));
  expect(() => confirmWindowsAcl(empty)).toThrow('did not confirm');
  expect(empty).toHaveBeenCalledTimes(1);
});

it('does not restart when the aggregate deadline has expired', () => {
  const clock = vi
    .fn()
    .mockReturnValueOnce(0)
    .mockReturnValueOnce(0)
    .mockReturnValueOnce(45001);
  const run = vi.fn(() => {
    throw timeout;
  });
  expect(() => confirmWindowsAcl(run, clock)).toThrow('deadline expired');
  expect(run).toHaveBeenCalledTimes(1);
});
