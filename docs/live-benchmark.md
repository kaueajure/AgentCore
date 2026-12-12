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
