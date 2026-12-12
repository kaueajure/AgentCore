import { lstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import {
  configDirectory,
  InstallError,
  readLocalFile,
  replaceLocalFile,
} from './files.js';
import { sessionInstruction } from './session-instructions.js';
import { settingsLimit } from './settings.js';

const start = '<!-- agentcore:session:start -->';
const end = '<!-- agentcore:session:end -->';
const block = Buffer.from(
  `${start}\n## AgentCore\n\n${sessionInstruction}\n${end}\n\n`,
);
const bom = Buffer.from('\ufeff');

export function codexHome(): string {
  const custom = process.env.CODEX_HOME;
  if (!custom) return configDirectory(homedir(), '.codex', true);
  const path = resolve(custom);
  if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) {
    throw new InstallError(
      'CODEX_HOME must be an existing, non-linked directory.',
    );
  }
  return path;
}

/** Call with the Codex home settings lock held. */
export function configureCodexRule(home: string, remove: boolean): void {
  const documents = ['AGENTS.override.md', 'AGENTS.md'].map((name) => {
    const path = join(home, name);
    const previous = readLocalFile(path, settingsLimit);
    const bytes = previous?.bytes ?? Buffer.alloc(0);
    const prefix = bytes.subarray(0, bom.length).equals(bom)
      ? bom
      : Buffer.alloc(0);
    const body = bytes.subarray(prefix.length);
    const managed = body.subarray(0, block.length).equals(block);
    const rest = managed ? body.subarray(block.length) : body;
    if (rest.includes(start) || rest.includes(end)) {
      throw new InstallError(
        'An AgentCore Codex session instruction was edited or moved. Review the user instructions before retrying.',
      );
    }
    return { path, previous, prefix, body, managed, rest };
  });
  const override = documents[0]!;
  const active = override.rest.toString('utf8').trim()
    ? override
    : documents[1]!;
  for (const doc of documents) {
    const shouldInstall = !remove && doc === active;
    if (shouldInstall === doc.managed) continue;
    const next = shouldInstall
      ? Buffer.concat([doc.prefix, block, doc.body])
      : Buffer.concat([doc.prefix, doc.rest]);
    replaceLocalFile(doc.path, doc.previous, next, settingsLimit);
  }
}
