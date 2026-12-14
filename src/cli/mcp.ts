import type { Readable } from 'node:stream';
import { realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { z } from 'zod';
import { benchmarkReport } from '../evaluation/report.js';
import { getBenchmark } from '../storage/benchmarks.js';
import { projectFor } from '../storage/project.js';
import type { Project } from '../storage/project.js';
import { readSessionReports } from '../storage/session-report.js';
import { openStore } from '../storage/sqlite.js';
import { boundedLines } from './lines.js';
import type { ProjectOptions } from './observability.js';
import { summaryToolName } from '../installation/session-instructions.js';
import { smokeTrace } from './mcp-smoke-trace.js';
import { createProgressReader, progressTool } from '../context/mcp-progress.js';
import type { ContextMode } from '../context/mcp-progress.js';

const versions = new Set([
  '2024-11-05',
  '2025-03-26',
  '2025-06-18',
  '2025-11-25',
]);
const tool = {
  name: summaryToolName,
  description:
    'Read anonymous efficiency metrics for the configured local project. Replay savings are bytes. Imported tokens describe consumption; unavailable savings remain null.',
  inputSchema: {
    type: 'object',
    properties: {
      projectRoot: {
        type: 'string',
        description: 'Absolute root of the current workspace',
      },
    },
    required: ['projectRoot'],
    additionalProperties: false,
  },
};
const envelope = z.object({
  jsonrpc: z.literal('2.0'),
  method: z.string(),
  id: z.union([z.string(), z.number().int()]).optional(),
  params: z.unknown().optional(),
});

async function summary(project: Project) {
  const db = await openStore(project, 'read');
  try {
    const recent = db
      ? readSessionReports(db, undefined, 8, 'claude-code.headless')
      : [];
    const benchmark = db ? getBenchmark(db) : undefined;
    const comparisons = benchmark ? benchmarkReport(benchmark).comparisons : [];
    const comparison = comparisons.find(
      (item) => item.strategy === 'agentcore' && item.outputByteDelta !== null,
    );
    return {
      replay: comparison
        ? {
            mode: 'offline-replay',
            outputByteDelta: comparison.outputByteDelta,
            pairedRepetitions: comparison.pairedRepetitions,
          }
        : null,
      tokenSavings: null,
      billedCostSavings: null,
      recentSessions: recent.map((session) => ({
        platform:
          session.platform === 'codex' || session.platform === 'claude-code'
            ? session.platform
            : 'other',
        metrics: Object.fromEntries(
          session.usage
            .filter((item) => item.kind.endsWith('_tokens'))
            .map((item) => [
              item.kind,
              item.status === 'available' ? item.value : null,
            ]),
        ),
      })),
    };
  } finally {
    db?.close();
  }
}

/** Stdio MCP transport. Progress retrieval requires an explicitly approved capture. */
export async function serveMcp(
  input: Readable,
  send: (line: string) => void,
  options: ProjectOptions & {
    experimentSmoke?: boolean;
    contextResult?: string;
    contextMode?: ContextMode;
    contextSha256?: string;
    contextVault?: string;
    contextPilotRoot?: string;
    contextFormatV2?: boolean;
    managedTool?: {
      definition: typeof progressTool;
      call: (args: unknown) => object;
      catalogServed: () => void;
    };
  },
  version: string,
) {
  const project = projectFor(options.project, options.dataDir);
  const canonicalRoot = realpathSync.native(project.root);
  const progress = options.contextResult
    ? createProgressReader(
        canonicalRoot,
        options.contextResult,
        options.contextMode ?? 'identity',
        options.contextSha256,
        options.contextVault,
        options.contextPilotRoot,
        options.contextFormatV2 ? 'progress-v2' : undefined,
      )
    : undefined;
  const trace = options.experimentSmoke
    ? smokeTrace(project, canonicalRoot)
    : undefined;
  trace?.('started');
  let negotiated = false;
  const reply = (id: string | number | null, payload: object) =>
    send(JSON.stringify({ jsonrpc: '2.0', id, ...payload }) + '\n');

  for await (const line of boundedLines(input)) {
    if (line !== null && !line.trim()) continue;
    let raw: unknown;
    try {
      if (line === null) throw new Error('Message too large');
      raw = JSON.parse(line);
    } catch {
      reply(null, {
        error: { code: -32700, message: 'Invalid JSON or oversized message' },
      });
      continue;
    }
    const request = envelope.safeParse(raw);
    if (!request.success) {
      reply(null, { error: { code: -32600, message: 'Invalid request' } });
      continue;
    }
    const { id, method, params } = request.data;
    if (id === undefined) continue;
    if (method === 'initialize') {
      const parsed = z
        .object({ protocolVersion: z.string() })
        .safeParse(params);
      if (!parsed.success || negotiated) {
        reply(id, {
          error: { code: -32602, message: 'Invalid initialization' },
        });
        continue;
      }
      negotiated = true;
      const requested = parsed.data.protocolVersion;
      reply(id, {
        result: {
          protocolVersion: versions.has(requested) ? requested : '2025-11-25',
          capabilities: { tools: {} },
          serverInfo: { name: 'agentcore', version },
        },
      });
    } else if (method === 'ping') {
      reply(id, { result: {} });
    } else if (!negotiated) {
      reply(id, { error: { code: -32002, message: 'Initialize first' } });
    } else if (method === 'tools/list') {
      reply(id, {
        result: {
          tools: options.managedTool
            ? [options.managedTool.definition]
            : progress
              ? [tool, progressTool]
              : [tool],
        },
      });
      options.managedTool?.catalogServed();
      progress?.catalogServed();
      trace?.('listed');
    } else if (method === 'tools/call') {
      if (options.managedTool) {
        const call = z
          .object({
            name: z.literal(options.managedTool.definition.name),
            arguments: z.unknown(),
          })
          .safeParse(params);
        reply(
          id,
          call.success
            ? { result: options.managedTool.call(call.data.arguments) }
            : {
                error: {
                  code: -32602,
                  message: 'Unknown managed workflow tool',
                },
              },
        );
        continue;
      }
      const call = z
        .object({ name: z.literal(progressTool.name), arguments: z.unknown() })
        .safeParse(params);
      if (progress && call.success) {
        reply(id, { result: progress(call.data.arguments) });
        continue;
      }
      if (z.object({ name: z.literal(tool.name) }).safeParse(params).success)
        trace?.('attempted');
      const args = z
        .object({
          name: z.literal(tool.name),
          arguments: z.strictObject({
            projectRoot: z.string().max(32767).refine(isAbsolute),
          }),
        })
        .safeParse(params);
      if (!args.success) {
        reply(id, {
          error: { code: -32602, message: 'Unknown tool or invalid arguments' },
        });
        continue;
      }
      let matches = false;
      try {
        matches =
          realpathSync.native(args.data.arguments.projectRoot) ===
          canonicalRoot;
      } catch {
        // An unavailable workspace has no readable metrics.
      }
      if (!matches) {
        reply(id, {
          error: {
            code: -32602,
            message:
              'The workspace does not match the configured AgentCore project.',
          },
        });
        continue;
      }
      try {
        const data = await summary(project);
        reply(id, {
          result: { content: [{ type: 'text', text: JSON.stringify(data) }] },
        });
      } catch {
        reply(id, {
          result: {
            isError: true,
            content: [
              {
                type: 'text',
                text: 'The local project storage is unavailable.',
              },
            ],
          },
        });
        continue;
      }
      trace?.('replied');
    } else {
      reply(id, { error: { code: -32601, message: 'Method unavailable' } });
    }
  }
}
