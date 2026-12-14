# V10.1 Vitest live pair

The pilot fixes the historical CRLF regression in `src/cli/lines.ts`. The paired attempts start with byte-identical fixtures and visible test sources in separate workspaces. Each attempt uses the same prompt, independent acceptance and regression suite, requested model, native Codex binary, tool allowlist and time budgets. Identity runs first, followed by compact. This fixed order and the single pair limit statistical conclusions and can affect cache comparisons.

The tool uses official stdio MCP configuration scoped to the Codex invocation. `agentcore_benchmark` runs the real Vitest suite against the current candidate snapshot in a fresh sandbox. The operator-controlled template and both vaults are outside the agent workspace. The preflight probes denial of reads and writes to protected paths and the other workspace. It does not establish what information a future agent can independently infer or reconstruct.

## Local preflight

Run from the repository root. These commands do not launch a model turn.

```powershell
npm run validate:quick
npm run validate:full
npm run benchmark:managed -- vitest-dot-v5
$receipt = 'ABSOLUTE_PATH_TO_THE_PRINTED_PREFLIGHT_RECEIPT'
$plan = Join-Path $env:TEMP 'AgentCore-V10.1-Vitest-Pair'
node scripts/vitest-pilot.mjs audit $receipt
node scripts/vitest-pilot.mjs prepare $plan $receipt
node scripts/vitest-pilot.mjs show $plan
```

Use a new plan directory for each preparation. The runner validates the local protocol preflight receipts and recovery digests, calibrates the independent verifier against the broken and corrected code, records the runtime and dependency tree digests, and creates an admission record after sandbox canaries and an empty-stdin check of the exact Codex command pass. The read-only App Server quota query retains percentage and credit availability fields without retaining account identifiers. Its windows describe account allowance and do not guarantee that a turn will fit.

## Authorized run

Run only after approval of the specific plan digest and confirmation that automatic reload is disabled, purchased credits are absent, and this pair may use included allowance. Use the digest printed by preparation.

```powershell
node scripts/vitest-pilot.mjs run $plan PLAN_SHA256 --authorize-included-only
node scripts/vitest-pilot.mjs show $plan
```

The runner rechecks the plan and quota before launch, and checks quota again between attempts. It reserves a single pair and never retries an attempt. If interrupted, use `show` to inspect the existing evidence. With positive proof that the runner and the recorded child ended, `node scripts/vitest-pilot.mjs recover $plan identity` or the same command with `compact` releases the reservation and records an interrupted outcome. An uncertain or occupied PID keeps the reservation in place.

The Codex public lifecycle trace is independently reconciled with the MCP catalog audit, call IDs, operations, response SHA-256 and candidate digests. A correct final JSON report must follow the tool replies and agree with the separate Vitest status artifacts. Quality is checked on the final candidate with the independent Node verifier. Local preflight success cannot establish real model delivery, and the client trace cannot establish that the provider never obtained equivalent information elsewhere. Any original recoveries are counted separately. The output retains provider-reported usage when available and leaves serving model and cost unavailable unless the CLI reports reliable evidence. Tool latency from the client lifecycle and sandbox test duration are recorded separately.

For analysis, report both arms even when a launch, delivery, interpretation or quality check fails. Compare input and cache reads as separate fields, and assess bytes, duration and quality separately from token use. Treat a single pair as a feasibility check before considering expansion to TypeScript.
