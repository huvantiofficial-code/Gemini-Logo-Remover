#!/usr/bin/env node
/* Headless regression test for the detection engine.
 *
 * This runs the real engine.js detection core (no DOM required) against
 * synthetic ground truth. It checks two things that matter:
 *
 *   1. Recall     — a watermarked image is detected and restored close to the
 *                   original pixels.
 *   2. Precision  — a clean image, including hostile content in the
 *                   bottom-right corner, is left completely untouched.
 *
 * Precision failures are the ones users describe as "the tool added a Gemini
 * logo to my image", so any regression there fails the suite.
 *
 * Usage: node scripts/engine-test.mjs
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { inflateSync } from 'node:zlib';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

/* ------------------------------------------------------------------ */
/* Minimal PNG reader (8-bit, no interlace)                            */
/* ------------------------------------------------------------------ */

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function readPng(path) {
  const raw = readFileSync(path);
  let pos = 8;
  let width = 0, height = 0, colorType = 0;
  const idat = [];
  let palette = null;

  while (pos < raw.length) {
    const len = raw.readUInt32BE(pos);
    const type = raw.toString('ascii', pos + 4, pos + 8);
    const data = raw.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === 'PLTE') palette = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
  }

  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  const stride = width * channels;
  const inflated = inflateSync(Buffer.concat(idat));
  const out = Buffer.alloc(height * stride);
  let src = 0;

  for (let y = 0; y < height; y++) {
    const filter = inflated[src++];
    const row = Buffer.from(inflated.subarray(src, src + stride));
    src += stride;
    const prev = y ? out.subarray((y - 1) * stride, y * stride) : Buffer.alloc(stride);
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? row[x - channels] : 0;
      const up = prev[x];
      const upLeft = x >= channels ? prev[x - channels] : 0;
      if (filter === 1) row[x] = (row[x] + left) & 255;
      else if (filter === 2) row[x] = (row[x] + up) & 255;
      else if (filter === 3) row[x] = (row[x] + ((left + up) >> 1)) & 255;
      else if (filter === 4) row[x] = (row[x] + paeth(left, up, upLeft)) & 255;
    }
    row.copy(out, y * stride);
  }

  const alpha = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    let r, g, b;
    if (colorType === 0) r = g = b = out[i];
    else if (colorType === 4) r = g = b = out[i * 2];
    else if (colorType === 3) {
      const o = out[i] * 3;
      r = palette[o]; g = palette[o + 1]; b = palette[o + 2];
    } else {
      const o = i * channels;
      r = out[o]; g = out[o + 1]; b = out[o + 2];
    }
    alpha[i] = Math.max(r, g, b) / 255;
  }
  return { width, height, alpha };
}

/* ------------------------------------------------------------------ */
/* Load engine.js in a sandbox with a stub DOM                         */
/* ------------------------------------------------------------------ */

const sandbox = {
  console,
  Image: class { set src(_) { setTimeout(() => this.onerror && this.onerror(), 0); } },
  URL: { createObjectURL: () => '', revokeObjectURL: () => {} },
  setTimeout,
  document: { createElement: () => { throw new Error('no DOM in tests'); } },
  Float32Array, Int32Array, Uint8ClampedArray, Math, Promise, Error, Blob: class {},
  TextEncoder
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(readFileSync(join(root, 'engine.js'), 'utf8'), sandbox);

const engine = sandbox.__geminiEngineInternals;

engine.reset();
for (const [id, file] of [
  ['v1', 'bg_48.png'],
  ['v1', 'bg_96.png'],
  ['v2', 'bg_96_20260520.png']
]) {
  const png = readPng(join(root, 'src', 'assets', file));
  engine.registerTemplate(id, png.width, png.alpha);
}

/* ------------------------------------------------------------------ */
/* Synthetic fixtures                                                  */
/* ------------------------------------------------------------------ */

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function makeImageData(width, height) {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

function fillGradientNoise(img, seed) {
  const r = rng(seed);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const o = (y * img.width + x) * 4;
      img.data[o] = clamp8(128 + 60 * Math.sin(x / 13) + 40 * Math.cos(y / 9) + (r() - 0.5) * 16);
      img.data[o + 1] = clamp8(120 + 50 * Math.sin((x + y) / 17) + (r() - 0.5) * 16);
      img.data[o + 2] = clamp8(140 + 45 * Math.cos(x / 21) + (r() - 0.5) * 16);
      img.data[o + 3] = 255;
    }
  }
  return img;
}

function clamp8(v) { return v < 0 ? 0 : v > 255 ? 255 : Math.round(v); }

function stamp(img, tpl, x, y, strength = 1) {
  const n = tpl.size;
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      const a = tpl.alpha[row * n + col] * strength;
      if (a <= 0) continue;
      const o = ((y + row) * img.width + x + col) * 4;
      for (let c = 0; c < 3; c++) img.data[o + c] = clamp8(a * 255 + (1 - a) * img.data[o + c]);
    }
  }
}

function addNoise(img, amount, seed) {
  const r = rng(seed);
  for (let i = 0; i < img.data.length; i += 4) {
    for (let c = 0; c < 3; c++) img.data[i + c] = clamp8(img.data[i + c] + (r() - 0.5) * 2 * amount);
  }
}

function copy(img) {
  return { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
}

function patchError(a, b, tpl, x, y) {
  const n = tpl.size;
  let total = 0, count = 0, max = 0;
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      if (tpl.alpha[row * n + col] < 0.02) continue;
      const o = ((y + row) * a.width + x + col) * 4;
      for (let c = 0; c < 3; c++) {
        const err = Math.abs(a.data[o + c] - b.data[o + c]);
        total += err; count++;
        if (err > max) max = err;
      }
    }
  }
  return { mae: total / Math.max(1, count), max };
}

function identical(a, b) {
  for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) return false;
  return true;
}

/* ------------------------------------------------------------------ */
/* Test runner                                                         */
/* ------------------------------------------------------------------ */

let passed = 0, failed = 0;
const line = (ok, name, detail) => {
  if (ok) passed++; else failed++;
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

console.log('\nRecall — watermarked images must be detected and restored\n');

const recallCases = [
  { name: 'canonical 48px @ 800x600', w: 800, h: 600, n: 48, m: 32, family: 'v1', noise: 0, maeLimit: 3 },
  { name: 'canonical 96px @ 1600x1200', w: 1600, h: 1200, n: 96, m: 64, family: 'v1', noise: 0, maeLimit: 3 },
  { name: 'v2 template 96px @ 2048x2048', w: 2048, h: 2048, n: 96, m: 192, family: 'v2', noise: 0, maeLimit: 3 },
  { name: 'resized export 64px', w: 1100, h: 820, n: 64, m: 43, family: 'v1', noise: 0, maeLimit: 5 },
  { name: 'resized export 36px', w: 620, h: 480, n: 36, m: 24, family: 'v1', noise: 0, maeLimit: 5 },
  { name: 'jpeg-like noise (sigma 4)', w: 900, h: 700, n: 48, m: 32, family: 'v1', noise: 4, maeLimit: 9 },
  { name: 'heavy noise (sigma 8)', w: 900, h: 700, n: 48, m: 32, family: 'v1', noise: 8, maeLimit: 16 },
  { name: 'cropped (mark off canonical margin)', w: 760, h: 540, n: 48, m: 96, family: 'v1', noise: 0, maeLimit: 5 },
  { name: 'faded mark (strength 0.75)', w: 800, h: 600, n: 48, m: 32, family: 'v1', noise: 0, strength: 0.75, maeLimit: 5 }
];

for (const t of recallCases) {
  const tpl = engine.getTemplate(t.family, t.n);
  const clean = fillGradientNoise(makeImageData(t.w, t.h), 1234);
  const x = t.w - t.m - t.n;
  const y = t.h - t.m - t.n;
  const marked = copy(clean);
  stamp(marked, tpl, x, y, t.strength || 1);
  if (t.noise) { addNoise(marked, t.noise, 99); addNoise(clean, 0, 99); }

  const det = engine.detect(marked);
  if (!det.found) {
    line(false, t.name, `not detected (reason=${det.reason}, score=${(det.score || 0).toFixed(3)})`);
    continue;
  }

  const posOk = Math.abs(det.x - x) <= 2 && Math.abs(det.y - y) <= 2;
  engine.restore(marked, det);
  const err = patchError(clean, marked, tpl, x, y);
  const ok = posOk && err.mae <= t.maeLimit;
  line(ok, t.name,
    `score=${det.score.toFixed(3)} strength=${det.strength.toFixed(2)} pos=(${det.x},${det.y}) exp=(${x},${y}) MAE=${err.mae.toFixed(2)}`);
}

console.log('\nPrecision — clean images must be returned byte-for-byte unchanged\n');

const precisionCases = [
  {
    name: 'plain gradient photo',
    build: () => fillGradientNoise(makeImageData(800, 600), 555)
  },
  {
    name: 'blown-out bright bottom-right corner',
    build: () => {
      const img = fillGradientNoise(makeImageData(800, 600), 21);
      for (let y = 440; y < 600; y++) for (let x = 620; x < 800; x++) {
        const o = (y * 800 + x) * 4;
        img.data[o] = img.data[o + 1] = img.data[o + 2] = 252;
      }
      return img;
    }
  },
  {
    name: 'dense text block bottom-right',
    build: () => {
      const img = fillGradientNoise(makeImageData(800, 600), 22);
      for (let y = 460; y < 570; y++) for (let x = 600; x < 780; x++) {
        const v = ((x >> 2) + (y >> 3)) % 3 === 0 ? 250 : 18;
        const o = (y * 800 + x) * 4;
        img.data[o] = img.data[o + 1] = img.data[o + 2] = v;
      }
      return img;
    }
  },
  {
    name: 'opaque star drawn in the mark position',
    build: () => {
      const img = fillGradientNoise(makeImageData(800, 600), 23);
      const cx = 800 - 32 - 24, cy = 600 - 32 - 24;
      for (let y = 0; y < 600; y++) for (let x = 0; x < 800; x++) {
        const dx = Math.abs(x - cx), dy = Math.abs(y - cy);
        if (dx + dy < 24 && (dx < 3 || dy < 3 || dx + dy < 11)) {
          const o = (y * 800 + x) * 4;
          img.data[o] = img.data[o + 1] = img.data[o + 2] = 255;
        }
      }
      return img;
    }
  },
  {
    name: 'flat white canvas',
    build: () => {
      const img = makeImageData(700, 700);
      img.data.fill(255);
      return img;
    }
  },
  {
    name: 'flat black canvas',
    build: () => {
      const img = makeImageData(700, 700);
      for (let i = 0; i < img.data.length; i += 4) img.data[i + 3] = 255;
      return img;
    }
  },
  {
    name: 'pure noise',
    build: () => {
      const img = makeImageData(800, 600);
      const r = rng(77);
      for (let i = 0; i < img.data.length; i += 4) {
        img.data[i] = r() * 255; img.data[i + 1] = r() * 255; img.data[i + 2] = r() * 255; img.data[i + 3] = 255;
      }
      return img;
    }
  },
  {
    name: 'radial highlight / lens flare',
    build: () => {
      const img = fillGradientNoise(makeImageData(900, 700), 31);
      const cx = 830, cy = 640;
      for (let y = 0; y < 700; y++) for (let x = 0; x < 900; x++) {
        const d = Math.hypot(x - cx, y - cy);
        const g = Math.max(0, 1 - d / 150);
        const o = (y * 900 + x) * 4;
        for (let c = 0; c < 3; c++) img.data[o + c] = clamp8(img.data[o + c] + g * 120);
      }
      return img;
    }
  }
];

for (const t of precisionCases) {
  const img = t.build();
  const before = copy(img);
  const det = engine.detect(img);
  if (det.found) engine.restore(img, det);
  const unchanged = identical(before, img);
  line(unchanged, t.name,
    det.found
      ? `FALSELY DETECTED score=${det.score.toFixed(3)} strength=${det.strength.toFixed(2)}`
      : `left untouched (reason=${det.reason}, score=${(det.score || 0).toFixed(3)})`);
}

console.log('\nIdempotency — re-running on an already cleaned image must be a no-op\n');
{
  const tpl = engine.getTemplate('v1', 48);
  const clean = fillGradientNoise(makeImageData(800, 600), 4242);
  const x = 800 - 32 - 48, y = 600 - 32 - 48;
  const img = copy(clean);
  stamp(img, tpl, x, y);
  const first = engine.detect(img);
  if (first.found) engine.restore(img, first);
  const afterFirst = copy(img);
  const second = engine.detect(img);
  if (second.found) engine.restore(img, second);
  line(identical(afterFirst, img), 'second pass leaves cleaned image unchanged',
    second.found ? 're-detected!' : `reason=${second.reason}`);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
