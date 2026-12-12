import { InstallError } from '../installation/files.js';
import {
  claudeOnPath,
  clearBackup,
  inspectInstallation,
  installProject,
  uninstallProject,
} from '../installation/manage.js';
import type { RuntimePaths } from '../installation/settings.js';
import { maintainData } from '../storage/maintenance.js';
import { projectFor } from '../storage/project.js';
import type { ProjectOptions } from './observability.js';

type Operation = 'init' | 'doctor' | 'status' | 'uninstall' | 'prune' | 'purge';

export async function lifecycleCommand(
  operation: Operation,
  options: ProjectOptions & { json?: boolean },
  runtime?: RuntimePaths,
): Promise<{ code: 0 | 1; text: string }> {
  const project = projectFor(options.project, options.dataDir);
  const write = (
    value: Record<string, unknown>,
    text: string,
    code: 0 | 1 = 0,
  ) => ({
    code,
    text: options.json
      ? JSON.stringify({ schemaVersion: 1, ...value }, null, 2) + '\n'
      : text + '\n',
  });
  if (operation === 'init') {
    if (!runtime)
      throw new InstallError('Run init through the installed CLI executable.');
    const result = installProject(project, runtime);
    return write(
      { result },
      result === 'installed'
        ? 'Project hooks installed.'
        : 'Project hooks already installed.',
    );
  }
  if (operation === 'uninstall') {
    const result = uninstallProject(project);
    return write(
      { result },
      result === 'removed'
        ? 'Managed project hooks removed.'
        : 'No managed project installation found.',
    );
  }
  if (operation === 'prune' || operation === 'purge') {
    const purge = operation === 'purge';
    const now = Date.now();
    const backups = clearBackup(project, purge, now);
    const rows = await maintainData(project, purge, now);
    return write(
      { rows, backups },
      `Removed ${rows} data rows and ${backups} settings backups.`,
    );
  }
  const details = inspectInstallation(project);
  const claude =
    operation === 'doctor'
      ? claudeOnPath()
        ? 'found-on-path'
        : 'unavailable-on-path'
      : undefined;
  const unhealthy =
    details.lock === 'present' ||
    details.localHookPolicy === 'disabled' ||
    details.nodeEntry === 'unavailable' ||
    ['conflict', 'unmanaged', 'pending-install', 'pending-uninstall'].includes(
      details.installation,
    );
  const lines = [
    `Installation: ${details.installation}`,
    `Project settings: ${details.settings}`,
    `Local hook policy: ${details.localHookPolicy}`,
    `Installation lock: ${details.lock}`,
    `Recorded runtime: ${details.nodeEntry}`,
    `Project database: ${details.database}`,
    ...(claude
      ? [
          `Claude Code: ${claude}. Live hook compatibility requires a session check.`,
        ]
      : []),
  ];
  return write(
    { ...details, ...(claude ? { claude } : {}) },
    lines.join('\n'),
    operation === 'doctor' && unhealthy ? 1 : 0,
  );
}
