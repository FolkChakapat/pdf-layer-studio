/**
 * Main Application Entry Point — wires toolbar, modals, file uploads, drag-drop, and keyboard shortcuts.
 */

import {
  state,
  subscribe,
  getSelectedPage,
  getSelectedLayer,
  getSelectedLayers,
  getEffectivePageSize,
  addBlankPage,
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
  selectLayer,
  groupSelectedLayers,
  ungroupLayers,
  rotatePages,
  deletePages,
  clearMultiPageSelection,
  setActiveTool,
  setZoom,
  undo,
  redo,
  notify,
} from './state.js';
import { importPdfFiles, createDemoPdfFile, exportMergedPdf } from './pdfEngine.js';
import { saveProjectToFile, loadProjectFromFile, downloadBlob } from './projectIO.js';
import { renderAll, renderPageGridModal } from './renderer.js';
import { initCanvasInteractions } from './interactions.js';
import { startEyedropper } from './eyedropper.js';
import {
  saveAutosaveSnapshot,
  getAutosaveMeta,
  restoreAutosaveSnapshot,
  clearAutosaveSnapshot,
} from './autosave.js';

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
  const availW = Math.max(240, viewport.clientWidth - 96);
  const availH = Math.max(240, viewport.clientHeight - 96);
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
    setActiveTool('select');
    showToast(`เพิ่มรูปภาพ "${file.name}" เป็น Layer แล้ว`, 'success');
  } catch (err) {
    console.error(err);
    showToast('ไม่สามารถโหลดไฟล์รูปภาพนี้ได้', 'error');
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
    showToast(`นำเข้า PDF สำเร็จ (+${added} หน้า)`, 'success');
  } catch (err) {
    reportClientError('pdf-import', err, { files: fileMeta });
    showToast(`นำเข้า PDF ไม่สำเร็จ: ${err.message || err}`, 'error');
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
    showToast('โหลดเอกสาร Demo (2 หน้า + ตัวอย่าง Layer) เรียบร้อย!', 'success');
  } catch (err) {
    console.error(err);
    showToast('ไม่สามารถสร้างเอกสาร Demo ได้', 'error');
  }
}

/* ==================== Export Modal (All Pages OR Selected Split) ==================== */

let exportScope = 'all';

function updateExportModalSummary() {
  const summary = document.getElementById('export-summary');
  const btnAll = document.getElementById('btn-export-scope-all');
  const btnSel = document.getElementById('btn-export-scope-selected');
  if (!summary) return;

  const selPages = state.pages.filter((p) => state.selectedPageIds.includes(p.id));
  if (btnAll) {
    btnAll.textContent = `ทุกหน้า (${state.pages.length} หน้า)`;
    btnAll.classList.toggle('active', exportScope === 'all');
  }
  if (btnSel) {
    btnSel.textContent = `เฉพาะหน้าที่เลือก (${selPages.length} หน้า)`;
    btnSel.disabled = selPages.length === 0;
    btnSel.classList.toggle('active', exportScope === 'selected');
  }

  const targetPages = exportScope === 'selected' && selPages.length > 0 ? selPages : state.pages;
  const totalLayers = targetPages.reduce((sum, p) => sum + p.layers.filter((l) => l.visible !== false).length, 0);
  const srcCount = new Set(targetPages.map((p) => p.sourceId).filter(Boolean)).size;

  summary.textContent = `สรุปการส่งออก: รวม ${targetPages.length} หน้า (จากไฟล์ต้นฉบับ ${srcCount} ไฟล์) พร้อม ${totalLayers} Layers ที่แสดงอยู่`;
}

function openExportModal(initialScope = 'all') {
  if (state.pages.length === 0) return;
  const modal = document.getElementById('export-modal');
  const filenameInput = document.getElementById('export-filename');
  const progressWrap = document.getElementById('export-progress-wrap');
  const btnConfirm = document.getElementById('btn-confirm-export');

  exportScope = initialScope === 'selected' && state.selectedPageIds.length > 0 ? 'selected' : 'all';
  if (filenameInput) {
    filenameInput.value = exportScope === 'selected' ? 'extracted-pages.pdf' : 'merged-document.pdf';
  }
  updateExportModalSummary();
  progressWrap.classList.add('hidden');
  btnConfirm.disabled = false;
  modal.classList.remove('hidden');
}

function closeExportModal() {
  document.getElementById('export-modal').classList.add('hidden');
}

async function runExportPdf() {
  const filenameInput = document.getElementById('export-filename');
  const dpiRadio = document.querySelector('input[name="export-dpi"]:checked');
  const progressWrap = document.getElementById('export-progress-wrap');
  const progressFill = document.getElementById('export-progress-fill');
  const progressText = document.getElementById('export-progress-text');
  const btnConfirm = document.getElementById('btn-confirm-export');

  let filename = (filenameInput.value || 'merged-document.pdf').trim();
  if (!filename.toLowerCase().endsWith('.pdf')) filename += '.pdf';
  const dpiScale = parseInt(dpiRadio?.value || '3', 10);
  const pageIds = exportScope === 'selected' && state.selectedPageIds.length > 0 ? [...state.selectedPageIds] : null;

  btnConfirm.disabled = true;
  progressWrap.classList.remove('hidden');
  progressFill.style.width = '5%';
  progressText.textContent = 'กำลังเตรียมเอกสาร...';

  try {
    const outBytes = await exportMergedPdf({
      dpiScale,
      pageIds,
      onProgress: (ratio, msg) => {
        progressFill.style.width = `${Math.round(ratio * 100)}%`;
        progressText.textContent = msg;
      },
    });

    const blob = new Blob([outBytes], { type: 'application/pdf' });
    downloadBlob(blob, filename);
    showToast(`ส่งออกไฟล์ "${filename}" สำเร็จ!`, 'success');
    setTimeout(closeExportModal, 450);
  } catch (err) {
    console.error(err);
    showToast(`ส่งออก PDF ไม่สำเร็จ: ${err.message || err}`, 'error');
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
      showToast('ไม่พบหน้าเอกสารในช่วงที่ระบุ', 'error');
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
          name: `เลขหน้า (${n})`,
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
      showToast(`เพิ่มเลขหน้าอัตโนมัติลง ${added} หน้าแล้ว`, 'success');
    } else {
      const wmText = (document.getElementById('wm-text').value || '').trim();
      if (!wmText) {
        showToast('กรุณากรอกข้อความลายน้ำ', 'error');
        return;
      }
      const fontSize = Math.max(12, parseInt(document.getElementById('wm-size').value, 10) || 56);
      const angle = parseFloat(document.getElementById('wm-angle').value) || 0;
      const color = document.getElementById('wm-color').value || '#64748b';
      const opacity = (parseInt(wmOp.value, 10) || 20) / 100;

      const added = addBatchLayersToPages(targetPageIds, (page) => {
        const { width: pageW, height: pageH } = getEffectivePageSize(page);
        const boxW = Math.min(pageW * 0.85, Math.max(280, wmText.length * fontSize * 0.72));
        const boxH = Math.max(80, fontSize * 1.6);
        return {
          type: 'text',
          name: `ลายน้ำ (${wmText.slice(0, 14)})`,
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
          lineHeight: 1.2,
          padding: 6,
        };
      });
      showToast(`เพิ่มลายน้ำลง ${added} หน้าแล้ว`, 'success');
    }
    close();
  });
}

/* ==================== Wire All UI Controls ==================== */

function initBindings() {
  const inputPdf = document.getElementById('input-pdf-file');
  const inputImage = document.getElementById('input-image-file');
  const inputReplaceImage = document.getElementById('input-replace-image');
  const inputProject = document.getElementById('input-project-file');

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

  // Also allow Enter/Space on <label role="button"> triggers for keyboard accessibility
  document.querySelectorAll('label[for][role="button"]').forEach((lbl) => {
    lbl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        document.getElementById(lbl.htmlFor)?.click();
      }
    });
  });

  // Blank page triggers
  ['btn-add-blank', 'btn-welcome-blank'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', () => {
      const wasEmpty = state.pages.length === 0;
      addBlankPage(true);
      if (wasEmpty) fitPageToViewport();
      showToast('เพิ่มหน้าเปล่า A4 แล้ว');
    });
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

  // Ctrl + Wheel Zoom on viewport
  document.getElementById('canvas-viewport').addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const delta = e.deltaY > 0 ? -0.1 : 0.1;
        setZoom(state.zoom + delta);
      }
    },
    { passive: false }
  );

  // Save / Load Project JSON
  document.getElementById('btn-save-project').addEventListener('click', () => {
    if (state.pages.length === 0) return;
    const stamp = new Date().toISOString().slice(0, 10);
    saveProjectToFile(`pdf-layer-project-${stamp}.pdflayer.json`);
    showToast('บันทึกไฟล์โปรเจกต์ JSON เรียบร้อยแล้ว', 'success');
  });

  inputProject.addEventListener('change', async () => {
    const file = inputProject.files?.[0];
    if (!file) return;
    try {
      const count = await loadProjectFromFile(file);
      fitPageToViewport();
      showToast(`เปิดโปรเจกต์สำเร็จ (${count} หน้า)`, 'success');
    } catch (err) {
      console.error(err);
      showToast(`เปิดโปรเจกต์ไม่สำเร็จ: ${err.message || err}`, 'error');
    } finally {
      inputProject.value = '';
    }
  });

  // Export Modal
  document.getElementById('btn-export-pdf').addEventListener('click', () => openExportModal('all'));
  document.getElementById('btn-export-scope-all')?.addEventListener('click', () => {
    exportScope = 'all';
    document.getElementById('export-filename').value = 'merged-document.pdf';
    updateExportModalSummary();
  });
  document.getElementById('btn-export-scope-selected')?.addEventListener('click', () => {
    exportScope = 'selected';
    document.getElementById('export-filename').value = 'extracted-pages.pdf';
    updateExportModalSummary();
  });
  document.getElementById('btn-close-export-modal').addEventListener('click', closeExportModal);
  document.getElementById('btn-cancel-export').addEventListener('click', closeExportModal);
  document.getElementById('btn-confirm-export').addEventListener('click', runExportPdf);
  document.getElementById('export-modal').addEventListener('click', (e) => {
    if (e.target.id === 'export-modal') closeExportModal();
  });

  // Toolstrip direct buttons
  const shapesPopover = document.getElementById('shapes-popover');
  const linesPopover = document.getElementById('lines-popover');
  const closePopovers = () => {
    shapesPopover?.classList.add('hidden');
    linesPopover?.classList.add('hidden');
  };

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

  // Shapes dropdown menu
  document.getElementById('btn-shape-menu')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const wasHidden = shapesPopover.classList.contains('hidden');
    closePopovers();
    if (wasHidden) shapesPopover.classList.remove('hidden');
  });

  document.querySelectorAll('.shape-option[data-tool]').forEach((opt) => {
    opt.addEventListener('click', (e) => {
      e.stopPropagation();
      ensureAtLeastOnePage();
      setActiveTool(opt.dataset.tool);
      closePopovers();
    });
  });

  // Lines / Arrows dropdown menu
  document.getElementById('btn-line-menu')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const wasHidden = linesPopover.classList.contains('hidden');
    closePopovers();
    if (wasHidden) linesPopover.classList.remove('hidden');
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
    if (!e.target.closest('.tool-dropdown')) {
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
      showToast(`หมุน ${state.selectedPageIds.length} หน้าที่เลือกแล้ว`);
    }
  });
  document.getElementById('btn-multi-delete')?.addEventListener('click', () => {
    if (state.selectedPageIds.length) {
      const count = state.selectedPageIds.length;
      deletePages(state.selectedPageIds);
      showToast(`ลบ ${count} หน้าแล้ว`);
    }
  });
  document.getElementById('btn-multi-clear')?.addEventListener('click', () => {
    clearMultiPageSelection();
  });

  // Quick draw options + eyedropper
  const drawColor = document.getElementById('quick-draw-color');
  const drawWidth = document.getElementById('quick-draw-width');
  const drawWidthVal = document.getElementById('quick-draw-width-val');
  drawColor.addEventListener('input', () => {
    state.drawSettings.color = drawColor.value;
  });
  document.getElementById('btn-quick-draw-eyedropper')?.addEventListener('click', (e) => {
    e.preventDefault();
    startEyedropper({
      triggerBtn: e.currentTarget,
      onPick: (hex) => {
        drawColor.value = hex;
        state.drawSettings.color = hex;
        showToast(`ดูดสี ${hex} แล้ว`);
      },
    });
  });
  drawWidth.addEventListener('input', () => {
    state.drawSettings.strokeWidth = parseInt(drawWidth.value, 10) || 3;
    drawWidthVal.textContent = `${state.drawSettings.strokeWidth}px`;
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
        showToast('เปลี่ยนรูปภาพเรียบร้อยแล้ว', 'success');
      } catch (err) {
        showToast('ไม่สามารถเปลี่ยนรูปภาพได้', 'error');
      }
    }
    inputReplaceImage.value = '';
  });

  // Layer header toolbar actions (Copy / Paste / Group / Ungroup / Reorder / Delete)
  document.getElementById('btn-layer-copy')?.addEventListener('click', () => {
    const page = getSelectedPage();
    if (!page) return;
    const count = copySelectedLayers(page.id);
    if (count > 0) showToast(`คัดลอก ${count} Layer แล้ว (กด Ctrl+V เพื่อวาง)`);
  });
  document.getElementById('btn-layer-paste')?.addEventListener('click', () => {
    const page = getSelectedPage();
    if (!page) return;
    const pasted = pasteClipboardLayers(page.id);
    if (pasted.length > 0) showToast(`วาง ${pasted.length} Layer เรียบร้อยแล้ว`, 'success');
  });
  document.getElementById('btn-layer-group')?.addEventListener('click', () => {
    const page = getSelectedPage();
    if (page && groupSelectedLayers(page.id)) {
      showToast('รวมกลุ่ม Layer เรียบร้อยแล้ว', 'success');
    }
  });
  document.getElementById('btn-layer-ungroup')?.addEventListener('click', () => {
    const page = getSelectedPage();
    if (page && ungroupLayers(page.id)) {
      showToast('แยกกลุ่ม Layer เรียบร้อยแล้ว');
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
        const count = await loadProjectFromFile(projects[0]);
        fitPageToViewport();
        showToast(`เปิดโปรเจกต์สำเร็จ (${count} หน้า)`, 'success');
      } catch (err) {
        showToast(`เปิดโปรเจกต์ไม่สำเร็จ: ${err.message || err}`, 'error');
      }
      return;
    }

    if (pdfs.length > 0) {
      await handlePdfImport(pdfs);
    }
    for (const img of imgs) {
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
      showToast(`คัดลอก ${count} Layer แล้ว (กด Ctrl+V เพื่อวาง)`);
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
      showToast(`ตัด ${count} Layer แล้ว (กด Ctrl+V เพื่อวาง)`);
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
      showToast(`วาง ${pasted.length} Layer เรียบร้อยแล้ว`, 'success');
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
          if (ungroupLayers(page.id)) showToast('แยกกลุ่ม Layer เรียบร้อยแล้ว');
        } else {
          if (groupSelectedLayers(page.id)) showToast('รวมกลุ่ม Layer เรียบร้อยแล้ว', 'success');
        }
      }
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
        setActiveTool('arrow');
      } else if (code === 'KeyH') {
        ensureAtLeastOnePage();
        setActiveTool('highlight');
      } else if (code === 'KeyW') {
        ensureAtLeastOnePage();
        setActiveTool('whiteout');
      } else if (code === 'KeyP') {
        ensureAtLeastOnePage();
        setActiveTool('draw');
      } else if (e.key === '+' || e.key === '=') setZoom(state.zoom + 0.15);
      else if (e.key === '-') setZoom(state.zoom - 0.15);
      else if (code === 'Digit0' || e.key === '0') fitPageToViewport();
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

  stage.addEventListener('contextmenu', (e) => {
    const page = getSelectedPage();
    if (!page) return;
    e.preventDefault();

    const layerNode = e.target.closest('.stage-layer');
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
    const left = Math.min(window.innerWidth - mw - 8, e.clientX);
    const top = Math.min(window.innerHeight - mh - 8, e.clientY);
    menu.style.left = `${Math.max(8, left)}px`;
    menu.style.top = `${Math.max(8, top)}px`;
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
      if (n) showToast(`คัดลอก ${n} Layer แล้ว`);
    } else if (act === 'cut') {
      const unlocked = getSelectedLayers().filter((l) => !l.locked).map((l) => l.id);
      const n = copySelectedLayers(page.id);
      if (n && unlocked.length) {
        deleteLayers(page.id, unlocked);
        showToast(`ตัด ${n} Layer แล้ว`);
      }
    } else if (act === 'paste') {
      const p = pasteClipboardLayers(page.id);
      if (p.length) showToast(`วาง ${p.length} Layer เรียบร้อยแล้ว`, 'success');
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
      if (groupSelectedLayers(page.id)) showToast('รวมกลุ่ม Layer เรียบร้อยแล้ว', 'success');
    } else if (act === 'ungroup') {
      if (ungroupLayers(page.id)) showToast('แยกกลุ่ม Layer เรียบร้อยแล้ว');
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
  if (meta) {
    const timeStr = new Date(meta.savedAt).toLocaleString('th-TH', {
      dateStyle: 'short',
      timeStyle: 'short',
    });
    metaEl.textContent = `${meta.pageCount} หน้า • ${meta.layerCount} Layers • บันทึกล่าสุด ${timeStr}`;
    bar.classList.remove('hidden');
  }

  btnRestore?.addEventListener('click', async () => {
    try {
      const count = await restoreAutosaveSnapshot();
      bar.classList.add('hidden');
      fitPageToViewport();
      showToast(`กู้คืนงานล่าสุดเรียบร้อย (${count} หน้า)`, 'success');
    } catch (err) {
      showToast(`ไม่สามารถกู้คืนงานได้: ${err.message || err}`, 'error');
    }
  });

  btnClear?.addEventListener('click', async () => {
    await clearAutosaveSnapshot();
    bar.classList.add('hidden');
    showToast('ล้างข้อมูล Auto-Save แล้ว');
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
    addBlankPage(true);
    showToast('เพิ่มหน้าเปล่า A4 แล้ว');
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
      showToast(`หมุน ${state.selectedPageIds.length} หน้าที่เลือกแล้ว`);
    }
  });

  document.getElementById('btn-grid-dup')?.addEventListener('click', () => {
    const ids = [...state.selectedPageIds];
    if (!ids.length) return;
    ids.forEach((pid) => duplicatePage(pid));
    showToast(`คัดลอก ${ids.length} หน้าแล้ว`);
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
    showToast(`ลบ ${count} หน้าแล้ว`);
    if (state.pages.length === 0) close();
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) {
      close();
    }
  });
}

/* ==================== Bootstrap ==================== */

document.addEventListener('DOMContentLoaded', () => {
  subscribe((_st, reason) => {
    renderAll(reason);
    scheduleAutosave(reason);
  });
  initBindings();
  initPageGridOrganizer();
  initBatchOverlayModal();
  initContextMenu();
  initPanelResizers();
  initCanvasInteractions();
  initAutosaveRecovery();
  renderAll('init');
});
