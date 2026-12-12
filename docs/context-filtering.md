# Context filtering

The progress filter runs in offline replay. The Claude Code hook handler continues passive collection. Live output replacement requires a version-pinned check of the adapter's documented synchronous `PostToolUse` response and the tool's output shape. [Claude Code hooks](https://code.claude.com/docs/en/hooks#posttooluse-decision-control)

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
