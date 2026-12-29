/**
 * Main Application Entry Point — wires toolbar, modals, file uploads, drag-drop, and keyboard shortcuts.
 */

import {
  state,
  SHAPE_TYPES,
  LINE_TYPES,
  PAGE_SIZE_PRESETS,
  DEFAULT_TOOL_KEEP_MAP,
  TOOL_KEEP_LABELS,
  getToolKeepGroup,
  isToolKeepActive,
  setToolKeepActive,
  resetToolKeepDefaults,
  subscribe,
  getSelectedPage,
  getSelectedLayer,
  getSelectedLayers,
  getEffectivePageSize,
  measureTextBoxMetrics,
  addBlankPage,
  resizeBlankPage,
  addLayer,
  addBatchLayersToPages,
  updateLayer,
  deleteLayers,
  duplicatePage,
  duplicateSelectedLayers,
  copySelectedLayers,
  pasteClipboardLayers,
  moveLayerOrder,
  moveLayerToExtreme,
  selectPage,
  selectLayer,
  selectMultipleLayers,
  groupSelectedLayers,
  ungroupLayers,
  rotatePages,
  deletePages,
  clearMultiPageSelection,
  setActiveTool,
  setHighlightMode,
  setEraserMode,
  maybeResetToolAfterUse,
  setZoom,
  undo,
  redo,
  notify,
} from './state.js';
import { importPdfFiles, importJpgFiles, createDemoPdfFile, exportMergedPdf, exportPagesAsJpg } from './pdfEngine.js';
import {
  createProjectJsonBlob,
  loadProjectFromFile,
  parseProjectJsonText,
  importProjectJsonData,
  downloadBlob,
  shareBlobFile,
  canShareFile,
  isAppleTouchDevice,
} from './projectIO.js';
import { renderAll, renderPageGridModal } from './renderer.js';
import {
  initCanvasInteractions,
  startInlineTextEdit,
  startInlineShapeTextEdit,
} from './interactions.js';
import { startEyedropper } from './eyedropper.js';
import {
  saveAutosaveSnapshot,
  getAutosaveMeta,
  restoreAutosaveSnapshot,
  clearAutosaveSnapshot,
} from './autosave.js';
import {
  getLang,
  setLang,
  onLangChange,
  t,
  getToolKeepLabel,
  getPagePresetLabel,
  applyDomTranslations,
} from './i18n.js';

/* ==================== Toast Notifications ==================== */

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  const duration = type === 'error' ? 6000 : 2800;
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s';
    setTimeout(() => el.remove(), 220);
  }, duration);
}

/* ==================== Helpers ==================== */

function fitPageToViewport() {
  const page = getSelectedPage();
  const viewport = document.getElementById('canvas-viewport');
  if (!page || !viewport) return;
  const { width, height } = getEffectivePageSize(page);
  const padX = window.innerWidth < 768 ? 24 : window.innerWidth <= 1080 ? 52 : 96;
  const padY = window.innerWidth < 768 ? 36 : window.innerWidth <= 1080 ? 52 : 96;
  const availW = Math.max(200, viewport.clientWidth - padX);
  const availH = Math.max(200, viewport.clientHeight - padY);
  const best = Math.min(availW / width, availH / height, 1.35);
  setZoom(best);
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function getImageNaturalSize(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = reject;
    img.src = dataUrl;
  });
}

async function addImageFileToCurrentPage(file) {
  let page = getSelectedPage();
  if (!page) {
    page = addBlankPage(false);
  }
  try {
    const dataUrl = await readFileAsDataUrl(file);
    const { w: natW, h: natH } = await getImageNaturalSize(dataUrl);
    const { width: pageW, height: pageH } = getEffectivePageSize(page);

    const maxW = pageW * 0.55;
    const maxH = pageH * 0.45;
    const ratio = Math.min(maxW / natW, maxH / natH, 1);
    const w = Math.max(40, natW * ratio);
    const h = Math.max(40, natH * ratio);

    addLayer(page.id, {
      type: 'image',
      name: file.name ? file.name.replace(/\.[^.]+$/, '') : undefined,
      x: (pageW - w) / 2,
      y: (pageH - h) / 2,
      width: w,
      height: h,
      src: dataUrl,
      naturalWidth: natW,
      naturalHeight: natH,
      preserveAspect: true,
      borderRadius: 0,
    });
    maybeResetToolAfterUse('image');
    showToast(t('toast.imgLayerOk', { name: file.name }), 'success');
  } catch (err) {
    console.error(err);
    showToast(t('toast.imgLayerErr'), 'error');
  }
}

function reportClientError(context, err, extra = {}) {
  const payload = {
    context,
    message: err?.message || String(err),
    name: err?.name || '',
    stack: err?.stack || '',
    extra,
  };
  console.error(`[${context}]`, payload);
  if (location.hostname === '127.0.0.1' || location.hostname === 'localhost') {
    fetch('/api/client-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => {});
  }
}

async function handlePdfImport(files) {
  if (!files || !files.length) return;
  const statusTool = document.getElementById('status-tool-hint');
  const fileMeta = Array.from(files).map((f) => ({ name: f.name, size: f.size, type: f.type }));
  try {
    const wasEmpty = state.pages.length === 0;
    const added = await importPdfFiles(files, (msg) => {
      if (statusTool) statusTool.textContent = msg;
    });
    if (wasEmpty && added > 0) {
      fitPageToViewport();
    }
    showToast(t('toast.importPdfOk', { n: added }), 'success');
  } catch (err) {
    reportClientError('pdf-import', err, { files: fileMeta });
    showToast(t('toast.importPdfErr', { err: err.message || err }), 'error');
  }
}

async function handleJpgImport(files) {
  if (!files || !files.length) return;
  const statusTool = document.getElementById('status-tool-hint');
  const fileMeta = Array.from(files).map((f) => ({ name: f.name, size: f.size, type: f.type }));
  try {
    const wasEmpty = state.pages.length === 0;
    const added = await importJpgFiles(files, (msg) => {
      if (statusTool) statusTool.textContent = msg;
    });
    if (wasEmpty && added > 0) {
      fitPageToViewport();
    }
    showToast(t('toast.importJpgOk', { n: added }), 'success');
  } catch (err) {
    reportClientError('jpg-import', err, { files: fileMeta });
    showToast(t('toast.importJpgErr', { err: err.message || err }), 'error');
  }
}

async function handleLoadDemo() {
  try {
    const wasEmpty = state.pages.length === 0;
    const demoFile = await createDemoPdfFile();
    await importPdfFiles([demoFile]);

    // Add a starter Thai Text Layer & Highlight on Page 1 so user immediately sees layers in action!
    const firstNewPage = state.pages[state.pages.length - 2];
    if (firstNewPage) {
      addLayer(
        firstNewPage.id,
        {
          type: 'highlight',
          name: 'ไฮไลต์หัวข้อ',
          x: 44,
          y: 173,
          width: 175,
          height: 22,
          fill: '#fde047',
          stroke: 'transparent',
          strokeWidth: 0,
          opacity: 0.45,
          borderRadius: 3,
        },
        false
      );
      addLayer(
        firstNewPage.id,
        {
          type: 'text',
          name: 'ข้อความตัวอย่าง (ภาษาไทย)',
          x: 78,
          y: 356,
          width: 440,
          height: 76,
          text: 'ตัวอย่าง Layer ข้อความภาษาไทย — ดับเบิลคลิกเพื่อแก้ไข!\nสามารถลากย้าย หมุน ปรับฟอนต์ หรือสลับลำดับ Layer ได้',
          fontFamily: 'Sarabun',
          fontSize: 17,
          fontWeight: '700',
          fontStyle: 'normal',
          color: '#312e81',
          bgColor: '#eef2ff',
          align: 'center',
          lineHeight: 1.45,
          padding: 10,
        },
        true
      );
    }

    if (wasEmpty) {
      fitPageToViewport();
    }
    showToast(t('toast.demoOk'), 'success');
  } catch (err) {
    console.error(err);
    showToast(t('toast.demoErr'), 'error');
  }
}

/* ==================== Export Modal (PDF & JPG — All Pages, Selected Split, or Custom Range) ==================== */

let exportScope = 'all';
let exportFormat = 'pdf'; // 'pdf' | 'jpg'
let exportJpgQuality = 0.92;
let exportJpgMulti = 'zip'; // 'zip' | 'separate'
let pendingExportBlob = null;
let pendingExportFilename = '';
let pendingExportUrl = null;

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function clearPendingExportFile() {
  if (pendingExportUrl) {
    URL.revokeObjectURL(pendingExportUrl);
    pendingExportUrl = null;
  }
  pendingExportBlob = null;
  pendingExportFilename = '';
  document.getElementById('export-ready-box')?.classList.add('hidden');
}

function showExportReadyBox(blob, filename) {
  clearPendingExportFile();
  pendingExportBlob = blob;
  pendingExportFilename = filename;
  pendingExportUrl = URL.createObjectURL(blob);

  const box = document.getElementById('export-ready-box');
  const titleEl = document.getElementById('export-ready-title');
  const metaEl = document.getElementById('export-ready-meta');
  const btnShare = document.getElementById('btn-export-native-share');
  const linkDirect = document.getElementById('link-export-direct-download');
  if (!box) return;

  if (titleEl) titleEl.textContent = t('export.readyTitle', { name: filename });
  if (metaEl) {
    metaEl.textContent = t('export.readyMeta', { size: formatFileSize(blob.size) });
  }

  const probeFile = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
  const supportsShare = canShareFile(probeFile);
  if (btnShare) btnShare.classList.toggle('hidden', !supportsShare);
  if (linkDirect) {
    linkDirect.href = pendingExportUrl;
    linkDirect.download = filename;
  }
  box.classList.remove('hidden');
}

async function handleSaveProjectJson() {
  if (state.pages.length === 0) return;
  const stamp = new Date().toISOString().slice(0, 10);
  const filename = `pdf-layer-project-${stamp}.pdflayer.json`;
  const blob = createProjectJsonBlob();

  if (isAppleTouchDevice()) {
    const res = await shareBlobFile(blob, filename);
    if (res.shared) {
      showToast(t('toast.projectShared'), 'success');
      return;
    }
    if (res.reason === 'cancelled') return;
    // Fallback on iOS if share sheet could not open directly: show ready-to-save box in modal
    const modal = document.getElementById('export-modal');
    modal?.classList.remove('hidden');
    showExportReadyBox(blob, filename);
    showToast(t('toast.projectIosTap'));
    return;
  }

  await downloadBlob(blob, filename);
  showToast(t('toast.projectSaved'), 'success');
}

function parseCustomExportRange(rangeStr, totalPages) {
  const raw = String(rangeStr || '').trim();
  if (!raw) return { indices: [], invalidTokens: [], outOfRange: [], isEmpty: true };

  const seen = new Set();
  const indices = [];
  const invalidTokens = [];
  const outOfRange = [];

  const parts = raw.split(',');
  for (const part of parts) {
    const token = part.trim();
    if (!token) continue;
    const rangeMatch = token.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const a = parseInt(rangeMatch[1], 10);
      const b = parseInt(rangeMatch[2], 10);
      if (a < 1 || b < 1 || a > totalPages || b > totalPages) {
        outOfRange.push(token);
      }
      const step = a <= b ? 1 : -1;
      for (let n = a; step > 0 ? n <= b : n >= b; n += step) {
        if (n >= 1 && n <= totalPages && !seen.has(n - 1)) {
          seen.add(n - 1);
          indices.push(n - 1);
        }
      }
    } else if (/^\d+$/.test(token)) {
      const n = parseInt(token, 10);
      if (n < 1 || n > totalPages) {
        outOfRange.push(token);
      } else if (!seen.has(n - 1)) {
        seen.add(n - 1);
        indices.push(n - 1);
      }
    } else {
      invalidTokens.push(token);
    }
  }
  return { indices, invalidTokens, outOfRange, isEmpty: false };
}

function resolveExportTargetPages() {
  if (exportScope === 'selected') {
    const selPages = state.pages.filter((p) => state.selectedPageIds.includes(p.id));
    return { pages: selPages, valid: selPages.length > 0, hint: '', isError: false };
  }
  if (exportScope === 'custom') {
    const inputEl = document.getElementById('export-custom-range');
    const parsed = parseCustomExportRange(inputEl?.value || '', state.pages.length);
    if (parsed.isEmpty) {
      return {
        pages: [],
        valid: false,
        hint: t('export.customRangeEmpty', { total: state.pages.length, max: Math.min(5, state.pages.length) }),
        isError: false,
      };
    }
    if (parsed.invalidTokens.length > 0) {
      return {
        pages: [],
        valid: false,
        hint: t('export.customRangeInvalid', { tokens: parsed.invalidTokens.join(', ') }),
        isError: true,
      };
    }
    if (parsed.outOfRange.length > 0) {
      return {
        pages: [],
        valid: false,
        hint: t('export.customRangeOutOfBounds', { total: state.pages.length, tokens: parsed.outOfRange.join(', ') }),
        isError: true,
      };
    }
    const pages = parsed.indices.map((i) => state.pages[i]).filter(Boolean);
    const previewNums = parsed.indices.map((i) => i + 1);
    const previewText =
      previewNums.length <= 12
        ? previewNums.join(', ')
        : `${previewNums.slice(0, 10).join(', ')}${t('export.customRangeMore', { n: previewNums.length - 10 })}`;
    return {
      pages,
      valid: pages.length > 0,
      hint: t('export.customRangePreview', { n: pages.length, preview: previewText }),
      isError: false,
    };
  }
  return { pages: state.pages, valid: state.pages.length > 0, hint: '', isError: false };
}

function syncExportFilenameExtension() {
  const filenameInput = document.getElementById('export-filename');
  if (!filenameInput) return;
  const cur = (filenameInput.value || '').trim();
  const base = cur.replace(/\.(pdf|jpe?g|zip)$/i, '') || (exportScope === 'selected' ? 'extracted-pages' : 'merged-document');
  if (exportFormat === 'jpg') {
    const resolved = resolveExportTargetPages();
    const isMultiZip = resolved.pages.length > 1 && exportJpgMulti === 'zip';
    filenameInput.value = isMultiZip ? `${base}.zip` : `${base}.jpg`;
  } else {
    filenameInput.value = `${base}.pdf`;
  }
}

function updateExportModalSummary() {
  const summary = document.getElementById('export-summary');
  const btnAll = document.getElementById('btn-export-scope-all');
  const btnSel = document.getElementById('btn-export-scope-selected');
  const btnCustom = document.getElementById('btn-export-scope-custom');
  const customField = document.getElementById('export-custom-range-field');
  const customHint = document.getElementById('export-custom-range-hint');
  const btnConfirm = document.getElementById('btn-confirm-export');
  const dpiLabel = document.getElementById('export-dpi-label');
  const dpi3Desc = document.getElementById('export-dpi3-desc');
  const jpgOpts = document.getElementById('export-jpg-options');
  const jpgMultiWrap = document.getElementById('export-jpg-multi-wrap');
  if (!summary) return;

  const isJpg = exportFormat === 'jpg';
  document.getElementById('btn-export-fmt-pdf')?.classList.toggle('active', !isJpg);
  document.getElementById('btn-export-fmt-jpg')?.classList.toggle('active', isJpg);
  if (dpiLabel) dpiLabel.textContent = isJpg ? t('export.dpiLabelJpg') : t('export.dpiLabelPdf');
  if (dpi3Desc) dpi3Desc.textContent = isJpg ? t('export.dpi3DescJpg') : t('export.dpi3DescPdf');
  if (jpgOpts) jpgOpts.classList.toggle('hidden', !isJpg);

  const selPages = state.pages.filter((p) => state.selectedPageIds.includes(p.id));
  if (btnAll) {
    btnAll.textContent = t('export.scopeAll', { n: state.pages.length });
    btnAll.classList.toggle('active', exportScope === 'all');
  }
  if (btnSel) {
    btnSel.textContent = t('export.scopeSelected', { n: selPages.length });
    btnSel.disabled = selPages.length === 0;
    btnSel.classList.toggle('active', exportScope === 'selected');
  }
  if (btnCustom) {
    btnCustom.classList.toggle('active', exportScope === 'custom');
  }
  if (customField) {
    customField.classList.toggle('hidden', exportScope !== 'custom');
  }

  const resolved = resolveExportTargetPages();
  if (customHint && exportScope === 'custom') {
    customHint.textContent = resolved.hint;
    customHint.classList.toggle('is-error', resolved.isError);
  }
  if (jpgMultiWrap) {
    jpgMultiWrap.classList.toggle('hidden', !isJpg || resolved.pages.length <= 1);
  }
  document.getElementById('btn-export-jpg-zip')?.classList.toggle('active', exportJpgMulti === 'zip');
  document.getElementById('btn-export-jpg-sep')?.classList.toggle('active', exportJpgMulti === 'separate');

  if (btnConfirm) {
    btnConfirm.disabled = !resolved.valid;
    if (!isJpg) {
      btnConfirm.textContent = t('export.downloadPdf');
    } else if (resolved.pages.length > 1 && exportJpgMulti === 'zip') {
      btnConfirm.textContent = t('export.downloadZip');
    } else {
      btnConfirm.textContent = t('export.downloadJpg');
    }
  }

  if (!resolved.valid) {
    summary.textContent = exportScope === 'custom'
      ? t('export.summaryInvalidCustom')
      : t('export.summaryNoPages');
    return;
  }

  const targetPages = resolved.pages;
  const totalLayers = targetPages.reduce((sum, p) => sum + p.layers.filter((l) => l.visible !== false).length, 0);
  const srcCount = new Set(targetPages.map((p) => p.sourceId).filter(Boolean)).size;
  const dpiScale = parseInt(document.querySelector('input[name="export-dpi"]:checked')?.value || '3', 10);
  const qualPct = Math.round(exportJpgQuality * 100);

  if (!isJpg) {
    summary.textContent = t('export.summaryPdf', {
      pages: targetPages.length,
      sources: srcCount,
      layers: totalLayers,
    });
  } else if (targetPages.length === 1) {
    summary.textContent = t('export.summaryJpgSingle', {
      scale: dpiScale,
      quality: qualPct,
      layers: totalLayers,
    });
  } else if (exportJpgMulti === 'zip') {
    summary.textContent = t('export.summaryJpgMultiZip', {
      pages: targetPages.length,
      scale: dpiScale,
      quality: qualPct,
    });
  } else {
    summary.textContent = t('export.summaryJpgMultiSep', {
      pages: targetPages.length,
      scale: dpiScale,
      quality: qualPct,
    });
  }
}

function openExportModal(initialScope = 'all', initialFormat = null) {
  if (state.pages.length === 0) return;
  const modal = document.getElementById('export-modal');
  const filenameInput = document.getElementById('export-filename');
  const customInput = document.getElementById('export-custom-range');
  const progressWrap = document.getElementById('export-progress-wrap');

  exportScope = initialScope === 'selected' && state.selectedPageIds.length > 0 ? 'selected' : 'all';
  if (initialFormat === 'pdf' || initialFormat === 'jpg') {
    exportFormat = initialFormat;
  }
  if (filenameInput) {
    filenameInput.value = exportScope === 'selected' ? 'extracted-pages.pdf' : 'merged-document.pdf';
  }
  if (customInput && !customInput.value.trim()) {
    customInput.placeholder = t('export.customRangePlaceholder');
  }
  progressWrap.classList.add('hidden');
  clearPendingExportFile();
  syncExportFilenameExtension();
  updateExportModalSummary();
  modal.classList.remove('hidden');
}

function closeExportModal() {
  clearPendingExportFile();
  document.getElementById('export-modal').classList.add('hidden');
}

async function runExportDocument() {
  const filenameInput = document.getElementById('export-filename');
  const dpiRadio = document.querySelector('input[name="export-dpi"]:checked');
  const progressWrap = document.getElementById('export-progress-wrap');
  const progressFill = document.getElementById('export-progress-fill');
  const progressText = document.getElementById('export-progress-text');
  const btnConfirm = document.getElementById('btn-confirm-export');

  const resolved = resolveExportTargetPages();
  if (!resolved.valid || resolved.pages.length === 0) {
    showToast(t('toast.exportInvalidRange'), 'error');
    return;
  }

  const dpiScale = parseInt(dpiRadio?.value || '3', 10);
  const pageIds = exportScope === 'all' ? null : resolved.pages.map((p) => p.id);

  btnConfirm.disabled = true;
  clearPendingExportFile();
  progressWrap.classList.remove('hidden');
  progressFill.style.width = '5%';
  progressText.textContent = t('export.preparing');

  try {
    if (exportFormat === 'jpg') {
      const baseName = (filenameInput.value || 'document').trim();
      const res = await exportPagesAsJpg({
        dpiScale,
        quality: exportJpgQuality,
        pageIds,
        bundleZip: exportJpgMulti === 'zip',
        baseName,
        onProgress: (ratio, msg) => {
          progressFill.style.width = `${Math.round(ratio * 100)}%`;
          progressText.textContent = msg;
        },
      });

      if (res.kind === 'single' || res.kind === 'zip') {
        if (isAppleTouchDevice()) {
          showExportReadyBox(res.blob, res.filename);
          btnConfirm.disabled = false;
          showToast(t('toast.exportReadyIos', { name: res.filename }), 'success');
        } else {
          await downloadBlob(res.blob, res.filename);
          showToast(t('toast.exportOk', { name: res.filename }), 'success');
          setTimeout(closeExportModal, 450);
        }
      } else if (res.kind === 'multiple') {
        for (let i = 0; i < res.files.length; i++) {
          await downloadBlob(res.files[i].blob, res.files[i].filename);
          if (i < res.files.length - 1) {
            await new Promise((r) => setTimeout(r, 160));
          }
        }
        showToast(t('toast.exportMultiJpgOk', { n: res.count }), 'success');
        setTimeout(closeExportModal, 450);
      }
      return;
    }

    // PDF Export
    let filename = (filenameInput.value || 'merged-document.pdf').trim();
    if (!filename.toLowerCase().endsWith('.pdf')) filename += '.pdf';

    const outBytes = await exportMergedPdf({
      dpiScale,
      pageIds,
      onProgress: (ratio, msg) => {
        progressFill.style.width = `${Math.round(ratio * 100)}%`;
        progressText.textContent = msg;
      },
    });

    const blob = new Blob([outBytes], { type: 'application/pdf' });
    if (isAppleTouchDevice()) {
      showExportReadyBox(blob, filename);
      btnConfirm.disabled = false;
      showToast(t('toast.exportReadyIos', { name: filename }), 'success');
    } else {
      await downloadBlob(blob, filename);
      showToast(t('toast.exportOk', { name: filename }), 'success');
      setTimeout(closeExportModal, 450);
    }
  } catch (err) {
    console.error(err);
    showToast(t('toast.exportErr', { err: err.message || err }), 'error');
    btnConfirm.disabled = false;
  }
}

/* ==================== Batch Overlay Modal (Page Numbers & Watermark) ==================== */

function parsePageRangeString(rangeStr, totalPages) {
  const indices = new Set();
  const parts = String(rangeStr || '').split(',');
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed.includes('-')) {
      const [aStr, bStr] = trimmed.split('-');
      const a = Math.max(1, parseInt(aStr, 10) || 1);
      const b = Math.min(totalPages, parseInt(bStr, 10) || totalPages);
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) indices.add(i - 1);
    } else {
      const n = parseInt(trimmed, 10);
      if (n >= 1 && n <= totalPages) indices.add(n - 1);
    }
  }
  return Array.from(indices).sort((a, b) => a - b);
}

function initBatchOverlayModal() {
  const modal = document.getElementById('batch-overlay-modal');
  const btnOpen = document.getElementById('btn-batch-overlay');
  const btnClose = document.getElementById('btn-close-batch-modal');
  const btnCancel = document.getElementById('btn-cancel-batch');
  const btnApply = document.getElementById('btn-apply-batch');
  const scopeSel = document.getElementById('batch-scope');
  const rangeWrap = document.getElementById('batch-range-wrap');
  const rangeInp = document.getElementById('batch-range');
  const wmOp = document.getElementById('wm-opacity');
  const wmOpVal = document.getElementById('wm-opacity-val');

  let activeTab = 'pagenum';

  modal.querySelectorAll('[data-batch-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = btn.dataset.batchTab;
      modal.querySelectorAll('[data-batch-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      document.getElementById('batch-pane-pagenum').classList.toggle('hidden', activeTab !== 'pagenum');
      document.getElementById('batch-pane-watermark').classList.toggle('hidden', activeTab !== 'watermark');
    });
  });

  scopeSel?.addEventListener('change', () => {
    const isCustom = scopeSel.value === 'custom';
    rangeInp.disabled = !isCustom;
    rangeWrap.style.opacity = isCustom ? '1' : '0.45';
  });

  wmOp?.addEventListener('input', () => {
    wmOpVal.textContent = `${wmOp.value}%`;
  });

  const close = () => modal.classList.add('hidden');
  btnOpen?.addEventListener('click', () => {
    if (state.pages.length === 0) return;
    rangeInp.placeholder = `1-${state.pages.length}`;
    modal.classList.remove('hidden');
  });
  btnClose?.addEventListener('click', close);
  btnCancel?.addEventListener('click', close);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

  btnApply?.addEventListener('click', () => {
    let targetPageIds;
    if (scopeSel.value === 'selected' && state.selectedPageIds.length > 0) {
      targetPageIds = [...state.selectedPageIds];
    } else if (scopeSel.value === 'custom') {
      const idxs = parsePageRangeString(rangeInp.value, state.pages.length);
      targetPageIds = idxs.map((i) => state.pages[i]?.id).filter(Boolean);
    } else {
      targetPageIds = state.pages.map((p) => p.id);
    }

    if (!targetPageIds.length) {
      showToast(t('toast.batchNoPages'), 'error');
      return;
    }

    if (activeTab === 'pagenum') {
      const fmt = document.getElementById('pn-format').value;
      const startNum = parseInt(document.getElementById('pn-start').value, 10) || 1;
      const pos = document.getElementById('pn-position').value;
      const fontSize = Math.max(8, parseInt(document.getElementById('pn-size').value, 10) || 12);
      const color = document.getElementById('pn-color').value || '#475569';

      const added = addBatchLayersToPages(targetPageIds, (page, _docIdx, seqIdx, targetLen) => {
        const { width: pageW, height: pageH } = getEffectivePageSize(page);
        const boxW = 140;
        const boxH = Math.max(26, fontSize * 2);
        const margin = 24;
        const n = startNum + seqIdx;
        const total = startNum + targetLen - 1;
        const text = fmt.replace('{n}', String(n)).replace('{total}', String(total));

        let x = pageW - boxW - margin;
        let align = 'right';
        if (pos.endsWith('left')) { x = margin; align = 'left'; }
        else if (pos.endsWith('center')) { x = (pageW - boxW) / 2; align = 'center'; }

        const y = pos.startsWith('top') ? margin : pageH - boxH - margin;
        return {
          type: 'text',
          name: `Page # (${n})`,
          x,
          y,
          width: boxW,
          height: boxH,
          text,
          fontFamily: 'Sarabun',
          fontSize,
          fontWeight: '600',
          fontStyle: 'normal',
          color,
          bgColor: 'transparent',
          align,
          vAlign: 'middle',
          lineHeight: 1.2,
          padding: 4,
        };
      });
      showToast(t('toast.batchPageNumOk', { n: added }), 'success');
    } else {
      const wmText = (document.getElementById('wm-text').value || '').trim();
      if (!wmText) {
        showToast(t('toast.batchNoWmText'), 'error');
        return;
      }
      const fontSize = Math.max(12, parseInt(document.getElementById('wm-size').value, 10) || 56);
      const angle = parseFloat(document.getElementById('wm-angle').value) || 0;
      const color = document.getElementById('wm-color').value || '#64748b';
      const opacity = (parseInt(wmOp.value, 10) || 20) / 100;

      const added = addBatchLayersToPages(targetPageIds, (page) => {
        const { width: pageW, height: pageH } = getEffectivePageSize(page);
        const lineHeight = 1.25;
        const padding = 8;
        const maxBoxW = Math.max(240, Math.round(pageW * 0.92));
        const probe = measureTextBoxMetrics(wmText, {
          fontFamily: 'Sarabun',
          fontSize,
          fontWeight: '700',
          fontStyle: 'normal',
          lineHeight,
          padding,
          maxWidth: maxBoxW,
        });
        const boxW = Math.min(maxBoxW, Math.max(220, Math.ceil(probe.maxLineWidth)));
        const finalMetrics = measureTextBoxMetrics(wmText, {
          fontFamily: 'Sarabun',
          fontSize,
          fontWeight: '700',
          fontStyle: 'normal',
          lineHeight,
          padding,
          maxWidth: boxW,
        });
        const boxH = Math.max(80, finalMetrics.neededHeight);
        return {
          type: 'text',
          name: `Watermark (${wmText.replace(/\s+/g, ' ').slice(0, 14)})`,
          x: (pageW - boxW) / 2,
          y: (pageH - boxH) / 2,
          width: boxW,
          height: boxH,
          rotation: ((angle % 360) + 360) % 360,
          opacity,
          text: wmText,
          fontFamily: 'Sarabun',
          fontSize,
          fontWeight: '700',
          fontStyle: 'normal',
          color,
          bgColor: 'transparent',
          align: 'center',
          vAlign: 'middle',
          lineHeight,
          padding,
        };
      });
      showToast(t('toast.batchWatermarkOk', { n: added }), 'success');
    }
    close();
  });
}

/* ==================== Wire All UI Controls ==================== */

function initBindings() {
  const inputPdf = document.getElementById('input-pdf-file');
  const inputJpg = document.getElementById('input-jpg-file');
  const inputImage = document.getElementById('input-image-file');
  const inputReplaceImage = document.getElementById('input-replace-image');
  const inputProject = document.getElementById('input-project-file');

  // Language switcher buttons (Topbar + More Actions Sheet)
  document.querySelectorAll('[data-lang-option]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.langOption;
      if (!next || next === getLang()) return;
      setLang(next);
      showToast(t('toast.langSwitched'), 'info');
    });
  });

  // PDF Import change handler (buttons are native <label for="input-pdf-file">)
  inputPdf.addEventListener('change', async () => {
    const selectedFiles = Array.from(inputPdf.files || []);
    try {
      if (selectedFiles.length) {
        await handlePdfImport(selectedFiles);
      }
    } finally {
      inputPdf.value = '';
    }
  });

  // JPG Import as Document Page(s)
  inputJpg?.addEventListener('change', async () => {
    const selectedFiles = Array.from(inputJpg.files || []);
    try {
      if (selectedFiles.length) {
        await handleJpgImport(selectedFiles);
      }
    } finally {
      inputJpg.value = '';
    }
  });

  // Also allow Enter/Space on <label role="button"> triggers for keyboard accessibility
  document.querySelectorAll('label[for][role="button"]').forEach((lbl) => {
    lbl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        document.getElementById(lbl.htmlFor)?.click();
      }
    });
  });

  // Page Size Modal (Blank Page / PowerPoint Slide / Custom Size)
  const pageSizeModal = document.getElementById('page-size-modal');
  const presetsGrid = document.getElementById('page-size-presets-grid');
  const customWInp = document.getElementById('custom-page-width');
  const customHInp = document.getElementById('custom-page-height');
  const btnResizeCur = document.getElementById('btn-resize-current-page');
  let activePagePresetId = state.lastPagePresetId || 'a4-portrait';

  const getSelectedPresetLabel = (w, h) => {
    const matched = PAGE_SIZE_PRESETS.find(
      (p) => Math.abs(p.width - w) < 1.5 && Math.abs(p.height - h) < 1.5
    );
    return matched ? getPagePresetLabel(matched) : t('page.blankCustom', { w: Math.round(w), h: Math.round(h) });
  };

  const renderPagePresetsGrid = () => {
    if (!presetsGrid) return;
    presetsGrid.innerHTML = '';
    for (const preset of PAGE_SIZE_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `page-size-card${preset.id === activePagePresetId ? ' active' : ''}`;
      const maxDim = Math.max(preset.width, preset.height);
      const pw = Math.max(10, Math.round((preset.width / maxDim) * 28));
      const ph = Math.max(10, Math.round((preset.height / maxDim) * 28));
      const presetLabel = getPagePresetLabel(preset);
      btn.innerHTML = `
        <span class="page-size-preview">
          <span class="page-size-preview-box" style="width:${pw}px;height:${ph}px"></span>
        </span>
        <span class="page-size-card-meta">
          <strong>${presetLabel}</strong>
          <small>${preset.sub}</small>
        </span>
      `;
      btn.addEventListener('click', () => {
        activePagePresetId = preset.id;
        if (customWInp) customWInp.value = String(Math.round(preset.width * 100) / 100);
        if (customHInp) customHInp.value = String(Math.round(preset.height * 100) / 100);
        renderPagePresetsGrid();
      });
      btn.addEventListener('dblclick', () => {
        activePagePresetId = preset.id;
        state.lastPagePresetId = preset.id;
        addBlankPage(true, { width: preset.width, height: preset.height, label: presetLabel });
        fitPageToViewport();
        closePageSizeModal();
        showToast(t('toast.pageAdded', { label: presetLabel }), 'success');
      });
      presetsGrid.appendChild(btn);
    }
  };

  const openPageSizeModal = () => {
    if (!pageSizeModal) {
      const wasEmpty = state.pages.length === 0;
      addBlankPage(true);
      if (wasEmpty) fitPageToViewport();
      return;
    }
    const preset = PAGE_SIZE_PRESETS.find((p) => p.id === activePagePresetId) || PAGE_SIZE_PRESETS[0];
    if (customWInp) customWInp.value = String(Math.round(preset.width * 100) / 100);
    if (customHInp) customHInp.value = String(Math.round(preset.height * 100) / 100);
    const curPage = getSelectedPage();
    if (btnResizeCur) {
      btnResizeCur.classList.toggle('hidden', !curPage || Boolean(curPage.sourceId));
    }
    renderPagePresetsGrid();
    pageSizeModal.classList.remove('hidden');
  };

  const closePageSizeModal = () => {
    pageSizeModal?.classList.add('hidden');
  };

  window.openPageSizeModalGlobal = openPageSizeModal;

  ['btn-add-blank', 'btn-welcome-blank'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', openPageSizeModal);
  });
  document.getElementById('btn-close-page-size-modal')?.addEventListener('click', closePageSizeModal);
  document.getElementById('btn-cancel-page-size')?.addEventListener('click', closePageSizeModal);
  pageSizeModal?.addEventListener('click', (e) => {
    if (e.target === pageSizeModal) closePageSizeModal();
  });
  [customWInp, customHInp].forEach((inp) => {
    inp?.addEventListener('input', () => {
      activePagePresetId = 'custom';
      presetsGrid?.querySelectorAll('.page-size-card').forEach((c) => c.classList.remove('active'));
    });
  });
  document.getElementById('btn-swap-page-dims')?.addEventListener('click', () => {
    if (!customWInp || !customHInp) return;
    const tmp = customWInp.value;
    customWInp.value = customHInp.value;
    customHInp.value = tmp;
    activePagePresetId = 'custom';
    presetsGrid?.querySelectorAll('.page-size-card').forEach((c) => c.classList.remove('active'));
  });
  document.getElementById('btn-confirm-add-page')?.addEventListener('click', () => {
    const w = Math.max(120, Math.min(4000, parseFloat(customWInp?.value || '595.28') || 595.28));
    const h = Math.max(120, Math.min(4000, parseFloat(customHInp?.value || '841.89') || 841.89));
    const label = getSelectedPresetLabel(w, h);
    state.lastPagePresetId = activePagePresetId;
    addBlankPage(true, { width: w, height: h, label });
    fitPageToViewport();
    closePageSizeModal();
    showToast(t('toast.pageAdded', { label }), 'success');
  });
  btnResizeCur?.addEventListener('click', () => {
    const curPage = getSelectedPage();
    if (!curPage || curPage.sourceId) return;
    const w = Math.max(120, Math.min(4000, parseFloat(customWInp?.value || '595.28') || 595.28));
    const h = Math.max(120, Math.min(4000, parseFloat(customHInp?.value || '841.89') || 841.89));
    const label = getSelectedPresetLabel(w, h);
    resizeBlankPage(curPage.id, w, h, label);
    fitPageToViewport();
    closePageSizeModal();
    showToast(t('toast.pageResized', { label }), 'success');
  });

  // Demo PDF triggers
  ['btn-demo-pdf', 'btn-welcome-demo'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', handleLoadDemo);
  });

  // Undo / Redo
  document.getElementById('btn-undo').addEventListener('click', () => undo());
  document.getElementById('btn-redo').addEventListener('click', () => redo());

  // Zoom controls
  document.getElementById('btn-zoom-in').addEventListener('click', () => setZoom(state.zoom + 0.15));
  document.getElementById('btn-zoom-out').addEventListener('click', () => setZoom(state.zoom - 0.15));
  document.getElementById('btn-zoom-fit').addEventListener('click', () => fitPageToViewport());
  document.getElementById('btn-zoom-100')?.addEventListener('click', () => setZoom(1.0));
  document.getElementById('btn-zoom-fit-btn')?.addEventListener('click', () => fitPageToViewport());

  // Ctrl / Cmd + Wheel & macOS Trackpad Pinch-to-Zoom on viewport
  document.getElementById('canvas-viewport').addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        // Trackpad pinch emits small fractional deltaY; mouse wheel emits larger steps
        const delta = Math.abs(e.deltaY) < 40 ? -e.deltaY * 0.01 : (e.deltaY > 0 ? -0.1 : 0.1);
        setZoom(state.zoom + delta);
      }
    },
    { passive: false }
  );

  // Save / Load Project JSON
  document.getElementById('btn-save-project').addEventListener('click', handleSaveProjectJson);
  document.getElementById('btn-export-save-json')?.addEventListener('click', handleSaveProjectJson);
  document.getElementById('btn-export-native-share')?.addEventListener('click', async () => {
    if (!pendingExportBlob || !pendingExportFilename) return;
    const res = await shareBlobFile(pendingExportBlob, pendingExportFilename);
    if (res.shared) {
      showToast(`บันทึก/แชร์ "${pendingExportFilename}" เรียบร้อยแล้ว!`, 'success');
    } else if (res.reason !== 'cancelled') {
      document.getElementById('link-export-direct-download')?.click();
    }
  });

  /* ==================== Import JSON Modal (File or Text, Replace or Insert Between Pages) ==================== */
  const importJsonModal = document.getElementById('import-json-modal');
  const importJsonTabs = document.getElementById('import-json-tabs');
  const importJsonPaneText = document.getElementById('import-json-pane-text');
  const importJsonPaneFile = document.getElementById('import-json-pane-file');
  const importJsonTextarea = document.getElementById('import-json-textarea');
  const importJsonDropzone = document.getElementById('import-json-file-dropzone');
  const importJsonFileTitle = document.getElementById('import-json-file-title');
  const importJsonFileMeta = document.getElementById('import-json-file-meta');
  const importJsonStatus = document.getElementById('import-json-status');
  const importJsonPlacement = document.getElementById('import-json-placement');
  const importJsonPositionSelect = document.getElementById('import-json-position');
  const importJsonAfterPageWrap = document.getElementById('import-json-after-page-wrap');
  const importJsonAfterPageInput = document.getElementById('import-json-after-page');
  const btnConfirmImportJson = document.getElementById('btn-confirm-import-json');

  let activeImportJsonTab = 'text'; // 'text' | 'file'
  let parsedTextState = { parsed: null, error: null };
  let parsedFileState = { parsed: null, error: null, fileName: '', fileSize: 0 };

  const formatFileSize = (bytes) => {
    if (!Number.isFinite(bytes) || bytes < 1024) return `${bytes || 0} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const getSelectedImportMode = () => {
    if (state.pages.length === 0) return 'replace';
    const checked = document.querySelector('input[name="import-json-mode"]:checked');
    return checked?.value === 'replace' ? 'replace' : 'insert';
  };

  const updateImportJsonPlacementUI = () => {
    const hasPages = state.pages.length > 0;
    importJsonPlacement?.classList.toggle('hidden', !hasPages);
    if (!hasPages) return;

    const total = state.pages.length;
    const selIdx = state.pages.findIndex((p) => p.id === state.selectedPageId);
    const curNum = selIdx >= 0 ? selIdx + 1 : total;

    if (importJsonPositionSelect) {
      const optAfter = importJsonPositionSelect.querySelector('option[value="after-selected"]');
      const optBefore = importJsonPositionSelect.querySelector('option[value="before-selected"]');
      const optEnd = importJsonPositionSelect.querySelector('option[value="end"]');
      if (optAfter) optAfter.textContent = t('importJson.afterSelected', { n: curNum });
      if (optBefore) optBefore.textContent = t('importJson.beforeSelected', { n: curNum });
      if (optEnd) optEnd.textContent = t('importJson.end', { n: total });
    }

    if (importJsonAfterPageInput) {
      importJsonAfterPageInput.max = String(total);
      const curVal = parseInt(importJsonAfterPageInput.value, 10);
      if (!Number.isFinite(curVal) || curVal < 0 || curVal > total) {
        importJsonAfterPageInput.value = String(curNum);
      }
    }

    const mode = getSelectedImportMode();
    const posRow = document.getElementById('import-json-position-row');
    if (posRow) {
      posRow.style.opacity = mode === 'insert' ? '1' : '0.45';
      posRow.style.pointerEvents = mode === 'insert' ? '' : 'none';
    }
    const isAfterPage = importJsonPositionSelect?.value === 'after-page';
    importJsonAfterPageWrap?.classList.toggle('hidden', !isAfterPage);
  };

  const renderImportJsonStatus = () => {
    const cur = activeImportJsonTab === 'file' ? parsedFileState : parsedTextState;
    importJsonStatus?.classList.remove('is-valid', 'is-error');

    if (cur.parsed) {
      const { pageCount, layerCount, sourceCount } = cur.parsed;
      const srcNote = sourceCount > 0 ? t('importJson.srcNote', { n: sourceCount }) : '';
      if (importJsonStatus) {
        importJsonStatus.classList.add('is-valid');
        importJsonStatus.textContent = t('importJson.ready', { pages: pageCount, layers: layerCount, srcNote });
      }
      if (btnConfirmImportJson) {
        btnConfirmImportJson.disabled = false;
        const mode = getSelectedImportMode();
        btnConfirmImportJson.textContent =
          mode === 'insert' && state.pages.length > 0
            ? t('importJson.confirmInsert', { n: pageCount })
            : t('importJson.confirmOpen', { n: pageCount });
      }
    } else if (cur.error) {
      if (importJsonStatus) {
        importJsonStatus.classList.add('is-error');
        importJsonStatus.textContent = `✕ ${cur.error}`;
      }
      if (btnConfirmImportJson) {
        btnConfirmImportJson.disabled = true;
        btnConfirmImportJson.textContent = t('importJson.confirm');
      }
    } else {
      if (importJsonStatus) {
        importJsonStatus.innerHTML = t('importJson.statusDefaultHtml');
      }
      if (btnConfirmImportJson) {
        btnConfirmImportJson.disabled = true;
        btnConfirmImportJson.textContent = t('importJson.confirm');
      }
    }
  };

  const evaluateImportJsonText = () => {
    const raw = importJsonTextarea?.value || '';
    if (!raw.trim()) {
      parsedTextState = { parsed: null, error: null };
    } else {
      try {
        parsedTextState = { parsed: parseProjectJsonText(raw), error: null };
      } catch (err) {
        parsedTextState = { parsed: null, error: err.message || String(err) };
      }
    }
    renderImportJsonStatus();
  };

  const loadImportJsonFileForModal = async (file) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseProjectJsonText(text);
      parsedFileState = { parsed, error: null, fileName: file.name, fileSize: file.size };
      if (importJsonFileTitle) {
        importJsonFileTitle.textContent = `เลือกไฟล์แล้ว: ${file.name}`;
      }
      if (importJsonFileMeta) {
        importJsonFileMeta.textContent = `ขนาด ${formatFileSize(file.size)} • กดปุ่มด้านล่างเพื่อเปลี่ยนไฟล์`;
      }
    } catch (err) {
      parsedFileState = {
        parsed: null,
        error: err.message || String(err),
        fileName: file.name,
        fileSize: file.size,
      };
      if (importJsonFileTitle) {
        importJsonFileTitle.textContent = `ไฟล์: ${file.name}`;
      }
      if (importJsonFileMeta) {
        importJsonFileMeta.textContent = `ขนาด ${formatFileSize(file.size)} • ไม่สามารถอ่านโปรเจกต์จากไฟล์นี้ได้`;
      }
    }
    renderImportJsonStatus();
  };

  const switchImportJsonTab = (tab) => {
    activeImportJsonTab = tab === 'file' ? 'file' : 'text';
    importJsonTabs?.querySelectorAll('[data-import-tab]').forEach((btn) => {
      const active = btn.dataset.importTab === activeImportJsonTab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    importJsonPaneText?.classList.toggle('hidden', activeImportJsonTab !== 'text');
    importJsonPaneFile?.classList.toggle('hidden', activeImportJsonTab !== 'file');
    renderImportJsonStatus();
  };

  const openImportJsonModal = async ({ tab = 'text', preloadedFile = null, preloadedText = '' } = {}) => {
    if (!importJsonModal) return;

    // Reset transient file selection unless a file was explicitly preloaded (e.g. via drag-drop)
    parsedFileState = { parsed: null, error: null, fileName: '', fileSize: 0 };
    if (importJsonFileTitle) {
      importJsonFileTitle.innerHTML = 'ลากไฟล์ <code>.pdflayer.json</code> หรือ <code>.json</code> มาวางที่นี่';
    }
    if (importJsonFileMeta) {
      importJsonFileMeta.textContent = 'หรือกดปุ่มด้านล่างเพื่อเลือกไฟล์จากเครื่องของคุณ';
    }

    if (preloadedText && importJsonTextarea) {
      importJsonTextarea.value = preloadedText;
    } else if (!preloadedFile && importJsonTextarea) {
      importJsonTextarea.value = '';
    }
    parsedTextState = { parsed: null, error: null };

    // Default placement: Insert after current page when working on an existing document
    const insertRadio = document.querySelector('input[name="import-json-mode"][value="insert"]');
    const replaceRadio = document.querySelector('input[name="import-json-mode"][value="replace"]');
    if (state.pages.length > 0 && insertRadio) {
      insertRadio.checked = true;
      if (importJsonPositionSelect) importJsonPositionSelect.value = 'after-selected';
    } else if (replaceRadio) {
      replaceRadio.checked = true;
    }

    updateImportJsonPlacementUI();
    switchImportJsonTab(preloadedFile ? 'file' : tab);
    importJsonModal.classList.remove('hidden');

    if (preloadedFile) {
      await loadImportJsonFileForModal(preloadedFile);
    } else if (preloadedText) {
      evaluateImportJsonText();
    } else if (activeImportJsonTab === 'text') {
      setTimeout(() => importJsonTextarea?.focus(), 30);
    }
  };

  const closeImportJsonModal = () => {
    importJsonModal?.classList.add('hidden');
  };

  window.openImportJsonModalGlobal = openImportJsonModal;

  ['btn-load-project', 'btn-welcome-import-json', 'btn-sidebar-import-json'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', () => {
      openImportJsonModal({ tab: 'text' });
    });
  });

  importJsonTabs?.querySelectorAll('[data-import-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchImportJsonTab(btn.dataset.importTab));
  });

  importJsonTextarea?.addEventListener('input', evaluateImportJsonText);

  document.getElementById('btn-import-paste-clipboard')?.addEventListener('click', async () => {
    try {
      if (!navigator.clipboard || !navigator.clipboard.readText) {
        showToast('เบราว์เซอร์นี้ไม่รองรับการอ่านคลิปบอร์ดอัตโนมัติ กรุณากด Ctrl+V ในช่องข้อความ', 'info');
        importJsonTextarea?.focus();
        return;
      }
      const clipText = await navigator.clipboard.readText();
      if (!clipText || !clipText.trim()) {
        showToast('ไม่พบข้อความในคลิปบอร์ด', 'info');
        return;
      }
      if (importJsonTextarea) {
        importJsonTextarea.value = clipText;
        evaluateImportJsonText();
      }
    } catch (err) {
      console.warn('Clipboard read blocked:', err);
      showToast('ไม่สามารถอ่านคลิปบอร์ดได้ กรุณากด Ctrl+V วางลงในช่องข้อความโดยตรง', 'info');
      importJsonTextarea?.focus();
    }
  });

  document.getElementById('btn-import-clear-text')?.addEventListener('click', () => {
    if (importJsonTextarea) {
      importJsonTextarea.value = '';
      evaluateImportJsonText();
      importJsonTextarea.focus();
    }
  });

  // Drag & Drop inside the Import JSON File Dropzone
  if (importJsonDropzone) {
    importJsonDropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.stopPropagation();
      importJsonDropzone.classList.add('drag-over');
    });
    importJsonDropzone.addEventListener('dragleave', () => {
      importJsonDropzone.classList.remove('drag-over');
    });
    importJsonDropzone.addEventListener('drop', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      importJsonDropzone.classList.remove('drag-over');
      const file = Array.from(e.dataTransfer?.files || []).find((f) =>
        f.name.toLowerCase().endsWith('.json') || f.type === 'application/json' || f.type === 'text/plain'
      );
      if (file) {
        await loadImportJsonFileForModal(file);
      } else {
        showToast('กรุณาวางไฟล์ .json หรือ .pdflayer.json', 'error');
      }
    });
  }

  document.querySelectorAll('input[name="import-json-mode"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      updateImportJsonPlacementUI();
      renderImportJsonStatus();
    });
  });

  importJsonPositionSelect?.addEventListener('change', () => {
    updateImportJsonPlacementUI();
  });

  document.getElementById('btn-close-import-json-modal')?.addEventListener('click', closeImportJsonModal);
  document.getElementById('btn-cancel-import-json')?.addEventListener('click', closeImportJsonModal);
  importJsonModal?.addEventListener('click', (e) => {
    if (e.target === importJsonModal) closeImportJsonModal();
  });

  btnConfirmImportJson?.addEventListener('click', () => {
    const cur = activeImportJsonTab === 'file' ? parsedFileState : parsedTextState;
    if (!cur.parsed) return;
    try {
      const mode = getSelectedImportMode();
      const position = importJsonPositionSelect?.value || 'after-selected';
      const afterPageNumber = parseInt(importJsonAfterPageInput?.value || '0', 10);
      const res = importProjectJsonData(cur.parsed.data, { mode, position, afterPageNumber });
      closeImportJsonModal();
      fitPageToViewport();
      if (res.mode === 'insert') {
        showToast(
          t('toast.projectInserted', { added: res.addedCount, pos: res.insertedAtIndex + 1, total: state.pages.length }),
          'success'
        );
      } else {
        showToast(t('toast.projectOpened', { n: res.addedCount }), 'success');
      }
    } catch (err) {
      console.error(err);
      showToast(t('toast.projectErr', { err: err.message || err }), 'error');
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && importJsonModal && !importJsonModal.classList.contains('hidden')) {
      closeImportJsonModal();
    }
  });

  inputProject.addEventListener('change', async () => {
    const file = inputProject.files?.[0];
    if (!file) return;
    try {
      if (importJsonModal && !importJsonModal.classList.contains('hidden')) {
        switchImportJsonTab('file');
        await loadImportJsonFileForModal(file);
      } else if (state.pages.length > 0) {
        await openImportJsonModal({ tab: 'file', preloadedFile: file });
      } else {
        const count = await loadProjectFromFile(file);
        fitPageToViewport();
        showToast(`เปิดโปรเจกต์สำเร็จ (${count} หน้า)`, 'success');
      }
    } catch (err) {
      console.error(err);
      showToast(`เปิดโปรเจกต์ไม่สำเร็จ: ${err.message || err}`, 'error');
    } finally {
      inputProject.value = '';
    }
  });

  // Export Modal (PDF & JPG)
  document.getElementById('btn-export-pdf').addEventListener('click', () => openExportModal('all'));
  document.getElementById('btn-export-fmt-pdf')?.addEventListener('click', () => {
    exportFormat = 'pdf';
    syncExportFilenameExtension();
    updateExportModalSummary();
  });
  document.getElementById('btn-export-fmt-jpg')?.addEventListener('click', () => {
    exportFormat = 'jpg';
    syncExportFilenameExtension();
    updateExportModalSummary();
  });
  document.querySelectorAll('input[name="export-dpi"]').forEach((radio) => {
    radio.addEventListener('change', updateExportModalSummary);
  });
  const jpgQualitySlider = document.getElementById('export-jpg-quality');
  const jpgQualityVal = document.getElementById('export-jpg-quality-val');
  jpgQualitySlider?.addEventListener('input', () => {
    const pct = Math.max(60, Math.min(100, parseInt(jpgQualitySlider.value, 10) || 92));
    exportJpgQuality = pct / 100;
    if (jpgQualityVal) jpgQualityVal.textContent = `${pct}%`;
    updateExportModalSummary();
  });
  document.getElementById('btn-export-jpg-zip')?.addEventListener('click', () => {
    exportJpgMulti = 'zip';
    syncExportFilenameExtension();
    updateExportModalSummary();
  });
  document.getElementById('btn-export-jpg-sep')?.addEventListener('click', () => {
    exportJpgMulti = 'separate';
    syncExportFilenameExtension();
    updateExportModalSummary();
  });
  document.getElementById('btn-export-scope-all')?.addEventListener('click', () => {
    exportScope = 'all';
    document.getElementById('export-filename').value = 'merged-document.pdf';
    syncExportFilenameExtension();
    updateExportModalSummary();
  });
  document.getElementById('btn-export-scope-selected')?.addEventListener('click', () => {
    exportScope = 'selected';
    document.getElementById('export-filename').value = 'extracted-pages.pdf';
    syncExportFilenameExtension();
    updateExportModalSummary();
  });
  document.getElementById('btn-export-scope-custom')?.addEventListener('click', () => {
    exportScope = 'custom';
    document.getElementById('export-filename').value = 'extracted-pages.pdf';
    const customInput = document.getElementById('export-custom-range');
    if (customInput && !customInput.value.trim() && state.pages.length > 0) {
      customInput.value = state.pages.length === 1 ? '1' : `1-${state.pages.length}`;
    }
    syncExportFilenameExtension();
    updateExportModalSummary();
    customInput?.focus();
    customInput?.select();
  });
  document.getElementById('export-custom-range')?.addEventListener('input', () => {
    syncExportFilenameExtension();
    updateExportModalSummary();
  });
  document.getElementById('btn-close-export-modal').addEventListener('click', closeExportModal);
  document.getElementById('btn-cancel-export').addEventListener('click', closeExportModal);
  document.getElementById('btn-confirm-export').addEventListener('click', runExportDocument);
  document.getElementById('export-modal').addEventListener('click', (e) => {
    if (e.target.id === 'export-modal') closeExportModal();
  });

  // Toolstrip direct buttons & body-mounted popovers (prevents iOS Safari overflow-x clipping in portrait)
  const shapesPopover = document.getElementById('shapes-popover');
  const linesPopover = document.getElementById('lines-popover');
  const btnShapeMenu = document.getElementById('btn-shape-menu');
  const btnLineMenu = document.getElementById('btn-line-menu');

  const closePopovers = () => {
    shapesPopover?.classList.add('hidden');
    linesPopover?.classList.add('hidden');
    btnShapeMenu?.setAttribute('aria-expanded', 'false');
    btnLineMenu?.setAttribute('aria-expanded', 'false');
  };

  // Position fixed body-root popovers relative to trigger button on ALL viewports (Desktop, iPad, iPhone Portrait/Landscape)
  const positionToolPopover = (triggerBtn, popoverEl) => {
    if (!triggerBtn || !popoverEl) return;
    const rect = triggerBtn.getBoundingClientRect();
    const vv = window.visualViewport;
    const vvLeft = vv ? vv.offsetLeft : 0;
    const vvTop = vv ? vv.offsetTop : 0;
    const vpW = vv ? vv.width : window.innerWidth;
    const vpH = vv ? vv.height : window.innerHeight;
    const vvScale = vv && vv.scale > 1.005 ? vv.scale : 1;
    const invScale = 1 / vvScale;

    const rawPopW = popoverEl.offsetWidth || 244;
    const rawPopH = popoverEl.offsetHeight || 220;
    const popW = Math.min(rawPopW * invScale, vpW - 24 * invScale);
    const popH = rawPopH * invScale;
    const pad = 12 * invScale;
    const gap = 8 * invScale;

    const leftPx = Math.max(
      vvLeft + pad,
      Math.min(vvLeft + vpW - pad - popW, rect.left + rect.width / 2 - popW / 2)
    );

    popoverEl.style.left = `${Math.round(leftPx)}px`;
    popoverEl.style.transformOrigin = '0 0';
    popoverEl.style.transform = vvScale > 1.005 ? `scale(${invScale.toFixed(4)})` : 'none';

    const openUpward = vpW * vvScale < 768 || rect.bottom + popH + 16 * invScale > vvTop + vpH;
    if (openUpward) {
      const topPx = Math.max(vvTop + pad, rect.top - popH - gap);
      popoverEl.style.top = `${Math.round(topPx)}px`;
      popoverEl.style.bottom = 'auto';
    } else {
      const topPx = Math.min(vvTop + vpH - popH - pad, rect.bottom + gap);
      popoverEl.style.top = `${Math.round(Math.max(vvTop + pad, topPx))}px`;
      popoverEl.style.bottom = 'auto';
    }
  };

  document.querySelector('.toolstrip')?.addEventListener('scroll', closePopovers, { passive: true });
  window.addEventListener('resize', closePopovers);
  window.addEventListener('orientationchange', closePopovers);

  const ensureAtLeastOnePage = () => {
    if (state.pages.length === 0) {
      addBlankPage(false);
      fitPageToViewport();
    }
  };

  document.querySelectorAll('.tool-btn[data-tool]').forEach((btn) => {
    btn.addEventListener('click', () => {
      closePopovers();
      const tool = btn.dataset.tool;
      if (tool === 'image') {
        inputImage.click();
        return;
      }
      if (tool !== 'select') ensureAtLeastOnePage();
      setActiveTool(tool);
    });
  });

  // Shapes split button: Left = use active shape immediately, Right caret = choose shape
  document.getElementById('btn-shape-use')?.addEventListener('click', (e) => {
    e.stopPropagation();
    closePopovers();
    ensureAtLeastOnePage();
    setActiveTool(state.activeShapeTool || 'rect');
  });

  btnShapeMenu?.addEventListener('click', (e) => {
    e.stopPropagation();
    const trigger = document.getElementById('shapes-dropdown') || e.currentTarget;
    const wasHidden = shapesPopover.classList.contains('hidden');
    closePopovers();
    if (wasHidden) {
      shapesPopover.classList.remove('hidden');
      btnShapeMenu.setAttribute('aria-expanded', 'true');
      positionToolPopover(trigger, shapesPopover);
    }
  });

  document.querySelectorAll('.shape-option[data-tool]').forEach((opt) => {
    opt.addEventListener('click', (e) => {
      e.stopPropagation();
      ensureAtLeastOnePage();
      setActiveTool(opt.dataset.tool);
      closePopovers();
    });
  });

  // Lines / Arrows split button: Left = use active line immediately, Right caret = choose type
  document.getElementById('btn-line-use')?.addEventListener('click', (e) => {
    e.stopPropagation();
    closePopovers();
    ensureAtLeastOnePage();
    setActiveTool(state.activeLineTool || 'curvedArrow');
  });

  btnLineMenu?.addEventListener('click', (e) => {
    e.stopPropagation();
    const trigger = document.getElementById('lines-dropdown') || e.currentTarget;
    const wasHidden = linesPopover.classList.contains('hidden');
    closePopovers();
    if (wasHidden) {
      linesPopover.classList.remove('hidden');
      btnLineMenu.setAttribute('aria-expanded', 'true');
      positionToolPopover(trigger, linesPopover);
    }
  });

  document.querySelectorAll('.line-option[data-tool]').forEach((opt) => {
    opt.addEventListener('click', (e) => {
      e.stopPropagation();
      ensureAtLeastOnePage();
      setActiveTool(opt.dataset.tool);
      closePopovers();
    });
  });

  window.addEventListener('click', (e) => {
    if (!e.target.closest('.tool-dropdown') && !e.target.closest('.tool-popover')) {
      closePopovers();
    }
  });

  // Multi-page action bar buttons
  document.getElementById('btn-multi-export')?.addEventListener('click', () => {
    if (state.selectedPageIds.length) openExportModal('selected');
  });
  document.getElementById('btn-multi-rotate')?.addEventListener('click', () => {
    if (state.selectedPageIds.length) {
      rotatePages(state.selectedPageIds, 90);
      showToast(t('toast.pagesRotated', { n: state.selectedPageIds.length }));
    }
  });
  document.getElementById('btn-multi-delete')?.addEventListener('click', () => {
    if (state.selectedPageIds.length) {
      const count = state.selectedPageIds.length;
      deletePages(state.selectedPageIds);
      showToast(t('toast.pagesDeleted', { n: count }));
    }
  });
  document.getElementById('btn-multi-clear')?.addEventListener('click', () => {
    clearMultiPageSelection();
  });

  // Quick highlight options (shape/pen mode + color + eyedropper + tip size)
  const hlColor = document.getElementById('quick-hl-color');
  const hlWidth = document.getElementById('quick-hl-width');
  const hlWidthVal = document.getElementById('quick-hl-width-val');
  document.getElementById('btn-hl-mode-shape')?.addEventListener('click', () => setHighlightMode('shape'));
  document.getElementById('btn-hl-mode-pen')?.addEventListener('click', () => setHighlightMode('pen'));
  hlColor?.addEventListener('input', () => {
    state.highlightSettings.color = hlColor.value;
    notify('tool');
  });
  document.getElementById('btn-quick-hl-eyedropper')?.addEventListener('click', (e) => {
    e.preventDefault();
    startEyedropper({
      triggerBtn: e.currentTarget,
      onPick: (hex) => {
        if (hlColor) hlColor.value = hex;
        state.highlightSettings.color = hex;
        notify('tool');
        showToast(`ดูดสีไฮไลต์ ${hex} แล้ว`);
      },
    });
  });
  hlWidth?.addEventListener('input', () => {
    state.highlightSettings.strokeWidth = parseInt(hlWidth.value, 10) || 18;
    if (hlWidthVal) hlWidthVal.textContent = `${state.highlightSettings.strokeWidth}px`;
  });

  // Quick eraser options (whole stroke vs partial + brush size)
  const eraserSize = document.getElementById('quick-eraser-size');
  const eraserSizeVal = document.getElementById('quick-eraser-size-val');
  document.getElementById('btn-eraser-mode-stroke')?.addEventListener('click', () => setEraserMode('stroke'));
  document.getElementById('btn-eraser-mode-partial')?.addEventListener('click', () => setEraserMode('partial'));
  eraserSize?.addEventListener('input', () => {
    state.eraserSettings.size = parseInt(eraserSize.value, 10) || 16;
    if (eraserSizeVal) eraserSizeVal.textContent = `${state.eraserSettings.size}px`;
  });

  // Quick draw options + eyedropper
  const drawColor = document.getElementById('quick-draw-color');
  const drawWidth = document.getElementById('quick-draw-width');
  const drawWidthVal = document.getElementById('quick-draw-width-val');
  drawColor.addEventListener('input', () => {
    state.drawSettings.color = drawColor.value;
    notify('tool');
  });
  document.getElementById('btn-quick-draw-eyedropper')?.addEventListener('click', (e) => {
    e.preventDefault();
    startEyedropper({
      triggerBtn: e.currentTarget,
      onPick: (hex) => {
        drawColor.value = hex;
        state.drawSettings.color = hex;
        notify('tool');
        showToast(`ดูดสี ${hex} แล้ว`);
      },
    });
  });
  drawWidth.addEventListener('input', () => {
    state.drawSettings.strokeWidth = parseInt(drawWidth.value, 10) || 3;
    drawWidthVal.textContent = `${state.drawSettings.strokeWidth}px`;
  });

  // Quick Color Preset Swatches (Highlight, Draw/Pen, Text/Shapes/Lines)
  const applyQuickGeneralColor = (hex) => {
    if (state.activeTool === 'text') {
      state.toolColors.text = hex;
    } else if (LINE_TYPES.includes(state.activeTool)) {
      state.toolColors.line = hex;
    } else {
      state.toolColors.shapeStroke = hex;
    }
    notify('tool');
  };

  document.querySelectorAll('.quick-color-presets .quick-swatch').forEach((swatch) => {
    swatch.addEventListener('click', () => {
      const hex = swatch.dataset.color;
      const target = swatch.closest('.quick-color-presets')?.dataset.presetTarget;
      if (!hex || !target) return;
      if (target === 'highlight') {
        state.highlightSettings.color = hex;
        if (hlColor) hlColor.value = hex;
        notify('tool');
      } else if (target === 'draw') {
        state.drawSettings.color = hex;
        if (drawColor) drawColor.value = hex;
        notify('tool');
      } else if (target === 'general') {
        const genInp = document.getElementById('quick-general-color');
        if (genInp) genInp.value = hex;
        applyQuickGeneralColor(hex);
      }
    });
  });

  document.getElementById('quick-general-color')?.addEventListener('input', (e) => {
    applyQuickGeneralColor(e.target.value);
  });

  // Per-Tool Sticky vs Auto-Reset Settings (Toolstrip quick toggle + Full Per-Tool Settings Modal)
  const toolLockModal = document.getElementById('tool-lock-modal');
  const toolLockList = document.getElementById('tool-lock-settings-list');

  const renderToolLockSettingsList = () => {
    if (!toolLockList) return;
    toolLockList.innerHTML = '';
    const groups = ['draw', 'highlight', 'eraser', 'text', 'shape', 'line', 'image'];
    for (const g of groups) {
      const keep = Boolean(state.toolKeepMap[g]);
      const label = getToolKeepLabel(g);
      const row = document.createElement('div');
      row.className = 'tool-lock-row';
      row.innerHTML = `
        <span class="tool-lock-row-label">${label}</span>
        <div class="seg-group" role="group" aria-label="${label}">
          <button type="button" class="seg-btn${keep ? ' active' : ''}" data-lock-group="${g}" data-keep="true">${t('toolLock.keepBtn')}</button>
          <button type="button" class="seg-btn${!keep ? ' active' : ''}" data-lock-group="${g}" data-keep="false">${t('toolLock.resetBtn')}</button>
        </div>
      `;
      row.querySelectorAll('[data-lock-group]').forEach((b) => {
        b.addEventListener('click', () => {
          setToolKeepActive(g, b.dataset.keep === 'true');
          renderToolLockSettingsList();
        });
      });
      toolLockList.appendChild(row);
    }
  };

  const openToolLockModal = () => {
    closePopovers();
    renderToolLockSettingsList();
    toolLockModal?.classList.remove('hidden');
  };
  const closeToolLockModal = () => {
    toolLockModal?.classList.add('hidden');
  };

  document.getElementById('btn-close-tool-lock-modal')?.addEventListener('click', closeToolLockModal);
  document.getElementById('btn-done-tool-lock-modal')?.addEventListener('click', closeToolLockModal);
  toolLockModal?.addEventListener('click', (e) => {
    if (e.target === toolLockModal) closeToolLockModal();
  });
  document.getElementById('btn-reset-tool-lock-defaults')?.addEventListener('click', () => {
    resetToolKeepDefaults();
    renderToolLockSettingsList();
    showToast(t('toast.toolKeepReset'), 'info');
  });

  document.getElementById('btn-tool-lock-mode')?.addEventListener('click', () => {
    const group = getToolKeepGroup(state.activeTool);
    if (!group) {
      openToolLockModal();
      return;
    }
    const nextKeep = !isToolKeepActive(state.activeTool);
    setToolKeepActive(group, nextKeep);
    const label = getToolKeepLabel(group);
    showToast(
      nextKeep ? t('toast.toolKeepOn', { name: label }) : t('toast.toolKeepOff', { name: label }),
      'info'
    );
  });

  document.getElementById('btn-more-tool-lock')?.addEventListener('click', () => {
    document.getElementById('btn-close-more-sheet')?.click();
    openToolLockModal();
  });

  // Image file input
  inputImage.addEventListener('change', async () => {
    const file = inputImage.files?.[0];
    if (file) {
      await addImageFileToCurrentPage(file);
      inputImage.value = '';
    }
  });

  // Replace existing image layer
  inputReplaceImage.addEventListener('change', async () => {
    const file = inputReplaceImage.files?.[0];
    const page = getSelectedPage();
    const layer = getSelectedLayer();
    if (file && page && layer && layer.type === 'image') {
      try {
        const dataUrl = await readFileAsDataUrl(file);
        const { w: natW, h: natH } = await getImageNaturalSize(dataUrl);
        updateLayer(page.id, layer.id, { src: dataUrl, naturalWidth: natW, naturalHeight: natH }, true);
        showToast(t('toast.replaceImgOk'), 'success');
      } catch (err) {
        showToast(t('toast.replaceImgErr'), 'error');
      }
    }
    inputReplaceImage.value = '';
  });

  // Layer header toolbar actions (Copy / Paste / Group / Ungroup / Reorder / Delete)
  document.getElementById('btn-layer-copy')?.addEventListener('click', () => {
    const page = getSelectedPage();
    if (!page) return;
    const count = copySelectedLayers(page.id);
    if (count > 0) showToast(t('toast.copiedLayers', { n: count }));
  });
  document.getElementById('btn-layer-paste')?.addEventListener('click', () => {
    const page = getSelectedPage();
    if (!page) return;
    const pasted = pasteClipboardLayers(page.id);
    if (pasted.length > 0) showToast(t('toast.pastedLayers', { n: pasted.length }), 'success');
  });
  document.getElementById('btn-layer-group')?.addEventListener('click', () => {
    const page = getSelectedPage();
    if (page && groupSelectedLayers(page.id)) {
      showToast(t('toast.grouped'), 'success');
    }
  });
  document.getElementById('btn-layer-ungroup')?.addEventListener('click', () => {
    const page = getSelectedPage();
    if (page && ungroupLayers(page.id)) {
      showToast(t('toast.ungrouped'));
    }
  });
  document.getElementById('btn-layer-up').addEventListener('click', () => {
    const page = getSelectedPage();
    if (page && state.selectedLayerId) moveLayerOrder(page.id, state.selectedLayerId, 'up');
  });
  document.getElementById('btn-layer-down').addEventListener('click', () => {
    const page = getSelectedPage();
    if (page && state.selectedLayerId) moveLayerOrder(page.id, state.selectedLayerId, 'down');
  });
  document.getElementById('btn-layer-del').addEventListener('click', () => {
    const page = getSelectedPage();
    if (page && state.selectedLayerIds.length) {
      const unlockedIds = getSelectedLayers().filter((l) => !l.locked).map((l) => l.id);
      if (unlockedIds.length) deleteLayers(page.id, unlockedIds);
    }
  });

  // Global File Drag & Drop (PDFs, Images, Project JSON)
  const overlay = document.getElementById('global-drop-overlay');
  let dragDepth = 0;

  const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');

  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth += 1;
    overlay.classList.remove('hidden');
  });
  window.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
  });
  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) overlay.classList.add('hidden');
  });
  window.addEventListener('drop', async (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    overlay.classList.add('hidden');

    const files = Array.from(e.dataTransfer.files || []);
    const pdfs = files.filter((f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));
    const imgs = files.filter((f) => f.type.startsWith('image/'));
    const projects = files.filter((f) => f.name.toLowerCase().endsWith('.json'));

    if (projects.length > 0) {
      try {
        if (state.pages.length > 0) {
          await openImportJsonModal({ tab: 'file', preloadedFile: projects[0] });
        } else {
          const count = await loadProjectFromFile(projects[0]);
          fitPageToViewport();
          showToast(`เปิดโปรเจกต์สำเร็จ (${count} หน้า)`, 'success');
        }
      } catch (err) {
        showToast(`เปิดโปรเจกต์ไม่สำเร็จ: ${err.message || err}`, 'error');
      }
      return;
    }

    if (pdfs.length > 0) {
      await handlePdfImport(pdfs);
    }

    const jpgImgs = imgs.filter(
      (f) => f.type === 'image/jpeg' || /\.(jpe?g)$/i.test(f.name || '')
    );
    const otherImgs = imgs.filter((f) => !jpgImgs.includes(f));
    const droppedOnPagesArea = Boolean(
      e.target?.closest?.('#sidebar-left, #page-grid-modal, #empty-stage')
    );

    if (jpgImgs.length > 0 && (state.pages.length === 0 || droppedOnPagesArea)) {
      await handleJpgImport(jpgImgs);
    } else {
      for (const img of jpgImgs) {
        await addImageFileToCurrentPage(img);
      }
    }
    for (const img of otherImgs) {
      await addImageFileToCurrentPage(img);
    }
  });

  // Helper: only treat true text-entry elements as typing contexts (not color/range/checkbox inputs)
  const isTextEditingContext = () => {
    const el = document.activeElement;
    if (!el) return false;
    if (el.isContentEditable) return true;
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'textarea' || tag === 'select') return true;
    if (tag === 'input') {
      const t = (el.type || 'text').toLowerCase();
      return !['checkbox', 'radio', 'range', 'color', 'button', 'submit', 'file'].includes(t);
    }
    return false;
  };

  let lastClipActionAt = 0;
  const markClipAction = () => { lastClipActionAt = Date.now(); };
  const wasJustHandled = () => Date.now() - lastClipActionAt < 80;

  const performCopy = () => {
    const page = getSelectedPage();
    const hasLayerSel = state.selectedLayerIds.length > 0 || Boolean(state.selectedLayerId);
    if (!page || !hasLayerSel) return false;
    const count = copySelectedLayers(page.id);
    if (count > 0) {
      markClipAction();
      showToast(t('toast.copiedLayers', { n: count }));
      return true;
    }
    return false;
  };

  const performCut = () => {
    const page = getSelectedPage();
    const hasLayerSel = state.selectedLayerIds.length > 0 || Boolean(state.selectedLayerId);
    if (!page || !hasLayerSel) return false;
    const unlockedIds = getSelectedLayers().filter((l) => !l.locked).map((l) => l.id);
    const count = copySelectedLayers(page.id);
    if (count > 0 && unlockedIds.length) {
      deleteLayers(page.id, unlockedIds);
      markClipAction();
      showToast(t('toast.cutLayers', { n: count }));
      return true;
    }
    return false;
  };

  const performPaste = () => {
    const page = getSelectedPage();
    if (!page || !state.clipboard || !state.clipboard.layers.length) return false;
    const pasted = pasteClipboardLayers(page.id);
    if (pasted.length > 0) {
      markClipAction();
      showToast(t('toast.pastedLayers', { n: pasted.length }), 'success');
      return true;
    }
    return false;
  };

  // Native Clipboard Events (ensures Ctrl+C / Ctrl+X / Ctrl+V work in embedded webviews & OS Edit menus!)
  document.addEventListener('copy', (e) => {
    if (isTextEditingContext() || wasJustHandled()) return;
    const hasTextSel = Boolean(window.getSelection && window.getSelection().toString());
    if (hasTextSel) return;
    if (performCopy()) {
      e.preventDefault();
    }
  });

  document.addEventListener('cut', (e) => {
    if (isTextEditingContext() || wasJustHandled()) return;
    const hasTextSel = Boolean(window.getSelection && window.getSelection().toString());
    if (hasTextSel) return;
    if (performCut()) {
      e.preventDefault();
    }
  });

  document.addEventListener('paste', async (e) => {
    if (isTextEditingContext() || wasJustHandled()) return;
    // Also support pasting an image directly from OS clipboard (e.g. screenshot)
    const items = Array.from(e.clipboardData?.items || []);
    const imgItem = items.find((it) => it.type && it.type.startsWith('image/'));
    if (imgItem) {
      const file = imgItem.getAsFile();
      if (file) {
        e.preventDefault();
        markClipAction();
        await addImageFileToCurrentPage(file);
        return;
      }
    }
    if (performPaste()) {
      e.preventDefault();
    }
  });

  // Keyboard Shortcuts (uses e.code so shortcuts work on BOTH Thai and English keyboard layouts!)
  window.addEventListener('keydown', (e) => {
    if (isTextEditingContext()) return;

    const mod = e.ctrlKey || e.metaKey;
    const code = e.code || '';
    const keyLower = (e.key || '').toLowerCase();

    if (mod && (code === 'KeyZ' || keyLower === 'z') && !e.shiftKey) {
      e.preventDefault();
      undo();
      return;
    }
    if ((mod && (code === 'KeyY' || keyLower === 'y')) || (mod && e.shiftKey && (code === 'KeyZ' || keyLower === 'z'))) {
      e.preventDefault();
      redo();
      return;
    }
    if (mod && (code === 'KeyC' || keyLower === 'c')) {
      const hasTextSel = Boolean(window.getSelection && window.getSelection().toString());
      if (!hasTextSel && performCopy()) {
        e.preventDefault();
      }
      return;
    }
    if (mod && (code === 'KeyX' || keyLower === 'x')) {
      const hasTextSel = Boolean(window.getSelection && window.getSelection().toString());
      if (!hasTextSel && performCut()) {
        e.preventDefault();
      }
      return;
    }
    if (mod && (code === 'KeyV' || keyLower === 'v')) {
      if (performPaste()) {
        e.preventDefault();
      }
      return;
    }
    if (mod && (code === 'KeyG' || keyLower === 'g')) {
      const page = getSelectedPage();
      if (page) {
        e.preventDefault();
        if (e.shiftKey) {
          if (ungroupLayers(page.id)) showToast(t('toast.ungrouped'));
        } else {
          if (groupSelectedLayers(page.id)) showToast(t('toast.grouped'), 'success');
        }
      }
      return;
    }
    if (mod && (code === 'KeyA' || keyLower === 'a')) {
      const page = getSelectedPage();
      if (page && page.layers.length > 0) {
        const selectable = page.layers.filter((l) => l.visible !== false && !l.locked).map((l) => l.id);
        if (selectable.length > 0) {
          e.preventDefault();
          selectMultipleLayers(selectable);
          showToast(t('toast.selectedAllLayers', { n: selectable.length }));
        }
      }
      return;
    }
    if (mod && (e.key === '+' || e.key === '=')) {
      e.preventDefault();
      setZoom(state.zoom + 0.15);
      return;
    }
    if (mod && e.key === '-') {
      e.preventDefault();
      setZoom(state.zoom - 0.15);
      return;
    }
    if (mod && (code === 'Digit0' || e.key === '0')) {
      e.preventDefault();
      fitPageToViewport();
      return;
    }
    if (mod && (code === 'Digit1' || e.key === '1')) {
      e.preventDefault();
      setZoom(1.0);
      return;
    }
    if (mod && (code === 'KeyD' || keyLower === 'd')) {
      const page = getSelectedPage();
      if (page && (state.selectedLayerIds.length || state.selectedLayerId)) {
        e.preventDefault();
        duplicateSelectedLayers(page.id);
      }
      return;
    }

    if (e.key === 'Delete' || e.key === 'Backspace') {
      const page = getSelectedPage();
      if (page && (state.selectedLayerIds.length || state.selectedLayerId)) {
        const unlockedIds = getSelectedLayers().filter((l) => !l.locked).map((l) => l.id);
        if (unlockedIds.length) {
          e.preventDefault();
          deleteLayers(page.id, unlockedIds);
        }
      }
      return;
    }

    // Arrow key nudging for all selected unlocked layers
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
      const page = getSelectedPage();
      const targets = getSelectedLayers().filter((l) => !l.locked);
      if (page && targets.length) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        targets.forEach((l, i) => {
          if (l.type === 'line') {
            updateLayer(
              page.id,
              l.id,
              { x1: l.x1 + dx, y1: l.y1 + dy, x2: l.x2 + dx, y2: l.y2 + dy, startBind: null, endBind: null },
              i === 0
            );
          } else {
            updateLayer(page.id, l.id, { x: l.x + dx, y: l.y + dy }, i === 0);
          }
        });
      }
      return;
    }

    // Single-key tool shortcuts (uses e.code so works in both Thai & English layouts)
    if (!mod && !e.altKey) {
      if (code === 'KeyV' || e.key === 'Escape') {
        closePopovers();
        setActiveTool('select');
      } else if (code === 'KeyT') {
        ensureAtLeastOnePage();
        setActiveTool('text');
      } else if (code === 'KeyI') {
        inputImage.click();
      } else if (code === 'KeyR') {
        ensureAtLeastOnePage();
        setActiveTool('rect');
      } else if (code === 'KeyO') {
        ensureAtLeastOnePage();
        setActiveTool('ellipse');
      } else if (code === 'KeyL') {
        ensureAtLeastOnePage();
        setActiveTool('line');
      } else if (code === 'KeyA') {
        ensureAtLeastOnePage();
        setActiveTool(state.activeLineTool || 'curvedArrow');
      } else if (code === 'KeyH') {
        ensureAtLeastOnePage();
        setActiveTool('highlight');
      } else if (code === 'KeyE') {
        ensureAtLeastOnePage();
        setActiveTool('eraser');
      } else if (code === 'KeyP') {
        ensureAtLeastOnePage();
        setActiveTool('draw');
      } else if (e.key === '+' || e.key === '=') setZoom(state.zoom + 0.15);
      else if (e.key === '-') setZoom(state.zoom - 0.15);
      else if (code === 'Digit0' || e.key === '0') fitPageToViewport();
      else if (code === 'Digit1' || e.key === '1') setZoom(1.0);
    }
  });
}

/* ==================== Resizable Studio Panes (Properties/Layers + Sidebars) ==================== */

function initPanelResizers() {
  const rightSidebar = document.getElementById('sidebar-right');
  const propsSection = document.getElementById('properties-section');
  const hResizer = document.getElementById('right-pane-resizer');
  const leftSidebar = document.querySelector('.sidebar-left');
  const leftResizer = document.getElementById('left-sidebar-resizer');
  const rightResizer = document.getElementById('right-sidebar-resizer');

  // Restore saved sizes from localStorage
  try {
    const savedSplit = parseFloat(localStorage.getItem('pdfStudio.rightSplitPct') || '');
    if (!Number.isNaN(savedSplit) && savedSplit >= 15 && savedSplit <= 85 && propsSection) {
      propsSection.style.flexBasis = `${savedSplit}%`;
    }
    const savedLeftW = parseFloat(localStorage.getItem('pdfStudio.leftSidebarW') || '');
    if (!Number.isNaN(savedLeftW) && savedLeftW >= 180 && savedLeftW <= 420 && leftSidebar) {
      leftSidebar.style.width = `${savedLeftW}px`;
    }
    const savedRightW = parseFloat(localStorage.getItem('pdfStudio.rightSidebarW') || '');
    if (!Number.isNaN(savedRightW) && savedRightW >= 240 && savedRightW <= 520 && rightSidebar) {
      rightSidebar.style.width = `${savedRightW}px`;
    }
  } catch (_) {
    /* ignore storage errors */
  }

  // 1. Horizontal splitter between Properties (top) and Layers (bottom)
  if (hResizer && rightSidebar && propsSection) {
    hResizer.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      hResizer.classList.add('dragging');
      document.body.classList.add('resizing-row');

      const onMove = (me) => {
        const rect = rightSidebar.getBoundingClientRect();
        const totalH = Math.max(200, rect.height - hResizer.offsetHeight);
        const minH = 96;
        const rawTop = me.clientY - rect.top;
        const clampedTop = Math.max(minH, Math.min(totalH - minH, rawTop));
        const pct = Math.round((clampedTop / rect.height) * 1000) / 10;
        propsSection.style.flexBasis = `${pct}%`;
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        hResizer.classList.remove('dragging');
        document.body.classList.remove('resizing-row');
        const pct = parseFloat(propsSection.style.flexBasis);
        if (!Number.isNaN(pct)) {
          try { localStorage.setItem('pdfStudio.rightSplitPct', String(pct)); } catch (_) {}
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });

    hResizer.addEventListener('dblclick', () => {
      propsSection.style.flexBasis = '54%';
      try { localStorage.removeItem('pdfStudio.rightSplitPct'); } catch (_) {}
    });
  }

  // 2. Vertical resizer for Left Sidebar
  if (leftResizer && leftSidebar) {
    leftResizer.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      leftResizer.classList.add('dragging');
      document.body.classList.add('resizing-col');

      const startX = e.clientX;
      const startW = leftSidebar.getBoundingClientRect().width;

      const onMove = (me) => {
        const nextW = Math.round(Math.max(180, Math.min(420, startW + (me.clientX - startX))));
        leftSidebar.style.width = `${nextW}px`;
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        leftResizer.classList.remove('dragging');
        document.body.classList.remove('resizing-col');
        try { localStorage.setItem('pdfStudio.leftSidebarW', String(leftSidebar.getBoundingClientRect().width)); } catch (_) {}
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });

    leftResizer.addEventListener('dblclick', () => {
      leftSidebar.style.width = '';
      try { localStorage.removeItem('pdfStudio.leftSidebarW'); } catch (_) {}
    });
  }

  // 3. Vertical resizer for Right Sidebar
  if (rightResizer && rightSidebar) {
    rightResizer.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      rightResizer.classList.add('dragging');
      document.body.classList.add('resizing-col');

      const startX = e.clientX;
      const startW = rightSidebar.getBoundingClientRect().width;

      const onMove = (me) => {
        const nextW = Math.round(Math.max(240, Math.min(520, startW - (me.clientX - startX))));
        rightSidebar.style.width = `${nextW}px`;
      };

      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        rightResizer.classList.remove('dragging');
        document.body.classList.remove('resizing-col');
        try { localStorage.setItem('pdfStudio.rightSidebarW', String(rightSidebar.getBoundingClientRect().width)); } catch (_) {}
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });

    rightResizer.addEventListener('dblclick', () => {
      rightSidebar.style.width = '';
      try { localStorage.removeItem('pdfStudio.rightSidebarW'); } catch (_) {}
    });
  }
}

/* ==================== Right-Click Context Menu ==================== */

function initContextMenu() {
  const menu = document.getElementById('stage-context-menu');
  const stage = document.getElementById('page-stage');
  if (!menu || !stage) return;

  const hideMenu = () => menu.classList.add('hidden');

  const openMenuAt = (clientX, clientY, targetNode = null) => {
    const page = getSelectedPage();
    if (!page) return;

    const layerNode = targetNode?.closest ? targetNode.closest('.stage-layer') : null;
    if (layerNode) {
      const lid = layerNode.dataset.layerId;
      if (!state.selectedLayerIds.includes(lid)) {
        selectLayer(lid, { expandGroup: true });
      }
    }

    const sel = getSelectedLayers();
    const hasSel = sel.length > 0;
    const hasClip = Boolean(state.clipboard && state.clipboard.layers.length > 0);
    const hasGroup = sel.some((l) => Boolean(l.groupId));

    const setDis = (act, dis) => {
      const btn = menu.querySelector(`[data-ctx="${act}"]`);
      if (btn) btn.disabled = dis;
    };
    setDis('copy', !hasSel);
    setDis('cut', !hasSel);
    setDis('paste', !hasClip);
    setDis('duplicate', !hasSel);
    setDis('front', !hasSel);
    setDis('up', !hasSel);
    setDis('down', !hasSel);
    setDis('back', !hasSel);
    setDis('group', sel.length < 2);
    setDis('ungroup', !hasGroup);
    setDis('lock', !hasSel);
    setDis('delete', !hasSel);

    menu.classList.remove('hidden');
    const mw = menu.offsetWidth || 210;
    const mh = menu.offsetHeight || 320;
    const left = Math.min(window.innerWidth - mw - 8, clientX);
    const top = Math.min(window.innerHeight - mh - 8, clientY);
    menu.style.left = `${Math.max(8, left)}px`;
    menu.style.top = `${Math.max(8, top)}px`;
  };

  stage.addEventListener('contextmenu', (e) => {
    const page = getSelectedPage();
    if (!page) return;
    e.preventDefault();
    openMenuAt(e.clientX, e.clientY, e.target);
  });

  window.addEventListener('studio:open-context-menu', (e) => {
    const { clientX, clientY } = e.detail || {};
    if (typeof clientX === 'number' && typeof clientY === 'number') {
      openMenuAt(clientX, clientY, null);
    }
  });

  menu.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ctx]');
    if (!btn || btn.disabled) return;
    const act = btn.dataset.ctx;
    const page = getSelectedPage();
    hideMenu();
    if (!page) return;

    if (act === 'copy') {
      const n = copySelectedLayers(page.id);
      if (n) showToast(t('toast.copiedLayers', { n }));
    } else if (act === 'cut') {
      const unlocked = getSelectedLayers().filter((l) => !l.locked).map((l) => l.id);
      const n = copySelectedLayers(page.id);
      if (n && unlocked.length) {
        deleteLayers(page.id, unlocked);
        showToast(t('toast.cutLayers', { n }));
      }
    } else if (act === 'paste') {
      const p = pasteClipboardLayers(page.id);
      if (p.length) showToast(t('toast.pastedLayers', { n: p.length }), 'success');
    } else if (act === 'duplicate') {
      duplicateSelectedLayers(page.id);
    } else if (act === 'front') {
      moveLayerToExtreme(page.id, 'front');
    } else if (act === 'back') {
      moveLayerToExtreme(page.id, 'back');
    } else if (act === 'up') {
      if (state.selectedLayerId) moveLayerOrder(page.id, state.selectedLayerId, 'up');
    } else if (act === 'down') {
      if (state.selectedLayerId) moveLayerOrder(page.id, state.selectedLayerId, 'down');
    } else if (act === 'group') {
      if (groupSelectedLayers(page.id)) showToast(t('toast.grouped'), 'success');
    } else if (act === 'ungroup') {
      if (ungroupLayers(page.id)) showToast(t('toast.ungrouped'));
    } else if (act === 'lock') {
      const sel = getSelectedLayers();
      const nextLock = !sel.every((l) => l.locked);
      sel.forEach((l, i) => updateLayer(page.id, l.id, { locked: nextLock }, i === 0));
    } else if (act === 'delete') {
      const unlocked = getSelectedLayers().filter((l) => !l.locked).map((l) => l.id);
      if (unlocked.length) deleteLayers(page.id, unlocked);
    }
  });

  window.addEventListener('pointerdown', (e) => {
    if (!menu.classList.contains('hidden') && !menu.contains(e.target)) {
      hideMenu();
    }
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideMenu();
  });
}

/* ==================== IndexedDB Auto-Save & Recovery ==================== */

let autosaveTimer = null;
function scheduleAutosave(reason) {
  if (!['pages', 'layers', 'layer-props', 'history'].includes(reason)) return;
  if (state.pages.length === 0) return;
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => {
    saveAutosaveSnapshot().catch(() => {});
  }, 2000);
}

async function initAutosaveRecovery() {
  const bar = document.getElementById('autosave-recovery-bar');
  const metaEl = document.getElementById('autosave-recovery-meta');
  const btnRestore = document.getElementById('btn-restore-autosave');
  const btnClear = document.getElementById('btn-clear-autosave');
  if (!bar) return;

  const meta = await getAutosaveMeta();
  const renderAutosaveMeta = () => {
    if (!meta || !metaEl) return;
    const locale = getLang() === 'en' ? 'en-US' : 'th-TH';
    const timeStr = new Date(meta.savedAt).toLocaleString(locale, {
      dateStyle: 'short',
      timeStyle: 'short',
    });
    metaEl.textContent = t('welcome.autosaveMeta', {
      pages: meta.pageCount,
      layers: meta.layerCount,
      time: timeStr,
    });
  };
  if (meta) {
    renderAutosaveMeta();
    onLangChange(renderAutosaveMeta);
    bar.classList.remove('hidden');
  }

  btnRestore?.addEventListener('click', async () => {
    try {
      const count = await restoreAutosaveSnapshot();
      bar.classList.add('hidden');
      fitPageToViewport();
      showToast(t('toast.autosaveRestored', { n: count }), 'success');
    } catch (err) {
      showToast(t('toast.autosaveErr', { err: err.message || err }), 'error');
    }
  });

  btnClear?.addEventListener('click', async () => {
    await clearAutosaveSnapshot();
    bar.classList.add('hidden');
    showToast(t('toast.autosaveCleared'));
  });
}

/* ==================== Full-Screen Page Grid Organizer Wiring ==================== */

function initPageGridOrganizer() {
  const modal = document.getElementById('page-grid-modal');
  const body = document.getElementById('page-grid-body');
  const sizeSlider = document.getElementById('grid-card-size');
  const btnOpen = document.getElementById('btn-expand-pages');
  const btnClose = document.getElementById('btn-close-page-grid');

  if (!modal || !body) return;

  const open = () => {
    if (state.pages.length === 0) return;
    modal.classList.remove('hidden');
    renderPageGridModal();
  };
  const close = () => modal.classList.add('hidden');

  btnOpen?.addEventListener('click', open);
  btnClose?.addEventListener('click', close);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });

  sizeSlider?.addEventListener('input', () => {
    body.style.setProperty('--grid-card-w', `${sizeSlider.value}px`);
  });

  document.getElementById('btn-grid-add-blank')?.addEventListener('click', () => {
    close();
    if (typeof window.openPageSizeModalGlobal === 'function') {
      window.openPageSizeModalGlobal();
    } else {
      addBlankPage(true);
      showToast('เพิ่มหน้าเปล่า A4 แล้ว');
    }
  });

  document.getElementById('btn-grid-import-json')?.addEventListener('click', () => {
    close();
    if (typeof window.openImportJsonModalGlobal === 'function') {
      window.openImportJsonModalGlobal({ tab: 'text' });
    }
  });

  document.getElementById('btn-grid-select-all')?.addEventListener('click', () => {
    if (state.pages.length === 0) return;
    if (state.selectedPageIds.length === state.pages.length) {
      clearMultiPageSelection();
    } else {
      state.selectedPageIds = state.pages.map((p) => p.id);
      if (!state.selectedPageId) state.selectedPageId = state.pages[0].id;
      notify('selection');
    }
  });

  document.getElementById('btn-grid-rotate')?.addEventListener('click', () => {
    if (state.selectedPageIds.length) {
      rotatePages(state.selectedPageIds, 90);
      showToast(t('toast.pagesRotated', { n: state.selectedPageIds.length }));
    }
  });

  document.getElementById('btn-grid-dup')?.addEventListener('click', () => {
    const ids = [...state.selectedPageIds];
    if (!ids.length) return;
    ids.forEach((pid) => duplicatePage(pid));
    showToast(t('toast.pagesDuplicated', { n: ids.length }));
  });

  document.getElementById('btn-grid-export-sel')?.addEventListener('click', () => {
    if (!state.selectedPageIds.length) return;
    close();
    openExportModal('selected');
  });

  document.getElementById('btn-grid-delete')?.addEventListener('click', () => {
    if (!state.selectedPageIds.length) return;
    const count = state.selectedPageIds.length;
    deletePages(state.selectedPageIds);
    showToast(t('toast.pagesDeleted', { n: count }));
    if (state.pages.length === 0) close();
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) {
      close();
    }
  });
}

/* ==================== Adaptive Multi-Platform Layout (Desktop / iPad / Mobile) ==================== */

function initAdaptiveLayout() {
  const sidebarLeft = document.getElementById('sidebar-left');
  const sidebarRight = document.getElementById('sidebar-right');
  const backdrop = document.getElementById('drawer-backdrop');
  const moreSheet = document.getElementById('more-actions-sheet');
  const btnPagesDrawer = document.getElementById('btn-toggle-pages-drawer');
  const btnInspectorDrawer = document.getElementById('btn-toggle-inspector-drawer');
  const btnMoreMenu = document.getElementById('btn-more-menu');
  const mobileNavBtns = document.querySelectorAll('.mobile-nav-btn[data-mobile-sheet]');
  const rightTabBtns = document.querySelectorAll('.right-drawer-tabs [data-right-tab]');

  let activePanel = null; // null | 'pages' | 'layers' | 'properties' | 'more'

  const getLayoutMode = () => {
    if (window.innerWidth < 768) return 'mobile';
    if (window.innerWidth <= 1080) return 'tablet';
    return 'desktop';
  };

  const setRightDrawerTab = (tab) => {
    if (!sidebarRight) return;
    sidebarRight.dataset.activeTab = tab;
    rightTabBtns.forEach((b) => b.classList.toggle('active', b.dataset.rightTab === tab));
  };

  const syncPanelVisuals = () => {
    const isAdaptive = getLayoutMode() !== 'desktop';
    const openLeft = isAdaptive && activePanel === 'pages';
    const openRight = isAdaptive && (activePanel === 'layers' || activePanel === 'properties');
    const openMore = isAdaptive && activePanel === 'more';

    sidebarLeft?.classList.toggle('drawer-open', openLeft);
    sidebarRight?.classList.toggle('drawer-open', openRight);
    moreSheet?.classList.toggle('hidden', !openMore);
    backdrop?.classList.toggle('hidden', !(openLeft || openRight || openMore));

    btnPagesDrawer?.classList.toggle('active', openLeft);
    btnInspectorDrawer?.classList.toggle('active', openRight);
    btnMoreMenu?.setAttribute('aria-expanded', String(openMore));

    mobileNavBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mobileSheet === activePanel);
    });
  };

  const closeAllPanels = () => {
    activePanel = null;
    syncPanelVisuals();
  };

  const openPanel = (panel) => {
    if (getLayoutMode() === 'desktop') return;
    if (activePanel === panel) {
      closeAllPanels();
      return;
    }
    if (panel === 'layers' || panel === 'properties') {
      setRightDrawerTab(panel);
    }
    activePanel = panel;
    syncPanelVisuals();
  };

  const syncLayoutAttribute = () => {
    const mode = getLayoutMode();
    const prev = document.documentElement.dataset.layout;
    document.documentElement.dataset.layout = mode;
    if (mode === 'desktop' && activePanel) {
      closeAllPanels();
    } else if (prev && prev !== mode) {
      syncPanelVisuals();
      if (state.pages.length > 0) {
        setTimeout(fitPageToViewport, 60);
      }
    }
  };
  syncLayoutAttribute();
  window.addEventListener('resize', syncLayoutAttribute);
  window.addEventListener('orientationchange', () => {
    setTimeout(() => {
      syncLayoutAttribute();
      if (state.pages.length > 0) fitPageToViewport();
    }, 180);
  });

  // Tablet Topbar Drawer buttons
  btnPagesDrawer?.addEventListener('click', () => openPanel('pages'));
  btnInspectorDrawer?.addEventListener('click', () => {
    const currentTab = sidebarRight?.dataset.activeTab || 'properties';
    openPanel(currentTab === 'layers' ? 'layers' : 'properties');
  });
  btnMoreMenu?.addEventListener('click', () => openPanel('more'));

  // Mobile Bottom Navigation buttons
  mobileNavBtns.forEach((btn) => {
    btn.addEventListener('click', () => openPanel(btn.dataset.mobileSheet));
  });

  // Right Drawer Segmented Tabs (Properties / Layers)
  rightTabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.rightTab;
      setRightDrawerTab(tab);
      if (activePanel === 'layers' || activePanel === 'properties') {
        activePanel = tab;
        syncPanelVisuals();
      }
    });
  });

  // Close buttons & backdrop
  backdrop?.addEventListener('click', closeAllPanels);
  document.getElementById('btn-close-left-drawer')?.addEventListener('click', closeAllPanels);
  document.getElementById('btn-close-right-drawer')?.addEventListener('click', closeAllPanels);
  document.getElementById('btn-close-more-sheet')?.addEventListener('click', closeAllPanels);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && activePanel) closeAllPanels();
  });

  // Swipe-down gesture on mobile sheet handle bar to dismiss smoothly
  document.querySelectorAll('.sheet-handle-bar').forEach((handle) => {
    let startY = 0;
    handle.addEventListener('touchstart', (e) => {
      if (e.touches.length === 1) startY = e.touches[0].clientY;
    }, { passive: true });
    handle.addEventListener('touchend', (e) => {
      const endY = e.changedTouches?.[0]?.clientY ?? startY;
      if (endY - startY > 42) closeAllPanels();
    }, { passive: true });
  });

  // On Mobile, tapping a page thumbnail closes the Pages sheet so user sees the page immediately
  document.getElementById('pages-list')?.addEventListener('click', (e) => {
    if (getLayoutMode() !== 'mobile') return;
    if (e.target.closest('button')) return;
    if (e.target.closest('.page-card')) {
      setTimeout(closeAllPanels, 80);
    }
  });

  // Wire More Actions Sheet controls to existing top-level actions
  moreSheet?.querySelectorAll('[data-close-more="true"]').forEach((el) => {
    el.addEventListener('click', closeAllPanels);
  });
  document.getElementById('btn-more-add-blank')?.addEventListener('click', () => {
    closeAllPanels();
    document.getElementById('btn-add-blank')?.click();
  });
  document.getElementById('btn-more-demo')?.addEventListener('click', () => {
    closeAllPanels();
    handleLoadDemo();
  });
  document.getElementById('btn-more-page-grid')?.addEventListener('click', () => {
    closeAllPanels();
    document.getElementById('btn-expand-pages')?.click();
  });
  document.getElementById('btn-more-batch')?.addEventListener('click', () => {
    closeAllPanels();
    document.getElementById('btn-batch-overlay')?.click();
  });
  document.getElementById('btn-more-import-json')?.addEventListener('click', () => {
    closeAllPanels();
    if (typeof window.openImportJsonModalGlobal === 'function') {
      window.openImportJsonModalGlobal({ tab: 'text' });
    }
  });
  document.getElementById('btn-more-save-project')?.addEventListener('click', () => {
    closeAllPanels();
    handleSaveProjectJson();
  });
  document.getElementById('btn-more-zoom-in')?.addEventListener('click', () => setZoom(state.zoom + 0.15));
  document.getElementById('btn-more-zoom-out')?.addEventListener('click', () => setZoom(state.zoom - 0.15));
  document.getElementById('btn-more-zoom-fit')?.addEventListener('click', () => {
    fitPageToViewport();
    closeAllPanels();
  });
  document.getElementById('btn-more-zoom-100')?.addEventListener('click', () => {
    setZoom(1.0);
    closeAllPanels();
  });
  document.getElementById('btn-more-zoom-fit-btn')?.addEventListener('click', () => {
    fitPageToViewport();
    closeAllPanels();
  });

  // Floating Page Switcher Pill (Prev / Page Indicator -> Pages Sheet / Next)
  const stepPage = (delta) => {
    const cur = getSelectedPage();
    if (!cur || state.pages.length < 2) return;
    const idx = state.pages.findIndex((p) => p.id === cur.id);
    const nextIdx = idx + delta;
    if (nextIdx >= 0 && nextIdx < state.pages.length) {
      selectPage(state.pages[nextIdx].id);
      const vp = document.getElementById('canvas-viewport');
      if (vp) vp.scrollTop = 0;
    }
  };
  document.getElementById('btn-page-prev')?.addEventListener('click', () => stepPage(-1));
  document.getElementById('btn-page-next')?.addEventListener('click', () => stepPage(1));
  document.getElementById('btn-page-indicator')?.addEventListener('click', () => openPanel('pages'));

  // Wire Floating Touch Quick-Action Bar (Mobile / Tablet)
  document.getElementById('btn-touch-edit-text')?.addEventListener('click', () => {
    const layer = getSelectedLayer();
    if (!layer || layer.locked) return;
    if (layer.type === 'text') startInlineTextEdit(layer.id);
    else if (SHAPE_TYPES.includes(layer.type)) startInlineShapeTextEdit(layer.id);
  });
  document.getElementById('btn-touch-props')?.addEventListener('click', () => {
    openPanel('properties');
  });
  document.getElementById('btn-touch-dup')?.addEventListener('click', () => {
    const page = getSelectedPage();
    if (page && (state.selectedLayerIds.length || state.selectedLayerId)) {
      duplicateSelectedLayers(page.id);
      showToast(t('toast.duplicatedLayer'));
    }
  });
  document.getElementById('btn-touch-del')?.addEventListener('click', () => {
    const page = getSelectedPage();
    if (page && state.selectedLayerIds.length) {
      const unlocked = getSelectedLayers().filter((l) => !l.locked).map((l) => l.id);
      if (unlocked.length) deleteLayers(page.id, unlocked);
    }
  });
  document.getElementById('btn-touch-ctx')?.addEventListener('click', (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    window.dispatchEvent(
      new CustomEvent('studio:open-context-menu', {
        detail: { clientX: rect.left, clientY: Math.max(12, rect.top - 260) },
      })
    );
  });
}

/* ==================== PWA Registration & Add to Home Screen ==================== */

function initPwaSupport() {
  // 1. Register Service Worker for installability & offline shell
  if (
    'serviceWorker' in navigator &&
    (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')
  ) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  const btnInstallTopbar = document.getElementById('btn-install-app-topbar');
  const btnInstallMore = document.getElementById('btn-more-install-app');
  const iosModal = document.getElementById('ios-install-modal');
  const btnCloseIos = document.getElementById('btn-close-ios-install');
  const btnOkIos = document.getElementById('btn-ok-ios-install');

  let deferredInstallPrompt = null;

  const isStandalone = () =>
    window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

  const isIosDevice = () =>
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  if (isStandalone()) {
    btnInstallTopbar?.classList.add('hidden');
    btnInstallMore?.classList.add('hidden');
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    if (!isStandalone()) {
      btnInstallTopbar?.classList.remove('hidden');
      btnInstallMore?.classList.remove('hidden');
    }
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    btnInstallTopbar?.classList.add('hidden');
    btnInstallMore?.classList.add('hidden');
    showToast('ติดตั้ง PDF Layer Studio ลงหน้าจอโฮมเรียบร้อยแล้ว!', 'success');
  });

  const triggerInstall = async () => {
    if (isStandalone()) {
      showToast('แอปถูกติดตั้งบนหน้าจอโฮมแล้ว');
      return;
    }
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      try {
        await deferredInstallPrompt.userChoice;
      } catch (_) {}
      deferredInstallPrompt = null;
      return;
    }
    if (isIosDevice()) {
      iosModal?.classList.remove('hidden');
      return;
    }
    showToast('เปิดเมนูเบราว์เซอร์แล้วเลือก "เพิ่มลงหน้าจอโฮม" หรือ "Install App" ได้เลยครับ');
  };

  btnInstallTopbar?.addEventListener('click', triggerInstall);
  btnInstallMore?.addEventListener('click', () => {
    document.getElementById('btn-close-more-sheet')?.click();
    triggerInstall();
  });

  const closeIosModal = () => iosModal?.classList.add('hidden');
  btnCloseIos?.addEventListener('click', closeIosModal);
  btnOkIos?.addEventListener('click', closeIosModal);
  iosModal?.addEventListener('click', (e) => {
    if (e.target === iosModal) closeIosModal();
  });
}

/* ==================== macOS Shortcut Labels Localization ==================== */

function initMacShortcutLabels() {
  const isMac = /Mac|iPod|iPhone|iPad/.test(navigator.platform || '') || /Mac OS X/.test(navigator.userAgent || '');
  if (!isMac) return;
  document.documentElement.dataset.platform = 'mac';
  document.querySelectorAll('kbd').forEach((el) => {
    if (el.textContent && el.textContent.includes('Ctrl')) {
      el.textContent = el.textContent.replace(/Ctrl\+/g, '⌘').replace(/Ctrl/g, '⌘');
    }
  });
  document.querySelectorAll('[title*="Ctrl"]').forEach((el) => {
    el.title = el.title.replace(/Ctrl\+/g, '⌘').replace(/Ctrl/g, '⌘');
  });
}

/* ==================== Mobile Visual-Viewport Lock & Toolbar Auto-Scaling ==================== */

function initMobileViewportGuard() {
  const appEl = document.getElementById('app');
  const rootEl = document.documentElement;
  if (!appEl) return;

  // 1. Prevent native Safari/mobile browser page-level pinch-zoom globally (even when a finger touches a toolbar)
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((evtName) => {
    document.addEventListener(
      evtName,
      (e) => {
        e.preventDefault();
      },
      { passive: false }
    );
  });

  document.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches && e.touches.length >= 2) {
        e.preventDefault();
      }
    },
    { passive: false }
  );

  // 2. Dynamically scale & pin .app-shell to window.visualViewport whenever browser zoom or soft keyboard shifts it
  const vv = window.visualViewport;
  if (!vv) return;

  let syncRaf = 0;

  const isAdaptiveViewport = () =>
    rootEl.dataset.layout === 'mobile' ||
    rootEl.dataset.layout === 'tablet' ||
    window.innerWidth <= 1080 ||
    window.matchMedia('(pointer: coarse)').matches;

  const applyVisualViewportSync = () => {
    syncRaf = 0;
    const scale = vv.scale || 1;
    const isBrowserZoomed = scale > 1.005;
    const isOffset = Math.abs(vv.offsetLeft) > 0.5 || Math.abs(vv.offsetTop) > 0.5;
    const isHeightShrunk = Math.abs(vv.height - window.innerHeight) > 2;
    const shouldLock = isAdaptiveViewport() && (isBrowserZoomed || isOffset || isHeightShrunk);

    if (!shouldLock) {
      if (appEl.classList.contains('vv-locked')) {
        appEl.classList.remove('vv-locked');
        appEl.style.width = '';
        appEl.style.height = '';
        appEl.style.transform = '';
      }
      rootEl.classList.remove('vv-zoomed');
      rootEl.style.removeProperty('--vv-inv-scale');
      rootEl.style.removeProperty('--vv-left');
      rootEl.style.removeProperty('--vv-top');
      rootEl.style.removeProperty('--vv-width');
      rootEl.style.removeProperty('--vv-height');
      return;
    }

    const invScale = 1 / scale;
    const logicalW = Math.max(320, Math.round(vv.width * scale));
    const logicalH = Math.max(240, Math.round(vv.height * scale));

    appEl.classList.add('vv-locked');
    appEl.style.width = `${logicalW}px`;
    appEl.style.height = `${logicalH}px`;
    appEl.style.transform = `translate3d(${vv.offsetLeft.toFixed(2)}px, ${vv.offsetTop.toFixed(2)}px, 0) scale(${invScale.toFixed(5)})`;

    rootEl.classList.toggle('vv-zoomed', isBrowserZoomed || isOffset);
    rootEl.style.setProperty('--vv-inv-scale', invScale.toFixed(5));
    rootEl.style.setProperty('--vv-left', `${vv.offsetLeft.toFixed(2)}px`);
    rootEl.style.setProperty('--vv-top', `${vv.offsetTop.toFixed(2)}px`);
    rootEl.style.setProperty('--vv-width', `${vv.width.toFixed(2)}px`);
    rootEl.style.setProperty('--vv-height', `${vv.height.toFixed(2)}px`);

    // Keep any open floating popover aligned inside the live visual viewport
    const shapesPop = document.getElementById('shapes-popover');
    const linesPop = document.getElementById('lines-popover');
    if (shapesPop && !shapesPop.classList.contains('hidden')) {
      shapesPop.classList.add('hidden');
      document.getElementById('btn-shape-menu')?.setAttribute('aria-expanded', 'false');
    }
    if (linesPop && !linesPop.classList.contains('hidden')) {
      linesPop.classList.add('hidden');
      document.getElementById('btn-line-menu')?.setAttribute('aria-expanded', 'false');
    }
  };

  const scheduleSync = () => {
    if (!syncRaf) {
      syncRaf = requestAnimationFrame(applyVisualViewportSync);
    }
  };

  vv.addEventListener('resize', scheduleSync);
  vv.addEventListener('scroll', scheduleSync);
  window.addEventListener('resize', scheduleSync);
  window.addEventListener('orientationchange', () => setTimeout(scheduleSync, 180));
  window.addEventListener('focusout', () => setTimeout(scheduleSync, 120));
  scheduleSync();
}

/* ==================== Bootstrap ==================== */

document.addEventListener('DOMContentLoaded', () => {
  applyDomTranslations();
  subscribe((_st, reason) => {
    renderAll(reason);
    scheduleAutosave(reason);
  });
  onLangChange(() => {
    notify('lang');
    const expModal = document.getElementById('export-modal');
    if (expModal && !expModal.classList.contains('hidden')) {
      updateExportModalSummary();
    }
  });
  initMacShortcutLabels();
  initBindings();
  initPageGridOrganizer();
  initBatchOverlayModal();
  initContextMenu();
  initPanelResizers();
  initCanvasInteractions();
  initAdaptiveLayout();
  initMobileViewportGuard();
  initPwaSupport();
  initAutosaveRecovery();
  renderAll('init');
});
