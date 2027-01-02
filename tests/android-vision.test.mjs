// SPDX-License-Identifier: MIT
// Modified: 2026-12-12-android-control; optional scoped Android integration.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { decodeFrame } from '../dist/android-vision.js';

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const name = Buffer.from(type);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, crc]);
}

function png(
  width,
  height,
  channels,
  pixels,
  filters = Array(height).fill(0),
  colorType = channels === 4 ? 6 : 2,
) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  const rows = [];
  const stride = width * channels;
  for (let y = 0; y < height; y++) {
    const filter = filters[y];
    const row = Buffer.alloc(stride + 1);
    row[0] = filter;
    for (let i = 0; i < stride; i++) {
      const value = pixels[y * stride + i];
      const left = i >= channels ? pixels[y * stride + i - channels] : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + i] : 0;
      const upperLeft = y > 0 && i >= channels ? pixels[(y - 1) * stride + i - channels] : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = up;
      else if (filter === 3) predictor = Math.floor((left + up) / 2);
      else if (filter === 4) {
        const p = left + up - upperLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upperLeft);
        predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upperLeft;
      }
      row[i + 1] = (value - predictor + 256) & 255;
    }
    rows.push(row);
  }
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('decodes Android RGB and RGBA frames and all PNG row filters', () => {
  const rgb = [
    20, 40, 60, 80, 100, 120, 10, 30, 50, 70, 90, 110, 200, 180, 160, 140, 120, 100, 0, 1, 2, 3, 4, 5, 255,
    128, 64, 32, 16, 8,
  ];
  const frame = decodeFrame(png(2, 5, 3, rgb, [0, 1, 2, 3, 4]));
  assert.equal(frame.width, 2);
  assert.equal(frame.height, 5);
  assert.deepEqual(frame.rgb(0, 0), [20, 40, 60]);
  assert.deepEqual(frame.rgb(1, 4), [32, 16, 8]);

  const rgba = decodeFrame(png(1, 1, 4, [7, 8, 9, 0]));
  assert.deepEqual(rgba.rgb(0, 0), [7, 8, 9]);
});

test('preview is a valid proportional PNG with a 320-pixel longest edge', () => {
  const pixels = new Array(640 * 240 * 3);
  for (let i = 0; i < pixels.length; i++) pixels[i] = (i * 73 + (i >>> 8)) & 255;
  const frame = decodeFrame(png(640, 240, 3, pixels));
  const previewBytes = frame.preview();
  assert.ok(Buffer.isBuffer(previewBytes));
  assert.ok(previewBytes.length < 340 * 1024);
  const preview = decodeFrame(previewBytes);
  assert.deepEqual([preview.width, preview.height], [320, 120]);
});

test('rejects bad signatures, CRCs, unsupported formats, malformed streams, and invalid pixels', () => {
  const valid = png(1, 1, 3, [1, 2, 3]);
  const badCrc = Buffer.from(valid);
  badCrc[29] ^= 1;
  const badFormat = png(1, 1, 3, [1, 2, 3], [0], 0);
  const badSignature = Buffer.from(valid);
  badSignature[0] = 0;
  const invalidFilter = png(1, 1, 3, [1, 2, 3]);
  const inflated = Buffer.from([5, 1, 2, 3]);
  const badFilterPng = Buffer.concat([
    signature,
    valid.subarray(8, 33),
    chunk('IDAT', deflateSync(inflated)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  for (const input of [
    Buffer.alloc(0),
    badSignature,
    badCrc,
    badFormat,
    badFilterPng,
    valid.subarray(0, -2),
  ]) {
    assert.throws(() => decodeFrame(input));
  }
  const frame = decodeFrame(valid);
  for (const [x, y] of [
    [-1, 0],
    [0, 1],
    [1, 0],
    [0.5, 0],
  ]) {
    assert.throws(() => frame.rgb(x, y));
  }
});
