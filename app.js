/* Gemini Logo & Watermark Remover – UI logic */

(function () {
  'use strict';

  const $ = id => document.getElementById(id);

  const fileInput = $('file-input');
  const uploadZone = $('upload-zone');
  const dropOverlay = $('drop-overlay');
  const processingBar = $('processing-bar');
  const processingFill = processingBar.querySelector('.processing-fill');
  const resultArea = $('result-area');
  const viewBtns = document.querySelectorAll('.view-btn');
  const compareView = $('compare-view');
  const originalView = $('original-view');
  const cleanedView = $('cleaned-view');
  const compareCanvas = $('compare-canvas');
  const originalCanvas = $('original-canvas');
  const cleanedCanvas = $('cleaned-canvas');
  const sliderHandle = $('slider-handle');
  const downloadName = $('download-name');
  const downloadFormat = $('download-format');
  const targetSize = $('target-size');
  const outputScale = $('output-scale');
  const qualitySlider = $('quality-slider');
  const qualityValue = $('quality-value');
  const qualityGroup = $('quality-group');
  const sizeInfo = $('size-info');
  const downloadBtn = $('download-btn');
  const optimizeBtn = $('optimize-btn');
  const newImageBtn = $('new-image-btn');
  const themeToggle = $('theme-toggle');
  const detectStatus = $('detect-status');
  const advancedToggle = $('advanced-toggle');
  const advancedPanel = $('advanced-panel');
  const detectMode = $('detect-mode');
  const cleanupMode = $('cleanup-mode');
  const enhanceMode = $('enhance-mode');

  let removeState = { originalCanvas: null, cleanedCanvas: null, width: 0, height: 0, detection: null };
  let currentFile = null;
  let sliderPos = 0.5;
  let isDragging = false;
  let sizeInfoToken = 0;
  let reprocessTimer = 0;
  let activeProcessId = 0;

  viewBtns.forEach(btn => btn.addEventListener('click', () => setView(btn.dataset.view)));
  themeToggle.addEventListener('click', toggleTheme);
  syncThemeButton();

  function toggleTheme() {
    const root = document.documentElement;
    const isDark = root.dataset.theme === 'dark' || (!root.dataset.theme && window.matchMedia('(prefers-color-scheme: dark)').matches);
    root.dataset.theme = isDark ? 'light' : 'dark';
    syncThemeButton();
  }

  function syncThemeButton() {
    const isDark = document.documentElement.dataset.theme === 'dark' || (!document.documentElement.dataset.theme && window.matchMedia('(prefers-color-scheme: dark)').matches);
    themeToggle.textContent = isDark ? 'Light' : 'Dark';
  }

  function setView(view) {
    viewBtns.forEach(b => b.classList.toggle('active', b.dataset.view === view));
    compareView.classList.toggle('hidden', view !== 'compare');
    originalView.classList.toggle('hidden', view !== 'original');
    cleanedView.classList.toggle('hidden', view !== 'cleaned');
  }

  advancedToggle.addEventListener('click', () => {
    const isOpen = !advancedPanel.classList.contains('hidden');
    advancedPanel.classList.toggle('hidden', isOpen);
    advancedToggle.setAttribute('aria-expanded', String(!isOpen));
  });

  function setupDropZone() {
    uploadZone.addEventListener('click', () => fileInput.click());
    uploadZone.addEventListener('dragover', e => {
      e.preventDefault();
      uploadZone.classList.add('drag-over');
    });
    uploadZone.addEventListener('dragleave', () => uploadZone.classList.remove('drag-over'));
    uploadZone.addEventListener('drop', e => {
      e.preventDefault();
      uploadZone.classList.remove('drag-over');
      dropOverlay.classList.remove('visible');
      if (e.dataTransfer.files.length) handleFile(e.dataTransfer.files[0]);
    });
    fileInput.addEventListener('change', () => {
      if (fileInput.files.length) handleFile(fileInput.files[0]);
      fileInput.value = '';
    });

    document.addEventListener('dragover', e => e.preventDefault());
    document.addEventListener('dragenter', e => {
      e.preventDefault();
      dropOverlay.classList.add('visible');
    });
    document.addEventListener('dragleave', e => {
      if (e.relatedTarget === null || !document.contains(e.relatedTarget)) {
        dropOverlay.classList.remove('visible');
      }
    });
    document.addEventListener('drop', e => {
      e.preventDefault();
      dropOverlay.classList.remove('visible');
    });
  }

  setupDropZone();

  async function handleFile(file) {
    if (!file.type.match(/^image\//)) return;
    currentFile = file;
    downloadName.value = cleanBaseName(file.name);
    await runProcessing({ initial: true });
  }

  async function runProcessing({ initial = false } = {}) {
    if (!currentFile) return;
    const processId = ++activeProcessId;

    if (initial) {
      resetCanvases();
      uploadZone.style.display = 'none';
      newImageBtn.classList.add('hidden');
      resultArea.classList.add('hidden');
    }

    processingBar.classList.remove('hidden');
    detectStatus.textContent = 'Processing';
    detectStatus.dataset.state = 'busy';
    processingFill.style.width = initial ? '18%' : '35%';

    try {
      await raf();
      processingFill.style.width = detectMode.value === 'deep' ? '62%' : '50%';
      const result = await processImage(currentFile, getProcessOptions());
      if (processId !== activeProcessId) return;

      removeState = result;
      processingFill.style.width = '100%';
      await delay(initial ? 160 : 80);
      if (processId !== activeProcessId) return;

      processingBar.classList.add('hidden');
      resultArea.classList.remove('hidden');
      newImageBtn.classList.remove('hidden');

      drawOriginalCanvas(result.originalCanvas);
      drawCleanedCanvas(result.cleanedCanvas || result.originalCanvas);
      drawComparison(sliderPos);
      setView('compare');
      renderDetectionStatus(result.detection);
      showQualityFor(downloadFormat.value);
      await updateSizeInfo();
    } catch (e) {
      console.error(e);
      if (processId !== activeProcessId) return;
      processingBar.classList.add('hidden');
      uploadZone.style.display = '';
      newImageBtn.classList.add('hidden');
      detectStatus.textContent = 'Error';
      detectStatus.dataset.state = 'low';
    }
  }

  function getProcessOptions() {
    return {
      mode: detectMode.value,
      cleanup: cleanupMode.value,
      enhance: enhanceMode.value
    };
  }

  function scheduleReprocess() {
    if (!currentFile) return;
    clearTimeout(reprocessTimer);
    reprocessTimer = setTimeout(() => runProcessing({ initial: false }), 220);
  }

  [detectMode, cleanupMode, enhanceMode].forEach(el => el.addEventListener('change', scheduleReprocess));

  function resetCanvases() {
    [compareCanvas, originalCanvas, cleanedCanvas].forEach(canvas => {
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      canvas.width = 0;
      canvas.height = 0;
    });
  }

  function drawOriginalCanvas(src) {
    originalCanvas.width = src.width;
    originalCanvas.height = src.height;
    originalCanvas.getContext('2d').drawImage(src, 0, 0);
  }

  function drawCleanedCanvas(src) {
    cleanedCanvas.width = src.width;
    cleanedCanvas.height = src.height;
    cleanedCanvas.getContext('2d').drawImage(src, 0, 0);
  }

  function drawComparison(pos) {
    if (!removeState.originalCanvas || !removeState.cleanedCanvas) return;
    const w = removeState.width;
    const h = removeState.height;
    compareCanvas.width = w;
    compareCanvas.height = h;
    const ctx = compareCanvas.getContext('2d', { willReadFrequently: true });

    ctx.drawImage(removeState.originalCanvas, 0, 0);
    const splitX = Math.round(w * pos);
    ctx.drawImage(removeState.cleanedCanvas, splitX, 0, w - splitX, h, splitX, 0, w - splitX, h);

    sliderHandle.style.left = (compareView.clientWidth * pos) + 'px';
    sliderHandle.setAttribute('aria-valuenow', Math.round(pos * 100));
  }

  function updateSliderFromEvent(e) {
    const rect = compareView.getBoundingClientRect();
    let pos = (e.clientX - rect.left) / rect.width;
    pos = Math.max(0.02, Math.min(0.98, pos));
    sliderPos = pos;
    drawComparison(pos);
  }

  sliderHandle.addEventListener('pointerdown', e => {
    isDragging = true;
    sliderHandle.setPointerCapture(e.pointerId);
    updateSliderFromEvent(e);
  });
  sliderHandle.addEventListener('pointermove', e => {
    if (isDragging) updateSliderFromEvent(e);
  });
  sliderHandle.addEventListener('pointerup', () => isDragging = false);
  sliderHandle.addEventListener('pointercancel', () => isDragging = false);
  sliderHandle.addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    sliderPos += e.key === 'ArrowRight' ? 0.04 : -0.04;
    sliderPos = Math.max(0.02, Math.min(0.98, sliderPos));
    drawComparison(sliderPos);
  });
  window.addEventListener('resize', () => drawComparison(sliderPos));

  qualitySlider.addEventListener('input', () => {
    qualityValue.textContent = qualitySlider.value + '%';
    updateSizeInfo();
  });

  downloadFormat.addEventListener('change', () => {
    showQualityFor(downloadFormat.value);
    updateSizeInfo();
  });

  [outputScale, targetSize].forEach(el => el.addEventListener('change', updateSizeInfo));

  function showQualityFor(format) {
    qualityGroup.classList.toggle('hidden', format === 'png');
  }

  async function updateSizeInfo() {
    if (!removeState.cleanedCanvas) return;
    const token = ++sizeInfoToken;
    sizeInfo.textContent = '…';

    try {
      const { blob } = await buildExportBlob();
      if (token !== sizeInfoToken) return;
      const target = parseInt(targetSize.value, 10);
      sizeInfo.textContent = target > 0
        ? `${formatBytes(blob.size)} / ${formatBytes(target)}`
        : formatBytes(blob.size);
      sizeInfo.dataset.state = target > 0 && blob.size > target ? 'warn' : 'ok';
    } catch {
      if (token === sizeInfoToken) sizeInfo.textContent = '—';
    }
  }

  async function buildExportBlob() {
    const fmt = downloadFormat.value;
    const q = parseInt(qualitySlider.value, 10) / 100;
    const exportCanvas = getExportCanvas(removeState.cleanedCanvas, parseFloat(outputScale.value));

    if (fmt === 'auto') {
      return chooseBestRasterBlob(exportCanvas, q);
    }

    const blob = await canvasToBlob(exportCanvas, fmt, q);
    return { blob, format: formatFromBlob(blob, fmt) };
  }

  async function chooseBestRasterBlob(canvas, quality) {
    const pngPromise = canvasToBlob(canvas, 'png', quality).then(blob => ({ blob, format: 'png' }));
    const jpegPromise = canvasToBlob(canvas, 'jpeg', quality).then(blob => ({ blob, format: 'jpeg' }));
    const webpPromise = canvasToBlob(canvas, 'webp', quality).then(blob => ({ blob, format: formatFromBlob(blob, 'webp') }));
    const candidates = await Promise.all([webpPromise, jpegPromise, pngPromise]);

    return candidates
      .filter(candidate => candidate.blob && candidate.blob.size > 0)
      .sort((a, b) => a.blob.size - b.blob.size)[0];
  }

  downloadBtn.addEventListener('click', async () => {
    if (!removeState.cleanedCanvas) return;
    const { blob, format } = await buildExportBlob();
    triggerDownload(blob, buildDownloadName(downloadName.value, extensionFor(format)));
  });

  optimizeBtn.addEventListener('click', async () => {
    if (!removeState.cleanedCanvas) return;
    optimizeBtn.disabled = true;
    optimizeBtn.textContent = 'Optimizing';

    try {
      const target = parseInt(targetSize.value, 10);
      const selected = downloadFormat.value;

      if (target > 0) {
        const formats = selected === 'pdf'
          ? ['pdf']
          : selected === 'jpeg' || selected === 'webp'
            ? [selected]
            : ['webp', 'jpeg'];
        const best = await findBestTargetSettings(formats, target);
        if (best) {
          downloadFormat.value = best.format;
          outputScale.value = String(best.scale);
          qualitySlider.value = String(best.quality);
          qualityValue.textContent = best.quality + '%';
          showQualityFor(best.format);
        }
      } else if (selected === 'pdf') {
        qualitySlider.value = String(Math.min(92, parseInt(qualitySlider.value, 10)));
        qualityValue.textContent = qualitySlider.value + '%';
      } else {
        const best = await findSmallestPremiumSetting();
        downloadFormat.value = best.format;
        outputScale.value = String(best.scale);
        qualitySlider.value = String(best.quality);
        qualityValue.textContent = best.quality + '%';
        showQualityFor(best.format);
      }

      await updateSizeInfo();
    } finally {
      optimizeBtn.disabled = false;
      optimizeBtn.textContent = 'Optimize';
    }
  });

  async function findSmallestPremiumSetting() {
    const currentScale = parseFloat(outputScale.value);
    const scales = [currentScale, 0.75, 0.5, 0.25]
      .filter((scale, index, arr) => scale <= currentScale + 0.001 && arr.indexOf(scale) === index);
    const quality = Math.min(92, Math.max(84, parseInt(qualitySlider.value, 10) - 4));
    let best = null;

    for (const scale of scales) {
      const canvas = getExportCanvas(removeState.cleanedCanvas, scale);
      for (const format of ['webp', 'jpeg']) {
        const blob = await canvasToBlob(canvas, format, quality / 100);
        const actualFormat = formatFromBlob(blob, format);
        const candidate = { format: actualFormat, scale, quality, size: blob.size };
        if (!best || candidate.size < best.size) best = candidate;
      }
      if (scale === currentScale && best) break;
    }

    return best || { format: 'webp', scale: currentScale, quality };
  }

  async function findBestTargetSettings(formats, targetBytes) {
    const currentScale = parseFloat(outputScale.value);
    const scales = [1, 0.75, 0.5, 0.25].filter(scale => scale <= currentScale + 0.001);
    let globalBest = null;

    for (const scale of scales) {
      const canvas = getExportCanvas(removeState.cleanedCanvas, scale);

      for (const format of formats) {
        let lo = 40;
        let hi = 100;
        let best = null;

        for (let i = 0; i < 7; i++) {
          const q = Math.round((lo + hi) / 2);
          const blob = await canvasToBlob(canvas, format, q / 100);
          const actualFormat = formatFromBlob(blob, format);
          if (blob.size <= targetBytes) {
            best = { format: actualFormat, scale, quality: q, size: blob.size };
            lo = q + 1;
          } else {
            hi = q - 1;
          }
        }

        if (best && (!globalBest || best.quality > globalBest.quality || (best.quality === globalBest.quality && best.size < globalBest.size))) {
          globalBest = best;
        }
      }

      if (globalBest && globalBest.quality >= 82) return globalBest;
    }

    return globalBest;
  }

  newImageBtn.addEventListener('click', () => {
    currentFile = null;
    removeState = { originalCanvas: null, cleanedCanvas: null, width: 0, height: 0, detection: null };
    resetCanvases();
    resultArea.classList.add('hidden');
    uploadZone.style.display = '';
    newImageBtn.classList.add('hidden');
    processingBar.classList.add('hidden');
    detectStatus.textContent = 'Ready';
    detectStatus.dataset.state = 'ok';
    sizeInfo.textContent = '—';
  });

  function renderDetectionStatus(detection) {
    if (!detection) {
      detectStatus.textContent = 'Processed';
      detectStatus.dataset.state = 'ok';
      return;
    }

    const size = detection.logoSize ? `${detection.logoSize}px` : '';
    const confidence = Math.round((detection.confidence || 0) * 100);
    const tier = detection.deep ? 'Deep' : detection.fallback ? 'Forced' : 'Detected';
    detectStatus.textContent = `${tier} ${size} · ${confidence}%`;
    detectStatus.dataset.state = confidence >= 50 ? 'ok' : 'low';
  }

  function getExportCanvas(sourceCanvas, scale) {
    if (!scale || Math.abs(scale - 1) < 0.001) return sourceCanvas;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(sourceCanvas.width * scale));
    canvas.height = Math.max(1, Math.round(sourceCanvas.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(sourceCanvas, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function triggerDownload(blob, filename) {
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function cleanBaseName(name) {
    return (name || 'image').replace(/\.[^.]+$/, '').trim() || 'image';
  }

  function buildDownloadName(name, ext) {
    const base = cleanBaseName(name).replace(/[\\/:*?"<>|]+/g, '-');
    return base.toLowerCase().endsWith(ext) ? base : base + ext;
  }

  function formatFromBlob(blob, requestedFormat) {
    if (blob && blob.type === 'image/jpeg') return 'jpeg';
    if (blob && blob.type === 'image/webp') return 'webp';
    if (blob && blob.type === 'application/pdf') return 'pdf';
    if (blob && blob.type === 'image/png') return 'png';
    return requestedFormat === 'auto' ? 'png' : requestedFormat;
  }

  function extensionFor(format) {
    if (format === 'jpeg') return '.jpg';
    if (format === 'webp') return '.webp';
    if (format === 'pdf') return '.pdf';
    return '.png';
  }

  function delay(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
  function raf() { return new Promise(resolve => requestAnimationFrame(resolve)); }
})();
