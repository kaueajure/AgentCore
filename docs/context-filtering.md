# Context filtering

The progress filter runs in offline replay and in an opt-in experimental MCP tool that serves an approved capture. The Claude Code hook handler continues passive collection. The Codex treatment remains unavailable in the live experiment runner pending model delivery evidence. [Claude Code hooks](https://code.claude.com/docs/en/hooks#posttooluse-decision-control)

## Agent integration decision

| Approach | Compatibility and information risk | Cost and maintenance |
| --- | --- | --- |
| Rewrite a native result with `PostToolUse` | Codex 0.177.3 rejects `updatedMCPToolOutput` and uses feedback for blocking or stop responses. `additionalContext` is additive. Claude Code documents a shape-checked synchronous replacement for supported built-in and MCP tools. Cursor-linked Agents Window docs describe replacement for supported MCP results only. | A supported rewrite can shrink the immediate result but runs on the tool path and needs separate compatibility tests by agent, version and tool shape. [Pinned Codex hook source](https://github.com/openai/codex/blob/58a34cdec07973026e933ce8ee6d436df11d22b9/codex-rs/hooks/src/events/post_tool_use.rs) · [Cursor-linked hook contract](https://docs.grok.com/build/agents-window/hooks) |
| Return a bounded view through MCP | One explicitly approved result in either original or compact form. Native tool output keeps its existing path. Recovery uses the same source and tool interaction. | Adds a bounded local read and a potential recovery call. Actual token impact depends on agent use and must be measured. One documented transport serves multiple clients. [MCP tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) |
| Agent-specific execution adapters | A dedicated adapter can control what its own tool returns and retain structured metadata. It requires a separate execution and approval contract for each host. | Potentially broader coverage with higher latency, security review and long-term compatibility costs. Defer until the smaller MCP experiment provides evidence. |

## Experimental progress tool

Use a separate local stdio server invocation for each experiment workspace. The `mcp` command accepts `--context-result FILE`, optional `--context-sha256 HEX` and `--context-mode identity|progress`. Existing installations expose the summary tool alone. The tool `agentcore_read_progress` requires `projectRoot` to match the configured workspace. Its optional `view: "original"` returns the pinned original. `identity` is the default. Neither mode executes tools, accepts arbitrary filenames from the caller or changes the approved file.

An operator-reviewed UTF-8 JSON capture has `schemaVersion: 1`, `source`, `complete`, `exitCode`, `stdout` and `stderr`. Use `source: "build-progress-v1"` for approved build progress. Filtering requires `complete: true`, exit code `0`, empty stderr and the existing exact stdout allowlist. Failed, incomplete, conflicting, other-source and protected results pass through. Missing, redirected, malformed, oversized-envelope or digest-mismatched captures produce an explicit error and leave the original intact for local review. If MCP disconnects, read the reviewed file directly. The reader pins a bounded snapshot per connection and disallows path redirects. The benchmark plan pins its SHA-256 across reconnects.

Approve the whole capture for the intended client. Its original fields can reach the agent when the filter passes the result through or the agent requests recovery. The capture envelope is limited to 256 KiB, and the filter keeps its smaller 64 KiB stdout eligibility limit.

Both modes return the same content shape. MCP `_meta` records the strategy, connection ID, sequence, capture digest, decision, stdout and serialized content byte counts, and filter time. This evidence is available at the protocol boundary. The existing live experiment summary records no treatment result until actual model delivery is established. See the [paired pilot procedure](live-benchmark.md#paired-progress-pilot).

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
