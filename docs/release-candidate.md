# AgentCore 0.1.0 release candidate

This page records the archived 0.1.0 candidate. For the current implementation, dependency audit and CI evidence, see [PROGRESS.md](../PROGRESS.md) and the [setup guide](setup.md).

The local archive is `artifacts/agentcore-toolkit-0.1.0.tgz`. Its SHA-256 is `f04189930b882222d00b8f7ceb7f70a45409e71ef7e93fdef074a849455bacb8`. It includes the CLI, declarations, Apache-2.0 license, changelog and security policy. The npm manifest remains private.

Review covered the import byte and time bounds, project-scoped persistence, discarded raw event content, settings ownership and the exact tarball inventory. The runtime dependencies Commander 15.1.0 and Zod 4.6.7 declare MIT licenses. A query to the npm bulk advisory endpoint using public package/version pairs found zero matching advisories among the 158 locked resolutions on 2026-12-12. This records the advisory check at that point in time. [npm audit protocol](https://docs.npmjs.com/cli/v11/commands/npm-audit/)

Local Windows verification includes typecheck, lint, format checking, 58 tests, native verification calibration and a tarball install in a disposable project. The matrix is configured for Windows, Linux and macOS. Hosted results, production integration validation and publication approval remain separate release gates. See [contributing](../CONTRIBUTING.md), [security](../SECURITY.md) and the [pilot evidence](../benchmarks/native/baseline-evidence.json).
