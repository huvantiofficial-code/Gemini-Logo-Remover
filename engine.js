/* Gemini Logo & Watermark Remover — detection + reverse alpha restoration engine
 *
 * Gemini stamps its sparkle mark with plain alpha compositing:
 *
 *     watermarked = a * 255 + (1 - a) * original
 *
 * so the exact inverse is
 *
 *     original = (watermarked - a * 255) / (1 - a)
 *
 * The hard part is not the algebra, it is knowing *whether* and *where* a mark
 * is actually present. Applying the inverse where there is no mark subtracts
 * light in the shape of the sparkle, which is exactly what "the tool added a
 * Gemini logo to my image" looks like. This engine therefore never applies the
 * inverse on a guess. Every candidate has to pass three independent gates:
 *
 *   1. Structure match  — normalised cross-correlation between the Laplacian of
 *                         the image and the Laplacian of the alpha template.
 *                         Working on the Laplacian removes the unknown
 *                         background, so the score measures shape only.
 *   2. Strength fit     — the blend factor is solved for by bisection. A clean
 *                         image fits a strength of ~0 and is rejected.
 *   3. Residual proof   — the mark is removed on a scratch buffer and re-scored.
 *                         If the sparkle structure did not actually disappear,
 *                         the edit is discarded and the image is returned as-is.
 *
 * Anything that fails is left untouched. No inpainting, no blurring, no
 * sharpening, no "best effort" fallback.
 */

(function (global) {
  'use strict';

  const LOGO_VALUE = 255;
  const MAX_ALPHA = 0.972;
  const MIN_ALPHA = 0.0025;

  /* Accept/reject gates (tuned against synthetic ground-truth fixtures). */
  const MATCH_THRESHOLD = 0.34;   // Laplacian NCC needed to consider a match.
  const STRONG_MATCH = 0.55;      // Score above which we skip further searching.
  const MIN_STRENGTH = 0.30;      // Below this the "mark" is indistinguishable from noise.
  const MAX_STRENGTH = 1.45;
  const RESIDUAL_RATIO = 0.62;    // Residual must fall to <62% of the original score.

  /* Gemini keeps a constant margin/size ratio: 32/48 === 64/96 === 2/3.
   * That means a uniformly resized Gemini image still places the mark at
   * (w - 5n/3, h - 5n/3), which turns the scale search into a 1-D problem. */
  const MARGIN_RATIO = 2 / 3;

  const TEMPLATE_SOURCES = [
    { id: 'v1', src: 'src/assets/bg_48.png', size: 48, kind: 'rgb' },
    { id: 'v1', src: 'src/assets/bg_96.png', size: 96, kind: 'rgb' },
    { id: 'v2', src: 'src/assets/bg_96_20260520.png', size: 96, kind: 'rgb' }
  ];

  const families = new Map();   // id -> [{ size, alpha }] sorted by size
  const templateCache = new Map();
  let loadPromise = null;

  /* ------------------------------------------------------------------ *
   * Template loading
   * ------------------------------------------------------------------ */

  function loadTemplates() {
    if (loadPromise) return loadPromise;

    loadPromise = Promise.all(TEMPLATE_SOURCES.map(readTemplateSource))
      .then(entries => {
        entries.filter(Boolean).forEach(entry => {
          if (!families.has(entry.id)) families.set(entry.id, []);
          families.get(entry.id).push(entry);
        });
        families.forEach(list => list.sort((a, b) => a.size - b.size));
        return families;
      })
      .catch(err => {
        console.error('Alpha template load failed:', err);
        return families;
      });

    return loadPromise;
  }

  async function readTemplateSource(descriptor) {
    try {
      const bitmap = await loadBitmap(descriptor.src);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bitmap, 0, 0);
      const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      const alpha = new Float32Array(bitmap.width * bitmap.height);

      for (let i = 0; i < alpha.length; i++) {
        const o = i * 4;
        alpha[i] = Math.max(data[o], data[o + 1], data[o + 2]) / 255;
      }

      if (bitmap.close) bitmap.close();
      return { id: descriptor.id, size: bitmap.width, alpha };
    } catch (err) {
      console.warn('Skipping template', descriptor.src, err);
      return null;
    }
  }

  function loadBitmap(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Cannot load ' + src));
      img.src = src;
    });
  }

  /* ------------------------------------------------------------------ *
   * Template preparation (resample + Laplacian signature)
   * ------------------------------------------------------------------ */

  function getTemplate(familyId, size) {
    const n = Math.max(16, Math.round(size));
    const key = familyId + ':' + n;
    if (templateCache.has(key)) return templateCache.get(key);

    const list = families.get(familyId);
    if (!list || !list.length) return null;

    /* Resample from the closest captured template to limit interpolation error. */
    let source = list[0];
    for (const entry of list) {
      if (Math.abs(entry.size - n) < Math.abs(source.size - n)) source = entry;
    }

    const alpha = source.size === n ? source.alpha : resampleAlpha(source.alpha, source.size, n);
    const template = buildTemplate(familyId, n, alpha);
    templateCache.set(key, template);
    return template;
  }

  function resampleAlpha(src, srcSize, n) {
    const out = new Float32Array(n * n);
    const ratio = (srcSize - 1) / Math.max(1, n - 1);

    for (let y = 0; y < n; y++) {
      const sy = y * ratio;
      const y0 = Math.floor(sy);
      const y1 = Math.min(srcSize - 1, y0 + 1);
      const fy = sy - y0;
      for (let x = 0; x < n; x++) {
        const sx = x * ratio;
        const x0 = Math.floor(sx);
        const x1 = Math.min(srcSize - 1, x0 + 1);
        const fx = sx - x0;
        const top = src[y0 * srcSize + x0] * (1 - fx) + src[y0 * srcSize + x1] * fx;
        const bot = src[y1 * srcSize + x0] * (1 - fx) + src[y1 * srcSize + x1] * fx;
        out[y * n + x] = top * (1 - fy) + bot * fy;
      }
    }
    return out;
  }

  /* The signature is the discrete Laplacian of the alpha map. Because
   * L(image) = a*255 + (1-a)*L(bg), the Laplacian of a watermarked patch is
   * dominated by the Laplacian of `a` scaled by (255 - background), which is
   * why correlating Laplacians is background independent. */
  /* The captured templates were photographed off a real screen, so their
   * "transparent" background is not exactly zero — bg_96_20260520.png sits at
   * roughly 0.012 with per-pixel dither. Left alone that dither dominates the
   * Laplacian signature and the sparkle shape gets lost in it. Estimate the
   * floor from the lower half of the distribution and flatten everything under
   * it, which also guarantees we never touch pixels outside the glyph. */
  function denoiseAlpha(alpha) {
    const sorted = Float32Array.from(alpha).sort();
    const median = sorted[sorted.length >> 1];
    const p90 = sorted[Math.floor(sorted.length * 0.9)];
    const floor = Math.min(median * 2.5 + 0.004, p90 * 0.25);
    const out = new Float32Array(alpha.length);
    const scale = 1 / Math.max(1e-6, 1 - floor);

    for (let i = 0; i < alpha.length; i++) {
      out[i] = alpha[i] <= floor ? 0 : (alpha[i] - floor) * scale;
    }
    return out;
  }

  function buildTemplate(familyId, n, rawAlpha) {
    const alpha = denoiseAlpha(rawAlpha);
    const lap = new Float32Array(n * n);
    let energy = 0;
    let coverage = 0;

    for (let y = 1; y < n - 1; y++) {
      for (let x = 1; x < n - 1; x++) {
        const i = y * n + x;
        const v = 4 * alpha[i] - alpha[i - 1] - alpha[i + 1] - alpha[i - n] - alpha[i + n];
        lap[i] = v;
        energy += v * v;
      }
    }
    for (let i = 0; i < alpha.length; i++) if (alpha[i] > 0.02) coverage++;

    /* Sparse index of the significant Laplacian samples keeps scoring fast for
     * large templates without losing the thin sparkle arms. */
    const threshold = Math.sqrt(energy / Math.max(1, n * n)) * 0.30;
    const idx = [];
    const val = [];
    for (let y = 1; y < n - 1; y++) {
      for (let x = 1; x < n - 1; x++) {
        const i = y * n + x;
        if (Math.abs(lap[i]) >= threshold) { idx.push(i); val.push(lap[i]); }
      }
    }

    let sparseEnergy = 0;
    for (let i = 0; i < val.length; i++) sparseEnergy += val[i] * val[i];

    return {
      familyId,
      size: n,
      alpha,
      lap,
      energy,
      coverage,
      sparseIdx: Int32Array.from(idx),
      sparseVal: Float32Array.from(val),
      sparseEnergy
    };
  }

  /* ------------------------------------------------------------------ *
   * Region of interest: luminance + Laplacian
   * ------------------------------------------------------------------ */

  function buildRoi(imageData, x0, y0, w, h) {
    const { data, width } = imageData;
    const lum = new Float32Array(w * h);

    for (let y = 0; y < h; y++) {
      let src = ((y0 + y) * width + x0) * 4;
      let dst = y * w;
      for (let x = 0; x < w; x++, src += 4, dst++) {
        lum[dst] = 0.299 * data[src] + 0.587 * data[src + 1] + 0.114 * data[src + 2];
      }
    }

    const lap = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        lap[i] = 4 * lum[i] - lum[i - 1] - lum[i + 1] - lum[i - w] - lum[i + w];
      }
    }

    return { x0, y0, w, h, lum, lap };
  }

  /* Normalised cross-correlation between the ROI Laplacian and the template
   * Laplacian, evaluated at ROI-local (px, py). `stride` subsamples the sparse
   * index for a cheap coarse pass. */
  function score(roi, tpl, px, py, stride) {
    const { lap, w } = roi;
    const idx = tpl.sparseIdx;
    const val = tpl.sparseVal;
    const n = tpl.size;
    const step = stride || 1;
    let sxy = 0, sxx = 0, syy = 0;

    for (let k = 0; k < idx.length; k += step) {
      const t = idx[k];
      const ty = (t / n) | 0;
      const tx = t - ty * n;
      const image = lap[(py + ty) * w + px + tx];
      const a = val[k];
      sxy += a * image;
      sxx += a * a;
      syy += image * image;
    }

    if (sxx < 1e-9 || syy < 1e-6) return 0;
    return sxy / Math.sqrt(sxx * syy);
  }

  /* Least-squares amplitude of the template inside the patch. Its *sign* tells
   * the bisection whether we under- or over-subtracted. */
  function residualAmplitude(patch, tpl, strength) {
    const n = tpl.size;
    const p = n + 2;
    const alpha = tpl.alpha;
    const work = new Float32Array(p * p);
    work.set(patch);

    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const a = Math.min(alpha[y * n + x] * strength, MAX_ALPHA);
        if (a < MIN_ALPHA) continue;
        const i = (y + 1) * p + (x + 1);
        work[i] = (work[i] - a * LOGO_VALUE) / (1 - a);
      }
    }

    const idx = tpl.sparseIdx;
    const val = tpl.sparseVal;
    let sxy = 0, sxx = 0, syy = 0;

    for (let k = 0; k < idx.length; k++) {
      const t = idx[k];
      const ty = (t / n) | 0;
      const tx = t - ty * n;
      const i = (ty + 1) * p + (tx + 1);
      const l = 4 * work[i] - work[i - 1] - work[i + 1] - work[i - p] - work[i + p];
      const a = val[k];
      sxy += a * l;
      sxx += a * a;
      syy += l * l;
    }

    const ncc = sxx > 1e-9 && syy > 1e-6 ? sxy / Math.sqrt(sxx * syy) : 0;
    return { amplitude: sxx > 1e-9 ? sxy / sxx : 0, ncc };
  }

  function extractLumPatch(roi, px, py, n) {
    const p = n + 2;
    const out = new Float32Array(p * p);
    for (let y = 0; y < p; y++) {
      const sy = py - 1 + y;
      for (let x = 0; x < p; x++) {
        const sx = px - 1 + x;
        out[y * p + x] = (sy >= 0 && sy < roi.h && sx >= 0 && sx < roi.w)
          ? roi.lum[sy * roi.w + sx]
          : 0;
      }
    }
    return out;
  }

  /* Solve for the blend strength. A clean patch converges to ~0 and is
   * rejected by MIN_STRENGTH; this is the gate that stops the tool from
   * carving a sparkle into images that never had one. */
  function fitStrength(roi, tpl, px, py) {
    const patch = extractLumPatch(roi, px, py, tpl.size);
    let lo = 0;
    let hi = MAX_STRENGTH + 0.2;

    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2;
      if (residualAmplitude(patch, tpl, mid).amplitude > 0) lo = mid;
      else hi = mid;
    }

    const strength = (lo + hi) / 2;
    return { strength, patch, residual: residualAmplitude(patch, tpl, strength) };
  }

  /* ------------------------------------------------------------------ *
   * Positional search
   * ------------------------------------------------------------------ */

  function refine(roi, tpl, cx, cy, radius, coarseStep) {
    const n = tpl.size;
    const maxX = roi.w - n - 1;
    const maxY = roi.h - n - 1;
    if (maxX < 1 || maxY < 1) return null;

    const minX = clamp(cx - radius, 1, maxX);
    const capX = clamp(cx + radius, 1, maxX);
    const minY = clamp(cy - radius, 1, maxY);
    const capY = clamp(cy + radius, 1, maxY);
    const stride = Math.max(1, Math.round(tpl.sparseIdx.length / 420));

    let best = { s: -2, x: minX, y: minY };
    for (let y = minY; y <= capY; y += coarseStep) {
      for (let x = minX; x <= capX; x += coarseStep) {
        const s = score(roi, tpl, x, y, stride);
        if (s > best.s) best = { s, x, y };
      }
    }
    if (best.s <= 0.05) return { score: best.s, x: best.x, y: best.y, tpl };

    /* Full-resolution refinement around the coarse winner. */
    const rx = coarseStep;
    let fine = { s: score(roi, tpl, best.x, best.y, 1), x: best.x, y: best.y };
    for (let y = Math.max(1, best.y - rx); y <= Math.min(maxY, best.y + rx); y++) {
      for (let x = Math.max(1, best.x - rx); x <= Math.min(maxX, best.x + rx); x++) {
        const s = score(roi, tpl, x, y, 1);
        if (s > fine.s) fine = { s, x, y };
      }
    }

    return { score: fine.s, x: fine.x, y: fine.y, tpl };
  }

  function scaleLadder(width, height) {
    const limit = Math.min(width, height) / 2.6;
    const sizes = new Set();
    if (width > 1024 && height > 1024) sizes.add(96);
    sizes.add(48);
    sizes.add(96);
    for (let n = 28; n <= 176; n = Math.round(n * 1.11)) sizes.add(n);
    return [...sizes].filter(n => n >= 20 && n <= limit).sort((a, b) => a - b);
  }

  function detect(imageData) {
    const { width, height } = imageData;
    if (width < 40 || height < 40) return { found: false, reason: 'too-small' };
    if (!families.size) return { found: false, reason: 'no-templates' };

    /* The mark always lives in the bottom-right safe area. Searching only there
     * is faster and removes an entire class of false positives (faces,
     * highlights, UI chrome, text) elsewhere in the frame. */
    const roiW = Math.min(width, Math.max(260, Math.round(width * 0.42)));
    const roiH = Math.min(height, Math.max(260, Math.round(height * 0.42)));
    const roi = buildRoi(imageData, width - roiW, height - roiH, roiW, roiH);

    const familyIds = [...families.keys()];
    let bestScore = 0;
    let rejection = null;

    /* Search is staged from cheapest and most constrained to broadest. Each
     * stage is fully validated before the next one runs, so the common case
     * (an untouched Gemini export) costs one tiny correlation pass, and the
     * expensive sweep only happens when the cheap stages genuinely failed. */
    const stages = [
      () => canonicalCandidates(roi, familyIds, width, height),
      () => scaledCandidates(roi, familyIds, width, height),
      () => sweepCandidates(roi, familyIds, width, height)
    ];

    for (const stage of stages) {
      const candidates = stage();
      const top = pickBest(candidates);
      if (top && top.score > bestScore) bestScore = top.score;

      const outcome = validate(roi, candidates);
      if (outcome.found) {
        return {
          found: true,
          x: roi.x0 + outcome.candidate.x,
          y: roi.y0 + outcome.candidate.y,
          size: outcome.candidate.tpl.size,
          family: outcome.candidate.tpl.familyId,
          strength: clamp(outcome.fit.strength, MIN_STRENGTH, MAX_STRENGTH),
          score: outcome.candidate.score,
          residual: outcome.fit.residual.ncc,
          template: outcome.candidate.tpl
        };
      }
      if (outcome.reason !== 'no-match') rejection = outcome;
    }

    return rejection
      ? { found: false, reason: rejection.reason, score: rejection.score, strength: rejection.strength }
      : { found: false, reason: 'no-match', score: bestScore };
  }

  /* Stage 1 — canonical, unmodified Gemini geometry. Exact and near free. */
  function canonicalCandidates(roi, familyIds, width, height) {
    const layouts = width > 1024 && height > 1024
      ? [{ n: 96, m: 64 }, { n: 48, m: 32 }, { n: 96, m: 192 }]
      : [{ n: 48, m: 32 }, { n: 96, m: 64 }, { n: 36, m: 24 }];
    const out = [];

    for (const familyId of familyIds) {
      for (const { n, m } of layouts) {
        const tpl = getTemplate(familyId, n);
        if (!tpl || n + m >= Math.min(roi.w, roi.h)) continue;
        const hit = refine(roi, tpl, roi.w - m - n, roi.h - m - n, 5, 1);
        if (hit) out.push(hit);
      }
    }
    return out;
  }

  /* Stage 2 — uniformly resized exports. Gemini keeps margin === size * 2/3
   * for every documented variant, so a rescaled image still satisfies
   * position = (w - 5n/3, h - 5n/3) and the 2-D search collapses to a 1-D
   * scan over the scale ladder. */
  function scaledCandidates(roi, familyIds, width, height) {
    const out = [];
    for (const familyId of familyIds) {
      for (const n of scaleLadder(width, height)) {
        const tpl = getTemplate(familyId, n);
        if (!tpl) continue;
        const offset = Math.round(n * (1 + MARGIN_RATIO));
        const cx = roi.w - offset;
        const cy = roi.h - offset;
        if (cx < 1 || cy < 1) continue;
        const hit = refine(roi, tpl, cx, cy, Math.max(4, Math.round(n * 0.30)), 2);
        if (hit) out.push(hit);
      }
    }
    return out;
  }

  /* Stage 3 — cropped, padded, or re-composited images: sweep the whole
   * bottom-right block at every scale. */
  function sweepCandidates(roi, familyIds, width, height) {
    const out = [];
    for (const familyId of familyIds) {
      for (const n of scaleLadder(width, height)) {
        const tpl = getTemplate(familyId, n);
        if (!tpl) continue;
        const maxSpan = Math.min(roi.w, roi.h) - n - 2;
        if (maxSpan < 2) continue;
        const span = Math.min(Math.round(n * 6), maxSpan);
        const cx = roi.w - n - Math.round(span / 2);
        const cy = roi.h - n - Math.round(span / 2);
        const hit = refine(roi, tpl, cx, cy, Math.round(span / 2), Math.max(2, Math.round(n / 8)));
        if (hit) out.push(hit);
      }
    }
    return out;
  }

  /* Validate several of the strongest candidates rather than only the top
   * one. A slightly-wrong scale can out-score the true match on raw
   * correlation, but it cannot survive the strength and residual gates — so
   * the gates, not the ranking, decide what actually gets edited. */
  function validate(roi, candidates) {
    const shortlist = candidates
      .filter(c => c && c.score >= MATCH_THRESHOLD)
      .sort((a, b) => b.score - a.score)
      .slice(0, 10);

    if (!shortlist.length) return { found: false, reason: 'no-match', score: 0 };

    let rejection = null;
    let accepted = null;

    for (const candidate of shortlist) {
      const polished = polish(roi, candidate);
      const fit = fitStrength(roi, polished.tpl, polished.x, polished.y);

      if (!(fit.strength >= MIN_STRENGTH && fit.strength <= MAX_STRENGTH)) {
        if (!rejection || polished.score > rejection.score) {
          rejection = { found: false, reason: 'weak-fit', score: polished.score, strength: fit.strength };
        }
        continue;
      }

      if (Math.abs(fit.residual.ncc) > Math.abs(polished.score) * RESIDUAL_RATIO) {
        if (!rejection || rejection.reason === 'weak-fit') {
          rejection = { found: false, reason: 'residual', score: polished.score };
        }
        continue;
      }

      /* Rank survivors by how completely the sparkle structure disappeared. */
      const quality = polished.score - Math.abs(fit.residual.ncc);
      if (!accepted || quality > accepted.quality) {
        accepted = { found: true, candidate: polished, fit, quality };
      }
    }

    return accepted || rejection || { found: false, reason: 'no-match', score: 0 };
  }

  /* Sub-scale alignment. A template resampled to the wrong size lands between
   * pixels, so nudging ±2px and re-testing neighbouring scales recovers the
   * true geometry before the gates run. */
  function polish(roi, candidate) {
    let best = candidate;

    for (const delta of [-2, -1, 1, 2]) {
      const n = candidate.tpl.size + delta;
      if (n < 20) continue;
      const tpl = getTemplate(candidate.tpl.familyId, n);
      if (!tpl || tpl.size === candidate.tpl.size) continue;
      /* Keep the glyph centre fixed while the box grows or shrinks. */
      const cx = candidate.x - Math.round(delta / 2);
      const cy = candidate.y - Math.round(delta / 2);
      const hit = refine(roi, tpl, cx, cy, 2, 1);
      if (hit && hit.score > best.score) best = hit;
    }

    return best;
  }

  function pickBest(list) {
    let best = null;
    for (const item of list) {
      if (!item) continue;
      /* Prefer higher correlation; break ties toward larger templates, which
       * carry more evidence per match. */
      if (!best || item.score > best.score + 1e-6 ||
        (Math.abs(item.score - best.score) <= 1e-6 && item.tpl.size > best.tpl.size)) {
        best = item;
      }
    }
    return best;
  }

  /* ------------------------------------------------------------------ *
   * Restoration
   * ------------------------------------------------------------------ */

  function restore(imageData, detection) {
    if (!detection || !detection.found) return false;

    const tpl = detection.template;
    const { alpha, size: n } = tpl;
    const { x, y, strength } = detection;
    const { data, width, height } = imageData;

    for (let row = 0; row < n; row++) {
      const py = y + row;
      if (py < 0 || py >= height) continue;

      for (let col = 0; col < n; col++) {
        const px = x + col;
        if (px < 0 || px >= width) continue;

        const a = Math.min(alpha[row * n + col] * strength, MAX_ALPHA);
        if (a < MIN_ALPHA) continue;

        const inv = 1 - a;
        const o = (py * width + px) * 4;
        for (let c = 0; c < 3; c++) {
          const v = (data[o + c] - a * LOGO_VALUE) / inv;
          data[o + c] = v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
        }
      }
    }
    return true;
  }

  /* ------------------------------------------------------------------ *
   * Public pipeline
   * ------------------------------------------------------------------ */

  async function decodeImage(file) {
    if (typeof createImageBitmap === 'function') {
      try { return await createImageBitmap(file); } catch (_) { /* fall through */ }
    }
    const url = URL.createObjectURL(file);
    try {
      const img = await loadBitmap(url);
      return img;
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 0);
    }
  }

  /* Detection is O(template x position) and can take ~0.8s on a large clean
   * image. Running it on the main thread would freeze scrolling and the
   * compare slider, so it is pushed to a worker whenever one is available and
   * falls back to inline execution otherwise. */
  let worker = null;
  let workerReady = null;
  let workerJob = 0;
  const pending = new Map();

  function ensureWorker() {
    if (workerReady) return workerReady;
    if (typeof Worker === 'undefined') return (workerReady = Promise.resolve(null));

    workerReady = new Promise(resolve => {
      let settled = false;
      const finish = value => { if (!settled) { settled = true; resolve(value); } };

      try {
        worker = new Worker('worker.js');
      } catch (err) {
        console.warn('Worker unavailable, running inline:', err);
        return finish(null);
      }

      worker.onerror = () => {
        worker = null;
        pending.forEach(entry => entry.reject(new Error('worker-error')));
        pending.clear();
        finish(null);
      };

      worker.onmessage = event => {
        const msg = event.data;
        if (msg.type === 'ready') return finish(worker);
        if (msg.type !== 'result') return;
        const entry = pending.get(msg.id);
        if (!entry) return;
        pending.delete(msg.id);
        entry.resolve(msg);
      };

      const templates = [];
      families.forEach(list => list.forEach(t => templates.push({ id: t.id, size: t.size, alpha: t.alpha })));
      worker.postMessage({ type: 'templates', templates });

      /* Never let a wedged worker block the UI — fall back to inline. */
      setTimeout(() => finish(null), 8000);
    });

    return workerReady;
  }

  async function runDetection(imageData) {
    const active = await ensureWorker();

    if (active) {
      try {
        const id = ++workerJob;
        const copy = new Uint8ClampedArray(imageData.data);
        const result = await new Promise((resolve, reject) => {
          pending.set(id, { resolve, reject });
          active.postMessage(
            { type: 'process', id, width: imageData.width, height: imageData.height, buffer: copy.buffer },
            [copy.buffer]
          );
        });
        return {
          detection: result.detection,
          data: result.changed ? new Uint8ClampedArray(result.buffer) : null
        };
      } catch (err) {
        console.warn('Worker detection failed, running inline:', err);
      }
    }

    const detection = detect(imageData);
    const changed = detection.found ? restore(imageData, detection) : false;
    return {
      detection: {
        found: detection.found,
        reason: detection.reason || null,
        x: detection.x || 0,
        y: detection.y || 0,
        size: detection.size || 0,
        score: detection.score || 0,
        strength: detection.strength || 0
      },
      data: changed ? imageData.data : null
    };
  }

  async function processImage(file) {
    await loadTemplates();
    const bitmap = await decodeImage(file);
    const width = bitmap.naturalWidth || bitmap.width;
    const height = bitmap.naturalHeight || bitmap.height;

    const originalCanvas = document.createElement('canvas');
    originalCanvas.width = width;
    originalCanvas.height = height;
    originalCanvas.getContext('2d', { willReadFrequently: true }).drawImage(bitmap, 0, 0);

    const cleanedCanvas = document.createElement('canvas');
    cleanedCanvas.width = width;
    cleanedCanvas.height = height;
    const ctx = cleanedCanvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    if (bitmap.close) bitmap.close();

    const imageData = ctx.getImageData(0, 0, width, height);
    const { detection, data } = await runDetection(imageData);

    if (data) {
      ctx.putImageData(new ImageData(data, width, height), 0, 0);
    }

    return { originalCanvas, cleanedCanvas, width, height, detection };
  }

  /* ------------------------------------------------------------------ *
   * Export helpers
   * ------------------------------------------------------------------ */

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

  function rasterCanvasToBlob(canvas, format, quality) {
    const target = format === 'jpeg' ? flattenCanvas(canvas) : canvas;
    const mime = format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
    const q = format === 'png' ? undefined : clamp(quality || 0.92, 0.4, 1);

    return new Promise(resolve => {
      target.toBlob(blob => {
        if (blob && (format !== 'webp' || blob.type === 'image/webp')) resolve(blob);
        else if (format === 'webp') rasterCanvasToBlob(canvas, 'jpeg', q).then(resolve);
        else target.toBlob(fallback => resolve(fallback), 'image/png');
      }, mime, q);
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
    const jpeg = await rasterCanvasToBlob(flat, 'jpeg', clamp(quality || 0.92, 0.4, 1));
    const bytes = new Uint8Array(await jpeg.arrayBuffer());
    const pageW = Math.max(1, +(flat.width * 0.75).toFixed(2));
    const pageH = Math.max(1, +(flat.height * 0.75).toFixed(2));
    const encoder = new TextEncoder();
    const parts = [];
    const offsets = [0];
    let length = 0;

    const add = part => {
      parts.push(part);
      length += typeof part === 'string' ? encoder.encode(part).length : part.byteLength;
    };
    const object = (id, body) => {
      offsets[id] = length;
      add(`${id} 0 obj\n${body}\nendobj\n`);
    };

    add('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    object(2, '<< /Type /Pages /Count 1 /Kids [3 0 R] >>');
    object(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);

    offsets[4] = length;
    add(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${flat.width} /Height ${flat.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.byteLength} >>\nstream\n`);
    add(bytes);
    add('\nendstream\nendobj\n');

    const content = `q\n${pageW} 0 0 ${pageH} 0 0 cm\n/Im0 Do\nQ`;
    object(5, `<< /Length ${encoder.encode(content).length} >>\nstream\n${content}\nendstream`);

    const xref = length;
    add('xref\n0 6\n0000000000 65535 f \n');
    for (let i = 1; i <= 5; i++) add(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
    add(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);

    return new Blob(parts, { type: 'application/pdf' });
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  global.GeminiEngine = { processImage, loadTemplates, canvasToBlob, formatBytes };
  global.processImage = processImage;
  global.canvasToBlob = canvasToBlob;
  global.formatBytes = formatBytes;

  /* Headless hook used by scripts/engine-test.mjs. Exposes the pure detection
   * core so the accept/reject gates can be regression tested without a DOM. */
  global.__geminiEngineInternals = {
    registerTemplate(id, size, alpha) {
      if (!families.has(id)) families.set(id, []);
      families.get(id).push({ id, size, alpha });
      families.get(id).sort((a, b) => a.size - b.size);
      templateCache.clear();
    },
    reset() { families.clear(); templateCache.clear(); },
    getTemplate,
    detect,
    restore,
    constants: { MATCH_THRESHOLD, MIN_STRENGTH, MAX_STRENGTH, RESIDUAL_RATIO, MAX_ALPHA, LOGO_VALUE }
  };
})(typeof window !== 'undefined' ? window : globalThis);
