import type { Project } from '../storage/project.js';
import { configureSessionRules } from './codex-rule.js';
import {
  configureCodex,
  hasCodexRegistration,
  removeLegacyCodex,
} from './codex.js';
import {
  configureCursor,
  hasCursorRegistration,
  removeLegacyCursorPlugin,
} from './cursor.js';
import { withSettingsLock } from './files.js';
import type { RuntimePaths } from './settings.js';

export interface SetupOptions {
  codex?: string | undefined;
  cursor?: string | undefined;
  removeCodex?: boolean | undefined;
  removeCursor?: boolean | undefined;
}

export function setupProjectAgents(
  project: Project,
  runtime: RuntimePaths,
  options: SetupOptions,
  homes?: { codex: string; cursor: string },
): {
  codex?: ReturnType<typeof configureCodex> | undefined;
  cursor?: ReturnType<typeof configureCursor> | undefined;
} {
  if (
    !options.codex &&
    !options.cursor &&
    !options.removeCodex &&
    !options.removeCursor
  )
    return {};
  return withSettingsLock(project.root, () => {
    let codex: ReturnType<typeof configureCodex> | undefined;
    let cursor: ReturnType<typeof configureCursor> | undefined;
    if (options.codex || options.removeCodex) {
      if (options.codex)
        removeLegacyCodex(project, runtime, options.codex, homes?.codex);
      codex = configureCodex(project, runtime, options.removeCodex);
    }
    if (options.cursor || options.removeCursor) {
      removeLegacyCursorPlugin(project, runtime, homes?.cursor);
      cursor = configureCursor(project, runtime, options.removeCursor);
    }
    configureSessionRules(
      project.root,
      !hasCodexRegistration(project) && !hasCursorRegistration(project),
    );
    return { codex, cursor };
  });
}
