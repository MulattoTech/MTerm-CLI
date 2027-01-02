// SPDX-License-Identifier: MIT
// Inspired by Playwright MCP (Apache-2.0); see docs/SECURITY.md.
// Opt-in only (--allow-browser). A fresh headless profile: no user cookies, no downloads.
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { Browser, BrowserType, Page } from 'playwright';
import type { RootPolicy } from '../policy.js';
import { ToolError, cancelled, fail } from '../errors.js';

const timeoutMs = z.number().int().min(100).max(30000).default(10000);
const selector = z.string().min(1).max(512);
const MAX_NODES = 2000;
// Starting a browser can take far longer than an action, above all the first time on a busy machine.
const START_MS = 60000;

export const browserSchemas = {
  navigate: z.strictObject({
    url: z
      .string()
      .min(1)
      .max(2048)
      .refine((value) => /^https?:\/\//i.test(value), 'Only http and https URLs are allowed.'),
    waitUntil: z.enum(['load', 'domcontentloaded', 'networkidle']).default('domcontentloaded'),
  }),
  click: z.strictObject({ selector, timeoutMs }),
  type: z.strictObject({
    selector,
    text: z.string().max(16384),
    clearFirst: z.boolean().default(true),
    timeoutMs,
  }),
  screenshot: z.strictObject({
    outPath: z.string().min(1).max(4096).optional(),
    fullPage: z.boolean().default(false),
  }),
  snapshot: z.strictObject({ maxDepth: z.number().int().min(1).max(12).default(6) }),
  evaluate: z.strictObject({ script: z.string().min(1).max(16384), timeoutMs }),
  close: z.strictObject({}),
};

async function loadChromium(): Promise<BrowserType> {
  try {
    return (await import('playwright')).chromium;
  } catch {
    return fail(
      'BROWSER_UNAVAILABLE',
      'Browser control needs the optional playwright package (npm install playwright).',
    );
  }
}

export class BrowserController {
  private launching: Promise<Browser> | undefined;
  private page: Page | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly policy: RootPolicy,
    private readonly allowWrite: boolean,
    private readonly load: () => Promise<BrowserType> = loadChromium,
  ) {}

  private async launch(): Promise<Browser> {
    const chromium = await this.load();
    // The bundled browser first, then an installed one, so nothing is downloaded here.
    for (const options of [{}, { channel: 'msedge' }, { channel: 'chrome' }]) {
      try {
        return await chromium.launch({ headless: true, ...options });
      } catch {
        /* try the next installed browser */
      }
    }
    return fail('BROWSER_UNAVAILABLE', 'No Chromium, Edge or Chrome could be started.');
  }

  private async activePage(signal?: AbortSignal): Promise<Page> {
    cancelled(signal);
    const browser = await (this.launching ??= this.launch().catch((error) => {
      this.launching = undefined;
      throw error;
    }));
    if (!browser.isConnected()) {
      this.launching = undefined;
      this.page = undefined;
      return this.activePage(signal);
    }
    if (!this.page || this.page.isClosed()) {
      const context = browser.contexts()[0] ?? (await browser.newContext({ acceptDownloads: false }));
      this.page = await context.newPage();
    }
    cancelled(signal);
    return this.page;
  }

  /**
   * Actions share one page, so they take turns: stopping one never pulls the browser from under another.
   * Starting the browser has its own allowance, then the action has its limit. A timeout or cancel
   * closes the browser so nothing keeps running.
   */
  private run<T>(
    signal: AbortSignal | undefined,
    limit: number,
    action: (page: Page) => Promise<T>,
  ): Promise<T> {
    const turn = this.queue.then(() => this.bounded(signal, limit, action));
    this.queue = turn.catch(() => {});
    return turn;
  }

  private async bounded<T>(
    signal: AbortSignal | undefined,
    limit: number,
    action: (page: Page) => Promise<T>,
  ): Promise<T> {
    cancelled(signal);
    let timer: NodeJS.Timeout | undefined;
    let abort: (() => void) | undefined;
    let started = () => {};
    const stopped = new Promise<never>((_, reject) => {
      const stop = (code: string, message: string) => {
        void this.close();
        reject(new ToolError(code, message));
      };
      const expire = () => stop('BROWSER_TIMEOUT', 'Browser action timed out.');
      timer = setTimeout(expire, START_MS);
      started = () => {
        clearTimeout(timer);
        timer = setTimeout(expire, limit);
      };
      abort = () => stop('CANCELLED', 'Operation cancelled.');
      signal?.addEventListener('abort', abort, { once: true });
    });
    try {
      const page = await Promise.race([this.activePage(signal), stopped]);
      started();
      return await Promise.race([action(page), stopped]);
    } catch (error) {
      if (error instanceof ToolError) throw error;
      return fail(
        'BROWSER_ERROR',
        String((error as Error).message)
          .split('\n')[0]!
          .slice(0, 200),
      );
    } finally {
      clearTimeout(timer);
      if (abort) signal?.removeEventListener('abort', abort);
    }
  }

  navigate(input: unknown, signal?: AbortSignal) {
    const a = browserSchemas.navigate.parse(input);
    return this.run(signal, 25000, async (page) => {
      const response = await page.goto(a.url, { waitUntil: a.waitUntil, timeout: 20000 });
      return { url: page.url(), title: await page.title(), status: response?.status() ?? null };
    });
  }

  click(input: unknown, signal?: AbortSignal) {
    const a = browserSchemas.click.parse(input);
    return this.run(signal, a.timeoutMs + 5000, async (page) => {
      await page.locator(a.selector).first().click({ timeout: a.timeoutMs });
      return { clicked: true, url: page.url() };
    });
  }

  type(input: unknown, signal?: AbortSignal) {
    const a = browserSchemas.type.parse(input);
    return this.run(signal, a.timeoutMs + 5000, async (page) => {
      const target = page.locator(a.selector).first();
      if (a.clearFirst) await target.fill(a.text, { timeout: a.timeoutMs });
      else await target.pressSequentially(a.text, { timeout: a.timeoutMs });
      return { typed: true, length: a.text.length };
    });
  }

  async screenshot(input: unknown, signal?: AbortSignal) {
    const a = browserSchemas.screenshot.parse(input);
    let target: string | undefined;
    if (a.outPath !== undefined) {
      if (!this.allowWrite) fail('WRITE_DISABLED', 'Saving a screenshot needs --allow-write.');
      if (path.extname(a.outPath).toLowerCase() !== '.png')
        fail('INVALID_ARGUMENT', 'Screenshot files must end in .png.');
      target = await this.policy.resolve(a.outPath, true);
    }
    const image = await this.run(signal, 20000, (page) => page.screenshot({ fullPage: a.fullPage }));
    if (!target) return { saved: false, mimeType: 'image/png', base64: image.toString('base64') };
    // Checked again here, as a folder could have been swapped for a link while the page was drawn.
    if ((await this.policy.resolve(a.outPath!, true)) !== target)
      fail('WRITE_FAILED', 'The screenshot folder changed while it was being taken.');
    // 'wx' never overwrites an existing file.
    await fs.writeFile(target, image, { flag: 'wx' }).catch(() => {
      fail('WRITE_FAILED', 'The screenshot file already exists or cannot be created.');
    });
    return { saved: true, path: this.policy.relative(target) };
  }

  snapshot(input: unknown, signal?: AbortSignal) {
    const a = browserSchemas.snapshot.parse(input);
    return this.run(signal, 15000, async (page) => {
      const tree = await page.evaluate(
        ({ maxDepth, maxNodes }) => {
          let left = maxNodes;
          let dropped = false;
          function walk(el: Element, depth: number): Record<string, unknown> | null {
            if (depth > maxDepth || left-- <= 0) {
              dropped = true;
              return null;
            }
            const role = el.getAttribute('role') || el.tagName.toLowerCase();
            const name = (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 120);
            if (el.children.length > 100) dropped = true;
            const children = Array.from(el.children)
              .slice(0, 100)
              .map((child) => walk(child, depth + 1))
              .filter(Boolean);
            return { role, name, ...(children.length ? { children } : {}) };
          }
          const result = document.body ? walk(document.body, 0) : null;
          return { root: result, truncated: dropped };
        },
        { maxDepth: a.maxDepth, maxNodes: MAX_NODES },
      );
      return { url: page.url(), tree };
    });
  }

  evaluate(input: unknown, signal?: AbortSignal) {
    const a = browserSchemas.evaluate.parse(input);
    return this.run(signal, a.timeoutMs, async (page) => {
      const value: unknown = await page.evaluate(a.script);
      return { url: page.url(), value: value ?? null };
    });
  }

  async close() {
    const launching = this.launching;
    this.launching = undefined;
    this.page = undefined;
    if (launching) await launching.then((browser) => browser.close()).catch(() => {});
    return { closed: true };
  }
}
