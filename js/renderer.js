/**
 * DOM Renderers for:
 *  - Left sidebar (Source PDF chips + Multi-select Page bar + Lazy-rendered draggable Page thumbnails)
 *  - Center stage (Base PDF canvas + interactive Layer nodes + Shapes + Connectors + Handles)
 *  - Right sidebar (Grouped Layers stack + Context-sensitive Properties Inspector with SVG align icons)
 *  - Topbar / Toolstrip / Statusbar states
 */

import {
  state,
  SHAPE_TYPES,
  LINE_TYPES,
  DEFAULT_FONT_SIZE,
  TOOL_KEEP_LABELS,
  getToolKeepGroup,
  isToolKeepActive,
  getSelectedPage,
  getSelectedLayer,
  getSelectedLayers,
  getDrawLayerStrokes,
  getEffectivePageSize,
  canUndo,
  canRedo,
  selectPage,
  selectLayer,
  selectGroup,
  rotatePage,
  duplicatePage,
  deletePage,
  reorderPage,
  reorderPagesBlock,
  updateLayer,
  updateLayersBatch,
  deleteLayer,
  reorderLayerIndex,
  reorderGroupBlock,
  toggleBaseLayerVisible,
  toggleGroupCollapsed,
  renameGroup,
  updateGroupMembers,
  ungroupLayers,
  alignSelectedLayers,
  distributeSelectedLayers,
  recordRecentColor,
  normalizeHyperlinkUrl,
  pushHistory,
} from './state.js';
import { renderBasePageToCanvas, renderCompositePageToCanvas } from './pdfEngine.js';
import {
  SHAPE_META,
  LINE_META,
  buildShapeSvgElement,
  computeConnectorGeometry,
  getArrowheadPoints,
  getDashArray,
} from './shapes.js';
import { startEyedropper } from './eyedropper.js';
import { openRemoveBgModal, openCropImageModal } from './imageTools.js';
import { t, getShapeLabel, getLineLabel, getToolKeepLabel } from './i18n.js';

const EYEDROPPER_ICON_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 22l1-1h3l9-9"/><path d="M3 21v-3l9-9"/><path d="M15 6l3-3a2.12 2.12 0 0 1 3 3l-3 3"/><path d="M12 6l6 6"/></svg>`;
const TRASH_ICON_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>`;

let lastBaseRenderKey = '';
let lastBaseContentKey = '';
let baseRenderSeq = 0;
let baseZoomRenderTimer = null;
let lastPropsSignature = '';
let isDraggingPropSlider = false;
let propSliderGuardBound = false;

function ensurePropSliderDragGuard() {
  if (propSliderGuardBound) return;
  const panel = document.getElementById('properties-panel');
  if (!panel) return;
  propSliderGuardBound = true;
  const onStart = (e) => {
    if (e.target && e.target.matches && e.target.matches('input[type="range"]')) {
      isDraggingPropSlider = true;
    }
  };
  const onEnd = () => {
    isDraggingPropSlider = false;
  };
  panel.addEventListener('pointerdown', onStart, true);
  panel.addEventListener('touchstart', onStart, { capture: true, passive: true });
  window.addEventListener('pointerup', onEnd, true);
  window.addEventListener('pointercancel', onEnd, true);
  window.addEventListener('touchend', onEnd, true);
  window.addEventListener('touchcancel', onEnd, true);
}

const FONT_OPTIONS = [
  { value: 'Sarabun', label: 'Sarabun (ไทย/EN)' },
  { value: 'Noto Sans Thai', label: 'Noto Sans Thai (ไทย/EN)' },
  { value: 'Kanit', label: 'Kanit (ไทย/EN)' },
  { value: 'Prompt', label: 'Prompt (ไทย/EN)' },
  { value: 'Inter', label: 'Inter (Sans)' },
  { value: 'Georgia', label: 'Georgia (Serif)' },
];

export function buildSmoothSvgPath(points, w, h) {
  if (!points || points.length === 0) return '';
  const pts = points.map((p) => ({ x: p.nx * w, y: p.ny * h }));
  if (pts.length === 1) {
    return `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)} l 0.1 0.1`;
  }
  let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const midX = (pts[i].x + pts[i + 1].x) / 2;
    const midY = (pts[i].y + pts[i + 1].y) / 2;
    d += ` Q ${pts[i].x.toFixed(2)} ${pts[i].y.toFixed(2)} ${midX.toFixed(2)} ${midY.toFixed(2)}`;
  }
  const last = pts[pts.length - 1];
  d += ` L ${last.x.toFixed(2)} ${last.y.toFixed(2)}`;
  return d;
}

function getLayerTypeBadge(layer) {
  if (layer.type === 'text') return 'T';
  if (layer.type === 'image') return '🖼';
  if (layer.type === 'highlight' || (layer.type === 'draw' && layer.isHighlighter)) return '🖍';
  if (layer.type === 'draw') return '✎';
  if (layer.type === 'line') {
    if (layer.arrowStart === 'arrow' && layer.arrowEnd === 'arrow') return '⤢';
    if (layer.arrowEnd === 'arrow' || layer.arrowStart === 'arrow') return '↗';
    return '╱';
  }
  return SHAPE_META[layer.type]?.badge || '▭';
}

/* ==================== Topbar, Toolstrip & Statusbar ==================== */

export function renderChrome() {
  const btnUndo = document.getElementById('btn-undo');
  const btnRedo = document.getElementById('btn-redo');
  const btnExport = document.getElementById('btn-export-pdf');
  const btnSave = document.getElementById('btn-save-project');
  const btnBatch = document.getElementById('btn-batch-overlay');
  const btnExpandPages = document.getElementById('btn-expand-pages');
  const zoomReadout = document.getElementById('btn-zoom-fit');
  const statusPage = document.getElementById('status-page-info');
  const statusTool = document.getElementById('status-tool-hint');
  const statusCursor = document.getElementById('status-cursor-info');

  if (btnUndo) btnUndo.disabled = !canUndo();
  if (btnRedo) btnRedo.disabled = !canRedo();
  if (btnExport) btnExport.disabled = state.pages.length === 0;
  if (btnSave) btnSave.disabled = state.pages.length === 0;
  if (btnBatch) btnBatch.disabled = state.pages.length === 0;
  if (btnExpandPages) btnExpandPages.disabled = state.pages.length === 0;
  const zoomPct = Math.round(state.zoom * 100);
  if (zoomReadout) zoomReadout.textContent = `${zoomPct}%`;
  if (statusCursor) statusCursor.textContent = `${zoomPct}%`;
  document.getElementById('btn-zoom-100')?.classList.toggle('active', zoomPct === 100);
  document.getElementById('btn-more-zoom-100')?.classList.toggle('active', zoomPct === 100);

  // Sync adaptive More Sheet controls & zoom readout
  const moreZoomFit = document.getElementById('btn-more-zoom-fit');
  const morePageGrid = document.getElementById('btn-more-page-grid');
  const moreBatch = document.getElementById('btn-more-batch');
  const moreSave = document.getElementById('btn-more-save-project');
  if (moreZoomFit) moreZoomFit.textContent = `${Math.round(state.zoom * 100)}%`;
  if (morePageGrid) morePageGrid.disabled = state.pages.length === 0;
  if (moreBatch) moreBatch.disabled = state.pages.length === 0;
  if (moreSave) moreSave.disabled = state.pages.length === 0;

  // Sync Mobile Bottom Nav badges, Floating Page Switcher Pill & Floating Touch Selection Bar
  const mobilePageBadge = document.getElementById('mobile-page-badge');
  if (mobilePageBadge) mobilePageBadge.textContent = String(state.pages.length);

  const selPage = getSelectedPage();
  const selPageIdx = selPage ? state.pages.findIndex((p) => p.id === selPage.id) : -1;
  const pageSwitcher = document.getElementById('adaptive-page-switcher');
  const btnPagePrev = document.getElementById('btn-page-prev');
  const btnPageNext = document.getElementById('btn-page-next');
  const btnPageIndicator = document.getElementById('btn-page-indicator');
  if (pageSwitcher) {
    const hasPages = state.pages.length > 0;
    pageSwitcher.classList.toggle('hidden', !hasPages);
    if (hasPages) {
      if (btnPageIndicator) {
        btnPageIndicator.textContent = t('switcher.pageOf', { cur: selPageIdx + 1, total: state.pages.length });
      }
      if (btnPagePrev) btnPagePrev.disabled = selPageIdx <= 0;
      if (btnPageNext) btnPageNext.disabled = selPageIdx < 0 || selPageIdx >= state.pages.length - 1;
    }
  }
  const selLayers = getSelectedLayers();
  const layerCount = selPage ? selPage.layers.length : 0;
  const mobileLayerBadge = document.getElementById('mobile-layer-badge');
  const drawerLayerCount = document.getElementById('drawer-layer-count');
  const mobilePropsDot = document.getElementById('mobile-props-dot');
  if (mobileLayerBadge) mobileLayerBadge.textContent = String(layerCount);
  if (drawerLayerCount) drawerLayerCount.textContent = String(layerCount);
  if (mobilePropsDot) mobilePropsDot.classList.toggle('hidden', selLayers.length === 0);

  const touchSelBar = document.getElementById('touch-selection-bar');
  const btnTouchEditText = document.getElementById('btn-touch-edit-text');
  const btnTouchDel = document.getElementById('btn-touch-del');
  if (touchSelBar) {
    const showBar = Boolean(selPage && selLayers.length > 0 && state.activeTool === 'select');
    touchSelBar.classList.toggle('hidden', !showBar);
    if (showBar && btnTouchEditText) {
      const primary = selLayers.length === 1 ? selLayers[0] : null;
      const canEditText = Boolean(
        primary && !primary.locked && (primary.type === 'text' || SHAPE_TYPES.includes(primary.type))
      );
      btnTouchEditText.classList.toggle('hidden', !canEditText);
    }
    if (showBar && btnTouchDel) {
      btnTouchDel.disabled = !selLayers.some((l) => !l.locked);
    }
  }

  // Direct tool buttons
  document.querySelectorAll('.tool-btn[data-tool]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tool === state.activeTool);
  });

  // Shapes split button active state & label (left = use immediately, right caret = pick shape)
  const shapesDropdown = document.getElementById('shapes-dropdown');
  const btnShapeUse = document.getElementById('btn-shape-use');
  const shapeLabel = document.getElementById('shape-menu-label');
  const shapeIconSlot = document.getElementById('shape-menu-icon');
  const isShapeActive = SHAPE_TYPES.includes(state.activeTool);
  if (shapesDropdown) shapesDropdown.classList.toggle('active', isShapeActive);
  const activeShapeLabel = getShapeLabel(state.activeShapeTool || 'rect');
  if (btnShapeUse) btnShapeUse.title = t('tool.shapeUseTitle', { name: activeShapeLabel });
  document.querySelectorAll('.shape-option[data-tool]').forEach((opt) => {
    const active = opt.dataset.tool === state.activeShapeTool;
    opt.classList.toggle('active', active);
    if (active && shapeIconSlot) {
      const svg = opt.querySelector('svg');
      if (svg) shapeIconSlot.innerHTML = svg.outerHTML.replace(/width="20"/g, 'width="16"').replace(/height="20"/g, 'height="16"');
    }
  });
  if (shapeLabel) {
    shapeLabel.textContent = activeShapeLabel || t('tool.shape');
  }

  // Lines split button active state & label (left = use immediately, right caret = pick line/arrow)
  const linesDropdown = document.getElementById('lines-dropdown');
  const btnLineUse = document.getElementById('btn-line-use');
  const lineLabel = document.getElementById('line-menu-label');
  const lineIconSlot = document.getElementById('line-menu-icon');
  const isLineActive = LINE_TYPES.includes(state.activeTool);
  if (linesDropdown) linesDropdown.classList.toggle('active', isLineActive);
  const activeLineLabel = getLineLabel(state.activeLineTool || 'curvedArrow');
  if (btnLineUse) btnLineUse.title = t('tool.lineUseTitle', { name: activeLineLabel });
  document.querySelectorAll('.line-option[data-tool]').forEach((opt) => {
    const active = opt.dataset.tool === state.activeLineTool;
    opt.classList.toggle('active', active);
    if (active && lineIconSlot) {
      const svg = opt.querySelector('svg');
      if (svg) lineIconSlot.innerHTML = svg.outerHTML.replace(/width="20"/g, 'width="16"').replace(/height="20"/g, 'height="16"');
    }
  });
  if (lineLabel) {
    lineLabel.textContent = activeLineLabel || t('tool.line');
  }

  const isGeneralColorTool =
    state.activeTool === 'text' || SHAPE_TYPES.includes(state.activeTool) || LINE_TYPES.includes(state.activeTool);

  const toolOptionsBar = document.getElementById('tool-options-bar');
  if (toolOptionsBar) {
    const hasToolOptions = ['highlight', 'eraser', 'draw'].includes(state.activeTool) || isGeneralColorTool;
    toolOptionsBar.classList.toggle('hidden', !hasToolOptions);
  }

  const syncQuickSwatches = (targetKey, activeHex) => {
    const norm = String(activeHex || '').toLowerCase();
    document.querySelectorAll(`.quick-color-presets[data-preset-target="${targetKey}"] .quick-swatch`).forEach((btn) => {
      btn.classList.toggle('active', (btn.dataset.color || '').toLowerCase() === norm);
    });
  };

  const hlQuick = document.getElementById('highlight-quick-options');
  if (hlQuick) {
    const isHl = state.activeTool === 'highlight';
    hlQuick.classList.toggle('hidden', !isHl);
    const isPen = state.highlightSettings.mode === 'pen';
    document.getElementById('btn-hl-mode-shape')?.classList.toggle('active', !isPen);
    document.getElementById('btn-hl-mode-pen')?.classList.toggle('active', isPen);
    document.getElementById('quick-hl-width-wrap')?.classList.toggle('hidden', !isPen);
    const hlColor = document.getElementById('quick-hl-color');
    const hlWidth = document.getElementById('quick-hl-width');
    const hlWidthVal = document.getElementById('quick-hl-width-val');
    if (hlColor && hlColor.value !== state.highlightSettings.color) {
      hlColor.value = state.highlightSettings.color;
    }
    if (hlWidth && Number(hlWidth.value) !== state.highlightSettings.strokeWidth) {
      hlWidth.value = String(state.highlightSettings.strokeWidth);
    }
    if (hlWidthVal) hlWidthVal.textContent = `${state.highlightSettings.strokeWidth}px`;
    if (isHl) syncQuickSwatches('highlight', state.highlightSettings.color);
  }

  const drawQuick = document.getElementById('draw-quick-options');
  if (drawQuick) {
    const isDraw = state.activeTool === 'draw';
    drawQuick.classList.toggle('hidden', !isDraw);
    const drawColorInp = document.getElementById('quick-draw-color');
    if (drawColorInp && drawColorInp.value !== state.drawSettings.color) {
      drawColorInp.value = state.drawSettings.color;
    }
    if (isDraw) syncQuickSwatches('draw', state.drawSettings.color);
  }

  const genColorQuick = document.getElementById('general-color-quick-options');
  if (genColorQuick) {
    genColorQuick.classList.toggle('hidden', !isGeneralColorTool);
    if (isGeneralColorTool) {
      const lbl = document.getElementById('general-color-label');
      const inp = document.getElementById('quick-general-color');
      let curHex = state.toolColors?.shapeStroke || '#4f46e5';
      if (state.activeTool === 'text') {
        if (lbl) lbl.textContent = t('tool.colorText');
        curHex = state.toolColors?.text || '#111827';
      } else if (LINE_TYPES.includes(state.activeTool)) {
        if (lbl) lbl.textContent = t('tool.colorLine');
        curHex = state.toolColors?.line || '#1e293b';
      } else {
        if (lbl) lbl.textContent = t('tool.colorShapeStroke');
        curHex = state.toolColors?.shapeStroke || '#4f46e5';
      }
      if (inp && inp.value !== curHex) inp.value = curHex;
      syncQuickSwatches('general', curHex);
    }
  }

  const eraserQuick = document.getElementById('eraser-quick-options');
  if (eraserQuick) {
    const isEraser = state.activeTool === 'eraser';
    eraserQuick.classList.toggle('hidden', !isEraser);
    const isPartial = state.eraserSettings.mode === 'partial';
    document.getElementById('btn-eraser-mode-stroke')?.classList.toggle('active', !isPartial);
    document.getElementById('btn-eraser-mode-partial')?.classList.toggle('active', isPartial);
    const erSize = document.getElementById('quick-eraser-size');
    const erSizeVal = document.getElementById('quick-eraser-size-val');
    if (erSize && Number(erSize.value) !== state.eraserSettings.size) {
      erSize.value = String(state.eraserSettings.size);
    }
    if (erSizeVal) erSizeVal.textContent = `${state.eraserSettings.size}px`;
  }
  const eraserCursor = document.getElementById('eraser-cursor');
  if (eraserCursor && state.activeTool !== 'eraser') {
    eraserCursor.classList.add('hidden');
  }

  // Sync Per-Tool Sticky / Auto-Reset toggle button (Toolstrip + More Sheet)
  const btnToolLock = document.getElementById('btn-tool-lock-mode');
  const toolLockLabel = document.getElementById('tool-lock-label');
  const toolLockIcon = document.getElementById('tool-lock-icon');
  const activeGroup = getToolKeepGroup(state.activeTool);
  if (activeGroup) {
    const keepActive = isToolKeepActive(state.activeTool);
    const groupName = getToolKeepLabel(activeGroup);
    if (btnToolLock) {
      btnToolLock.classList.toggle('keep-active', keepActive);
      btnToolLock.title = keepActive
        ? t('tool.keepActiveTitle', { name: groupName })
        : t('tool.autoResetTitle', { name: groupName });
    }
    if (toolLockLabel) {
      toolLockLabel.textContent = keepActive ? t('tool.keep') : t('tool.autoReset');
    }
    if (toolLockIcon) {
      toolLockIcon.innerHTML = keepActive
        ? '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>'
        : '<polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>';
    }
  } else {
    if (btnToolLock) {
      btnToolLock.classList.remove('keep-active');
      btnToolLock.title = t('tool.keepSettingsTitle');
    }
    if (toolLockLabel) {
      toolLockLabel.textContent = t('tool.keepSettings');
    }
    if (toolLockIcon) {
      toolLockIcon.innerHTML =
        '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/>' +
        '<line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/>' +
        '<line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/>' +
        '<line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>';
    }
  }

  const page = getSelectedPage();
  const pageIdx = page ? state.pages.findIndex((p) => p.id === page.id) : -1;
  if (statusPage) {
    if (!page) {
      statusPage.textContent = t('status.noPages');
    } else {
      const { width, height } = getEffectivePageSize(page);
      const srcName = page.sourceId && state.sources[page.sourceId]
        ? state.sources[page.sourceId].name
        : (page.pageLabel || t('page.blankA4'));
      const multiSuffix = state.selectedPageIds.length > 1
        ? t('status.multiSuffix', { n: state.selectedPageIds.length })
        : '';
      statusPage.textContent = t('status.pageInfo', {
        cur: pageIdx + 1,
        total: state.pages.length,
        multi: multiSuffix,
        src: srcName,
        w: Math.round(width),
        h: Math.round(height),
        layers: page.layers.length,
      });
    }
  }

  if (statusTool) {
    let hint = '';
    if (state.pages.length === 0) {
      hint = t('status.emptyHint');
    } else if (state.activeTool === 'select') {
      hint = t('status.hintSelect');
    } else if (state.activeTool === 'text') {
      hint = t('status.hintText');
    } else if (SHAPE_TYPES.includes(state.activeTool)) {
      hint = t('status.hintShape', { shape: getShapeLabel(state.activeTool) });
    } else if (LINE_TYPES.includes(state.activeTool)) {
      hint = t('status.hintLine');
    } else if (state.activeTool === 'highlight') {
      hint = state.highlightSettings.mode === 'pen' ? t('status.hintHlPen') : t('status.hintHlBox');
    } else if (state.activeTool === 'eraser') {
      hint = state.eraserSettings.mode === 'partial' ? t('status.hintEraserPartial') : t('status.hintEraserStroke');
    } else if (state.activeTool === 'draw') {
      hint = t('status.hintDraw');
    }
    statusTool.textContent = hint;
  }
}

/* ==================== Left Sidebar: Sources & Multi-Selectable Pages ==================== */

let draggedPageIds = [];

// Lazy sequential composite thumbnail queue (Base PDF + ALL visible layers) so thumbnails always show the live page result
const thumbQueue = [];
let thumbQueueRunning = false;
let thumbObserver = null;
let thumbRefreshTimer = null;

function hashStr(h, str) {
  const s = String(str ?? '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Compute a deterministic fingerprint of a page's current visual output
 * (base page + dimensions + rotation + every visible layer's geometry & styling).
 */
function computePageThumbKey(page) {
  let h = 2166136261;
  const layers = Array.isArray(page.layers) ? page.layers : [];
  for (let i = 0; i < layers.length; i++) {
    const l = layers[i];
    if (!l || l.visible === false) continue;
    h = hashStr(
      h,
      `${i}|${l.id}|${l.type}|${Math.round((l.x || 0) * 10)},${Math.round((l.y || 0) * 10)},${Math.round((l.width || 0) * 10)},${Math.round((l.height || 0) * 10)}|${Math.round((l.rotation || 0) * 10)}|${Math.round((l.opacity ?? 1) * 100)}`
    );
    if (l.type === 'text') {
      h = hashStr(h, `${l.text || ''}|${l.fontFamily}|${l.fontSize}|${l.fontWeight}|${l.fontStyle}|${l.underline ? 1 : 0}|${l.color}|${l.bgColor}|${l.align}|${l.vAlign}|${l.lineHeight}|${l.padding}`);
    } else if (l.type === 'image') {
      const src = l.src || '';
      h = hashStr(h, `${l.borderRadius || 0}|${src.length}|${src.slice(0, 24)}|${src.slice(-24)}`);
    } else if (l.type === 'line') {
      h = hashStr(
        h,
        `${Math.round((l.x1 || 0) * 10)},${Math.round((l.y1 || 0) * 10)},${Math.round((l.x2 || 0) * 10)},${Math.round((l.y2 || 0) * 10)}|${l.route}|${l.curveStyle}|${l.curveOffset}|${l.cp1Offset?.dx},${l.cp1Offset?.dy}|${l.cp2Offset?.dx},${l.cp2Offset?.dy}|${l.arrowStart}|${l.arrowEnd}|${l.dash}|${l.stroke}|${l.strokeWidth}`
      );
    } else if (l.type === 'draw') {
      const strokes = getDrawLayerStrokes(l);
      h = hashStr(h, `dr:${strokes.length}`);
      for (let s = 0; s < strokes.length; s++) {
        const st = strokes[s];
        const pts = st.points || [];
        const first = pts[0];
        const mid = pts[Math.floor(pts.length / 2)];
        const last = pts[pts.length - 1];
        h = hashStr(
          h,
          `${st.stroke}|${st.strokeWidth}|${pts.length}|${first ? `${Math.round(first.nx * 1000)},${Math.round(first.ny * 1000)}` : ''}|${mid ? `${Math.round(mid.nx * 1000)},${Math.round(mid.ny * 1000)}` : ''}|${last ? `${Math.round(last.nx * 1000)},${Math.round(last.ny * 1000)}` : ''}`
        );
      }
    } else {
      h = hashStr(
        h,
        `${l.fill}|${l.stroke}|${l.strokeWidth}|${l.borderRadius}|${l.label || ''}|${l.labelFontFamily}|${l.labelFontSize}|${l.labelFontWeight}|${l.labelColor}|${l.labelAlign}|${l.labelVAlign}`
      );
    }
  }
  return `${page.sourceId || 'blank'}:${page.sourcePageIndex}:${Math.round(page.baseWidth || 0)}x${Math.round(page.baseHeight || 0)}:${page.rotation || 0}:${page.baseVisible !== false ? 1 : 0}:${h.toString(36)}`;
}

function enqueueThumbRender(page, canvas, scale) {
  const key = computePageThumbKey(page);
  if (canvas.dataset.renderedKey === key || canvas.dataset.queuedKey === key) return;
  canvas.dataset.queuedKey = key;
  thumbQueue.push({ pageId: page.id, canvas, scale, key });
  if (!thumbQueueRunning) {
    drainThumbQueue();
  }
}

async function drainThumbQueue() {
  thumbQueueRunning = true;
  while (thumbQueue.length > 0) {
    const item = thumbQueue.shift();
    if (!item.canvas.isConnected) continue;
    const latestPage = state.pages.find((p) => p.id === item.pageId);
    if (!latestPage) continue;
    const latestKey = computePageThumbKey(latestPage);
    if (item.canvas.dataset.renderedKey === latestKey) {
      item.canvas.dataset.queuedKey = '';
      continue;
    }
    try {
      await renderCompositePageToCanvas(latestPage, item.canvas, item.scale);
      item.canvas.dataset.rendered = '1';
      item.canvas.dataset.renderedKey = latestKey;
      item.canvas.dataset.renderKey = latestKey;
    } catch (_) {
      /* ignore cancelled/detached */
    } finally {
      if (item.canvas.dataset.queuedKey === item.key) {
        item.canvas.dataset.queuedKey = '';
      }
    }
  }
  thumbQueueRunning = false;
}

function refreshPageThumbnailsInPlace(pageId) {
  if (!pageId) return;
  const page = state.pages.find((p) => p.id === pageId);
  if (!page) return;
  const renderKey = computePageThumbKey(page);
  const { width, height } = getEffectivePageSize(page);

  // Update Left Sidebar thumbnail canvas in-place without rebuilding DOM
  const sidebarCanvas = document.querySelector(`#pages-list .page-card[data-page-id="${pageId}"] canvas.page-thumb-canvas`);
  if (sidebarCanvas && sidebarCanvas.dataset.renderedKey !== renderKey) {
    const thumbScale = Math.min(180 / width, 155 / height);
    sidebarCanvas.style.width = `${Math.round(width * thumbScale)}px`;
    sidebarCanvas.style.height = `${Math.round(height * thumbScale)}px`;
    sidebarCanvas.dataset.renderKey = renderKey;
    enqueueThumbRender(page, sidebarCanvas, thumbScale);
  }

  // Update Page Grid thumbnail canvas in-place if Page Grid modal is open
  const gridModal = document.getElementById('page-grid-modal');
  if (gridModal && !gridModal.classList.contains('hidden')) {
    const gridCanvas = document.querySelector(`#page-grid-body .grid-page-card[data-page-id="${pageId}"] canvas.grid-thumb-canvas`);
    if (gridCanvas && gridCanvas.dataset.renderedKey !== renderKey) {
      const scale = Math.min(240 / width, 200 / height);
      gridCanvas.dataset.renderKey = renderKey;
      enqueueThumbRender(page, gridCanvas, scale);
    }
  }
}

function scheduleActivePageThumbRefresh() {
  clearTimeout(thumbRefreshTimer);
  thumbRefreshTimer = setTimeout(() => {
    if (state.selectedPageId) {
      refreshPageThumbnailsInPlace(state.selectedPageId);
    }
  }, 180);
}

function getThumbObserver(rootEl) {
  if (thumbObserver) thumbObserver.disconnect();
  thumbObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const canvas = entry.target;
        const pageId = canvas.dataset.pageId;
        const page = state.pages.find((p) => p.id === pageId);
        if (page) {
          const { width, height } = getEffectivePageSize(page);
          const thumbScale = Math.min(180 / width, 155 / height);
          enqueueThumbRender(page, canvas, thumbScale);
        }
        thumbObserver.unobserve(canvas);
      }
    },
    { root: rootEl, rootMargin: '240px 0px' }
  );
  return thumbObserver;
}

export function renderLeftSidebar() {
  const badge = document.getElementById('page-count-badge');
  const sourcesBar = document.getElementById('source-files-bar');
  const multiBar = document.getElementById('multi-page-bar');
  const multiCount = document.getElementById('multi-page-count');
  const pagesList = document.getElementById('pages-list');

  badge.textContent = t('sidebar.pageCount', { n: state.pages.length });

  // Multi-page action bar
  if (multiBar && multiCount) {
    const selCount = state.selectedPageIds.length;
    multiBar.classList.toggle('hidden', selCount < 2);
    if (selCount >= 2) {
      multiCount.textContent = t('sidebar.multiSelected', { n: selCount });
    }
  }

  // Source PDF chips
  const activeSourceIds = new Set(state.pages.map((p) => p.sourceId).filter(Boolean));
  const usedSources = state.sourceOrder
    .filter((sid) => activeSourceIds.has(sid) && state.sources[sid])
    .map((sid) => state.sources[sid]);

  if (usedSources.length > 0) {
    sourcesBar.classList.remove('hidden');
    sourcesBar.innerHTML = '';
    for (const src of usedSources) {
      const chip = document.createElement('div');
      chip.className = 'source-chip';
      chip.title = `${src.name} (${t('sidebar.pageCount', { n: src.pageCount })})`;
      chip.innerHTML = `<span class="source-chip-dot" style="background:${src.color}"></span><span class="source-chip-name"></span>`;
      chip.querySelector('.source-chip-name').textContent = src.name;
      sourcesBar.appendChild(chip);
    }
  } else {
    sourcesBar.classList.add('hidden');
    sourcesBar.innerHTML = '';
  }

  // Pages list
  if (state.pages.length === 0) {
    pagesList.innerHTML = `
      <div class="empty-sidebar-hint">
        <p>${t('sidebar.emptyTitle')}</p>
        <small>${t('sidebar.emptyDesc')}</small>
      </div>
    `;
    return;
  }

  // Reuse existing thumb canvases by page id so updates double-buffer seamlessly with zero flicker
  const prevThumbMap = new Map();
  pagesList.querySelectorAll('.page-card').forEach((card) => {
    const pid = card.dataset.pageId;
    const canvas = card.querySelector('canvas.page-thumb-canvas');
    if (pid && canvas) {
      prevThumbMap.set(pid, { canvas, key: canvas.dataset.renderedKey || '' });
    }
  });

  pagesList.innerHTML = '';
  const observer = getThumbObserver(pagesList);
  const selectedPageSet = new Set(state.selectedPageIds);

  state.pages.forEach((page, index) => {
    const isPrimary = page.id === state.selectedPageId;
    const isMulti = selectedPageSet.has(page.id);

    const card = document.createElement('div');
    card.className = `page-card${isPrimary ? ' selected' : ''}${isMulti ? ' multi-selected' : ''}`;
    card.dataset.pageId = page.id;
    card.dataset.pageIndex = String(index);
    card.draggable = true;

    const src = page.sourceId ? state.sources[page.sourceId] : null;
    const srcColor = src ? src.color : '#64748b';
    const srcLabel = src ? src.name : (page.pageLabel || t('page.blankA4'));

    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'page-thumb-wrap';

    const renderKey = computePageThumbKey(page);
    const { width, height } = getEffectivePageSize(page);
    const thumbScale = Math.min(180 / width, 155 / height);
    const cached = prevThumbMap.get(page.id);
    let thumbCanvas;
    if (cached && cached.canvas) {
      thumbCanvas = cached.canvas;
      thumbCanvas.style.width = `${Math.round(width * thumbScale)}px`;
      thumbCanvas.style.height = `${Math.round(height * thumbScale)}px`;
      if (cached.key !== renderKey) {
        thumbCanvas.dataset.renderKey = renderKey;
        thumbCanvas.dataset.queuedKey = '';
        observer.observe(thumbCanvas);
      }
    } else {
      thumbCanvas = document.createElement('canvas');
      thumbCanvas.className = 'page-thumb-canvas';
      thumbCanvas.dataset.renderKey = renderKey;
      thumbCanvas.dataset.pageId = page.id;
      thumbCanvas.style.width = `${Math.round(width * thumbScale)}px`;
      thumbCanvas.style.height = `${Math.round(height * thumbScale)}px`;
      observer.observe(thumbCanvas);
    }
    thumbWrap.appendChild(thumbCanvas);

    if (isMulti && state.selectedPageIds.length > 1) {
      const check = document.createElement('span');
      check.className = 'page-check-pill';
      check.textContent = '✓';
      thumbWrap.appendChild(check);
    }

    if (page.layers.length > 0) {
      const pill = document.createElement('span');
      pill.className = 'page-layer-pill';
      pill.textContent = `${page.layers.length} L`;
      pill.title = t('page.layersOnPage', { n: page.layers.length });
      thumbWrap.appendChild(pill);
    }

    const footer = document.createElement('div');
    footer.className = 'page-card-footer';

    const meta = document.createElement('div');
    meta.className = 'page-meta';
    meta.innerHTML = `
      <span class="page-num-badge">${index + 1}</span>
      <span class="page-source-dot" style="background:${srcColor}"></span>
      <span class="page-source-label"></span>
    `;
    meta.querySelector('.page-source-label').textContent = srcLabel;
    meta.querySelector('.page-source-label').title = srcLabel;

    const actions = document.createElement('div');
    actions.className = 'page-card-actions';

    // Touch-friendly page reorder buttons (shown on touch/tablet/mobile via CSS)
    if (state.pages.length > 1) {
      const reorderWrap = document.createElement('span');
      reorderWrap.className = 'page-touch-reorder';

      const btnMovePrev = document.createElement('button');
      btnMovePrev.className = 'btn-icon-sm';
      btnMovePrev.title = t('page.moveUp');
      btnMovePrev.textContent = '↑';
      btnMovePrev.disabled = index === 0;
      btnMovePrev.addEventListener('click', (e) => {
        e.stopPropagation();
        if (index > 0) reorderPage(index, index - 1);
      });

      const btnMoveNext = document.createElement('button');
      btnMoveNext.className = 'btn-icon-sm';
      btnMoveNext.title = t('page.moveDown');
      btnMoveNext.textContent = '↓';
      btnMoveNext.disabled = index === state.pages.length - 1;
      btnMoveNext.addEventListener('click', (e) => {
        e.stopPropagation();
        if (index < state.pages.length - 1) reorderPage(index, index + 1);
      });

      reorderWrap.append(btnMovePrev, btnMoveNext);
      actions.appendChild(reorderWrap);
    }

    const btnRot = document.createElement('button');
    btnRot.className = 'btn-icon-sm';
    btnRot.title = t('page.rotate90');
    btnRot.textContent = '↻';
    btnRot.addEventListener('click', (e) => {
      e.stopPropagation();
      rotatePage(page.id, 90);
    });

    const btnDup = document.createElement('button');
    btnDup.className = 'btn-icon-sm';
    btnDup.title = t('page.duplicate');
    btnDup.textContent = '⧉';
    btnDup.addEventListener('click', (e) => {
      e.stopPropagation();
      duplicatePage(page.id);
    });

    const btnDel = document.createElement('button');
    btnDel.className = 'btn-icon-sm danger';
    btnDel.title = t('page.delete');
    btnDel.textContent = '✕';
    btnDel.addEventListener('click', (e) => {
      e.stopPropagation();
      deletePage(page.id);
    });

    actions.append(btnRot, btnDup, btnDel);
    footer.append(meta, actions);
    card.append(thumbWrap, footer);

    // Click supports Ctrl / Shift multi-select
    card.addEventListener('click', (e) => {
      selectPage(page.id, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey });
    });

    // Drag & Drop Reorder (supports single OR multi-selected pages block!)
    card.addEventListener('dragstart', (e) => {
      if (selectedPageSet.has(page.id) && state.selectedPageIds.length > 1) {
        draggedPageIds = [...state.selectedPageIds];
        pagesList.querySelectorAll('.page-card.multi-selected').forEach((c) => c.classList.add('dragging'));
      } else {
        draggedPageIds = [page.id];
        card.classList.add('dragging');
      }
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', `pages:${draggedPageIds.join(',')}`);
    });
    card.addEventListener('dragend', () => {
      draggedPageIds = [];
      pagesList.querySelectorAll('.page-card').forEach((c) => {
        c.classList.remove('dragging', 'drag-over-top', 'drag-over-bottom');
      });
    });
    card.addEventListener('dragover', (e) => {
      if (!draggedPageIds.length || draggedPageIds.includes(page.id)) return;
      e.preventDefault();
      const rect = card.getBoundingClientRect();
      const isTop = e.clientY < rect.top + rect.height / 2;
      card.classList.toggle('drag-over-top', isTop);
      card.classList.toggle('drag-over-bottom', !isTop);
    });
    card.addEventListener('dragleave', (e) => {
      if (card.contains(e.relatedTarget)) return;
      card.classList.remove('drag-over-top', 'drag-over-bottom');
    });
    card.addEventListener('drop', (e) => {
      if (!draggedPageIds.length || draggedPageIds.includes(page.id)) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = card.getBoundingClientRect();
      const placeAfter = card.classList.contains('drag-over-bottom')
        ? true
        : card.classList.contains('drag-over-top')
          ? false
          : e.clientY >= rect.top + rect.height / 2;
      if (draggedPageIds.length === 1) {
        const fromIdx = state.pages.findIndex((p) => p.id === draggedPageIds[0]);
        let targetIdx = placeAfter ? index + 1 : index;
        if (fromIdx < targetIdx) targetIdx -= 1;
        reorderPage(fromIdx, targetIdx);
      } else {
        reorderPagesBlock(draggedPageIds, index, placeAfter);
      }
    });

    pagesList.appendChild(card);
  });
}

/* ==================== Center Stage: Base PDF + Interactive Layers ==================== */

export function applyLayerNodeStyle(node, layer, zoom) {
  node.style.left = `${layer.x * zoom}px`;
  node.style.top = `${layer.y * zoom}px`;
  node.style.width = `${layer.width * zoom}px`;
  node.style.height = `${layer.height * zoom}px`;
  node.style.opacity = String(layer.opacity ?? 1);
  node.style.transform = layer.type !== 'line' && layer.rotation ? `rotate(${layer.rotation}deg)` : '';
  node.classList.toggle('hidden-layer', layer.visible === false);
  node.classList.toggle('locked', Boolean(layer.locked));
}

export function updateConnectorNodeSvg(node, layer, zoom) {
  applyLayerNodeStyle(node, layer, zoom);
  const svg = node.querySelector('svg.layer-connector-svg');
  if (!svg) return;

  const w = Math.max(1, layer.width);
  const h = Math.max(1, layer.height);
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);

  const lx1 = layer.x1 - layer.x;
  const ly1 = layer.y1 - layer.y;
  const lx2 = layer.x2 - layer.x;
  const ly2 = layer.y2 - layer.y;

  const sw = layer.strokeWidth || 2.5;
  const color = layer.stroke || '#1e293b';
  const len = Math.hypot(lx2 - lx1, ly2 - ly1);

  const geom = computeConnectorGeometry(lx1, ly1, lx2, ly2, {
    route: layer.route || 'straight',
    startBind: layer.startBind,
    endBind: layer.endBind,
    strokeWidth: sw,
    arrowStart: layer.arrowStart,
    arrowEnd: layer.arrowEnd,
    curveStyle: layer.curveStyle || 'free',
    curveOffset: layer.curveOffset,
    cp1Offset: layer.cp1Offset,
    cp2Offset: layer.cp2Offset,
  });

  const hitPath = svg.querySelector('.connector-hit-area');
  const mainPath = svg.querySelector('.connector-main-line');
  const headStart = svg.querySelector('.connector-head-start');
  const headEnd = svg.querySelector('.connector-head-end');
  const guide1 = svg.querySelector('.connector-guide-1');
  const guide2 = svg.querySelector('.connector-guide-2');

  if (hitPath) {
    hitPath.setAttribute('d', geom.hitD);
    hitPath.setAttribute('stroke-width', String(Math.max(14, sw + 10)));
  }

  if (mainPath) {
    mainPath.setAttribute('d', geom.d);
    mainPath.setAttribute('stroke', color);
    mainPath.setAttribute('stroke-width', String(sw));
    const dashArr = getDashArray(layer.dash, sw);
    if (dashArr.length) mainPath.setAttribute('stroke-dasharray', dashArr.join(' '));
    else mainPath.removeAttribute('stroke-dasharray');
  }

  if (headEnd) {
    if (layer.arrowEnd === 'arrow' && len > 2) {
      const pts = getArrowheadPoints(lx2, ly2, geom.endAng, sw);
      headEnd.setAttribute('points', pts.map(([px, py]) => `${px.toFixed(2)},${py.toFixed(2)}`).join(' '));
      headEnd.setAttribute('fill', color);
      headEnd.style.display = '';
    } else {
      headEnd.style.display = 'none';
    }
  }

  if (headStart) {
    if (layer.arrowStart === 'arrow' && len > 2) {
      const pts = getArrowheadPoints(lx1, ly1, geom.startAng, sw);
      headStart.setAttribute('points', pts.map(([px, py]) => `${px.toFixed(2)},${py.toFixed(2)}`).join(' '));
      headStart.setAttribute('fill', color);
      headStart.style.display = '';
    } else {
      headStart.style.display = 'none';
    }
  }

  const isFreeCurveSelected =
    node.classList.contains('selected') &&
    (layer.route || 'straight') === 'curved' &&
    (layer.curveStyle || 'arch') === 'free' &&
    geom.cp1 &&
    geom.cp2;
  if (guide1 && guide2) {
    if (isFreeCurveSelected) {
      guide1.setAttribute('x1', String(lx1));
      guide1.setAttribute('y1', String(ly1));
      guide1.setAttribute('x2', String(geom.cp1.x));
      guide1.setAttribute('y2', String(geom.cp1.y));
      guide1.style.display = '';
      guide2.setAttribute('x1', String(lx2));
      guide2.setAttribute('y1', String(ly2));
      guide2.setAttribute('x2', String(geom.cp2.x));
      guide2.setAttribute('y2', String(geom.cp2.y));
      guide2.style.display = '';
    } else {
      guide1.style.display = 'none';
      guide2.style.display = 'none';
    }
  }

  const hStart = node.querySelector('[data-handle="endpoint-start"]');
  const hEnd = node.querySelector('[data-handle="endpoint-end"]');
  const hCurve = node.querySelector('[data-handle="curve-bend"]');
  const hCp1 = node.querySelector('[data-handle="curve-cp1"]');
  const hCp2 = node.querySelector('[data-handle="curve-cp2"]');
  if (hStart) {
    hStart.style.left = `${lx1 * zoom}px`;
    hStart.style.top = `${ly1 * zoom}px`;
    hStart.classList.toggle('bound', Boolean(layer.startBind));
  }
  if (hEnd) {
    hEnd.style.left = `${lx2 * zoom}px`;
    hEnd.style.top = `${ly2 * zoom}px`;
    hEnd.classList.toggle('bound', Boolean(layer.endBind));
  }
  if (hCurve && geom.curveHandle) {
    hCurve.style.left = `${geom.curveHandle.x * zoom}px`;
    hCurve.style.top = `${geom.curveHandle.y * zoom}px`;
  }
  if (hCp1 && geom.cp1) {
    hCp1.style.left = `${geom.cp1.x * zoom}px`;
    hCp1.style.top = `${geom.cp1.y * zoom}px`;
  }
  if (hCp2 && geom.cp2) {
    hCp2.style.left = `${geom.cp2.x * zoom}px`;
    hCp2.style.top = `${geom.cp2.y * zoom}px`;
  }
}

function buildConnectorEl() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'layer-connector-svg');

  const guide1 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  guide1.setAttribute('class', 'connector-guide-1');
  guide1.setAttribute('stroke', '#f59e0b');
  guide1.setAttribute('stroke-width', '1.2');
  guide1.setAttribute('stroke-dasharray', '3 3');
  guide1.setAttribute('opacity', '0.75');
  guide1.style.display = 'none';

  const guide2 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  guide2.setAttribute('class', 'connector-guide-2');
  guide2.setAttribute('stroke', '#f59e0b');
  guide2.setAttribute('stroke-width', '1.2');
  guide2.setAttribute('stroke-dasharray', '3 3');
  guide2.setAttribute('opacity', '0.75');
  guide2.style.display = 'none';

  const hitPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  hitPath.setAttribute('class', 'connector-hit-area');
  hitPath.setAttribute('fill', 'none');
  hitPath.setAttribute('stroke', 'transparent');
  hitPath.setAttribute('stroke-linecap', 'round');
  hitPath.setAttribute('stroke-linejoin', 'round');

  const mainPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  mainPath.setAttribute('class', 'connector-main-line');
  mainPath.setAttribute('fill', 'none');
  mainPath.setAttribute('stroke-linecap', 'round');
  mainPath.setAttribute('stroke-linejoin', 'round');

  const headStart = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
  headStart.setAttribute('class', 'connector-head-start');

  const headEnd = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
  headEnd.setAttribute('class', 'connector-head-end');

  svg.append(guide1, guide2, hitPath, mainPath, headStart, headEnd);
  return svg;
}

function buildLayerContentEl(layer, zoom) {
  if (layer.type === 'text') {
    const outer = document.createElement('div');
    outer.className = 'layer-text-content';
    const vAlign = layer.vAlign || 'top';
    if (vAlign === 'middle') {
      outer.style.justifyContent = 'center';
      outer.style.justifyContent = 'safe center';
    } else if (vAlign === 'bottom') {
      outer.style.justifyContent = 'flex-end';
      outer.style.justifyContent = 'safe flex-end';
    } else {
      outer.style.justifyContent = 'flex-start';
    }
    outer.style.backgroundColor = layer.bgColor && layer.bgColor !== 'transparent' ? layer.bgColor : 'transparent';
    outer.style.padding = `${(layer.padding ?? 6) * zoom}px`;
    outer.style.borderRadius = `${4 * zoom}px`;

    const inner = document.createElement('div');
    inner.className = 'layer-text-inner';
    inner.textContent = layer.text || '';
    inner.style.fontFamily = `"${layer.fontFamily || 'Sarabun'}", "Sarabun", "Noto Sans Thai", sans-serif`;
    inner.style.fontSize = `${(layer.fontSize || DEFAULT_FONT_SIZE) * zoom}px`;
    inner.style.fontWeight = layer.fontWeight || '400';
    inner.style.fontStyle = layer.fontStyle || 'normal';
    inner.style.textDecoration = layer.underline ? 'underline' : 'none';
    inner.style.color = layer.color || '#111827';
    inner.style.textAlign = layer.align || 'left';
    inner.style.lineHeight = String(layer.lineHeight || 1.35);
    outer.appendChild(inner);
    return outer;
  }

  if (layer.type === 'image') {
    const img = document.createElement('img');
    img.className = 'layer-image-el';
    img.src = layer.src;
    img.alt = layer.name || 'Image layer';
    img.draggable = false;
    if (layer.borderRadius) {
      img.style.borderRadius = `${layer.borderRadius * zoom}px`;
    }
    return img;
  }

  if (layer.type === 'line') {
    return buildConnectorEl(layer, zoom);
  }

  if (SHAPE_TYPES.includes(layer.type) || layer.type === 'highlight') {
    const frag = document.createDocumentFragment();
    frag.appendChild(buildShapeSvgElement(layer));
    if (layer.type !== 'highlight') {
      const overlay = document.createElement('div');
      overlay.className = 'shape-label-overlay';
      const vAlign = layer.labelVAlign || 'middle';
      overlay.style.justifyContent =
        vAlign === 'top' ? 'flex-start' : vAlign === 'bottom' ? 'flex-end' : 'center';
      overlay.style.padding = `${8 * zoom}px`;

      const inner = document.createElement('div');
      inner.className = 'shape-label-inner';
      inner.textContent = layer.label || '';
      inner.style.fontFamily = `"${layer.labelFontFamily || 'Sarabun'}", "Sarabun", "Noto Sans Thai", sans-serif`;
      inner.style.fontSize = `${(layer.labelFontSize || DEFAULT_FONT_SIZE) * zoom}px`;
      inner.style.fontWeight = layer.labelFontWeight || '600';
      inner.style.color = layer.labelColor || '#1e293b';
      inner.style.textAlign = layer.labelAlign || 'center';
      inner.style.lineHeight = '1.3';
      overlay.appendChild(inner);
      frag.appendChild(overlay);
    }
    return frag;
  }

  if (layer.type === 'draw') {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'layer-draw-svg');
    svg.setAttribute('viewBox', `0 0 ${Math.max(1, layer.width)} ${Math.max(1, layer.height)}`);
    const strokes = getDrawLayerStrokes(layer);
    for (const s of strokes) {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', buildSmoothSvgPath(s.points, layer.width, layer.height));
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', s.stroke || layer.stroke || '#1e293b');
      path.setAttribute('stroke-width', String(s.strokeWidth || layer.strokeWidth || 3));
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(path);
    }
    return svg;
  }

  return document.createElement('div');
}

function buildSelectionHandles(layer, zoom) {
  const wrap = document.createElement('div');
  wrap.className = 'selection-handles';

  if (layer.type === 'line') {
    const hStart = document.createElement('div');
    hStart.className = `handle-endpoint${layer.startBind ? ' bound' : ''}`;
    hStart.dataset.handle = 'endpoint-start';
    hStart.title = layer.startBind ? 'จุดเริ่มต้น (เชื่อมกับรูปร่างอยู่ — ลากเพื่อเปลี่ยนจุด)' : 'ลากเพื่อย้ายหรือเชื่อมกับจุดยึดบนรูปร่าง';
    hStart.style.left = `${(layer.x1 - layer.x) * zoom}px`;
    hStart.style.top = `${(layer.y1 - layer.y) * zoom}px`;

    const hEnd = document.createElement('div');
    hEnd.className = `handle-endpoint${layer.endBind ? ' bound' : ''}`;
    hEnd.dataset.handle = 'endpoint-end';
    hEnd.title = layer.endBind ? 'จุดปลายทาง (เชื่อมกับรูปร่างอยู่ — ลากเพื่อเปลี่ยนจุด)' : 'ลากเพื่อย้ายหรือเชื่อมกับจุดยึดบนรูปร่าง';
    hEnd.style.left = `${(layer.x2 - layer.x) * zoom}px`;
    hEnd.style.top = `${(layer.y2 - layer.y) * zoom}px`;

    wrap.append(hStart, hEnd);

    if (layer.route === 'curved') {
      const cStyle = layer.curveStyle || 'free';
      const geom = computeConnectorGeometry(layer.x1 - layer.x, layer.y1 - layer.y, layer.x2 - layer.x, layer.y2 - layer.y, {
        route: 'curved',
        startBind: layer.startBind,
        endBind: layer.endBind,
        strokeWidth: layer.strokeWidth || 2.5,
        arrowStart: layer.arrowStart,
        arrowEnd: layer.arrowEnd,
        curveStyle: cStyle,
        curveOffset: layer.curveOffset,
        cp1Offset: layer.cp1Offset,
        cp2Offset: layer.cp2Offset,
      });
      if (cStyle === 'free' && geom.cp1 && geom.cp2) {
        const hCp1 = document.createElement('div');
        hCp1.className = 'handle-curve-bend';
        hCp1.dataset.handle = 'curve-cp1';
        hCp1.title = 'ลากจุดควบคุมฝั่งต้นทางเพื่อดัดโค้งอิสระ';
        hCp1.style.left = `${geom.cp1.x * zoom}px`;
        hCp1.style.top = `${geom.cp1.y * zoom}px`;

        const hCp2 = document.createElement('div');
        hCp2.className = 'handle-curve-bend';
        hCp2.dataset.handle = 'curve-cp2';
        hCp2.title = 'ลากจุดควบคุมฝั่งปลายทางเพื่อดัดโค้งอิสระ';
        hCp2.style.left = `${geom.cp2.x * zoom}px`;
        hCp2.style.top = `${geom.cp2.y * zoom}px`;

        wrap.append(hCp1, hCp2);
      } else if (geom.curveHandle) {
        const hCurve = document.createElement('div');
        hCurve.className = 'handle-curve-bend';
        hCurve.dataset.handle = 'curve-bend';
        hCurve.title = 'ลากจุดนี้เพื่อปรับทิศทางและความโค้งของเส้น';
        hCurve.style.left = `${geom.curveHandle.x * zoom}px`;
        hCurve.style.top = `${geom.curveHandle.y * zoom}px`;
        wrap.appendChild(hCurve);
      }
    }
    return wrap;
  }

  const dirs = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  for (const dir of dirs) {
    const h = document.createElement('div');
    h.className = `handle handle-${dir}`;
    h.dataset.handle = dir;
    wrap.appendChild(h);
  }
  const stem = document.createElement('div');
  stem.className = 'handle-rotate-stem';
  const rot = document.createElement('div');
  rot.className = 'handle-rotate';
  rot.dataset.handle = 'rotate';
  rot.title = 'ลากเพื่อหมุน (กด Shift ค้างเพื่อล็อกทีละ 15°)';
  wrap.append(stem, rot);
  return wrap;
}

export function renderStage() {
  const emptyStage = document.getElementById('empty-stage');
  const stageWrapper = document.getElementById('page-stage-wrapper');
  const stage = document.getElementById('page-stage');
  const baseCanvas = document.getElementById('pdf-base-canvas');
  const layersContainer = document.getElementById('layers-container');

  const viewport = document.getElementById('canvas-viewport');

  const page = getSelectedPage();
  if (!page) {
    viewport?.classList.remove('has-active-page');
    emptyStage.classList.remove('hidden');
    stageWrapper.classList.add('hidden');
    lastBaseRenderKey = '';
    lastBaseContentKey = '';
    clearTimeout(baseZoomRenderTimer);
    return;
  }

  viewport?.classList.add('has-active-page');

  emptyStage.classList.add('hidden');
  stageWrapper.classList.remove('hidden');

  const { width, height } = getEffectivePageSize(page);
  const zoom = state.zoom;
  const stageW = width * zoom;
  const stageH = height * zoom;

  stage.style.width = `${stageW}px`;
  stage.style.height = `${stageH}px`;
  baseCanvas.style.width = `${stageW}px`;
  baseCanvas.style.height = `${stageH}px`;
  const hlPenClass = state.activeTool === 'highlight' && state.highlightSettings.mode === 'pen' ? ' highlight-pen-mode' : '';
  stage.className = `page-stage tool-${state.activeTool}${hlPenClass}`;

  // Render Base PDF Canvas only when key changes; debounce high-res re-render on rapid zoom changes
  const contentKey = `${page.id}:${page.sourceId || 'blank'}:${page.sourcePageIndex}:${page.rotation}:${page.baseVisible}`;
  const baseKey = `${contentKey}:${zoom}`;
  if (baseKey !== lastBaseRenderKey) {
    const isZoomOnlyChange = contentKey === lastBaseContentKey && baseCanvas.width > 0 && baseCanvas.height > 0;
    lastBaseContentKey = contentKey;
    lastBaseRenderKey = baseKey;
    clearTimeout(baseZoomRenderTimer);

    const runBaseRender = () => {
      const seq = ++baseRenderSeq;
      renderBasePageToCanvas(page, baseCanvas, zoom).catch((err) => {
        if (seq === baseRenderSeq) console.error('Base render error:', err);
      });
    };

    if (isZoomOnlyChange) {
      baseZoomRenderTimer = setTimeout(runBaseRender, 130);
    } else {
      runBaseRender();
    }
  }

  // Skip rebuilding if user is actively typing inline inside a text or shape layer on stage
  const activeInline = layersContainer.querySelector('.stage-layer.editing-text, .stage-layer.editing-shape-text');
  if (activeInline && activeInline.dataset.layerId === state.selectedLayerId) {
    return;
  }

  layersContainer.innerHTML = '';
  const selectedIdSet = new Set(state.selectedLayerIds);
  if (state.selectedLayerId) selectedIdSet.add(state.selectedLayerId);

  page.layers.forEach((layer, zIdx) => {
    const isPrimary = layer.id === state.selectedLayerId;
    const isMulti = selectedIdSet.has(layer.id);

    const node = document.createElement('div');
    node.className = `stage-layer layer-type-${layer.type}`;
    if (isPrimary) node.classList.add('selected');
    if (isMulti) node.classList.add('multi-selected');
    node.dataset.layerId = layer.id;
    node.style.zIndex = String(zIdx + 1);
    applyLayerNodeStyle(node, layer, zoom);

    const content = buildLayerContentEl(layer, zoom);
    node.appendChild(content);

    if (layer.type === 'line') {
      updateConnectorNodeSvg(node, layer, zoom);
    }

    const linkUrl =
      (layer.type === 'text' || layer.type === 'image' || SHAPE_TYPES.includes(layer.type))
        ? normalizeHyperlinkUrl(layer.link)
        : '';
    if (linkUrl && layer.visible !== false) {
      node.classList.add('has-hyperlink');
      const linkBadge = document.createElement('a');
      linkBadge.className = 'layer-link-badge';
      linkBadge.href = linkUrl;
      linkBadge.target = '_blank';
      linkBadge.rel = 'noopener noreferrer';
      linkBadge.title = t('stage.openLinkTitle', { url: linkUrl });
      linkBadge.textContent = '🔗';
      linkBadge.addEventListener('pointerdown', (e) => e.stopPropagation());
      linkBadge.addEventListener('click', (e) => e.stopPropagation());
      node.appendChild(linkBadge);
    }

    if (isPrimary && !layer.locked && layer.visible !== false) {
      node.appendChild(buildSelectionHandles(layer, zoom));
    }

    layersContainer.appendChild(node);
  });
}

/* ==================== Right Sidebar: Grouped Layers Stack ==================== */

// Supports dragging BOTH individual layer rows AND entire Group folder rows!
let draggedLayerPayload = null; // { kind: 'layer', idx: number } | { kind: 'group', groupId: string }

function clearLayerDragIndicators() {
  document.querySelectorAll('#layers-list .layer-row, #layers-list .layer-group-row').forEach((el) => {
    el.classList.remove('dragging', 'drag-over-top', 'drag-over-bottom');
  });
}

function createLayerRowElement(page, layer, idx, selectedIdSet, inGroup = false) {
  const row = document.createElement('div');
  const isSel = selectedIdSet.has(layer.id);
  row.className = `layer-row${isSel ? ' selected' : ''}${layer.visible === false ? ' is-hidden' : ''}${inGroup ? ' in-group' : ''}`;
  row.dataset.layerId = layer.id;
  row.draggable = true;

  const icon = document.createElement('span');
  icon.className = 'layer-type-icon';
  icon.textContent = getLayerTypeBadge(layer);

  const nameWrap = document.createElement('div');
  nameWrap.className = 'layer-name-wrap';
  const nameSpan = document.createElement('span');
  nameSpan.className = 'layer-name';
  nameSpan.textContent = layer.name || 'Layer';
  nameSpan.title = t('layers.renameHint');
  nameWrap.appendChild(nameSpan);

  const rowLinkUrl = normalizeHyperlinkUrl(layer.link);
  if (rowLinkUrl) {
    const linkIcon = document.createElement('span');
    linkIcon.className = 'layer-row-link-icon';
    linkIcon.textContent = '🔗';
    linkIcon.title = rowLinkUrl;
    nameWrap.appendChild(linkIcon);
  }

  nameSpan.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'layer-name-input';
    input.value = layer.name || '';
    nameWrap.innerHTML = '';
    nameWrap.appendChild(input);
    input.focus();
    input.select();

    const commit = () => {
      const val = input.value.trim();
      if (val && val !== layer.name) {
        updateLayer(page.id, layer.id, { name: val }, true);
      } else {
        renderLayersPanel();
      }
    };
    input.addEventListener('blur', commit);
    input.addEventListener('keydown', (ke) => {
      if (ke.key === 'Enter') input.blur();
      if (ke.key === 'Escape') renderLayersPanel();
    });
  });

  const actions = document.createElement('div');
  actions.className = 'layer-row-actions';

  const btnLock = document.createElement('button');
  btnLock.className = `layer-toggle-btn${layer.locked ? ' active' : ''}`;
  btnLock.title = layer.locked ? t('layers.unlock') : t('layers.lock');
  btnLock.textContent = layer.locked ? '🔒' : '🔓';
  btnLock.addEventListener('click', (e) => {
    e.stopPropagation();
    updateLayer(page.id, layer.id, { locked: !layer.locked }, true);
  });

  const btnVis = document.createElement('button');
  btnVis.className = 'layer-toggle-btn';
  btnVis.title = layer.visible === false ? t('layers.show') : t('layers.hide');
  btnVis.textContent = layer.visible === false ? '🚫' : '👁';
  btnVis.addEventListener('click', (e) => {
    e.stopPropagation();
    updateLayer(page.id, layer.id, { visible: layer.visible === false }, true);
  });

  const btnRowDel = document.createElement('button');
  btnRowDel.className = 'layer-toggle-btn danger';
  btnRowDel.title = layer.locked ? t('layers.unlockToDelete') : t('layers.deleteThis');
  btnRowDel.disabled = Boolean(layer.locked);
  btnRowDel.innerHTML = TRASH_ICON_SVG;
  btnRowDel.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!layer.locked) {
      deleteLayer(page.id, layer.id);
    }
  });

  actions.append(btnLock, btnVis, btnRowDel);
  row.append(icon, nameWrap, actions);

  row.addEventListener('click', (e) => {
    if (document.activeElement && document.activeElement !== document.body && !row.contains(document.activeElement)) {
      document.activeElement.blur?.();
    }
    selectLayer(layer.id, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, expandGroup: false });
  });

  // Drag & Drop Reorder (handles single layer OR whole group dropped here)
  row.addEventListener('dragstart', (e) => {
    draggedLayerPayload = { kind: 'layer', idx };
    row.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', `layer:${idx}`);
  });
  row.addEventListener('dragend', () => {
    draggedLayerPayload = null;
    clearLayerDragIndicators();
  });
  row.addEventListener('dragover', (e) => {
    if (!draggedLayerPayload) return;
    if (draggedLayerPayload.kind === 'layer' && draggedLayerPayload.idx === idx) return;
    if (draggedLayerPayload.kind === 'group' && layer.groupId === draggedLayerPayload.groupId) return;
    e.preventDefault();
    const rect = row.getBoundingClientRect();
    const isTop = e.clientY < rect.top + rect.height / 2;
    row.classList.toggle('drag-over-top', isTop);
    row.classList.toggle('drag-over-bottom', !isTop);
  });
  row.addEventListener('dragleave', (e) => {
    if (row.contains(e.relatedTarget)) return;
    row.classList.remove('drag-over-top', 'drag-over-bottom');
  });
  row.addEventListener('drop', (e) => {
    if (!draggedLayerPayload) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = row.getBoundingClientRect();
    const isTop = row.classList.contains('drag-over-top')
      ? true
      : row.classList.contains('drag-over-bottom')
        ? false
        : e.clientY < rect.top + rect.height / 2;

    if (draggedLayerPayload.kind === 'group') {
      reorderGroupBlock(page.id, draggedLayerPayload.groupId, idx, isTop);
    } else if (draggedLayerPayload.idx !== idx) {
      let targetIdx = isTop ? idx + 1 : idx;
      if (draggedLayerPayload.idx < targetIdx) targetIdx -= 1;
      reorderLayerIndex(page.id, draggedLayerPayload.idx, targetIdx);
    }
    draggedLayerPayload = null;
    clearLayerDragIndicators();
  });

  return row;
}

export function renderLayersPanel() {
  const countBadge = document.getElementById('layer-count-badge');
  const list = document.getElementById('layers-list');
  const btnCopy = document.getElementById('btn-layer-copy');
  const btnPaste = document.getElementById('btn-layer-paste');
  const btnGroup = document.getElementById('btn-layer-group');
  const btnUngroup = document.getElementById('btn-layer-ungroup');
  const btnUp = document.getElementById('btn-layer-up');
  const btnDown = document.getElementById('btn-layer-down');
  const btnDel = document.getElementById('btn-layer-del');

  const page = getSelectedPage();
  if (!page) {
    countBadge.textContent = '0';
    if (btnCopy) btnCopy.disabled = true;
    if (btnPaste) btnPaste.disabled = true;
    btnGroup.disabled = btnUngroup.disabled = btnUp.disabled = btnDown.disabled = btnDel.disabled = true;
    list.innerHTML = `
      <div class="empty-sidebar-hint">
        <p>${t('layers.emptyPageTitle')}</p>
        <small>${t('layers.emptyPageDesc')}</small>
      </div>
    `;
    return;
  }

  countBadge.textContent = String(page.layers.length);
  const selectedLayers = getSelectedLayers();
  const selectedIdSet = new Set(selectedLayers.map((l) => l.id));
  const selectedIndices = page.layers
    .map((l, i) => (selectedIdSet.has(l.id) ? i : -1))
    .filter((i) => i !== -1);

  const hasGroupInSel = selectedLayers.some((l) => Boolean(l.groupId));
  if (btnCopy) btnCopy.disabled = selectedLayers.length === 0;
  if (btnPaste) btnPaste.disabled = !(state.clipboard && state.clipboard.layers.length > 0);
  btnGroup.disabled = selectedLayers.length < 2;
  btnUngroup.disabled = !hasGroupInSel;
  btnUp.disabled = selectedIndices.length === 0 || selectedIndices[selectedIndices.length - 1] >= page.layers.length - 1;
  btnDown.disabled = selectedIndices.length === 0 || selectedIndices[0] <= 0;
  btnDel.disabled = !selectedLayers.some((l) => !l.locked);

  list.innerHTML = '';

  const renderedGroups = new Set();
  const groupsMeta = page.groups || {};

  for (let i = page.layers.length - 1; i >= 0; i--) {
    const layer = page.layers[i];
    if (layer.groupId && groupsMeta[layer.groupId]) {
      const gid = layer.groupId;
      if (renderedGroups.has(gid)) continue;
      renderedGroups.add(gid);

      const grp = groupsMeta[gid];
      const members = [];
      for (let j = page.layers.length - 1; j >= 0; j--) {
        if (page.layers[j].groupId === gid) {
          members.push({ layer: page.layers[j], idx: j });
        }
      }

      const allSelected = members.length > 0 && members.every((m) => selectedIdSet.has(m.layer.id));
      const allHidden = members.every((m) => m.layer.visible === false);
      const allLocked = members.every((m) => Boolean(m.layer.locked));
      const highestMemberIdx = members[0].idx;
      const lowestMemberIdx = members[members.length - 1].idx;

      const groupRow = document.createElement('div');
      groupRow.className = `layer-group-row${allSelected ? ' selected' : ''}${allHidden ? ' is-hidden' : ''}`;
      groupRow.dataset.groupId = gid;
      groupRow.draggable = true;

      const chev = document.createElement('button');
      chev.className = 'group-chevron';
      chev.textContent = grp.collapsed ? '▸' : '▾';
      chev.title = grp.collapsed ? t('layers.groupExpand') : t('layers.groupCollapse');
      chev.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleGroupCollapsed(page.id, gid);
      });

      const icon = document.createElement('span');
      icon.className = 'layer-type-icon';
      icon.textContent = '📁';

      const nameWrap = document.createElement('div');
      nameWrap.className = 'layer-name-wrap';
      const nameSpan = document.createElement('span');
      nameSpan.className = 'layer-name';
      nameSpan.textContent = `${grp.name} (${members.length})`;
      nameSpan.title = t('layers.groupHint');
      nameWrap.appendChild(nameSpan);

      nameSpan.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'layer-name-input';
        input.value = grp.name;
        nameWrap.innerHTML = '';
        nameWrap.appendChild(input);
        input.focus();
        input.select();
        const commit = () => {
          const val = input.value.trim();
          if (val && val !== grp.name) renameGroup(page.id, gid, val);
          else renderLayersPanel();
        };
        input.addEventListener('blur', commit);
        input.addEventListener('keydown', (ke) => {
          if (ke.key === 'Enter') input.blur();
          if (ke.key === 'Escape') renderLayersPanel();
        });
      });

      const actions = document.createElement('div');
      actions.className = 'layer-row-actions';

      const btnUngrp = document.createElement('button');
      btnUngrp.className = 'layer-toggle-btn';
      btnUngrp.title = t('layers.ungroup');
      btnUngrp.textContent = '⊞';
      btnUngrp.addEventListener('click', (e) => {
        e.stopPropagation();
        ungroupLayers(page.id, gid);
      });

      const btnLock = document.createElement('button');
      btnLock.className = `layer-toggle-btn${allLocked ? ' active' : ''}`;
      btnLock.title = allLocked ? t('layers.unlockGroup') : t('layers.lockGroup');
      btnLock.textContent = allLocked ? '🔒' : '🔓';
      btnLock.addEventListener('click', (e) => {
        e.stopPropagation();
        updateGroupMembers(page.id, gid, { locked: !allLocked });
      });

      const btnVis = document.createElement('button');
      btnVis.className = 'layer-toggle-btn';
      btnVis.title = allHidden ? t('layers.showGroup') : t('layers.hideGroup');
      btnVis.textContent = allHidden ? '🚫' : '👁';
      btnVis.addEventListener('click', (e) => {
        e.stopPropagation();
        updateGroupMembers(page.id, gid, { visible: allHidden });
      });

      actions.append(btnUngrp, btnLock, btnVis);
      groupRow.append(chev, icon, nameWrap, actions);

      groupRow.addEventListener('click', () => {
        if (document.activeElement && document.activeElement !== document.body && !groupRow.contains(document.activeElement)) {
          document.activeElement.blur?.();
        }
        selectGroup(page.id, gid);
      });

      // Drag & Drop for the ENTIRE Group row!
      groupRow.addEventListener('dragstart', (e) => {
        draggedLayerPayload = { kind: 'group', groupId: gid };
        groupRow.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', `group:${gid}`);
      });
      groupRow.addEventListener('dragend', () => {
        draggedLayerPayload = null;
        clearLayerDragIndicators();
      });
      groupRow.addEventListener('dragover', (e) => {
        if (!draggedLayerPayload) return;
        if (draggedLayerPayload.kind === 'group' && draggedLayerPayload.groupId === gid) return;
        if (draggedLayerPayload.kind === 'layer' && page.layers[draggedLayerPayload.idx]?.groupId === gid) return;
        e.preventDefault();
        const rect = groupRow.getBoundingClientRect();
        const isTop = e.clientY < rect.top + rect.height / 2;
        groupRow.classList.toggle('drag-over-top', isTop);
        groupRow.classList.toggle('drag-over-bottom', !isTop);
      });
      groupRow.addEventListener('dragleave', (e) => {
        if (groupRow.contains(e.relatedTarget)) return;
        groupRow.classList.remove('drag-over-top', 'drag-over-bottom');
      });
      groupRow.addEventListener('drop', (e) => {
        if (!draggedLayerPayload) return;
        e.preventDefault();
        e.stopPropagation();
        const rect = groupRow.getBoundingClientRect();
        const isTop = groupRow.classList.contains('drag-over-top')
          ? true
          : groupRow.classList.contains('drag-over-bottom')
            ? false
            : e.clientY < rect.top + rect.height / 2;

        if (draggedLayerPayload.kind === 'group') {
          reorderGroupBlock(page.id, draggedLayerPayload.groupId, highestMemberIdx, isTop);
        } else {
          // Drop single layer cleanly above the whole group or below the whole group
          let targetIdx = isTop ? highestMemberIdx + 1 : lowestMemberIdx;
          if (draggedLayerPayload.idx < targetIdx) targetIdx -= 1;
          reorderLayerIndex(page.id, draggedLayerPayload.idx, targetIdx);
        }
        draggedLayerPayload = null;
        clearLayerDragIndicators();
      });

      list.appendChild(groupRow);

      if (!grp.collapsed) {
        for (const m of members) {
          list.appendChild(createLayerRowElement(page, m.layer, m.idx, selectedIdSet, true));
        }
      }
    } else {
      list.appendChild(createLayerRowElement(page, layer, i, selectedIdSet, false));
    }
  }

  // Always show Base PDF Page Layer at the bottom of the stack
  const baseRow = document.createElement('div');
  baseRow.className = `layer-row base-layer${page.baseVisible === false ? ' is-hidden' : ''}`;
  const srcName = page.sourceId && state.sources[page.sourceId]
    ? state.sources[page.sourceId].name
    : (page.pageLabel || t('page.blankBase'));
  baseRow.innerHTML = `
    <span class="layer-type-icon">📄</span>
    <div class="layer-name-wrap"><span class="layer-name"></span></div>
    <div class="layer-row-actions">
      <button class="layer-toggle-btn" title="${t('layers.toggleBase')}">${page.baseVisible === false ? '🚫' : '👁'}</button>
    </div>
  `;
  baseRow.querySelector('.layer-name').textContent = `Base: ${srcName}`;
  baseRow.querySelector('button').addEventListener('click', (e) => {
    e.stopPropagation();
    toggleBaseLayerVisible(page.id);
  });

  // Allow dropping any layer or group onto the Base row to move it to the very bottom (z-index 0)
  baseRow.addEventListener('dragover', (e) => {
    if (!draggedLayerPayload || page.layers.length === 0) return;
    e.preventDefault();
    baseRow.classList.add('drag-over-top');
  });
  baseRow.addEventListener('dragleave', () => {
    baseRow.classList.remove('drag-over-top');
  });
  baseRow.addEventListener('drop', (e) => {
    if (!draggedLayerPayload || page.layers.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (draggedLayerPayload.kind === 'group') {
      reorderGroupBlock(page.id, draggedLayerPayload.groupId, 0, false);
    } else {
      reorderLayerIndex(page.id, draggedLayerPayload.idx, 0);
    }
    draggedLayerPayload = null;
    clearLayerDragIndicators();
  });

  list.appendChild(baseRow);
}

/* ==================== Right Sidebar: Properties Inspector ==================== */

export function syncGeometryInputsLive(layer) {
  const panel = document.getElementById('properties-panel');
  if (!panel || !layer) return;
  const setVal = (key, val) => {
    const el = panel.querySelector(`[data-prop="${key}"]`);
    if (el && document.activeElement !== el) {
      el.value = String(Math.round(val));
    }
  };
  if (layer.type === 'line') {
    setVal('x1', layer.x1);
    setVal('y1', layer.y1);
    setVal('x2', layer.x2);
    setVal('y2', layer.y2);
  } else {
    setVal('x', layer.x);
    setVal('y', layer.y);
    setVal('width', layer.width);
    setVal('height', layer.height);
    setVal('rotation', layer.rotation || 0);
  }
}

export function renderPropertiesPanel(forceRebuild = false) {
  ensurePropSliderDragGuard();
  const titleEl = document.getElementById('props-panel-title');
  const panel = document.getElementById('properties-panel');
  const page = getSelectedPage();
  const layer = getSelectedLayer();
  const selLayers = getSelectedLayers();

  const sig = layer
    ? `${page?.id}:${layer.id}:${layer.type}:${layer.route || ''}:${layer.curveStyle || 'free'}:${selLayers.length}`
    : `none:${page?.id || ''}`;

  if (!forceRebuild && sig === lastPropsSignature && (isDraggingPropSlider || panel.contains(document.activeElement))) {
    if (layer) syncGeometryInputsLive(layer);
    return;
  }
  lastPropsSignature = sig;

  if (!page || !layer) {
    titleEl.textContent = t('props.title');
    const modKeyLabel = /Mac|iPod|iPhone|iPad/.test(navigator.platform || '') ? '⌘' : 'Ctrl';
    panel.innerHTML = `
      <div class="empty-sidebar-hint">
        <p>${page ? t('props.emptySelect') : t('props.emptyNoPage')}</p>
        <small>${t('props.emptyHint', { mod: modKeyLabel })}</small>
      </div>
    `;
    return;
  }

  const typeTitles = {
    text: t('props.textTitle'),
    image: t('props.imageTitle'),
    highlight: t('props.highlightTitle'),
    draw: t('props.drawTitle'),
    line: t('props.lineTitle'),
  };
  titleEl.textContent =
    selLayers.length >= 2
      ? t('props.multiTitle', { n: selLayers.length })
      : (typeTitles[layer.type] || t('props.shapeTitle', { shape: getShapeLabel(layer.type) }));

  panel.innerHTML = '';

  let historyRecordedForCurrentDrag = false;
  const SINGLE_ONLY_KEYS = new Set(['x', 'y', 'x1', 'y1', 'x2', 'y2', 'text', 'label', 'src', 'name']);

  const buildCompatiblePatchForTarget = (target, key, value) => {
    if (target.id === layer.id) {
      if (target.type === 'draw' && (key === 'stroke' || key === 'strokeWidth')) {
        const strokes = getDrawLayerStrokes(target).map((s) => ({ ...s, [key]: value }));
        return { [key]: value, strokes };
      }
      return { [key]: value };
    }
    if (key === 'opacity') return { opacity: value };
    if (key === 'rotation' || key === 'width' || key === 'height') {
      return target.type !== 'line' ? { [key]: value } : null;
    }
    if (key === 'fill' || key === 'borderRadius') {
      if (SHAPE_TYPES.includes(target.type) || target.type === 'highlight') return { [key]: value };
      if (key === 'borderRadius' && target.type === 'image') return { borderRadius: value };
      return null;
    }
    if (key === 'stroke' || key === 'strokeWidth') {
      if (SHAPE_TYPES.includes(target.type) || target.type === 'highlight' || target.type === 'line') {
        return { [key]: value };
      }
      if (target.type === 'draw') {
        const strokes = getDrawLayerStrokes(target).map((s) => ({ ...s, [key]: value }));
        return { [key]: value, strokes };
      }
      if (key === 'stroke' && target.type === 'text') {
        return { color: value };
      }
      return null;
    }
    // Cross-compatible text & shape-label typography batch editing
    const textToLabelMap = {
      fontFamily: 'labelFontFamily',
      fontSize: 'labelFontSize',
      fontWeight: 'labelFontWeight',
      color: 'labelColor',
      align: 'labelAlign',
      vAlign: 'labelVAlign',
    };
    const labelToTextMap = {
      labelFontFamily: 'fontFamily',
      labelFontSize: 'fontSize',
      labelFontWeight: 'fontWeight',
      labelColor: 'color',
      labelAlign: 'align',
      labelVAlign: 'vAlign',
    };
    if (Object.prototype.hasOwnProperty.call(textToLabelMap, key)) {
      if (target.type === 'text') return { [key]: value };
      if (SHAPE_TYPES.includes(target.type)) return { [textToLabelMap[key]]: value };
      if (key === 'color' && (target.type === 'line' || target.type === 'draw')) {
        if (target.type === 'draw') {
          const strokes = getDrawLayerStrokes(target).map((s) => ({ ...s, stroke: value }));
          return { stroke: value, strokes };
        }
        return { stroke: value };
      }
      return null;
    }
    if (Object.prototype.hasOwnProperty.call(labelToTextMap, key)) {
      if (SHAPE_TYPES.includes(target.type)) return { [key]: value };
      if (target.type === 'text') return { [labelToTextMap[key]]: value };
      return null;
    }
    if (['fontStyle', 'underline', 'bgColor', 'lineHeight', 'padding'].includes(key)) {
      return target.type === 'text' ? { [key]: value } : null;
    }
    if (key === 'link') {
      return (target.type === 'text' || target.type === 'image' || SHAPE_TYPES.includes(target.type))
        ? { link: value }
        : null;
    }
    if (['route', 'curveStyle', 'curveOffset', 'arrowStart', 'arrowEnd', 'dash'].includes(key)) {
      return target.type === 'line' ? { [key]: value } : null;
    }
    return target.type === layer.type ? { [key]: value } : null;
  };

  const bindProp = (key, value, commit = true) => {
    const unlockedSel = selLayers.filter((l) => !l.locked);
    const shouldBatch = unlockedSel.length > 1 && !SINGLE_ONLY_KEYS.has(key);
    const shouldRecord = commit ? !historyRecordedForCurrentDrag : !historyRecordedForCurrentDrag;

    if (shouldBatch) {
      if (commit) {
        updateLayersBatch(
          page.id,
          unlockedSel.map((l) => l.id),
          (t) => buildCompatiblePatchForTarget(t, key, value),
          shouldRecord
        );
        historyRecordedForCurrentDrag = false;
      } else {
        if (!historyRecordedForCurrentDrag) {
          pushHistory();
          historyRecordedForCurrentDrag = true;
        }
        updateLayersBatch(
          page.id,
          unlockedSel.map((l) => l.id),
          (t) => buildCompatiblePatchForTarget(t, key, value),
          false
        );
      }
      return;
    }

    if (commit) {
      updateLayer(page.id, layer.id, { [key]: value }, !historyRecordedForCurrentDrag);
      historyRecordedForCurrentDrag = false;
    } else {
      if (!historyRecordedForCurrentDrag) {
        pushHistory();
        historyRecordedForCurrentDrag = true;
      }
      updateLayer(page.id, layer.id, { [key]: value }, false);
    }
  };

  const buildRecentColorsRow = (onPickHex) => {
    if (!state.recentColors || !state.recentColors.length) return null;
    const row = document.createElement('div');
    row.className = 'prop-field';
    const lbl = document.createElement('label');
    lbl.textContent = t('props.recentColors');
    const wrap = document.createElement('div');
    wrap.className = 'recent-colors-row';
    for (const hex of state.recentColors) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'color-swatch-btn';
      btn.style.backgroundColor = hex;
      btn.title = hex;
      btn.addEventListener('click', () => {
        recordRecentColor(hex);
        onPickHex(hex);
      });
      wrap.appendChild(btn);
    }
    row.append(lbl, wrap);
    return row;
  };

  // Multi-select banner + Align & Distribute Toolbar when 2+ layers selected
  if (selLayers.length >= 2) {
    const canDistribute = selLayers.filter((l) => !l.locked && l.type !== 'line').length >= 3;
    const multiInfo = document.createElement('div');
    multiInfo.className = 'prop-group';
    const modPrefix = /Mac|iPod|iPhone|iPad/.test(navigator.platform || '') ? '⌘' : 'Ctrl+';
    multiInfo.innerHTML = `
      <div class="prop-group-title">${t('props.multiAlignTitle', { n: selLayers.length })}</div>
      <div class="align-toolbar">
        <button type="button" class="seg-btn" data-align-multi="left" title="${t('props.alignLeft')}">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="4" y1="3" x2="4" y2="21"/><rect x="8" y="6" width="12" height="4" rx="1"/><rect x="8" y="14" width="8" height="4" rx="1"/></svg>
        </button>
        <button type="button" class="seg-btn" data-align-multi="center" title="${t('props.alignCenter')}">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="3" x2="12" y2="21"/><rect x="5" y="6" width="14" height="4" rx="1"/><rect x="7" y="14" width="10" height="4" rx="1"/></svg>
        </button>
        <button type="button" class="seg-btn" data-align-multi="right" title="${t('props.alignRight')}">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="20" y1="3" x2="20" y2="21"/><rect x="4" y="6" width="12" height="4" rx="1"/><rect x="8" y="14" width="8" height="4" rx="1"/></svg>
        </button>
        <button type="button" class="seg-btn" data-dist-multi="h" title="${t('props.distH')}" ${canDistribute ? '' : 'disabled'}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="4" y1="4" x2="4" y2="20"/><line x1="20" y1="4" x2="20" y2="20"/><rect x="9" y="7" width="6" height="10" rx="1"/></svg>
        </button>
        <button type="button" class="seg-btn" data-align-multi="top" title="${t('props.alignTop')}">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="3" y1="4" x2="21" y2="4"/><rect x="6" y="8" width="4" height="12" rx="1"/><rect x="14" y="8" width="4" height="8" rx="1"/></svg>
        </button>
        <button type="button" class="seg-btn" data-align-multi="middle" title="${t('props.alignMiddle')}">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="3" y1="12" x2="21" y2="12"/><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="7" width="4" height="10" rx="1"/></svg>
        </button>
        <button type="button" class="seg-btn" data-align-multi="bottom" title="${t('props.alignBottom')}">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="3" y1="20" x2="21" y2="20"/><rect x="6" y="4" width="4" height="12" rx="1"/><rect x="14" y="8" width="4" height="8" rx="1"/></svg>
        </button>
        <button type="button" class="seg-btn" data-dist-multi="v" title="${t('props.distV')}" ${canDistribute ? '' : 'disabled'}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="4" y1="4" x2="20" y2="4"/><line x1="4" y1="20" x2="20" y2="20"/><rect x="7" y="9" width="10" height="6" rx="1"/></svg>
        </button>
      </div>
      <div class="prop-row">
        <button type="button" class="btn btn-secondary" id="prop-btn-group" style="flex:1">${t('props.groupBtn', { mod: modPrefix })}</button>
        <button type="button" class="btn btn-ghost" id="prop-btn-ungroup" style="flex:1">${t('props.ungroupBtn')}</button>
      </div>
      <small style="color:var(--text-muted);font-size:11px">${t('props.multiBatchHint')}</small>
    `;
    multiInfo.querySelectorAll('[data-align-multi]').forEach((b) => {
      b.addEventListener('click', () => alignSelectedLayers(page.id, b.dataset.alignMulti));
    });
    multiInfo.querySelectorAll('[data-dist-multi]').forEach((b) => {
      b.addEventListener('click', () => distributeSelectedLayers(page.id, b.dataset.distMulti));
    });
    multiInfo.querySelector('#prop-btn-group').addEventListener('click', () => {
      document.getElementById('btn-layer-group')?.click();
    });
    multiInfo.querySelector('#prop-btn-ungroup').addEventListener('click', () => {
      document.getElementById('btn-layer-ungroup')?.click();
    });
    panel.appendChild(multiInfo);
  }

  // --- Connector / Line Inspector ---
  if (layer.type === 'line') {
    const lineGroup = document.createElement('div');
    lineGroup.className = 'prop-group';
    const startBoundTxt = layer.startBind ? t('props.anchorBound', { anchor: layer.startBind.anchor }) : t('props.anchorFree');
    const endBoundTxt = layer.endBind ? t('props.anchorBound', { anchor: layer.endBind.anchor }) : t('props.anchorFree');

    const curRoute = layer.route || 'straight';
    const curCurveStyle = layer.curveStyle || 'free';
    const curCurvePct = Math.round((typeof layer.curveOffset === 'number' ? layer.curveOffset : 0.25) * 100);

    lineGroup.innerHTML = `
      <div class="prop-group-title">${t('props.lineSection')}</div>
      <div class="prop-field">
        <label>${t('props.lineRoute')}</label>
        <div class="seg-group">
          <button type="button" class="seg-btn${curRoute === 'straight' ? ' active' : ''}" data-route="straight">${t('props.routeStraight')}</button>
          <button type="button" class="seg-btn${curRoute === 'elbow' ? ' active' : ''}" data-route="elbow">${t('props.routeElbow')}</button>
          <button type="button" class="seg-btn${curRoute === 'curved' ? ' active' : ''}" data-route="curved">${t('props.routeCurved')}</button>
        </div>
      </div>
      ${
        curRoute === 'curved'
          ? `<div class="prop-field">
              <label>${t('props.curveStyle')}</label>
              <div class="seg-group">
                <button type="button" class="seg-btn${curCurveStyle === 'free' ? ' active' : ''}" data-curve-style="free">${t('props.curveFree')}</button>
                <button type="button" class="seg-btn${curCurveStyle === 'arch' ? ' active' : ''}" data-curve-style="arch">${t('props.curveArch')}</button>
              </div>
            </div>
            ${
              curCurveStyle === 'arch'
                ? `<div class="prop-field">
                    <label>${t('props.curveDir')}: <span id="prop-curve-val">${curCurvePct > 0 ? `+${curCurvePct}` : curCurvePct}%</span></label>
                    <div class="prop-range-row">
                      <input type="range" min="-100" max="100" step="5" value="${Math.max(-100, Math.min(100, curCurvePct))}" data-prop="curveOffset" />
                    </div>
                    <div class="seg-group" style="margin-top:4px">
                      <button type="button" class="seg-btn${curCurvePct < 0 ? ' active' : ''}" data-curve-preset="-0.3">${t('props.curveOther')}</button>
                      <button type="button" class="seg-btn" data-curve-flip="true">${t('props.curveFlip')}</button>
                      <button type="button" class="seg-btn${curCurvePct > 0 ? ' active' : ''}" data-curve-preset="0.3">${t('props.curveThis')}</button>
                    </div>
                  </div>`
                : `<div class="prop-field">
                    <div class="seg-group">
                      <button type="button" class="seg-btn" data-free-flip="true">${t('props.curveFlip')}</button>
                      <button type="button" class="seg-btn" data-free-reset="true">${t('props.curveReset')}</button>
                    </div>
                    <small style="color:var(--text-muted);font-size:11px">${t('props.curveFreeHint')}</small>
                  </div>`
            }`
          : ''
      }
      <div class="prop-grid-2">
        <div class="prop-field">
          <label>${t('props.arrowStart')}</label>
          <div class="seg-group">
            <button type="button" class="seg-btn${layer.arrowStart !== 'arrow' ? ' active' : ''}" data-astart="none">—</button>
            <button type="button" class="seg-btn${layer.arrowStart === 'arrow' ? ' active' : ''}" data-astart="arrow">←</button>
          </div>
        </div>
        <div class="prop-field">
          <label>${t('props.arrowEnd')}</label>
          <div class="seg-group">
            <button type="button" class="seg-btn${layer.arrowEnd !== 'arrow' ? ' active' : ''}" data-aend="none">—</button>
            <button type="button" class="seg-btn${layer.arrowEnd === 'arrow' ? ' active' : ''}" data-aend="arrow">→</button>
          </div>
        </div>
      </div>
      <div class="prop-field">
        <label>${t('props.dashStyle')}</label>
        <div class="seg-group">
          <button type="button" class="seg-btn${(layer.dash || 'solid') === 'solid' ? ' active' : ''}" data-dash="solid">━━</button>
          <button type="button" class="seg-btn${layer.dash === 'dashed' ? ' active' : ''}" data-dash="dashed">╌╌</button>
          <button type="button" class="seg-btn${layer.dash === 'dotted' ? ' active' : ''}" data-dash="dotted">••••</button>
        </div>
      </div>
      <div class="prop-grid-2">
        <div class="prop-field">
          <label>${t('props.strokeColor')}</label>
          <div class="prop-color-wrap">
            <input type="color" data-prop="stroke" value="${layer.stroke || '#1e293b'}" />
            <span class="prop-color-hex">${layer.stroke || '#1e293b'}</span>
            <button type="button" class="btn-eyedropper" data-eyedrop="stroke" title="${t('tool.eyedropperTitle')}">${EYEDROPPER_ICON_SVG}</button>
          </div>
        </div>
        <div class="prop-field">
          <label>${t('props.thicknessPt')}</label>
          <input class="prop-input" type="number" min="1" max="20" step="0.5" data-prop="strokeWidth" value="${layer.strokeWidth || 2.5}" />
        </div>
      </div>
      <div class="prop-field">
        <label>${t('props.opacity')}: <span id="prop-opacity-val">${Math.round((layer.opacity ?? 1) * 100)}%</span></label>
        <div class="prop-range-row">
          <input type="range" min="5" max="100" value="${Math.round((layer.opacity ?? 1) * 100)}" data-prop="opacity" />
        </div>
      </div>
      <div class="prop-group-title" style="margin-top:4px">${t('props.anchorSection')}</div>
      <div class="prop-grid-2">
        <div class="prop-field"><label>${t('props.anchorStart', { val: startBoundTxt })}</label></div>
        <div class="prop-field"><label>${t('props.anchorEnd', { val: endBoundTxt })}</label></div>
      </div>
      ${(layer.startBind || layer.endBind) ? `<button type="button" class="btn btn-ghost" id="btn-detach-binds">${t('props.detachBinds')}</button>` : ''}
    `;

    lineGroup.querySelectorAll('[data-route]').forEach((b) => {
      b.addEventListener('click', () => {
        lineGroup.querySelectorAll('[data-route]').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        bindProp('route', b.dataset.route, true);
      });
    });

    lineGroup.querySelectorAll('[data-curve-style]').forEach((b) => {
      b.addEventListener('click', () => {
        const nextStyle = b.dataset.curveStyle === 'free' ? 'free' : 'arch';
        updateLayer(page.id, layer.id, { curveStyle: nextStyle }, true);
      });
    });

    lineGroup.querySelector('[data-free-flip]')?.addEventListener('click', () => {
      const dx = layer.x2 - layer.x1;
      const dy = layer.y2 - layer.y1;
      const dist = Math.max(1, Math.hypot(dx, dy));
      const ux = dx / dist;
      const uy = dy / dist;
      const reflectOffset = (off) => {
        // Reflect vector across chord axis (ux, uy)
        const dot = off.dx * ux + off.dy * uy;
        const projX = dot * ux;
        const projY = dot * uy;
        return {
          dx: Math.round((2 * projX - off.dx) * 100) / 100,
          dy: Math.round((2 * projY - off.dy) * 100) / 100,
        };
      };
      if (layer.cp1Offset || layer.cp2Offset) {
        const geom = computeConnectorGeometry(layer.x1, layer.y1, layer.x2, layer.y2, {
          route: 'curved',
          startBind: layer.startBind,
          endBind: layer.endBind,
          curveStyle: 'free',
          curveOffset: layer.curveOffset,
          cp1Offset: layer.cp1Offset,
          cp2Offset: layer.cp2Offset,
        });
        const o1 = layer.cp1Offset || { dx: geom.cp1.x - layer.x1, dy: geom.cp1.y - layer.y1 };
        const o2 = layer.cp2Offset || { dx: geom.cp2.x - layer.x2, dy: geom.cp2.y - layer.y2 };
        updateLayer(page.id, layer.id, { cp1Offset: reflectOffset(o1), cp2Offset: reflectOffset(o2) }, true);
      } else {
        const cur = typeof layer.curveOffset === 'number' ? layer.curveOffset : 0.25;
        updateLayer(page.id, layer.id, { curveOffset: cur < 0 ? Math.abs(cur) : -Math.abs(cur || 0.25) }, true);
      }
    });

    lineGroup.querySelector('[data-free-reset]')?.addEventListener('click', () => {
      updateLayer(page.id, layer.id, { cp1Offset: null, cp2Offset: null, curveOffset: 0.25 }, true);
    });

    const curveSlider = lineGroup.querySelector('[data-prop="curveOffset"]');
    const curveValEl = lineGroup.querySelector('#prop-curve-val');
    const syncCurveUiInPlace = (val) => {
      const pct = Math.round(val * 100);
      if (curveValEl) curveValEl.textContent = pct > 0 ? `+${pct}%` : `${pct}%`;
      if (curveSlider) curveSlider.value = String(Math.max(-100, Math.min(100, pct)));
      lineGroup.querySelectorAll('[data-curve-preset]').forEach((btn) => {
        const p = parseFloat(btn.dataset.curvePreset);
        btn.classList.toggle('active', (p < 0 && pct < 0) || (p > 0 && pct > 0));
      });
    };

    curveSlider?.addEventListener('input', () => {
      const pct = parseInt(curveSlider.value, 10) || 0;
      const val = pct / 100;
      syncCurveUiInPlace(val);
      bindProp('curveOffset', val, false);
    });
    curveSlider?.addEventListener('change', () => {
      historyRecordedForCurrentDrag = false;
    });

    lineGroup.querySelectorAll('[data-curve-preset]').forEach((b) => {
      b.addEventListener('click', () => {
        const nextVal = parseFloat(b.dataset.curvePreset);
        syncCurveUiInPlace(nextVal);
        bindProp('curveOffset', nextVal, true);
      });
    });

    lineGroup.querySelector('[data-curve-flip]')?.addEventListener('click', () => {
      const cur = typeof layer.curveOffset === 'number' ? layer.curveOffset : 0.25;
      const flipped = Math.round((cur === 0 ? -0.25 : -cur) * 100) / 100;
      syncCurveUiInPlace(flipped);
      bindProp('curveOffset', flipped, true);
    });
    lineGroup.querySelectorAll('[data-astart]').forEach((b) => {
      b.addEventListener('click', () => {
        lineGroup.querySelectorAll('[data-astart]').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        bindProp('arrowStart', b.dataset.astart, true);
      });
    });
    lineGroup.querySelectorAll('[data-aend]').forEach((b) => {
      b.addEventListener('click', () => {
        lineGroup.querySelectorAll('[data-aend]').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        bindProp('arrowEnd', b.dataset.aend, true);
      });
    });
    lineGroup.querySelectorAll('[data-dash]').forEach((b) => {
      b.addEventListener('click', () => {
        lineGroup.querySelectorAll('[data-dash]').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        bindProp('dash', b.dataset.dash, true);
      });
    });
    const cInp = lineGroup.querySelector('[data-prop="stroke"]');
    cInp.addEventListener('input', () => {
      cInp.nextElementSibling.textContent = cInp.value;
      bindProp('stroke', cInp.value, false);
    });
    cInp.addEventListener('change', () => {
      recordRecentColor(cInp.value);
      historyRecordedForCurrentDrag = false;
    });
    lineGroup.querySelector('[data-eyedrop="stroke"]').addEventListener('click', (e) => {
      startEyedropper({
        triggerBtn: e.currentTarget,
        onPick: (hex) => {
          recordRecentColor(hex);
          cInp.value = hex;
          cInp.nextElementSibling.textContent = hex;
          bindProp('stroke', hex, true);
        },
      });
    });
    const lineRecent = buildRecentColorsRow((hex) => {
      cInp.value = hex;
      cInp.nextElementSibling.textContent = hex;
      bindProp('stroke', hex, true);
    });
    if (lineRecent) lineGroup.appendChild(lineRecent);

    lineGroup.querySelector('[data-prop="strokeWidth"]').addEventListener('input', (e) => {
      bindProp('strokeWidth', Math.max(1, parseFloat(e.target.value) || 2), false);
    });
    const opRange = lineGroup.querySelector('[data-prop="opacity"]');
    const opVal = lineGroup.querySelector('#prop-opacity-val');
    opRange.addEventListener('input', () => {
      const pct = parseInt(opRange.value, 10);
      opVal.textContent = `${pct}%`;
      bindProp('opacity', pct / 100, false);
    });
    opRange.addEventListener('change', () => { historyRecordedForCurrentDrag = false; });

    lineGroup.querySelector('#btn-detach-binds')?.addEventListener('click', () => {
      updateLayer(page.id, layer.id, { startBind: null, endBind: null }, true);
      renderPropertiesPanel(true);
    });

    panel.appendChild(lineGroup);
    return;
  }

  // --- Group 1: Geometry & Transform ---
  const geomGroup = document.createElement('div');
  geomGroup.className = 'prop-group';
  geomGroup.innerHTML = `
    <div class="prop-group-title">${t('props.geomTitle')}</div>
    <div class="prop-grid-2">
      <div class="prop-field"><label>X</label><input class="prop-input" type="number" data-prop="x" value="${Math.round(layer.x)}" /></div>
      <div class="prop-field"><label>Y</label><input class="prop-input" type="number" data-prop="y" value="${Math.round(layer.y)}" /></div>
      <div class="prop-field"><label>${t('props.width')}</label><input class="prop-input" type="number" min="8" data-prop="width" value="${Math.round(layer.width)}" /></div>
      <div class="prop-field"><label>${t('props.height')}</label><input class="prop-input" type="number" min="8" data-prop="height" value="${Math.round(layer.height)}" /></div>
    </div>
    <div class="prop-grid-2">
      <div class="prop-field">
        <label>${t('props.rotation')}</label>
        <input class="prop-input" type="number" min="-360" max="360" data-prop="rotation" value="${Math.round(layer.rotation || 0)}" />
      </div>
      <div class="prop-field">
        <label>${t('props.opacity')}: <span id="prop-opacity-val">${Math.round((layer.opacity ?? 1) * 100)}%</span></label>
        <div class="prop-range-row">
          <input type="range" min="5" max="100" value="${Math.round((layer.opacity ?? 1) * 100)}" data-prop="opacity" />
        </div>
      </div>
    </div>
  `;

  ['x', 'y', 'width', 'height', 'rotation'].forEach((key) => {
    const inp = geomGroup.querySelector(`[data-prop="${key}"]`);
    inp.addEventListener('input', () => {
      const num = parseFloat(inp.value);
      if (Number.isNaN(num)) return;
      const val = (key === 'width' || key === 'height') ? Math.max(8, num) : num;
      bindProp(key, val, false);
    });
    inp.addEventListener('change', () => {
      historyRecordedForCurrentDrag = false;
    });
  });

  const opRange = geomGroup.querySelector('[data-prop="opacity"]');
  const opVal = geomGroup.querySelector('#prop-opacity-val');
  opRange.addEventListener('input', () => {
    const pct = parseInt(opRange.value, 10);
    opVal.textContent = `${pct}%`;
    bindProp('opacity', pct / 100, false);
  });
  opRange.addEventListener('change', () => {
    historyRecordedForCurrentDrag = false;
  });

  panel.appendChild(geomGroup);

  const buildHyperlinkGroup = (targetLayer) => {
    const group = document.createElement('div');
    group.className = 'prop-group';
    const curRaw = targetLayer.link || '';
    const curNorm = normalizeHyperlinkUrl(curRaw);
    group.innerHTML = `
      <div class="prop-group-title">🔗 ${t('props.linkSection')}</div>
      <div class="prop-field">
        <label>${t('props.linkUrl')}</label>
        <div class="prop-link-row">
          <input class="prop-input" type="url" data-prop="link" placeholder="${t('props.linkPlaceholder')}" autocomplete="off" />
          <button type="button" class="btn-icon-sm" id="btn-prop-open-link" title="${t('props.linkOpenTitle')}" ${curNorm ? '' : 'disabled'}>↗</button>
          <button type="button" class="btn-icon-sm danger" id="btn-prop-clear-link" title="${t('props.linkClearTitle')}" ${curRaw ? '' : 'disabled'}>✕</button>
        </div>
        <small style="color:var(--text-muted);font-size:11px">${t('props.linkHint')}</small>
      </div>
    `;
    const urlInp = group.querySelector('[data-prop="link"]');
    const btnOpen = group.querySelector('#btn-prop-open-link');
    const btnClear = group.querySelector('#btn-prop-clear-link');
    urlInp.value = curRaw;

    const syncButtons = () => {
      const val = urlInp.value.trim();
      const norm = normalizeHyperlinkUrl(val);
      btnOpen.disabled = !norm;
      btnClear.disabled = !val;
    };

    urlInp.addEventListener('input', () => {
      syncButtons();
      bindProp('link', urlInp.value.trim(), false);
    });
    urlInp.addEventListener('change', () => {
      const cleaned = urlInp.value.trim();
      const norm = cleaned ? normalizeHyperlinkUrl(cleaned) : '';
      urlInp.value = norm;
      syncButtons();
      bindProp('link', norm, true);
    });
    btnOpen.addEventListener('click', () => {
      const norm = normalizeHyperlinkUrl(urlInp.value);
      if (norm) window.open(norm, '_blank', 'noopener,noreferrer');
    });
    btnClear.addEventListener('click', () => {
      urlInp.value = '';
      syncButtons();
      bindProp('link', '', true);
    });
    return group;
  };

  // --- Type-specific groups ---
  if (layer.type === 'text') {
    const textGroup = document.createElement('div');
    textGroup.className = 'prop-group';
    const fontOptionsHtml = FONT_OPTIONS.map(
      (f) => `<option value="${f.value}"${(layer.fontFamily || 'Sarabun') === f.value ? ' selected' : ''}>${f.label}</option>`
    ).join('');

    const hasBg = layer.bgColor && layer.bgColor !== 'transparent';
    const hAlign = layer.align || 'left';
    const vAlign = layer.vAlign || 'top';

    textGroup.innerHTML = `
      <div class="prop-group-title">${t('props.textSection')}</div>
      <div class="prop-field">
        <label>${t('props.textLabel')}</label>
        <textarea class="prop-textarea" data-prop="text"></textarea>
      </div>
      <div class="prop-field">
        <label>${t('props.font')}</label>
        <select class="prop-select" data-prop="fontFamily">${fontOptionsHtml}</select>
      </div>
      <div class="prop-grid-2">
        <div class="prop-field">
          <label>${t('props.fontSize')}</label>
          <input class="prop-input" type="number" min="6" max="200" data-prop="fontSize" value="${layer.fontSize || DEFAULT_FONT_SIZE}" />
        </div>
        <div class="prop-field">
          <label>${t('props.lineHeight')}</label>
          <input class="prop-input" type="number" step="0.05" min="0.9" max="3" data-prop="lineHeight" value="${layer.lineHeight || 1.35}" />
        </div>
      </div>
      <div class="prop-field">
        <label>${t('props.fontStyle')}</label>
        <div class="seg-group">
          <button type="button" class="seg-btn${layer.fontWeight === '700' ? ' active' : ''}" data-action="bold" title="${t('props.bold')}"><strong>B</strong></button>
          <button type="button" class="seg-btn${layer.fontStyle === 'italic' ? ' active' : ''}" data-action="italic" title="${t('props.italic')}"><em>I</em></button>
          <button type="button" class="seg-btn${layer.underline ? ' active' : ''}" data-action="underline" title="${t('props.underline')}"><u>U</u></button>
        </div>
      </div>
      <div class="prop-grid-2">
        <div class="prop-field">
          <label>${t('props.hAlign')}</label>
          <div class="seg-group">
            <button type="button" class="seg-btn${hAlign === 'left' ? ' active' : ''}" data-align="left" title="${t('props.alignLeft')}">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="15" y2="12"/><line x1="3" y1="18" x2="18" y2="18"/>
              </svg>
            </button>
            <button type="button" class="seg-btn${hAlign === 'center' ? ' active' : ''}" data-align="center" title="${t('props.alignCenter')}">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <line x1="3" y1="6" x2="21" y2="6"/><line x1="6" y1="12" x2="18" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/>
              </svg>
            </button>
            <button type="button" class="seg-btn${hAlign === 'right' ? ' active' : ''}" data-align="right" title="${t('props.alignRight')}">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <line x1="3" y1="6" x2="21" y2="6"/><line x1="9" y1="12" x2="21" y2="12"/><line x1="6" y1="18" x2="21" y2="18"/>
              </svg>
            </button>
          </div>
        </div>
        <div class="prop-field">
          <label>${t('props.vAlign')}</label>
          <div class="seg-group">
            <button type="button" class="seg-btn${vAlign === 'top' ? ' active' : ''}" data-valign="top" title="${t('props.alignTop')}">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <line x1="4" y1="4" x2="20" y2="4"/><line x1="12" y1="8" x2="12" y2="20"/><polyline points="8 12 12 8 16 12"/>
              </svg>
            </button>
            <button type="button" class="seg-btn${vAlign === 'middle' ? ' active' : ''}" data-valign="middle" title="${t('props.alignMiddle')}">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <line x1="4" y1="12" x2="20" y2="12"/><polyline points="9 6 12 9 15 6"/><polyline points="9 18 12 15 15 18"/>
              </svg>
            </button>
            <button type="button" class="seg-btn${vAlign === 'bottom' ? ' active' : ''}" data-valign="bottom" title="${t('props.alignBottom')}">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <line x1="4" y1="20" x2="20" y2="20"/><line x1="12" y1="4" x2="12" y2="16"/><polyline points="8 12 12 16 16 12"/>
              </svg>
            </button>
          </div>
        </div>
      </div>
      <div class="prop-grid-2">
        <div class="prop-field">
          <label>${t('props.textColor')}</label>
          <div class="prop-color-wrap">
            <input type="color" data-prop="color" value="${layer.color || '#111827'}" />
            <span class="prop-color-hex">${layer.color || '#111827'}</span>
            <button type="button" class="btn-eyedropper" data-eyedrop="color" title="${t('tool.eyedropperTitle')}">${EYEDROPPER_ICON_SVG}</button>
          </div>
        </div>
        <div class="prop-field">
          <label>${t('props.bgColor')}</label>
          <div class="prop-color-wrap">
            <input type="checkbox" data-prop="hasBg" ${hasBg ? 'checked' : ''} title="${t('props.toggleBg')}" />
            <input type="color" data-prop="bgColor" value="${hasBg ? layer.bgColor : '#fef08a'}" ${hasBg ? '' : 'disabled'} />
            <button type="button" class="btn-eyedropper" data-eyedrop="bgColor" title="${t('props.pickBgColor')}">${EYEDROPPER_ICON_SVG}</button>
          </div>
        </div>
      </div>
    `;

    const ta = textGroup.querySelector('[data-prop="text"]');
    ta.value = layer.text || '';
    ta.addEventListener('input', () => {
      bindProp('text', ta.value, false);
      syncGeometryInputsLive(layer);
    });
    ta.addEventListener('change', () => { historyRecordedForCurrentDrag = false; });

    textGroup.querySelector('[data-prop="fontFamily"]').addEventListener('change', (e) => {
      bindProp('fontFamily', e.target.value, true);
    });
    textGroup.querySelector('[data-prop="fontSize"]').addEventListener('input', (e) => {
      const v = Math.max(6, parseFloat(e.target.value) || 12);
      bindProp('fontSize', v, false);
      syncGeometryInputsLive(layer);
    });
    textGroup.querySelector('[data-prop="lineHeight"]').addEventListener('input', (e) => {
      const v = Math.max(0.9, parseFloat(e.target.value) || 1.35);
      bindProp('lineHeight', v, false);
      syncGeometryInputsLive(layer);
    });

    textGroup.querySelector('[data-action="bold"]').addEventListener('click', (e) => {
      const next = layer.fontWeight === '700' ? '400' : '700';
      e.currentTarget.classList.toggle('active', next === '700');
      bindProp('fontWeight', next, true);
    });
    textGroup.querySelector('[data-action="italic"]').addEventListener('click', (e) => {
      const next = layer.fontStyle === 'italic' ? 'normal' : 'italic';
      e.currentTarget.classList.toggle('active', next === 'italic');
      bindProp('fontStyle', next, true);
    });
    textGroup.querySelector('[data-action="underline"]').addEventListener('click', (e) => {
      const next = !layer.underline;
      e.currentTarget.classList.toggle('active', next);
      bindProp('underline', next, true);
    });
    textGroup.querySelectorAll('[data-align]').forEach((btn) => {
      btn.addEventListener('click', () => {
        textGroup.querySelectorAll('[data-align]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        bindProp('align', btn.dataset.align, true);
      });
    });
    textGroup.querySelectorAll('[data-valign]').forEach((btn) => {
      btn.addEventListener('click', () => {
        textGroup.querySelectorAll('[data-valign]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        bindProp('vAlign', btn.dataset.valign, true);
      });
    });

    const colorInp = textGroup.querySelector('[data-prop="color"]');
    colorInp.addEventListener('input', () => {
      colorInp.nextElementSibling.textContent = colorInp.value;
      bindProp('color', colorInp.value, false);
    });
    colorInp.addEventListener('change', () => {
      recordRecentColor(colorInp.value);
      historyRecordedForCurrentDrag = false;
    });
    textGroup.querySelector('[data-eyedrop="color"]').addEventListener('click', (e) => {
      startEyedropper({
        triggerBtn: e.currentTarget,
        onPick: (hex) => {
          recordRecentColor(hex);
          colorInp.value = hex;
          colorInp.nextElementSibling.textContent = hex;
          bindProp('color', hex, true);
        },
      });
    });

    const bgToggle = textGroup.querySelector('[data-prop="hasBg"]');
    const bgColorInp = textGroup.querySelector('[data-prop="bgColor"]');
    bgToggle.addEventListener('change', () => {
      bgColorInp.disabled = !bgToggle.checked;
      bindProp('bgColor', bgToggle.checked ? bgColorInp.value : 'transparent', true);
    });
    bgColorInp.addEventListener('input', () => {
      if (bgToggle.checked) bindProp('bgColor', bgColorInp.value, false);
    });
    bgColorInp.addEventListener('change', () => {
      recordRecentColor(bgColorInp.value);
      historyRecordedForCurrentDrag = false;
    });
    textGroup.querySelector('[data-eyedrop="bgColor"]').addEventListener('click', (e) => {
      startEyedropper({
        triggerBtn: e.currentTarget,
        onPick: (hex) => {
          recordRecentColor(hex);
          bgToggle.checked = true;
          bgColorInp.disabled = false;
          bgColorInp.value = hex;
          bindProp('bgColor', hex, true);
        },
      });
    });

    const textRecent = buildRecentColorsRow((hex) => {
      colorInp.value = hex;
      colorInp.nextElementSibling.textContent = hex;
      bindProp('color', hex, true);
    });
    if (textRecent) textGroup.appendChild(textRecent);

    panel.appendChild(textGroup);
    panel.appendChild(buildHyperlinkGroup(layer));
  } else if (layer.type === 'image') {
    const imgGroup = document.createElement('div');
    imgGroup.className = 'prop-group';
    imgGroup.innerHTML = `
      <div class="prop-group-title">${t('props.imageSection')}</div>
      <div class="prop-grid-2">
        <button type="button" id="btn-image-removebg" class="btn btn-primary">${t('props.removeBg')}</button>
        <button type="button" id="btn-image-crop" class="btn btn-secondary">${t('props.cropImg')}</button>
      </div>
      <label class="checkbox-row">
        <input type="checkbox" data-prop="preserveAspect" ${layer.preserveAspect !== false ? 'checked' : ''} />
        <span>${t('props.preserveAspect')}</span>
      </label>
      <div class="prop-field">
        <label>${t('props.borderRadius')}: <span id="prop-radius-val">${Math.round(layer.borderRadius || 0)} pt</span></label>
        <div class="prop-range-row">
          <input type="range" min="0" max="80" value="${Math.round(layer.borderRadius || 0)}" data-prop="borderRadius" />
        </div>
      </div>
      <button type="button" id="btn-replace-layer-image" class="btn btn-ghost">${t('props.replaceImage')}</button>
    `;

    imgGroup.querySelector('#btn-image-removebg').addEventListener('click', () => {
      openRemoveBgModal(layer, (patch) => {
        updateLayer(page.id, layer.id, patch, true);
      });
    });
    imgGroup.querySelector('#btn-image-crop').addEventListener('click', () => {
      openCropImageModal(layer, (patch) => {
        updateLayer(page.id, layer.id, patch, true);
      });
    });

    imgGroup.querySelector('[data-prop="preserveAspect"]').addEventListener('change', (e) => {
      bindProp('preserveAspect', e.target.checked, true);
    });
    const rRange = imgGroup.querySelector('[data-prop="borderRadius"]');
    const rVal = imgGroup.querySelector('#prop-radius-val');
    rRange.addEventListener('input', () => {
      const v = parseInt(rRange.value, 10);
      rVal.textContent = `${v} pt`;
      bindProp('borderRadius', v, false);
    });
    rRange.addEventListener('change', () => { historyRecordedForCurrentDrag = false; });

    imgGroup.querySelector('#btn-replace-layer-image').addEventListener('click', () => {
      document.getElementById('input-replace-image').click();
    });

    panel.appendChild(imgGroup);
    panel.appendChild(buildHyperlinkGroup(layer));
  } else if (SHAPE_TYPES.includes(layer.type) || layer.type === 'highlight') {
    const shapeGroup = document.createElement('div');
    shapeGroup.className = 'prop-group';
    const hasFill = layer.fill && layer.fill !== 'transparent';
    const hasStroke = layer.stroke && layer.stroke !== 'transparent' && (layer.strokeWidth || 0) > 0;
    const supportsRadius = layer.type === 'rect' || layer.type === 'roundedRect' || layer.type === 'highlight';

    shapeGroup.innerHTML = `
      <div class="prop-group-title">${t('props.shapeSection')}</div>
      <div class="prop-grid-2">
        <div class="prop-field">
          <label>${t('props.fill')}</label>
          <div class="prop-color-wrap">
            <input type="checkbox" data-prop="hasFill" ${hasFill ? 'checked' : ''} />
            <input type="color" data-prop="fill" value="${hasFill ? layer.fill : '#6366f1'}" ${hasFill ? '' : 'disabled'} />
            <button type="button" class="btn-eyedropper" data-eyedrop="fill" title="${t('props.pickFill')}">${EYEDROPPER_ICON_SVG}</button>
          </div>
        </div>
        <div class="prop-field">
          <label>${t('props.stroke')}</label>
          <div class="prop-color-wrap">
            <input type="checkbox" data-prop="hasStroke" ${hasStroke ? 'checked' : ''} />
            <input type="color" data-prop="stroke" value="${hasStroke ? layer.stroke : '#4f46e5'}" ${hasStroke ? '' : 'disabled'} />
            <button type="button" class="btn-eyedropper" data-eyedrop="stroke" title="${t('props.pickStroke')}">${EYEDROPPER_ICON_SVG}</button>
          </div>
        </div>
      </div>
      <div class="prop-grid-2">
        <div class="prop-field">
          <label>${t('props.strokeWidth')}</label>
          <input class="prop-input" type="number" min="0" max="24" data-prop="strokeWidth" value="${layer.strokeWidth ?? 2}" />
        </div>
        ${supportsRadius ? `
        <div class="prop-field">
          <label>${t('props.cornerRadius')}</label>
          <input class="prop-input" type="number" min="0" max="60" data-prop="borderRadius" value="${layer.borderRadius ?? (layer.type === 'roundedRect' ? 14 : 0)}" />
        </div>` : '<div></div>'}
      </div>
    `;

    const fToggle = shapeGroup.querySelector('[data-prop="hasFill"]');
    const fColor = shapeGroup.querySelector('[data-prop="fill"]');
    fToggle.addEventListener('change', () => {
      fColor.disabled = !fToggle.checked;
      bindProp('fill', fToggle.checked ? fColor.value : 'transparent', true);
    });
    fColor.addEventListener('input', () => {
      if (fToggle.checked) bindProp('fill', fColor.value, false);
    });
    fColor.addEventListener('change', () => {
      recordRecentColor(fColor.value);
      historyRecordedForCurrentDrag = false;
    });
    shapeGroup.querySelector('[data-eyedrop="fill"]').addEventListener('click', (e) => {
      startEyedropper({
        triggerBtn: e.currentTarget,
        onPick: (hex) => {
          recordRecentColor(hex);
          fToggle.checked = true;
          fColor.disabled = false;
          fColor.value = hex;
          bindProp('fill', hex, true);
        },
      });
    });

    const sToggle = shapeGroup.querySelector('[data-prop="hasStroke"]');
    const sColor = shapeGroup.querySelector('[data-prop="stroke"]');
    const swInput = shapeGroup.querySelector('[data-prop="strokeWidth"]');
    sToggle.addEventListener('change', () => {
      sColor.disabled = !sToggle.checked;
      if (sToggle.checked) {
        const w = Math.max(1, parseFloat(swInput.value) || 2);
        swInput.value = String(w);
        updateLayer(page.id, layer.id, { stroke: sColor.value, strokeWidth: w }, true);
      } else {
        updateLayer(page.id, layer.id, { stroke: 'transparent', strokeWidth: 0 }, true);
      }
    });
    sColor.addEventListener('input', () => {
      if (sToggle.checked) bindProp('stroke', sColor.value, false);
    });
    sColor.addEventListener('change', () => {
      recordRecentColor(sColor.value);
      historyRecordedForCurrentDrag = false;
    });
    shapeGroup.querySelector('[data-eyedrop="stroke"]').addEventListener('click', (e) => {
      startEyedropper({
        triggerBtn: e.currentTarget,
        onPick: (hex) => {
          recordRecentColor(hex);
          sToggle.checked = true;
          sColor.disabled = false;
          sColor.value = hex;
          const w = Math.max(1, parseFloat(swInput.value) || 2);
          swInput.value = String(w);
          updateLayer(page.id, layer.id, { stroke: hex, strokeWidth: w }, true);
        },
      });
    });
    swInput.addEventListener('input', () => {
      bindProp('strokeWidth', Math.max(0, parseFloat(swInput.value) || 0), false);
    });

    const brInput = shapeGroup.querySelector('[data-prop="borderRadius"]');
    if (brInput) {
      brInput.addEventListener('input', () => {
        bindProp('borderRadius', Math.max(0, parseFloat(brInput.value) || 0), false);
      });
    }

    const shapeRecent = buildRecentColorsRow((hex) => {
      fToggle.checked = true;
      fColor.disabled = false;
      fColor.value = hex;
      bindProp('fill', hex, true);
    });
    if (shapeRecent) shapeGroup.appendChild(shapeRecent);

    panel.appendChild(shapeGroup);

    // Optional Text Inside Shape controls (for Flowchart / Diagram labels)
    if (layer.type !== 'highlight') {
      const labelGroup = document.createElement('div');
      labelGroup.className = 'prop-group';
      labelGroup.innerHTML = `
        <div class="prop-group-title">${t('props.shapeLabelSection')}</div>
        <div class="prop-field">
          <textarea class="prop-textarea" style="min-height:46px" data-prop="label" placeholder="${t('props.shapeLabelPlaceholder')}"></textarea>
        </div>
        <div class="prop-grid-2">
          <div class="prop-field">
            <label>${t('props.sizePt')}</label>
            <input class="prop-input" type="number" min="8" max="72" data-prop="labelFontSize" value="${layer.labelFontSize || DEFAULT_FONT_SIZE}" />
          </div>
          <div class="prop-field">
            <label>${t('props.textColor')}</label>
            <div class="prop-color-wrap">
              <input type="color" data-prop="labelColor" value="${layer.labelColor || '#1e293b'}" />
              <button type="button" class="btn-eyedropper" data-eyedrop="labelColor" title="${t('props.pickTextColor')}">${EYEDROPPER_ICON_SVG}</button>
            </div>
          </div>
        </div>
      `;
      const lTa = labelGroup.querySelector('[data-prop="label"]');
      lTa.value = layer.label || '';
      lTa.addEventListener('input', () => bindProp('label', lTa.value, false));
      lTa.addEventListener('change', () => { historyRecordedForCurrentDrag = false; });

      labelGroup.querySelector('[data-prop="labelFontSize"]').addEventListener('input', (e) => {
        bindProp('labelFontSize', Math.max(8, parseFloat(e.target.value) || DEFAULT_FONT_SIZE), false);
      });
      const lcInp = labelGroup.querySelector('[data-prop="labelColor"]');
      lcInp.addEventListener('input', () => bindProp('labelColor', lcInp.value, false));
      lcInp.addEventListener('change', () => { recordRecentColor(lcInp.value); historyRecordedForCurrentDrag = false; });
      labelGroup.querySelector('[data-eyedrop="labelColor"]').addEventListener('click', (e) => {
        startEyedropper({
          triggerBtn: e.currentTarget,
          onPick: (hex) => {
            recordRecentColor(hex);
            lcInp.value = hex;
            bindProp('labelColor', hex, true);
          },
        });
      });
      panel.appendChild(labelGroup);
      panel.appendChild(buildHyperlinkGroup(layer));
    }
  } else if (layer.type === 'draw') {
    const drawGroup = document.createElement('div');
    drawGroup.className = 'prop-group';
    const strokeCount = getDrawLayerStrokes(layer).length;
    const baseTitle = layer.isHighlighter ? t('props.drawHlStyle') : t('props.drawPenStyle');
    const drawTitle = strokeCount > 1 ? `${baseTitle}${t('props.strokeCountSuffix', { n: strokeCount })}` : baseTitle;
    drawGroup.innerHTML = `
      <div class="prop-group-title">${drawTitle}</div>
      <div class="prop-grid-2">
        <div class="prop-field">
          <label>${t('props.strokeColor')}</label>
          <div class="prop-color-wrap">
            <input type="color" data-prop="stroke" value="${layer.stroke || '#1e293b'}" />
            <span class="prop-color-hex">${layer.stroke || '#1e293b'}</span>
            <button type="button" class="btn-eyedropper" data-eyedrop="stroke" title="${t('props.pickLineColor')}">${EYEDROPPER_ICON_SVG}</button>
          </div>
        </div>
        <div class="prop-field">
          <label>${t('props.penTipPt')}</label>
          <input class="prop-input" type="number" min="1" max="64" data-prop="strokeWidth" value="${layer.strokeWidth || 3}" />
        </div>
      </div>
    `;
    const applyAllStrokesPatch = (key, val, recordNow = false) => {
      const unlockedSel = selLayers.filter((l) => !l.locked);
      if (unlockedSel.length > 1) {
        bindProp(key, val, recordNow);
        return;
      }
      const strokes = getDrawLayerStrokes(layer);
      const updatedStrokes = strokes.map((s) => ({ ...s, [key]: val }));
      const rec = recordNow || !historyRecordedForCurrentDrag;
      if (rec && !recordNow) historyRecordedForCurrentDrag = true;
      updateLayer(page.id, layer.id, { [key]: val, strokes: updatedStrokes }, rec);
    };

    const cInp = drawGroup.querySelector('[data-prop="stroke"]');
    cInp.addEventListener('input', () => {
      cInp.nextElementSibling.textContent = cInp.value;
      applyAllStrokesPatch('stroke', cInp.value, false);
    });
    cInp.addEventListener('change', () => { historyRecordedForCurrentDrag = false; });
    drawGroup.querySelector('[data-eyedrop="stroke"]').addEventListener('click', (e) => {
      startEyedropper({
        triggerBtn: e.currentTarget,
        onPick: (hex) => {
          cInp.value = hex;
          cInp.nextElementSibling.textContent = hex;
          applyAllStrokesPatch('stroke', hex, true);
        },
      });
    });

    const wInp = drawGroup.querySelector('[data-prop="strokeWidth"]');
    wInp.addEventListener('input', () => {
      applyAllStrokesPatch('strokeWidth', Math.max(1, parseFloat(wInp.value) || 2), false);
    });
    wInp.addEventListener('change', () => { historyRecordedForCurrentDrag = false; });

    panel.appendChild(drawGroup);
  }
}

/* ==================== Full-Screen Page Grid Organizer ==================== */

let gridThumbObserver = null;
let gridDraggedPageIds = [];

export function renderPageGridModal() {
  const modal = document.getElementById('page-grid-modal');
  if (!modal || modal.classList.contains('hidden')) return;

  const countBadge = document.getElementById('grid-page-count-badge');
  const selBadge = document.getElementById('grid-selected-badge');
  const sourcesBar = document.getElementById('grid-sources-bar');
  const body = document.getElementById('page-grid-body');
  const btnRot = document.getElementById('btn-grid-rotate');
  const btnDup = document.getElementById('btn-grid-dup');
  const btnExp = document.getElementById('btn-grid-export-sel');
  const btnDel = document.getElementById('btn-grid-delete');

  countBadge.textContent = t('sidebar.pageCount', { n: state.pages.length });
  const selCount = state.selectedPageIds.length;
  selBadge.classList.toggle('hidden', selCount === 0);
  if (selCount > 0) selBadge.textContent = t('sidebar.multiSelected', { n: selCount });

  const noSel = selCount === 0;
  if (btnRot) btnRot.disabled = noSel;
  if (btnDup) btnDup.disabled = noSel;
  if (btnExp) btnExp.disabled = noSel;
  if (btnDel) btnDel.disabled = noSel;

  // Source chips legend
  const activeSourceIds = new Set(state.pages.map((p) => p.sourceId).filter(Boolean));
  const usedSources = state.sourceOrder
    .filter((sid) => activeSourceIds.has(sid) && state.sources[sid])
    .map((sid) => state.sources[sid]);

  if (usedSources.length > 0) {
    sourcesBar.classList.remove('hidden');
    sourcesBar.innerHTML = '';
    for (const src of usedSources) {
      const chip = document.createElement('div');
      chip.className = 'source-chip';
      chip.innerHTML = `<span class="source-chip-dot" style="background:${src.color}"></span><span class="source-chip-name"></span>`;
      chip.querySelector('.source-chip-name').textContent = `${src.name} (${t('sidebar.pageCount', { n: src.pageCount })})`;
      sourcesBar.appendChild(chip);
    }
  } else {
    sourcesBar.classList.add('hidden');
    sourcesBar.innerHTML = '';
  }

  // Cache rendered canvases inside grid modal to prevent flicker on updates
  const prevCanvasMap = new Map();
  body.querySelectorAll('.grid-page-card').forEach((c) => {
    const pid = c.dataset.pageId;
    const cv = c.querySelector('canvas.grid-thumb-canvas');
    if (pid && cv) prevCanvasMap.set(pid, { canvas: cv, key: cv.dataset.renderedKey || '' });
  });

  if (gridThumbObserver) gridThumbObserver.disconnect();
  gridThumbObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const canvas = entry.target;
        const page = state.pages.find((p) => p.id === canvas.dataset.pageId);
        if (page) {
          const { width, height } = getEffectivePageSize(page);
          const scale = Math.min(240 / width, 200 / height);
          enqueueThumbRender(page, canvas, scale);
        }
        gridThumbObserver.unobserve(canvas);
      }
    },
    { root: body, rootMargin: '300px 0px' }
  );

  body.innerHTML = '';
  const selectedPageSet = new Set(state.selectedPageIds);

  state.pages.forEach((page, index) => {
    const isPrimary = page.id === state.selectedPageId;
    const isMulti = selectedPageSet.has(page.id);
    const src = page.sourceId ? state.sources[page.sourceId] : null;
    const srcColor = src ? src.color : '#64748b';
    const srcLabel = src ? src.name : (page.pageLabel || t('page.blankA4'));

    const card = document.createElement('div');
    card.className = `grid-page-card${isPrimary ? ' selected' : ''}${isMulti ? ' multi-selected' : ''}`;
    card.dataset.pageId = page.id;
    card.dataset.pageIndex = String(index);
    card.draggable = true;

    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'grid-thumb-wrap';

    const renderKey = computePageThumbKey(page);
    const { width, height } = getEffectivePageSize(page);
    const ratio = width / Math.max(1, height);
    const cached = prevCanvasMap.get(page.id);
    let thumbCanvas;
    if (cached && cached.canvas) {
      thumbCanvas = cached.canvas;
      if (ratio >= 1.33) {
        thumbCanvas.style.width = '100%';
        thumbCanvas.style.height = 'auto';
      } else {
        thumbCanvas.style.height = '100%';
        thumbCanvas.style.width = 'auto';
      }
      if (cached.key !== renderKey) {
        thumbCanvas.dataset.renderKey = renderKey;
        thumbCanvas.dataset.queuedKey = '';
        gridThumbObserver.observe(thumbCanvas);
      }
    } else {
      thumbCanvas = document.createElement('canvas');
      thumbCanvas.className = 'grid-thumb-canvas';
      thumbCanvas.dataset.renderKey = renderKey;
      thumbCanvas.dataset.pageId = page.id;
      if (ratio >= 1.33) {
        thumbCanvas.style.width = '100%';
        thumbCanvas.style.height = 'auto';
      } else {
        thumbCanvas.style.height = '100%';
        thumbCanvas.style.width = 'auto';
      }
      gridThumbObserver.observe(thumbCanvas);
    }
    thumbWrap.appendChild(thumbCanvas);

    if (isMulti && selCount > 1) {
      const check = document.createElement('span');
      check.className = 'page-check-pill';
      check.textContent = '✓';
      thumbWrap.appendChild(check);
    }
    if (page.layers.length > 0) {
      const pill = document.createElement('span');
      pill.className = 'page-layer-pill';
      pill.textContent = `${page.layers.length} L`;
      thumbWrap.appendChild(pill);
    }

    const footer = document.createElement('div');
    footer.className = 'page-card-footer';
    const meta = document.createElement('div');
    meta.className = 'page-meta';
    meta.innerHTML = `
      <span class="page-num-badge">${index + 1}</span>
      <span class="page-source-dot" style="background:${srcColor}"></span>
      <span class="page-source-label"></span>
    `;
    meta.querySelector('.page-source-label').textContent = srcLabel;
    meta.querySelector('.page-source-label').title = srcLabel;

    const actions = document.createElement('div');
    actions.className = 'page-card-actions';

    const btnR = document.createElement('button');
    btnR.className = 'btn-icon-sm';
    btnR.title = t('page.rotate90');
    btnR.textContent = '↻';
    btnR.addEventListener('click', (e) => { e.stopPropagation(); rotatePage(page.id, 90); });

    const btnD = document.createElement('button');
    btnD.className = 'btn-icon-sm';
    btnD.title = t('page.duplicate');
    btnD.textContent = '⧉';
    btnD.addEventListener('click', (e) => { e.stopPropagation(); duplicatePage(page.id); });

    const btnX = document.createElement('button');
    btnX.className = 'btn-icon-sm danger';
    btnX.title = t('page.delete');
    btnX.textContent = '✕';
    btnX.addEventListener('click', (e) => { e.stopPropagation(); deletePage(page.id); });

    actions.append(btnR, btnD, btnX);
    footer.append(meta, actions);
    card.append(thumbWrap, footer);

    card.addEventListener('click', (e) => {
      selectPage(page.id, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey });
    });

    // Double-click jumps straight into editing that page
    card.addEventListener('dblclick', () => {
      selectPage(page.id);
      modal.classList.add('hidden');
    });

    // Drag & Drop Reorder (Single or Multi-selected block, horizontal left/right indicators!)
    card.addEventListener('dragstart', (e) => {
      if (selectedPageSet.has(page.id) && state.selectedPageIds.length > 1) {
        gridDraggedPageIds = [...state.selectedPageIds];
        body.querySelectorAll('.grid-page-card.multi-selected').forEach((c) => c.classList.add('dragging'));
      } else {
        gridDraggedPageIds = [page.id];
        card.classList.add('dragging');
      }
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', `grid-pages:${gridDraggedPageIds.join(',')}`);
    });
    card.addEventListener('dragend', () => {
      gridDraggedPageIds = [];
      body.querySelectorAll('.grid-page-card').forEach((c) => {
        c.classList.remove('dragging', 'drag-over-left', 'drag-over-right');
      });
    });
    card.addEventListener('dragover', (e) => {
      if (!gridDraggedPageIds.length || gridDraggedPageIds.includes(page.id)) return;
      e.preventDefault();
      const rect = card.getBoundingClientRect();
      const isLeft = e.clientX < rect.left + rect.width / 2;
      card.classList.toggle('drag-over-left', isLeft);
      card.classList.toggle('drag-over-right', !isLeft);
    });
    card.addEventListener('dragleave', (e) => {
      if (card.contains(e.relatedTarget)) return;
      card.classList.remove('drag-over-left', 'drag-over-right');
    });
    card.addEventListener('drop', (e) => {
      if (!gridDraggedPageIds.length || gridDraggedPageIds.includes(page.id)) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = card.getBoundingClientRect();
      const placeAfter = card.classList.contains('drag-over-right')
        ? true
        : card.classList.contains('drag-over-left')
          ? false
          : e.clientX >= rect.left + rect.width / 2;

      if (gridDraggedPageIds.length === 1) {
        const fromIdx = state.pages.findIndex((p) => p.id === gridDraggedPageIds[0]);
        let targetIdx = placeAfter ? index + 1 : index;
        if (fromIdx < targetIdx) targetIdx -= 1;
        reorderPage(fromIdx, targetIdx);
      } else {
        reorderPagesBlock(gridDraggedPageIds, index, placeAfter);
      }
      gridDraggedPageIds = [];
    });

    body.appendChild(card);
  });

  // Also allow dropping in the empty trailing space of the grid to move pages to the very end
  body.ondragover = (e) => {
    if (!gridDraggedPageIds.length) return;
    if (e.target === body) e.preventDefault();
  };
  body.ondrop = (e) => {
    if (!gridDraggedPageIds.length || e.target !== body || state.pages.length === 0) return;
    e.preventDefault();
    const lastIdx = state.pages.length - 1;
    if (gridDraggedPageIds.length === 1) {
      const fromIdx = state.pages.findIndex((p) => p.id === gridDraggedPageIds[0]);
      reorderPage(fromIdx, lastIdx);
    } else {
      reorderPagesBlock(gridDraggedPageIds, lastIdx, true);
    }
    gridDraggedPageIds = [];
  };
}

export function renderAll(reason = 'update') {
  renderChrome();
  if (reason !== 'layer-props' && reason !== 'tool' && reason !== 'zoom') {
    renderLeftSidebar();
    renderPageGridModal();
  } else if (reason === 'layer-props') {
    scheduleActivePageThumbRefresh();
  }
  renderStage();
  renderLayersPanel();
  renderPropertiesPanel(reason === 'history' || reason === 'project-loaded' || reason === 'selection' || reason === 'lang');
}
