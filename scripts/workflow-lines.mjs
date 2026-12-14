import { Buffer } from 'node:buffer';
import process from 'node:process';
import ts from 'typescript';

export const runtimeVersion = 'codex-cli 0.177.3';
export const workflowTask = 'jsonl-crlf-limit';
export const workflowSourceCommit = '09c04bb751e3614dd6b2e1d0b8c7f692b8f87992';
export const workflowEnvironment = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /^(SYSTEMROOT|WINDIR|SYSTEMDRIVE|TEMP|TMP|TMPDIR|LOCALAPPDATA|PROGRAMDATA|USERPROFILE|HOME|PATH)$/i.test(
        key,
      ),
    ),
  );
export const workflowPrompt = `Fix the AgentCore boundedLines decoder in solution.mjs. CRLF should terminate a line without counting the carriage return against its payload byte limit. Preserve a carriage return that is part of an unterminated final line. Keep existing overflow, fragmented UTF-8 and malformed-input behavior. Change only solution.mjs. Use agentcore_workflow before and after the change. The managed test command runs the pinned Node test suite against the current workspace; use its diagnostics to guide the fix. Use the original view only if the default response lacks necessary information. Complete the task and briefly report the result.`;

// Serialized into the sandboxed Node command. The test harness and expectations stay outside the workspace.
async function testLines(acceptance, full) {
  const { default: test } = await import('node:test');
  const { default: assert } = await import('node:assert/strict');
  const { Readable } = await import('node:stream');
  const { readFileSync } = await import('node:fs');
  const source = readFileSync('solution.mjs');
  const { boundedLines } = await import(
    'data:text/javascript;base64,' + source.toString('base64')
  );
  const collect = async (parts, limit) => {
    const actual = [];
    for await (const line of boundedLines(Readable.from(parts), limit))
      actual.push(line);
    return actual;
  };
  if (acceptance) {
    test('CRLF at the byte limit, split before LF', async () => {
      assert.deepEqual(await collect(['abc\r', '\nlong\r\nok\r'], 3), [
        'abc',
        null,
        'ok\r',
      ]);
    });
    if (!full) return;
    test('CRLF is framing while a bare final CR is payload', async () => {
      assert.deepEqual(await collect(['\r\n\r\r\nabc\r'], 3), ['', '\r', null]);
      assert.deepEqual(await collect(['\u00e9\r\n'], 2), ['\u00e9']);
    });
  }
  test('empty input', async () => assert.deepEqual(await collect([], 3), []));
  test('empty and adjacent lines', async () =>
    assert.deepEqual(await collect(['\nabc\n\n'], 3), ['', 'abc', '']));
  test('overflows resynchronize at the next delimiter', async () =>
    assert.deepEqual(await collect(['toolong', '\nok\nxx'], 2), [
      null,
      'ok',
      'xx',
    ]));
  test('unterminated overflow is reported', async () =>
    assert.deepEqual(await collect(['excess'], 5), [null]));
  test('invalid UTF-8 is reported without dropping following data', async () =>
    assert.deepEqual(await collect([Buffer.from([255, 10, 79, 75])], 3), [
      null,
      'OK',
    ]));
  for (const text of ['\u00e9', '\u20ac', '\u{1f331}']) {
    const bytes = Buffer.from(`${text}\n${text}`);
    for (let split = 1; split < bytes.length; split++) {
      test(`UTF-8 ${text.codePointAt(0)} split at ${split}`, async () =>
        assert.deepEqual(
          await collect(
            [bytes.subarray(0, split), bytes.subarray(split)],
            Buffer.byteLength(text),
          ),
          [text, text],
        ));
    }
  }
}

export function workflowTestArgs(which) {
  const program = `await (${testLines.toString()})(${which !== 'regression'}, ${which === 'workflow'});`;
  return [
    '--permission',
    '--allow-fs-read=solution.mjs',
    '--test-reporter=dot',
    '--input-type=module',
    '-e',
    program,
  ];
}

export function workflowCandidate(source) {
  return Buffer.from(
    ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2024,
        module: ts.ModuleKind.ESNext,
      },
    }).outputText,
  );
}
