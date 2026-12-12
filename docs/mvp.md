# Agent Efficiency Toolkit specification

## Product and scope

Coding agents can complete a task with different costs, latency, success rates and amounts of rework. A shorter tool result alone cannot tell a team whether a strategy improves any of those outcomes. The hypothesis is that selective filtering can reduce the cost per objectively verified completion while preserving success and critical quality and keeping latency within an agreed budget. The target of 15% lower cost is experimental.

The original MVP centered on a local CLI with Claude Code observation, event normalization, SQLite, session and task reporting, explicit usage import, selective filtering, authorized original recovery, replay with an objective verifier, JSON exports, and reversible installation. The current toolkit adds a loopback dashboard, Codex usage import and launcher, and project-scoped MCP summaries for Codex and Cursor. Remote telemetry or storage, account integration, third-party proxies, autonomous memory, semantic indexing, custom sandboxes, multi-agent control and payment features remain outside scope. The [integration matrix](integrations.md) records evidence separately from implementation.

## Functional requirements

| Area | Required behavior |
| --- | --- |
| Installation | `init` registers project-local Claude Code hooks. `doctor` diagnoses without edits and `uninstall` removes owned hooks. `setup` manages project-local Codex and Cursor MCP configuration and the shared instruction. |
| Intake | Validate bounded stdin against the documented Claude hook type; persist allowlisted metadata. Accept out-of-order events, deduplicate reliable identities and expose missing observations. |
| Reports | `report` shows session metadata and separately sourced usage. `report --json` and `benchmark show --json` provide versioned file-ready output. The dashboard and MCP summary expose read-only project data. |
| Usage | Accept explicitly supplied documented headless JSON and extract session-level metrics only. Prefer one fresh headless conversation per task for comparisons. Report unavailable values explicitly. |
| Context | Pass through by default. Analyze eligible outputs, optionally apply a tested strategy and record its effects and recovery status. Recovery requires explicit opt-in, authorization by local project scope and retention compliance. |
| Evaluation | `benchmark run` replays pinned fixture output and evaluates declarative artifact checks. The separate native calibration command checks base and reference cases. The live harness remains a separate experiment gate. |
| Lifecycle | Expose retention and a project-scoped purge with confirmation. Purge and uninstall are separate operations. |

## Nonfunctional requirements

- Support Windows, Linux and macOS only after package and relevant integration checks. Use strict TypeScript, ESM and npm. Reports use UTC ISO 8601 timestamps, deterministic ordering and versioned formats.
- Keep storage portable, local to the user, and safe under concurrent hook processes. Bound input size, write wait, subprocess time and artifact retention. Preserve agent behavior when collection fails and surface sanitized diagnostics.
- Publish no remote telemetry. See [security and data lifecycle](../SECURITY.md). Qualify observed values, estimates, provenance and coverage. Pair each platform capability with its version and validation level.
- Use exit code 0 for successful CLI execution, 1 for operational errors or failed verifier criteria in benchmark mode, and 2 for invalid invocations. Benchmark JSON separately exposes task and run verdicts. Keep hook exit handling distinct from user commands so intake failures cannot set an agent decision.

## Module boundaries

Use one Node package, one local process per CLI or hook invocation and a project database. The CLI composes modules. The Claude adapter validates its external payloads and maps them to core contracts. Core types are vendor-independent. Events handle ingestion and reconstruction of sessions; storage owns migrations and SQL. Metrics aggregates known measurements and availability. Context implements pure transformations and protected recovery. Evaluation owns manifests, replay and verification. Add modules and tables when the first behavior needs them.

## Proposed contracts v1

All IDs are opaque strings. Normalized IDs are scoped to platform and project where relevant; tolerate new external fields through an allowlist. Persist only validated DTOs. Use ISO 8601 UTC wall time for observations and a monotonic clock for durations measured locally.

Phase 1 publishes validators for shared event metadata and metric readings. The remaining event payloads and contracts enter the code when the adapter, storage and evaluation use them.

| Contract | Fields and semantics |
| --- | --- |
| Project | `id`, local canonical root identity. Derive the storage key from the resolved, platform-normalized root; avoid storing or exporting the full path by default. Worktrees opened as distinct roots are distinct projects. |
| Session | `id`, `projectId`, `platform`, provider session ID, first/last seen timestamps, optional boundary observations and status. Unended sessions remain incomplete or potentially active; stale and completed are distinct. |
| Task | `id`, `projectId`, explicit manifest/criteria reference and explicit session/run binding. Session IDs alone cannot identify task boundaries. Whole-session usage is attributable only when the manifest dedicates the session to one task. |
| Event | `schemaVersion`, local `id`, optional deterministic dedupe key, `platform`, `projectId`, `sessionId`, `type`, `observedAt`, optional source timestamp, `source`, `identityQuality` and variant payload. Types cover session boundary, tool start/finish/failure and compact start/finish. Local observation time describes receipt. |
| Tool execution | Provider tool-use ID, tool name, start/terminal observations, outcome, optional reported duration and known byte count with basis. Mark conflicts and partial observations. Failure events do not establish a shell exit code unless the documented payload supplies it. |
| Metric | `schemaVersion`, `kind`, `scope`, `subjectId`, `unit`, source and coverage, plus `{status: available, value, basis}` or `{status: unavailable, reason}`. Bases include measured locally, provider-reported, provider-estimated, locally estimated and billing-reported. Keep input, output, cache read and cache creation distinct. Use integer USD micros for additive monetary values with documented precision. Keep commercial quotas separate. |
| Artifact and transformation | Project-bound opaque artifact ID, bytes, expiry and eligibility; strategy/version, original and resulting byte counts, elapsed time, decision/reason, semantic-loss classification, optional artifact ID and recovery status. |
| Evaluation run/result | Schema version, manifest/version, strategy/version, run/repetition ID, repository/commit, task, environment, agent/model configuration, cache availability, source metrics, verifier outcomes, intervention and regression counts, terminal status and failure attribution. |

## Storage and consistency

Phase 2 starts with `projects`, `sessions`, `events`, and `usage_metrics`. Reconstruct tool executions from events until a materialized representation is needed. Phase 3 adds `tasks`, `eval_runs`, and `eval_results`; Phase 4 adds `transformations` and opt-in `artifacts`. Use foreign keys and transactions, a versioned schema via `PRAGMA user_version`, an index for project/session/time reads, and a unique partial index on non-null reliable dedupe keys. Re-read schema version after taking the migration write lock. Use bounded busy timeout and document losses on failures. Reject newer unsupported schema versions before writes.

Use provider IDs for keyed events. For Claude tool observations, key on project, session, tool-use ID and phase; treat contradictory terminal outcomes as a conflict and avoid double-counting the execution. A repeated start/resume or compact event can be legitimate. Preserve separately observed boundary events when the provider has no occurrence ID; only deduplicate an explicit replay record ID or other reliable identity, surface dedupe limits and avoid reporting exact provider event counts for those classes. Rebuild session facts even when close or terminal observations arrive first. Treat missing observations and transport failures as incomplete coverage.

For usage, import an explicit headless result as a session snapshot, with a canonical digest of allowlisted metrics and an idempotent write. Re-importing the same snapshot cannot increase totals. Reject unexplained conflicting snapshots unless an explicit replacement is selected; never sum whole-conversation snapshots. Empty availability is never zero. Serialization of a structured hook response is a local byte proxy with its own basis, not a model input measurement.

## Context and acceptance

Phase 4 begins with exact adjacent duplicates in an explicitly eligible, versioned progress-log format. Preserve ordering and exit status. Unrecognized formats, diagnostics, test results, JSON, source, suspicious content, nonzero/unknown status or savings below the configured threshold pass through. Treat removing repeated lines from a known format as lossy with respect to the original text. If benchmarking ANSI removal, allow only known visual SGR sequences in a recognized format. Avoid blanket truncation. Measure UTF-8 byte counts and local latency; leave token savings unavailable unless a stated estimation or measurement method exists.

Raw recovery requires explicit configuration for an approved source, review of that source's data policy and the controls in [SECURITY.md](../SECURITY.md). If recovery is required by the selected policy and persistence fails, pass through. A returned replacement must match the documented output shape; defer enabling it until the runtime gate in the [integration matrix](integrations.md).

## Technical risks

| Risk | Decision gate |
| --- | --- |
| Rolling vendor contracts, managed settings or conflicting hooks | Confirm a minimum version and the actual loaded configuration. Pin fixtures; disable live rewrites for unverified output shapes or conflicts. |
| No passive hook usage totals or billing | Keep coverage explicit. Use fresh headless results for benchmark estimates and isolate independently attributable billing evidence if available. |
| Async hook loss, duplicate deliveries or lock contention | Measure losses and process overhead in isolated integration runs. Use dedupe keys only where reliable, short transactions and bounded timeouts. Leave reports available with partial coverage. |
| Secret retention or incorrect pruning | Keep originals off by default, reject ambiguous inputs and protect diagnostic content. Require preservation fixtures and live shape checks before replacing agent-visible output. |
| Experimental bias from cache, strategy routing or replay | Record conditions, use pinned parallel arms with counterbalanced order, evaluate correctness independently and require live evidence before making cost claims. |
| Native SQLite or packaged hook behavior varies by OS | Run package and concurrent-write checks across CI platforms. Keep platform support conditional until live behavior has been verified. |

## Verification

- Unit checks cover schemas, duplicate and ambiguous identities, ordering, interrupted sessions, source-aware aggregates, missing metrics, verifier math, pass-through, redaction/refusal and transformation invariants.
- Integration checks use temporary projects with spaces, Unicode and CRLF/LF. Cover stdin caps and invalid JSON, migration, repeated imports, concurrent writers, busy timeouts, permission and installation failures, retention, recovery and package installation/removal. Use synthetic secrets.
- Contract checks first encode documented examples with version provenance, then add sanitized real fixtures after authorization and collection. Live checks verify no output mutation in passive mode and test one supported rewrite under explicit opt-in.
- End-to-end and CI cover installation, event intake, database, report, export and removal using the packed entry point. Verify the deterministic lab before any paid run. See [phase acceptance](../PLANS.md) and [benchmark methodology](benchmarks.md).
