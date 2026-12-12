# Automatic local setup

With Node.js 24.15 or newer in the 24.x line, build a fresh local tarball and run the Windows installer from this checkout:

```powershell
npm ci
New-Item -ItemType Directory -Path artifacts -Force
npm pack --pack-destination artifacts
./scripts/install-windows.ps1 -Project "C:\path\to\project" -Dashboard
```

This installs AgentCore in a per-user directory, configures supported agents found on PATH, and optionally starts the local dashboard. To upgrade an existing local npm installation, pass that installation's directory with `-InstallDirectory`. The installer uses the local tarball and npm's runtime dependency resolution.

The same discovery and registration can run from an installed CLI:

```sh
npm exec -- agentcore setup --all --project PATH_TO_PROJECT --dashboard
```

- **Codex** adds an MCP table to the selected project's `.codex/config.toml`. Codex loads project configuration for trusted workspaces. Open a new session after setup. `setup --remove-codex` removes the matching table. [Codex project configuration](https://developers.openai.com/codex/mcp)
- **Cursor** merges an MCP server into the selected project's `.cursor/mcp.json`. Reload the workspace to load the new configuration. `setup --remove-cursor` removes the matching entry. [Cursor MCP configuration](https://cursor.com/docs/context/mcp)
- **Claude Code** can use the existing passive project hooks. Remove them with `agentcore uninstall`. Discovery skips agents without an installed executable. [Project installation](installation.md)

Codex and Cursor use one managed project instruction in `AGENTS.md`. If there is an active Codex `AGENTS.override.md`, Codex reads the copy there instead. Removing the last project integration removes the managed text. Keep the machine-local configuration files out of shared commits. Agent discovery searches absolute PATH entries for native executables and Windows shims. [Codex instructions](https://developers.openai.com/codex/guides/agents-md) · [Cursor rules](https://cursor.com/docs/context/rules)

The instruction requests one `agentcore_summary` call at session start. The tool requires the absolute root of the current workspace as `projectRoot` and checks it before opening the configured database. It reads stored replay byte changes and recent token usage, omitting session IDs, prompts, raw output and artifacts. Agent trust and tool approvals still apply. To capture new usage, use an observation hook or the Codex launcher.

For projects set up with an earlier version, rerun `setup` for each project with the same installed CLI path and data directory. Setup removes matching legacy global registrations and the managed global Codex instruction. Entries with local edits are preserved for review. A legacy Codex entry can only be cleaned when the Codex CLI is available. The current MCP server rejects requests with a missing or mismatched project root, including requests from stale global registrations.

Run `npm exec -- agentcore codex --project PATH_TO_PROJECT "your prompt"` to start a fresh Codex task and save its reported usage automatically. The CLI invocation starts the model and uses the active Codex account. Setup itself performs configuration and local discovery.
