# Security and privacy

## Data boundary

The CLI is local-first and sends no telemetry. Treat input JSON, logs, paths, configuration, model output, repository files and artifacts as untrusted. Never read supplier credentials, follow transcript paths or execute commands derived from collected content. The operating-system user and its file permissions define the local trust boundary; project scopes and hooks do not isolate malicious code running as that same user.

Persist only allowlisted metadata by default. Report IDs, timestamps, known tool category, documented outcome and performance fields. Avoid storing command arguments, paths, prompts, tool results, stack traces or hook payloads in the database, backups or exported reports. Diagnostics report sanitized error codes and omit raw input. Reject unauthorized install or purge paths and use parameterized SQL.

## Configuration and storage

Use an app-specific directory private to the current user, using the OS local data convention. Canonicalize the selected project root, bind data to that project, and use strict opaque IDs for artifacts. Reject symlink/reparse-point escapes and verify path ownership and permissions where the OS provides reliable checks. Limit payload size before JSON parsing, SQLite lock waits, verifier output and subprocess time. Use a local filesystem, short transactions and foreign keys.

Merge only AgentCore-owned entries into the local Claude settings file. Invoke the underlying Node script with discrete arguments. Validate JSON before edits, compare the source before replacement and use a same-directory temporary file plus atomic replacement. Keep ownership and fingerprints in the protected local installation record. Restrict byte-for-byte backups to structurally empty configurations. Preserve values and unrelated edits in the project file. Restore an eligible backup only if the current file still matches the known installed version. Installation tests use disposable projects.

The Codex and Cursor installers register a project-local MCP workspace and preserve unrelated settings. The read-only summary requires the workspace root as an input and compares the canonical path to the configured project before opening SQLite. This check guards against accidental use of a stale or foreign registration. Trusted clients and the current OS account remain responsible for access to local files. The Windows Codex batch adapter uses fixed command templates and sends prompts over stdin.

## Retention and recovery

Retention is 30 days for observation and evaluation metadata and 7 days for authorized originals and installer backups. Run `prune` for expiry maintenance outside the hook path. The [installation guide](docs/installation.md) describes separate purge and uninstall behavior. Logical removal can leave bytes in SQLite pages, OS snapshots or backup copies.

Store originals only with explicit project and source opt-in, a bounded allowlist of eligible data types and a sensitive-data check before writing. Reject unclassified or suspicious inputs. Detection does not establish that arbitrary content is safe. Require local project authorization and an unexpired artifact ID for recovery; recovery returns the stored original as data. Keep artifacts out of default exports and logs. Use restrictive permissions and document how to verify data removal, including managed backup retention.

## Evaluation

Live experiment attempts require explicit authorization. They use a fresh project-scoped work directory and a verified Codex permission profile. The executor probes the agent's write access and denial of reads to the verifier and reference files. Workspace files are retained for review outside the SQLite report. Review the candidate before executing it with the independent verifier. Experimental metadata contains bounded evidence and hashes. Raw model output, tool output and credentials are excluded. A local Node permission profile reduces verifier access and the required review still applies.

The offline benchmark runs declarative JSON artifact checks and reads bounded, checksum-pinned fixture files from the manifest directory. SQLite stores the run identity, digests, check verdicts and scoped measurements. With explicit retention, only transformed originals that match the entire fixed progress alphabet enter the protected project database. The [filter guide](docs/context-filtering.md) describes the quota, expiration and recovery scope.

Accept verifier process definitions only from a locally reviewed manifest explicitly selected by the operator. Pin the checkout and allowlisted executables, use argument arrays with shell disabled, validate the working directory and exclude inherited credentials when spawning verifiers. Run repository code only in a disposable environment appropriate to its trust level. The toolkit is not an execution sandbox. Live model runs that might cost money require prior authorization.

## Reporting issues

Use an agreed private channel with the maintainer until a release contact is established. Include the version, operating system and sanitized reproduction steps. Omit credentials, source code and personal session data.
