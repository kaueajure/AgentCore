# Automatic local setup

With the local AgentCore tarball and Node.js 24.15 or newer in the 24.x line, run the Windows installer from this checkout:

```powershell
./scripts/install-windows.ps1 -Project "C:\path\to\project" -Dashboard
```

This installs AgentCore in a per-user directory, configures supported agents found on PATH, and optionally starts the local dashboard. To upgrade an existing local npm installation, pass that installation's directory with `-InstallDirectory`. The installer uses the local tarball and npm's runtime dependency resolution.

The same discovery and registration can run from an installed CLI:

```sh
npm exec -- agentcore setup --all --project PATH_TO_PROJECT --dashboard
```

- **Codex** registers a project-bound MCP server through `codex mcp add` and adds the session instruction to the active user `AGENTS.md` or `AGENTS.override.md`. Open a new session after installation. `setup --remove-codex` removes the matching server. Removing the last matching AgentCore server also clears the managed instruction. [Codex instructions](https://developers.openai.com/codex/guides/agents-md) · [Codex MCP configuration](https://developers.openai.com/codex/mcp)
- **Cursor** installs a user-scoped plugin under `~/.cursor/plugins/local/` with an always-applied rule and a project-bound MCP server. Reload Cursor to discover the plugin. The application must allow local plugin imports. The installer also registers the tool and always-applied rule directly in the selected project. `setup --remove-cursor` removes the matching files and registration. Keep machine-local configuration out of shared commits. [Cursor local plugins](https://docs.grok.com/build/agents-window/plugins#test-plugins-locally) · [Cursor rules](https://cursor.com/docs/context/rules)
- **Claude Code** can use the existing passive project hooks. Remove them with `agentcore uninstall`. Discovery skips agents without an installed executable. [Project installation](installation.md)

The installed instruction tells the agent to call `agentcore_summary` once before substantive work in each new session. The tool reads replay byte changes and recent session token metrics from its configured project. It omits session IDs, prompts, raw output and artifacts. The agent's tool approval and project trust settings still apply. The startup summary reads existing data. To capture new usage, use an existing observation hook or the Codex launcher.

Run `npm exec -- agentcore codex --project PATH_TO_PROJECT "your prompt"` to start a fresh Codex task and save its reported usage automatically. The CLI invocation starts the model and uses the active Codex account. Setup itself performs configuration and local discovery.
