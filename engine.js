/* Gemini Logo & Watermark Remover – detection + reverse alpha blending engine */

const ALPHA_NOISE_FLOOR = 3 / 255;
const ALPHA_THRESHOLD = 0.0035;
const MAX_ALPHA = 0.985;
const LOGO_VALUE = 255;
const GEMINI_RATIO = 48 / 1024;

let alphaMap36 = null;
let alphaMap48 = null;
let alphaMap96 = null;
let alphaMap96New = null;
let alphaMapsLoaded = false;
const alphaMapCache = new Map();

async function loadAlphaMaps() {
  if (alphaMapsLoaded) return;

  async function loadAlphaMap(src) {
    const response = await fetch(src);
    const blob = await response.blob();
    const img = new Image();
    const url = URL.createObjectURL(blob);
    img.src = url;
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
    });

    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const imageData = ctx.getImageData(0, 0, img.width, img.height);
    const alpha = new Float32Array(img.width * img.height);

    for (let i = 0; i < alpha.length; i++) {
      const idx = i * 4;
      alpha[i] = Math.max(imageData.data[idx], imageData.data[idx + 1], imageData.data[idx + 2]) / 255;
    }

    URL.revokeObjectURL(url);
    return prepareAlphaMap(img.width, img.height, alpha);
  }

  async function loadFloatAlphaMap(src, size) {
    const response = await fetch(src);
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength !== size * size * 4) throw new Error(`Bad alpha map: ${src}`);
    return prepareAlphaMap(size, size, new Float32Array(buffer));
  }

  try {
    [alphaMap36, alphaMap48, alphaMap96, alphaMap96New] = await Promise.all([
      loadFloatAlphaMap('src/assets/bg_36_v2.bin', 36),
      loadAlphaMap('src/assets/bg_48.png'),
      loadAlphaMap('src/assets/bg_96.png'),
      loadAlphaMap('src/assets/bg_96_20260520.png')
    ]);
    alphaMapCache.set('36', alphaMap36);
    alphaMapCache.set('48', alphaMap48);
    alphaMapCache.set('96', alphaMap96);
    alphaMapCache.set('96:new', alphaMap96New);
  } catch (e) {
    console.error('Failed to load Gemini alpha maps:', e);
  }

  alphaMapsLoaded = true;
}

function prepareAlphaMap(width, height, data) {
  let active = 0;
  let strong = 0;
  let sum = 0;
  let max = 0;

  for (let i = 0; i < data.length; i++) {
    const signal = Math.max(0, data[i] - ALPHA_NOISE_FLOOR);
    if (signal > ALPHA_THRESHOLD) active++;
    if (signal > 0.045) strong++;
    sum += signal;
    if (data[i] > max) max = data[i];
  }

  return { width, height, size: width, data, active, strong, alphaWeight: sum, maxAlpha: max };
}

function getAlphaMap(size, variant = 'default') {
  const rounded = Math.max(16, Math.round(size));
  const key = variant === 'new96' ? `${rounded}:new` : String(rounded);
  if (alphaMapCache.has(key)) return alphaMapCache.get(key);

  let source;
  if (variant === 'new96') source = alphaMap96New || alphaMap96;
  else if (rounded <= 42) source = alphaMap36 || alphaMap48;
  else if (rounded <= 64) source = alphaMap48;
  else source = alphaMap96;

  if (!source) return null;
  const resized = resampleAlphaMap(source, rounded, rounded);
  alphaMapCache.set(key, resized);
  return resized;
}

function resampleAlphaMap(source, width, height) {
  const out = new Float32Array(width * height);
  const sxRatio = (source.width - 1) / Math.max(1, width - 1);
  const syRatio = (source.height - 1) / Math.max(1, height - 1);

  for (let y = 0; y < height; y++) {
    const sy = y * syRatio;
    const y0 = Math.floor(sy);
    const y1 = Math.min(source.height - 1, y0 + 1);
    const fy = sy - y0;

    for (let x = 0; x < width; x++) {
      const sx = x * sxRatio;
      const x0 = Math.floor(sx);
      const x1 = Math.min(source.width - 1, x0 + 1);
      const fx = sx - x0;
      const a00 = source.data[y0 * source.width + x0];
      const a10 = source.data[y0 * source.width + x1];
      const a01 = source.data[y1 * source.width + x0];
      const a11 = source.data[y1 * source.width + x1];
      const top = a00 * (1 - fx) + a10 * fx;
      const bottom = a01 * (1 - fx) + a11 * fx;
      out[y * width + x] = top * (1 - fy) + bottom * fy;
    }
  }

  return prepareAlphaMap(width, height, out);
}

function standardWatermarkForSize(width, height) {
  return width > 1024 && height > 1024
    ? { logoSize: 96, margin: 64 }
    : { logoSize: 48, margin: 32 };
}

function buildCandidateSizes(width, height, mode = 'auto') {
  const maxLogo = Math.max(24, Math.min(176, Math.floor(Math.min(width, height) * 0.2)));
  const standard = standardWatermarkForSize(width, height).logoSize;
  const ratioSize = clamp(Math.round((Math.min(width, height) * GEMINI_RATIO) / 4) * 4, 24, maxLogo);

  if (mode === 'force36') return [36].filter(size => size < width && size < height);
  if (mode === 'force48') return [48].filter(size => size < width && size < height);
  if (mode === 'force96') return [96].filter(size => size < width && size < height);

  const seeds = mode === 'deep'
    ? [standard, standard === 96 ? 48 : 96, ratioSize, ratioSize - 24, ratioSize - 16, ratioSize - 8, ratioSize + 8, ratioSize + 16, ratioSize + 24, 24, 28, 32, 36, 40, 44, 48, 56, 64, 72, 80, 88, 96, 112, 128, 144, 160]
    : [standard, standard === 96 ? 48 : 96, ratioSize, ratioSize - 16, ratioSize + 16, 32, 36, 40, 48, 64, 72, 80, 96, 112, 128];

  return [...new Set(seeds
    .map(size => Math.round(size))
    .filter(size => size >= 24 && size <= maxLogo && size < width && size < height))]
    .sort((a, b) => Math.abs(a - standard) - Math.abs(b - standard));
}

function findWatermarkCandidate(imageData, options = {}) {
  const { width, height } = imageData;
  const mode = options.mode || 'auto';
  const sizes = buildCandidateSizes(width, height, mode);
  let best = null;

  for (const logoSize of sizes) {
    const alphaMap = getAlphaMap(logoSize);
    if (!alphaMap) continue;

    const estimatedMargin = Math.round(logoSize * 2 / 3);
    const expectedX = width - estimatedMargin - logoSize;
    const expectedY = height - estimatedMargin - logoSize;
    if (expectedX < 0 || expectedY < 0) continue;

    const searchRadius = mode === 'deep'
      ? Math.max(logoSize, Math.round(Math.min(width, height) * 0.045))
      : logoSize >= 96 ? 44 : logoSize >= 64 ? 34 : 26;

    const candidate = searchBestPosition(imageData, alphaMap, expectedX, expectedY, searchRadius);
    if (!best || candidate.score > best.score) best = candidate;
  }

  for (const config of buildKnownGeometryCandidates(width, height, mode)) {
    const alphaMap = getAlphaMap(config.logoSize, config.variant);
    if (!alphaMap) continue;
    const expectedX = width - config.marginRight - config.logoSize;
    const expectedY = height - config.marginBottom - config.logoSize;
    if (expectedX < 0 || expectedY < 0) continue;
    const radius = config.exact ? 3 : mode === 'deep' ? Math.max(18, Math.round(config.logoSize * 0.55)) : 12;
    const candidate = searchBestPosition(imageData, alphaMap, expectedX, expectedY, radius);
    candidate.variant = config.variant || 'default';
    if (!best || candidate.score > best.score) best = candidate;
  }

  const shouldDeepSearch = mode === 'deep' || mode === 'force36' || mode === 'force48' || mode === 'force96' || !best || confidenceFromScore(best.score) < 0.5;
  if (shouldDeepSearch) {
    const deepBest = searchBottomRightRegion(imageData, sizes, mode);
    if (deepBest && (!best || deepBest.score > best.score || mode === 'deep')) {
      best = deepBest;
      best.deep = true;
    }
  }

  if (!best) return buildFallbackCandidate(width, height, 0);

  best.confidence = confidenceFromScore(best.score);

  if (best.confidence < 0.18 && mode === 'auto') {
    return buildFallbackCandidate(width, height, best.score);
  }

  return best;
}

function buildKnownGeometryCandidates(width, height, mode) {
  const configs = [];
  const key = `${width}x${height}`;

  if (mode === 'force36') {
    return [{ logoSize: 36, marginRight: 96, marginBottom: 96 }]
      .filter(config => config.logoSize < width && config.logoSize < height);
  }

  if (mode === 'force48') {
    configs.push({ logoSize: 48, marginRight: 32, marginBottom: 32 });
    configs.push({ logoSize: 48, marginRight: 96, marginBottom: 96 });
    return configs.filter(config => config.logoSize < width && config.logoSize < height);
  }

  if (mode !== 'force96') {
    configs.push({ logoSize: 36, marginRight: 96, marginBottom: 96 });
    configs.push({ logoSize: 48, marginRight: 96, marginBottom: 96 });
  }

  configs.push({ logoSize: 96, marginRight: 64, marginBottom: 64 });
  configs.push({ logoSize: 96, marginRight: 192, marginBottom: 192, variant: 'new96' });

  if (key === '1408x768') configs.push({ logoSize: 46, marginRight: 32, marginBottom: 32, exact: true });
  if (key === '2816x1536') configs.push({ logoSize: 96, marginRight: 192, marginBottom: 192, variant: 'new96', exact: true });

  return configs.filter(config => config.logoSize < width && config.logoSize < height);
}

function buildFallbackCandidate(width, height, score) {
  const fallback = standardWatermarkForSize(width, height);
  const alphaMap = getAlphaMap(fallback.logoSize);
  return {
    x: Math.max(0, width - fallback.margin - fallback.logoSize),
    y: Math.max(0, height - fallback.margin - fallback.logoSize),
    logoSize: fallback.logoSize,
    margin: fallback.margin,
    alphaMap,
    score,
    confidence: 0.35,
    fallback: true
  };
}

function searchBottomRightRegion(imageData, sizes, mode) {
  const { width, height } = imageData;
  let best = null;

  for (const logoSize of sizes) {
    const variants = logoSize === 96 ? ['default', 'new96'] : ['default'];

    for (const variant of variants) {
      const alphaMap = getAlphaMap(logoSize, variant);
      if (!alphaMap) continue;

      const maxX = width - alphaMap.width;
      const maxY = height - alphaMap.height;
      const minX = mode === 'deep' ? Math.max(0, width - Math.max(Math.round(width * 0.34), alphaMap.width * 6)) : Math.max(0, maxX - alphaMap.width * 3);
      const minY = mode === 'deep' ? Math.max(0, height - Math.max(Math.round(height * 0.34), alphaMap.height * 6)) : Math.max(0, maxY - alphaMap.height * 3);
      const coarseStep = Math.max(4, Math.round(alphaMap.width / (mode === 'deep' ? 4 : 6)));
      const seeds = [];

      for (let y = minY; y <= maxY; y += coarseStep) {
        for (let x = minX; x <= maxX; x += coarseStep) {
          seeds.push({ x, y, score: scoreCandidate(imageData, alphaMap, x, y, true) });
        }
      }

      seeds.sort((a, b) => b.score - a.score);

      for (const seed of seeds.slice(0, 7)) {
        const radius = Math.max(3, Math.round(coarseStep * 1.5));
        const candidate = refineSeed(imageData, alphaMap, seed.x, seed.y, radius, minX, maxX, minY, maxY);
        candidate.variant = variant;
        if (!best || candidate.score > best.score) best = candidate;
      }
    }
  }

  return best;
}

function refineSeed(imageData, alphaMap, seedX, seedY, radius, minX, maxX, minY, maxY) {
  let best = { x: seedX, y: seedY, score: scoreCandidate(imageData, alphaMap, seedX, seedY, false) };

  for (let y = Math.max(minY, seedY - radius); y <= Math.min(maxY, seedY + radius); y++) {
    for (let x = Math.max(minX, seedX - radius); x <= Math.min(maxX, seedX + radius); x++) {
      const score = scoreCandidate(imageData, alphaMap, x, y, false);
      if (score > best.score) best = { x, y, score };
    }
  }

  const { width, height } = imageData;
  const margin = Math.round((width - best.x - alphaMap.width + height - best.y - alphaMap.height) / 2);
  return { ...best, alphaMap, logoSize: alphaMap.width, margin };
}

function searchBestPosition(imageData, alphaMap, expectedX, expectedY, radius) {
  const { width, height } = imageData;
  const maxX = width - alphaMap.width;
  const maxY = height - alphaMap.height;
  const minX = clamp(expectedX - radius, 0, maxX);
  const maxSearchX = clamp(expectedX + radius, 0, maxX);
  const minY = clamp(expectedY - radius, 0, maxY);
  const maxSearchY = clamp(expectedY + radius, 0, maxY);
  const step = alphaMap.width >= 96 ? 4 : alphaMap.width >= 64 ? 3 : 2;
  const coarse = [];

  for (let y = minY; y <= maxSearchY; y += step) {
    for (let x = minX; x <= maxSearchX; x += step) {
      coarse.push({ x, y, score: scoreCandidate(imageData, alphaMap, x, y, true) });
    }
  }

  coarse.sort((a, b) => b.score - a.score);
  let best = coarse[0] || { x: expectedX, y: expectedY, score: -1 };

  for (const seed of coarse.slice(0, 5)) {
    for (let y = Math.max(minY, seed.y - step); y <= Math.min(maxSearchY, seed.y + step); y++) {
      for (let x = Math.max(minX, seed.x - step); x <= Math.min(maxSearchX, seed.x + step); x++) {
        const score = scoreCandidate(imageData, alphaMap, x, y, false);
        if (score > best.score) best = { x, y, score };
      }
    }
  }

  const margin = Math.round((width - best.x - alphaMap.width + height - best.y - alphaMap.height) / 2);
  return { ...best, alphaMap, logoSize: alphaMap.width, margin };
}

function scoreCandidate(imageData, alphaMap, x, y, coarse) {
  const src = imageData.data;
  const width = imageData.width;
  const step = coarse ? (alphaMap.width >= 96 ? 4 : alphaMap.width >= 64 ? 3 : 2) : 1;
  let n = 0;
  let sumA = 0;
  let sumY = 0;
  let sumAA = 0;
  let sumYY = 0;
  let sumAY = 0;
  let strongN = 0;
  let validN = 0;
  let strongSignal = 0;
  let strongWeight = 0;
  let bgSignal = 0;
  let bgN = 0;

  for (let row = 0; row < alphaMap.height; row += step) {
    const srcRow = (y + row) * width;
    const alphaRow = row * alphaMap.width;

    for (let col = 0; col < alphaMap.width; col += step) {
      const rawAlpha = alphaMap.data[alphaRow + col];
      const alpha = Math.max(0, rawAlpha - ALPHA_NOISE_FLOOR);
      const idx = (srcRow + x + col) * 4;
      const r = src[idx];
      const g = src[idx + 1];
      const b = src[idx + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
      const whitenedSignal = luminance + (255 - (max - min)) * 0.12;

      n++;
      sumA += alpha;
      sumY += whitenedSignal;
      sumAA += alpha * alpha;
      sumYY += whitenedSignal * whitenedSignal;
      sumAY += alpha * whitenedSignal;

      if (alpha > 0.05) {
        strongN++;
        strongSignal += luminance * alpha;
        strongWeight += alpha;
        if (min >= rawAlpha * LOGO_VALUE - 46) validN++;
      } else if (alpha < 0.001) {
        bgSignal += luminance;
        bgN++;
      }
    }
  }

  if (n < 8) return -1;

  const cov = sumAY - (sumA * sumY) / n;
  const varA = sumAA - (sumA * sumA) / n;
  const varY = sumYY - (sumY * sumY) / n;
  const corr = varA > 1e-8 && varY > 1e-4 ? cov / Math.sqrt(varA * varY) : 0;
  const highAvg = strongWeight ? strongSignal / strongWeight : 0;
  const bgAvg = bgN ? bgSignal / bgN : highAvg;
  const lift = (highAvg - bgAvg) / 255;
  const validity = strongN ? validN / strongN : 0.75;

  return corr * 0.72 + clamp(lift * 1.25, -0.35, 0.35) + (validity - 0.7) * 0.18;
}

function confidenceFromScore(score) {
  return clamp((score + 0.02) / 0.42, 0.08, 0.99);
}

function removeWatermarkFromImageData(imageData, candidate, options = {}) {
  if (!candidate || !candidate.alphaMap) return;

  const { alphaMap, x, y } = candidate;
  const data = imageData.data;
  const width = imageData.width;
  const source = new Uint8ClampedArray(data);
  const strength = options.cleanup === 'soft' ? 0.95 : options.cleanup === 'strong' ? 1.08 : 1;

  for (let row = 0; row < alphaMap.height; row++) {
    for (let col = 0; col < alphaMap.width; col++) {
      const px = x + col;
      const py = y + row;
      if (px < 0 || py < 0 || px >= imageData.width || py >= imageData.height) continue;

      const alphaIdx = row * alphaMap.width + col;
      const rawAlpha = alphaMap.data[alphaIdx];
      const signalAlpha = Math.max(0, rawAlpha - ALPHA_NOISE_FLOOR);
      if (signalAlpha < ALPHA_THRESHOLD) continue;

      const alpha = Math.min(rawAlpha * strength, MAX_ALPHA);
      const oneMinusAlpha = 1 - alpha;
      const imgIdx = (py * width + px) * 4;

      for (let c = 0; c < 3; c++) {
        const watermarked = source[imgIdx + c];
        const restored = (watermarked - alpha * LOGO_VALUE) / oneMinusAlpha;
        data[imgIdx + c] = clamp(Math.round(restored), 0, 255);
      }
    }
  }

  if (options.cleanup !== 'off') {
    refineRestoredPatch(imageData, source, candidate, options.cleanup || 'balanced');
  }
}

function refineRestoredPatch(imageData, originalData, candidate, cleanupMode) {
  const { alphaMap, x, y } = candidate;
  const data = imageData.data;
  const width = imageData.width;
  const height = imageData.height;
  const restored = new Uint8ClampedArray(data);
  const cleanupScale = cleanupMode === 'strong' ? 1.55 : cleanupMode === 'soft' ? 0.65 : 1;

  for (let row = 1; row < alphaMap.height - 1; row++) {
    for (let col = 1; col < alphaMap.width - 1; col++) {
      const rawAlpha = alphaMap.data[row * alphaMap.width + col];
      if (rawAlpha < 0.075) continue;

      const px = x + col;
      const py = y + row;
      if (px <= 0 || py <= 0 || px >= width - 1 || py >= height - 1) continue;

      const blend = Math.min(0.24, rawAlpha * 0.14 * cleanupScale);
      if (blend <= 0) continue;

      const idx = (py * width + px) * 4;
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        let weight = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nAlpha = alphaMap.data[(row + dy) * alphaMap.width + col + dx];
            const nIdx = ((py + dy) * width + px + dx) * 4 + c;
            const w = (dx === 0 && dy === 0 ? 1 : 1.35) * (1.15 - Math.min(1, nAlpha));
            sum += restored[nIdx] * w;
            weight += w;
          }
        }
        const smoothed = sum / weight;
        const corrected = restored[idx + c] * (1 - blend) + smoothed * blend;
        data[idx + c] = corrected <= originalData[idx + c] + 3
          ? Math.round(corrected)
          : restored[idx + c];
      }
    }
  }
}

function enhanceImageData(imageData, mode) {
  if (mode === 'none') return;

  const data = imageData.data;
  const source = new Uint8ClampedArray(data);
  const width = imageData.width;
  const height = imageData.height;
  const amount = mode === 'crisp' ? 0.28 : -0.16;

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const center = source[idx + c];
        const avg = (
          source[((y - 1) * width + x) * 4 + c] +
          source[((y + 1) * width + x) * 4 + c] +
          source[(y * width + x - 1) * 4 + c] +
          source[(y * width + x + 1) * 4 + c]
        ) / 4;
        data[idx + c] = clamp(Math.round(center + (center - avg) * amount), 0, 255);
      }
    }
  }
}

async function processImage(file, options = {}) {
  await loadAlphaMaps();

  const img = new Image();
  const url = URL.createObjectURL(file);
  img.src = url;
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = reject;
  });

  const originalCanvas = document.createElement('canvas');
  originalCanvas.width = img.naturalWidth || img.width;
  originalCanvas.height = img.naturalHeight || img.height;
  const origCtx = originalCanvas.getContext('2d', { willReadFrequently: true });
  origCtx.drawImage(img, 0, 0);

  const cleanedCanvas = document.createElement('canvas');
  cleanedCanvas.width = originalCanvas.width;
  cleanedCanvas.height = originalCanvas.height;
  const cleanedCtx = cleanedCanvas.getContext('2d', { willReadFrequently: true });
  cleanedCtx.drawImage(originalCanvas, 0, 0);

  const imageData = cleanedCtx.getImageData(0, 0, cleanedCanvas.width, cleanedCanvas.height);
  const detection = findWatermarkCandidate(imageData, options);
  removeWatermarkFromImageData(imageData, detection, options);
  enhanceImageData(imageData, options.enhance || 'none');
  cleanedCtx.putImageData(imageData, 0, 0);

  URL.revokeObjectURL(url);

  return { originalCanvas, cleanedCanvas, width: originalCanvas.width, height: originalCanvas.height, detection };
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1048576).toFixed(2) + ' MB';
}

async function canvasToBlob(canvas, format, quality) {
  if (format === 'pdf') return canvasToPdfBlob(canvas, quality);
  return rasterCanvasToBlob(canvas, format, quality);
}

async function rasterCanvasToBlob(canvas, format, quality) {
  const targetCanvas = format === 'jpeg' ? flattenCanvas(canvas) : canvas;
  const mimeType = format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
  const q = format === 'png' ? undefined : clamp(quality || 0.92, 0.4, 1);

  return new Promise(resolve => {
    targetCanvas.toBlob(blob => {
      if (blob && (format !== 'webp' || blob.type === 'image/webp')) {
        resolve(blob);
      } else if (format === 'webp') {
        rasterCanvasToBlob(canvas, 'jpeg', q).then(resolve);
      } else {
        targetCanvas.toBlob(fallback => resolve(fallback), 'image/png');
      }
    }, mimeType, q);
  });
}

function flattenCanvas(canvas) {
  const flat = document.createElement('canvas');
  flat.width = canvas.width;
  flat.height = canvas.height;
  const ctx = flat.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, flat.width, flat.height);
  ctx.drawImage(canvas, 0, 0);
  return flat;
}

async function canvasToPdfBlob(canvas, quality) {
  const flat = flattenCanvas(canvas);
  const jpegBlob = await rasterCanvasToBlob(flat, 'jpeg', clamp(quality || 0.92, 0.4, 1));
  const imageBytes = new Uint8Array(await jpegBlob.arrayBuffer());
  const pageW = Math.max(1, +(flat.width * 0.75).toFixed(2));
  const pageH = Math.max(1, +(flat.height * 0.75).toFixed(2));
  const encoder = new TextEncoder();
  const parts = [];
  const offsets = [0];
  let length = 0;

  function add(part) {
    parts.push(part);
    length += typeof part === 'string' ? encoder.encode(part).length : part.byteLength;
  }

  function object(id, body) {
    offsets[id] = length;
    add(`${id} 0 obj\n${body}\nendobj\n`);
  }

  add('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, '<< /Type /Pages /Count 1 /Kids [3 0 R] >>');
  object(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);

  offsets[4] = length;
  add(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${flat.width} /Height ${flat.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${imageBytes.byteLength} >>\nstream\n`);
  add(imageBytes);
  add('\nendstream\nendobj\n');

  const content = `q\n${pageW} 0 0 ${pageH} 0 0 cm\n/Im0 Do\nQ`;
  object(5, `<< /Length ${encoder.encode(content).length} >>\nstream\n${content}\nendstream`);

  const xrefOffset = length;
  add(`xref\n0 6\n0000000000 65535 f \n`);
  for (let i = 1; i <= 5; i++) add(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  add(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);

  return new Blob(parts, { type: 'application/pdf' });
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
