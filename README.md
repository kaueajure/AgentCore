# AgentCore

AgentCore is a local toolkit for evaluating coding-agent efficiency per verified task completion. It records passive Claude Code hook metadata, imports Codex usage, exposes a project-scoped summary, and runs offline replay benchmarks with objective checks. The dashboard displays saved evidence, including replay byte changes and available token usage. See [PROGRESS.md](PROGRESS.md) for integration status.

## Run locally

Use Node.js 24 LTS, version 24.15.0 or later in the 24.x line, and npm 11.

```sh
npm ci
npm run build
node dist/cli/bin.js --help
node dist/cli/bin.js --version
```

Pack the CLI with `npm pack`. In a separate npm project, install the generated tarball and invoke the local binary.

```sh
npm install /path/to/agentcore-toolkit-0.3.2.tgz
npm exec -- agentcore --help
```

## Inspect observations

Use the [automatic setup](docs/setup.md) to install the local CLI and configure supported integrations for the selected project.

Launch the [local dashboard](docs/dashboard.md) to see replay savings, tool decisions and recorded session usage in a browser.

```sh
node dist/cli/bin.js dashboard --project .
```

```sh
npm exec -- agentcore report
npm exec -- agentcore report --session SESSION_ID --json
```

The [passive observation guide](docs/passive-observation.md) covers temporary project hooks, usage imports, data locations and report semantics.

Use `node dist/cli/bin.js init` from the repository root for a reversible project installation. The [installation guide](docs/installation.md) covers diagnostics, uninstall and data maintenance.

## Run an offline benchmark

```sh
node dist/cli/bin.js benchmark run benchmarks/sample/manifest.json --json
node dist/cli/bin.js benchmark show RUN_ID --json
```

The example fixture lives in this repository. See [benchmark methodology](docs/benchmarks.md) for its checks, metrics and fixture format.

The [context filtering guide](docs/context-filtering.md) covers the optional progress filter and original recovery in offline replay.

Use `npm run test:native` to calibrate the native pilot tasks. The [live benchmark protocol](docs/live-benchmark.md) covers Windows preparation and Codex usage imports.

Use `node dist/cli/bin.js experiment preflight` to check Codex authentication, sandbox isolation, MCP stdio and the native verifier without making a model request. After authorizing a live run, use the [experiment commands](docs/live-benchmark.md#codex-experiment-commands). Results appear in the existing dashboard under **Experimentos**.

## Verify changes

```sh
npm run validate:quick
npm run validate:full
```

The quick lane uses the installed dependencies and runs static checks, Vitest, native fixture calibration and the context suite. The context suite needs compiled JavaScript, so this lane runs the package's prepack build once before context checks. The full lane starts with a clean install and then smoke-tests the installed tarball from that build. Run individual checks while iterating on a small change. Both lanes run locally without a model.

Typecheck, lint and formatting are independent after installation. The default lane runs them in sequence to avoid resource contention with process-based tests. CI runs the platform matrix in parallel. Context and package tests consume one build per job.

See the [MVP specification](docs/mvp.md), [implementation plan](PLANS.md), and [security policy](SECURITY.md).
