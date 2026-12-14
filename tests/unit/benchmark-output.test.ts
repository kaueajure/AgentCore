import { expect, it } from 'vitest';
import {
  compactEmittedFiles,
  compactPackageInventory,
  packagePath,
  restoreEmittedFiles,
  restorePackageInventory,
} from '../../src/context/benchmark-output.js';

it('preserves TypeScript emission order, suffixes and line endings', () => {
  const prefix = 'TSFILE: C:/private/workspace/emitted/';
  const raw = prefix + 'z.js.map\r\n' + prefix + 'a/index.d.ts\r\n';
  const compact = compactEmittedFiles(raw, prefix);
  expect(compact?.emittedFiles).toEqual(['z.js.map', 'a/index.d.ts']);
  expect(JSON.stringify(compact)).not.toContain('private');
  expect(compact && restoreEmittedFiles(compact, prefix)).toBe(raw);
  for (const invalid of [
    raw + 'error TS2322: invalid type\r\n',
    raw.replace('a/index.d.ts', '../index.d.ts'),
    raw.replace('a/index.d.ts', 'z.js.map'),
    raw.replace('\r\n', '\n'),
    raw.trimEnd(),
  ])
    expect(compactEmittedFiles(invalid, prefix)).toBeUndefined();
});

it('round trips exact npm JSON with order, metadata and escaped filenames', () => {
  const paths = [
    'README.md',
    ...Array.from({ length: 35 }, (_, n) => `dist/f-${n}".js`),
  ];
  const stdout =
    JSON.stringify(
      [
        {
          name: 'inventory',
          warning: 'literal "path": "dist/file"',
          files: paths.map((path, size) => ({
            path,
            size,
            mode: 420,
            extra: { signed: false },
          })),
        },
      ],
      null,
      2,
    ).replaceAll('\n', '\r\n') + '\r\n';
  const compact = compactPackageInventory(stdout, paths);
  expect(compact).toBeDefined();
  expect(compact && restorePackageInventory(compact)).toBe(stdout);
  expect(compactPackageInventory(stdout, [...paths].reverse())).toBeUndefined();
  expect(compactPackageInventory('npm ERR!\n' + stdout, paths)).toBeUndefined();
  expect(compactPackageInventory('{}', [])).toBeUndefined();
  expect(packagePath('../private')).toBe(false);
  expect(packagePath('C:/private')).toBe(false);
  expect(packagePath('dist\\file')).toBe(false);
});
