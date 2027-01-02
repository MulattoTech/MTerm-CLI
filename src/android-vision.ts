// SPDX-License-Identifier: MIT
// Modified: 2026-12-12-android-control; optional scoped Android integration.
import { deflateSync, inflateSync } from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const MAX_PIXELS = 16_000_000;
const PREVIEW_EDGE = 320;
const MAX_PREVIEW_BYTES = 340 * 1024;

const crcTable = new Uint32Array(256);
for (let value = 0; value < crcTable.length; value++) {
  let crc = value;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  crcTable[value] = crc >>> 0;
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = (crc >>> 8) ^ (crcTable[(crc ^ byte) & 0xff] ?? 0);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const name = Buffer.from(type, 'ascii');
  const length = Buffer.allocUnsafe(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.allocUnsafe(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, checksum]);
}

function paeth(left: number, up: number, upperLeft: number): number {
  const estimate = left + up - upperLeft;
  const leftDistance = Math.abs(estimate - left);
  const upDistance = Math.abs(estimate - up);
  const upperLeftDistance = Math.abs(estimate - upperLeft);
  return leftDistance <= upDistance && leftDistance <= upperLeftDistance
    ? left
    : upDistance <= upperLeftDistance
      ? up
      : upperLeft;
}

function encodeRgb(width: number, height: number, pixels: Uint8Array): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const stride = width * 3;
  const scanlines = Buffer.allocUnsafe(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const offset = y * (stride + 1);
    scanlines[offset] = 0;
    Buffer.from(pixels.buffer, pixels.byteOffset + y * stride, stride).copy(scanlines, offset + 1);
  }
  const result = Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(scanlines, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  if (result.length >= MAX_PREVIEW_BYTES) throw new Error('PNG preview exceeds the size limit');
  return result;
}

export interface DecodedFrame {
  width: number;
  height: number;
  rgb(x: number, y: number): [number, number, number];
  preview(): Buffer;
}

/** Decodes a non-interlaced, 8-bit RGB/RGBA PNG such as Android screencap output. */
export function decodeFrame(png: Buffer): DecodedFrame {
  if (
    !Buffer.isBuffer(png) ||
    png.length < PNG_SIGNATURE.length ||
    !png.subarray(0, 8).equals(PNG_SIGNATURE)
  ) {
    throw new Error('Invalid PNG signature');
  }

  let offset = PNG_SIGNATURE.length;
  let width = 0;
  let height = 0;
  let channels = 0;
  let sawHeader = false;
  let sawPalette = false;
  let sawData = false;
  let dataEnded = false;
  let sawEnd = false;
  const compressed: Buffer[] = [];

  while (offset < png.length) {
    if (png.length - offset < 12) throw new Error('Truncated PNG chunk');
    const length = png.readUInt32BE(offset);
    const typeBytes = png.subarray(offset + 4, offset + 8);
    const type = typeBytes.toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    const chunkEnd = dataEnd + 4;
    if (dataEnd > png.length || chunkEnd > png.length) throw new Error('Truncated PNG chunk data');
    const data = png.subarray(dataStart, dataEnd);
    if (crc32(png.subarray(offset + 4, dataEnd)) !== png.readUInt32BE(dataEnd)) {
      throw new Error(`Invalid PNG ${type} checksum`);
    }

    if (!sawHeader && type !== 'IHDR') throw new Error('PNG IHDR must be first');
    if (type === 'IHDR') {
      if (sawHeader || data.length !== 13) throw new Error('Invalid PNG IHDR');
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const bitDepth = data[8];
      const colorType = data[9];
      if (!width || !height || width * height > MAX_PIXELS)
        throw new Error('PNG dimensions are out of bounds');
      if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6))
        throw new Error('Only 8-bit RGB/RGBA PNG is supported');
      if (data[10] !== 0 || data[11] !== 0 || data[12] !== 0)
        throw new Error('Unsupported PNG compression, filter, or interlace method');
      channels = colorType === 6 ? 4 : 3;
      sawHeader = true;
    } else if (type === 'PLTE') {
      if (sawPalette || sawData || data.length === 0 || data.length > 768 || data.length % 3 !== 0) {
        throw new Error('Invalid PNG palette');
      }
      sawPalette = true;
    } else if (type === 'IDAT') {
      if (dataEnded) throw new Error('PNG IDAT chunks must be consecutive');
      sawData = true;
      compressed.push(data);
    } else if (type === 'IEND') {
      if (data.length !== 0 || !sawData) throw new Error('Invalid PNG IEND');
      sawEnd = true;
      offset = chunkEnd;
      break;
    } else {
      if (sawData) dataEnded = true;
      if ((typeBytes[0]! & 0x20) === 0 && type !== 'PLTE')
        throw new Error(`Unsupported critical PNG chunk ${type}`);
    }

    if (sawData && type !== 'IDAT') dataEnded = true;
    offset = chunkEnd;
  }
  if (!sawEnd || offset !== png.length) throw new Error('PNG is missing IEND or has trailing data');

  const stride = width * channels;
  const expectedLength = height * (stride + 1);
  let filtered: Buffer;
  try {
    filtered = inflateSync(Buffer.concat(compressed), { maxOutputLength: expectedLength });
  } catch {
    throw new Error('Invalid or oversized PNG image data');
  }
  if (filtered.length !== expectedLength) throw new Error('PNG image data has an invalid length');

  const samples = Buffer.allocUnsafe(height * stride);
  for (let y = 0; y < height; y++) {
    const sourceOffset = y * (stride + 1);
    const targetOffset = y * stride;
    const filter = filtered[sourceOffset];
    if (filter === undefined || filter > 4) throw new Error('Unsupported PNG row filter');
    for (let x = 0; x < stride; x++) {
      const raw = filtered[sourceOffset + x + 1];
      if (raw === undefined) throw new Error('Truncated PNG scanline');
      const left = x >= channels ? samples[targetOffset + x - channels]! : 0;
      const up = y > 0 ? samples[targetOffset + x - stride]! : 0;
      const upperLeft = y > 0 && x >= channels ? samples[targetOffset + x - stride - channels]! : 0;
      const predictor =
        filter === 1
          ? left
          : filter === 2
            ? up
            : filter === 3
              ? Math.floor((left + up) / 2)
              : filter === 4
                ? paeth(left, up, upperLeft)
                : 0;
      samples[targetOffset + x] = (raw + predictor) & 0xff;
    }
  }

  const rgb = new Uint8Array(width * height * 3);
  for (let pixel = 0; pixel < width * height; pixel++) {
    const source = pixel * channels;
    const target = pixel * 3;
    rgb[target] = samples[source]!;
    rgb[target + 1] = samples[source + 1]!;
    rgb[target + 2] = samples[source + 2]!;
  }

  return {
    width,
    height,
    rgb(x: number, y: number): [number, number, number] {
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= width || y >= height) {
        throw new RangeError('Pixel coordinates must be integer indices inside the frame');
      }
      const index = (y * width + x) * 3;
      return [rgb[index]!, rgb[index + 1]!, rgb[index + 2]!];
    },
    preview(): Buffer {
      const scale = PREVIEW_EDGE / Math.max(width, height);
      const previewWidth = Math.max(1, Math.round(width * scale));
      const previewHeight = Math.max(1, Math.round(height * scale));
      const previewPixels = new Uint8Array(previewWidth * previewHeight * 3);
      for (let y = 0; y < previewHeight; y++) {
        const sourceY = Math.min(height - 1, Math.floor(((y + 0.5) * height) / previewHeight));
        for (let x = 0; x < previewWidth; x++) {
          const sourceX = Math.min(width - 1, Math.floor(((x + 0.5) * width) / previewWidth));
          const source = (sourceY * width + sourceX) * 3;
          const target = (y * previewWidth + x) * 3;
          previewPixels[target] = rgb[source]!;
          previewPixels[target + 1] = rgb[source + 1]!;
          previewPixels[target + 2] = rgb[source + 2]!;
        }
      }
      return encodeRgb(previewWidth, previewHeight, previewPixels);
    },
  };
}
