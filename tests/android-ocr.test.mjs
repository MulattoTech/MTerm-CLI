// SPDX-License-Identifier: MIT
// AI-Change: 2026-12-12-android-control (OpenAI / GPT-6 Luna High; self-reported)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { windowsOcr } from '../dist/android-ocr.js';

const powershell = path.join(
  process.env.SystemRoot ?? 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
);

async function syntheticTextPng(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-android-ocr-'));
  const image = path.join(directory, 'fixture.png');
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const script = String.raw`
Add-Type -AssemblyName System.Drawing
$bitmap = New-Object System.Drawing.Bitmap(1000, 220)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$graphics.Clear([System.Drawing.Color]::White)
$font = New-Object System.Drawing.Font('Arial', 52, [System.Drawing.FontStyle]::Bold)
$brush = [System.Drawing.Brushes]::Black
$graphics.DrawString('MTERM OCR TEST 12345', $font, $brush, 20, 60)
$bitmap.Save($env:MTERM_OCR_TEST_IMAGE, [System.Drawing.Imaging.ImageFormat]::Png)
$graphics.Dispose(); $font.Dispose(); $bitmap.Dispose()
`;
  const child = spawn(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true,
    env: { ...process.env, MTERM_OCR_TEST_IMAGE: image },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => (stderr = (stderr + chunk).slice(-2000)));
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  assert.equal(code, 0, `synthetic OCR image generation failed: ${stderr}`);
  return fs.readFile(image);
}

test(
  'Windows OCR extracts text from a synthetic screenshot and bounds the untrusted result',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const png = await syntheticTextPng(t);
    const text = await windowsOcr(png);
    assert.match(text, /MTERM\s+OCR\s+TEST\s+12345/i);
    assert.ok(text.length <= 3000);
  },
);

test('Windows OCR rejects malformed or oversized image input', async () => {
  await assert.rejects(windowsOcr(Buffer.from('not a PNG')), { code: 'INVALID_ARGUMENT' });
  await assert.rejects(windowsOcr(Buffer.alloc(5 * 1024 * 1024 + 1)), { code: 'INVALID_ARGUMENT' });
});

test('Windows OCR honors cancellation before starting a child process', async () => {
  await assert.rejects(windowsOcr(Buffer.alloc(0), AbortSignal.abort()), { code: 'CANCELLED' });
});

test('Windows OCR cancels a running child process', { skip: process.platform !== 'win32' }, async (t) => {
  const controller = new AbortController();
  const png = await syntheticTextPng(t);
  const pending = windowsOcr(png, controller.signal);
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(pending, { code: 'CANCELLED' });
});
