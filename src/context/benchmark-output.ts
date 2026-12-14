import { Buffer } from 'node:buffer';

export function compactEmittedFiles(stdout: string, prefix: string) {
  if (!prefix || !stdout.endsWith('\n')) return;
  const ending = stdout.endsWith('\r\n') ? '\r\n' : '\n';
  const paths = stdout.slice(0, -ending.length).split(ending);
  if (paths.length < 2 || paths.length > 4096) return;
  const emittedFiles = paths.map((line) => line.slice(prefix.length));
  if (
    !paths.every((line) => line.startsWith(prefix)) ||
    !emittedFiles.every(
      (path) =>
        path.length <= 1024 &&
        /^[\w./-]+$/.test(path) &&
        path.split('/').every((part) => part && part !== '.' && part !== '..'),
    ) ||
    new Set(emittedFiles).size !== emittedFiles.length
  )
    return;
  return { emittedFiles, ending };
}

export function restoreEmittedFiles(
  view: NonNullable<ReturnType<typeof compactEmittedFiles>>,
  prefix: string,
) {
  return view.emittedFiles.map((path) => prefix + path + view.ending).join('');
}

export function packagePath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 1024 &&
    !/[\\:]/.test(value) &&
    !Array.from(value).some((character) => character.charCodeAt(0) < 32) &&
    value.split('/').every((part) => part && part !== '.' && part !== '..')
  );
}

/** Only whole npm JSON path fields matching the validated inventory are eligible. */
export function compactPackageInventory(
  stdout: string,
  allPaths: readonly string[],
) {
  const prefix = 'dist/';
  try {
    const inventory: unknown = JSON.parse(stdout);
    if (!Array.isArray(inventory) || inventory.length !== 1) return;
  } catch {
    return;
  }
  const paths: string[] = [];
  // The marker is outside the JSON grammar, so no inventory value can collide with it.
  const body = stdout
    .split(/(?<=\n)/)
    .map((line) => {
      const entry = /^([ \t]*"path": )("(?:[^"\\]|\\.)*")(,?\r?\n?)$/.exec(
        line,
      );
      if (!entry) return line;
      const [, lead, literal, tail] = entry;
      if (!literal || !packagePath(JSON.parse(literal))) return line;
      const path = JSON.parse(literal) as string;
      paths.push(path);
      if (!literal.startsWith('"dist/')) return line;
      return lead + '@"' + literal.slice(prefix.length + 1) + tail;
    })
    .join('');
  if (
    paths.length !== allPaths.length ||
    paths.some((path, i) => path !== allPaths[i])
  )
    return;
  const encoded = { pathPrefix: prefix, body };
  if (
    !body.includes('"path": @"') ||
    Buffer.byteLength(JSON.stringify(encoded)) >=
      Buffer.byteLength(JSON.stringify(stdout))
  )
    return;
  return encoded;
}

export function restorePackageInventory(
  view: NonNullable<ReturnType<typeof compactPackageInventory>>,
) {
  if (view.pathPrefix !== 'dist/')
    throw new Error('Unknown package path prefix.');
  return view.body.replace(/^([ \t]*"path": )@"/gm, '$1"dist/');
}
