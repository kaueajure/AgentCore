# Benchmark methodology

## Offline lab

From a built checkout, run the sample and inspect a stored report:

```sh
node dist/cli/bin.js benchmark run benchmarks/sample/manifest.json --json
node dist/cli/bin.js benchmark show RUN_ID --json
```

Omit `--json` for a brief human report. Use `--project DIR` to select project scope and `--data-dir DIR` for an isolated store. JSON stdout provides the versioned export and can be redirected to a file. A completed run with failed checks or replay invariants emits its report and exits with status 1. A run with successful available arms exits with status 0. Report retrieval by run ID exits with status 0 when the run exists. The SQLite migration preserves older observation data.

### Fixture format

The [sample manifest](../benchmarks/sample/manifest.json) tests a JSON summary and a configuration regression. It compares identity with a hand-authored recorded trace. AgentCore filtering, RTK and Context Mode have unavailable arms in this fixture. Their live or captured results require independently produced evidence.

- Manifest v1 defines configuration, one identity strategy, optional recorded and progress strategies, and declared unavailable strategies. Runnable strategies name a version. Each task declares its repository, initial commit when available, acceptance and regression checks, and required tool-output fragments. A synthetic task can use a null initial commit. The `progress` arm selects tool-use IDs and defaults to pass-through. See the [filter guide](context-filtering.md).
- A trial identifies a task and a repetition, and pins the input replay trace by SHA-256. Trace v1 uses ordered `session.start`, `tool.result` and `session.end` records. Tool results carry a stable use ID, exit code or null and UTF-8 output. Recorded arms pin another trace. Event identity, order, tool identities, exit status and required fragments in their original tool result are checked.
- Each arm provides one or more attempts. An attempt maps declared check IDs to pinned JSON artifacts, or records an explicit interruption or failure category. The verifier compares parsed JSON against the declared expected values. A missing required artifact fails its check. The replay verdict and artifact verifier outcomes remain independently visible. A repetition can count at most one verified completion.
- Resolve artifact and trace files relative to the manifest directory, with portable slash-delimited paths and SHA-256 digests of exact file bytes. The runner checks canonical containment and input budgets. The sample tests Unicode, CRLF inside a log, ANSI diagnostics, structured output and a failed command. Git retains LF for the hashed JSON files.
- Attempts can declare fixture cost, elapsed time and interventions. Alternatively, a unique `sessionId` binds an attempt to a previously imported session's usage. Use a session dedicated to that attempt. Binding both costs to one attempt or reusing a session within a run fails validation. The saved run captures imported values at execution time. Trace text, task artifacts and expected values stay in the fixture directory under the default retention policy.

The report computes byte and verified-outcome differences on paired task repetitions. Cost uses all priced attempts including failed attempts and retries. Missing values or mixed provenance make the group cost unavailable. Replay overhead measures in-memory validation and accounting. Fixture elapsed time is separately supplied evidence. Repeat runs preserve checks, bytes and digests, with a new run ID, timestamp and local timing.

The progress fixture compares the unmodified trace and the AgentCore filter on the same task, checks and repetition. The sample fixture's recorded reference illustrates replay comparison. The two native Codex baselines recorded in the [pilot evidence](../benchmarks/native/baseline-evidence.json) produced zero verified completions and cannot establish live savings.

### Evidence limits

Replay measures output size, declared invariants and local compute. Full-task experiments are needed to measure agent quality, provider usage and task economics. Expand the replay corpus with larger noisy logs and diagnostic-heavy cases before evaluating an optimizer.

Use identical inputs for identity and AgentCore. Attribute captured RTK and Context Mode traces to the respective version only when their native interfaces yield comparable inputs. Mark absent or incompatible arms as unavailable. Compare different input interfaces or tool routing in the full-task experiment and record the configuration difference.

## Full-task experiment

See the [live benchmark preflight](live-benchmark.md) for the pinned pilot candidates and execution gates.

Run only after approving the cost ceiling, the platform contract and the test set. Use a fixed agent/model per comparison block, fresh disposable copies of the exact commit, recorded cache conditions, and the same task prompt, permissions, timeouts and verification. Use counterbalanced randomized order under a recorded seed and repetitions per task and arm. Predeclare retry and intervention policy, sample size, acceptable success-rate degradation, acceptable latency and critical regression criteria. Keep harness diagnostics independent of the optimizer. Include representative React/TypeScript, Node.js, legacy PHP, Laravel and Python work as the task set grows, including tasks with little expected log reduction.

Each run records repository, initial commit, task and acceptance criteria, model/agent versions, OS/runtime, configuration, strategy/version, cache status, token categories and source, cost source and coverage, wall time, tool-call counts, human interventions, verifier exit/status, regression results, terminal state and evidence references. Keep provider-reported tokens, client-estimated USD, actual billed USD and subscription limits distinct. Use a new conversation for each task run when importing headless usage. Count repeated attempts and attributable failures in the cost.

A correct completion must satisfy predeclared behavior checks and regression checks. Track verifier status separately from final task status. Classify each incomplete or failed attempt as tool, model, infrastructure, unsuccessful task or unknown using recorded evidence. Use one aggregation unit per scheduled task repetition with all attributable retry costs included and at most one verified completion. Predeclare any infrastructure exclusions and report their counts and sensitivity of the result to exclusions.

## Reporting

- Cost per successful task is total attributable comparable cost across the group divided by verified successful task repetitions. If successes are zero, applicable costs are missing or provenance is incompatible, the primary cost metric is unavailable. Report available cost coverage separately. Never mix billed costs with estimates.
- Success rate is verified successes divided by scheduled eligible task repetitions. Report the denominator, uncertainty and outcome counts. Include when and why any exclusions were allowed.
- Report median and tail wall time, optimization overhead, interventions and critical regression counts per group. Report measured bytes, estimates, provider counts and cache separately. Record instrument overhead by checking an uninstrumented baseline where feasible.
- The proposed 15% improvement target applies to comparable cost per verified completion. Treat a result as inconclusive when the agreed margins, coverage or statistical precision are unmet. Preserve strategy configuration, fixture provenance and machine-readable versioned exports so results can be reproduced locally.
