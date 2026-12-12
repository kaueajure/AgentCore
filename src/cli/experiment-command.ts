import process from 'node:process';
import type { Command, OutputConfiguration } from 'commander';
import { InvalidArgumentError } from 'commander';
import {
  compareExperiments,
  ExperimentError,
  experimentId,
} from '../evaluation/experiment.js';
import type { RuntimePaths } from '../installation/settings.js';
import { readExperiment } from '../storage/experiments.js';
import { projectFor } from '../storage/project.js';
import {
  checkExperiment,
  experimentWorkspace,
  recoverExperiment,
  runExperiment,
  verifyExperiment,
} from './experiment.js';
import type { ProjectOptions } from './observability.js';
import { isModelIdentifier } from '../adapters/codex-diagnostics.js';
import { codexModels } from './experiment-runtime.js';

export function registerExperiments(
  program: Command,
  version: string,
  output: Required<Pick<OutputConfiguration, 'writeOut' | 'writeErr'>>,
  runtime: RuntimePaths | undefined,
  fail: (status: 1 | 2) => void,
) {
  const root = program
    .command('experiment')
    .description('Prepare and record real Codex experiments');
  const scoped = (command: Command) =>
    command
      .option('--project <directory>', 'Project directory', process.cwd())
      .option('--data-dir <directory>', 'Override the local data directory');
  const json = (value: unknown) =>
    output.writeOut(JSON.stringify(value, null, 2) + '\n');
  const handle = (error: unknown) => {
    const message =
      error instanceof ExperimentError
        ? error.message
        : 'Experiment failed. Check the local project, executable, and storage.';
    output.writeErr(message + '\n');
    fail(1);
  };
  const parseId = (id: string) => {
    if (!experimentId.safeParse(id).success)
      throw new InvalidArgumentError('Expected an experiment UUID.');
    return id.toLowerCase();
  };
  root
    .command('models')
    .description('List model identifiers from Codex without starting a turn')
    .action(() => {
      try {
        json(codexModels());
      } catch (error) {
        handle(error);
      }
    });
  root
    .command('preflight')
    .description('Check Codex and calibrate the verifier without a model')
    .action(() => {
      try {
        if (!runtime)
          throw new ExperimentError(
            'Run experiments through the installed AgentCore CLI.',
          );
        const result = checkExperiment(runtime.entry);
        json(result);
        if (
          !result.chatgptAuthenticated ||
          !result.sandboxIsolationVerified ||
          !result.mcpStdioVerified
        )
          fail(1);
      } catch (error) {
        handle(error);
      }
    });
  scoped(
    root
      .command('run <task>')
      .description('Start a fresh, authorized Codex attempt'),
  )
    .requiredOption('--model <id>', 'Pinned Codex model', (value: string) => {
      if (!isModelIdentifier(value))
        throw new InvalidArgumentError(
          'Use a real model identifier from agentcore experiment models.',
        );
      return value;
    })
    .option(
      '--arm <name>',
      'baseline or agentcore',
      (value: string) => {
        if (value !== 'baseline' && value !== 'agentcore')
          throw new InvalidArgumentError('Expected baseline or agentcore.');
        return value;
      },
      'baseline',
    )
    .option('--mcp-smoke', 'Test actual MCP use in a fresh model session')
    .option(
      '--authorize-live',
      'Confirm authorization for this model run and its account usage',
    )
    .action(
      async (
        task: string,
        options: ProjectOptions & {
          model: string;
          arm: 'baseline' | 'agentcore';
          mcpSmoke?: boolean;
          authorizeLive?: boolean;
        },
      ) => {
        try {
          if (!runtime)
            throw new ExperimentError(
              'Run experiments through the installed AgentCore CLI.',
            );
          if (options.mcpSmoke && options.arm !== 'baseline')
            throw new ExperimentError(
              'The MCP smoke is separate from the AgentCore strategy arm.',
            );
          const run = await runExperiment(
            projectFor(options.project, options.dataDir),
            {
              task,
              model: options.model,
              arm: options.arm,
              purpose: options.mcpSmoke ? 'mcp-smoke' : 'task',
              authorized: options.authorizeLive === true,
            },
            version,
            runtime.entry,
          );
          json(run);
          if (run.state !== 'finished' || run.errors.length) fail(1);
        } catch (error) {
          handle(error);
        }
      },
    );
  scoped(
    root.command('list').description('List recent experiment attempts'),
  ).action(async (options: ProjectOptions) => {
    try {
      json(await readExperiment(projectFor(options.project, options.dataDir)));
    } catch (error) {
      handle(error);
    }
  });
  scoped(
    root
      .command('compare')
      .description('Report comparison readiness for recent attempts'),
  ).action(async (options: ProjectOptions) => {
    try {
      const rows = await readExperiment(
        projectFor(options.project, options.dataDir),
      );
      json({
        window: 'recent-51-attempts',
        ...compareExperiments(Array.isArray(rows) ? rows : []),
      });
    } catch (error) {
      handle(error);
    }
  });
  scoped(
    root.command('workspace').argument('<id>', 'Experiment UUID', parseId),
  ).action(async (id: string, options: ProjectOptions) => {
    try {
      json(
        await experimentWorkspace(
          projectFor(options.project, options.dataDir),
          id,
        ),
      );
    } catch (error) {
      handle(error);
    }
  });
  for (const name of ['show', 'verify', 'recover'] as const) {
    const command = scoped(
      root.command(name).argument('<id>', 'Experiment UUID', parseId),
    );
    if (name === 'verify')
      command.requiredOption(
        '--reviewed',
        'Confirm the retained candidate is reviewed before executing its code',
      );
    command.action(async (id: string, options: ProjectOptions) => {
      try {
        const project = projectFor(options.project, options.dataDir);
        const run = await (name === 'show'
          ? readExperiment(project, id)
          : name === 'verify'
            ? verifyExperiment(project, id)
            : recoverExperiment(project, id));
        if (!run || Array.isArray(run))
          throw new ExperimentError('Experiment not found in this project.');
        json(run);
        if (name === 'verify' && !run.verification?.passed) fail(1);
      } catch (error) {
        handle(error);
      }
    });
  }
}
