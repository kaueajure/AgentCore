import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { containsPath, sha256 } from './capture.js';
import { readLocalFile } from '../installation/files.js';
import { sealNewPilotArtifacts, verifyPilotAccess } from './windows-acl.js';

export function separatedDirectory(root: string, requested: string) {
  const directory = realpathSync.native(requested);
  const info = lstatSync(directory);
  if (
    directory !== resolve(requested) ||
    !info.isDirectory() ||
    containsPath(root, directory) ||
    containsPath(directory, root) ||
    (process.platform !== 'win32' && (info.mode & 0o077) !== 0)
  )
    throw new Error('Expected a private directory separate from the project.');
  return directory;
}

export function openContextVault(
  root: string,
  requested: string,
  file: string,
  digest: string | undefined,
  connectionId: string,
  pilotRoot?: string,
) {
  if (
    !/^[a-z0-9][a-z0-9-]{0,63}\.json$/.test(file) ||
    !digest ||
    !/^[a-f0-9]{64}$/.test(digest)
  )
    throw new Error('Expected a vault capture name and approval digest.');
  return {
    file: join(requested, file),
    ...openContextAudit(root, requested, connectionId, pilotRoot, file),
  };
}

export function openContextAudit(
  root: string,
  requested: string,
  connectionId: string,
  pilotRoot?: string,
  capture?: string,
) {
  if (!isAbsolute(requested))
    throw new Error('Expected an absolute vault directory.');
  const directory = separatedDirectory(root, requested);
  if (pilotRoot) {
    if (
      !isAbsolute(pilotRoot) ||
      realpathSync.native(pilotRoot) !== pilotRoot ||
      directory === pilotRoot ||
      !containsPath(pilotRoot, directory)
    )
      throw new Error('Invalid protected pilot root.');
    verifyPilotAccess(
      [
        pilotRoot,
        directory,
        ...(capture ? [join(directory, capture)] : []),
        join(directory, 'project.sha256'),
      ],
      true,
    );
  }
  const projectDigest = sha256(root);
  const binding = readLocalFile(join(directory, 'project.sha256'), 65);
  if (binding?.bytes.toString('ascii') !== projectDigest)
    throw new Error('The vault belongs to a different workspace.');
  const audit = join(directory, `audit-${connectionId}.jsonl`);
  let created = false;
  return {
    audit(metadata: object) {
      // An exclusive file per connection avoids collisions and mixed audit streams.
      const previous = created ? lstatSync(audit) : undefined;
      if (previous && !previous.isFile()) throw new Error('Invalid audit file');
      const flags =
        constants.O_WRONLY |
        constants.O_APPEND |
        (constants.O_NOFOLLOW ?? 0) |
        (created ? 0 : constants.O_CREAT | constants.O_EXCL);
      const fd = openSync(audit, flags, 0o600);
      try {
        const info = fstatSync(fd);
        if (
          !info.isFile() ||
          info.nlink !== 1 ||
          (previous && (previous.dev !== info.dev || previous.ino !== info.ino))
        )
          throw new Error('Invalid audit file');
        if (!created && pilotRoot) sealNewPilotArtifacts(pilotRoot, [audit]);
        writeFileSync(
          fd,
          JSON.stringify({ projectDigest, ...metadata }) + '\n',
        );
        created = true;
      } finally {
        closeSync(fd);
      }
    },
  };
}
