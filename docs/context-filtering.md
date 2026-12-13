# Context filtering

The progress filter runs in offline replay and in an opt-in experimental MCP tool that serves an approved capture. The Claude Code hook handler continues passive collection. The Codex treatment remains unavailable in the live experiment runner pending model delivery evidence. [Claude Code hooks](https://code.claude.com/docs/en/hooks#posttooluse-decision-control)

## Agent integration decision

| Approach | Compatibility and information risk | Cost and maintenance |
| --- | --- | --- |
| Rewrite a native result with `PostToolUse` | Codex 0.177.3 rejects `updatedMCPToolOutput` and uses feedback for blocking or stop responses. `additionalContext` is additive. Claude Code documents a shape-checked synchronous replacement for supported built-in and MCP tools. Cursor-linked Agents Window docs describe replacement for supported MCP results only. | A supported rewrite can shrink the immediate result but runs on the tool path and needs separate compatibility tests by agent, version and tool shape. [Pinned Codex hook source](https://github.com/openai/codex/blob/58a34cdec07973026e933ce8ee6d436df11d22b9/codex-rs/hooks/src/events/post_tool_use.rs) · [Cursor-linked hook contract](https://docs.grok.com/build/agents-window/hooks) |
| Return a bounded view through MCP | One explicitly approved result in either original or compact form. Native tool output keeps its existing path. Recovery uses the same source and tool interaction. | Adds a bounded local read and a potential recovery call. Actual token impact depends on agent use and must be measured. One documented transport serves multiple clients. [MCP tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) |
| Agent-specific execution adapters | A dedicated adapter can control what its own tool returns and retain structured metadata. It requires a separate execution and approval contract for each host. | Potentially broader coverage with higher latency, security review and long-term compatibility costs. Defer until the smaller MCP experiment provides evidence. |

## Experimental progress tool

Use one local stdio server invocation per experiment workspace. The paired pilot configures `--context-vault ABSOLUTE_DIRECTORY --context-result BASENAME --context-sha256 HEX --context-mode identity|progress`. Each vault is outside the workspace, bound to a digest of its canonical project root and pinned to an operator-approved capture digest. The Codex permission profile and the preflight access probe enforce the agent-side boundary. Local workspace capture mode remains available for protocol checks. Existing installations expose the summary tool alone. `agentcore_read_progress` requires the configured workspace root, defaults to the configured view and accepts `view: "original"` for recovery. It serves one pinned capture and accepts no paths to content from the caller.

An operator-reviewed UTF-8 JSON capture has `schemaVersion: 1`, `source`, `complete`, `exitCode`, `stdout` and `stderr`, with optional `durationMs` and `termination`. Use `source: "build-progress-v1"` only for build progress. Filtering requires a complete normal exit with code `0`, empty stderr and exact allowlisted stdout. Failed, incomplete, conflicting, other-source and protected results pass through. Missing, redirected, malformed, oversized-envelope or digest-mismatched captures produce an explicit tool error. Reconnection verifies the approval again. If MCP stays unavailable, the operator can recover the preserved capture outside the agent's workspace.

Approve the whole capture for the intended client. Its original fields can reach the agent when the filter passes the result through or the agent requests recovery. The capture envelope is limited to 256 KiB, and the filter keeps its smaller 64 KiB stdout eligibility limit.

Both modes return the same content shape. MCP `_meta` and a per-connection JSONL audit in each vault record the strategy, connection ID, sequence, capture and content digests, classification, decision, byte counts and filter time. Audit entries contain no raw result body. An audit write failure stops delivery. The audit records the prepared reply, while the Codex completion event records receipt by its client. See the [paired pilot procedure](live-benchmark.md#paired-progress-pilot).

## Capture a real command

From a built checkout, run `node scripts/capture-context.mjs PROJECT NEW_CAPTURE SOURCE TIMEOUT_MS -- ABSOLUTE_EXECUTABLE [ARGS]`. The capture directory must already exist, be outside the project and have owner-only permissions on Unix. Use a trusted executable and workflow. On Windows, invoke a native executable such as `node.exe` directly and pass the path to a script as a separate argument. The producer uses an argument array, pipes stdout and stderr separately, excludes arbitrary environment variables and writes a new private UTF-8 JSON artifact. Its console output contains status, byte counts and a digest. The operator reviews the full artifact and supplies that digest explicitly during preparation. The producer does not sanitize command output by discarding lines, and secrets printed by a command may be present in its private artifact.

The combined stream and serialized envelope each have a 256 KiB cap. Overflow or invalid UTF-8 rejects the capture. At timeout the producer terminates the direct child and closes its pipes. Independently spawned processes may outlive their parent, so use an operator-controlled workflow and clean up its children according to that workflow. A bounded partial result carries an incomplete status and is ineligible for transformation.

## Protected pilot storage

On Windows, preparation applies a protected DACL to the new plan root before it creates any capture copies, prompt or audit data. It grants inheritable access to the current user SID and Local System only. Preparation and execution validate ownership and ACL entries on the plan, vault, captures and existing audit files. The task-linked capture producer applies the same protection to its new output directory. Keep externally supplied fixtures in an operator-controlled directory. Place the pilot under a parent directory controlled by the operator. Privileged administrators can take ownership, and processes running as the operator retain local access. [Microsoft PowerShell ACL documentation](https://learn.microsoft.com/powershell/module/microsoft.powershell.security/set-acl?view=powershell-5.1)

Windows assigns the owner of a new filesystem object from the creating token independently of inherited DACL entries. The pilot checks the inherited DACL before assigning the operator as owner of a newly generated artifact whose owner matches the token default. It separately checks the resulting owner and DACL. Read-only checks on existing objects reject unexpected owners, explicit child permissions, redirected paths and reparse points. Diagnostics include a zero-based object index, stage and exception details without paths, account names or SIDs. In preparation the first entries are the root, vault root, plan and prompt, followed by each attempt's vault, capture, binding, workspace and initial candidate. [Windows object ownership](https://learn.microsoft.com/en-us/windows/win32/secauthz/owner-of-a-new-object)

The Codex sandbox is a separate boundary for commands executed by the agent. Preflight checks that the agent shell can write in the assigned workspace and is denied capture and audit reads, write opens, vault listing and vault file creation. The MCP server runs as the operator, reads only the pinned capture and offers controlled recovery. Unix pilot storage uses owner-only directory and file modes. Local ACL checks and sandbox probes cover different access paths.

## Compare the filter with identity

From a built checkout:

```sh
node dist/cli/bin.js benchmark run benchmarks/progress/manifest.json --json
node dist/cli/bin.js benchmark run benchmarks/progress/manifest.json --filter-progress --json
```

The first run uses pass-through. The second enables `progress-v1` for the tool-use IDs explicitly named by the fixture arm. A tool result qualifies when its exit code is zero, its UTF-8 size is at most 64 KiB and every line is one of the following exact strings:

```text
[progress] prepare
[progress] compile
[progress] bundle
[progress] finalize
```

The filter summarizes adjacent duplicates with the total number of occurrences in each run. It preserves the ordering of runs, the uniform line ending and the presence of a final newline. A change must save at least 24 bytes and 10% of the original. The file fixture checks that warnings with file and line references, failed commands, JSON, ANSI output and short output pass through intact. The exact allowlist also leaves source, test results, security messages and arbitrary text intact.

Each selected tool produces a versioned decision record with its classification, original and output bytes, measured reduction, elapsed filter time, reason and recovery ID when applicable. Applied summaries are classified as lossy. The replay separately verifies tool metadata, required diagnostic fragments and task artifacts. The byte counts and filter timings describe the fixture and carry no token or cost measurement.

## Retain and recover an approved original

```sh
node dist/cli/bin.js benchmark run benchmarks/progress/manifest.json --filter-progress --retain-originals --json
node dist/cli/bin.js artifact recover ARTIFACT_ID
```

Use the same `--project DIR` and `--data-dir DIR` that were selected for the run. The recovery command writes the original UTF-8 text to stdout with its original line endings. The database stores originals only for changed outputs on retention-enabled runs, after checking the whole original against the progress allowlist. Artifact IDs are opaque and scoped to the owning project. Reports contain the ID and decision metadata.

Retention lasts seven days, with a 2 MiB budget per project and a 64 KiB limit for an original. Recovery rejects expired originals. Benchmark writes remove expired rows. Historical decisions retain the original artifact ID as a record of the run. The protected local SQLite directory is the access boundary, and ordinary row deletion provides logical removal. See [security and privacy](../SECURITY.md).

If a requested original cannot be stored, the write rolls back and the benchmark retries as pass-through. A saved report marks the recovery policy unavailable and records the reason for each eligible tool.
