# Local dashboard

Run the installed CLI from the project or pass its path explicitly.

```sh
npm exec -- agentcore dashboard --project PATH_TO_PROJECT
```

Open the printed loopback address and keep the CLI running. Press Ctrl+C to stop it. Use `--data-dir` to select the same override used when recording data, or `--port` to request a fixed local port.

- **Economia** displays the selected saved replay and its strategy, paired byte totals, verified outcomes and tool decisions. Use the run history to inspect earlier comparisons. Token savings require a matched live comparison. Cost differences appear only when both strategies have comparable costs and completed tasks for the paired set.
- **Sessões** shows source-reported input, output, cache reads and reasoning tokens from imported or observed sessions. Expand a session to see its cost provenance. Token counts in this view indicate consumption.

The dashboard reads the selected project database when a page loads. It serves metadata on `127.0.0.1`, with no external browser dependencies or application login. Access is intended for the machine's local users. Original artifact text stays behind the CLI recovery command.
