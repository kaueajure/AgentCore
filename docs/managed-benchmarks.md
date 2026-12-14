# V10 managed benchmark preflights

The three routes use the same stdio MCP server, fixed command dispatch, workspace-bound vault, process limits, audit receipts and recovery authorization. The client can request a test or recover an eligible original by run ID. It cannot choose a command, path, reporter, candidate file or package. The operator supplies the trusted template and native Codex CLI. Each command receives a new sandbox working directory and a snapshot of the single candidate file. Keep the template outside any agent-editable directory.

The Vitest-only live-pair preparation and authorization procedure are documented in [V10.1 Vitest live pair](vitest-live-pair.md).

## Local execution

Run from the repository after installing the locked dependencies. The npm preflight copies the existing build, so rebuild after source changes. These commands invoke the local Codex sandbox and a separate MCP protocol client.

```sh
npm ci --no-audit --no-fund
npm run build
npm run benchmark:managed -- vitest-dot-v5
npm run benchmark:managed -- typescript-emits-v1
npm run benchmark:managed -- npm-pack-inventory-v1
```

Each preflight checks the broken candidate and runs the corrected reference in identity and compact mode. It verifies client response bytes, audit receipts, workspace binding, candidate identity, rejected commands and unknown run IDs. For MCP recovery it also verifies that changing the vaulted original causes recovery to fail. Copy the generated absolute receipt path and run ID to recover an exact original as the operator.

```sh
node scripts/check-managed-benchmark.mjs recover ABSOLUTE_PREFLIGHT_RECEIPT RUN_ID
```

The recovery command verifies protected storage access on Windows, the workspace binding and the recorded SHA-256 before writing the exact capture JSON. Keep the receipts and vault private. Each capture retains stdout and stderr as UTF-8 strings with their original line endings.

| Source        | Broken candidate and reference                                                                  | Contract and verification                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vitest 5.1.2  | Historical CRLF decoder from `09c04bb` and the corrected tracked source                         | Real Vitest runs three pinned test files. Only whole, recognized ANSI success rows are represented as counts. The reporter summary must agree with the success marker count. Individual names and statuses remain in a separate digest-bound artifact. A standalone sandbox check exercises the CRLF behavior and a control before the MCP run. Failure output is preserved.                                                                                                                                                                                  |
| TypeScript    | The production build config with declaration emission disabled and the corrected tracked config | The operator verifies that every recorded emitted path exists, the CLI is emitted and the public declaration exists in the reference. The baseline compiler exits successfully while failing that acceptance criterion. The compact view preserves the ordered suffixes and delimiters. The identity view uses `@emit/` and `@workspace` in place of the staging root. Compiler diagnostics remain literal apart from these path substitutions. MCP denies access to the absolute-path original. The operator can reconstruct and retrieve it from the vault. |
| npm packaging | The production manifest restricted to `dist/cli` and the corrected tracked manifest             | The managed command runs `npm pack --json` with lifecycle scripts disabled, installs the exact archive with local dependency tarballs in a clean consumer and executes the installed CLI and runtime import. The archive and its SHA-512 integrity are checked against npm's inventory. Only whole eligible `dist/` path fields get the prefix substitution. The receipt binds the archive and smoke evidence to the capture.                                                                                                                                 |

Missing source evidence disables compaction. Compiler diagnostics and nonempty stderr also prevent compaction. Vitest preserves all stdout outside verified success rows. Infrastructure errors and denied recovery requests appear as bounded incidents. The byte counts describe the contents of the serialized MCP text, excluding framing, receipts and secondary artifacts. They provide no token, billing or quality comparison across model runs.

## Local evidence

The Windows preflights used Node 24.22.1 and Codex CLI 0.177.1. The recorded reference Vitest capture was 2,027 bytes and the MCP text was 1,385 bytes, a 31.7% reduction. The TypeScript capture was 14,428 bytes, its privacy-preserving identity view was 4,738 bytes and its compact MCP text was 3,060 bytes. Compression alone reduced the TypeScript identity view by 35.4%. Run IDs and the original, delivered and artifact digests are recorded in the protected preflight receipts.

The npm reference capture was 15,070 bytes and the MCP text was 14,644 bytes, a 2.8% reduction. The corrected archives matched across the two local modes, and the operator verifier recomputed SHA-512 from the retained tarball. The broken archive installed but failed its installed CLI and import checks. The corrected archive passed both.

The protected vault and sandbox canaries establish the observed denials for these local process configurations. They give no general guarantee that a future agent cannot obtain equivalent information through another authorized tool. A model-delivery trace and equivalent matched attempts require their own approved plan. The local preflight has no model invocation step.

The MCP entry point used by the preflight is `scripts/managed-benchmark.mjs`. Its arguments are the canonical absolute preflight root, workspace, vault, operator template and Codex executable, followed by the source ID and `identity` or `compact`. Bind the vault to that workspace with its canonical path digest in `project.sha256` and apply the pilot ACL before starting the server. Keep the operator template and vault out of the agent workspace. The existing Node test workflow and historical plans retain their original route.
