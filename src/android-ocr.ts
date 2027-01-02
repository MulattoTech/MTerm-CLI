// SPDX-License-Identifier: MIT
// AI-Change: 2026-12-12-android-control (OpenAI / GPT-6 Luna High; self-reported)
import { spawn } from 'node:child_process';
import { ToolError, cancelled } from './errors.js';

const MAX_PNG_BYTES = 5 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 16 * 1024;
const MAX_OCR_MS = 20_000;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Constant PowerShell source, encoded as UTF-16LE for -EncodedCommand. The PNG
// stays on stdin; no path or caller-controlled text is interpreted as code.
const OCR_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.DataWriter, Windows.Storage.Streams, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType=WindowsRuntime]
function Await-WinRtOperation($operation, [Type]$resultType) {
  $method = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and $_.GetParameters().Count -eq 1
  } | Select-Object -First 1
  $task = $method.MakeGenericMethod(@($resultType)).Invoke($null, @($operation))
  $task.Wait()
  return $task.Result
}
$inputBytes = [Console]::OpenStandardInput()
$memory = New-Object System.IO.MemoryStream
$inputBytes.CopyTo($memory)
$png = $memory.ToArray()
$stream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
$writer = New-Object Windows.Storage.Streams.DataWriter($stream)
$writer.WriteBytes($png)
Await-WinRtOperation ($writer.StoreAsync()) ([uint32]) | Out-Null
$stream.Seek(0)
$decoder = Await-WinRtOperation ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$width = [uint64]$decoder.PixelWidth
$height = [uint64]$decoder.PixelHeight
if ($width -eq 0 -or $height -eq 0 -or $width -gt 8000 -or $height -gt 8000 -or ($width * $height) -gt 20000000) { throw 'Image dimensions exceed the OCR limit.' }
$bitmap = Await-WinRtOperation ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $engine) { throw 'Windows OCR language is unavailable.' }
$result = Await-WinRtOperation ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
$text = [string]$result.Text
if ($text.Length -gt 3000) { $text = $text.Substring(0, 3000) }
[Console]::Out.Write($text)
`;
const OCR_COMMAND = Buffer.from(OCR_SCRIPT, 'utf16le').toString('base64');

function fail(code: string, message: string): never {
  throw new ToolError(code, message);
}

function ocrProcess(png: Buffer, signal?: AbortSignal): Promise<string> {
  cancelled(signal);
  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows';
  const powershell = `${systemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(
        powershell,
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', OCR_COMMAND],
        {
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'ignore'],
        },
      );
    } catch {
      reject(new ToolError('OCR_FAILED', 'Windows OCR could not be started.'));
      return;
    }

    let output = Buffer.alloc(0);
    let settled = false;
    let stopError: ToolError | undefined;
    const finish = (error?: Error, text?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else resolve(text ?? '');
    };
    const stop = (error: ToolError) => {
      stopError = error;
      child.stdin.destroy();
      child.kill();
    };
    const onAbort = () => {
      stop(new ToolError('CANCELLED', 'Operation cancelled.'));
    };
    const timer = setTimeout(() => {
      stop(new ToolError('OCR_TIMEOUT', 'Windows OCR exceeded its time limit.'));
    }, MAX_OCR_MS);
    timer.unref();
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) {
      onAbort();
      return;
    }

    child.stdout.on('data', (chunk: Buffer) => {
      if (settled) return;
      if (output.length + chunk.length > MAX_OUTPUT_BYTES) {
        stop(new ToolError('OCR_OUTPUT_LIMIT', 'Windows OCR output exceeded its size limit.'));
        return;
      }
      output = Buffer.concat([output, chunk]);
    });
    child.stdin.on('error', () => {
      // A child that has already exited is reported through its close event.
    });
    child.once('error', () => finish(new ToolError('OCR_FAILED', 'Windows OCR could not be started.')));
    child.once('close', (code: number | null) => {
      if (settled) return;
      if (stopError) return finish(stopError);
      if (signal?.aborted) return finish(new ToolError('CANCELLED', 'Operation cancelled.'));
      if (code !== 0) return finish(new ToolError('OCR_FAILED', 'Windows OCR could not read this image.'));
      finish(undefined, output.toString('utf8').slice(0, 3000));
    });
    child.stdin.end(png);
  });
}

/** Recognize visible text from a bounded PNG using Windows' built-in OCR. */
export async function windowsOcr(png: Buffer, signal?: AbortSignal): Promise<string> {
  cancelled(signal);
  if (!Buffer.isBuffer(png) || png.length < PNG_SIGNATURE.length || png.length > MAX_PNG_BYTES)
    fail('INVALID_ARGUMENT', 'A PNG image within the 5 MiB limit is required.');
  if (!png.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE))
    fail('INVALID_ARGUMENT', 'A PNG image within the 5 MiB limit is required.');
  if (process.platform !== 'win32') fail('UNSUPPORTED_PLATFORM', 'Windows OCR is available only on Windows.');
  return ocrProcess(png, signal);
}
