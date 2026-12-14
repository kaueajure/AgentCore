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

The **MCP Semantic Pilot** uses an operator-approved fixture to test whether an agent can interpret a compact MCP response. The fixture is unrelated to the coding task's acceptance checks. Identity returns the intact fixture. Progress returns the compact view and provides exact recovery on demand. Two pairs support a feasibility check, and the historical baseline stays separate because it used a different prompt and tool surface.

The **Real Workflow Pilot** requires evidence produced by a task-linked development command and an eligible transformation. The current workflow producer runs the pinned native verifier on the exact initial `solution.mjs` and records the actual failing acceptance check and passing regression check, with the source, capture and verifier digests. These diagnostics are necessary to the task and have no eligible `progress-v1` transformation. `--real-workflow` fails before creating a plan, including when given a fixture. The ordinary experiment runner continues to gate the AgentCore arm. [Strategy and contract](context-filtering.md#experimental-progress-tool)

After building, `node scripts/check-workflow-reporter.mjs` runs the real Vitest integration suite and captures its dot reporter outside the checkout. The offline probe encodes only entire rows of identical successful-status glyphs from the observed reporter format and verifies byte-for-byte expansion. All other rows stay literal. Failed or incomplete runs and nonempty stderr pass through. The probe measures serialized stdout and supplies a candidate for a future task-linked workflow. The live runner remains gated. Codex hook feedback and Claude Code's shape-compatible replacement have distinct contracts and require separate delivery checks.

### Managed Workflow Pilot V8

See the [workflow efficiency benchmark](workflow-efficiency.md) for the paired security audit, three real output sources and proposed ten-pair cohort.

The workflow pilot targets the CRLF boundary defect in AgentCore's production JSONL reader at `09c04bb751e3614dd6b2e1d0b8c7f692b8f87992`. It compiles that pinned file into four independent workspaces. The managed `agentcore_workflow` tool runs the pinned Node test workflow against the current candidate inside the Codex sandbox. It accepts only `test` and `original` with a connection-bound run ID. It returns the actual exit status, streams and termination reason. Progress encodes exact successful dot-reporter rows in the returned tool content. Both arms retain the original in a protected vault outside the workspace. A failed test, nonempty stderr, unknown output or incomplete run passes through.

The tool executes inside a managed MCP call and transforms that call's own result before returning it. Native Codex tool results keep their existing route. `exec --json` supplies client-side receipt evidence and App Server supplies account/catalog reads. Codex `PostToolUse` block/stop feedback has different semantics from a shape-preserving output replacement. [Codex hooks](https://learn.chatgpt.com/docs/hooks#posttooluse) · [App Server](https://learn.chatgpt.com/docs/app-server)

```powershell
node scripts/workflow-pilot.mjs prepare $planRoot $codex
node scripts/workflow-pilot.mjs preflight $planRoot $codex
```

The preflight uses the official pinned native CLI sandbox without a model turn. It exercises real commands over stdio MCP, verifies the base acceptance failure, positive reference, byte-exact original view, digests, invalid request rejection and protected-path denial. After explicit authorization, run `node scripts/workflow-pilot.mjs run $planRoot $codex ATTEMPT --authorize-live` in the order stored in `workflow-plan.json`. Use `show` to inspect results and `verify ... ATTEMPT --reviewed-candidate` only after reviewing the candidate. The final candidate digest must match the last passing managed test and the independently verified file. Review the projected native command events for alternate routes. Direct access to an equivalent original through another route cannot be ruled out just from the managed audit.

Compare the four scheduled attempts in their original pairs. Report observed usage and cache counters separately, MCP bytes including recovery, test process and filter timings, errors and independent verdicts. This first workflow pilot establishes feasibility. A larger, preregistered sample with comparable outcome coverage is needed to estimate an efficiency effect. Pricing and the serving model identity remain unavailable unless independently supplied.

The [first live V8 cohort](../PROGRESS.md#v8-live-managed-workflow-results) matched all eight MCP response digests. Both Progress attempts received the compact passing response before their final answers. The original one-row verifier misclassified the Node reporter's wrapped regression output. The corrected verifier counts the pinned number of passing markers over multiple rows. For this historical cohort only, `node scripts/workflow-pilot.mjs reassess $planRoot $codex ATTEMPT --reviewed-candidate` reruns the same sandboxed checks and writes a separate verdict bound to the original verdict, solution and forensic trace. Future live runs require a new preflight with the corrected runner digest.

### Local preparation

From a built checkout, use a new semantic plan directory outside your repositories. Review the whole capture before approving its hash. Schema v3 records the modality, provenance and unavailable efficiency scope. Existing v2 plans remain historical and require a new plan for the revised pilot.

```sh
npm run build
node scripts/prepare-context-pilot.mjs --semantic sqlite-rollback NEW_PLAN_DIRECTORY REVIEWED_FIXTURE.json APPROVED_SHA256 gpt-6.2-sol 2 seed-1
node scripts/run-context-pilot.mjs preflight NEW_PLAN_DIRECTORY/plan.json ABSOLUTE_CODEX_PATH
```

For a repeatable local Windows check with the official binary, set `$codex` to the absolute path to the desired Codex CLI executable and run `npm run test:context -- $codex`. It creates a synthetic fixture, checks the task-linked workflow source, and removes its temporary files. For a persistent local workflow capture, create a new empty `TASK_WORKSPACE` and then run:

```sh
node scripts/check-native-pilot.mjs --prepare sqlite-rollback TASK_WORKSPACE
node scripts/capture-workflow-pilot.mjs sqlite-rollback TASK_WORKSPACE NEW_PRIVATE_OUTPUT_DIRECTORY
```

Preflight uses the same permission profile in every workspace and verifies accessible workspace writes and denied reads and write opens on protected files, including the capture and existing MCP audit files. It probes both directory listing and file creation in the vault, exercises both MCP views and checks the corresponding catalog and result audits. Each attempt pins the same requested model, prompt, capture, initial task, timeout, tool, verifier, software and permission profile. Separate workspaces and vaults prevent contamination. Each pair alternates arm order. Preflight makes no model requests. [Windows and sandbox boundaries](context-filtering.md#protected-pilot-storage)

### Authorized execution and evidence

Approval of a fixture authorizes only the preparation scope agreed with the operator. Preflight and catalog checks do not authorize model calls. For an included-only semantic pilot, confirm sufficient included usage, a zero purchased credit balance and disabled automatic reload. Recheck the allowance before each attempt and stop if the account state is uncertain. The launch flag does not cap provider charges. [Credit behavior](https://help.openai.com/en/articles/12642688-using-credits-for-flexible-usage-in-chatgpt-personal-plans)

After explicit usage authorization, run one fresh attempt at a time in the array order in `plan.json`. Replace `ATTEMPT` with the workspace basename, such as `1-identity` or `1-progress`. The command uses invocation-scoped MCP configuration, the fixed 180-second timeout and ChatGPT authentication. Review `solution.mjs` as executable code before running the independent verifier.

If the runner, evidence code or launch protocol has changed since preflight, prepare and preflight a fresh plan. Keep the original plan and its evidence for historical inspection.

```sh
node scripts/run-context-pilot.mjs run NEW_PLAN_DIRECTORY/plan.json ABSOLUTE_CODEX_PATH ATTEMPT --authorize-live
node scripts/run-context-pilot.mjs verify NEW_PLAN_DIRECTORY/plan.json ABSOLUTE_NODE_PATH ATTEMPT --reviewed-candidate
node scripts/run-context-pilot.mjs show NEW_PLAN_DIRECTORY/plan.json ABSOLUTE_NODE_PATH ATTEMPT
```

Verification uses the native Node verifier and its recorded identity, task suite and candidate digest. It does not use the model executable. The accepted positional path can be the current Node executable for `verify`, `show` and recovery. Repeated verification preserves the existing verdict. The runner rejects a verdict that belongs to a different attempt or candidate.

If a runner exits without a terminal result, use `node scripts/run-context-pilot.mjs recover NEW_PLAN_DIRECTORY/plan.json ABSOLUTE_NODE_PATH ATTEMPT`. Use `show` to inspect the process and journal state. The runner reserves one slot per local operator before spawn, persists the launch intent and records the child PID before supplying the prompt. Recovery can close a pending launch or a confirmed ended process. An occupied PID may be reused and therefore blocks automatic recovery unless the journal records closure of the original child. An unreadable or contradictory journal and a kill probe that cannot establish absence also block automatic recovery. Recovery retains the original records and never retries a turn.

The reservation lives in `~/.agentcore-context-pilot/launch.sqlite` and covers this runner for the same operator on the local host. An ambiguous reservation has no automatic expiry. Administrative recovery requires the selected attempt to own the reservation, explicit operator confirmation and independent OS evidence. On Windows the recorded launcher must have exited and the OS must report no process with the recorded executable basename. On Linux and macOS a different local boot identifier can supply proof. Inconsistent records and systems without usable proof keep their reservation. Use `node scripts/run-context-pilot.mjs recover-admin NEW_PLAN_DIRECTORY/plan.json ABSOLUTE_NODE_PATH ATTEMPT --confirm-no-active-codex` only after investigating an abandoned attempt. Preserve failed, interrupted and unresolved attempts in the denominator.

| Evidence | Criterion |
| --- | --- |
| Protocol verified | Local preflight checks the catalog, both views and their audit records. |
| Client delivery verified | The CLI completes the MCP result and the content digest matches the server audit. Discovery uses the separate catalog audit from the client's `tools/list` request. |
| Behavioral interpretation verified | A later agent message reports the correct phase counts for the trial. The compact-only flag additionally requires zero original-view calls. |
| Independent task verified | The pinned verifier evaluates the reviewed candidate digest and reports acceptance and regression outcomes. Approval is recorded separately as task success. |
| Provider context verified | Unavailable. The authenticated provider request body is outside this instrumentation. |
| Efficiency comparison verified | Unavailable for the semantic modality and for the currently blocked workflow modality. |

The runner separately records technical completion, model start and completion, MCP catalog and calls, client receipt, digest agreement and interpretation. `turn.started` establishes the model-start state and `modelOutputObserved` records output independently. Missing evidence is `unknown`. Incompatible client and audit observations can be `conflicting`.

`trialEvidenceEligible` requires sufficient trial evidence, the planned primary view, interpretation after receipt, a clean CLI exit and a completed independent verification. `taskSucceeded` reports the verdict. An unchanged `solution.mjs` is eligible for verification. The record distinguishes candidate existence and change, preserves initial and final digests and reports acceptance and regressions separately. A failed verifier outcome can still be an eligible trial. Use `show` after verification to read both dimensions.

Token counters come from Codex terminal JSONL. Report input, output and cache read separately, keeping missing counters unavailable. Report wall time, tool failures, recoveries and verifier outcomes per attempt. MCP byte counts measure returned content. Billed and estimated costs remain unavailable. Future efficiency comparisons require equivalent task-linked pairs and verified outcomes, with all scheduled failures retained.

The V5 live run matched all six client-side tool response digests and passed both native checks in each of four attempts. Both Progress attempts requested the exact original before reporting the correct counts. Record these as verified deliveries and recoveries, with compact-only interpretation undetermined. [V5 live results](../PROGRESS.md#v5-live-mcp-semantic-pilot)

### V5.1 explicit-count semantic pilot

Prepare the second experiment with `--semantic-v2`. The original V5 plan and offline replay retain their `progress-v1` behavior. In the new plan Identity returns the complete fixture, and Progress expresses each repeated adjacent run as `[progress] PHASE | total=N`. A bare line contributes one. Revisited phases remain in run order. The shared prompt asks for counts, run order, most frequent phase with ties broken by first appearance, and the grand total. It does not reveal the answers. Both arms retain access to the exact original and use the unchanged SQLite verifier.

```powershell
npm run build
node scripts/prepare-context-pilot.mjs --semantic-v2 sqlite-rollback NEW_PLAN_DIRECTORY REVIEWED_FIXTURE.json APPROVED_SHA256 gpt-6.2-sol 2 semantic-v52
node scripts/run-context-pilot.mjs preflight NEW_PLAN_DIRECTORY/plan.json ABSOLUTE_CODEX_PATH
```

The preflight proves that the local MCP tool and sandbox work under the pinned setup. A fresh explicit authorization is required for this plan's model turns. Recheck account entitlement and included allowance immediately before a live run. The first pilot's reported usage is a planning reference with no billing guarantee. No comparison with the first pilot can isolate the effect of the encoding because the shared question also changed.

The second pilot exposes independent delivery, semantic, compact-only, recovery, task and eligibility indicators. Delivery requires a matching client and server digest. Semantic success requires the correct structured answer after the completed response. Progress compact-only success additionally requires no original-view request and a passing independent task verdict. Recovery success uses a matching original response digest. An unsuccessful interpretation, recovery request or rejected solution can still be recorded as an eligible outcome when the underlying trial evidence is complete.

### Default-first follow-up

V5.1.1 recorded one original-view request in every attempt, including the two Identity attempts. The forensic ordering places each request after a successful default delivery and before the first recorded tool failure. The compact response was sufficient to compute the expected answer. The recorded public messages do not establish why the requests occurred. See [the recovery audit](../PROGRESS.md#semantic-recovery-and-validation-closure).

Prepare a new plan with `--semantic-v2-default` in place of `--semantic-v2`. This pins the `default-first-v1` prompt wording in both arms. Default is sufficient when it contains the required information, and the original remains available for missing information. Reuse the approved fixture, model identifier, seed and verifier. New client observations match the response digest and normalized view to the server's ordered audit rows. Existing results with digest-only client observations remain readable. Run a fresh preflight because the prompt and evidence software have different digests.

Measure whether each scheduled attempt requests the original. Record compact-only for Progress only when the semantic answer and independent verifier pass and the complete projection establishes zero original requests. Two counterbalanced pairs provide a behavioral replication. A later task-linked efficiency comparison requires a separately declared sample size and decision thresholds informed by observed variance, plus a proven delivery contract.

V6 matched all four live MCP deliveries and all four independent task verdicts. Neither arm requested recovery and both Progress attempts met compact-only. The measured MCP content decreased while reported input tokens and mean elapsed time increased in this sample. The [V6 results](../PROGRESS.md#v6-live-semantic-pilot-results) retain the paired measurements and historical comparison limits. For the Real Workflow Pilot, pin a development command the task actually needs, retain its original outside the workspace, keep diagnostics literal and confirm matching client delivery before comparing token or latency outcomes. Codex tool-result feedback and MCP delivery are distinct surfaces and need separate validation.

### Forensic retention

During opt-in live execution, the runner retains a bounded, scoped `forensics.json` in the protected attempt vault. It records the client observation order and UTC timestamps, scoped call identifiers, approved MCP content and digests, sanitized arguments, allowlisted public-message excerpts, and error observations. Server response audits retain the connection, sequence, normalized arguments and timestamps. The file is hash-chained, its byte digest is bound to the result, and the independent verdict binds that digest separately. `show` and `verify` validate the trace. Incomplete traces remain distinguishable from complete traces. The client trace is finalized on runner close, so a hard interruption can leave only the lifecycle journal and server audit.

The collector excludes internal reasoning, arbitrary shell output and raw diagnostics. Strictly decoded semantic results can be retained verbatim as structured data; free text is reduced to an allowlisted excerpt. Linked observations share an incident only when the CLI supplies a common call or incident identity. Unlinked observations stay separate even if they use the same wording. A successful terminal turn can identify an incident as recoverable within that run. The client chronology demonstrates CLI receipt, while the full request sent to the provider and any unexpressed reason for requesting recovery remain unavailable.

The trace status `projection-complete` refers to the supported fields of the local CLI stream. The collector projects lifecycle events, public agent messages, supported tool item events and public checklist updates. Codex 0.177.3 uses `item.updated` for updates to the running checklist. Unknown event and item types are counted as unsupported without retaining their names or payloads. Known exclusions, including reasoning, have separate counters. An update or commentary message cannot establish a final semantic answer. [Pinned Codex JSONL emitter](https://github.com/openai/codex/blob/58a34cdec07973026e933ce8ee6d436df11d22b9/codex-rs/exec/src/event_processor_with_jsonl_output.rs)

Dropped rows, discarded input, protocol errors, stream failures, stderr truncation and missing terminal events prevent a complete projection. Protocol and transport failures have separate categories. A recovered attempt with no published trace has unavailable client evidence. The runner still checks real process state before recovery. Context tests inject synthetic ended states for recovery branches and probe actual live processes for the refusal cases.
