// SPDX-License-Identifier: MIT
// Inspired by Playwright MCP (Apache-2.0); see NOTICE for attribution.
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { chromium, type Browser, type Page } from 'playwright';
import type { McpServer } from '@modelcontextprotocol/server';
import type { RootPolicy } from '../policy.js';
import { cancelled, fail, safeError } from '../errors.js';

const urlSchema = z
  .string()
  .min(1)
  .max(2048)
  .refine((value) => /^https?:\/\//i.test(value), 'Only http and https URLs are allowed.');

export const browserToolSchemas = {
  navigate: z.strictObject({
    url: urlSchema,
    waitUntil: z.enum(['load', 'domcontentloaded', 'networkidle']).default('domcontentloaded'),
  }),
  click: z.strictObject({
    selector: z.string().min(1).max(512),
    timeoutMs: z.number().int().min(100).max(30000).default(10000),
  }),
  type: z.strictObject({
    selector: z.string().min(1).max(512),
    text: z.string().max(16384),
    clearFirst: z.boolean().default(true),
    timeoutMs: z.number().int().min(100).max(30000).default(10000),
  }),
  screenshot: z.strictObject({
    outPath: z.string().min(1).max(4096).optional(),
    fullPage: z.boolean().default(false),
  }),
  snapshot: z.strictObject({
    maxDepth: z.number().int().min(1).max(12).default(6),
  }),
  evaluate: z.strictObject({
    script: z.string().min(1).max(16384),
  }),
  close: z.strictObject({}),
};

export class BrowserController {
  private browser: Browser | null = null;
  private page: Page | null = null;

  constructor(private readonly policy?: RootPolicy) {}

  private async ensurePage(signal?: AbortSignal): Promise<Page> {
    cancelled(signal);
    if (!this.browser || !this.browser.isConnected()) {
      this.browser = await chromium.launch({ headless: true });
      const context = await this.browser.newContext();
      this.page = await context.newPage();
    }
    if (!this.page || this.page.isClosed()) {
      const context = this.browser.contexts()[0] ?? (await this.browser.newContext());
      this.page = await context.newPage();
    }
    return this.page;
  }

  async navigate(input: unknown, signal?: AbortSignal) {
    const parsed = browserToolSchemas.navigate.parse(input);
    const page = await this.ensurePage(signal);
    cancelled(signal);
    const response = await page.goto(parsed.url, { waitUntil: parsed.waitUntil, timeout: 20000 });
    return { url: page.url(), title: await page.title(), status: response?.status() ?? null };
  }

  async click(input: unknown, signal?: AbortSignal) {
    const parsed = browserToolSchemas.click.parse(input);
    const page = await this.ensurePage(signal);
    cancelled(signal);
    await page.locator(parsed.selector).first().click({ timeout: parsed.timeoutMs });
    return { clicked: true, selector: parsed.selector, url: page.url() };
  }

  async type(input: unknown, signal?: AbortSignal) {
    const parsed = browserToolSchemas.type.parse(input);
    const page = await this.ensurePage(signal);
    cancelled(signal);
    const loc = page.locator(parsed.selector).first();
    if (parsed.clearFirst) await loc.fill(parsed.text, { timeout: parsed.timeoutMs });
    else await loc.type(parsed.text, { timeout: parsed.timeoutMs });
    return { typed: true, selector: parsed.selector, length: parsed.text.length };
  }

  async screenshot(input: unknown, signal?: AbortSignal) {
    const parsed = browserToolSchemas.screenshot.parse(input);
    const page = await this.ensurePage(signal);
    cancelled(signal);
    if (parsed.outPath) {
      const target = this.policy ? await this.policy.resolve(parsed.outPath, true) : path.resolve(parsed.outPath);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await page.screenshot({ path: target, fullPage: parsed.fullPage });
      return { saved: true, path: this.policy ? this.policy.relative(target) : target };
    }
    const buf = await page.screenshot({ fullPage: parsed.fullPage });
    return { saved: false, mimeType: 'image/png', base64: buf.toString('base64') };
  }

  async snapshot(input: unknown, signal?: AbortSignal) {
    const parsed = browserToolSchemas.snapshot.parse(input);
    const page = await this.ensurePage(signal);
    cancelled(signal);
    const tree = await page.evaluate((maxDepth) => {
      function walk(el: Element | null, depth: number): Record<string, unknown> | null {
        if (!el || depth > maxDepth) return null;
        const role = el.getAttribute('role') || el.tagName.toLowerCase();
        const name = (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 120);
        const children: unknown[] = [];
        for (const child of Array.from(el.children).slice(0, 100)) {
          const node = walk(child, depth + 1);
          if (node) children.push(node);
        }
        return { role, name, ...(children.length ? { children } : {}) };
      }
      return walk(document.body, 0);
    }, parsed.maxDepth);
    return { url: page.url(), tree };
  }

  async evaluate(input: unknown, signal?: AbortSignal) {
    const parsed = browserToolSchemas.evaluate.parse(input);
    const page = await this.ensurePage(signal);
    cancelled(signal);
    const value = await page.evaluate(parsed.script);
    return { url: page.url(), value };
  }

  async close() {
    if (this.browser) {
      await this.browser.close().catch(() => {});
      this.browser = null;
      this.page = null;
    }
    return { closed: true };
  }
}

function formatResult(payload: unknown, isError = false) {
  const text = JSON.stringify(payload);
  return { content: [{ type: 'text' as const, text }], structuredContent: payload as Record<string, unknown>, isError };
}

export function registerBrowserTools(server: McpServer, policy?: RootPolicy): BrowserController {
  const controller = new BrowserController(policy);
  const wrap =
    (handler: (args: unknown, signal: AbortSignal) => Promise<unknown>) =>
    async (args: unknown, ctx: { mcpReq?: { signal?: AbortSignal } }) => {
      try {
        return formatResult(await handler(args, ctx?.mcpReq?.signal as AbortSignal), false);
      } catch (err) {
        return formatResult({ ok: false, error: safeError(err) }, true);
      }
    };

  server.registerTool('mterm_browser_navigate', { description: 'Navigate headless Chromium to an http/https URL.', inputSchema: browserToolSchemas.navigate, annotations: { readOnlyHint: false, openWorldHint: true } }, wrap((a, s) => controller.navigate(a, s)));
  server.registerTool('mterm_browser_click', { description: 'Click an element matching a CSS or text selector in the active page.', inputSchema: browserToolSchemas.click, annotations: { readOnlyHint: false, destructiveHint: true } }, wrap((a, s) => controller.click(a, s)));
  server.registerTool('mterm_browser_type', { description: 'Type or fill text into an element matching a selector.', inputSchema: browserToolSchemas.type, annotations: { readOnlyHint: false, destructiveHint: true } }, wrap((a, s) => controller.type(a, s)));
  server.registerTool('mterm_browser_screenshot', { description: 'Capture a PNG screenshot of the active browser page.', inputSchema: browserToolSchemas.screenshot, annotations: { readOnlyHint: true } }, wrap((a, s) => controller.screenshot(a, s)));
  server.registerTool('mterm_browser_snapshot', { description: 'Extract a bounded accessibility/DOM tree snapshot from the active page.', inputSchema: browserToolSchemas.snapshot, annotations: { readOnlyHint: true } }, wrap((a, s) => controller.snapshot(a, s)));
  server.registerTool('mterm_browser_evaluate', { description: 'Evaluate a JavaScript expression in the active page context.', inputSchema: browserToolSchemas.evaluate, annotations: { readOnlyHint: false, destructiveHint: true } }, wrap((a, s) => controller.evaluate(a, s)));
  server.registerTool('mterm_browser_close', { description: 'Close the active headless browser instance.', inputSchema: browserToolSchemas.close, annotations: { readOnlyHint: true } }, wrap((a, s) => controller.close()));
  return controller;
}
