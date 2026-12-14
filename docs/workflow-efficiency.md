# Workflow efficiency benchmark

The V10 source contracts and local MCP preflight commands are documented in [Managed benchmark preflights](managed-benchmarks.md).

## V8 paired audit

The approved plan `8bebac50384c916f56c8f9ddafc4bf4b55cca10f3d69bc47468786a950e3d177` and preflight `10f271fc872c43e746eaba79f9dde67d45b98d296d6cc9898ed0b3fe6b27c52c` remain the historical reference. Four trial traces, all eight audited deliveries, four candidate/passing-test fingerprints, four reassessments and six preflight recoveries were independently checked against the saved bytes. Neither live arm requested recovery. See [the individual readings and hashes](../PROGRESS.md#v8-live-managed-workflow-results).

| Pair, Progress minus Identity | MCP bytes |   Input | Cache reads | Input less cache reads | Output | Reasoning | Native commands | Seconds |
| ----------------------------- | --------: | ------: | ----------: | ---------------------: | -----: | --------: | --------------: | ------: |
| 1                             |       -10 |     +81 |     -11,904 |                +11,985 |    +40 |       +31 |              +1 |  -0.454 |
| 2                             |        -8 | -15,879 |     -15,744 |                   -135 |     -1 |       +19 |              +1 |  -0.260 |

Both pairs removed nine bytes from the successful reply itself. The other one-byte differences above come from different original serialized sizes in the two workspaces. Progress used 160,509 input tokens versus 176,307 for Identity, an observed difference of 8.96%. The cache-read difference accounts arithmetically for 15,744 of the 15,879 fewer reported input tokens in pair 2. Pair 1 used 11,985 more input tokens outside the reported cache-read subset. The plan fixed task, prompt, requested model and limits, while provider request context, cache behavior, native command histories and model output varied or could not be independently inspected. The figures do not identify a causal token effect, serving model or billed cost.

In `1-progress` and `2-progress`, native command `item_4` exited with status 1 and an `access-denied` category after the initial failed managed test arrived and before the successful managed test arrived. Each is a separate, blocked operation. The scoped trace does not retain command arguments, raw aggregated output or target paths for this cohort. The vault, an alternate native test, an equivalent artifact and an ordinary workspace command cannot be distinguished from that evidence. No successful recovery was recorded. **Exclusive use of compact output is unproven.** Future bounded events record only whether a command references the assigned vault or names a recognized test runner. These observations do not establish execution intent or successful access.

## Source preflight and admission gates

`npm run build` followed by `npm run benchmark:workflow-sources` runs the three real local commands and checks their outputs. Captures and representations stay in protected temporary locations; digest and size summaries are suitable for reporting. The comparator verifies exact expansion. Compiler and packaging evidence uses repository-owned files and runtime. These captures validate the sources offline. A command becomes a live treatment only after an independent failing base and passing reviewed reference, same-workspace managed delivery, original-recovery control and offline client/digest preflight on that task. Windows, Ubuntu and macOS measure their own output formats before admission.

| Workflow               | Task and baseline                                                                                                                                       | Compact candidate and recovery                                                                                                                                                                  | Independent acceptance and limits                                                                                                                                                                                                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Integration tests      | Start from the pinned V8 JSONL reader with its CRLF boundary defect. Run the real Vitest integration suite with the dot reporter as the wider workflow. | Encode only complete rows of recognized successful status markers. Preserve all diagnostics and failed runs. Retain the source and match digests on exact expansion.                            | The independent V8 acceptance and regression groups check the final candidate; the broader integration suite must also pass. The Vitest reporter is still an offline probe and needs its own managed transport and negative controls.                                                            |
| TypeScript compilation | Start from `8bbf8e4` and implement the bounded Windows ACL timeout handling. Run `tsc -p tsconfig.build.json --listEmittedFiles` after the patch.       | Extract only the repeated emitted-file prefix from successful, stderr-free compiler output. Preserve each path suffix and order; expand to the original path bytes inside the vault.            | A timeout/retry test must fail on the historical implementation and pass after the patch. Typecheck, emitted declarations and CLI entry point must pass. Compiler errors stay literal. Private absolute paths in the local capture require a reviewed disclosure boundary before live transport. |
| npm packaging          | Start from `88823bd` and repair the redundant prepack build in the packed CLI smoke. Use the real npm archive and inventory.                            | Encode only the repeated `dist/` prefix in verified JSON inventory path rows. Preserve record fields and unknown content. Recover the exact JSON text and verify the actual tarball separately. | The build counter must register one build, packed inventory and integrity must match, and installed CLI smoke must pass. npm error output stays literal. This source still needs its own managed transport and attested task directory.                                                          |

The first candidate benefits from broad test output, the second from repeated path prefixes and the third from repeated inventory fields. A useful result must include realistic success and failure output. Admit a source to the efficiency cohort only when it reduces median **whole-workflow** serialized MCP bytes by at least 10% offline, with no altered diagnostics and exact recovery for every accepted transformation. The source-probe byte reduction alone cannot clear that gate. The current runner supports the V8 route; the two new formats and wider integration-test workflow remain offline.

## Ten-pair design

Use four integration-test pairs, three compiler pairs and three packaging pairs. The predetermined sequence uses five starts per arm across the cohort and alternates within each workflow. `I–P` means Identity then Progress in independent workspaces.

| Pair | Workflow          | Order |
| ---- | ----------------- | ----- |
| 1    | Integration tests | I–P   |
| 2    | TypeScript        | P–I   |
| 3    | npm packaging     | I–P   |
| 4    | Integration tests | P–I   |
| 5    | TypeScript        | I–P   |
| 6    | npm packaging     | P–I   |
| 7    | Integration tests | I–P   |
| 8    | TypeScript        | P–I   |
| 9    | npm packaging     | I–P   |
| 10   | Integration tests | P–I   |

Pin Git revision, Node, npm, CLI, requested model, prompt, permission profile, timeout, inputs and verifier per workflow. Start every attempt from a new workspace, record all scheduled outcomes, and keep restarts outside the primary cohort. Track delivery, recovery, native commands, tool incidents, acceptance and regressions independently. Record input, cache reads, output, reasoning and elapsed time separately. Compare paired totals and paired distributions, keeping per-workflow values visible. A small pilot can screen feasibility. It cannot establish general equivalence or a token benefit without comparable quality and uncertainty bounds. The 20 prescribed turns are a maximum, not permission to launch them.

V8 reported 80,184–96,123 input and 609–649 output tokens per turn. Multiplying by 20 gives a planning reference of 1,603,680–1,922,460 input and 12,180–12,980 output tokens. This extrapolation does not price the cohort or bound usage, especially for larger workflows. Begin with one authorized matched pair only after admission checks, then validate the observed usage against the included allowance before extending. Keep purchased credit balance at zero, automatic reload off and quota visible before each launch.

The Codex CLI JSONL path projects outputs that it receives. App Server provides richer lifecycle and account interfaces. Codex `PostToolUse` can substitute blocking or stopping feedback, with different tool semantics from the managed MCP route; `updatedMCPToolOutput` is unsupported on this hook. Claude Code documents a synchronous shape-compatible `updatedToolOutput`, with exclusions. Validate its actual delivery separately before comparing agents. [Codex hooks](https://learn.chatgpt.com/docs/hooks#posttooluse) · [Codex App Server](https://learn.chatgpt.com/docs/app-server) · [Claude Code hooks](https://code.claude.com/docs/en/hooks#posttooluse-decision-control)
