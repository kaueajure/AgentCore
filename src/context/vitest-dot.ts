import { Buffer } from 'node:buffer';
import { stripVTControlCharacters } from 'node:util';
import { captureLimit, type ContextCapture } from './capture.js';

export const vitestDot = '\u001b[33m\u001b[39m\u001b[32m\u00b7\u001b[39m';
export type VitestOutput = (
  string | { passedDotCount: number; ending: string }
)[];

export function compactVitestDots(
  result: ContextCapture,
): string | VitestOutput {
  if (
    result.source !== 'vitest-dot-v5' ||
    !result.complete ||
    result.exitCode !== 0 ||
    result.termination !== 'exit' ||
    result.stderr !== '' ||
    Buffer.byteLength(result.stdout) > captureLimit
  )
    return result.stdout;

  let count = 0;
  const compact = result.stdout.split(/(?<=\n)/).map((line) => {
    const body = line.replace(/\r?\n$/, '');
    const dots = body.length / vitestDot.length;
    if (
      !Number.isInteger(dots) ||
      dots === 0 ||
      body !== vitestDot.repeat(dots)
    )
      return line;
    count += dots;
    return dots >= 16
      ? { passedDotCount: dots, ending: line.slice(body.length) }
      : line;
  });
  const summaries = [
    ...stripVTControlCharacters(result.stdout).matchAll(
      /^[ \t]*Tests[ \t]+(\d+) passed[ \t]+\((\d+)\)[ \t]*\r?$/gm,
    ),
  ];
  if (
    summaries.length !== 1 ||
    Number(summaries[0]?.[1]) !== count ||
    summaries[0]?.[1] !== summaries[0]?.[2]
  )
    return result.stdout;
  return Buffer.byteLength(JSON.stringify(compact)) <
    Buffer.byteLength(JSON.stringify(result.stdout))
    ? compact
    : result.stdout;
}

export function restoreVitestDots(output: VitestOutput) {
  let bytes = 0;
  return output
    .map((line) => {
      if (typeof line === 'string') {
        bytes += Buffer.byteLength(line);
        if (bytes > captureLimit)
          throw new Error('Vitest recovery exceeds its bound.');
        return line;
      }
      if (
        !Number.isSafeInteger(line.passedDotCount) ||
        line.passedDotCount < 16 ||
        line.passedDotCount > Math.floor(captureLimit / vitestDot.length) ||
        !['', '\n', '\r\n'].includes(line.ending)
      )
        throw new Error('Invalid Vitest success run.');
      bytes +=
        Buffer.byteLength(vitestDot) * line.passedDotCount + line.ending.length;
      if (bytes > captureLimit)
        throw new Error('Vitest recovery exceeds its bound.');
      return vitestDot.repeat(line.passedDotCount) + line.ending;
    })
    .join('');
}
