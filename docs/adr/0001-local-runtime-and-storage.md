# ADR 0001 — Node 24 and native SQLite

Status: Accepted in Phase 1.

AgentCore needs fast project-local reporting and concurrent small writes from shell-independent hook invocations. Native SQLite in Node 24 has the necessary operations and avoids npm native add-on distribution. JSONL would simplify append-only capture, but project/session queries, concurrent migration and consistent deduplication would require more application logic. A network service would add installation and privacy costs to the first integration.

Select the maintained Node 24 LTS line with `node:sqlite` at a minimum of v24.15.0. Use short transactions, WAL on local storage, integer schema revisions and bounded wait. Select an alternate backend only if tests expose an incompatibility or startup/locking cost outside the accepted budget. Keep SQLite behind the storage boundary so the adapter and event contracts stay independent.

The module is a release candidate on this line. CI at the minimum version and current 24.x on Windows, Linux and macOS is required before claiming platform support. The Windows probe in [PROGRESS.md](../../PROGRESS.md) demonstrated the core operations on 24.22.1. [Node 24 SQLite release history](https://nodejs.org/download/release/v24.15.0/docs/api/sqlite.html) · [SQLite WAL](https://sqlite.org/wal.html)
