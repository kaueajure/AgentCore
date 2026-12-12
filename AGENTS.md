# AgentCore

AgentCore is a local toolkit for measuring and evaluating coding-agent efficiency per correctly completed task.

- Current phase and evidence live in [PROGRESS.md](PROGRESS.md). Use [PLANS.md](PLANS.md) for phase gates and [the MVP specification](docs/mvp.md) for contracts and module boundaries.
- Write code, CLI messages, commits and main public documentation in English. Discuss project work with the maintainer in Brazilian Portuguese.
- Keep provider payloads in adapters. Validate external data, minimize persisted content, parameterize SQL and keep process arguments separate from commands.
- Use public documented integrations, synthetic fixtures and isolated temporary projects. Never inspect provider credentials or use personal settings for tests. Obtain approval before paid runs, global installation or publication.
- Run `npm ci`, `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test`, `npm run build` and `npm run test:package`. Record fixture, platform, real integration and experiment evidence separately.
- See [integration research](docs/integrations.md), [ecosystem research](docs/ecosystem.md), [security](SECURITY.md) and [benchmark methodology](docs/benchmarks.md).
