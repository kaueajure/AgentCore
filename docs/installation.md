# Project installation

Run AgentCore from the repository root or select it with `--project DIR`. The installer scopes changes to that directory's `.claude/settings.local.json`. Use the same project and `--data-dir DIR` with later commands if you choose a custom data directory. Claude Code's project discovery in subdirectories and worktrees depends on the installed version and configuration. [Claude Code settings](https://code.claude.com/docs/en/settings)

```sh
node dist/cli/bin.js init
node dist/cli/bin.js status --json
node dist/cli/bin.js doctor
node dist/cli/bin.js uninstall
```

For a local npm installation, replace `node dist/cli/bin.js` with `npm exec -- agentcore`. Restart the Claude Code session after changing hook settings. Its exec-form command hooks receive the absolute Node executable and discrete arguments. Keep the local settings file out of source control if your project does not already ignore it. [Claude Code hooks](https://code.claude.com/docs/en/hooks)

## Ownership and recovery

- `init` adds one separate asynchronous group for each supported event. Repeating it checks the recorded groups and leaves the settings bytes intact. The installer preserves existing hook groups and unrelated JSON settings. Merges can change formatting.
- The installation record stores hook ownership and before/after fingerprints in the protected local data directory. Only structurally empty settings are eligible for a byte-for-byte backup. Settings with values stay in the project file, and uninstall reverses the owned groups structurally. An unchanged settings file created by AgentCore is removed on uninstall.
- Uninstall preserves unrelated edits. If a managed group differs from the ownership record, uninstall reports a conflict and leaves the file for review. Restore the matching owned group or review it manually before retrying. Keep the original data directory until uninstall finishes.
- The installer rejects redirected files and directories, malformed or ambiguous JSON, and an existing installation lock. A private journal precedes the atomic settings replacement. Replacement preserves POSIX mode bits. On Windows, the new file inherits the directory's access rules. After an interrupted write, retry `init` or `uninstall` according to `doctor`. If an interrupted installer left a lock, use the PID in the project-local `.claude/.agentcore-install.lock` to confirm the installer has stopped before clearing the lock manually. Avoid concurrent edits in Claude Code or an editor while the installer is writing the file.

`status` prints the observed installation, lock, runtime path, local hook policy and database state. `doctor` reads those files without editing them or starting Claude Code. It also checks executable presence on PATH. A local installation check and a live Claude session check are separate results.

## Data maintenance

```sh
node dist/cli/bin.js prune --json
node dist/cli/bin.js purge --yes --json
```

`prune` removes observations, imported snapshots and benchmark runs at least 30 days old. It also removes expired seven-day originals and backups. `purge --yes` removes all recorded data and the settings backup from the selected project. Both leave ownership records and installed hooks available for uninstall. Uninstall retains the project's observation and evaluation data. If you want the data to remain empty, stop the source of hook events before purging. Deletion is logical removal from SQLite. [Security and privacy](../SECURITY.md)
