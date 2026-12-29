/**
 * Client-side Image Processing Tools:
 *  1. Smart Background Removal (Edge Flood-Fill + Global Color Key + Soft Anti-Aliased Feathering)
 *  2. Interactive Image Cropping with live preview & aspect ratio presets
 */

import { t } from './i18n.js';

function loadImg(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function hexToRgb(hex) {
  const h = (hex || '#ffffff').replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}

/**
 * Sample dominant corner background color from an image's 4 corners.
 */
function detectCornerBgColor(data, w, h) {
  const pts = [
    [0, 0],
    [w - 1, 0],
    [0, h - 1],
    [w - 1, h - 1],
    [Math.floor(w / 2), 0],
    [Math.floor(w / 2), h - 1],
  ];
  let rSum = 0, gSum = 0, bSum = 0, count = 0;
  for (const [x, y] of pts) {
    const idx = (y * w + x) * 4;
    if (data[idx + 3] > 20) {
      rSum += data[idx];
      gSum += data[idx + 1];
      bSum += data[idx + 2];
      count += 1;
    }
  }
  if (!count) return '#ffffff';
  return rgbToHex(rSum / count, gSum / count, bSum / count);
}

/**
 * Remove background pixels on a Canvas ImageData buffer.
 * mode: 'flood' (border-connected BFS flood-fill, preserves interior colors) | 'global' (removes matching color everywhere including inside letters)
 */
export function processRemoveBackground(srcCanvas, { bgHex = '#ffffff', tolerance = 32, feather = 12, mode = 'flood' } = {}) {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(srcCanvas, 0, 0);

  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  const [tr, tg, tb] = hexToRgb(bgHex);

  // Max Euclidean RGB distance is ~441.67; map tolerance (0..100) sensibly
  const hardDist = (tolerance / 100) * 260;
  const softDist = hardDist + (feather / 100) * 110;

  const colorDist = (idx) => {
    const dr = d[idx] - tr;
    const dg = d[idx + 1] - tg;
    const db = d[idx + 2] - tb;
    // Weighted perceptual distance
    return Math.sqrt(dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11) * 1.732;
  };

  if (mode === 'global') {
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) continue;
      const dist = colorDist(i);
      if (dist <= hardDist) {
        d[i + 3] = 0;
      } else if (feather > 0 && dist < softDist) {
        const ratio = (dist - hardDist) / Math.max(1, softDist - hardDist);
        d[i + 3] = Math.round(d[i + 3] * ratio);
      }
    }
  } else {
    // Border-connected Flood-Fill (BFS) so interior white areas stay intact!
    const total = w * h;
    const visited = new Uint8Array(total);
    const removed = new Uint8Array(total);
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;

    const trySeed = (x, y) => {
      const p = y * w + x;
      if (visited[p]) return;
      const idx = p * 4;
      if (d[idx + 3] === 0 || colorDist(idx) <= softDist) {
        visited[p] = 1;
        queue[tail++] = p;
      }
    };

    for (let x = 0; x < w; x++) {
      trySeed(x, 0);
      trySeed(x, h - 1);
    }
    for (let y = 0; y < h; y++) {
      trySeed(0, y);
      trySeed(w - 1, y);
    }

    while (head < tail) {
      const p = queue[head++];
      const idx = p * 4;
      const dist = colorDist(idx);

      if (d[idx + 3] === 0 || dist <= hardDist) {
        d[idx + 3] = 0;
        removed[p] = 1;

        const x = p % w;
        const y = (p - x) / w;
        if (x > 0) {
          const np = p - 1;
          if (!visited[np]) { visited[np] = 1; queue[tail++] = np; }
        }
        if (x + 1 < w) {
          const np = p + 1;
          if (!visited[np]) { visited[np] = 1; queue[tail++] = np; }
        }
        if (y > 0) {
          const np = p - w;
          if (!visited[np]) { visited[np] = 1; queue[tail++] = np; }
        }
        if (y + 1 < h) {
          const np = p + w;
          if (!visited[np]) { visited[np] = 1; queue[tail++] = np; }
        }
      } else if (feather > 0 && dist < softDist) {
        const ratio = (dist - hardDist) / Math.max(1, softDist - hardDist);
        d[idx + 3] = Math.round(d[idx + 3] * ratio);
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return out;
}

/* ==================== Interactive Remove Background Modal ==================== */

export async function openRemoveBgModal(layer, onApply) {
  const modal = document.getElementById('removebg-modal');
  const previewCanvas = document.getElementById('removebg-preview-canvas');
  const colorInput = document.getElementById('removebg-color');
  const tolInput = document.getElementById('removebg-tolerance');
  const tolVal = document.getElementById('removebg-tolerance-val');
  const featherInput = document.getElementById('removebg-feather');
  const featherVal = document.getElementById('removebg-feather-val');
  const modeSelect = document.getElementById('removebg-mode');
  const btnApply = document.getElementById('btn-apply-removebg');
  const btnCancel = document.getElementById('btn-cancel-removebg');
  const btnClose = document.getElementById('btn-close-removebg');
  const btnReset = document.getElementById('btn-reset-removebg-orig');

  if (!modal || !previewCanvas || !layer?.src) return;

  const baseSrc = layer.originalSrc || layer.src;
  const img = await loadImg(baseSrc);

  // Build full-res source canvas
  const fullCanvas = document.createElement('canvas');
  fullCanvas.width = img.naturalWidth || img.width;
  fullCanvas.height = img.naturalHeight || img.height;
  const fullCtx = fullCanvas.getContext('2d', { willReadFrequently: true });
  fullCtx.drawImage(img, 0, 0);

  // Build preview-sized source canvas (max 480px) for instant 60fps slider updates
  const maxPrev = 480;
  const scale = Math.min(1, maxPrev / Math.max(fullCanvas.width, fullCanvas.height));
  const prevSrcCanvas = document.createElement('canvas');
  prevSrcCanvas.width = Math.max(1, Math.round(fullCanvas.width * scale));
  prevSrcCanvas.height = Math.max(1, Math.round(fullCanvas.height * scale));
  prevSrcCanvas.getContext('2d', { willReadFrequently: true }).drawImage(
    fullCanvas,
    0,
    0,
    prevSrcCanvas.width,
    prevSrcCanvas.height
  );

  // Auto-detect corner background color
  const cornerData = prevSrcCanvas
    .getContext('2d', { willReadFrequently: true })
    .getImageData(0, 0, prevSrcCanvas.width, prevSrcCanvas.height).data;
  const detectedHex = detectCornerBgColor(cornerData, prevSrcCanvas.width, prevSrcCanvas.height);

  colorInput.value = detectedHex;
  tolInput.value = '30';
  tolVal.textContent = '30%';
  featherInput.value = '15';
  featherVal.textContent = '15%';
  modeSelect.value = 'flood';
  btnReset.classList.toggle('hidden', !layer.originalSrc);

  const renderPreview = () => {
    const processed = processRemoveBackground(prevSrcCanvas, {
      bgHex: colorInput.value,
      tolerance: parseInt(tolInput.value, 10) || 0,
      feather: parseInt(featherInput.value, 10) || 0,
      mode: modeSelect.value,
    });
    previewCanvas.width = processed.width;
    previewCanvas.height = processed.height;
    previewCanvas.getContext('2d').drawImage(processed, 0, 0);
  };

  renderPreview();
  modal.classList.remove('hidden');

  // Allow clicking directly on the preview image to pick any color as the target background color!
  const onCanvasClick = (e) => {
    const rect = previewCanvas.getBoundingClientRect();
    const rx = Math.max(0, Math.min(prevSrcCanvas.width - 1, Math.floor(((e.clientX - rect.left) / rect.width) * prevSrcCanvas.width)));
    const ry = Math.max(0, Math.min(prevSrcCanvas.height - 1, Math.floor(((e.clientY - rect.top) / rect.height) * prevSrcCanvas.height)));
    const p = prevSrcCanvas.getContext('2d', { willReadFrequently: true }).getImageData(rx, ry, 1, 1).data;
    colorInput.value = rgbToHex(p[0], p[1], p[2]);
    renderPreview();
  };

  const onTol = () => { tolVal.textContent = `${tolInput.value}%`; renderPreview(); };
  const onFeather = () => { featherVal.textContent = `${featherInput.value}%`; renderPreview(); };
  const onColor = () => renderPreview();
  const onMode = () => renderPreview();

  const cleanup = () => {
    modal.classList.add('hidden');
    previewCanvas.removeEventListener('click', onCanvasClick);
    tolInput.removeEventListener('input', onTol);
    featherInput.removeEventListener('input', onFeather);
    colorInput.removeEventListener('input', onColor);
    modeSelect.removeEventListener('change', onMode);
    btnApply.removeEventListener('click', onConfirm);
    btnCancel.removeEventListener('click', cleanup);
    btnClose.removeEventListener('click', cleanup);
    btnReset.removeEventListener('click', onResetOrig);
  };

  const onConfirm = () => {
    const fullProcessed = processRemoveBackground(fullCanvas, {
      bgHex: colorInput.value,
      tolerance: parseInt(tolInput.value, 10) || 0,
      feather: parseInt(featherInput.value, 10) || 0,
      mode: modeSelect.value,
    });
    const outDataUrl = fullProcessed.toDataURL('image/png');
    cleanup();
    onApply({
      src: outDataUrl,
      originalSrc: baseSrc,
      naturalWidth: fullProcessed.width,
      naturalHeight: fullProcessed.height,
    });
  };

  const onResetOrig = () => {
    cleanup();
    onApply({
      src: baseSrc,
      originalSrc: baseSrc,
      naturalWidth: fullCanvas.width,
      naturalHeight: fullCanvas.height,
    });
  };

  previewCanvas.addEventListener('click', onCanvasClick);
  tolInput.addEventListener('input', onTol);
  featherInput.addEventListener('input', onFeather);
  colorInput.addEventListener('input', onColor);
  modeSelect.addEventListener('change', onMode);
  btnApply.addEventListener('click', onConfirm);
  btnCancel.addEventListener('click', cleanup);
  btnClose.addEventListener('click', cleanup);
  btnReset.addEventListener('click', onResetOrig);
}

/* ==================== Interactive Image Crop Modal ==================== */

export async function openCropImageModal(layer, onApply) {
  const modal = document.getElementById('crop-modal');
  const stage = document.getElementById('crop-stage');
  const imgEl = document.getElementById('crop-source-img');
  const boxEl = document.getElementById('crop-box');
  const infoEl = document.getElementById('crop-info-text');
  const btnApply = document.getElementById('btn-apply-crop');
  const btnCancel = document.getElementById('btn-cancel-crop');
  const btnClose = document.getElementById('btn-close-crop');
  const ratioBtns = modal.querySelectorAll('[data-crop-ratio]');

  if (!modal || !stage || !imgEl || !boxEl || !layer?.src) return;

  const img = await loadImg(layer.src);
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;

  imgEl.src = layer.src;
  modal.classList.remove('hidden');

  // Normalized crop rectangle in [0..1]
  let crop = { x: 0.08, y: 0.08, w: 0.84, h: 0.84 };
  let lockedRatio = 0; // 0 = free

  const updateBoxUI = () => {
    boxEl.style.left = `${crop.x * 100}%`;
    boxEl.style.top = `${crop.y * 100}%`;
    boxEl.style.width = `${crop.w * 100}%`;
    boxEl.style.height = `${crop.h * 100}%`;
    const pxW = Math.round(crop.w * natW);
    const pxH = Math.round(crop.h * natH);
    infoEl.textContent = t('crop.sizeReadout', { w: pxW, h: pxH });
  };
  updateBoxUI();

  const onRatioClick = (e) => {
    const btn = e.currentTarget;
    ratioBtns.forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    lockedRatio = parseFloat(btn.dataset.cropRatio) || 0;
    if (lockedRatio > 0) {
      const imgAspect = natW / Math.max(1, natH);
      const normRatio = lockedRatio / imgAspect;
      let w = crop.w;
      let h = w / normRatio;
      if (crop.y + h > 1) {
        h = Math.min(0.9, 1 - crop.y);
        w = h * normRatio;
      }
      if (crop.x + w > 1) {
        w = Math.min(0.9, 1 - crop.x);
        h = w / normRatio;
      }
      crop.w = Math.max(0.08, Math.min(1, w));
      crop.h = Math.max(0.08, Math.min(1, h));
      crop.x = Math.min(crop.x, 1 - crop.w);
      crop.y = Math.min(crop.y, 1 - crop.h);
      updateBoxUI();
    }
  };
  ratioBtns.forEach((b) => {
    b.classList.toggle('active', b.dataset.cropRatio === '0');
    b.addEventListener('click', onRatioClick);
  });

  const onPointerDown = (e) => {
    const handle = e.target.dataset?.cropHandle;
    const isMove = !handle && boxEl.contains(e.target);
    if (!handle && !isMove) return;
    e.preventDefault();

    const rect = imgEl.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { ...crop };

    const onMove = (me) => {
      const dx = (me.clientX - startX) / Math.max(1, rect.width);
      const dy = (me.clientY - startY) / Math.max(1, rect.height);

      if (isMove) {
        crop.x = Math.max(0, Math.min(1 - orig.w, orig.x + dx));
        crop.y = Math.max(0, Math.min(1 - orig.h, orig.y + dy));
      } else {
        let x = orig.x, y = orig.y, w = orig.w, h = orig.h;
        if (handle.includes('e')) w = Math.max(0.06, Math.min(1 - x, orig.w + dx));
        if (handle.includes('s')) h = Math.max(0.06, Math.min(1 - y, orig.h + dy));
        if (handle.includes('w')) {
          const nx = Math.max(0, Math.min(orig.x + orig.w - 0.06, orig.x + dx));
          w = orig.x + orig.w - nx;
          x = nx;
        }
        if (handle.includes('n')) {
          const ny = Math.max(0, Math.min(orig.y + orig.h - 0.06, orig.y + dy));
          h = orig.y + orig.h - ny;
          y = ny;
        }
        if (lockedRatio > 0) {
          const normRatio = lockedRatio / (natW / Math.max(1, natH));
          h = Math.min(1 - y, Math.max(0.06, w / normRatio));
          w = Math.min(1 - x, h * normRatio);
        }
        crop = { x, y, w, h };
      }
      updateBoxUI();
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  boxEl.addEventListener('pointerdown', onPointerDown);

  const cleanup = () => {
    modal.classList.add('hidden');
    boxEl.removeEventListener('pointerdown', onPointerDown);
    ratioBtns.forEach((b) => b.removeEventListener('click', onRatioClick));
    btnApply.removeEventListener('click', onConfirm);
    btnCancel.removeEventListener('click', cleanup);
    btnClose.removeEventListener('click', cleanup);
  };

  const onConfirm = () => {
    const sx = Math.round(crop.x * natW);
    const sy = Math.round(crop.y * natH);
    const sw = Math.max(4, Math.round(crop.w * natW));
    const sh = Math.max(4, Math.round(crop.h * natH));

    const out = document.createElement('canvas');
    out.width = sw;
    out.height = sh;
    out.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

    const newAspect = sw / sh;
    const newW = Math.max(20, layer.width * crop.w);
    const newH = Math.max(20, newW / newAspect);

    cleanup();
    onApply({
      src: out.toDataURL('image/png'),
      originalSrc: layer.originalSrc || layer.src,
      naturalWidth: sw,
      naturalHeight: sh,
      width: newW,
      height: newH,
    });
  };

  btnApply.addEventListener('click', onConfirm);
  btnCancel.addEventListener('click', cleanup);
  btnClose.addEventListener('click', cleanup);
}
