// SPDX-License-Identifier: MIT
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { safeError } from '../errors.js';

const MAX_HISTORY_ENTRIES = 1000;

export const sequentialThinkingSchema = z.strictObject({
  thought: z.string().min(1).max(16384),
  thoughtNumber: z.number().int().min(1).max(10000),
  totalThoughts: z.number().int().min(1).max(10000),
  nextThoughtNeeded: z.boolean(),
  isRevision: z.boolean().optional(),
  revisesThought: z.number().int().min(1).max(10000).optional(),
  branchFromThought: z.number().int().min(1).max(10000).optional(),
  branchId: z.string().min(1).max(128).optional(),
  needsMoreThoughts: z.boolean().optional(),
});

export type ThoughtStep = z.infer<typeof sequentialThinkingSchema> & { recordedAt: string };

export class SequentialThinkingEngine {
  private readonly history: ThoughtStep[] = [];
  private readonly branches = new Map<string, ThoughtStep[]>();

  record(input: unknown) {
    const parsed = sequentialThinkingSchema.parse(input);
    const effectiveTotal = Math.max(parsed.totalThoughts, parsed.thoughtNumber);
    const entry: ThoughtStep = {
      ...parsed,
      totalThoughts: effectiveTotal,
      recordedAt: new Date().toISOString(),
    };
    this.history.push(entry);
    if (this.history.length > MAX_HISTORY_ENTRIES) {
      this.history.shift();
    }
    if (parsed.branchId) {
      const list = this.branches.get(parsed.branchId) ?? [];
      list.push(entry);
      if (list.length > MAX_HISTORY_ENTRIES) list.shift();
      this.branches.set(parsed.branchId, list);
    }
    return {
      thoughtNumber: entry.thoughtNumber,
      totalThoughts: entry.totalThoughts,
      nextThoughtNeeded: entry.nextThoughtNeeded,
      isRevision: Boolean(entry.isRevision),
      revisesThought: entry.revisesThought ?? null,
      branchId: entry.branchId ?? null,
      totalRecordedThoughts: this.history.length,
      branchCount: this.branches.size,
    };
  }

  getSummary() {
    return {
      totalRecordedThoughts: this.history.length,
      branches: Object.fromEntries(Array.from(this.branches.entries()).map(([k, v]) => [k, v.length])),
      latestThought: this.history.at(-1) ?? null,
    };
  }
}

function formatResult(payload: unknown, isError = false) {
  const text = JSON.stringify(payload);
  return {
    content: [{ type: 'text' as const, text }],
    structuredContent: payload as Record<string, unknown>,
    isError,
  };
}

export function registerSequentialThinkingTools(server: McpServer): SequentialThinkingEngine {
  const engine = new SequentialThinkingEngine();
  server.registerTool(
    'mterm_sequential_thinking',
    {
      description:
        'Plan, decompose, revise, or branch multi-step reasoning tasks with structured state tracking.',
      inputSchema: sequentialThinkingSchema,
      annotations: { readOnlyHint: false },
    },
    async (args) => {
      try {
        return formatResult(engine.record(args), false);
      } catch (err) {
        return formatResult({ ok: false, error: safeError(err) }, true);
      }
    },
  );
  return engine;
}
