// SPDX-License-Identifier: MIT
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import type { FileService } from '../files.js';
import { ignored, privateName } from '../policy.js';
import { cancelled, fail, safeError } from '../errors.js';

const MAX_CANDIDATE_FILES = 1000;

export const codeSearchSchemas = {
  searchCode: z.strictObject({
    path: z.string().min(1).max(4096).default('.'),
    query: z.string().min(1).max(256),
    maxResults: z.number().int().min(1).max(200).default(50),
    maxDepth: z.number().int().min(0).max(16).default(10),
  }),
  readRange: z.strictObject({
    path: z.string().min(1).max(4096),
    startLine: z.number().int().min(1).max(1000000).default(1),
    endLine: z.number().int().min(1).max(1000000).optional(),
  }),
  symbolDefinition: z.strictObject({
    path: z.string().min(1).max(4096).default('.'),
    symbol: z
      .string()
      .min(1)
      .max(128)
      .regex(/^[a-zA-Z_$][a-zA-Z0-9_$]*$/),
    maxResults: z.number().int().min(1).max(100).default(25),
  }),
};

const CODE_EXTS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.ps1',
  '.psm1',
  '.go',
  '.rs',
  '.java',
  '.cs',
  '.json',
  '.md',
]);

async function scanSourceFiles(
  files: FileService,
  dirPath: string,
  depth: number,
  maxDepth: number,
  out: string[],
  signal?: AbortSignal,
): Promise<void> {
  cancelled(signal);
  if (out.length >= MAX_CANDIDATE_FILES || depth > maxDepth) return;
  const dir = await fs.opendir(dirPath);
  for await (const entry of dir) {
    cancelled(signal);
    if (out.length >= MAX_CANDIDATE_FILES) return;
    if (entry.isSymbolicLink() || privateName(entry.name) || ignored.has(entry.name.toLowerCase())) continue;
    const full = path.join(dirPath, entry.name);
    let resolved: string;
    try {
      resolved = await files.policy.resolve(files.policy.relative(full));
    } catch {
      continue;
    }
    if (entry.isFile() && CODE_EXTS.has(path.extname(entry.name).toLowerCase())) {
      out.push(resolved);
    } else if (entry.isDirectory() && depth < maxDepth) {
      await scanSourceFiles(files, resolved, depth + 1, maxDepth, out, signal);
    }
  }
}

export async function searchCodebase(files: FileService, input: unknown, signal?: AbortSignal) {
  const parsed = codeSearchSchemas.searchCode.parse(input);
  const root = await files.policy.resolve(parsed.path);
  const candidates: string[] = [];
  await scanSourceFiles(files, root, 0, parsed.maxDepth, candidates, signal);
  const matches: Array<{ path: string; line: number; text: string }> = [];
  const q = parsed.query.toLowerCase();
  for (const file of candidates) {
    cancelled(signal);
    if (matches.length >= parsed.maxResults) break;
    try {
      const doc = await files.read({ path: files.policy.relative(file) });
      const lines = doc.text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (lines[i]!.toLowerCase().includes(q)) {
          matches.push({ path: doc.path, line: i + 1, text: lines[i]!.slice(0, 300) });
          if (matches.length >= parsed.maxResults) break;
        }
      }
    } catch {
      // Skip binary or unreadable files
    }
  }
  return { root: files.policy.relative(root), query: parsed.query, matches };
}

export async function readFileLineRange(files: FileService, input: unknown, signal?: AbortSignal) {
  cancelled(signal);
  const parsed = codeSearchSchemas.readRange.parse(input);
  const doc = await files.read({ path: parsed.path });
  const lines = doc.text.split(/\r?\n/);
  const end = parsed.endLine ?? Math.min(lines.length, parsed.startLine + 100);
  if (end < parsed.startLine) fail('INVALID_ARGUMENT', 'endLine must be greater than or equal to startLine.');
  const slice = lines
    .slice(parsed.startLine - 1, end)
    .map((text, idx) => ({ line: parsed.startLine + idx, text }));
  return {
    path: doc.path,
    startLine: parsed.startLine,
    endLine: Math.min(end, lines.length),
    totalLines: lines.length,
    lines: slice,
  };
}

export async function findSymbolDefinitions(files: FileService, input: unknown, signal?: AbortSignal) {
  const parsed = codeSearchSchemas.symbolDefinition.parse(input);
  const root = await files.policy.resolve(parsed.path);
  const candidates: string[] = [];
  await scanSourceFiles(files, root, 0, 10, candidates, signal);
  const escaped = parsed.symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const defRegex = new RegExp(
    `\\b(function|class|interface|type|const|let|var|def|fn|struct|enum)\\s+${escaped}\\b`,
  );
  const definitions: Array<{ path: string; line: number; signature: string }> = [];
  for (const file of candidates) {
    cancelled(signal);
    if (definitions.length >= parsed.maxResults) break;
    try {
      const doc = await files.read({ path: files.policy.relative(file) });
      const lines = doc.text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (defRegex.test(lines[i]!)) {
          definitions.push({ path: doc.path, line: i + 1, signature: lines[i]!.trim().slice(0, 240) });
          if (definitions.length >= parsed.maxResults) break;
        }
      }
    } catch {
      // Skip unreadable files
    }
  }
  return { root: files.policy.relative(root), symbol: parsed.symbol, definitions };
}

function formatResult(payload: unknown, isError = false) {
  const text = JSON.stringify(payload);
  return {
    content: [{ type: 'text' as const, text }],
    structuredContent: payload as Record<string, unknown>,
    isError,
  };
}

export function registerCodeSearchTools(server: McpServer, files: FileService): void {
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
    'mterm_code_search',
    {
      description: 'Search across source files within trusted roots with line numbers.',
      inputSchema: codeSearchSchemas.searchCode,
      annotations: { readOnlyHint: true },
    },
    wrap((a, s) => searchCodebase(files, a, s)),
  );
  server.registerTool(
    'mterm_code_read_range',
    {
      description: 'Read a specific 1-based line range from a source file within trusted roots.',
      inputSchema: codeSearchSchemas.readRange,
      annotations: { readOnlyHint: true },
    },
    wrap((a, s) => readFileLineRange(files, a, s)),
  );
  server.registerTool(
    'mterm_code_symbol_definition',
    {
      description:
        'Find symbol definitions (functions, classes, types, interfaces, variables) across trusted roots.',
      inputSchema: codeSearchSchemas.symbolDefinition,
      annotations: { readOnlyHint: true },
    },
    wrap((a, s) => findSymbolDefinitions(files, a, s)),
  );
}
