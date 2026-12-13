import process from 'node:process';
import type { Readable } from 'node:stream';
import { Command, CommanderError, InvalidArgumentError } from 'commander';
import type { OutputConfiguration } from 'commander';
import { providerId } from '../adapters/claude-code.js';
import type { BenchmarkOptions } from './benchmark.js';
import { readJson, readUtf8 } from './input.js';
import type { ProjectOptions, ReportOptions } from './observability.js';
import type { RuntimePaths } from '../installation/settings.js';
import { registerExperiments } from './experiment-command.js';

type CliOutput = Required<Pick<OutputConfiguration, 'writeOut' | 'writeErr'>>;

function projectOptions(command: Command): Command {
  return command
    .option('--project <directory>', 'Project directory', process.cwd())
    .option('--data-dir <directory>', 'Override the local data directory');
}

function reportLimit(value: string): number {
  if (!/^\d{1,3}$/.test(value) || Number(value) < 1 || Number(value) > 500) {
    throw new InvalidArgumentError('Expected an integer from 1 to 500.');
  }
  return Number(value);
}

function sessionId(value: string): string {
  if (!providerId.safeParse(value).success) {
    throw new InvalidArgumentError('Expected a valid Claude Code session ID.');
  }
  return value;
}

function artifactId(value: string): string {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  ) {
    throw new InvalidArgumentError('Expected a valid artifact ID.');
  }
  return value.toLowerCase();
}

/** Run the CLI with explicit argument, input and output boundaries. */
export async function runCli(
  args: string[],
  version: string,
  output: CliOutput,
  input: () => Readable = () => process.stdin,
  runtime?: RuntimePaths,
): Promise<0 | 1 | 2> {
  const program = new Command()
    .name('agentcore')
    .description('Measure and evaluate coding-agent efficiency.')
    .version(version)
    .allowExcessArguments(false)
    .configureOutput(output)
    .exitOverride();

  let status: 0 | 1 | 2 = 0;
  const hook = args[0] === 'hook';
  registerExperiments(program, version, output, runtime, (value) => {
    status = value;
  });

  projectOptions(
    program
      .command('setup')
      .description('Install local AgentCore integrations in existing agents'),
  )
    .option('--all', 'Configure all supported agents detected on this machine')
    .option(
      '--codex',
      'Install the project session instruction and Codex MCP tool',
    )
    .option(
      '--claude',
      'Install the project-local Claude Code observation hooks',
    )
    .option('--cursor', 'Install the Cursor session rule and project MCP tool')
    .option(
      '--remove-codex',
      'Remove this project’s matching AgentCore registration from Codex',
    )
    .option('--remove-cursor', 'Remove the matching Cursor integration')
    .option('--dashboard', 'Start the local dashboard after setup')
    .action(
      async (
        options: ProjectOptions & {
          codex?: boolean;
          claude?: boolean;
          cursor?: boolean;
          all?: boolean;
          removeCodex?: boolean;
          removeCursor?: boolean;
          dashboard?: boolean;
        },
      ) => {
        if (
          (!options.all &&
            !options.codex &&
            !options.claude &&
            !options.cursor &&
            !options.removeCodex &&
            !options.removeCursor) ||
          ((options.all || options.codex) && options.removeCodex) ||
          ((options.all || options.cursor) && options.removeCursor)
        ) {
          status = 2;
          output.writeErr(
            'Select --all, --codex, --cursor or --claude, or a matching removal option.\n',
          );
          return;
        }
        const { InstallError } = await import('../installation/files.js');
        try {
          if (!runtime)
            throw new InstallError(
              'Run setup through the installed AgentCore CLI.',
            );
          const { projectFor } = await import('../storage/project.js');
          const { installedExecutable } =
            await import('../installation/executable.js');
          const { setupProjectAgents } =
            await import('../installation/setup.js');
          const project = projectFor(options.project, options.dataDir);
          const codex =
            options.all || options.codex || options.removeCodex
              ? installedExecutable('codex')
              : undefined;
          if (options.codex && !codex)
            throw new InstallError('Codex CLI was not found on PATH.');
          const cursor =
            options.all || options.cursor
              ? installedExecutable('cursor')
              : undefined;
          const claude =
            options.all || options.claude
              ? installedExecutable('claude')
              : undefined;
          if (options.cursor && !cursor)
            throw new InstallError('Cursor was not found on PATH.');
          if (options.claude && !claude)
            throw new InstallError('Claude Code was not found on PATH.');
          if (options.all && !codex && !cursor && !claude)
            throw new InstallError(
              'No supported local agent was found on PATH.',
            );
          const integrations = setupProjectAgents(project, runtime, {
            codex,
            cursor,
            removeCodex: options.removeCodex,
            removeCursor: options.removeCursor,
          });
          if (integrations.codex)
            output.writeOut(`Codex project MCP: ${integrations.codex}.\n`);
          if (integrations.cursor)
            output.writeOut(`Cursor project MCP: ${integrations.cursor}.\n`);
          if (claude) {
            const { installProject } =
              await import('../installation/manage.js');
            output.writeOut(
              `Claude Code project hooks: ${installProject(project, runtime)}.\n`,
            );
          }
          if (options.dashboard) {
            const { startDashboard } = await import('../dashboard/server.js');
            const { url } = await startDashboard(
              options.project,
              options.dataDir,
            );
            output.writeOut(`Dashboard available at ${url}\n`);
          }
        } catch (error) {
          status = 1;
          output.writeErr(
            error instanceof InstallError
              ? error.message + '\n'
              : 'Local integration setup failed. Check project access and agent configuration.\n',
          );
        }
      },
    );

  projectOptions(program.command('mcp', { hidden: true }))
    .option(
      '--experiment-smoke',
      'Record local MCP lifecycle markers for the experiment',
    )
    .option(
      '--context-result <file>',
      'Select a captured tool result in the configured project or vault',
    )
    .option(
      '--context-vault <directory>',
      'Read the approved capture from a project-bound external vault',
    )
    .option(
      '--context-pilot-root <directory>',
      'Require protected pilot storage for context results',
    )
    .option(
      '--context-sha256 <hex>',
      'Pin the approved capture digest',
      (value: string) => {
        if (!/^[a-f0-9]{64}$/.test(value))
          throw new InvalidArgumentError(
            'Expected a lowercase SHA-256 digest.',
          );
        return value;
      },
    )
    .option(
      '--context-mode <mode>',
      'Progress context mode: identity or progress',
      (value: string) => {
        if (value !== 'identity' && value !== 'progress')
          throw new InvalidArgumentError('Expected identity or progress.');
        return value;
      },
      'identity',
    )
    .option(
      '--context-format-v2',
      'Use explicit total counts for the semantic pilot',
    )
    .action(
      async (
        options: ProjectOptions & {
          experimentSmoke?: boolean;
          contextResult?: string;
          contextMode: 'identity' | 'progress';
          contextSha256?: string;
          contextVault?: string;
          contextPilotRoot?: string;
          contextFormatV2?: boolean;
        },
      ) => {
        try {
          const { serveMcp } = await import('./mcp.js');
          await serveMcp(input(), output.writeOut, options, version);
        } catch {
          status = 1;
          output.writeErr(
            'AgentCore MCP could not open the configured project.\n',
          );
        }
      },
    );

  projectOptions(
    program
      .command('codex')
      .description('Run Codex and save session usage automatically'),
  )
    .argument('<prompt...>', 'Task prompt for Codex')
    .action(async (prompt: string[], options: ProjectOptions) => {
      try {
        const { runCodex } = await import('./codex-run.js');
        const result = await runCodex(
          prompt.join(' '),
          options,
          output.writeOut,
        );
        if (result.recorded)
          output.writeOut('Codex session metrics saved locally.\n');
        else output.writeErr('Codex session metrics were unavailable.\n');
        if (result.invalidOutput)
          output.writeErr(
            'Codex returned invalid, incomplete or oversized JSONL. Some output may be missing.\n',
          );
        if (!result.ok) status = 1;
      } catch {
        output.writeErr(
          'Could not run Codex. Check the executable and project directory.\n',
        );
        status = 1;
      }
    });

  projectOptions(
    program
      .command('dashboard')
      .description('Open the local read-only efficiency dashboard'),
  )
    .option(
      '--port <number>',
      'Local TCP port (0 selects an available port)',
      (value: string) => {
        if (!/^\d{1,5}$/.test(value) || Number(value) > 65535) {
          throw new InvalidArgumentError(
            'Expected a port between 0 and 65535.',
          );
        }
        return Number(value);
      },
      0,
    )
    .action(async (options: ProjectOptions & { port: number }) => {
      try {
        const { startDashboard } = await import('../dashboard/server.js');
        const { url } = await startDashboard(
          options.project,
          options.dataDir,
          options.port,
        );
        output.writeOut(`Dashboard available at ${url}\n`);
      } catch {
        status = 1;
        output.writeErr(
          'Could not start the dashboard. Check the project path and local port.\n',
        );
      }
    });

  const lifecycle = [
    ['init', 'Install passive Claude Code hooks in this project'],
    ['status', 'Show project-local installation and storage status'],
    ['doctor', 'Inspect local configuration without changing it'],
    ['uninstall', 'Remove this project’s managed hooks'],
    ['prune', 'Remove expired data and configuration backups'],
    ['purge', 'Delete this project’s recorded data and configuration backup'],
  ] as const;
  for (const [name, description] of lifecycle) {
    const command = projectOptions(
      program.command(name).description(description),
    );
    if (name === 'purge')
      command.option('--yes', 'Confirm deletion of project data');
    command.option('--json', 'Write a versioned JSON result');
    command.action(
      async (options: ProjectOptions & { yes?: boolean; json?: boolean }) => {
        if (name === 'purge' && !options.yes) {
          status = 2;
          output.writeErr(
            'Purge requires --yes to confirm deletion of project data.\n',
          );
          return;
        }
        try {
          const { lifecycleCommand } = await import('./lifecycle.js');
          const result = await lifecycleCommand(name, options, runtime);
          status = result.code;
          output.writeOut(result.text);
        } catch (error) {
          const { InstallError } = await import('../installation/files.js');
          status = 1;
          output.writeErr(
            error instanceof InstallError
              ? error.message + '\n'
              : 'Project operation failed. Check the local project, permissions and data directory.\n',
          );
        }
      },
    );
  }

  const benchmark = program
    .command('benchmark')
    .description('Run and inspect offline replay experiments');
  projectOptions(
    benchmark
      .command('run <manifest>')
      .description('Run a versioned benchmark fixture'),
  )
    .option('--json', 'Write a versioned benchmark report')
    .option(
      '--filter-progress',
      'Apply the approved progress filter to offline replay results',
    )
    .option(
      '--retain-originals',
      'Require local recovery for filtered progress results',
    )
    .action(async (manifest: string, options: BenchmarkOptions) => {
      if (options.retainOriginals && !options.filterProgress) {
        status = 2;
        output.writeErr('--retain-originals requires --filter-progress.\n');
        return;
      }
      try {
        const { runBenchmark } = await import('./benchmark.js');
        const result = await runBenchmark(manifest, version, options);
        output.writeOut(result.report);
        if (result.failed) status = 1;
      } catch {
        status = 1;
        output.writeErr(
          'Could not run the benchmark. Check the manifest, fixture hashes, and local data directory.\n',
        );
      }
    });

  const artifact = program
    .command('artifact')
    .description('Recover an approved local replay original');
  projectOptions(
    artifact
      .command('recover')
      .argument('<artifact-id>', 'Artifact ID', artifactId),
  ).action(async (id: string, options: ProjectOptions) => {
    try {
      const { showOriginal } = await import('./benchmark.js');
      const original = await showOriginal(id, options);
      if (original !== undefined) {
        output.writeOut(original);
        return;
      }
      status = 1;
      output.writeErr('Artifact unavailable in this project.\n');
    } catch {
      status = 1;
      output.writeErr(
        'Could not recover the artifact. Check the local project and data directory.\n',
      );
    }
  });
  projectOptions(
    benchmark
      .command('show <run-id>')
      .description('Read a stored benchmark run'),
  )
    .option('--json', 'Write a versioned benchmark report')
    .action(async (runId: string, options: BenchmarkOptions) => {
      try {
        const { showBenchmark } = await import('./benchmark.js');
        const result = await showBenchmark(runId, options);
        if (result !== undefined) {
          output.writeOut(result);
          return;
        }
        status = 1;
        output.writeErr('Benchmark run not found in this project.\n');
      } catch {
        status = 1;
        output.writeErr(
          'Could not read the benchmark. Check the project and data directory.\n',
        );
      }
    });

  projectOptions(
    program
      .command('report')
      .description('Report locally observed or imported sessions'),
  )
    .option('--json', 'Write a versioned JSON report')
    .option('--session <id>', 'Select one provider session ID', sessionId)
    .option('--limit <count>', 'Maximum sessions to list', reportLimit, 50)
    .action(async (options: ReportOptions) => {
      try {
        const { reportSessions } = await import('./observability.js');
        output.writeOut(await reportSessions(options));
      } catch {
        status = 1;
        output.writeErr(
          'Could not read the report. Check the project directory and data directory.\n',
        );
      }
    });

  projectOptions(
    program
      .command('import-usage')
      .description('Read one Claude Code headless JSON result from stdin'),
  )
    .option('--replace', 'Replace a conflicting session snapshot')
    .action(async (options: ProjectOptions & { replace?: boolean }) => {
      try {
        const document = await readJson(input(), 10_000);
        const { importUsage } = await import('./observability.js');
        const result = await importUsage(document, options);
        if (result === 'conflict') {
          status = 1;
          output.writeErr(
            'A different usage snapshot already exists. Use --replace to replace it explicitly.\n',
          );
          return;
        }
        output.writeOut(`Usage snapshot ${result}.\n`);
      } catch {
        status = 1;
        output.writeErr(
          'Could not import usage. Provide one bounded Claude Code headless JSON result and a writable project data directory.\n',
        );
      }
    });

  projectOptions(
    program
      .command('import-codex')
      .description('Import metadata from one Codex exec JSONL turn'),
  ).action(async (options: ProjectOptions) => {
    try {
      const { readCodexExec } = await import('../adapters/codex.js');
      const { importSnapshot } = await import('./observability.js');
      const { snapshot, commands, outcome } = readCodexExec(
        await readUtf8(input(), 10_000),
      );
      const result = await importSnapshot(snapshot, 'codex', options);
      if (result === 'conflict') {
        status = 1;
        output.writeErr(
          'A different snapshot already exists for this Codex session.\n',
        );
        return;
      }
      output.writeOut(
        JSON.stringify({
          schemaVersion: 1,
          result,
          sessionId: snapshot.sessionId,
          commands,
          outcome,
        }) + '\n',
      );
    } catch {
      status = 1;
      output.writeErr(
        'Could not import Codex usage. Provide one bounded, fresh Codex exec JSONL stream.\n',
      );
    }
  });

  projectOptions(program.command('hook', { hidden: true }))
    .option('--installation-id <id>')
    .argument('<adapter>')
    .action(async (adapter: string, options: ProjectOptions) => {
      try {
        if (adapter !== 'claude-code')
          throw new Error('Unsupported hook adapter');
        const document = await readJson(input(), 2_000);
        const { ingestHook } = await import('./observability.js');
        await ingestHook(document, options);
      } catch {
        output.writeErr(
          'AgentCore skipped a hook observation. Check the input, project scope, or local database.\n',
        );
      }
    });

  try {
    await program.parseAsync(args.length === 0 ? ['--help'] : args, {
      from: 'user',
    });
    return status;
  } catch (error: unknown) {
    if (error instanceof CommanderError) {
      return hook || error.exitCode === 0 ? 0 : 2;
    }

    throw error;
  }
}
