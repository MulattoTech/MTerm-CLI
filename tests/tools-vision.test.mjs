// SPDX-License-Identifier: MIT
import { describe, it, expect } from 'vitest';
import { registerVisionTools } from '../dist/tools/vision.js';

describe('Vision capability #5', () => {
  it('registers describe_screen and locate_element tools', () => {
    const names = [];
    registerVisionTools({
      registerTool(name) {
        names.push(name);
      },
    });
    expect(names).toEqual(['mterm_vision_describe_screen', 'mterm_vision_locate_element']);
  });
});
