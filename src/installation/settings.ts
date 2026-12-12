import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { InstallError } from './files.js';

export const hookEvents = [
  'SessionStart',
  'SessionEnd',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PreCompact',
  'PostCompact',
] as const;
export const marker = '--installation-id';
export const settingsLimit = 512 * 1024;

const object = z.record(z.string(), z.unknown());
const group = z.looseObject({ hooks: z.array(object) });
const hooksSchema = z.record(z.string(), z.array(group));
type Hooks = z.infer<typeof hooksSchema>;
export interface Settings {
  document: Record<string, unknown>;
  hooks: Hooks;
  hasHooks: boolean;
}

function rejectDuplicateKeys(text: string): void {
  const containers: (Set<string> | null)[] = [];
  let previous = '';
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}:]|\[|\]/g)) {
    if (token === '{') containers.push(new Set());
    if (token === '[') containers.push(null);
    if (token === '}' || token === ']') containers.pop();
    if (token === ':') {
      const keys = containers.at(-1);
      const key = JSON.parse(previous) as string;
      if (keys?.has(key)) throw new Error('Duplicate JSON setting');
      keys?.add(key);
    }
    previous = token;
  }
}

export function parseConfigObject(bytes?: Buffer): Record<string, unknown> {
  const text = bytes
    ? new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    : '{}';
  const input: unknown = JSON.parse(text);
  rejectDuplicateKeys(text);
  if (typeof input !== 'object' || input === null || Array.isArray(input))
    throw new Error('Invalid settings object');
  return input as Record<string, unknown>;
}

export function parseSettings(bytes?: Buffer): Settings {
  try {
    const document = parseConfigObject(bytes);
    const hasHooks = Object.hasOwn(document, 'hooks');
    if (hasHooks) hooksSchema.parse(document.hooks);
    return {
      document,
      hasHooks,
      hooks: hasHooks ? (document.hooks as Hooks) : {},
    };
  } catch {
    throw new InstallError(
      'Expected valid UTF-8 Claude settings JSON with hook groups.',
    );
  }
}

export interface RuntimePaths {
  node: string;
  entry: string;
}

export function managedGroup(
  id: string,
  runtime: RuntimePaths,
  root: string,
  data: string,
) {
  return {
    hooks: [
      {
        type: 'command',
        command: runtime.node,
        args: [
          runtime.entry,
          'hook',
          'claude-code',
          marker,
          id,
          '--project',
          root,
          '--data-dir',
          data,
        ],
        async: true,
        timeout: 5,
      },
    ],
  };
}

export function hasMarker(settings: Settings): boolean {
  return Object.values(settings.hooks).some((groups) =>
    groups.some((entry) =>
      entry.hooks.some(
        (hook) =>
          Array.isArray(hook.args) &&
          hook.args[1] === 'hook' &&
          hook.args[2] === 'claude-code' &&
          hook.args.includes(marker),
      ),
    ),
  );
}

export function withHooks(
  settings: Settings,
  owned: ReturnType<typeof managedGroup>,
): Buffer {
  const hooks = { ...settings.hooks };
  for (const event of hookEvents)
    hooks[event] = [...(hooks[event] ?? []), owned];
  return serialize({ ...settings.document, hooks });
}

export function withoutHooks(
  settings: Settings,
  owned: ReturnType<typeof managedGroup>,
  hadHooks: boolean,
  emptyEvents: string[],
): Buffer {
  const hooks = { ...settings.hooks };
  for (const event of hookEvents) {
    const entries = hooks[event] ?? [];
    const match = entries.findIndex((entry) => isDeepStrictEqual(entry, owned));
    if (
      match < 0 ||
      entries.filter((entry) => isDeepStrictEqual(entry, owned)).length !== 1
    )
      throw conflict();
    const rest = entries.filter((_, index) => index !== match);
    if (rest.length || emptyEvents.includes(event)) hooks[event] = rest;
    else delete hooks[event];
  }
  if (hasMarker({ ...settings, hooks })) throw conflict();
  const document = { ...settings.document };
  if (hadHooks || Object.keys(hooks).length) document.hooks = hooks;
  else delete document.hooks;
  return serialize(document);
}

function serialize(document: Record<string, unknown>): Buffer {
  return Buffer.from(JSON.stringify(document, null, 2) + '\n', 'utf8');
}

export function conflict(): InstallError {
  return new InstallError(
    'Managed hooks differ from the installation record. Review the project settings before retrying.',
  );
}
