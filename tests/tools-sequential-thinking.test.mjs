// SPDX-License-Identifier: MIT
import { describe, it, expect } from 'vitest';
import { SequentialThinkingEngine, registerSequentialThinkingTools } from '../dist/tools/sequential-thinking.js';

describe('Sequential Thinking capability #6', () => {
  it('tracks steps, revisions, and branches accurately', () => {
    const engine = new SequentialThinkingEngine();
    const r1 = engine.record({
      thought: 'Break problem into two steps',
      thoughtNumber: 1,
      totalThoughts: 2,
      nextThoughtNeeded: true,
    });
    expect(r1.totalRecordedThoughts).toBe(1);

    const r2 = engine.record({
      thought: 'Branch B alternative check',
      thoughtNumber: 2,
      totalThoughts: 2,
      nextThoughtNeeded: false,
      branchFromThought: 1,
      branchId: 'alt-1',
    });
    expect(r2.branchCount).toBe(1);
    expect(engine.getSummary().latestThought?.thought).toBe('Branch B alternative check');
  });

  it('registers mterm_sequential_thinking tool', () => {
    const names = [];
    registerSequentialThinkingTools({
      registerTool(name) {
        names.push(name);
      },
    });
    expect(names).toEqual(['mterm_sequential_thinking']);
  });
});
