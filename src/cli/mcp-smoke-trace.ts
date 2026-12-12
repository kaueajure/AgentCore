import { lstatSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { experimentId } from '../evaluation/experiment.js';
import { privateDataRoot } from '../storage/project.js';
import type { Project } from '../storage/project.js';

type Signal = 'started' | 'listed' | 'attempted' | 'replied';

function marker(workspace: string, signal: Signal) {
  return `${workspace}.mcp-${signal}`;
}

export function smokeTrace(project: Project, workspace: string) {
  const data = privateDataRoot(project, false);
  const parent = dirname(workspace);
  if (
    !data ||
    !experimentId.safeParse(basename(workspace)).success ||
    !/^[a-f0-9]{64}\.experiments$/.test(basename(parent)) ||
    realpathSync.native(parent) !== parent ||
    dirname(parent) !== realpathSync.native(data)
  ) {
    throw new Error('MCP smoke trace requires a managed experiment workspace.');
  }
  return (signal: Signal) => {
    try {
      writeFileSync(marker(workspace, signal), '', { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if (!(
        error instanceof Error &&
        'code' in error &&
        error.code === 'EEXIST'
      ))
        throw error;
    }
  };
}

export function readSmokeTrace(workspace: string) {
  const marked = (signal: Signal) =>
    lstatSync(marker(workspace, signal), {
      throwIfNoEntry: false,
    })?.isFile() === true;
  return {
    started: marked('started'),
    listed: marked('listed'),
    attempted: marked('attempted'),
    replied: marked('replied'),
  };
}
