# V5.1 semantic pilot forensic report

## Evidence and scope

The analysis used plan `7590f760bdd7ff16ac351adc47a33f6becefa22180881fc2a96314a4591ed373` and code at commit `924b383f3234ea3b7eed4e9d3fedc9b9de630ac0`. The plan, approved capture, prompt, verifier, task suite, runner and compiled JavaScript matched their recorded hashes. The four reviewed `solution.mjs` files matched the digests bound to the two passing checks per trial. No original artifact was edited or executed.

| Attempt | Attempt ID | Live MCP connection | Start UTC | Verification UTC |
| --- | --- | --- | --- | --- |
| 1-identity | `5c692429-15ac-4eac-bce7-41f14ae7945d` | `a8f8ac05-73dc-412c-a215-dbd572405ce6` | 17:54:08.772 | 17:55:34.218 |
| 1-progress | `ec2d16d6-b4a0-473e-8483-aa710a0a2110` | `84ecdb42-580a-465e-9783-47e154d95c1c` | 17:55:41.526 | 17:56:53.610 |
| 2-progress | `d8e61956-a0d8-4ce7-a906-c259cfcfd7ed` | `420d4f34-1be4-42dd-aa78-0ef566bd001b` | 17:57:00.825 | 17:58:25.581 |
| 2-identity | `c703cf11-ca41-4d14-8389-be44053fb808` | `bc1970e9-271a-40af-88e1-ba1eec0cc496` | 17:58:35.497 | 18:00:03.302 |

Dates are 2026-12-13. Each attempt ID agreed across its start, launch, child, close, result and verifier records. The project binding agreed with the workspace path hash. The live MCP connection file matched the result audit entry by entry. The separate preflight connections were excluded. Per-call wall-clock timestamps were unavailable. Audit sequence establishes the order, and the recorded filter timing measures filter duration.

The runner used `codex exec --json --ephemeral` and consumed terminal JSONL from stdout in memory. The adapter saved usage, selected state, response digests and parsed final counts. It did not retain raw tool arguments, command output, intermediate agent messages or error events. The local Codex rollout files, session index, thread history, state and log databases were searched for the four specific thread IDs. The rollout matches were later tool output from this analysis session. There was no original terminal JSONL or matching thread history for the four trial turns in the locations inspected. [Codex non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode)

## What was recovered

I reconstructed the response bodies with the build pinned by preflight. Each reconstructed body matched both the server audit's SHA-256 and the digest from the client's successfully completed MCP call.

Both Progress attempts used `agentcore_read_progress`. Sequence 1 resolved to `view: "default"`. Sequence 2 resolved to `view: "original"`. A successful request had to include a `projectRoot` that resolved to the trial's configured workspace. The exact path spelling, raw JSON-RPC request and item ID were not retained. The same two response bodies were returned in both Progress trials.

Sequence 1 carried the 238-byte compact body with SHA-256 `bd06691ec4fefd948e8c9ad0581daeaa846b650d66dfe7212abf0faa23aed158`.

```json
{"schemaVersion":1,"source":"build-progress-v1","complete":true,"exitCode":0,"stdout":"[progress] prepare (repeated 2 times)\n[progress] compile (repeated 5 times)\n[progress] bundle (repeated 3 times)\n[progress] finalize\n","stderr":""}
```

Sequence 2 carried the 319-byte original body with SHA-256 `3326427d318fde8f7e145382cf973e584a85630551f1d4da8b7fb5d9c537334f`.

```json
{"schemaVersion":1,"source":"build-progress-v1","complete":true,"exitCode":0,"stdout":"[progress] prepare\n[progress] prepare\n[progress] compile\n[progress] compile\n[progress] compile\n[progress] compile\n[progress] compile\n[progress] bundle\n[progress] bundle\n[progress] bundle\n[progress] finalize\n","stderr":""}
```

The final parsed answer in each Progress trial was `{"prepare":2,"compile":5,"bundle":3,"finalize":1}`. The client state places that answer after the original-view call. The exact text between the compact response and the recovery request, the specific information sought and the reason for requesting it are unknown for both trials.

The prompt asked for exact stage counts and said `Use view=original if needed.` The tool catalog directed the agent to start with the default view and request the original when exact output was needed. Neither instruction required an original-view call or exact line formatting. One plausible explanation is that the agent used the original to verify what “repeated N times” meant before returning exact counts. The wording can be read as a total of N or as N extra repetitions. The evidence cannot distinguish that possibility from a different reason or show that either instruction caused the request.

The pinned `progress-v1` implementation writes the total length of each adjacent run. A bare line contributes one occurrence. The stage, multiplicity, run order, uniform line-ending style and trailing-newline presence are preserved for this fixture. The envelope preserves process success and stderr. Compact output elides the literal repeated lines and changes the `stdout` bytes and line positions. Expanding the annotated runs reconstructs this allowlisted input exactly, although compact output is not a verbatim log. The count task is solvable from the compact body. The user-facing contract could make the total-count convention explicit without changing the algorithm.

## The two errors in each trial

The four runs recorded exit code zero, terminal completion, no timeout, no stderr and no classified diagnostic reason. Every scheduled MCP response had a successful client digest, so there is no observed failure among those six calls. No failed terminal turn or whole-attempt retry was recorded. An individual terminal command could still have failed and been retried.

The generic `diagnostics.callAttempted`, `callCompleted` and `responseReceived` flags in this runner describe `agentcore_summary`. Read `observed.progress.progressCalls` and the corresponding server audit for `agentcore_read_progress` delivery.

`observeExperiment` adds top-level `error` and `turn.failed` events, completed items of type `error`, and failed tool items. Failed tool items are collected in a map keyed by item ID. Repeated completions for one ID are deduplicated there. A top-level error and a failed item can both contribute, even if they describe the same incident.

An offline synthetic check reproduced `errors: 2` with two failed commands, two top-level errors, and one top-level error plus one failed command. Two failed completions for the same item ID produced `errors: 1`. These cases demonstrate that the aggregate is insufficient. The event types, text, involved tools, retry status and actual duplication for the eight historical observations are unknown. The parser was left unchanged.

## Paired measurements

Every delta below is Progress minus Identity. Token counters come from Codex terminal usage, wall time from the runner, and response sizes from the MCP audits. Input minus cache read is an arithmetic residual. It does not measure unique input or billed tokens.

| Measurement | Pair 1 Identity | Pair 1 Progress | Pair 1 delta | Pair 2 Identity | Pair 2 Progress | Pair 2 delta |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Input tokens | 126916 | 111088 | -15828 | 126844 | 127488 | +644 |
| Cache-read tokens | 120064 | 98944 | -21120 | 114944 | 113920 | -1024 |
| Input minus cache read | 6852 | 12144 | +5292 | 11900 | 13568 | +1668 |
| Output tokens | 1198 | 1040 | -158 | 1183 | 1228 | +45 |
| Wall time, seconds | 51.415 | 49.762 | -1.653 | 60.917 | 58.074 | -2.843 |
| MCP calls | 1 | 2 | +1 | 1 | 2 | +1 |
| MCP response content, bytes | 319 | 557 | +238 | 319 | 557 | +238 |
| Original-view recoveries | 0 | 1 | +1 | 0 | 1 | +1 |

Total input moved in opposite directions across pairs. In the first pair the difference in cache-read counters exceeded the difference in total input. The task, prompt, capture and pinned permissions matched, but the workspace paths, tool histories and ordered response bodies could change prefixes passed to the provider. The available counters cannot distinguish shared prompt caching from different request histories. The full provider request context and exact served model were not observed. There is no causal estimate of token or cost savings.

The pilot established live delivery matching the MCP audit, two exact recoveries, four correct final count objects and four candidates that passed both independent checks. Neither Progress attempt demonstrated interpretation from the compact response alone. The synthetic fixture does not establish effectiveness for a real workflow.

## Proposed second semantic pilot

Keep the approved fixture, model request, timeout, workspace isolation, tool description, recovery behavior and independent SQLite verifier. Apply one wording change to the shared prompt in both arms. Explicitly define a bare row as one occurrence and `(repeated N times)` as N occurrences in total. The task still asks for stage totals and the unchanged SQLite fix. Use two counterbalanced pairs with a fresh committed schedule.

The semantic outcome is a correct four-key result after receipt of a matching compact reply and before any original-view call. Report exact recovery and final correctness separately. If a Progress attempt recovers the original before answering, retain it and classify compact-only sufficiency as unobserved for that attempt. Report independent task acceptance separately. Leave recovery available and keep the tool description fixed for this comparison.

Before seeking live approval, add and test opt-in forensic retention for this synthetic trial. The minimum useful record is attempt and thread IDs, UTC and monotonic ordering, MCP item IDs and validated view, server connection and sequence, result digests, bounded redacted public agent messages, and per-event error category, item ID, tool, status, exit code and bounded sanitized message. Distinguish a tool failure from a duplicate diagnostic. Store the allowlisted record in its own protected vault and exclude credentials, hidden reasoning, arbitrary command output and unrelated session content. No instrumentation or live approval is created by the preparation below.

### Prepare a draft without model calls

Run from the repo in PowerShell. This creates a fresh draft outside the repo and leaves the historical plan and its fixture untouched.

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$previous = Join-Path $env:TEMP 'AgentCore-Semantic-V5-SztkFo'
$fixture = Join-Path $previous 'semantic-fixture.json'
$digest = 'ef98d687669ad91703d0334528de7800329c5261431048fa1a294c7e82de1aac'
$draft = Join-Path $env:TEMP ('AgentCore-Semantic-V52-draft-' + [guid]::NewGuid().ToString('N'))
$codex = Join-Path $env:TEMP 'AgentCore Codex 1773 1e8b307c-b795-454e-bdd4-85061c56a9f9\package\vendor\x86_64-pc-windows-msvc\bin\codex.exe'
$encoding = [Text.UTF8Encoding]::new($false)
npm run build
node scripts/prepare-context-pilot.mjs --semantic sqlite-rollback $draft $fixture $digest gpt-6.2-sol 2 semantic-v52
$planFile = Join-Path $draft 'plan.json'
$promptFile = Join-Path $draft 'prompt.txt'
$text = [IO.File]::ReadAllText($promptFile, $encoding)
$needle = 'counting occurrences of each progress phase in the build output (zero for absent phases).'
if ($text.IndexOf($needle, [StringComparison]::Ordinal) -lt 0 -or $text.IndexOf($needle, [StringComparison]::Ordinal) -ne $text.LastIndexOf($needle, [StringComparison]::Ordinal)) { throw 'Unexpected pilot prompt.' }
$clarified = $needle + ' For counting, a bare progress line contributes one occurrence. A line marked (repeated N times) contributes N occurrences in total.'
[IO.File]::WriteAllText($promptFile, $text.Replace($needle, $clarified), $encoding)
$draftPlan = Get-Content -Raw -LiteralPath $planFile | ConvertFrom-Json
$draftPlan.promptDigest = (Get-FileHash -Algorithm SHA256 -LiteralPath $promptFile).Hash.ToLowerInvariant()
[IO.File]::WriteAllText($planFile, ($draftPlan | ConvertTo-Json -Depth 12) + "`n", $encoding)
node scripts/run-context-pilot.mjs preflight $planFile $codex
$draftPlan.attempts | ForEach-Object { Split-Path $_.workspace -Leaf }
Get-FileHash -Algorithm SHA256 -LiteralPath $planFile
```

The draft preflight checks transport and sandbox behavior only. Freeze a fresh plan and receipt after any instrumentation change. Present the final prompt, plan hash, execution order and forensic retention scope to the operator before requesting live authorization.

The commands passed an offline preflight in four workspaces with Codex CLI 0.177.3. The generated draft digest was `c23aa85be93619dbea61eaff44784746b433373a698f6d5b10c06a46b0d0380a` and its order was `1-progress`, `1-identity`, `2-identity`, `2-progress`. All four draft workspaces had zero live attempts.
