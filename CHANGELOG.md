# Changelog

## Unreleased — Codex experiments

- Project-scoped live experiment records, native task preparation, verified isolation and explicit model-run authorization.
- Independent candidate verification and experiment history in the existing dashboard. The Codex transformation arm remains unavailable pending validation on a real model.

## Unreleased — Stabilization

- Normalize repository text to LF on all checkouts.
- Scope Codex and Cursor configuration and summary requests to one project, with cleanup for matching legacy global entries.
- Detect native executables and Windows batch shims and report malformed or oversized Codex JSONL as an incomplete run.

## 0.3.1 — Session instructions

- Automatic session-start instruction in the Codex user configuration.
- Cursor user plugin and project rule that ask the agent to consult the read-only summary at session start.

## 0.3.0 — Local agent setup

- One-step Windows installation and discovery of supported local agents.
- Read-only project MCP metrics for Codex and Cursor.
- Codex launcher with automatic usage import.

## 0.2.0 — Local dashboard

- Read-only browser dashboard for replay comparisons, tool-output decisions and imported sessions.
- Benchmark and session history with project-scoped SQLite reads.

## 0.1.0 — Release candidate

- Local project-scoped SQLite observations and reports.
- Reversible Claude Code hook installation, read-only diagnostics and separate data maintenance.
- Bounded Codex exec JSONL import of session usage metadata.
- Offline replay benchmarks and checksum-pinned native task calibration.
- Opt-in progress filtering and scoped original recovery in replay.
