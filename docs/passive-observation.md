# Passive observation

This milestone reads documented local Claude Code hook payloads and reports the recorded observations. It stores no raw prompt, transcript, tool result, tool argument or command content. The model-facing tool result is unchanged. The installer and retention commands belong to a later phase.

The hook and structured result contracts were checked against the official rolling documentation on 2026-12-12. See [platform capabilities](integrations.md) for verification status.

## Test in a disposable project

Build AgentCore and obtain the absolute paths to the Node executable, `dist/cli/bin.js` and a temporary project. Use the exec-form command hook in that project's `.claude/settings.local.json`. The file below has one hook and optional isolated database directory for an offline test. Replace the paths before use. JSON Windows paths need escaped backslashes or forward slashes.

```json
{
  "hooks": {
    "SessionStart": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "/absolute/path/to/node",
            "args": [
              "/absolute/path/to/AgentCore/dist/cli/bin.js",
              "hook",
              "claude-code",
              "--project",
              "/absolute/path/to/temporary-project",
              "--data-dir",
              "/absolute/path/to/private-test-storage"
            ],
            "async": true,
            "timeout": 5
          }
        ]
      }
    ]
  }
}
```

Use the same handler structure under `SessionEnd`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PreCompact` and `PostCompact` for the other supported events. With a real Claude installation, verify that the chosen version supports exec-form hooks in project-local settings before use. The offline package check invokes the configured executable and argument vector directly. [Claude Code hooks](https://code.claude.com/docs/en/hooks) · [Claude Code settings](https://code.claude.com/docs/en/settings)

Run a report from the selected project or pass `--project PATH`. If a hook uses `--data-dir PATH`, pass it to the reporting and import commands too. Reports default to the 50 most recently observed or imported sessions. Use `--limit` up to 500, `--session` to select a session or `--json` for the versioned report. An empty report creates no database.

```sh
node /absolute/path/to/AgentCore/dist/cli/bin.js report --json
```

## Import a result you already have

Send one Claude Code `--output-format json` result to `agentcore import-usage` via stdin. The import does not run Claude or read any transcript. Explicitly select the project that owns the result. Provide only results authorized for local processing. The provider's result can contain sensitive text and remains the operator's responsibility if saved separately. [Headless structured output](https://code.claude.com/docs/en/headless) · [Result fields](https://code.claude.com/docs/en/agent-sdk/typescript)

From a POSIX shell or Windows Command Prompt in the project where the package is installed:

```sh
npm exec -- agentcore import-usage < approved-result.json
```

The import keeps session-wide input, output, cache read, cache creation and provider-estimated USD. It rounds estimates to whole USD micros. Re-importing identical totals is a no-op. A different total requires `--replace` and replaces the entire snapshot. Resumed Claude runs can report cumulative conversation usage. Use a fresh conversation per task when comparing usage. Billing is always unavailable in this milestone.

## Interpret a report

- Hook counts are recorded deliveries. Tool deliveries can be deduplicated by session, tool-use ID and phase. Session and compaction hooks lack occurrence IDs in the supported payloads, so repeated observations are counted as deliveries.
- An end delivery establishes that an end was observed at least once. `end-unobserved` covers interrupted, active and partially observed sessions. Async hooks may arrive out of order. Receipt timestamps describe collector observations. A usage-only session has no hook receipt timestamps.
- Tools are grouped by provider tool-use ID. A success and a failure for the same ID produce a conflict. Calls with no terminal event are incomplete. A terminal without a start is reported separately. Built-in categories are allowlisted and MCP names are grouped.
- Duration is the sum of documented terminal `duration_ms` values without conflicting terminals. Output size is the UTF-8 byte size of plain string responses on observed successes. Structured output has no size value in this report. Coverage describes recorded calls, and bytes carry no token or cost implication.
- Hook input and usage imports are limited to one MiB. A hook waits up to two seconds for stdin, and usage import waits up to ten. Hook collection errors use a sanitized diagnostic on stderr and an exit status of zero. SQLite uses a 350 ms busy timeout, with bounded retries during initial migration.

## Locate test data

AgentCore stores one named-by-hash SQLite database per canonical project root under the local app directory. The defaults are `%LOCALAPPDATA%/AgentCore` on Windows, `~/Library/Application Support/AgentCore` on macOS, and `$XDG_DATA_HOME/agentcore` or `~/.local/share/agentcore` on Linux. Use a local filesystem and a private directory. The report exposes the hash as `projectId`. To remove disposable tests, close the hook processes and discard the temporary project and its dedicated data directory.
