/* Zeminai – App UI logic */

(function () {
  'use strict';

  /* ─── DOM refs ─── */
  const $ = id => document.getElementById(id);
  const tabBtns = document.querySelectorAll('.tab');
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
  const qualitySlider = $('quality-slider');
  const qualityValue = $('quality-value');
  const sizeInfo = $('size-info');
  const downloadBtn = $('download-btn');
  const optimizeBtn = $('optimize-btn');
  const qualityGroup = $('quality-group');

  /* ADD tab */
  const addFileInput = $('add-file-input');
  const addUploadZone = $('add-upload-zone');
  const addDropOverlay = $('add-drop-overlay');
  const addResultArea = $('add-result-area');
  const addPreviewCanvas = $('add-preview-canvas');
  const wmTypeBtns = document.querySelectorAll('.wm-type-btn');
  const textWmOptions = $('text-wm-options');
  const logoWmOptions = $('logo-wm-options');
  const wmText = $('wm-text');
  const wmFontSize = $('wm-font-size');
  const wmFontSizeVal = $('wm-font-size-val');
  const wmColor = $('wm-color');
  const wmOpacity = $('wm-opacity');
  const wmOpacityVal = $('wm-opacity-val');
  const wmPosition = $('wm-position');
  const wmMargin = $('wm-margin');
  const wmMarginVal = $('wm-margin-val');
  const logoFileInput = $('logo-file-input');
  const logoUploadBtn = $('logo-upload-btn');
  const logoThumb = $('logo-thumb');
  const logoScale = $('logo-scale');
  const logoScaleVal = $('logo-scale-val');
  const logoOpacity = $('logo-opacity');
  const logoOpacityVal = $('logo-opacity-val');
  const logoPosition = $('logo-position');
  const logoMargin = $('logo-margin');
  const logoMarginVal = $('logo-margin-val');
  const addDownloadName = $('add-download-name');
  const addDownloadFormat = $('add-download-format');
  const addQualitySlider = $('add-quality-slider');
  const addQualityValue = $('add-quality-value');
  const addSizeInfo = $('add-size-info');
  const addDownloadBtn = $('add-download-btn');

  /* ─── State ─── */
  let removeState = { originalCanvas: null, cleanedCanvas: null, width: 0, height: 0 };
  let addState = { originalImage: null, watermarkedImage: null, logoImage: null, width: 0, height: 0 };
  let sliderPos = 0.5;
  let isDragging = false;

  /* ─── Tabs ─── */
  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      tabBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      document.querySelectorAll('.tab-content').forEach(tc => tc.classList.remove('active'));
      const target = $('tab-' + btn.dataset.tab);
      if (target) target.classList.add('active');
    });
  });

  /* ─── View toggle ─── */
  viewBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      viewBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      compareView.classList.add('hidden');
      originalView.classList.add('hidden');
      cleanedView.classList.add('hidden');
      const v = btn.dataset.view;
      if (v === 'compare') compareView.classList.remove('hidden');
      else if (v === 'original') originalView.classList.remove('hidden');
      else if (v === 'cleaned') cleanedView.classList.remove('hidden');
    });
  });

  /* ─── Drag & Drop ─── */
  function setupDropZone(zone, overlay, input, handler) {
    zone.addEventListener('click', () => input.click());

    zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('drag-over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
    zone.addEventListener('drop', e => {
      e.preventDefault();
      zone.classList.remove('drag-over');
      overlay.classList.remove('visible');
      if (e.dataTransfer.files.length) handler(e.dataTransfer.files[0]);
    });

    input.addEventListener('change', () => {
      if (input.files.length) handler(input.files[0]);
      input.value = '';
    });
  }

  setupDropZone(uploadZone, dropOverlay, fileInput, handleRemoveFile);
  setupDropZone(addUploadZone, addDropOverlay, addFileInput, handleAddFile);

  /* Global drop */
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('dragenter', e => {
    e.preventDefault();
    const active = document.querySelector('.tab-content.active');
    const ov = active === $('tab-remove') ? dropOverlay : addDropOverlay;
    ov.classList.add('visible');
  });
  document.addEventListener('dragleave', e => {
    if (e.relatedTarget === null || !document.contains(e.relatedTarget)) {
      dropOverlay.classList.remove('visible');
      addDropOverlay.classList.remove('visible');
    }
  });
  document.addEventListener('drop', e => {
    e.preventDefault();
    dropOverlay.classList.remove('visible');
    addDropOverlay.classList.remove('visible');
  });

  /* ─── REMOVE: Process ─── */
  async function handleRemoveFile(file) {
    if (!file.type.match(/^image\//)) return;

    uploadZone.style.display = 'none';
    processingBar.classList.remove('hidden');
    processingFill.style.width = '30%';

    try {
      const result = await processImage(file);
      removeState = result;
      processingFill.style.width = '100%';

      setTimeout(() => {
        processingBar.classList.add('hidden');
        resultArea.classList.remove('hidden');

        drawOriginalCanvas(result.originalCanvas);
        drawCleanedCanvas(result.cleanedCanvas || result.originalCanvas);
        drawComparison(sliderPos);

        downloadName.value = file.name.replace(/\.[^.]+$/, '');
        updateSizeInfo();
      }, 200);
    } catch (e) {
      console.error(e);
      processingBar.classList.add('hidden');
      uploadZone.style.display = '';
    }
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
    const w = removeState.width;
    const h = removeState.height;
    compareCanvas.width = w;
    compareCanvas.height = h;
    const ctx = compareCanvas.getContext('2d', { willReadFrequently: true });

    ctx.drawImage(removeState.originalCanvas, 0, 0);
    const splitX = Math.round(w * pos);
    ctx.drawImage(removeState.cleanedCanvas, splitX, 0, w - splitX, h, splitX, 0, w - splitX, h);

    /* Position slider */
    const container = compareView;
    const displayWidth = container.offsetWidth;
    const handleLeft = displayWidth * pos;
    sliderHandle.style.left = handleLeft + 'px';
  }

  /* ─── Slider ─── */
  sliderHandle.addEventListener('pointerdown', e => {
    isDragging = true;
    sliderHandle.setPointerCapture(e.pointerId);
  });

  sliderHandle.addEventListener('pointermove', e => {
    if (!isDragging) return;
    const rect = compareView.getBoundingClientRect();
    let pos = (e.clientX - rect.left) / rect.width;
    pos = Math.max(0.02, Math.min(0.98, pos));
    sliderPos = pos;
    drawComparison(pos);
  });

  sliderHandle.addEventListener('pointerup', () => isDragging = false);
  sliderHandle.addEventListener('pointercancel', () => isDragging = false);

  /* ─── Quality & format ─── */
  qualitySlider.addEventListener('input', () => {
    qualityValue.textContent = qualitySlider.value + '%';
    updateSizeInfo();
  });

  downloadFormat.addEventListener('change', () => {
    showQualityFor(downloadFormat.value);
    updateSizeInfo();
  });

  function showQualityFor(format) {
    if (format === 'png') qualityGroup.classList.add('hidden');
    else qualityGroup.classList.remove('hidden');
  }

  async function updateSizeInfo() {
    if (!removeState.cleanedCanvas) return;
    const fmt = downloadFormat.value;
    const q = parseInt(qualitySlider.value) / 100;
    try {
      const blob = await canvasToBlob(removeState.cleanedCanvas, fmt, q);
      sizeInfo.textContent = formatBytes(blob.size);
    } catch { sizeInfo.textContent = ''; }
    showQualityFor(fmt);
  }

  /* ─── Download ─── */
  downloadBtn.addEventListener('click', async () => {
    if (!removeState.cleanedCanvas) return;
    const fmt = downloadFormat.value;
    const q = parseInt(qualitySlider.value) / 100;
    const blob = await canvasToBlob(removeState.cleanedCanvas, fmt, q);
    const ext = fmt === 'jpeg' ? '.jpg' : fmt === 'webp' ? '.webp' : '.png';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = downloadName.value.trim() || 'image' + ext;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  /* ─── Optimize ─── */
  optimizeBtn.addEventListener('click', async () => {
    if (!removeState.cleanedCanvas) return;
    const fmt = downloadFormat.value;

    /* Find optimal quality that gives < target size without visible loss */
    const q = parseInt(qualitySlider.value);
    for (let tryQ = q; tryQ >= 50; tryQ -= 5) {
      const blob = await canvasToBlob(removeState.cleanedCanvas, fmt, tryQ / 100);
      if (blob.size < (await canvasToBlob(removeState.cleanedCanvas, fmt, q / 100)).size * 0.85) {
        qualitySlider.value = tryQ;
        qualityValue.textContent = tryQ + '%';
        updateSizeInfo();
        return;
      }
    }
  });

  /* ─── ADD WATERMARK ─── */
  wmTypeBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      wmTypeBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const type = btn.dataset.wmtype;
      textWmOptions.classList.toggle('active', type === 'text');
      textWmOptions.classList.toggle('hidden', type !== 'text');
      logoWmOptions.classList.toggle('active', type === 'logo');
      logoWmOptions.classList.toggle('hidden', type !== 'logo');
      renderAddPreview();
    });
  });

  logoUploadBtn.addEventListener('click', () => logoFileInput.click());
  logoFileInput.addEventListener('change', () => {
    const f = logoFileInput.files[0];
    if (!f) return;
    const img = new Image();
    img.src = URL.createObjectURL(f);
    img.onload = () => {
      addState.logoImage = img;
      logoThumb.innerHTML = '';
      const thumbImg = document.createElement('img');
      thumbImg.src = img.src;
      logoThumb.appendChild(thumbImg);
      logoThumb.classList.remove('hidden');
      renderAddPreview();
    };
  });

  /* Range value displays */
  const rangeDisplays = [
    [wmFontSize, wmFontSizeVal],
    [wmOpacity, wmOpacityVal, '%'],
    [wmMargin, wmMarginVal],
    [logoScale, logoScaleVal, '%'],
    [logoOpacity, logoOpacityVal, '%'],
    [logoMargin, logoMarginVal],
  ];
  rangeDisplays.forEach(([input, display, suffix]) => {
    input.addEventListener('input', () => {
      display.textContent = input.value + (suffix || '');
      renderAddPreview();
    });
  });

  [wmText, wmColor, wmPosition].forEach(el => {
    el.addEventListener('input', renderAddPreview);
  });
  [logoPosition].forEach(el => {
    el.addEventListener('input', renderAddPreview);
  });

  addQualitySlider.addEventListener('input', () => {
    addQualityValue.textContent = addQualitySlider.value + '%';
    updateAddSizeInfo();
  });
  addDownloadFormat.addEventListener('change', () => {
    updateAddSizeInfo();
    showAddQualityFor(addDownloadFormat.value);
  });

  function showAddQualityFor(format) {
    const grp = $('add-quality-group');
    if (format === 'png') grp.classList.add('hidden');
    else grp.classList.remove('hidden');
  }

  function handleAddFile(file) {
    if (!file.type.match(/^image\//)) return;
    const img = new Image();
    img.src = URL.createObjectURL(file);
    img.onload = () => {
      addState.originalImage = img;
      addState.width = img.width;
      addState.height = img.height;
      addUploadZone.style.display = 'none';
      addResultArea.classList.remove('hidden');
      addDownloadName.value = file.name.replace(/\.[^.]+$/, '');
      renderAddPreview();
      updateAddSizeInfo();
    };
  }

  function renderAddPreview() {
    if (!addState.originalImage) return;
    const img = addState.originalImage;
    const canvas = addPreviewCanvas;
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);

    const activeType = document.querySelector('.wm-type-btn.active').dataset.wmtype;

    if (activeType === 'text') {
      addTextWatermark(ctx);
    } else {
      addLogoWatermark(ctx);
    }

    addState.watermarkedImage = canvas;
  }

  function calcPosition(w, h, pos, margin) {
    const positions = {
      'bottom-right':  { x: w - margin, y: h - margin, align: 'right',  vAlign: 'bottom' },
      'bottom-left':   { x: margin,     y: h - margin, align: 'left',   vAlign: 'bottom' },
      'top-right':     { x: w - margin, y: margin,     align: 'right',  vAlign: 'top' },
      'top-left':      { x: margin,     y: margin,     align: 'left',   vAlign: 'top' },
      'center':        { x: w / 2,     y: h / 2,      align: 'center', vAlign: 'middle' },
      'bottom-center': { x: w / 2,     y: h - margin,  align: 'center', vAlign: 'bottom' },
      'top-center':    { x: w / 2,     y: margin,      align: 'center', vAlign: 'top' },
    };
    return positions[pos] || positions['bottom-right'];
  }

  function addTextWatermark(ctx) {
    const text = wmText.value || 'Zeminai';
    const fontSize = parseInt(wmFontSize.value);
    const color = wmColor.value;
    const opacity = parseInt(wmOpacity.value) / 100;
    const position = wmPosition.value;
    const margin = parseInt(wmMargin.value);
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;

    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.font = `600 ${fontSize}px 'Work Sans', sans-serif`;
    ctx.fillStyle = color;

    const pos = calcPosition(w, h, position, margin);
    const metrics = ctx.measureText(text);
    const textW = metrics.width;
    const textH = fontSize;

    let tx = pos.x;
    let ty = pos.y;

    if (pos.align === 'right')  tx -= textW;
    if (pos.align === 'center') tx -= textW / 2;
    if (pos.vAlign === 'bottom') ty -= textH;
    if (pos.vAlign === 'middle') ty -= textH / 2;

    ctx.fillText(text, tx, ty);
    ctx.restore();
  }

  function addLogoWatermark(ctx) {
    if (!addState.logoImage) return;
    const scale = parseInt(logoScale.value) / 100;
    const opacity = parseInt(logoOpacity.value) / 100;
    const position = logoPosition.value;
    const margin = parseInt(logoMargin.value);
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const logoImg = addState.logoImage;

    /* Scale logo relative to image width */
    const maxDim = w * scale;
    const ratio = logoImg.width / logoImg.height;
    let lw, lh;
    if (ratio > 1) { lw = maxDim; lh = maxDim / ratio; }
    else { lh = maxDim; lw = maxDim * ratio; }

    const pos = calcPosition(w, h, position, margin);
    let lx = pos.x;
    let ly = pos.y;

    if (pos.align === 'right')  lx -= lw;
    if (pos.align === 'center') lx -= lw / 2;
    if (pos.vAlign === 'bottom') ly -= lh;
    if (pos.vAlign === 'middle') ly -= lh / 2;

    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.drawImage(logoImg, lx, ly, lw, lh);
    ctx.restore();
  }

  async function updateAddSizeInfo() {
    if (!addState.watermarkedImage) return;
    const fmt = addDownloadFormat.value;
    const q = parseInt(addQualitySlider.value) / 100;
    try {
      const blob = await canvasToBlob(addState.watermarkedImage, fmt, q);
      addSizeInfo.textContent = formatBytes(blob.size);
    } catch { addSizeInfo.textContent = ''; }
  }

  addDownloadBtn.addEventListener('click', async () => {
    if (!addState.watermarkedImage) return;
    const fmt = addDownloadFormat.value;
    const q = parseInt(addQualitySlider.value) / 100;
    const blob = await canvasToBlob(addState.watermarkedImage, fmt, q);
    const ext = fmt === 'jpeg' ? '.jpg' : fmt === 'webp' ? '.webp' : '.png';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = addDownloadName.value.trim() || 'image' + ext;
    a.click();
    URL.revokeObjectURL(a.href);
  });

})();
