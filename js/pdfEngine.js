/**
 * PDF.js rendering cache + pdf-lib Merge & High-DPI Layer Export Engine.
 */

import { state, SHAPE_TYPES, DEFAULT_FONT_SIZE, createId, nextSourceColor, pushHistory, notify, getDrawLayerStrokes, getEffectivePageSize, normalizeHyperlinkUrl } from './state.js';
import { drawShapeOnCanvas, drawConnectorOnCanvas } from './shapes.js';
import { t } from './i18n.js';
import { buildZipBlob } from './projectIO.js';

const PDFJS_CDN_BASE = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174';
const PDFJS_WORKER_CDN = `${PDFJS_CDN_BASE}/build/pdf.worker.min.js`;
const PDFJS_CMAP_URL = `${PDFJS_CDN_BASE}/cmaps/`;
const PDFJS_STANDARD_FONT_URL = `${PDFJS_CDN_BASE}/standard_fonts/`;

let workerInitPromise = null;

async function ensurePdfJsWorker() {
  if (typeof window.pdfjsLib === 'undefined') {
    throw new Error('ไม่สามารถโหลดไลบรารี PDF.js ได้ กรุณาตรวจสอบการเชื่อมต่ออินเทอร์เน็ตแล้วรีเฟรชหน้า');
  }
  if (workerInitPromise) return workerInitPromise;

  workerInitPromise = (async () => {
    try {
      // Fetch actual worker script so Blob URL contains real JS (works in Worker AND fake-worker fallback without importScripts)
      const res = await fetch(PDFJS_WORKER_CDN, { mode: 'cors' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const workerCode = await res.text();
      const blob = new Blob([workerCode], { type: 'application/javascript' });
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(blob);
    } catch (err) {
      console.warn('Could not prefetch pdf.js worker into Blob, using direct CDN URL:', err);
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_CDN;
    }
  })();

  return workerInitPromise;
}

function readFileBytes(file) {
  if (file && file.rawBytes instanceof Uint8Array) {
    return Promise.resolve(new Uint8Array(file.rawBytes));
  }
  if (file && file.bytes instanceof Uint8Array) {
    return Promise.resolve(new Uint8Array(file.bytes));
  }
  if (file && typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer().then((buf) => new Uint8Array(buf));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result));
    reader.onerror = () => reject(reader.error || new Error('ไม่สามารถอ่านไฟล์ได้'));
    reader.readAsArrayBuffer(file);
  });
}

async function openPdfJsDocument(bytes, filename = 'document.pdf') {
  await ensurePdfJsWorker();

  // Always copy bytes because PDF.js worker transfers/detaches the ArrayBuffer
  const bytesCopy = new Uint8Array(bytes);
  const loadingTask = window.pdfjsLib.getDocument({
    data: bytesCopy,
    cMapUrl: PDFJS_CMAP_URL,
    cMapPacked: true,
    standardFontDataUrl: PDFJS_STANDARD_FONT_URL,
    isEvalSupported: false,
  });

  loadingTask.onPassword = (updatePassword, reason) => {
    const msg =
      reason === 2
        ? `รหัสผ่านไม่ถูกต้อง กรุณากรอกรหัสผ่านของไฟล์ "${filename}" อีกครั้ง:`
        : `ไฟล์ "${filename}" ถูกป้องกันด้วยรหัสผ่าน กรุณากรอกรหัสผ่าน:`;
    const pwd = window.prompt(msg);
    if (pwd !== null) {
      updatePassword(pwd);
    } else {
      loadingTask.destroy();
    }
  };

  return loadingTask.promise;
}

/** Cache of loaded PDF.js document proxies by sourceId */
const pdfJsDocCache = new Map();

export function clearPdfCache() {
  for (const doc of pdfJsDocCache.values()) {
    try { doc.destroy(); } catch (_) { /* ignore */ }
  }
  pdfJsDocCache.clear();
}

export async function getPdfJsDoc(sourceId) {
  if (pdfJsDocCache.has(sourceId)) {
    return pdfJsDocCache.get(sourceId);
  }
  const source = state.sources[sourceId];
  if (!source) return null;
  const doc = await openPdfJsDocument(source.bytes, source.name);
  pdfJsDocCache.set(sourceId, doc);
  return doc;
}

/**
 * Import one or more PDF files (File objects or { name, bytes }) and append their pages.
 */
export async function importPdfFiles(fileList, onProgress) {
  await ensurePdfJsWorker();
  const files = Array.from(fileList || []);
  if (!files.length) return 0;

  let addedPagesCount = 0;
  let historyPushed = false;

  for (const file of files) {
    const filename = file.name || 'document.pdf';
    if (onProgress) onProgress(t('engine.readingFile', { name: filename }));

    const bytes = await readFileBytes(file);
    if (!bytes || bytes.length === 0) {
      throw new Error(`ไฟล์ "${filename}" ว่างเปล่า (0 bytes)`);
    }

    if (onProgress) onProgress(t('engine.analyzingPdf', { name: filename, mb: (bytes.length / 1024 / 1024).toFixed(1) }));

    // Parse with pdf.js to inspect page count and intrinsic dimensions/rotations
    const pdfDoc = await openPdfJsDocument(bytes, filename);

    if (!historyPushed) {
      pushHistory();
      historyPushed = true;
    }

    const sourceId = createId('src');
    const color = nextSourceColor();
    pdfJsDocCache.set(sourceId, pdfDoc);

    state.sources[sourceId] = {
      id: sourceId,
      name: filename,
      color,
      bytes,
      pageCount: pdfDoc.numPages,
    };
    state.sourceOrder.push(sourceId);

    for (let i = 1; i <= pdfDoc.numPages; i++) {
      if (onProgress && (i === 1 || i % 5 === 0 || i === pdfDoc.numPages)) {
        onProgress(t('engine.loadingPdfPage', { name: filename, cur: i, total: pdfDoc.numPages }));
      }
      const pdfPage = await pdfDoc.getPage(i);
      const viewport = pdfPage.getViewport({ scale: 1 });
      const intrinsicRotation = ((pdfPage.rotate || 0) % 360 + 360) % 360;

      const pageObj = {
        id: createId('page'),
        sourceId,
        sourcePageIndex: i - 1,
        intrinsicRotation,
        baseWidth: viewport.width,
        baseHeight: viewport.height,
        rotation: 0,
        baseVisible: true,
        groups: {},
        layers: [],
      };
      state.pages.push(pageObj);
      addedPagesCount += 1;

      if (!state.selectedPageId) {
        state.selectedPageId = pageObj.id;
        state.selectedPageIds = [pageObj.id];
        state.lastClickedPageIndex = state.pages.length - 1;
      }
    }
  }

  if (addedPagesCount > 0) {
    notify('pages');
  }
  return addedPagesCount;
}

/**
 * Inspect JPEG EXIF Orientation tag (returns 1 for normal/absent, 2-8 for transformed).
 */
function readJpegExifOrientation(bytes) {
  if (!bytes || bytes.length < 12 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  while (offset + 4 <= view.byteLength) {
    const marker = view.getUint16(offset, false);
    offset += 2;
    if (marker === 0xffe1) {
      if (offset + 8 > view.byteLength) return 1;
      if (view.getUint32(offset + 2, false) !== 0x45786966) return 1; // "Exif"
      const tiffStart = offset + 8;
      if (tiffStart + 8 > view.byteLength) return 1;
      const little = view.getUint16(tiffStart, false) === 0x4949;
      const firstIfdOffset = view.getUint32(tiffStart + 4, little);
      const ifdStart = tiffStart + firstIfdOffset;
      if (ifdStart + 2 > view.byteLength) return 1;
      const entries = view.getUint16(ifdStart, little);
      for (let i = 0; i < entries; i++) {
        const entryOff = ifdStart + 2 + i * 12;
        if (entryOff + 12 > view.byteLength) break;
        if (view.getUint16(entryOff, little) === 0x0112) {
          return view.getUint16(entryOff + 8, little);
        }
      }
      return 1;
    } else if ((marker & 0xff00) !== 0xff00) {
      break;
    } else {
      if (offset + 2 > view.byteLength) break;
      const segLen = view.getUint16(offset, false);
      if (segLen < 2) break;
      offset += segLen;
    }
  }
  return 1;
}

function decodeImageFileForPage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const natW = img.naturalWidth || img.width;
      const natH = img.naturalHeight || img.height;
      URL.revokeObjectURL(url);
      resolve({ img, natW, natH });
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err || new Error('Invalid image'));
    };
    img.src = url;
  });
}

async function normalizeImageToJpegBytes(img, natW, natH, quality = 0.94) {
  const maxEdge = 4096;
  const ratio = Math.min(1, maxEdge / Math.max(1, natW, natH));
  const w = Math.max(1, Math.round(natW * ratio));
  const h = Math.max(1, Math.round(natH * ratio));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  if (!blob) throw new Error('JPEG conversion failed');
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Import one or more JPG (or compatible image) files as document pages.
 * Wraps each image into a crisp native 1-page PDF in memory so every studio feature
 * (layers, rotation, thumbnails, Undo, Autosave, .pdflayer.json, PDF & JPG export) works 100% seamlessly.
 */
export async function importJpgFiles(fileList, onProgress) {
  await ensurePdfJsWorker();
  const files = Array.from(fileList || []);
  if (!files.length) return 0;

  const { PDFDocument } = window.PDFLib;
  let addedPagesCount = 0;
  let historyPushed = false;

  for (let idx = 0; idx < files.length; idx++) {
    const file = files[idx];
    const filename = file.name || `image-${idx + 1}.jpg`;
    if (onProgress) {
      onProgress(t('engine.convertingJpg', { name: filename, cur: idx + 1, total: files.length }));
    }

    const rawBytes = await readFileBytes(file);
    if (!rawBytes || rawBytes.length === 0) {
      throw new Error(`File "${filename}" is empty (0 bytes)`);
    }

    const { img, natW, natH } = await decodeImageFileForPage(file);
    const aspect = natW / Math.max(1, natH);
    const targetMaxEdge = aspect >= 1.5 || aspect <= 1 / 1.5 ? 960 : 841.89;
    const ptScale = Math.min(1, targetMaxEdge / Math.max(1, natW, natH));
    const pageW = Math.max(120, Math.round(natW * ptScale * 100) / 100);
    const pageH = Math.max(120, Math.round(natH * ptScale * 100) / 100);

    const outDoc = await PDFDocument.create();
    const exifOrient = readJpegExifOrientation(rawBytes);
    const isStandardJpeg = rawBytes.length > 3 && rawBytes[0] === 0xff && rawBytes[1] === 0xd8 && exifOrient === 1;

    let embeddedImg = null;
    if (isStandardJpeg) {
      try {
        embeddedImg = await outDoc.embedJpg(rawBytes);
      } catch (_) {
        embeddedImg = null;
      }
    }
    if (!embeddedImg) {
      const normalizedJpg = await normalizeImageToJpegBytes(img, natW, natH, 0.94);
      embeddedImg = await outDoc.embedJpg(normalizedJpg);
    }

    const pdfPageOut = outDoc.addPage([pageW, pageH]);
    pdfPageOut.drawImage(embeddedImg, { x: 0, y: 0, width: pageW, height: pageH });
    const pdfBytes = await outDoc.save();
    const pdfDoc = await openPdfJsDocument(pdfBytes, filename);

    if (!historyPushed) {
      pushHistory();
      historyPushed = true;
    }

    const sourceId = createId('src');
    const color = nextSourceColor();
    pdfJsDocCache.set(sourceId, pdfDoc);

    state.sources[sourceId] = {
      id: sourceId,
      name: filename,
      color,
      bytes: pdfBytes,
      pageCount: 1,
    };
    state.sourceOrder.push(sourceId);

    const pageObj = {
      id: createId('page'),
      sourceId,
      sourcePageIndex: 0,
      intrinsicRotation: 0,
      baseWidth: pageW,
      baseHeight: pageH,
      rotation: 0,
      baseVisible: true,
      groups: {},
      layers: [],
    };
    state.pages.push(pageObj);
    addedPagesCount += 1;

    if (!state.selectedPageId) {
      state.selectedPageId = pageObj.id;
      state.selectedPageIds = [pageObj.id];
      state.lastClickedPageIndex = state.pages.length - 1;
    }
  }

  if (addedPagesCount > 0) {
    notify('pages');
  }
  return addedPagesCount;
}

/** Track active PDF.js render tasks & sequence numbers per canvas so overlapping renders cancel cleanly */
const activeRenderTasks = new WeakMap();
const canvasRenderSeq = new WeakMap();

/**
 * Render a page's base PDF content onto a target <canvas> using offscreen double-buffering.
 * Keeps the previously rendered bitmap visible while PDF.js renders the new resolution offscreen,
 * eliminating white flashing/flickering during zoom.
 */
export async function renderBasePageToCanvas(page, canvas, scale = 1.0) {
  const nextSeq = (canvasRenderSeq.get(canvas) || 0) + 1;
  canvasRenderSeq.set(canvas, nextSeq);

  // Cancel any in-flight PDF.js render on this exact canvas first
  const prevTask = activeRenderTasks.get(canvas);
  if (prevTask) {
    try {
      prevTask.cancel();
      await prevTask.promise.catch(() => {});
    } catch (_) {
      /* ignore cancellation error */
    }
    if (activeRenderTasks.get(canvas) === prevTask) {
      activeRenderTasks.delete(canvas);
    }
  }

  if (canvasRenderSeq.get(canvas) !== nextSeq) return;

  const { width, height } = getEffectivePageSize(page);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pixelW = Math.max(1, Math.round(width * scale * dpr));
  const pixelH = Math.max(1, Math.round(height * scale * dpr));

  // Immediately update CSS display size so existing bitmap scales smoothly without clearing
  canvas.style.width = `${width * scale}px`;
  canvas.style.height = `${height * scale}px`;

  if (!page.sourceId || !page.baseVisible) {
    canvas.width = pixelW;
    canvas.height = pixelH;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, pixelW, pixelH);
    return;
  }

  const pdfDoc = await getPdfJsDoc(page.sourceId);
  if (!pdfDoc || canvasRenderSeq.get(canvas) !== nextSeq) return;

  const pdfPage = await pdfDoc.getPage(page.sourcePageIndex + 1);
  if (canvasRenderSeq.get(canvas) !== nextSeq) return;

  const totalRotation = ((page.intrinsicRotation || 0) + (page.rotation || 0)) % 360;
  const viewport = pdfPage.getViewport({ scale: scale * dpr, rotation: totalRotation });

  // Render onto an offscreen canvas so the visible canvas never clears to blank white
  const offCanvas = document.createElement('canvas');
  offCanvas.width = pixelW;
  offCanvas.height = pixelH;
  const offCtx = offCanvas.getContext('2d');
  offCtx.fillStyle = '#ffffff';
  offCtx.fillRect(0, 0, pixelW, pixelH);

  const renderTask = pdfPage.render({
    canvasContext: offCtx,
    viewport,
  });
  activeRenderTasks.set(canvas, renderTask);

  try {
    await renderTask.promise;
  } catch (err) {
    if (err && err.name === 'RenderingCancelledException') {
      return;
    }
    throw err;
  } finally {
    if (activeRenderTasks.get(canvas) === renderTask) {
      activeRenderTasks.delete(canvas);
    }
  }

  // Only swap into the visible canvas if this render is still the latest
  if (canvasRenderSeq.get(canvas) !== nextSeq) return;
  canvas.width = pixelW;
  canvas.height = pixelH;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(offCanvas, 0, 0);
}

/**
 * Render a page's full current composite (Base PDF + ALL visible layers) onto a target <canvas>
 * using offscreen double-buffering (used by Pages Sidebar thumbnails and Page Grid Organizer).
 */
export async function renderCompositePageToCanvas(page, canvas, scale = 0.3) {
  const nextSeq = (canvasRenderSeq.get(canvas) || 0) + 1;
  canvasRenderSeq.set(canvas, nextSeq);

  const prevTask = activeRenderTasks.get(canvas);
  if (prevTask) {
    try {
      prevTask.cancel();
      await prevTask.promise.catch(() => {});
    } catch (_) {
      /* ignore */
    }
    if (activeRenderTasks.get(canvas) === prevTask) {
      activeRenderTasks.delete(canvas);
    }
  }

  if (canvasRenderSeq.get(canvas) !== nextSeq) return;

  const { width, height } = getEffectivePageSize(page);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pixelW = Math.max(1, Math.round(width * scale * dpr));
  const pixelH = Math.max(1, Math.round(height * scale * dpr));

  const offCanvas = document.createElement('canvas');
  offCanvas.width = pixelW;
  offCanvas.height = pixelH;
  const offCtx = offCanvas.getContext('2d');
  offCtx.fillStyle = '#ffffff';
  offCtx.fillRect(0, 0, pixelW, pixelH);

  // 1. Render base PDF page if present and visible
  if (page.sourceId && page.baseVisible !== false) {
    const pdfDoc = await getPdfJsDoc(page.sourceId);
    if (!pdfDoc || canvasRenderSeq.get(canvas) !== nextSeq) return;

    const pdfPage = await pdfDoc.getPage(page.sourcePageIndex + 1);
    if (canvasRenderSeq.get(canvas) !== nextSeq) return;

    const totalRotation = ((page.intrinsicRotation || 0) + (page.rotation || 0)) % 360;
    const viewport = pdfPage.getViewport({ scale: scale * dpr, rotation: totalRotation });
    const renderTask = pdfPage.render({ canvasContext: offCtx, viewport });
    activeRenderTasks.set(canvas, renderTask);

    try {
      await renderTask.promise;
    } catch (err) {
      if (err && err.name === 'RenderingCancelledException') {
        return;
      }
      throw err;
    } finally {
      if (activeRenderTasks.get(canvas) === renderTask) {
        activeRenderTasks.delete(canvas);
      }
    }
  }

  if (canvasRenderSeq.get(canvas) !== nextSeq) return;

  // 2. Composite all visible layers on top in exact z-order
  if (Array.isArray(page.layers) && page.layers.length > 0) {
    offCtx.save();
    offCtx.scale(scale * dpr, scale * dpr);
    await drawPageLayersToContext(page, offCtx);
    offCtx.restore();
  }

  if (canvasRenderSeq.get(canvas) !== nextSeq) return;

  canvas.width = pixelW;
  canvas.height = pixelH;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(offCanvas, 0, 0);
}

/**
 * Generate a 2-page Demo PDF directly in the browser using pdf-lib so users can test immediately.
 */
export async function createDemoPdfFile() {
  const { PDFDocument, rgb, StandardFonts } = window.PDFLib;
  const doc = await PDFDocument.create();
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await doc.embedFont(StandardFonts.Helvetica);

  // Page 1 — Proposal Cover
  const p1 = doc.addPage([595.28, 841.89]);
  p1.drawRectangle({ x: 0, y: 710, width: 595.28, height: 131.89, color: rgb(0.11, 0.14, 0.25) });
  p1.drawRectangle({ x: 0, y: 704, width: 595.28, height: 6, color: rgb(0.39, 0.4, 0.95) });
  p1.drawText('PROJECT PROPOSAL — DEMO DOCUMENT', {
    x: 48,
    y: 775,
    size: 20,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  p1.drawText('Prepared for PDF Layer Studio — Edit text, images & layers freely', {
    x: 48,
    y: 744,
    size: 11,
    font: fontReg,
    color: rgb(0.78, 0.82, 0.96),
  });

  p1.drawText('1. Executive Summary', { x: 48, y: 650, size: 15, font: fontBold, color: rgb(0.12, 0.15, 0.22) });
  const lines1 = [
    'This is Page 1 of the sample PDF document generated client-side.',
    'You can merge additional PDFs, drag thumbnails to reorder pages, rotate pages,',
    'and add Thai/English text, images, highlights, shapes, or signatures as layers.',
  ];
  lines1.forEach((line, i) => {
    p1.drawText(line, { x: 48, y: 622 - i * 20, size: 11, font: fontReg, color: rgb(0.28, 0.32, 0.4) });
  });

  // Card box
  p1.drawRectangle({
    x: 48,
    y: 390,
    width: 499,
    height: 145,
    color: rgb(0.96, 0.97, 0.99),
    borderColor: rgb(0.84, 0.87, 0.93),
    borderWidth: 1,
  });
  p1.drawText('IMAGE / STAMP PLACEHOLDER AREA', {
    x: 185,
    y: 462,
    size: 12,
    font: fontBold,
    color: rgb(0.45, 0.5, 0.62),
  });
  p1.drawText('Try dropping a PNG logo or adding a Text Layer right here!', {
    x: 148,
    y: 440,
    size: 10.5,
    font: fontReg,
    color: rgb(0.55, 0.6, 0.7),
  });

  // Signature block
  p1.drawLine({ start: { x: 48, y: 150 }, end: { x: 240, y: 150 }, thickness: 1, color: rgb(0.4, 0.45, 0.55) });
  p1.drawText('Authorized Signature (Use Pen Tool [P])', {
    x: 48,
    y: 132,
    size: 10,
    font: fontReg,
    color: rgb(0.42, 0.46, 0.55),
  });
  p1.drawText('Page 1 of 2', { x: 500, y: 36, size: 9.5, font: fontReg, color: rgb(0.55, 0.58, 0.65) });

  // Page 2 — Budget Table
  const p2 = doc.addPage([595.28, 841.89]);
  p2.drawRectangle({ x: 0, y: 760, width: 595.28, height: 81.89, color: rgb(0.08, 0.36, 0.31) });
  p2.drawText('APPENDIX — SCHEDULE & BUDGET', {
    x: 48,
    y: 793,
    size: 18,
    font: fontBold,
    color: rgb(1, 1, 1),
  });

  const rows = [
    ['Phase', 'Deliverable', 'Status'],
    ['Phase 1', 'PDF Merge & Page Reordering', 'Ready'],
    ['Phase 2', 'Per-Page Layer Stack (Text / Image)', 'Ready'],
    ['Phase 3', 'Shapes, Highlights & Signature', 'Ready'],
    ['Phase 4', 'High-DPI Export & JSON Project', 'Ready'],
  ];
  rows.forEach((row, rIdx) => {
    const y = 690 - rIdx * 34;
    p2.drawRectangle({
      x: 48,
      y: y - 10,
      width: 499,
      height: 30,
      color: rIdx === 0 ? rgb(0.9, 0.94, 0.96) : rIdx % 2 === 0 ? rgb(0.98, 0.99, 1) : rgb(1, 1, 1),
      borderColor: rgb(0.84, 0.87, 0.92),
      borderWidth: 0.75,
    });
    const f = rIdx === 0 ? fontBold : fontReg;
    p2.drawText(row[0], { x: 60, y: y, size: 10.5, font: f, color: rgb(0.15, 0.2, 0.28) });
    p2.drawText(row[1], { x: 160, y: y, size: 10.5, font: f, color: rgb(0.15, 0.2, 0.28) });
    p2.drawText(row[2], { x: 470, y: y, size: 10.5, font: f, color: rgb(0.08, 0.45, 0.32) });
  });
  p2.drawText('Page 2 of 2', { x: 500, y: 36, size: 9.5, font: fontReg, color: rgb(0.55, 0.58, 0.65) });

  const bytes = await doc.save();
  return { name: 'demo-proposal.pdf', rawBytes: bytes };
}

/* ==================== Layer Canvas Renderer for WYSIWYG Export ==================== */

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r || 0, Math.min(w, h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/**
 * Word-wrap text that works well for both Latin (space-delimited) and Thai (character/grapheme fallback).
 */
function wrapTextLines(ctx, text, maxWidth) {
  const paragraphs = String(text || '').split('\n');
  const lines = [];

  for (const para of paragraphs) {
    if (!para) {
      lines.push('');
      continue;
    }

    // Use Intl.Segmenter for proper Thai word/grapheme segmentation when available
    let tokens;
    if (typeof Intl !== 'undefined' && Intl.Segmenter) {
      const seg = new Intl.Segmenter('th', { granularity: 'word' });
      tokens = Array.from(seg.segment(para), (s) => s.segment);
    } else {
      tokens = para.split(/(\s+)/);
    }

    let current = '';
    for (const token of tokens) {
      const test = current + token;
      if (ctx.measureText(test).width <= maxWidth || !current) {
        current = test;
      } else {
        lines.push(current);
        current = token.trimStart ? (token.trim() === '' ? '' : token) : token;
      }
    }
    if (current || para === '') {
      lines.push(current);
    }
  }
  return lines;
}

/**
 * Draw all visible layers of a page onto an already-scaled 2D canvas context in exact z-order.
 * Shared by high-DPI PDF export and the live Eyedropper color sampler.
 */
export async function drawPageLayersToContext(page, ctx) {
  const visibleLayers = page.layers.filter((l) => l.visible !== false);
  if (!visibleLayers.length) return 0;

  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready;
  }

  for (const layer of visibleLayers) {
    ctx.save();
    ctx.globalAlpha = layer.opacity ?? 1;

    // Connectors draw directly in page coordinates (x1, y1) -> (x2, y2)
    if (layer.type === 'line') {
      drawConnectorOnCanvas(ctx, layer);
      ctx.restore();
      continue;
    }

    const cx = layer.x + layer.width / 2;
    const cy = layer.y + layer.height / 2;
    ctx.translate(cx, cy);
    if (layer.rotation) {
      ctx.rotate((layer.rotation * Math.PI) / 180);
    }
    ctx.translate(-layer.width / 2, -layer.height / 2);

    const w = layer.width;
    const h = layer.height;

    if (SHAPE_TYPES.includes(layer.type) || layer.type === 'highlight') {
      drawShapeOnCanvas(ctx, layer);
      // Optional text inside shape (Flowchart / Diagram label)
      if (layer.type !== 'highlight' && layer.label && String(layer.label).trim() !== '') {
        ctx.save();
        ctx.globalCompositeOperation = 'source-over';
        const pad = 8;
        ctx.beginPath();
        ctx.rect(pad, pad, Math.max(4, w - pad * 2), Math.max(4, h - pad * 2));
        ctx.clip();

        const fontSize = layer.labelFontSize || DEFAULT_FONT_SIZE;
        const lineHeight = fontSize * 1.3;
        const fontWeight = layer.labelFontWeight || '600';
        const fontFamily = layer.labelFontFamily || 'Sarabun';
        ctx.font = `${fontWeight} ${fontSize}px "${fontFamily}", "Sarabun", "Noto Sans Thai", sans-serif`;
        ctx.fillStyle = layer.labelColor || '#1e293b';
        ctx.textBaseline = 'top';
        const align = layer.labelAlign || 'center';
        const vAlign = layer.labelVAlign || 'middle';
        const lines = wrapTextLines(ctx, layer.label, Math.max(10, w - pad * 2));
        const drawX = align === 'left' ? pad : align === 'right' ? w - pad : w / 2;
        ctx.textAlign = align;
        const totalH = lines.length * lineHeight;
        const startY = vAlign === 'top' ? pad : vAlign === 'bottom' ? Math.max(pad, h - pad - totalH) : Math.max(pad, (h - totalH) / 2);
        lines.forEach((line, idx) => ctx.fillText(line, drawX, startY + idx * lineHeight));
        ctx.restore();
      }
    } else if (layer.type === 'image' && layer.src) {
      try {
        const img = await loadImage(layer.src);
        if (layer.borderRadius > 0) {
          drawRoundedRectPath(ctx, 0, 0, w, h, layer.borderRadius);
          ctx.clip();
        }
        ctx.drawImage(img, 0, 0, w, h);
      } catch (err) {
        console.warn('Failed to render image layer:', err);
      }
    } else if (layer.type === 'text') {
      const pad = layer.padding ?? 6;
      if (layer.bgColor && layer.bgColor !== 'transparent') {
        drawRoundedRectPath(ctx, 0, 0, w, h, 4);
        ctx.fillStyle = layer.bgColor;
        ctx.fill();
      }

      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.clip();

      const fontSize = layer.fontSize || DEFAULT_FONT_SIZE;
      const lineHeight = fontSize * (layer.lineHeight || 1.35);
      const fontWeight = layer.fontWeight || '400';
      const fontStyle = layer.fontStyle || 'normal';
      const fontFamily = layer.fontFamily || 'Sarabun';

      ctx.font = `${fontStyle} ${fontWeight} ${fontSize}px "${fontFamily}", "Sarabun", "Noto Sans Thai", sans-serif`;
      ctx.fillStyle = layer.color || '#111827';
      ctx.textBaseline = 'top';

      const maxTextW = Math.max(10, w - pad * 2);
      const lines = wrapTextLines(ctx, layer.text || '', maxTextW);
      const align = layer.align || 'left';
      const vAlign = layer.vAlign || 'top';

      let drawX = pad;
      if (align === 'center') {
        ctx.textAlign = 'center';
        drawX = w / 2;
      } else if (align === 'right') {
        ctx.textAlign = 'right';
        drawX = w - pad;
      } else {
        ctx.textAlign = 'left';
        drawX = pad;
      }

      const totalTextH = lines.length * lineHeight;
      let startY = pad;
      if (vAlign === 'middle') {
        startY = Math.max(pad, (h - totalTextH) / 2);
      } else if (vAlign === 'bottom') {
        startY = Math.max(pad, h - pad - totalTextH);
      }

      lines.forEach((line, idx) => {
        const y = startY + idx * lineHeight;
        ctx.fillText(line, drawX, y);
        if (layer.underline && line.trim()) {
          const tw = ctx.measureText(line).width;
          let ux = drawX;
          if (align === 'center') ux = drawX - tw / 2;
          else if (align === 'right') ux = drawX - tw;
          const uy = y + fontSize * 1.06;
          ctx.save();
          ctx.strokeStyle = layer.color || '#111827';
          ctx.lineWidth = Math.max(1, fontSize * 0.065);
          ctx.beginPath();
          ctx.moveTo(ux, uy);
          ctx.lineTo(ux + tw, uy);
          ctx.stroke();
          ctx.restore();
        }
      });
    } else if (layer.type === 'draw') {
      const strokes = getDrawLayerStrokes(layer);
      for (const s of strokes) {
        if (!Array.isArray(s.points) || s.points.length === 0) continue;
        const sw = s.strokeWidth || layer.strokeWidth || 3;
        const col = s.stroke || layer.stroke || '#1e293b';
        ctx.strokeStyle = col;
        ctx.lineWidth = sw;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        const pts = s.points.map((p) => ({ x: p.nx * w, y: p.ny * h }));
        ctx.beginPath();
        if (pts.length === 1) {
          ctx.arc(pts[0].x, pts[0].y, sw / 2, 0, Math.PI * 2);
          ctx.fillStyle = col;
          ctx.fill();
        } else {
          ctx.moveTo(pts[0].x, pts[0].y);
          for (let i = 1; i < pts.length - 1; i++) {
            const midX = (pts[i].x + pts[i + 1].x) / 2;
            const midY = (pts[i].y + pts[i + 1].y) / 2;
            ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
          }
          const last = pts[pts.length - 1];
          ctx.lineTo(last.x, last.y);
          ctx.stroke();
        }
      }
    }

    ctx.restore();
  }
  return visibleLayers.length;
}

/**
 * Render all visible layers of a page onto a transparent high-DPI canvas in exact z-order.
 * Returns a PNG Uint8Array or null if no visible layers exist.
 */
async function renderLayersOverlayPng(page, scale = 3) {
  const visibleLayers = page.layers.filter((l) => l.visible !== false);
  if (!visibleLayers.length) return null;

  const { width: pageW, height: pageH } = getEffectivePageSize(page);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(pageW * scale));
  canvas.height = Math.max(1, Math.round(pageH * scale));
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  await drawPageLayersToContext(page, ctx);

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return null;
  const buf = await blob.arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * Compute axis-aligned bounding box of a (possibly rotated) layer in PDF bottom-left coordinates [llx, lly, urx, ury].
 */
function getLayerPdfLinkRect(layer, pageW, pageH) {
  const x = Number(layer.x) || 0;
  const y = Number(layer.y) || 0;
  const w = Math.max(1, Number(layer.width) || 1);
  const h = Math.max(1, Number(layer.height) || 1);
  const deg = Number(layer.rotation) || 0;

  let minX = x;
  let maxX = x + w;
  let minY = y;
  let maxY = y + h;

  if (deg) {
    const cx = x + w / 2;
    const cy = y + h / 2;
    const rad = (deg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const corners = [
      [-w / 2, -h / 2],
      [w / 2, -h / 2],
      [w / 2, h / 2],
      [-w / 2, h / 2],
    ].map(([dx, dy]) => [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos]);
    minX = Math.min(...corners.map((c) => c[0]));
    maxX = Math.max(...corners.map((c) => c[0]));
    minY = Math.min(...corners.map((c) => c[1]));
    maxY = Math.max(...corners.map((c) => c[1]));
  }

  const llx = Math.max(0, Math.min(pageW, minX));
  const urx = Math.max(0, Math.min(pageW, maxX));
  const lly = Math.max(0, Math.min(pageH, pageH - maxY));
  const ury = Math.max(0, Math.min(pageH, pageH - minY));
  if (urx - llx < 1 || ury - lly < 1) return null;
  return [llx, lly, urx, ury];
}

function attachPdfLinkAnnotations(outDoc, outPage, page, pageW, pageH) {
  const { PDFName, PDFString, PDFArray } = window.PDFLib;
  const linkedLayers = (page.layers || []).filter(
    (l) =>
      l &&
      l.visible !== false &&
      (l.type === 'text' || l.type === 'image' || SHAPE_TYPES.includes(l.type)) &&
      Boolean(normalizeHyperlinkUrl(l.link))
  );
  if (!linkedLayers.length) return;

  const ctx = outDoc.context;
  let annots = outPage.node.lookup(PDFName.of('Annots'));
  if (!(annots instanceof PDFArray)) {
    annots = ctx.obj([]);
    outPage.node.set(PDFName.of('Annots'), annots);
  }

  for (const layer of linkedLayers) {
    const url = normalizeHyperlinkUrl(layer.link);
    if (!url) continue;
    const rect = getLayerPdfLinkRect(layer, pageW, pageH);
    if (!rect) continue;

    const annot = ctx.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Rect: rect,
      Border: [0, 0, 0],
      A: {
        Type: 'Action',
        S: 'URI',
        URI: PDFString.of(url),
      },
    });
    annots.push(ctx.register(annot));
  }
}

/**
 * Merge all (or selected) pages in state.pages and flatten each page's visible layers onto a clean output PDF.
 * Also embeds standards-compliant clickable PDF Link Annotations (/Subtype /Link) for any layer with a hyperlink.
 */
export async function exportMergedPdf({ dpiScale = 3, pageIds = null, onProgress } = {}) {
  const { PDFDocument, degrees } = window.PDFLib;
  const outDoc = await PDFDocument.create();
  const sourcePdfLibCache = new Map();

  let targetPages = state.pages;
  if (Array.isArray(pageIds) && pageIds.length > 0) {
    const pageById = new Map(state.pages.map((p) => [p.id, p]));
    targetPages = pageIds.map((id) => pageById.get(id)).filter(Boolean);
  }
  const total = targetPages.length;

  for (let i = 0; i < total; i++) {
    const page = targetPages[i];
    if (onProgress) {
      onProgress(i / total, t('engine.processingPage', { cur: i + 1, total }));
    }

    const { width: pageW, height: pageH } = getEffectivePageSize(page);
    const outPage = outDoc.addPage([pageW, pageH]);

    // 1. Draw original PDF page (preserved as crisp vector) if present and visible
    if (page.sourceId && page.baseVisible !== false) {
      const source = state.sources[page.sourceId];
      if (source) {
        let srcDoc = sourcePdfLibCache.get(page.sourceId);
        if (!srcDoc) {
          srcDoc = await PDFDocument.load(source.bytes, { ignoreEncryption: true });
          sourcePdfLibCache.set(page.sourceId, srcDoc);
        }
        const srcPage = srcDoc.getPage(page.sourcePageIndex);
        const embedded = await outDoc.embedPage(srcPage);
        const srcRot = ((srcPage.getRotation().angle || 0) % 360 + 360) % 360;
        const totalCwRot = (srcRot + (page.rotation || 0)) % 360;

        let drawOpts = { x: 0, y: 0, rotate: degrees(0) };
        if (totalCwRot === 90) {
          drawOpts = { x: 0, y: pageH, rotate: degrees(-90) };
        } else if (totalCwRot === 180) {
          drawOpts = { x: pageW, y: pageH, rotate: degrees(-180) };
        } else if (totalCwRot === 270) {
          drawOpts = { x: pageW, y: 0, rotate: degrees(90) };
        }
        outPage.drawPage(embedded, drawOpts);
      }
    }

    // 2. Render & composite all visible layers onto this page in exact z-order
    const overlayPng = await renderLayersOverlayPng(page, dpiScale);
    if (overlayPng) {
      const pngImage = await outDoc.embedPng(overlayPng);
      outPage.drawImage(pngImage, {
        x: 0,
        y: 0,
        width: pageW,
        height: pageH,
      });
    }

    // 3. Embed clickable PDF URI Link Annotations for any visible text, image, or shape layer with a hyperlink
    attachPdfLinkAnnotations(outDoc, outPage, page, pageW, pageH);
  }

  if (onProgress) {
    onProgress(0.95, t('engine.buildingPdf'));
  }

  const outBytes = await outDoc.save();
  if (onProgress) {
    onProgress(1, t('engine.done'));
  }
  return outBytes;
}

/**
 * Render a single page (base PDF + all visible layers) to a JPEG Blob at the chosen scale & quality.
 */
export async function renderPageToJpgBlob(page, { scale = 2, quality = 0.92 } = {}) {
  const { width: pageW, height: pageH } = getEffectivePageSize(page);
  // Safety cap so gigantic pages never exceed browser canvas limits (4800px max edge / ~20MP)
  const maxEdgeScale = 4800 / Math.max(1, pageW, pageH);
  const effScale = Math.max(0.5, Math.min(scale, maxEdgeScale));

  const pixelW = Math.max(1, Math.round(pageW * effScale));
  const pixelH = Math.max(1, Math.round(pageH * effScale));

  const canvas = document.createElement('canvas');
  canvas.width = pixelW;
  canvas.height = pixelH;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, pixelW, pixelH);

  if (page.sourceId && page.baseVisible !== false) {
    const pdfDoc = await getPdfJsDoc(page.sourceId);
    if (pdfDoc) {
      const pdfPage = await pdfDoc.getPage(page.sourcePageIndex + 1);
      const totalRotation = ((page.intrinsicRotation || 0) + (page.rotation || 0)) % 360;
      const viewport = pdfPage.getViewport({ scale: effScale, rotation: totalRotation });
      await pdfPage.render({ canvasContext: ctx, viewport }).promise;
    }
  }

  if (Array.isArray(page.layers) && page.layers.length > 0) {
    ctx.save();
    ctx.scale(effScale, effScale);
    await drawPageLayersToContext(page, ctx);
    ctx.restore();
  }

  const clampedQuality = Math.max(0.5, Math.min(1, Number(quality) || 0.92));
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', clampedQuality));
  if (!blob) throw new Error('Failed to encode JPG image');
  return blob;
}

/**
 * Export all (or selected / custom-range) pages as JPG image(s).
 * - 1 page -> returns `{ kind: 'single', blob, filename, count: 1 }`
 * - 2+ pages & bundleZip=true -> returns `{ kind: 'zip', blob, filename, count }`
 * - 2+ pages & bundleZip=false -> returns `{ kind: 'multiple', files: [{ blob, filename }], count }`
 */
export async function exportPagesAsJpg({
  dpiScale = 2,
  quality = 0.92,
  pageIds = null,
  bundleZip = true,
  baseName = 'document',
  onProgress,
} = {}) {
  let targetPages = state.pages;
  if (Array.isArray(pageIds) && pageIds.length > 0) {
    const pageById = new Map(state.pages.map((p) => [p.id, p]));
    targetPages = pageIds.map((id) => pageById.get(id)).filter(Boolean);
  }
  const total = targetPages.length;
  if (total === 0) throw new Error('No pages to export');

  const cleanBase =
    String(baseName || 'document')
      .trim()
      .replace(/\.(pdf|jpe?g|zip)$/i, '') || 'document';
  const padDigits = Math.max(2, String(total).length);

  if (total === 1) {
    if (onProgress) onProgress(0.2, t('engine.processingPage', { cur: 1, total: 1 }));
    const blob = await renderPageToJpgBlob(targetPages[0], { scale: dpiScale, quality });
    if (onProgress) onProgress(1, t('engine.done'));
    return {
      kind: 'single',
      blob,
      filename: `${cleanBase}.jpg`,
      count: 1,
    };
  }

  const files = [];
  for (let i = 0; i < total; i++) {
    if (onProgress) {
      onProgress((i / total) * 0.88, t('engine.processingPage', { cur: i + 1, total }));
    }
    const blob = await renderPageToJpgBlob(targetPages[i], { scale: dpiScale, quality });
    const numStr = String(i + 1).padStart(padDigits, '0');
    files.push({
      blob,
      filename: `${cleanBase}-page-${numStr}.jpg`,
    });
  }

  if (bundleZip) {
    if (onProgress) onProgress(0.92, t('engine.buildingZip'));
    const entries = [];
    for (const f of files) {
      entries.push({
        name: f.filename,
        bytes: new Uint8Array(await f.blob.arrayBuffer()),
      });
    }
    const zipBlob = buildZipBlob(entries);
    if (onProgress) onProgress(1, t('engine.done'));
    return {
      kind: 'zip',
      blob: zipBlob,
      filename: `${cleanBase}.zip`,
      count: total,
    };
  }

  if (onProgress) onProgress(1, t('engine.done'));
  return {
    kind: 'multiple',
    files,
    count: total,
  };
}
