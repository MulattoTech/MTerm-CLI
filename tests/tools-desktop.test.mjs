// SPDX-License-Identifier: MIT
import { describe, it, expect } from 'vitest';
import { desktopWindowAction, registerDesktopTools } from '../dist/tools/desktop.js';

describe('Desktop capability #4', () => {
  it('lists windows via desktopWindowAction without throwing', async () => {
    const res = await desktopWindowAction({ action: 'list' });
    expect(res.action).toBe('list');
    expect(typeof res.output).toBe('string');
  }, 20000);

  it('registers all 7 desktop tools via registerDesktopTools', () => {
    const names = [];
    registerDesktopTools({
      registerTool(name) {
        names.push(name);
      },
    });
    expect(names).toEqual([
      'mterm_desktop_screenshot',
      'mterm_desktop_click',
      'mterm_desktop_type',
      'mterm_desktop_hotkey',
      'mterm_desktop_window',
      'mterm_desktop_clipboard_read',
      'mterm_desktop_clipboard_write',
    ]);
  });
});
