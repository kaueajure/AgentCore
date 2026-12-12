import type { EventEnvelope } from '../core/contracts.js';

export type Observation = EventEnvelope &
  (
    | {
        type: 'session.start' | 'session.end' | 'compact.start' | 'compact.end';
      }
    | {
        type: 'tool.start' | 'tool.success' | 'tool.failure';
        toolUseId: string;
        toolCategory: string;
        durationMs?: number;
        outputBytes?: number;
        interrupted?: boolean;
      }
  );
