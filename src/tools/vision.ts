// SPDX-License-Identifier: MIT
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import type { RootPolicy } from '../policy.js';
import { cancelled, fail, safeError } from '../errors.js';
import { desktopScreenshot } from './desktop.js';

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_VISION_PROTOCOLS = new Set(['https:', 'http:']);

export const visionToolSchemas = {
  describeScreen: z.strictObject({
    imagePath: z.string().min(1).max(4096).optional(),
    prompt: z
      .string()
      .min(1)
      .max(2000)
      .default('Describe the visible screen layout, active windows, and text.'),
    modelEndpoint: z.string().url().max(1024).optional(),
    modelName: z.string().min(1).max(128).default('gpt-4o-mini'),
  }),
  locateElement: z.strictObject({
    description: z.string().min(1).max(1000),
    imagePath: z.string().min(1).max(4096).optional(),
    modelEndpoint: z.string().url().max(1024).optional(),
    modelName: z.string().min(1).max(128).default('gpt-4o-mini'),
  }),
};

function validateVisionEndpoint(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  if (!ALLOWED_VISION_PROTOCOLS.has(parsed.protocol)) {
    fail('INVALID_ENDPOINT', 'Vision endpoint must use http or https.');
  }
  return parsed.toString();
}

async function resolveImageBytes(
  policy: RootPolicy | undefined,
  imagePath: string | undefined,
  signal?: AbortSignal,
): Promise<{ path: string; bytes: number; sha256: string; base64: string }> {
  cancelled(signal);
  let target: string;
  if (imagePath) {
    target = policy ? await policy.resolve(imagePath) : path.resolve(imagePath);
  } else {
    const shot = await desktopScreenshot({}, signal);
    target = shot.path;
  }
  const buf = await fs.readFile(target);
  if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) {
    fail('INVALID_IMAGE', 'Image file must be non-empty and under 10 MiB.');
  }
  const sha256 = createHash('sha256').update(buf).digest('hex');
  return { path: target, bytes: buf.length, sha256, base64: buf.toString('base64') };
}

async function queryVisionEndpoint(
  endpoint: string,
  model: string,
  systemPrompt: string,
  userPrompt: string,
  base64Png: string,
  signal?: AbortSignal,
) {
  cancelled(signal);
  const safeEndpoint = validateVisionEndpoint(endpoint);
  const apiKey = process.env.MTERM_VISION_API_KEY || process.env.OPENAI_API_KEY || '';
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const response = await fetch(safeEndpoint, {
    method: 'POST',
    headers,
    signal,
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: [
            { type: 'text', text: userPrompt },
            { type: 'image_url', image_url: { url: `data:image/png;base64,${base64Png}` } },
          ],
        },
      ],
      max_tokens: 400,
    }),
  });
  if (!response.ok) fail('VISION_API_ERROR', `Vision endpoint returned HTTP ${response.status}.`);
  const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
  return data.choices?.[0]?.message?.content?.trim() ?? '';
}

export async function describeScreen(input: unknown, policy?: RootPolicy, signal?: AbortSignal) {
  const parsed = visionToolSchemas.describeScreen.parse(input);
  const img = await resolveImageBytes(policy, parsed.imagePath, signal);
  const endpoint = parsed.modelEndpoint || process.env.MTERM_VISION_ENDPOINT || '';
  if (!endpoint) {
    return {
      mode: 'capture-only',
      image: { path: img.path, bytes: img.bytes, sha256: img.sha256 },
      prompt: parsed.prompt,
      description: `Captured PNG (${img.bytes} bytes, sha256=${img.sha256.slice(0, 12)}). Configure modelEndpoint or MTERM_VISION_ENDPOINT for VLM/ONNX inference.`,
    };
  }
  const content = await queryVisionEndpoint(
    endpoint,
    parsed.modelName,
    'You are a precise desktop UI vision analyzer. Summarize visible windows, controls, and text accurately.',
    parsed.prompt,
    img.base64,
    signal,
  );
  return {
    mode: 'vision-api',
    model: parsed.modelName,
    image: { path: img.path, bytes: img.bytes, sha256: img.sha256 },
    description: content,
  };
}

export async function locateUiElement(input: unknown, policy?: RootPolicy, signal?: AbortSignal) {
  const parsed = visionToolSchemas.locateElement.parse(input);
  const img = await resolveImageBytes(policy, parsed.imagePath, signal);
  const endpoint = parsed.modelEndpoint || process.env.MTERM_VISION_ENDPOINT || '';
  if (!endpoint) {
    return {
      found: false,
      mode: 'capture-only',
      targetDescription: parsed.description,
      image: { path: img.path, bytes: img.bytes, sha256: img.sha256 },
      note: 'No vision endpoint configured; set modelEndpoint or MTERM_VISION_ENDPOINT to locate coordinates.',
    };
  }
  const raw = await queryVisionEndpoint(
    endpoint,
    parsed.modelName,
    'Return JSON only: {"found":boolean,"x":number,"y":number,"confidence":number,"label":string}.',
    `Locate UI element matching: ${parsed.description}`,
    img.base64,
    signal,
  );
  try {
    const cleaned = raw
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    const parsedCoords = JSON.parse(cleaned) as Record<string, unknown>;
    return { ...parsedCoords, image: { path: img.path, bytes: img.bytes, sha256: img.sha256 } };
  } catch {
    return {
      found: false,
      mode: 'raw-response',
      targetDescription: parsed.description,
      rawResponse: raw,
      image: { path: img.path, bytes: img.bytes, sha256: img.sha256 },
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

export function registerVisionTools(server: McpServer, policy?: RootPolicy): void {
  const wrap =
    (handler: (args: unknown, signal: AbortSignal) => Promise<unknown>) =>
    async (args: unknown, ctx: { mcpReq?: { signal?: AbortSignal } }) => {
      try {
        return formatResult(await handler(args, ctx?.mcpReq?.signal as AbortSignal), false);
      } catch (err) {
        return formatResult({ ok: false, error: safeError(err) }, true);
      }
    };

  server.registerTool(
    'mterm_vision_describe_screen',
    {
      description: 'Capture a screenshot or read an image and describe what is on screen.',
      inputSchema: visionToolSchemas.describeScreen,
      annotations: { readOnlyHint: true },
    },
    wrap((a, s) => describeScreen(a, policy, s)),
  );
  server.registerTool(
    'mterm_vision_locate_element',
    {
      description:
        'Locate a UI element on screen by visual description using a configured vision model endpoint.',
      inputSchema: visionToolSchemas.locateElement,
      annotations: { readOnlyHint: true },
    },
    wrap((a, s) => locateUiElement(a, policy, s)),
  );
}
