import { Buffer } from 'node:buffer';

/** Transform only complete, successful native dot reports with homogeneous framing. */
export function compactNodeTestDots(result: {
  complete: boolean;
  termination: string;
  exitCode: number | null;
  stderr: string;
  stdout: string;
}): string {
  const { stdout } = result;
  if (
    !result.complete ||
    result.termination !== 'exit' ||
    result.exitCode !== 0 ||
    result.stderr !== '' ||
    !stdout.endsWith('\n') ||
    Buffer.byteLength(stdout) > 65_536
  )
    return stdout;

  const separator = stdout.includes('\r\n') ? '\r\n' : '\n';
  const rows = stdout.slice(0, -separator.length).split(separator);
  if (rows.some((row) => row === '' || /[^.]/.test(row))) return stdout;

  const encoded =
    rows
      .map((row) => (row.length >= 16 ? `[${row.length} passed]` : row))
      .join(separator) + separator;
  if (encoded.length >= stdout.length) return stdout;
  return encoded;
}
