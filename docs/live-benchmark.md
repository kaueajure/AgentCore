# Live benchmark preflight

## Native Windows path

The current environment has Codex CLI 0.177.1 and Node.js. Native verification uses the existing AgentCore test suite and disposable replay projects. For a future live pilot, choose reviewed, self-contained coding tasks with pinned inputs and independent local verifiers. Keep task inputs separate from reference solutions, and check the expected failing baseline and passing reference before evaluating an agent.

The installed Codex build offers `exec --json` and `--ephemeral`. Its offline-generated App Server schema includes a token usage notification with thread and turn IDs and separate last and cumulative readings. This verifies available interfaces. A live Codex usage capture still needs a separate test, and billed cost needs independent evidence. The AgentCore filter currently runs against offline replay. A future native pilot can establish a Codex baseline before any live filtering comparison. [Codex non-interactive mode](https://developers.openai.com/codex/noninteractive) · [Codex App Server](https://developers.openai.com/codex/app-server)

The [pinned native suite](../benchmarks/native/pilot-lock.json) adapts two AgentCore behaviors into standalone Node tasks. One preserves SQLite transaction errors, and one reconciles duplicate and conflicting tool deliveries. This small suite establishes pilot mechanics.

```sh
npm run test:native
node scripts/check-native-pilot.mjs --prepare sqlite-rollback PATH_TO_EMPTY_TASK_DIRECTORY
node scripts/check-native-pilot.mjs --verify sqlite-rollback PATH_TO_REVIEWED_SOLUTION
```

Keep the verifier and reference solution outside the agent's task directory. Native candidate verification executes only explicitly reviewed code. The CLI command `agentcore import-codex` accepts a bounded, fresh `codex exec --json` stream on stdin and saves allowlisted token metrics. It reports the normalized session ID, outcome and command count. The source's input and output totals are kept as reported, with cache reads and reasoning displayed separately. Compare these overlapping fields independently. Billed cost remains unavailable without billing evidence.

For a live pilot, use the authorized included allowance. The official account rate-limit interface exposes windows and credit status. Purchased credits and automatic reload require separate verification before consuming an included-only allowance. [Usage limits](https://help.openai.com/en/articles/20001625-understanding-chatgpt-and-codex-usage-limits) · [Credit behavior](https://help.openai.com/en/articles/12642688-using-credits-for-flexible-usage-in-chatgpt-personal-plans)

The documented Codex `PostToolUse` hook can add context or substitute feedback using a block or stop decision. Its `suppressOutput` and `updatedMCPToolOutput` fields are unsupported. AgentCore's current filter remains limited to offline replay. A feedback-based substitution would need separate compatibility and quality validation before receiving a live benchmark arm. [Codex hook outputs](https://developers.openai.com/codex/hooks)

### Native pilot results

The [recorded baseline](../benchmarks/native/baseline-evidence.json) covers one instrumentation turn and one attempt per task using the authorized included quota. Both independent verifiers rejected their unchanged candidates despite successful CLI exit codes. The tool-delivery attempt produced a verified SQLite usage report. The rollback attempt's usage is unavailable. A separate non-model sandbox write probe succeeded, so the unchanged candidates alone do not establish a sandbox failure. Billed costs and a live filter comparison are unavailable.

The 0.3.2 functional checks recalibrated both native task bases and references. They also verified Claude's Bash result on a loopback model-protocol fixture. A scripted server can verify request shape and pass-through but yields no evidence of a model's quality or usable token and cost figures. A standalone live baseline can follow the existing authorization gate. A paired efficiency benchmark first needs a real model smoke, matched task conditions, verified tool-result delivery for the chosen strategy, and comparable outcome and usage evidence. See [current evidence](../PROGRESS.md).

## Codex experiment commands

From a built checkout or with the installed CLI, run preflight first. The command checks the native CLI flags and existing ChatGPT login, proves that the sandbox can write inside a disposable workspace and cannot read the verifier or reference source, makes a local MCP stdio call, and calibrates both pinned tasks. On Windows the runner requires the native Codex executable and MXC. Run preflight on each host to verify its sandbox before attempting live execution.

```sh
node dist/cli/bin.js experiment preflight
npm run test:native
```

After explicit authorization for the experiment and the account's possible consumption, choose a model available on the authorized account. Use the same exact model identifier for repeats. Start with a separate MCP smoke. Its production JSONL must contain a successful `agentcore_summary` completion with a valid result. The smoke explicitly approves only the local read-only AgentCore server and checks that the candidate stayed unchanged. It does not enter the task baseline.

Use `experiment models` to query the installed Codex catalog without starting a model turn. The catalog can be cached and is not proof of account entitlement. The launcher rejects placeholders and model IDs absent from the selectable catalog before `codex exec`. The PowerShell example selects the first catalog entry and stops if the catalog is empty. Review the identifier and approve the run before executing either live command.

```powershell
$models = node dist/cli/bin.js experiment models | Out-String | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or !$models) { throw 'No Codex models available' }
$model = @($models)[0]
node dist/cli/bin.js experiment run sqlite-rollback --model $model --mcp-smoke --authorize-live
node dist/cli/bin.js experiment run sqlite-rollback --model $model --authorize-live
node dist/cli/bin.js experiment list
node dist/cli/bin.js experiment compare
node dist/cli/bin.js experiment workspace ATTEMPT_ID
node dist/cli/bin.js experiment verify ATTEMPT_ID --reviewed
node dist/cli/bin.js experiment show ATTEMPT_ID
node dist/cli/bin.js dashboard
```

`--authorize-live` represents the operator's explicit approval for that invocation. It does not check remaining quota or cap provider charges. Confirm the account's allowance, purchased balance and recharge settings independently when authorization covers included quota only. The launcher accepts ChatGPT sign-in, uses fresh ephemeral local turns, selects the OpenAI provider explicitly, skips user configuration and exec rules, and disables the agent shell's network access and ordinary contextual hooks. Existing account and managed policies still apply. The product records neither credentials nor provider transcripts.

The executor gives each attempt its own workspace and unique ID. The project used for `--project` owns the record in its existing SQLite database. Use the same `--project` and `--data-dir` for every command in a run and for the dashboard. The record contains the pinned suite, start and final candidate hashes, prompt digest, requested model, agent and AgentCore versions, environment, terminal state, tool observations and allowlisted usage. JSONL usage has provider provenance. Unknown actual model identity and billing remain unavailable. SQLite rejects a duplicate provider session ID within a project. A nonzero exit, an incomplete JSONL stream and a verifier rejection remain distinct.

Review `solution.mjs` from `experiment workspace` before using `--reviewed`. The verifier runs candidate code in a separate bounded Node process with a blank environment and filesystem permissions. Reference code and checks stay in the packaged verifier, outside the agent workspace. Local workspaces contain the retained candidate and can be inspected or removed separately after review. Pruning and purging project metadata remove completed attempt records from SQLite. Repeating `run` creates a new workspace. `experiment recover ATTEMPT_ID` marks an abandoned attempt as interrupted after both recorded processes are inactive. A recovered candidate can be reviewed and verified without inventing usage or rerunning the model.

The previous real pilot's two candidates were byte-identical to their starting states. Both processes exited zero and both acceptance checks rejected the candidates. A separate native write probe succeeded, so the evidence does not identify the cause of the missing edits. Keep the same calibrated first task for the next baseline, give an explicit instruction to edit the file, and record the outcome before changing tasks.

`experiment run sqlite-rollback --model $model --arm agentcore` records the unavailable strategy and performs no model request. The comparison in the dashboard remains unavailable until a version-pinned hook strategy demonstrates exactly what reaches a real model and matched task attempts provide comparable quality and usage. Offline byte deltas remain in the replay section. [Codex noninteractive flags](https://learn.chatgpt.com/docs/cli/reference) · [Sandbox profiles](https://learn.chatgpt.com/docs/permissions) · [Codex hook contract](https://learn.chatgpt.com/docs/hooks#posttooluse)

New attempts show process startup, termination and a set of fixed diagnostic codes and messages. The runner reads bounded stderr lines and inspects JSONL errors locally. Provider text, filesystem paths and secrets from errors are excluded from the saved record. Smoke markers record server startup, a catalog sent to Codex, the incoming summary call and the server response. A valid completed Codex tool event supplies separate client-side result evidence. A listed tool does not establish that the model saw or used it. Unknown stages are null. Historical records remain readable without these fields.

## Original SWE-bench path

The [pilot candidate list](../benchmarks/live/pilot-candidates.json) pins two real issue-based tasks from SWE-bench Verified. Astropy exercises nested model behavior and Django exercises validation behavior. Their base commits, environment commits and verifier criteria digests were checked against the public dataset. These Python tasks cover pilot mechanics and a narrow workload. Add application and build-heavy tasks from other stacks before drawing a broader product conclusion. [Pinned dataset](https://huggingface.co/datasets/princeton-nlp/SWE-bench_Verified/tree/c104f840cc67f8b6eec6f759ebc8b2693d585d4a) · [Pinned verifier](https://github.com/SWE-bench/SWE-bench/tree/02e7a74ffd0b707aab73d203fe87bdc7c76afc8e)

## Execution gates

1. Provision an isolated environment with an approved Claude Code installation and working Docker or another reviewed verifier environment. Record the specific agent and model versions, harness and image digests, OS, tool permissions and candidate IDs. Use one fresh repository copy and conversation per attempt. Run the pinned verifier on the unchanged base and the reference solution before allocating any model spend. Require the expected fail-to-pass and pass-to-pass outcomes. Keep reference patches and verifier-only material in the verifier environment.
2. Approve a total charge ceiling and a per-call estimated stop threshold. Include validation calls, task attempts and retries in the same ledger. Require a provider-side spending control that supports the authorized ceiling. Claude Code's `--max-budget-usd` in print mode uses a client estimate and can overshoot. Reserve headroom and treat a missing usage record as a stop condition for further starts. Provider billing and client estimates stay separate. [Claude Code CLI](https://code.claude.com/docs/en/cli-reference) · [Cost tracking](https://code.claude.com/docs/en/costs)
3. Validate the passive wiring in a disposable project with a supported Claude version. Confirm exec-form loading, an observed tool execution and its reported session ID. Bind the final headless JSON usage to that same session. Then validate one approved progress-shaped tool result with the documented synchronous response and confirm what the model receives. Include a pass-through control for protected output. Record eligible tool coverage separately. The current AgentCore release only exposes its filter in offline replay. [Headless results](https://code.claude.com/docs/en/headless) · [Post-tool output contract](https://code.claude.com/docs/en/hooks#posttooluse-decision-control)

## Pilot and comparison

Begin with one authorized instrumentation smoke and one baseline attempt on each prepared task. The baseline includes passive measurement and the shared verifier. Use this pilot to confirm protocol feasibility, eligible output coverage and budget assumptions. Report any preparation failure as infrastructure failure. The pilot yields no estimate of comparative effectiveness.

Once live filtering is verified, compare identity and AgentCore in matched blocks of task and repetition. For two arms, randomize the first order with a recorded seed and balance both orders across blocks. Use a fixed prompt, agent, model, permissions and verifier within each block. Keep native RTK and Context Mode configurations as independently versioned arms once their delivery and verification paths are comparable. Treat absent arms as unavailable. Freeze the schedule, repeat count, retry rule, metrics and decision margins before the comparison starts. Include each started attempt and its attributable cost, and count at most one verified completion in each repetition.

Use the independent verifier for task success and regression counts. Report coverage, median and p95 latency, token categories, cache status, interventions and the cost per verified completion with its provenance. Estimate uncertainty over paired task blocks for a sufficiently large comparison. Assess the proposed 15% improvement target only with comparable grouped costs and an agreed success-rate and latency margin. See [benchmark methodology](benchmarks.md).

## Original path readiness

The SWE-bench candidates remain reference material. The current operating constraint is native execution without Claude Code or Docker.

## Paired progress pilot

The Codex MCP optimization candidate serves an operator-approved progress capture with the same tool and prompt in both arms. Identity returns the complete approved capture. Progress returns the compact view and provides an exact original on demand. The ordinary experiment runner keeps the AgentCore arm unavailable. [Strategy and contract](context-filtering.md#experimental-progress-tool)

Build the CLI and prepare pairs in a new directory outside your repositories. The script calibrates the existing verifier, pins task, prompt and reviewed capture digests, and creates a fresh workspace and external vault per attempt. Two pairs use both orders once. Four and six pairs also balance the first arm. Provide an eligible capture from the intended workflow. `gpt-6.2-sol` was the model requested in the historical baseline. Confirm account availability before authorizing a new run.

```sh
npm run build
node scripts/prepare-context-pilot.mjs sqlite-rollback NEW_PLAN_DIRECTORY REVIEWED_CAPTURE.json APPROVED_SHA256 gpt-6.2-sol 2 seed-1
node scripts/run-context-pilot.mjs preflight NEW_PLAN_DIRECTORY/plan.json ABSOLUTE_CODEX_PATH
```

Preflight runs the exact local sandbox profile in each workspace, confirms the workspace is writable, and requires denied reads and write opens for the source capture and copies, the verifier and the plan and prompt. It also checks vault directory listing is denied, exercises both MCP views over stdio and stores the Codex binary, toolkit, plan and verifier digests. It never starts a model. Confirm the same plan on every run and keep the plan and vault under operator control. Unix file permissions apply between OS users. On Windows, the validated model-shell boundary is the Codex sandbox. Use appropriate local Windows ACLs if other local users have access to the directory.

After explicit usage authorization, run one fresh attempt at a time, following the array order in `plan.json`. Replace `ATTEMPT` with the workspace basename, such as `1-identity` or `1-progress`. The command uses invocation-scoped MCP configuration, the same prompt and 180-second timeout, and ChatGPT authentication. It writes an exclusive attempt marker before launch and records terminal evidence in the vault. A marker without a result records an interrupted attempt. Preserve it and prepare a fresh plan to repeat the full schedule. Review `solution.mjs` as executable code before running the independent verifier. The verifier runs that reviewed candidate locally and saves its verdict and regression checks separately.

```sh
node scripts/run-context-pilot.mjs run NEW_PLAN_DIRECTORY/plan.json ABSOLUTE_CODEX_PATH ATTEMPT --authorize-live
node scripts/run-context-pilot.mjs verify NEW_PLAN_DIRECTORY/plan.json ABSOLUTE_CODEX_PATH ATTEMPT --reviewed-candidate
```

The evidence distinguishes the approved artifact, the MCP-prepared reply, the completed CLI tool result with matching digest, the model's phase counts and independent task acceptance. A compact response digest plus correct phase counts supports a behavioral delivery inference. The authenticated provider request body remains unavailable through this CLI instrumentation, and `providerContextDelivery` remains `unavailable`. A scripted endpoint can inspect request forwarding for that transport only. The ordinary `experiment` runner keeps its treatment gate closed. The prepared two-block schedule checks feasibility with two paired repetitions.

For the later paired task runs, use the same pinned verifier with each reviewed candidate and record all misses, timeouts, retries, recoveries and tool calls. Compare only matched repetitions using the same inputs and decision rules. Report provider input and output tokens, cache reads separately, wall time, verified completion, regressions, errors and any independently attributable billed cost. Include recovery calls in the original attempt's usage. A byte delta is a measurement of content size. A synthetic capture is suitable for a transport check. Use a capture representative of the task before treating a comparison as evidence of workflow efficiency. Preserve the historical baseline separately because it used a different tool surface and prompt.
