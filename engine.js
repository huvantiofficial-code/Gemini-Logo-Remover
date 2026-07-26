/* Zeminai Watermark Engine – 100% client-side reverse alpha blending */

const ALPHA_NOISE_FLOOR = 3 / 255;
const ALPHA_THRESHOLD = 0.002;
const MAX_ALPHA = 0.99;
const LOGO_VALUE = 255;

let alphaMap48 = null;
let alphaMap96 = null;
let alphaMapsLoaded = false;

function decodeBase64(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function loadAlphaMaps() {
  if (alphaMapsLoaded) return;

  async function loadAlphaMap(src) {
    const response = await fetch(src);
    const blob = await response.blob();
    const img = new Image();
    img.src = URL.createObjectURL(blob);
    await new Promise(r => { img.onload = r; img.onerror = r; });
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const imageData = ctx.getImageData(0, 0, img.width, img.height);
    const alphaMap = new Float32Array(img.width * img.height);
    for (let i = 0; i < alphaMap.length; i++) {
      const idx = i * 4;
      const r = imageData.data[idx];
      const g = imageData.data[idx + 1];
      const b = imageData.data[idx + 2];
      alphaMap[i] = Math.max(r, g, b) / 255.0;
    }
    URL.revokeObjectURL(img.src);
    return alphaMap;
  }

  try {
    alphaMap48 = await loadAlphaMap('src/assets/bg_48.png');
    alphaMap96 = await loadAlphaMap('src/assets/bg_96.png');
  } catch (e) {
    console.error('Failed to load alpha maps:', e);
  }
  alphaMapsLoaded = true;
}

function detectWatermarkConfig(w, h) {
  if (w > 1024 && h > 1024) {
    return { logoSize: 96, margin: 64 };
  }
  return { logoSize: 48, margin: 32 };
}

function removeWatermarkFromImageData(imageData, alphaMap, config) {
  const { logoSize, margin } = config;
  const w = imageData.width;
  const h = imageData.height;
  const x = w - margin - logoSize;
  const y = h - margin - logoSize;

  for (let row = 0; row < logoSize; row++) {
    for (let col = 0; col < logoSize; col++) {
      if (x + col < 0 || x + col >= w || y + row < 0 || y + row >= h) continue;

      const imgIdx = ((y + row) * w + (x + col)) * 4;
      const alphaIdx = row * logoSize + col;
      const rawAlpha = alphaMap[alphaIdx];

      const signalAlpha = Math.max(0, rawAlpha - ALPHA_NOISE_FLOOR);
      if (signalAlpha < ALPHA_THRESHOLD) continue;

      const alpha = Math.min(rawAlpha, MAX_ALPHA);
      const oneMinusAlpha = 1.0 - alpha;

      for (let c = 0; c < 3; c++) {
        const watermarked = imageData.data[imgIdx + c];
        const original = (watermarked - alpha * LOGO_VALUE) / oneMinusAlpha;
        imageData.data[imgIdx + c] = Math.max(0, Math.min(255, Math.round(original)));
      }
    }
  }
}

async function processImage(file) {
  await loadAlphaMaps();

  const img = new Image();
  img.src = URL.createObjectURL(file);
  await new Promise(r => { img.onload = r; });

  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);

  const originalData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const config = detectWatermarkConfig(img.width, img.height);
  const alphaMap = config.logoSize === 48 ? alphaMap48 : alphaMap96;

  if (!alphaMap) {
    URL.revokeObjectURL(img.src);
    return { originalCanvas: canvas, cleanedCanvas: null, width: img.width, height: img.height, config };
  }

  removeWatermarkFromImageData(originalData, alphaMap, config);
  ctx.putImageData(originalData, 0, 0);

  const originalCanvas = document.createElement('canvas');
  originalCanvas.width = img.width;
  originalCanvas.height = img.height;
  const origCtx = originalCanvas.getContext('2d', { willReadFrequently: true });
  origCtx.drawImage(img, 0, 0);

  URL.revokeObjectURL(img.src);

  return {
    originalCanvas,
    cleanedCanvas: canvas,
    width: img.width,
    height: img.height,
    config
  };
}

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1048576).toFixed(2) + ' MB';
}

async function canvasToBlob(canvas, format, quality) {
  const mimeType = format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
  const q = format === 'png' ? undefined : quality;
  return new Promise(r => canvas.toBlob(b => r(b), mimeType, q));
}
