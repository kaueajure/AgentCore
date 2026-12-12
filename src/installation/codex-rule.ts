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
import {
  legacySessionInstruction,
  sessionInstruction,
} from './session-instructions.js';
import { settingsLimit } from './settings.js';

const start = '<!-- agentcore:session:start -->';
const end = '<!-- agentcore:session:end -->';
const instructionBlock = (instruction: string, created = false) =>
  Buffer.from(
    `${start}\n${created ? '<!-- agentcore:created-file -->\n' : ''}## AgentCore\n\n${instruction}\n${end}\n\n`,
  );
const bom = Buffer.from('\ufeff');

export function codexHome(): string | undefined {
  const custom = process.env.CODEX_HOME;
  const path = custom
    ? resolve(custom)
    : configDirectory(homedir(), '.codex', false);
  const state = lstatSync(path, { throwIfNoEntry: false });
  if (!state) return undefined;
  if (!state.isDirectory()) {
    throw new InstallError(
      'CODEX_HOME must be an existing, non-linked directory.',
    );
  }
  return path;
}

/** Maintain one shared project instruction and mirror it into an active Codex override. */
export function configureSessionRules(
  directory: string,
  remove: boolean,
  legacy = false,
): void {
  const block = instructionBlock(
    legacy ? legacySessionInstruction : sessionInstruction,
  );
  const createdBlock = instructionBlock(sessionInstruction, true);
  const documents = ['AGENTS.override.md', 'AGENTS.md'].map((name) => {
    const path = join(directory, name);
    const previous = readLocalFile(path, settingsLimit);
    const bytes = previous?.bytes ?? Buffer.alloc(0);
    const prefix = bytes.subarray(0, bom.length).equals(bom)
      ? bom
      : Buffer.alloc(0);
    const body = bytes.subarray(prefix.length);
    const owned =
      !legacy && body.subarray(0, createdBlock.length).equals(createdBlock);
    const managed = owned || body.subarray(0, block.length).equals(block);
    const rest = managed
      ? body.subarray(owned ? createdBlock.length : block.length)
      : body;
    if (rest.includes(start) || rest.includes(end)) {
      throw new InstallError(
        'An AgentCore Codex session instruction was edited or moved. Review the user instructions before retrying.',
      );
    }
    return { path, previous, prefix, body, managed, owned, rest };
  });
  const override = documents[0]!;
  for (const doc of documents) {
    const shouldInstall =
      !remove &&
      (doc !== override || Boolean(doc.rest.toString('utf8').trim()));
    if (shouldInstall === doc.managed) continue;
    const next = shouldInstall
      ? Buffer.concat([
          doc.prefix,
          doc.previous ? block : createdBlock,
          doc.body,
        ])
      : Buffer.concat([doc.prefix, doc.rest]);
    replaceLocalFile(
      doc.path,
      doc.previous,
      doc.owned && next.length === 0 ? null : next,
      settingsLimit,
    );
  }
}
