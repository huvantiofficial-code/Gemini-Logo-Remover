/* Gemini Watermark Remover — UI layer.
 *
 * The interface deliberately reports nothing about detection. Earlier versions
 * printed "Gemini mark removed · 99%", "Automatic detection", and similar
 * copy; that is internal telemetry, not something a user needs to read. The
 * before/after comparison is the only honest report, so it is the only one.
 */

(function () {
  'use strict';

  const $ = id => document.getElementById(id);

  const fileInput = $('file-input');
  const uploadZone = $('upload-zone');
  const dropOverlay = $('drop-overlay');
  const progress = $('progress');
  const progressFill = progress.querySelector('.progress-fill');
  const result = $('result');

  const viewerStage = $('viewer-stage');
  const paneCompare = $('pane-compare');
  const paneSingle = $('pane-single');
  const imgBase = $('img-base');
  const imgTop = $('img-top');
  const imgSingle = $('img-single');
  const handle = $('handle');
  const segs = [...document.querySelectorAll('.seg')];
  const zoomBtn = $('zoom-btn');

  const downloadName = $('download-name');
  const downloadFormat = $('download-format');
  const targetSize = $('target-size');
  const outputScale = $('output-scale');
  const qualitySlider = $('quality-slider');
  const qualityValue = $('quality-value');
  const qualityField = $('quality-field');
  const sizeInfo = $('size-info');
  const downloadBtn = $('download-btn');
  const optimizeBtn = $('optimize-btn');
  const newImageBtn = $('new-image-btn');
  const themeToggle = $('theme-toggle');

  const state = {
    originalCanvas: null,
    cleanedCanvas: null,
    width: 0,
    height: 0,
    detection: null,
    file: null,
    urls: [],
    split: 0.5,
    view: 'compare',
    zoomed: false,
    job: 0,
    sizeToken: 0
  };

  /* ------------------------------------------------------------ Theme */

  const THEME_KEY = 'gwr-theme';

  function prefersDark() {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  function isDark() {
    const t = document.documentElement.dataset.theme;
    return t ? t === 'dark' : prefersDark();
  }

  function applyTheme(theme) {
    if (theme) document.documentElement.dataset.theme = theme;
    themeToggle.setAttribute('aria-pressed', String(isDark()));
  }

  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light') applyTheme(saved);
    else applyTheme(null);
  } catch (_) {
    applyTheme(null);
  }

  themeToggle.addEventListener('click', () => {
    const next = isDark() ? 'light' : 'dark';
    applyTheme(next);
    try { localStorage.setItem(THEME_KEY, next); } catch (_) { /* ignore */ }
  });

  /* ------------------------------------------------------------ Upload */

  uploadZone.addEventListener('click', () => fileInput.click());
  uploadZone.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
  });

  fileInput.addEventListener('change', () => {
    if (fileInput.files && fileInput.files[0]) handleFile(fileInput.files[0]);
    fileInput.value = '';
  });

  let dragDepth = 0;

  function showOverlay(show) {
    dropOverlay.classList.toggle('is-visible', show);
    uploadZone.classList.toggle('is-active', show && !state.file);
  }

  window.addEventListener('dragenter', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    showOverlay(true);
  });

  window.addEventListener('dragover', e => {
    if (hasFiles(e)) e.preventDefault();
  });

  window.addEventListener('dragleave', e => {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) showOverlay(false);
  });

  window.addEventListener('drop', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    showOverlay(false);
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) handleFile(file);
  });

  function hasFiles(e) {
    return e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
  }

  document.addEventListener('paste', e => {
    const item = [...(e.clipboardData ? e.clipboardData.files : [])][0];
    if (item && item.type.startsWith('image/')) handleFile(item);
  });

  /* ----------------------------------------------------------- Process */

  async function handleFile(file) {
    if (!file || !file.type.startsWith('image/')) return;
    state.file = file;
    downloadName.value = baseName(file.name);
    await run();
  }

  async function run() {
    const job = ++state.job;

    releaseUrls();
    result.classList.add('is-hidden');
    uploadZone.classList.add('is-hidden');
    newImageBtn.classList.remove('is-hidden');
    progress.classList.remove('is-hidden');
    progressFill.style.width = '12%';

    try {
      await nextFrame();
      progressFill.style.width = '46%';

      const output = await GeminiEngine.processImage(state.file);
      if (job !== state.job) return;

      state.originalCanvas = output.originalCanvas;
      state.cleanedCanvas = output.cleanedCanvas;
      state.width = output.width;
      state.height = output.height;
      state.detection = output.detection;

      progressFill.style.width = '78%';

      const [beforeUrl, afterUrl] = await Promise.all([
        canvasUrl(output.originalCanvas),
        canvasUrl(output.cleanedCanvas)
      ]);
      if (job !== state.job) return;

      state.urls = [beforeUrl, afterUrl];
      imgBase.src = beforeUrl;
      imgTop.src = afterUrl;
      await Promise.all([decoded(imgBase), decoded(imgTop)]);
      if (job !== state.job) return;

      progressFill.style.width = '100%';
      await sleep(140);
      if (job !== state.job) return;

      progress.classList.add('is-hidden');
      progressFill.style.width = '0';
      result.classList.remove('is-hidden');

      setZoom(false);
      setSplit(0.5);
      setView('compare');
      syncQualityVisibility();
      updateSize();
    } catch (err) {
      console.error(err);
      if (job !== state.job) return;
      progress.classList.add('is-hidden');
      progressFill.style.width = '0';
      uploadZone.classList.remove('is-hidden');
      newImageBtn.classList.add('is-hidden');
      state.file = null;
    }
  }

  newImageBtn.addEventListener('click', reset);

  function reset() {
    state.job++;
    releaseUrls();
    state.file = null;
    state.originalCanvas = null;
    state.cleanedCanvas = null;
    state.detection = null;
    imgBase.removeAttribute('src');
    imgTop.removeAttribute('src');
    imgSingle.removeAttribute('src');
    result.classList.add('is-hidden');
    progress.classList.add('is-hidden');
    newImageBtn.classList.add('is-hidden');
    uploadZone.classList.remove('is-hidden');
    sizeInfo.textContent = '—';
    sizeInfo.removeAttribute('data-state');
  }

  function releaseUrls() {
    state.urls.forEach(url => URL.revokeObjectURL(url));
    state.urls = [];
  }

  /* -------------------------------------------------------------- View */

  segs.forEach(btn => btn.addEventListener('click', () => setView(btn.dataset.view)));

  function setView(view) {
    state.view = view;
    segs.forEach(btn => {
      const active = btn.dataset.view === view;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    const single = view !== 'compare';
    paneCompare.classList.toggle('is-hidden', single);
    paneSingle.classList.toggle('is-hidden', !single);

    if (single) {
      const url = view === 'original' ? state.urls[0] : state.urls[1];
      if (url && imgSingle.src !== url) imgSingle.src = url;
    }
  }

  /* Compare divider. Driven by a CSS custom property so the browser handles
   * compositing — no canvas redraw per pointer move, which is what made the
   * old slider stutter on phones and on large images. */
  function setSplit(ratio) {
    state.split = Math.min(1, Math.max(0, ratio));
    const pct = (state.split * 100).toFixed(3) + '%';
    paneCompare.style.setProperty('--split', pct);
    handle.setAttribute('aria-valuenow', String(Math.round(state.split * 100)));
  }

  let dragging = false;
  let rafId = 0;
  let pendingX = 0;

  function pointerToSplit(clientX) {
    const rect = paneCompare.getBoundingClientRect();
    if (!rect.width) return state.split;
    return (clientX - rect.left) / rect.width;
  }

  function scheduleSplit(clientX) {
    pendingX = clientX;
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      setSplit(pointerToSplit(pendingX));
    });
  }

  function startDrag(e) {
    dragging = true;
    handle.setPointerCapture && handle.setPointerCapture(e.pointerId);
    scheduleSplit(e.clientX);
    e.preventDefault();
  }

  handle.addEventListener('pointerdown', startDrag);
  handle.addEventListener('pointermove', e => { if (dragging) scheduleSplit(e.clientX); });
  handle.addEventListener('pointerup', () => { dragging = false; });
  handle.addEventListener('pointercancel', () => { dragging = false; });

  /* Tapping or dragging anywhere on the image also moves the divider. */
  paneCompare.addEventListener('pointerdown', e => {
    if (e.target === handle || handle.contains(e.target)) return;
    dragging = true;
    paneCompare.setPointerCapture && paneCompare.setPointerCapture(e.pointerId);
    scheduleSplit(e.clientX);
  });
  paneCompare.addEventListener('pointermove', e => { if (dragging) scheduleSplit(e.clientX); });
  paneCompare.addEventListener('pointerup', () => { dragging = false; });
  paneCompare.addEventListener('pointercancel', () => { dragging = false; });

  handle.addEventListener('keydown', e => {
    const step = e.shiftKey ? 0.1 : 0.02;
    if (e.key === 'ArrowLeft') { setSplit(state.split - step); e.preventDefault(); }
    else if (e.key === 'ArrowRight') { setSplit(state.split + step); e.preventDefault(); }
    else if (e.key === 'Home') { setSplit(0); e.preventDefault(); }
    else if (e.key === 'End') { setSplit(1); e.preventDefault(); }
  });

  /* Zoom focuses the bottom-right region where the mark lives, so the user can
   * actually see the difference instead of squinting at a downscaled preview. */
  zoomBtn.addEventListener('click', () => setZoom(!state.zoomed));

  function setZoom(on) {
    state.zoomed = on;
    zoomBtn.setAttribute('aria-pressed', String(on));

    if (!on || !state.width) {
      [imgBase, imgTop, imgSingle].forEach(img => {
        img.style.transform = '';
        img.style.transformOrigin = '';
      });
      viewerStage.style.removeProperty('overflow');
      return;
    }

    const d = state.detection;
    const cx = d && d.found ? (d.x + d.size / 2) / state.width : 0.86;
    const cy = d && d.found ? (d.y + d.size / 2) / state.height : 0.86;
    const scale = 3;

    [imgBase, imgTop, imgSingle].forEach(img => {
      img.style.transformOrigin = `${(cx * 100).toFixed(2)}% ${(cy * 100).toFixed(2)}%`;
      img.style.transform = `scale(${scale})`;
    });
  }

  /* --------------------------------------------------------- Exporting */

  qualitySlider.addEventListener('input', () => {
    qualityValue.textContent = qualitySlider.value;
    debounceSize();
  });

  downloadFormat.addEventListener('change', () => {
    syncQualityVisibility();
    updateSize();
  });

  [outputScale, targetSize].forEach(el => el.addEventListener('change', updateSize));

  function syncQualityVisibility() {
    qualityField.classList.toggle('is-hidden', downloadFormat.value === 'png');
  }

  let sizeTimer = 0;
  function debounceSize() {
    clearTimeout(sizeTimer);
    sizeTimer = setTimeout(updateSize, 180);
  }

  async function updateSize() {
    if (!state.cleanedCanvas) return;
    const token = ++state.sizeToken;
    sizeInfo.textContent = '…';

    try {
      const { blob } = await buildBlob();
      if (token !== state.sizeToken) return;
      const target = parseInt(targetSize.value, 10);
      sizeInfo.textContent = target > 0
        ? `${GeminiEngine.formatBytes(blob.size)} / ${GeminiEngine.formatBytes(target)}`
        : GeminiEngine.formatBytes(blob.size);
      if (target > 0 && blob.size > target) sizeInfo.dataset.state = 'warn';
      else sizeInfo.removeAttribute('data-state');
    } catch (_) {
      if (token === state.sizeToken) sizeInfo.textContent = '—';
    }
  }

  function exportCanvas(scale) {
    const src = state.cleanedCanvas;
    if (!scale || Math.abs(scale - 1) < 0.001) return src;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(src.width * scale));
    canvas.height = Math.max(1, Math.round(src.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  async function buildBlob() {
    const fmt = downloadFormat.value;
    const q = parseInt(qualitySlider.value, 10) / 100;
    const canvas = exportCanvas(parseFloat(outputScale.value));

    if (fmt === 'auto') {
      const results = await Promise.all([
        GeminiEngine.canvasToBlob(canvas, 'webp', q).then(b => ({ blob: b, format: typeFormat(b, 'webp') })),
        GeminiEngine.canvasToBlob(canvas, 'jpeg', q).then(b => ({ blob: b, format: 'jpeg' })),
        GeminiEngine.canvasToBlob(canvas, 'png', q).then(b => ({ blob: b, format: 'png' }))
      ]);
      return results.filter(r => r.blob && r.blob.size).sort((a, b) => a.blob.size - b.blob.size)[0];
    }

    const blob = await GeminiEngine.canvasToBlob(canvas, fmt, q);
    return { blob, format: typeFormat(blob, fmt) };
  }

  downloadBtn.addEventListener('click', async () => {
    if (!state.cleanedCanvas) return;
    downloadBtn.disabled = true;
    try {
      const { blob, format } = await buildBlob();
      const a = document.createElement('a');
      const url = URL.createObjectURL(blob);
      a.href = url;
      a.download = fileNameFor(downloadName.value, extFor(format));
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } finally {
      downloadBtn.disabled = false;
    }
  });

  optimizeBtn.addEventListener('click', async () => {
    if (!state.cleanedCanvas) return;
    optimizeBtn.disabled = true;

    try {
      const target = parseInt(targetSize.value, 10);
      const selected = downloadFormat.value;
      const formats = selected === 'pdf' ? ['pdf']
        : selected === 'jpeg' || selected === 'webp' ? [selected]
          : ['webp', 'jpeg'];

      const best = target > 0
        ? await fitToTarget(formats, target)
        : await smallestGoodSetting(formats);

      if (best) {
        downloadFormat.value = best.format;
        outputScale.value = String(best.scale);
        qualitySlider.value = String(best.quality);
        qualityValue.textContent = String(best.quality);
        syncQualityVisibility();
      }
      await updateSize();
    } finally {
      optimizeBtn.disabled = false;
    }
  });

  async function fitToTarget(formats, target) {
    const current = parseFloat(outputScale.value);
    const scales = [1, 0.75, 0.5, 0.25].filter(s => s <= current + 0.001);
    let best = null;

    for (const scale of scales) {
      const canvas = exportCanvas(scale);
      for (const format of formats) {
        let lo = 40, hi = 100, found = null;
        for (let i = 0; i < 7; i++) {
          const q = Math.round((lo + hi) / 2);
          const blob = await GeminiEngine.canvasToBlob(canvas, format, q / 100);
          if (blob.size <= target) { found = { format: typeFormat(blob, format), scale, quality: q, size: blob.size }; lo = q + 1; }
          else hi = q - 1;
        }
        if (found && (!best || found.quality > best.quality)) best = found;
      }
      if (best && best.quality >= 82) return best;
    }
    return best;
  }

  async function smallestGoodSetting(formats) {
    const scale = parseFloat(outputScale.value);
    const quality = Math.min(92, Math.max(82, parseInt(qualitySlider.value, 10) - 4));
    const canvas = exportCanvas(scale);
    let best = null;

    for (const format of formats) {
      const blob = await GeminiEngine.canvasToBlob(canvas, format, quality / 100);
      const candidate = { format: typeFormat(blob, format), scale, quality, size: blob.size };
      if (!best || candidate.size < best.size) best = candidate;
    }
    return best;
  }

  /* ----------------------------------------------------------- Helpers */

  function typeFormat(blob, requested) {
    if (!blob) return requested === 'auto' ? 'png' : requested;
    if (blob.type === 'image/jpeg') return 'jpeg';
    if (blob.type === 'image/webp') return 'webp';
    if (blob.type === 'image/png') return 'png';
    if (blob.type === 'application/pdf') return 'pdf';
    return requested === 'auto' ? 'png' : requested;
  }

  function extFor(format) {
    return format === 'jpeg' ? '.jpg' : format === 'webp' ? '.webp' : format === 'pdf' ? '.pdf' : '.png';
  }

  function baseName(name) {
    return (name || 'image').replace(/\.[^.]+$/, '').trim() || 'image';
  }

  function fileNameFor(name, ext) {
    const base = baseName(name).replace(/[\\/:*?"<>|]+/g, '-');
    return base.toLowerCase().endsWith(ext) ? base : base + ext;
  }

  function canvasUrl(canvas) {
    return new Promise(resolve => canvas.toBlob(blob => resolve(URL.createObjectURL(blob)), 'image/png'));
  }

  function decoded(img) {
    if (img.decode) return img.decode().catch(() => {});
    return new Promise(resolve => { img.onload = resolve; img.onerror = resolve; });
  }

  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
  function nextFrame() { return new Promise(r => requestAnimationFrame(r)); }

  /* Warm the templates (and the worker) so the first drop feels instant. */
  if (window.GeminiEngine && GeminiEngine.loadTemplates) {
    GeminiEngine.loadTemplates();
  }
})();
