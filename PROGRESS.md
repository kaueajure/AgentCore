# Progress

## Validation Acceleration Sprint

- [Hosted CI reference](https://github.com/kaueajure/AgentCore/actions/runs/49158703983) passed all six Windows, Ubuntu and macOS jobs for `88823bdac992ce6828fc621a92d0b2e66a1feb69`, using Node 24.15.0 and 24.x on each OS. On Windows 24.x the context suite took 27 seconds and the installed-package smoke took 17 seconds, including its redundant prepack build. The local sprint patch shares one prepack build across the context test and package smoke, retains the isolated installation and CLI checks, and adds the hosted Git diff check. The revised workflow still needs a hosted run.
- Added `npm run validate:quick` for deterministic checks and `npm run validate:full` for clean install and the installed tarball smoke. The routine context suite now prepares `progress-v2` and checks the compact reply, exact original recovery and server audit digests against the client response. Legacy strategy coverage remains in the automated suites.
- The full local lane passed on Windows x64 with Node 24.22.1 and npm 11.19.1 in 135.5 seconds using the existing npm cache in offline mode. Typecheck, ESLint, Prettier, native calibration, one build, context, Git diff and installed CLI smoke passed. Vitest passed 112 tests with one platform skip. Both native tasks rejected their initial acceptance cases and passed acceptance and regression with their reference solutions.
- The existing `progress-v2` preflight on Windows x64, Node 24.22.1 and Codex CLI 0.177.3 remains bound to plan `2c2339513ebd582eec8f5099e6cd479a2d81feeed36d3c6bee51146223fc32dd` and approved fixture `ef98d687669ad91703d0334528de7800329c5261431048fa1a294c7e82de1aac`. The prompt, initial candidates, four capture copies and all pinned receipt conditions matched. Both Progress workspaces delivered 211 bytes, both Identity workspaces delivered 319 bytes, and all four recovered the 319-byte original. The `sqlite-rollback` plan requests `gpt-6.2-sol` and remains unstarted in order `1-progress`, `1-identity`, `2-identity`, `2-progress`. The live semantic verdict, usage and billing are unavailable.
- The historical V5 plan `7590f760bdd7ff16ac351adc47a33f6becefa22180881fc2a96314a4591ed373` retains four passing independent verdicts. Both Progress trials recovered the original before answering. Their compact-only criterion was unmet, and on those trials the extra recovery made total MCP content 557 bytes versus 319 for Identity. This gives delivery and recovery evidence. Interpretation without recovery and any causal token effect remain undetermined.
- For the Real Workflow Pilot, the task-linked native verifier capture `87de8429ac0e09bcaf2d6f4bc6cc6019a2202b6f162cd518d30b9932c3cd8edd` records the expected SQLite acceptance failure and passing regression. These diagnostics stay literal. The task-linked live comparison remains blocked pending a safe, eligible output from the task itself.

| Local source probe on Windows x64, Node 24.22.1 | Capture SHA-256                                                    | Observed stdout / stderr | Result                                                      |
| ----------------------------------------------- | ------------------------------------------------------------------ | ------------------------ | ----------------------------------------------------------- |
| TypeScript `tsc --noEmit`                       | `2dd1418007eb8dd5489c5791e55e0bfd6e8ba1edbbfac188594086cf47ed12fc` | 0 / 0 bytes              | Complete, exit 0, pass-through                              |
| Vitest verbose semantic suite                   | `069cf4351ec4931810bf58be02f86e623a30cb2d1d426cbfb90ebfb8688d873f` | 2,387 / 0 bytes          | Complete, exit 0, 17 distinct non-empty lines, pass-through |

The bounded capture tool retained both probes outside the repository with restricted permissions. The pending model experiment uses the existing counterbalanced plan to compare semantic interpretation, recovery, MCP delivery and the independent task verdict. The runner keeps provider input, cache-read, output and reasoning counters when reported, alongside MCP bytes and calls, processing time, end-to-end duration and errors. Provider request contents and billed cost are unavailable. An efficiency claim still requires equivalent task-linked trials.

## V5.1.1 Windows CI and forensic coverage

- [Reference CI](https://github.com/kaueajure/AgentCore/actions/runs/49151250216) tested `696ca8c`. Windows Node 24.15.0 and both Ubuntu and macOS slots passed. Windows Node 24.x failed at `test:context` at the runner-state guard. The old test reused an exited process PID across several fixtures. The failure message does not identify PID reuse as opposed to an unknown OS probe result.
- Recovery fixtures now inject ended states for synthetic process identities. Separate tests still exercise real occupied runner and child PIDs and the production guard still rejects occupied, unknown and inconsistent states.
- The forensic collector records safe public updates, checklist items and tool state. It reports unsupported events separately from dropped evidence, protocol failures and transports that terminate early. `projection-complete` describes the allowlisted projection only. Tests exercise malformed streams, redaction, trace tampering, truncation, mismatched scopes and the limits of the unchanged Progress encoding.
- The old V5.1 plan, fixture, prompt and history were preserved. The changed runner and compiled digests required a fresh preflight. The new offline plan digest `2c2339513ebd582eec8f5099e6cd479a2d81feeed36d3c6bee51146223fc32dd` retains the fixture and prompt hashes, verifier and task-suite hashes, timeout and attempt order. Preflight passed in all four workspaces with Codex CLI 0.177.3. No attempt started.
- Local Windows checks passed clean install, typecheck, lint, formatting, build, native calibration, package smoke and `git diff --check`. Vitest passed 112 tests and skipped one platform-specific test. Context tests passed on Node 24.15.0, 24.22.1 and 24.23.0. The new preflight receipt still matched the compiled build after the package smoke.
- The patched tree requires a separate hosted run for acceptance. No model turn or new credit use is authorized by this maintenance work.

## V5.1 forensic instrumentation and explicit-count pilot

- The historical audit matched the two compact deliveries and subsequent original-view requests. Intermediate public messages and raw error events were unavailable, so the cause of recovery and any duplicate incidents remain unknown. Those records were left intact. [Historical forensic report](docs/semantic-pilot-forensics.md)
- Added opt-in `--semantic-v2` with explicit run totals, chronological privacy-filtered client evidence, timestamped MCP audit metadata, a scoped digest chain and independent delivery, semantics, compact-only, recovery, task and eligibility indicators. The new incident counter merges observations only when an explicit call or incident identity links them. Legacy replay and historical counts retain their original semantics.
- On the approved fixture, serialized MCP content measured 319 bytes for Identity, 238 for `progress-v1`, 247 for the tested `total_occurrences=N` spelling and 211 for `progress-v2` with `total=N`. The local original-view result remained 319 bytes with the same digest. These measurements describe MCP content.
- The second plan used the previously approved synthetic fixture `ef98d687669ad91703d0334528de7800329c5261431048fa1a294c7e82de1aac`, four planned attempts of `sqlite-rollback`, requested model `gpt-6.2-sol` and 180 seconds per attempt. Final plan SHA-256 `72e825fae9dd338a75486606c2857e8931cebb4f80e8d71e65e7f69fc0e9ba43`. The order is `1-progress`, `1-identity`, `2-identity`, `2-progress`. Preflight passed in all four Windows workspaces using Codex CLI 0.177.3. The catalog listed the requested model. No model turns began.
- Windows local validation passed clean install, typecheck, lint, formatting, build, native verifier calibration, context suite with Codex CLI 0.177.3, installed package smoke and `git diff --check`. Vitest reported 107 passing tests and one platform skip. The updated CLI read all four historical verdicts and their unchanged legacy error counts.
- The six hosted jobs passed on reference commit `2ec1b64`. The modified working tree awaits its own hosted run. [Reference CI](https://github.com/kaueajure/AgentCore/actions/runs/49148609970)

## V5 live MCP Semantic Pilot

- On 2026-12-13, the operator separately authorized four live attempts on the checked plan `7590f760bdd7ff16ac351adc47a33f6becefa22180881fc2a96314a4591ed373` using included usage and confirmed automatic reload was disabled. The read-only account checks before each launch and after the final attempt reported zero purchased credits. The primary and secondary usage windows read 48%/43% before the first launch and 68%/46% at the final check. These are account snapshots, with no attribution to a specific attempt.
- Ran `run-context-pilot.mjs run … --authorize-live` once per attempt in the recorded order with Codex CLI 0.177.3 and requested model `gpt-6.2-sol`. The terminal JSONL did not independently identify a served model. Each `solution.mjs` was reviewed, its digest was matched to the terminal record, and `run-context-pilot.mjs verify … --reviewed-candidate` ran the pinned native acceptance and regression checks. All four attempts completed and qualified as evidence. All four produced the same candidate digest `e93f44b10900f0caeec1fbe29e87f14ac1a365a6cb0bd5daf69a5d7b90f7efd9` and passed both independent checks. No attempt was retried or discarded.

| Attempt | Result ID | Wall time (s) | Input tokens | Cache-read tokens | Output tokens | MCP calls | Original recoveries | Recorded errors | Verifier |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 1-identity | `5c692429-15ac-4eac-bce7-41f14ae7945d` | 51.415 | 126916 | 120064 | 1198 | 1 | 0 | 2 | 2/2 |
| 1-progress | `ec2d16d6-b4a0-473e-8483-aa710a0a2110` | 49.762 | 111088 | 98944 | 1040 | 2 | 1 | 2 | 2/2 |
| 2-progress | `d8e61956-a0d8-4ce7-a906-c259cfcfd7ed` | 58.074 | 127488 | 113920 | 1228 | 2 | 1 | 2 | 2/2 |
| 2-identity | `c703cf11-ca41-4d14-8389-be44053fb808` | 60.917 | 126844 | 114944 | 1183 | 1 | 0 | 2 | 2/2 |

- Terminal Codex JSONL supplied usage and tool observations. The runner measured wall time. Per-connection MCP audits supplied byte counts and content digests. All six live tool responses matched their client-observed digests. The runner's error count was two per attempt and all Codex processes exited with code zero.
- All four final responses gave the correct phase counts of 2 prepare, 5 compile, 3 bundle and 1 finalize. Both Progress attempts received the 238-byte compact reply, then requested and received the same exact 319-byte original as Identity, for 557 MCP content bytes per Progress attempt. The recovered digest matched preflight and the client. The compact-only criterion was unmet in both repetitions, leaving interpretation without recovery undetermined.
- The result supports live MCP delivery, exact recovery and correct behavior with recovery on this fixture. The provider request body, billed cost and efficiency evidence remain unavailable. The Real Workflow Pilot remains separate and blocked. [Protocol](docs/live-benchmark.md#paired-progress-pilot)

## V5 Semantic Pilot preflight

- Confirmed [GitHub Actions run 49134321451](https://github.com/kaueajure/AgentCore/actions/runs/49134321451) passed all six combinations for `220410116ce8cc8dd092391ffaca0334104c130c`. The local audit started on clean `main`. The existing preparation, audit, recovery and verification contracts covered this stage without an implementation change.
- The operator approved the exact synthetic fixture with SHA-256 `ef98d687669ad91703d0334528de7800329c5261431048fa1a294c7e82de1aac` for local preparation and preflight. The new plan used `prepare-context-pilot.mjs --semantic sqlite-rollback … gpt-6.2-sol 2 seed-1` and pinned a 180-second timeout. Its digest is `7590f760bdd7ff16ac351adc47a33f6becefa22180881fc2a96314a4591ed373`. Its order is `1-identity`, `1-progress`, `2-progress`, `2-identity`.
- `npm run build`, `npm run test:native` and `run-context-pilot.mjs preflight` passed on Windows, Node 24.22.1 and Codex CLI 0.177.3. All four workspaces and vaults passed identity binding, initial task and digest checks, MCP catalog and audit checks, exact recovery, workspace writes and protected read, write, listing and creation denial. Both Identity attempts returned 319 bytes locally and both Progress attempts returned 238 bytes. Recovery returned 319 bytes in all four preflight checks. These counts describe stdio payloads.
- The disposable `npm run test:context -- <absolute-codex-path>` suite separately passed with Codex CLI 0.177.3 and its own four scratch workspaces.
- A clean install, typecheck, lint, format check, build, package smoke and `git diff --check` passed. Vitest passed 100 tests with one platform skip.
- The read-only Codex catalog listed `gpt-6.2-sol` under the existing ChatGPT sign-in. The account read reported available included usage and no purchased credit balance at the time of the check. Automatic reload was not exposed. At the end of preflight the plan was unstarted and had no live results.

## V4 ownership and recovery audit

- [GitHub Actions run 49065913834](https://github.com/kaueajure/AgentCore/actions/runs/49065913834) tested `93f5f2a`. Linux and macOS passed both Node slots. Both Windows Server 2025 jobs failed at the final preparation batch's owner check. The previous diagnostics omitted the failing object index. The V3 code explicitly assigned the root owner but relied on default ownership for children. Windows DACL inheritance and token default ownership are separate. The corrected flow verifies the exact inherited DACL before assigning ownership on newly created artifacts and rechecks the owner and DACL afterward. Its logs report object indexes and token-default classification without personal identifiers. The old run cannot establish the exact failing child or its owner class. [Windows ownership rules](https://learn.microsoft.com/en-us/windows/win32/secauthz/owner-of-a-new-object)
- The conventional context suite runs the native verifier without Codex for unchanged, passing, failing and missing candidates, and checks digest drift, duplicate and mismatched verdicts, and verifier infrastructure failure. Model and MCP assertions remain independent. A response without call evidence does not establish a call.
- The launch journal distinguishes inconsistent records, unknown state and occupied PIDs. The SQLite gate is tested with concurrent processes and identity-scoped release. Administrative recovery requires explicit confirmation, ownership of the reservation and independent OS proof. Historic journals are kept and no turn is retried. [Pilot procedure](docs/live-benchmark.md#paired-progress-pilot)
- Windows local validation passed clean install, typecheck, lint, formatting, build, native verifier calibration, package smoke and `git diff --check`. Vitest passed 100 tests with one platform skip on both Node 24.15.0 and 24.22.1 when run in sequence. The context suite passed without Codex on Node 24.22.1 and with an offline Codex CLI 0.177.3 sandbox preflight on Node 24.15.0. The local Windows token default owner matched its user SID, so the elevated token-default ownership branch still needs hosted evidence.
- A hosted run on a revision containing this patch remains required for V4 acceptance. The historical failures remain in place. No provider model run occurred.

## Experimental integrity and Windows CI audit

- [GitHub Actions run 49064236530](https://github.com/kaueajure/AgentCore/actions/runs/49064236530) tested commit `27cf65f`. Both Linux and both macOS jobs passed. Both Windows Server 2025 jobs failed at `protectNewPilotDirectory` for Node 24.15.0 and 24.x. The original error omitted the PowerShell exception, so the hosted root cause is unconfirmed.
- The Windows path uses the .NET filesystem ACL APIs under Windows PowerShell 5.1 and reports the failing stage, exception type and HRESULT without paths or account identities. Owner, protected DACL, inheritance and the current-user/Local System allowlist are still enforced. A new hosted run of the corrected revision is required. [Rerun behavior](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs)
- Experimental eligibility now requires a completed verifier verdict. Task success, candidate existence and change, and acceptance and regressions are recorded independently. An unchanged or rejected candidate remains part of the trial history. CLI turn start and output are separate observations. MCP reporting distinguishes unknown and conflicting evidence.
- Launches now reserve a durable per-operator slot before recording launch intent. The runner persists the PID before it sends the prompt. An ambiguous launch retains the reservation and blocks subsequent runs. Recovery preserves the original records and never repeats the attempt.
- Windows local checks passed on Node 24.15.0 and 24.22.1 with 100 Vitest tests and one platform skip per version. The paired suite passed with Codex CLI 0.177.3 on both Node versions, including the ACL negative controls, launch interruption scenarios and independent verdicts for unchanged, changed and missing candidates. Clean install, build, typecheck, lint, formatting, native calibration and package smoke passed locally. The six hosted jobs for the corrected tree remain pending. No model requests or credits were used.

## Paired pilot validity and task-linked capture

- Audited clean commit `67662a4d`. Its 100 passing tests and one platform skip provided the local reference. A terminal runner record previously did not establish model completion, and the semantic progress fixture had no causal link to the SQLite task.
- Schema v3 identifies the MCP Semantic Pilot and records independent lifecycle, MCP catalog, client receipt and digest, interpretation, candidate, and verifier evidence. The runner keeps incomplete attempts, can recover an interrupted record, and requires the planned primary view and a matching post-response interpretation before eligibility. Recovery calls are visible separately. Provider context and efficiency stay unavailable.
- The Real Workflow capture now runs the pinned native verifier against the initial SQLite task candidate. It preserves the failed acceptance and passing regression diagnostics with source and artifact digests. The real-workflow arm stays blocked because these diagnostics have no applicable progress transformation.
- Windows setup now applies and validates an owner- and Local System-only DACL on newly generated pilot storage. The sandbox probes capture and audit reads and write opens, directory listing and file creation. The checks include a control directory with an extra access rule, interrupted and recovered attempts, and fixture versus real workflow rejection.
- On Windows, clean install, typecheck, lint, formatting, build, Vitest (100 passed, one platform skip), native calibration, installed-package smoke and `git diff --check` passed. The context suite passed with Codex CLI 0.177.3 and four isolated workspaces. No provider model requests, credit use, historical record mutations or hosted CI runs were performed. See the [paired pilot procedure](docs/live-benchmark.md#paired-progress-pilot).

## Protected command capture and paired pilot

- Audited clean starting commit `5c27ff1`. Its existing suite passed 96 tests with one platform skip. The prior pilot placed the approved original in every agent workspace, allowing shell reads to bypass the MCP view.
- Added a bounded UTF-8 command producer, explicit SHA-256 approval, a standalone progress strategy contract, and per-attempt external vaults with project binding and per-connection audits. The paired runner pins trial conditions and records CLI response digests, reported usage, interpretation counts and a separately reviewed independent verdict. Historical experiment records were preserved.
- Recorded a real local `npm run build` capture at exit code 0 with 63 stdout bytes and 209 stderr bytes. This generic command capture is ineligible for compaction. Separate synthetic progress lines tested identity, compaction and recovery.
- Codex CLI 0.177.3 on Windows validated the permission profile in four independent workspaces. Writes succeeded inside each workspace, while the shell could neither read nor open the protected capture for writing and could not list its vault. A readable file inside the workspace made the protection test fail as expected. Direct MCP stdio exposed the expected view and restored the exact original for every attempt. This stage used no provider request. Live model delivery, interpretation and efficiency remain unverified.
- Windows passed clean install, typecheck, lint, formatting, build, Vitest (100 passed, one skipped), native verifier calibration, paired pilot checks and installed-package smoke. Hosted CI for these edits is pending. See the [paired pilot commands](docs/live-benchmark.md#paired-progress-pilot).

## Experimental progress optimization over MCP

- The verified live baseline `ed702d54` used Codex CLI 0.177.3 and requested `gpt-6.2-sol` for `sqlite-rollback`. It took 55,049 ms, passed both verifier checks, and reported 105,630 input tokens, 84,992 cache-read tokens and 1,196 output tokens. The separate MCP smoke `3ed51fee` recorded a successful AgentCore summary call. Billed cost is unavailable.
- Added an opt-in read-only progress tool with identical MCP content shape in identity and progress modes. It pins the original for the connection, records digests, byte counts and decisions, and retains the existing passive behavior and live-treatment gate. The paired preparation script pins the approved capture and schedules fresh alternating pairs.
- A checksum-verified Codex 0.177.3 process executed the new MCP tool in both modes and forwarded the expected result to a scripted Responses endpoint on loopback using the `gpt-5.4` request profile. The fixture's serialized content measured 362 bytes in identity and 162 in progress. This validates CLI delivery to the test endpoint only. No provider model inferred, no credits were used, and the live treatment remains unavailable.
- Windows passed clean npm install, typecheck, lint, formatting, Vitest, native calibration, build, installed-package smoke and `git diff --check`. Vitest passed 96 tests with one Unix-only test skipped. The offline preparation probe built four workspaces, checked the common digest, verified alternating arm order and exercised all four MCP registrations. Hosted CI for these changes remains pending.

## Codex experiment failure diagnostics

- Read the two latest MCP smoke records (`9e44814c` and `23900765`) without rewriting them. Both used the literal `MODEL_ID`, exited 1, recorded a failed turn and observed no MCP call or token usage. Those historical records contain no provider failure text or MCP startup evidence.
- New attempts reject placeholders before launch and check model IDs against the selectable Codex catalog. Runtime diagnostics preserve the process exit and termination details, classify bounded stderr and JSONL errors into fixed messages, record MCP lifecycle evidence, and clear the child PID after exit. Partial reported token metrics survive failed turns. Missing metrics remain unavailable. No model calls or experiment reruns were used for this change.

## Experimental Codex runner

- Added `experiment preflight`, `run`, `workspace`, `verify`, `recover`, `show`, `list` and `compare`. Each attempt has a separate workspace and a project-scoped SQLite record. Tool counts and provider usage use the existing Codex adapter, and the bundled native verifier supplies the independent verdict after candidate review. The local dashboard shows attempt history and comparison availability.
- The previous Codex attempts returned exit zero and unchanged candidate hashes. Both failed independent acceptance. The recorded write probe does not identify why the model left those candidates unchanged. The new runner preserves the original tasks and records hashes, permissions, outcome and verifier evidence separately.
- Preflight on Windows confirmed Codex 0.177.1, ChatGPT sign-in, writable sandbox workspace, denied reads of the verifier and reference source, direct MCP stdio, and both native task calibrations. There were no new provider model requests. A real MCP smoke and baseline still require explicit authorization. The AgentCore transformation arm remains unavailable until real model delivery is demonstrated.
- On Windows with Node 24.22.1, clean npm install, typecheck, lint, format check, build, native calibration, installed-package checks and `git diff --check` passed. Vitest passed 71 tests and skipped the Unix-only executable case. The experiment tests cover the live-authorization gate, unavailable strategy, project isolation, recovery, verifier output, dashboard rendering and bounded JSONL evidence. Hosted CI for this change remains pending.

## Functional integration validation — 0.3.2

- [GitHub Actions run 49011868112](https://github.com/kaueajure/AgentCore/actions/runs/49011868112) passed all six jobs for commit `f934904ea3bf34ae354883039b36aeea909dfcac`. Windows, Linux and macOS each passed at Node 24.15.0 and 24.x. The workflow covers the package and synthetic fixture checks. Model execution is outside this CI evidence.
- **Claude Code 2.1.346 on Windows.** No installed command was found. A checksum-verified portable binary from Anthropic's npm package ran in disposable directories with an isolated profile and no account. `--init-only` fired the actual `SessionStart` hook. Its startup payload included string fields for `session_id`, `cwd`, `hook_event_name`, `source` and `transcript_path`. The hook recorded one session and the unconfigured control produced no probe capture. Installation and removal used AgentCore 0.3.2.
- **Claude Code tool result.** Three headless turns used a scripted local Messages endpoint on loopback. The real CLI executed Bash and fired `PostToolUse` with a tool-use ID and a structured response. The next outbound request contained the original result in passive mode, only the replacement marker after a temporary synchronous rewrite, and the original marker for an ineligible control. Each AgentCore report recorded one startup and one successful paired tool use. `SessionEnd` was unobserved in these short runs. The probe tested the request sent by the CLI to the simulated endpoint. Provider-model inference, live usage and AgentCore's production filter remain untested on Claude Code. The released hooks are passive.
- **Codex 0.177.1 and Cursor CLI 2026.11.13-eacade1 on Windows.** Two disposable projects each passed installation and repeat installation. Codex's prompt diagnostic included the project instruction and its MCP listing resolved the matching project. Cursor discovered the project MCP entry, refused tool listing before approval and exposed the tool after approval in the isolated profile. Direct stdio calls through the configured commands returned the respective synthetic input counts of 73 and 173. Both rejected a foreign or absent `projectRoot`. Removal in the first workspace preserved the second. Cursor editor 3.33.38 rule loading and actual model-driven tool selection on either 0.3.2 integration remain unverified.
- **Codex model-protocol probe.** The real Codex CLI sent the project instruction to a scripted Responses endpoint on loopback. Under the `gpt-5.4` request profile, scripted tool calls reached the real MCP dispatcher and the next request carried 73 or 173 input tokens from the matching project's stored fixture. Non-interactive execution first refused the tool call on approval grounds. Explicit approval for that server in the disposable workspace allowed it. The probe was unable to establish tool discovery with the `gpt-6.2-sol` request profile at the scripted endpoint. This does not establish behavior on an authenticated provider session.
- **Live evidence and benchmark readiness.** The previous Codex pilot recorded provider usage in an actual model turn and in one of two baseline attempts. Both candidates failed independent acceptance, so the pilot produced zero verified completions and no comparable cost per completion. Both native base/reference pairs still calibrated correctly. The current assistant host also invoked the legacy MCP summary in the AgentCore workspace. That server accepted the old argument shape and does not validate the new 0.3.2 workspace contract. No new provider model calls or paid execution were started in this stage. A model-backed smoke, a confirmed live transformation arm, and a paired baseline with comparable metrics are still required before measuring efficiency.

## Stabilization audit — 0.3.2

- The [baseline GitHub Actions run](https://github.com/kaueajure/AgentCore/actions/runs/49008220312) passed on Linux and macOS and failed at Prettier for both Windows jobs. A disposable Windows checkout with `core.autocrlf=true` reproduced the failure. A fresh checkout using the new attributes produced LF and passed formatting with the same Git setting.
- Windows x64 passed `npm ci`, typecheck, lint, formatting, Vitest, native verifier calibration, build and installed-tarball smoke on Node 24.15.0 and 24.22.1. Each run passed 69 tests and skipped one Unix-only test. npm audit reported zero known vulnerabilities, and `git diff --check` passed.
- Project-local Codex and Cursor setup uses a shared instruction and a matching workspace root for each summary request. Isolation tests imported the same session ID with different readings into two SQLite databases under one data directory. Each registration returned only its own data, and rejected the other project's root and missing roots. Registration, repeat setup, preserved user settings, managed legacy cleanup and independent removal were exercised. Local Codex and Cursor CLI diagnostics discovered the tool in two disposable workspaces and found it absent from a control workspace. Codex also exposed the instruction in its offline prompt diagnostic. Actual model tool selection and Cursor editor rule injection remain unverified.
- Windows executable tests cover the three supported agents and real `.cmd` and `.bat` processes with spaces and shell metacharacters in the path. The launcher regression verifies failure status for an oversized final reply. JSONL tests cover empty lines, split UTF-8, oversized and malformed input, with a fixed per-line byte limit. A SQLite regression rejects an observation from a different provider when its session ID collides with an existing import. The MCP latest-run lookup and read use one transaction.
- Both offline fixtures were replayed twice with matching verdicts and byte deltas. The progress fixture retained one verified completion per strategy and a 119-byte difference. The native verifier rejected the starting states and accepted both reference states. Recorded usage does not establish token savings or billed cost. No live model runs were started for the audit.
- The local release archive is `artifacts/agentcore-toolkit-0.3.2.tgz`, SHA-256 `e6a696dd10ce4241b05098ade2d2ab0a51babdd5601592501416daeceb2a1429`. The TOML parser is `smol-toml` 1.9.1 under BSD-3-Clause. Subsequent CI and runtime results are recorded in the functional validation section above.

## Session startup instructions

AgentCore 0.3.1 installs a user-level Codex instruction and a Cursor local user plugin with an always-applied rule. It also installs the Cursor rule in the configured project. The instruction requests one read-only summary per new session.

- Clean install, typecheck, lint, formatting, build, 64 tests, native calibration and the installed-package smoke check passed on Windows.
- Upgraded the Desktop npm installation. Codex's prompt diagnostic showed the instruction outside the AgentCore project. Cursor CLI listed the project tool after its approval, and the installed MCP server returned the saved replay summary. The Cursor CLI MCP diagnostic did not discover the user plugin outside the project. Global discovery in the Cursor editor remains unverified. Repeating setup preserved both registrations and their instructions. These checks used no model calls.
- Archive `artifacts/agentcore-toolkit-0.3.1.tgz`, SHA-256 `8068470fdc459ab7dbd558ff23a554ca2261c98a9be7c61383f610e6d150867a`.

## Automatic Windows setup

AgentCore 0.3.0 adds a Windows bootstrap installer, discovery and registration for supported local agents, a project-scoped read-only MCP summary tool, and a Codex launcher that imports usage automatically.

- Typecheck, lint, formatting, build, all 63 tests, native verifier calibration and the installed-package smoke check passed on Windows.
- Upgraded the existing Desktop npm installation to 0.3.0 and registered AgentCore for local Codex and the AgentCore project in Cursor. Both registered commands passed MCP initialization and returned the saved replay summary. Repeating setup reported both registrations already installed. Claude Code was absent from PATH. Setup and verification used no model calls.
- The local archive is `artifacts/agentcore-toolkit-0.3.0.tgz`, SHA-256 `988c6a999ae3bc684a28add49e5374c51f647fe02a2d83cc584a0e86a4c6ae9c`. See the [setup and removal commands](docs/setup.md).

## Local visual dashboard

AgentCore 0.2.0 adds a Portuguese browser interface for saved replay comparisons and imported session use. It reads the existing project SQLite database on loopback and keeps fixture byte measurements separate from unavailable token and cost savings. The [dashboard guide](docs/dashboard.md) describes the local command.

- On Windows, the clean install, build, typecheck, lint, formatting, 60 tests, native verifier calibration and installed CLI smoke check passed. Edge rendered desktop and mobile views. At a 390-pixel viewport the page fit without horizontal overflow, and the savings link, sessions navigation and session details worked.
- The local tarball is `artifacts/agentcore-toolkit-0.2.0.tgz`, SHA-256 `5964b83abb48add3d88ecd7bdfbdf3452a320b873a483228982a3135afeab160`. Browser verification was performed on Windows.

## Native Codex pilot and release candidate

Completed the native verifier calibration, bounded Codex JSONL import, a live Codex instrumentation turn and two baseline attempts on 2026-12-12. User authorization covered the included ChatGPT allowance with automatic reload disabled and no purchased credits. The preflight saw an active included window and no available purchased credits.

- Both synthetic task references passed and both starting states failed their acceptance checks. The live baseline completed zero of two tasks by the independent acceptance criteria. The tool-delivery attempt was imported and checked in SQLite. Rollback attempt usage was unavailable. A native sandbox write probe succeeded. See the [baseline evidence](benchmarks/native/baseline-evidence.json).
- Official Codex hook outputs leave live replacement of existing tool output unavailable for this strategy. Replay remains the validated filtering path. Live efficiency and billed cost are unavailable.
- Typecheck, lint, formatting, build, 58 tests, native verifier calibration and installed-package checks passed on Windows. The public npm package/version advisory lookup found no matching advisory. The tarball and its checksum are in the [release candidate record](docs/release-candidate.md). macOS and Linux hosted checks and publication remain pending.

## Phase 6 — Live benchmark preflight

Prepared on 2026-12-12. The [pilot candidate list](benchmarks/live/pilot-candidates.json) pins two SWE-bench Verified tasks from Astropy and Django, the dataset revision, the verification harness and the verifier criteria digests. Both candidate records and their criteria were checked against the public dataset. The [live benchmark protocol](docs/live-benchmark.md) defines the environment, instrumentation, spending and comparison gates.

- All 55 tests passed locally on Windows with Node 24.22.1. An isolated replay preflight confirmed the filter's 529-to-410-byte result, the identical verified verdicts, exact retrieval of the stored report and unavailable cost in both arms.
- Claude Code and Docker were unavailable on PATH. Live setup, verifier calibration, the output replacement contract and an explicitly approved charge ceiling remain pending. No model calls were made.
- The maintainer confirmed native execution without Claude Code or Docker. Verified local Codex CLI 0.177.1, JSONL and ephemeral launch options, and generated the App Server usage schema offline. The 55 native tests passed again. The [native path](docs/live-benchmark.md#native-windows-path) describes the revised pilot prerequisites. No live Codex session was started.

## Phase 5 — Project installation

Implemented on 2026-12-12. `init`, `status`, `doctor` and `uninstall` manage passive, project-local Claude Code hooks. A project lock serializes writes, and a private journal records ownership and fingerprints before changes. Backup bytes are limited to structurally empty settings. `prune` applies the retention periods and `purge --yes` deletes project data and its backup separately from uninstall.

- Typecheck, lint, formatting and build passed on Windows. All 55 tests and the installed-package check passed on Node 24.15.0 and 24.22.1. The package check exercised concurrent initialization, hook delivery, exact restoration of an eligible settings file, benchmark and artifact operations, uninstall and confirmed purge.
- Integration tests checked read-only diagnostics, protected third-party settings, invalid JSON, permissions, redirects, interrupted operations, local hook disablement and logical data retention. Hosted CI and a real Claude Code session remain pending. The scope and manual stale-lock recovery are described in the [installation guide](docs/installation.md).
- Phase 6 depends on an approved budget, a supported agent and a pinned test set.

## Phase 4 — Context filtering

Implemented on 2026-12-12. The optional offline progress filter summarizes only adjacent duplicates in an explicitly approved progress format and records its decisions in SQLite. The SQLite version 3 migration preserves earlier benchmark data. Original retention and recovery are separately opt-in, project-scoped and bounded by size and expiration.

- The filter fixture reduced total output from 529 to 410 bytes. Its eligible result went from 237 to 118 bytes. Five other tool results passed through intact, and the acceptance and regression verdicts stayed the same. This measures fixture output.
- A local Windows Node 24.22.1 probe measured 500 warmed calls per input. The 237-byte result took about 0.010 ms median and 0.021 ms p95 inside the filter. A 62,700-byte synthetic result took about 1.58 ms median and 2.65 ms p95. These measurements exclude SQLite and hook overhead.
- Typecheck, lint, formatting and build passed on Windows. All 47 tests and the installed tarball smoke check passed with Node 24.15.0 and 24.22.1. Tests covered default pass-through, protected content, exact recovery, project scope, expiration, schema migration and rollback on a retention failure.
- Claude Code was unavailable on PATH. The real `PostToolUse` output-replacement gate and compatible Claude version remain pending. The hook handler remains passive.
- See the [filter guide](docs/context-filtering.md). Phase 5 starts with the reversible project-local installer and diagnostics.

## Phase 3 — Offline evaluation lab

Implemented on 2026-12-12. `benchmark run` validates pinned trace and artifact fixtures, checks task acceptance and regressions, compares matching repetitions and stores the run in SQLite. `benchmark show` retrieves the run and its versioned JSON report. The version 2 migration preserves existing observations.

- Both available strategies passed the same sample repetition. Identity produced 181 bytes and the hand-authored recorded reference produced 129 bytes. Costs and the AgentCore, RTK and Context Mode arms remain unavailable in that sample. The result measures replay output only.
- Integrated checks cover stable replay evidence, saved report equivalence, failed and retried attempts, missing and incompatible costs, explicit session bindings, schema migration, checksum integrity, path containment and raw-output exclusion.
- Typecheck, lint, formatting and build passed on Windows. All 32 tests and the installed tarball smoke check passed on Node 24.15.0 and 24.22.1. The smoke check ran the sample and retrieved the exact stored report. Hosted CI remains pending.
- See the [example and methodology](docs/benchmarks.md). Phase 4 starts with conservative filtering against these replay checks and preserves pass-through behavior by default.

## Phase 2 — Passive observation

Implemented on 2026-12-12. The Claude Code hook intake normalizes seven documented event types and persists allowlisted metadata in project-scoped SQLite. The CLI reports sessions, tool outcomes, conflicts, interrupted calls and partial measurements. A separate command imports headless usage snapshots with idempotent writes and explicit replacement.

- On Windows with Node 24.22.1, typecheck, lint, formatting, build and all 24 tests passed. Synthetic tests covered duplicates, out-of-order events, locks and recovery, unavailable metrics, invalid input, project isolation and raw-content exclusion.
- The 24 tests and packaged smoke check passed on both Node 24.15.0 and 24.22.1 on Windows. The smoke check installed the tarball and used temporary project hook settings, concurrent subprocess delivery and a real SQLite report. This is an offline contract check.
- Claude Code was unavailable on PATH, so real handler loading, minimum Claude version and live payload shapes remain pending. No model calls were made.
- See [command and report semantics](docs/passive-observation.md). The next phase is the offline evaluation lab, starting with versioned fixtures and an independent task verifier.

## Phase 1 — Foundation

Approved on 2026-12-11. The package is named `agentcore-toolkit` and exposes the `agentcore` binary. The package is private during development and installable from a local tarball.

- Implemented strict TypeScript ESM, the npm lockfile, CLI help/version and invocation errors, v1 event envelope and metric validators, Apache-2.0 license and a README with local install and verification instructions.
- Pinned Commander 15.1.0 and Zod 4.6.7 as the only runtime dependencies. TypeScript 6.0.3 satisfies the TypeScript-ESLint peer range. The lockfile has 158 published tarball resolutions with integrity metadata and uses the official npm registry.
- On Windows x64 with Node 24.22.1 and npm 11.19.1, fresh `npm ci`, typecheck, lint, formatting, build and all 14 tests passed. The npm smoke check built and installed the tarball in a temporary path with spaces and Unicode, ran help/version via the npm shim and imported the ESM contracts.
- Repeated the full sequence at the minimum Node 24.15.0 on Windows with the same npm version. The official portable Node archive passed its published SHA-256 check. A clean offline `npm ci` used cached tarballs, and both the 14 tests and package smoke passed again.
- The workflow YAML parsed locally. The six matrix jobs combine Windows, Linux and macOS with Node 24.15.0 and current 24.x. Hosted CI has not run. Linux and macOS remain pending.

The Phase 2 priority is the bounded Claude Code hook intake and SQLite event-to-report path in a disposable project.

## Phase 0 — Research and specification

Research and specifications were completed on 2026-12-11.

- The workspace started with only `.git`, an unborn `master` branch and no configured remote. Host is Windows x64 (10.0.26300), Windows PowerShell 5.1.26100.9818, Node 24.22.1, npm 11.19.1 and Git 2.56.0.windows.3.
- A temporary Node 24.22.1 probe confirmed SQLite 3.53.4, WAL, a parameterized write, foreign key enforcement, schema version readback, lock timeout, a subsequent successful transaction, Unicode path with spaces and CRLF data. Only the Windows host was tested. The first attempt hit Windows PowerShell's native stdin encoding; using ASCII JavaScript with Unicode escapes preserved the test inputs.
- Claude Code was not found on PATH. Codex CLI 0.177.1, Cursor 3.33.38 and Cursor Agent CLI 2026.11.13-eacade1 returned versions only. The [integration matrix](docs/integrations.md) distinguishes documentation from runtime validation.
- Official references and eleven upstream projects were reviewed. No production code or dependencies were added. No settings, credentials or live sessions were used and no paid runs took place.
- Documentation checks covered nine Markdown files, 16 resolved local links, external URL syntax and Git whitespace checks for all new files.
- Pending evidence includes the minimum Claude Code version, real sanitized payloads, supported output shapes, hook startup overhead and CI runs on all platforms. Phase 6 requires a budget and authorization.

See the [implementation plan](PLANS.md).
