# Contributing to AgentCore

Discuss the intended behavior and platform scope in the proposed change. Keep integration-specific payloads at the adapter boundary. Use synthetic fixtures and disposable projects for tests.

```sh
npm ci --no-audit --no-fund
npm run typecheck
npm run lint
npm run format:check
npm test
npm run test:native
npm run build
npm run test:package
```

Include reproducible checks for changed behavior. Identify whether each result comes from a fixture, a local executable, a hosted runner, a live provider session, or a task experiment. Review the [security policy](SECURITY.md) before working with provider output or benchmark inputs.
