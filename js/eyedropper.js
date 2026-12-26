/**
 * Universal Canvas-based Eyedropper with live magnifying pixel loupe.
 * Works identically in Chrome, Edge, Firefox, Safari, and embedded webviews with zero permission prompts.
 */

import { state, getSelectedPage, getEffectivePageSize } from './state.js';
import { drawPageLayersToContext } from './pdfEngine.js';

let activeCleanup = null;

function rgbToHex(r, g, b) {
  return (
    '#' +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0'))
      .join('')
  );
}

export function cancelEyedropper() {
  if (activeCleanup) {
    activeCleanup();
    activeCleanup = null;
  }
}

export function isEyedropperActive() {
  return Boolean(activeCleanup);
}

/**
 * Start interactive eyedropper sampling from the currently displayed PDF page + all visible layers.
 */
export async function startEyedropper({ triggerBtn = null, onPick, onCancel } = {}) {
  // Toggle off if already active on the same button
  if (activeCleanup) {
    cancelEyedropper();
    return;
  }

  const page = getSelectedPage();
  const stage = document.getElementById('page-stage');
  const baseCanvas = document.getElementById('pdf-base-canvas');
  const loupe = document.getElementById('eyedropper-loupe');
  const loupeCanvas = document.getElementById('eyedropper-loupe-canvas');
  const swatchEl = document.getElementById('eyedropper-swatch');
  const hexEl = document.getElementById('eyedropper-hex');
  const statusTool = document.getElementById('status-tool-hint');

  if (!page || !stage || !baseCanvas) return;

  // Build composite snapshot of base PDF canvas + all visible layers at 2x resolution
  const { width: pageW, height: pageH } = getEffectivePageSize(page);
  const sampleScale = 2;
  const snapCanvas = document.createElement('canvas');
  snapCanvas.width = Math.max(1, Math.round(pageW * sampleScale));
  snapCanvas.height = Math.max(1, Math.round(pageH * sampleScale));
  const snapCtx = snapCanvas.getContext('2d', { willReadFrequently: true });

  snapCtx.fillStyle = '#ffffff';
  snapCtx.fillRect(0, 0, snapCanvas.width, snapCanvas.height);

  if (baseCanvas.width > 0 && baseCanvas.height > 0) {
    snapCtx.drawImage(baseCanvas, 0, 0, snapCanvas.width, snapCanvas.height);
  }

  snapCtx.save();
  snapCtx.scale(sampleScale, sampleScale);
  await drawPageLayersToContext(page, snapCtx);
  snapCtx.restore();

  const loupeCtx = loupeCanvas.getContext('2d');
  const prevStatus = statusTool ? statusTool.textContent : '';
  if (statusTool) {
    statusTool.textContent = 'โหมดดูดสี: เลื่อนเมาส์บนหน้าเอกสารแล้วคลิกเพื่อดูดสี (กด Esc เพื่อยกเลิก)';
  }

  stage.classList.add('eyedropper-active');
  if (triggerBtn) triggerBtn.classList.add('active');

  let currentHex = '#000000';

  const sampleAtClientPos = (clientX, clientY) => {
    const rect = stage.getBoundingClientRect();
    const inside =
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom;

    if (!inside) {
      loupe.classList.add('hidden');
      return null;
    }

    const relX = (clientX - rect.left) / rect.width;
    const relY = (clientY - rect.top) / rect.height;
    const sx = Math.max(0, Math.min(snapCanvas.width - 1, Math.floor(relX * snapCanvas.width)));
    const sy = Math.max(0, Math.min(snapCanvas.height - 1, Math.floor(relY * snapCanvas.height)));

    const pixel = snapCtx.getImageData(sx, sy, 1, 1).data;
    currentHex = rgbToHex(pixel[0], pixel[1], pixel[2]);

    // Draw 11x11 zoomed pixel grid in loupe
    const gridN = 11;
    const half = Math.floor(gridN / 2);
    loupeCtx.imageSmoothingEnabled = false;
    loupeCtx.fillStyle = '#111827';
    loupeCtx.fillRect(0, 0, loupeCanvas.width, loupeCanvas.height);
    loupeCtx.drawImage(
      snapCanvas,
      sx - half,
      sy - half,
      gridN,
      gridN,
      0,
      0,
      loupeCanvas.width,
      loupeCanvas.height
    );

    // Center pixel highlight box
    const cell = loupeCanvas.width / gridN;
    loupeCtx.strokeStyle = '#ffffff';
    loupeCtx.lineWidth = 2;
    loupeCtx.strokeRect(half * cell, half * cell, cell, cell);
    loupeCtx.strokeStyle = '#0f172a';
    loupeCtx.lineWidth = 1;
    loupeCtx.strokeRect(half * cell - 1, half * cell - 1, cell + 2, cell + 2);

    swatchEl.style.backgroundColor = currentHex;
    hexEl.textContent = currentHex;

    // Position loupe neatly offset from cursor, staying inside viewport
    const loupeW = 104;
    const loupeH = 128;
    let lx = clientX + 18;
    let ly = clientY - loupeH - 12;
    if (lx + loupeW > window.innerWidth - 8) lx = clientX - loupeW - 18;
    if (ly < 8) ly = clientY + 20;
    loupe.style.left = `${lx}px`;
    loupe.style.top = `${ly}px`;
    loupe.classList.remove('hidden');

    return currentHex;
  };

  const cleanup = () => {
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('keydown', onKey, true);
    stage.classList.remove('eyedropper-active');
    loupe.classList.add('hidden');
    if (triggerBtn) triggerBtn.classList.remove('active');
    if (statusTool) statusTool.textContent = prevStatus;
    activeCleanup = null;
  };

  const onMove = (e) => {
    sampleAtClientPos(e.clientX, e.clientY);
  };

  const onDown = (e) => {
    // Allow clicking trigger button again to cancel cleanly
    if (triggerBtn && triggerBtn.contains(e.target)) {
      e.preventDefault();
      e.stopPropagation();
      cleanup();
      if (onCancel) onCancel();
      return;
    }

    const picked = sampleAtClientPos(e.clientX, e.clientY);
    e.preventDefault();
    e.stopPropagation();
    cleanup();
    if (picked && onPick) {
      onPick(picked);
    } else if (onCancel) {
      onCancel();
    }
  };

  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cleanup();
      if (onCancel) onCancel();
    }
  };

  activeCleanup = cleanup;
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerdown', onDown, true);
  window.addEventListener('keydown', onKey, true);
}
