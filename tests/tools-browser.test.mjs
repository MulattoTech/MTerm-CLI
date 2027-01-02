// SPDX-License-Identifier: MIT
import { describe, it, expect, afterAll } from 'vitest';
import { BrowserController, registerBrowserTools } from '../dist/tools/browser.js';

describe('BrowserController capability #3', () => {
  const controller = new BrowserController();

  afterAll(async () => {
    await controller.close();
  });

  it('evaluates JS, captures snapshot and screenshot, and closes cleanly', async () => {
    const val = await controller.evaluate({
      script: '(() => { document.body.innerHTML = "<button aria-label=\\"Submit Action\\">Go</button>"; return 2 + 2; })()',
    });
    expect(val.value).toBe(4);

    const snap = await controller.snapshot({ maxDepth: 4 });
    expect(JSON.stringify(snap.tree)).toContain('Submit Action');

    await controller.click({ selector: 'button' });
    const shot = await controller.screenshot({ fullPage: false });
    expect(shot.mimeType).toBe('image/png');
    expect(shot.base64.length).toBeGreaterThan(100);

    const closed = await controller.close();
    expect(closed.closed).toBe(true);
  }, 30000);

  it('registers all 7 browser tools via registerBrowserTools', () => {
    const names = [];
    registerBrowserTools({
      registerTool(name) {
        names.push(name);
      },
    });
    expect(names).toEqual([
      'mterm_browser_navigate',
      'mterm_browser_click',
      'mterm_browser_type',
      'mterm_browser_screenshot',
      'mterm_browser_snapshot',
      'mterm_browser_evaluate',
      'mterm_browser_close',
    ]);
  });
});
