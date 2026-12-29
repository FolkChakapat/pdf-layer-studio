/**
 * Centralized reactive store with snapshot-based Undo/Redo history.
 * Supports:
 *  - Multi-page selection (Ctrl / Shift) & multi-page block reordering
 *  - Multi-layer selection & Layer Grouping (Group / Ungroup)
 *  - Shapes, Text (horizontal & vertical alignment), Images, Freehand, and Smart Connectors (Lines/Arrows)
 */

import { t, getShapeLabel, getLineLabel } from './i18n.js';

const SOURCE_PALETTE = [
  '#6366f1',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#06b6d4',
  '#8b5cf6',
  '#f97316',
  '#14b8a6',
];

let uidCounter = 1;
export function createId(prefix = 'id') {
  uidCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${uidCounter.toString(36)}`;
}

/**
 * Normalize and validate a user-entered hyperlink URL.
 * Rejects dangerous schemes (javascript:, data:, vbscript:) and prepends https:// when omitted.
 */
export function normalizeHyperlinkUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/^(javascript|data|vbscript):/i.test(trimmed)) return '';
  if (/^(https?:|mailto:|tel:)/i.test(trimmed)) return trimmed;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return `mailto:${trimmed}`;
  return `https://${trimmed}`;
}

let textMeasureCtx = null;
function getTextMeasureCtx() {
  if (textMeasureCtx) return textMeasureCtx;
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  textMeasureCtx = c.getContext('2d');
  return textMeasureCtx;
}

/**
 * Measure wrapped text lines and required box dimensions (matches pdfEngine.js wrapping logic).
 */
export function measureTextBoxMetrics(
  text,
  {
    fontFamily = 'Sarabun',
    fontSize = DEFAULT_FONT_SIZE,
    fontWeight = '400',
    fontStyle = 'normal',
    lineHeight = 1.35,
    padding = 6,
    maxWidth = 400,
  } = {}
) {
  const ctx = getTextMeasureCtx();
  const paragraphs = String(text || '').split('\n');
  const lhPx = fontSize * (lineHeight || 1.35);
  const availW = Math.max(20, maxWidth - padding * 2);

  if (!ctx) {
    const lines = Math.max(1, paragraphs.length);
    return {
      lineCount: lines,
      maxLineWidth: maxWidth,
      neededHeight: lines * lhPx + padding * 2 + 4,
    };
  }

  ctx.font = `${fontStyle} ${fontWeight} ${fontSize}px "${fontFamily}", "Sarabun", "Noto Sans Thai", sans-serif`;

  let maxRawLineW = 0;
  const wrapped = [];
  for (const para of paragraphs) {
    if (!para) {
      wrapped.push('');
      continue;
    }
    maxRawLineW = Math.max(maxRawLineW, ctx.measureText(para).width);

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
      if (ctx.measureText(test).width <= availW || !current) {
        current = test;
      } else {
        wrapped.push(current);
        current = token.trimStart ? (token.trim() === '' ? '' : token) : token;
      }
    }
    wrapped.push(current);
  }

  const lineCount = Math.max(1, wrapped.length);
  return {
    lineCount,
    maxLineWidth: maxRawLineW + padding * 2 + 8,
    neededHeight: Math.ceil(lineCount * lhPx + padding * 2 + 6),
  };
}

export function getDrawLayerStrokes(layer) {
  if (!layer || layer.type !== 'draw') return [];
  if (Array.isArray(layer.strokes) && layer.strokes.length > 0) {
    return layer.strokes;
  }
  if (Array.isArray(layer.points) && layer.points.length > 0) {
    return [
      {
        points: layer.points,
        stroke: layer.stroke || '#1e293b',
        strokeWidth: layer.strokeWidth || 3,
      },
    ];
  }
  return [];
}

export function getEffectivePageSize(page) {
  if (!page) return { width: 595.28, height: 841.89 };
  const rot = ((page.rotation || 0) % 360 + 360) % 360;
  if (rot === 90 || rot === 270) {
    return { width: page.baseHeight, height: page.baseWidth };
  }
  return { width: page.baseWidth, height: page.baseHeight };
}

/**
 * Compute world coordinates of a shape's anchor port ('top'|'right'|'bottom'|'left'|'center'),
 * respecting layer rotation.
 */
export function getLayerAnchorPoint(layer, anchor = 'center') {
  const cx = layer.x + layer.width / 2;
  const cy = layer.y + layer.height / 2;
  let lx = 0;
  let ly = 0;
  if (anchor === 'top') ly = -layer.height / 2;
  else if (anchor === 'bottom') ly = layer.height / 2;
  else if (anchor === 'left') lx = -layer.width / 2;
  else if (anchor === 'right') lx = layer.width / 2;

  const deg = layer.rotation || 0;
  if (!deg) return { x: cx + lx, y: cy + ly };
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: cx + lx * cos - ly * sin,
    y: cy + lx * sin + ly * cos,
  };
}

/**
 * Update bounding box (x, y, width, height) of a connector/line layer from its (x1,y1)-(x2,y2).
 */
export function syncConnectorBounds(layer) {
  if (!layer || layer.type !== 'line') return;
  const pad = Math.max(10, (layer.strokeWidth || 2) * 3);
  const minX = Math.min(layer.x1, layer.x2) - pad;
  const minY = Math.min(layer.y1, layer.y2) - pad;
  const maxX = Math.max(layer.x1, layer.x2) + pad;
  const maxY = Math.max(layer.y1, layer.y2) + pad;
  layer.x = minX;
  layer.y = minY;
  layer.width = Math.max(20, maxX - minX);
  layer.height = Math.max(20, maxY - minY);
}

/**
 * Recalculate endpoints for all connectors attached to shapes on a page.
 */
export function syncConnectedLines(page) {
  if (!page || !Array.isArray(page.layers)) return;
  const byId = new Map(page.layers.map((l) => [l.id, l]));
  for (const layer of page.layers) {
    if (layer.type !== 'line') continue;
    let changed = false;
    if (layer.startBind && layer.startBind.layerId) {
      const target = byId.get(layer.startBind.layerId);
      if (target) {
        const pt = getLayerAnchorPoint(target, layer.startBind.anchor || 'center');
        layer.x1 = pt.x;
        layer.y1 = pt.y;
        changed = true;
      } else {
        layer.startBind = null;
      }
    }
    if (layer.endBind && layer.endBind.layerId) {
      const target = byId.get(layer.endBind.layerId);
      if (target) {
        const pt = getLayerAnchorPoint(target, layer.endBind.anchor || 'center');
        layer.x2 = pt.x;
        layer.y2 = pt.y;
        changed = true;
      } else {
        layer.endBind = null;
      }
    }
    if (changed) {
      syncConnectorBounds(layer);
    }
  }
}

function deepClonePages(pages) {
  return JSON.parse(JSON.stringify(pages));
}

export const DEFAULT_FONT_SIZE = 16;

export const PAGE_SIZE_PRESETS = [
  { id: 'a4-portrait', label: 'A4 แนวตั้ง', sub: '210 × 297 mm', width: 595.28, height: 841.89 },
  { id: 'a4-landscape', label: 'A4 แนวนอน', sub: '297 × 210 mm', width: 841.89, height: 595.28 },
  { id: 'ppt-16-9', label: 'PowerPoint 16:9', sub: 'Widescreen Slide (960 × 540 pt)', width: 960, height: 540 },
  { id: 'ppt-4-3', label: 'PowerPoint 4:3', sub: 'Standard Slide (720 × 540 pt)', width: 720, height: 540 },
  { id: 'a3-portrait', label: 'A3 แนวตั้ง', sub: '297 × 420 mm', width: 841.89, height: 1190.55 },
  { id: 'a5-portrait', label: 'A5 แนวตั้ง', sub: '148 × 210 mm', width: 419.53, height: 595.28 },
  { id: 'letter', label: 'US Letter', sub: '8.5 × 11 in', width: 612, height: 792 },
  { id: 'square', label: 'สี่เหลี่ยมจัตุรัส 1:1', sub: '720 × 720 pt', width: 720, height: 720 },
];

export const SHAPE_TYPES = [
  'rect',
  'roundedRect',
  'ellipse',
  'triangle',
  'diamond',
  'hexagon',
  'star',
  'blockArrow',
  'callout',
  'database',
];

export const LINE_TYPES = ['line', 'arrow', 'doubleArrow', 'elbowArrow', 'curvedArrow'];

function loadRecentColors() {
  const defaults = ['#111827', '#4f46e5', '#059669', '#dc2626', '#f59e0b', '#0ea5e9', '#ffffff'];
  try {
    const raw = localStorage.getItem('pdfStudio.recentColors');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed.slice(0, 10);
    }
  } catch (_) { /* ignore */ }
  return defaults;
}

export const DEFAULT_TOOL_KEEP_MAP = {
  draw: true,
  highlight: true,
  eraser: true,
  text: false,
  shape: true,
  line: false,
  image: false,
};

export const TOOL_KEEP_LABELS = {
  draw: 'ปากกา / วาดเส้น',
  highlight: 'ไฮไลต์',
  eraser: 'ยางลบ',
  text: 'ข้อความ',
  shape: 'รูปร่าง',
  line: 'เส้น / ลูกศร',
  image: 'รูปภาพ',
};

export function getToolKeepGroup(tool) {
  if (!tool || tool === 'select') return null;
  if (tool === 'draw' || tool === 'highlight' || tool === 'eraser' || tool === 'text' || tool === 'image') {
    return tool;
  }
  if (SHAPE_TYPES.includes(tool)) return 'shape';
  if (LINE_TYPES.includes(tool)) return 'line';
  return null;
}

function loadToolKeepMap() {
  try {
    const raw = localStorage.getItem('pdfStudio.toolKeepMap');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const merged = { ...DEFAULT_TOOL_KEEP_MAP };
        for (const k of Object.keys(DEFAULT_TOOL_KEEP_MAP)) {
          if (typeof parsed[k] === 'boolean') merged[k] = parsed[k];
        }
        return merged;
      }
    }
  } catch (_) { /* ignore */ }
  return { ...DEFAULT_TOOL_KEEP_MAP };
}

export const state = {
  /** @type {Record<string, { id: string, name: string, color: string, bytes: Uint8Array, pageCount: number }>} */
  sources: {},
  sourceOrder: [],

  /**
   * @type {Array<{
   *   id: string,
   *   sourceId: string | null,
   *   sourcePageIndex: number,
   *   intrinsicRotation: number,
   *   baseWidth: number,
   *   baseHeight: number,
   *   rotation: number,
   *   baseVisible: boolean,
   *   groups: Record<string, { id: string, name: string, collapsed: boolean }>,
   *   layers: Array<any>
   * }>}
   */
  pages: [],

  selectedPageId: null,
  selectedPageIds: [],
  lastClickedPageIndex: -1,

  selectedLayerId: null,
  selectedLayerIds: [],
  lastClickedLayerId: null,

  activeTool: 'select', // select | text | image | highlight | draw | <SHAPE_TYPES> | <LINE_TYPES>
  activeShapeTool: 'rect',
  activeLineTool: 'curvedArrow',
  zoom: 1.0,

  drawSettings: {
    color: '#1e293b',
    strokeWidth: 3,
  },

  highlightSettings: {
    mode: 'pen', // 'pen' (default) | 'shape'
    color: '#fde047',
    strokeWidth: 18,
    opacity: 0.45,
  },

  eraserSettings: {
    mode: 'stroke', // 'stroke' (default: erase whole stroke/highlight) | 'partial' (erase touched portion)
    size: 16,
  },

  toolColors: {
    text: '#111827',
    shapeStroke: '#4f46e5',
    shapeFill: '#eef2ff',
    line: '#1e293b',
  },

  lastPagePresetId: 'a4-portrait',

  /** Per-tool sticky setting: true = keep tool active after use, false = auto-switch back to Select */
  toolKeepMap: loadToolKeepMap(),

  historyPast: [],
  historyFuture: [],
  maxHistory: 50,

  /** In-app clipboard for Copy/Cut/Paste across same or different pages */
  clipboard: null, // { layers: Layer[], groups: Record<string, Group>, sourcePageId: string, pasteCount: number }

  /** Document / Recent color swatches */
  recentColors: loadRecentColors(),
};

export function recordRecentColor(hex) {
  if (!hex || typeof hex !== 'string' || !hex.startsWith('#')) return;
  const norm = hex.toLowerCase();
  const next = [norm, ...state.recentColors.filter((c) => c.toLowerCase() !== norm)].slice(0, 10);
  state.recentColors = next;
  try {
    localStorage.setItem('pdfStudio.recentColors', JSON.stringify(next));
  } catch (_) { /* ignore */ }
}

const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notify(reason = 'update') {
  for (const fn of listeners) {
    fn(state, reason);
  }
}

export function nextSourceColor() {
  return SOURCE_PALETTE[state.sourceOrder.length % SOURCE_PALETTE.length];
}

export function getSelectedPage() {
  return state.pages.find((p) => p.id === state.selectedPageId) || null;
}

export function getSelectedLayer() {
  const page = getSelectedPage();
  if (!page || !state.selectedLayerId) return null;
  return page.layers.find((l) => l.id === state.selectedLayerId) || null;
}

export function getSelectedLayers() {
  const page = getSelectedPage();
  if (!page) return [];
  const idSet = new Set(state.selectedLayerIds);
  if (state.selectedLayerId) idSet.add(state.selectedLayerId);
  return page.layers.filter((l) => idSet.has(l.id));
}

export function ensurePageGroups(page) {
  if (!page.groups || typeof page.groups !== 'object') {
    page.groups = {};
  }
  return page.groups;
}

function cleanupEmptyGroups(page) {
  if (!page || !page.groups) return;
  const used = new Set(page.layers.map((l) => l.groupId).filter(Boolean));
  for (const gid of Object.keys(page.groups)) {
    if (!used.has(gid)) {
      delete page.groups[gid];
    }
  }
}

export function pushHistory() {
  state.historyPast.push({
    pages: deepClonePages(state.pages),
    selectedPageId: state.selectedPageId,
    selectedPageIds: [...state.selectedPageIds],
    selectedLayerId: state.selectedLayerId,
    selectedLayerIds: [...state.selectedLayerIds],
  });
  if (state.historyPast.length > state.maxHistory) {
    state.historyPast.shift();
  }
  state.historyFuture = [];
}

export function canUndo() {
  return state.historyPast.length > 0;
}

export function canRedo() {
  return state.historyFuture.length > 0;
}

export function undo() {
  if (!canUndo()) return false;
  state.historyFuture.push({
    pages: deepClonePages(state.pages),
    selectedPageId: state.selectedPageId,
    selectedPageIds: [...state.selectedPageIds],
    selectedLayerId: state.selectedLayerId,
    selectedLayerIds: [...state.selectedLayerIds],
  });
  const snap = state.historyPast.pop();
  state.pages = snap.pages;
  state.selectedPageId = snap.selectedPageId;
  state.selectedPageIds = snap.selectedPageIds || (snap.selectedPageId ? [snap.selectedPageId] : []);
  state.selectedLayerId = snap.selectedLayerId;
  state.selectedLayerIds = snap.selectedLayerIds || (snap.selectedLayerId ? [snap.selectedLayerId] : []);
  if (state.selectedPageId && !state.pages.some((p) => p.id === state.selectedPageId)) {
    state.selectedPageId = state.pages[0]?.id || null;
    state.selectedPageIds = state.selectedPageId ? [state.selectedPageId] : [];
  }
  notify('history');
  return true;
}

export function redo() {
  if (!canRedo()) return false;
  state.historyPast.push({
    pages: deepClonePages(state.pages),
    selectedPageId: state.selectedPageId,
    selectedPageIds: [...state.selectedPageIds],
    selectedLayerId: state.selectedLayerId,
    selectedLayerIds: [...state.selectedLayerIds],
  });
  const snap = state.historyFuture.pop();
  state.pages = snap.pages;
  state.selectedPageId = snap.selectedPageId;
  state.selectedPageIds = snap.selectedPageIds || (snap.selectedPageId ? [snap.selectedPageId] : []);
  state.selectedLayerId = snap.selectedLayerId;
  state.selectedLayerIds = snap.selectedLayerIds || (snap.selectedLayerId ? [snap.selectedLayerId] : []);
  notify('history');
  return true;
}

/* ==================== Page Actions (with Multi-Select) ==================== */

export function addBlankPage(afterSelected = true, options = {}) {
  pushHistory();
  const width = Math.max(120, Math.min(4000, parseFloat(options.width) || 595.28));
  const height = Math.max(120, Math.min(4000, parseFloat(options.height) || 841.89));
  const pageLabel = options.label || (Math.abs(width - 595.28) < 1 && Math.abs(height - 841.89) < 1 ? t('page.blankA4') : t('page.blankCustom', { w: Math.round(width), h: Math.round(height) }));
  const page = {
    id: createId('page'),
    sourceId: null,
    sourcePageIndex: -1,
    intrinsicRotation: 0,
    baseWidth: width,
    baseHeight: height,
    pageLabel,
    rotation: 0,
    baseVisible: true,
    groups: {},
    layers: [],
  };

  if (afterSelected && state.selectedPageId) {
    const idx = state.pages.findIndex((p) => p.id === state.selectedPageId);
    state.pages.splice(idx + 1, 0, page);
  } else {
    state.pages.push(page);
  }

  state.selectedPageId = page.id;
  state.selectedPageIds = [page.id];
  state.lastClickedPageIndex = state.pages.findIndex((p) => p.id === page.id);
  state.selectedLayerId = null;
  state.selectedLayerIds = [];
  notify('pages');
  return page;
}

export function selectPage(pageId, { ctrl = false, shift = false } = {}) {
  const idx = state.pages.findIndex((p) => p.id === pageId);
  if (idx === -1) return;

  if (shift && state.lastClickedPageIndex >= 0 && state.lastClickedPageIndex < state.pages.length) {
    const start = Math.min(state.lastClickedPageIndex, idx);
    const end = Math.max(state.lastClickedPageIndex, idx);
    const rangeIds = state.pages.slice(start, end + 1).map((p) => p.id);
    if (ctrl) {
      const merged = new Set([...state.selectedPageIds, ...rangeIds]);
      state.selectedPageIds = state.pages.filter((p) => merged.has(p.id)).map((p) => p.id);
    } else {
      state.selectedPageIds = rangeIds;
    }
    state.selectedPageId = pageId;
  } else if (ctrl) {
    const exists = state.selectedPageIds.includes(pageId);
    if (exists) {
      if (state.selectedPageIds.length > 1) {
        state.selectedPageIds = state.selectedPageIds.filter((id) => id !== pageId);
        if (state.selectedPageId === pageId) {
          state.selectedPageId = state.selectedPageIds[state.selectedPageIds.length - 1];
        }
      }
    } else {
      state.selectedPageIds = [...state.selectedPageIds, pageId];
      state.selectedPageId = pageId;
    }
    state.lastClickedPageIndex = idx;
  } else {
    if (state.selectedPageId === pageId && state.selectedPageIds.length === 1 && state.selectedPageIds[0] === pageId) {
      return;
    }
    state.selectedPageId = pageId;
    state.selectedPageIds = [pageId];
    state.lastClickedPageIndex = idx;
  }

  state.selectedLayerId = null;
  state.selectedLayerIds = [];
  notify('selection');
}

export function clearMultiPageSelection() {
  if (!state.selectedPageId) return;
  state.selectedPageIds = [state.selectedPageId];
  notify('selection');
}

export function reorderPage(fromIndex, toIndex) {
  if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) return;
  if (fromIndex >= state.pages.length || toIndex >= state.pages.length) return;
  pushHistory();
  const [moved] = state.pages.splice(fromIndex, 1);
  state.pages.splice(toIndex, 0, moved);
  notify('pages');
}

/**
 * Move multiple selected pages together as a contiguous block, inserting before/after targetIndex.
 */
export function reorderPagesBlock(movingPageIds, targetIndex, placeAfter = false) {
  const movingSet = new Set(movingPageIds);
  if (movingSet.size === 0) return;
  if (targetIndex < 0 || targetIndex >= state.pages.length) return;

  const targetPage = state.pages[targetIndex];
  if (movingSet.has(targetPage.id)) return;

  pushHistory();

  // Extract moving pages preserving their relative order
  const movingPages = state.pages.filter((p) => movingSet.has(p.id));
  const remainingPages = state.pages.filter((p) => !movingSet.has(p.id));

  let insertPos = remainingPages.findIndex((p) => p.id === targetPage.id);
  if (insertPos === -1) return;
  if (placeAfter) insertPos += 1;

  remainingPages.splice(insertPos, 0, ...movingPages);
  state.pages = remainingPages;
  notify('pages');
}

export function rotatePages(pageIds, deltaDeg = 90) {
  const idSet = new Set(pageIds);
  if (!idSet.size) return;
  pushHistory();
  for (const p of state.pages) {
    if (idSet.has(p.id)) {
      p.rotation = ((p.rotation || 0) + deltaDeg + 360) % 360;
    }
  }
  notify('pages');
}

export function rotatePage(pageId, deltaDeg = 90) {
  rotatePages([pageId], deltaDeg);
}

export function duplicatePage(pageId) {
  const idx = state.pages.findIndex((p) => p.id === pageId);
  if (idx === -1) return;
  pushHistory();
  const clone = JSON.parse(JSON.stringify(state.pages[idx]));
  clone.id = createId('page');

  // Remap layer & group IDs and connector bindings cleanly
  const layerIdMap = new Map();
  const groupIdMap = new Map();
  const newGroups = {};
  for (const [oldGid, grp] of Object.entries(clone.groups || {})) {
    const newGid = createId('grp');
    groupIdMap.set(oldGid, newGid);
    newGroups[newGid] = { ...grp, id: newGid };
  }
  clone.groups = newGroups;
  clone.layers.forEach((l) => {
    layerIdMap.set(l.id, createId('layer'));
  });
  clone.layers = clone.layers.map((l) => {
    const nl = { ...l, id: layerIdMap.get(l.id) };
    if (nl.groupId && groupIdMap.has(nl.groupId)) nl.groupId = groupIdMap.get(nl.groupId);
    if (nl.startBind?.layerId && layerIdMap.has(nl.startBind.layerId)) {
      nl.startBind = { ...nl.startBind, layerId: layerIdMap.get(nl.startBind.layerId) };
    }
    if (nl.endBind?.layerId && layerIdMap.has(nl.endBind.layerId)) {
      nl.endBind = { ...nl.endBind, layerId: layerIdMap.get(nl.endBind.layerId) };
    }
    return nl;
  });

  state.pages.splice(idx + 1, 0, clone);
  state.selectedPageId = clone.id;
  state.selectedPageIds = [clone.id];
  state.selectedLayerId = null;
  state.selectedLayerIds = [];
  notify('pages');
}

export function deletePages(pageIds) {
  const idSet = new Set(pageIds);
  if (!idSet.size) return;
  const firstIdx = state.pages.findIndex((p) => idSet.has(p.id));
  if (firstIdx === -1) return;
  pushHistory();
  state.pages = state.pages.filter((p) => !idSet.has(p.id));
  if (!state.pages.some((p) => p.id === state.selectedPageId)) {
    const next = state.pages[Math.min(firstIdx, state.pages.length - 1)] || null;
    state.selectedPageId = next ? next.id : null;
  }
  state.selectedPageIds = state.selectedPageId ? [state.selectedPageId] : [];
  state.selectedLayerId = null;
  state.selectedLayerIds = [];
  notify('pages');
}

export function deletePage(pageId) {
  deletePages([pageId]);
}

export function toggleBaseLayerVisible(pageId) {
  const page = state.pages.find((p) => p.id === pageId);
  if (!page) return;
  pushHistory();
  page.baseVisible = !page.baseVisible;
  notify('layers');
}

/* ==================== Layer & Group Actions ==================== */

const LAYER_TYPE_LABELS = {
  text: 'ข้อความ',
  image: 'รูปภาพ',
  rect: 'สี่เหลี่ยม',
  roundedRect: 'สี่เหลี่ยมมุมมน',
  ellipse: 'วงกลม',
  triangle: 'สามเหลี่ยม',
  diamond: 'ข้าวหลามตัด',
  hexagon: 'หกเหลี่ยม',
  star: 'ดาว',
  blockArrow: 'ลูกศรทึบ',
  callout: 'กล่องคำพูด',
  database: 'ฐานข้อมูล',
  highlight: 'ไฮไลต์',
  draw: 'วาดเส้น',
  line: 'เส้นเชื่อม',
};

export function addLayer(pageId, layerData, selectAfter = true) {
  const page = state.pages.find((p) => p.id === pageId);
  if (!page) return null;
  ensurePageGroups(page);
  pushHistory();

  let defaultLabel =
    layerData.type === 'text' ? t('tool.text') :
    layerData.type === 'image' ? t('tool.image') :
    layerData.type === 'highlight' ? t('tool.highlight') :
    layerData.type === 'draw' ? t('layers.penName') :
    SHAPE_TYPES.includes(layerData.type) ? getShapeLabel(layerData.type) :
    (LAYER_TYPE_LABELS[layerData.type] || 'Layer');
  if (layerData.type === 'line') {
    if (layerData.arrowStart === 'arrow' && layerData.arrowEnd === 'arrow') defaultLabel = getLineLabel('doubleArrow');
    else if (layerData.arrowEnd === 'arrow' || layerData.arrowStart === 'arrow') defaultLabel = getLineLabel('arrow');
    else defaultLabel = getLineLabel('line');
  }
  const sameTypeCount = page.layers.filter((l) => l.type === layerData.type).length + 1;

  const layer = {
    id: createId('layer'),
    name: layerData.name || `${defaultLabel} ${sameTypeCount}`,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    groupId: null,
    ...layerData,
  };

  if (layer.type === 'line') {
    syncConnectorBounds(layer);
  }

  page.layers.push(layer);
  if (selectAfter) {
    state.selectedLayerId = layer.id;
    state.selectedLayerIds = [layer.id];
    state.lastClickedLayerId = layer.id;
  }
  notify('layers');
  return layer;
}

export function selectLayer(layerId, { ctrl = false, shift = false, expandGroup = false } = {}) {
  const page = getSelectedPage();
  if (!layerId || !page) {
    if (state.selectedLayerId === null && state.selectedLayerIds.length === 0) return;
    state.selectedLayerId = null;
    state.selectedLayerIds = [];
    notify('selection');
    return;
  }

  const clickedLayer = page.layers.find((l) => l.id === layerId);
  if (!clickedLayer) return;

  // If clicking on stage on a grouped layer without Ctrl, select the whole group
  const targetIds =
    expandGroup && clickedLayer.groupId
      ? page.layers.filter((l) => l.groupId === clickedLayer.groupId).map((l) => l.id)
      : [layerId];

  if (shift && state.lastClickedLayerId) {
    const idxA = page.layers.findIndex((l) => l.id === state.lastClickedLayerId);
    const idxB = page.layers.findIndex((l) => l.id === layerId);
    if (idxA !== -1 && idxB !== -1) {
      const start = Math.min(idxA, idxB);
      const end = Math.max(idxA, idxB);
      const rangeIds = page.layers.slice(start, end + 1).map((l) => l.id);
      state.selectedLayerIds = ctrl
        ? Array.from(new Set([...state.selectedLayerIds, ...rangeIds]))
        : rangeIds;
      state.selectedLayerId = layerId;
      notify('selection');
      return;
    }
  }

  if (ctrl) {
    const curSet = new Set(state.selectedLayerIds);
    const allIn = targetIds.every((id) => curSet.has(id));
    if (allIn) {
      targetIds.forEach((id) => curSet.delete(id));
    } else {
      targetIds.forEach((id) => curSet.add(id));
    }
    state.selectedLayerIds = Array.from(curSet);
    state.selectedLayerId = curSet.has(layerId)
      ? layerId
      : state.selectedLayerIds[state.selectedLayerIds.length - 1] || null;
  } else {
    state.selectedLayerIds = targetIds;
    state.selectedLayerId = layerId;
  }

  state.lastClickedLayerId = layerId;
  notify('selection');
}

export function selectGroup(pageId, groupId) {
  const page = state.pages.find((p) => p.id === pageId);
  if (!page) return;
  const members = page.layers.filter((l) => l.groupId === groupId);
  if (!members.length) return;
  state.selectedLayerIds = members.map((l) => l.id);
  state.selectedLayerId = members[members.length - 1].id;
  notify('selection');
}

export function groupSelectedLayers(pageId) {
  const page = state.pages.find((p) => p.id === pageId);
  if (!page) return null;
  const groups = ensurePageGroups(page);

  const selectedSet = new Set(state.selectedLayerIds);
  if (state.selectedLayerId) selectedSet.add(state.selectedLayerId);
  if (selectedSet.size < 2) return null;

  pushHistory();

  // Pull selected layers contiguous at the highest selected index so the group renders as one clean block
  let topIdx = -1;
  page.layers.forEach((l, i) => {
    if (selectedSet.has(l.id)) topIdx = i;
  });

  const selectedLayers = page.layers.filter((l) => selectedSet.has(l.id));
  const remaining = page.layers.filter((l) => !selectedSet.has(l.id));

  // Count how many unselected items were before topIdx
  let insertAt = 0;
  for (let i = 0; i <= topIdx; i++) {
    if (!selectedSet.has(page.layers[i].id)) insertAt += 1;
  }

  const gid = createId('grp');
  const groupNum = Object.keys(groups).length + 1;
  groups[gid] = { id: gid, name: `Group ${groupNum}`, collapsed: false };

  for (const l of selectedLayers) {
    l.groupId = gid;
  }

  remaining.splice(insertAt, 0, ...selectedLayers);
  page.layers = remaining;
  cleanupEmptyGroups(page);

  state.selectedLayerIds = selectedLayers.map((l) => l.id);
  state.selectedLayerId = selectedLayers[selectedLayers.length - 1].id;
  notify('layers');
  return gid;
}

export function ungroupLayers(pageId, groupId = null) {
  const page = state.pages.find((p) => p.id === pageId);
  if (!page) return false;
  ensurePageGroups(page);

  const targetGroupIds = new Set();
  if (groupId) {
    targetGroupIds.add(groupId);
  } else {
    for (const l of page.layers) {
      if (state.selectedLayerIds.includes(l.id) && l.groupId) {
        targetGroupIds.add(l.groupId);
      }
    }
  }
  if (targetGroupIds.size === 0) return false;

  pushHistory();
  for (const l of page.layers) {
    if (l.groupId && targetGroupIds.has(l.groupId)) {
      l.groupId = null;
    }
  }
  cleanupEmptyGroups(page);
  notify('layers');
  return true;
}

export function toggleGroupCollapsed(pageId, groupId) {
  const page = state.pages.find((p) => p.id === pageId);
  if (!page || !page.groups || !page.groups[groupId]) return;
  page.groups[groupId].collapsed = !page.groups[groupId].collapsed;
  notify('layers');
}

export function renameGroup(pageId, groupId, name) {
  const page = state.pages.find((p) => p.id === pageId);
  if (!page || !page.groups || !page.groups[groupId]) return;
  pushHistory();
  page.groups[groupId].name = name;
  notify('layers');
}

export function updateGroupMembers(pageId, groupId, patch) {
  const page = state.pages.find((p) => p.id === pageId);
  if (!page) return;
  pushHistory();
  for (const l of page.layers) {
    if (l.groupId === groupId) {
      Object.assign(l, patch);
    }
  }
  notify('layers');
}

function maybeExpandTextLayerHeight(layer, patch) {
  if (!layer || layer.type !== 'text') return patch;
  const touchesText =
    Object.prototype.hasOwnProperty.call(patch, 'text') ||
    Object.prototype.hasOwnProperty.call(patch, 'fontSize') ||
    Object.prototype.hasOwnProperty.call(patch, 'lineHeight');
  if (!touchesText || Object.prototype.hasOwnProperty.call(patch, 'height')) {
    return patch;
  }

  const nextText = Object.prototype.hasOwnProperty.call(patch, 'text') ? patch.text : layer.text;
  const nextFontSize = patch.fontSize || layer.fontSize || DEFAULT_FONT_SIZE;
  const nextLineHeight = patch.lineHeight || layer.lineHeight || 1.35;
  const nextFontFamily = patch.fontFamily || layer.fontFamily || 'Sarabun';
  const nextFontWeight = patch.fontWeight || layer.fontWeight || '400';
  const nextFontStyle = patch.fontStyle || layer.fontStyle || 'normal';
  const nextPadding = patch.padding ?? layer.padding ?? 6;
  const boxW = patch.width || layer.width || 220;

  const { neededHeight } = measureTextBoxMetrics(nextText, {
    fontFamily: nextFontFamily,
    fontSize: nextFontSize,
    fontWeight: nextFontWeight,
    fontStyle: nextFontStyle,
    lineHeight: nextLineHeight,
    padding: nextPadding,
    maxWidth: boxW,
  });

  if (neededHeight > (layer.height || 0)) {
    const oldH = layer.height || 0;
    const nextPatch = { ...patch, height: neededHeight };
    const vAlign = patch.vAlign || layer.vAlign || 'top';
    if (vAlign === 'middle' && !Object.prototype.hasOwnProperty.call(patch, 'y')) {
      nextPatch.y = (layer.y || 0) - (neededHeight - oldH) / 2;
    }
    return nextPatch;
  }
  return patch;
}

export function updateLayer(pageId, layerId, patch, recordHistory = true) {
  const page = state.pages.find((p) => p.id === pageId);
  if (!page) return;
  const layer = page.layers.find((l) => l.id === layerId);
  if (!layer) return;
  if (recordHistory) pushHistory();
  const effectivePatch = maybeExpandTextLayerHeight(layer, patch);
  Object.assign(layer, effectivePatch);
  if (layer.type === 'line') {
    syncConnectorBounds(layer);
  } else {
    syncConnectedLines(page);
  }
  notify('layer-props');
}

export function updateLayersBatch(pageId, layerIds, patchOrFn, recordHistory = true) {
  const page = state.pages.find((p) => p.id === pageId);
  if (!page || !Array.isArray(layerIds) || !layerIds.length) return;
  const idSet = new Set(layerIds);
  const targets = page.layers.filter((l) => idSet.has(l.id));
  if (!targets.length) return;
  if (recordHistory) pushHistory();
  let anyChanged = false;
  for (const layer of targets) {
    const patch = typeof patchOrFn === 'function' ? patchOrFn(layer) : patchOrFn;
    if (!patch || typeof patch !== 'object') continue;
    Object.assign(layer, patch);
    if (layer.type === 'line') {
      syncConnectorBounds(layer);
    }
    anyChanged = true;
  }
  if (anyChanged) {
    syncConnectedLines(page);
    notify('layer-props');
  }
}

export function resizeBlankPage(pageId, width, height, label = '') {
  const page = state.pages.find((p) => p.id === pageId);
  if (!page) return false;
  pushHistory();
  page.baseWidth = Math.max(120, Math.min(4000, parseFloat(width) || page.baseWidth));
  page.baseHeight = Math.max(120, Math.min(4000, parseFloat(height) || page.baseHeight));
  if (label) page.pageLabel = label;
  notify('pages');
  return true;
}

export function deleteLayers(pageId, layerIds) {
  const page = state.pages.find((p) => p.id === pageId);
  if (!page) return;
  const delSet = new Set(layerIds);
  if (!delSet.size) return;
  pushHistory();
  page.layers = page.layers.filter((l) => !delSet.has(l.id));
  // Detach any connectors pointing to deleted shapes
  for (const l of page.layers) {
    if (l.type === 'line') {
      if (l.startBind && delSet.has(l.startBind.layerId)) l.startBind = null;
      if (l.endBind && delSet.has(l.endBind.layerId)) l.endBind = null;
    }
  }
  cleanupEmptyGroups(page);
  state.selectedLayerIds = state.selectedLayerIds.filter((id) => !delSet.has(id));
  if (delSet.has(state.selectedLayerId)) {
    state.selectedLayerId = state.selectedLayerIds[state.selectedLayerIds.length - 1] || null;
  }
  notify('layers');
}

export function deleteLayer(pageId, layerId) {
  deleteLayers(pageId, [layerId]);
}

export function duplicateSelectedLayers(pageId) {
  const page = state.pages.find((p) => p.id === pageId);
  if (!page) return [];
  ensurePageGroups(page);

  const selSet = new Set(state.selectedLayerIds);
  if (state.selectedLayerId) selSet.add(state.selectedLayerId);
  const targets = page.layers.filter((l) => selSet.has(l.id));
  if (!targets.length) return [];

  pushHistory();

  const idMap = new Map();
  const groupMap = new Map();
  targets.forEach((l) => idMap.set(l.id, createId('layer')));

  const clones = targets.map((orig) => {
    const clone = JSON.parse(JSON.stringify(orig));
    clone.id = idMap.get(orig.id);
    clone.name = `${clone.name} ${t('layers.copySuffix')}`;
    clone.locked = false;
    if (clone.type === 'line') {
      clone.x1 += 18;
      clone.y1 += 18;
      clone.x2 += 18;
      clone.y2 += 18;
      if (clone.startBind?.layerId && idMap.has(clone.startBind.layerId)) {
        clone.startBind = { ...clone.startBind, layerId: idMap.get(clone.startBind.layerId) };
      } else {
        clone.startBind = null;
      }
      if (clone.endBind?.layerId && idMap.has(clone.endBind.layerId)) {
        clone.endBind = { ...clone.endBind, layerId: idMap.get(clone.endBind.layerId) };
      } else {
        clone.endBind = null;
      }
      syncConnectorBounds(clone);
    } else {
      clone.x += 18;
      clone.y += 18;
    }

    if (orig.groupId && page.groups[orig.groupId]) {
      // Only create a new group if duplicating multiple members of that group
      const sameGrpInSel = targets.filter((t) => t.groupId === orig.groupId).length;
      if (sameGrpInSel >= 2) {
        if (!groupMap.has(orig.groupId)) {
          const newGid = createId('grp');
          groupMap.set(orig.groupId, newGid);
          page.groups[newGid] = {
            id: newGid,
            name: `${page.groups[orig.groupId].name} ${t('layers.copySuffix')}`,
            collapsed: false,
          };
        }
        clone.groupId = groupMap.get(orig.groupId);
      } else {
        clone.groupId = null;
      }
    }
    return clone;
  });

  page.layers.push(...clones);
  syncConnectedLines(page);
  state.selectedLayerIds = clones.map((c) => c.id);
  state.selectedLayerId = clones[clones.length - 1].id;
  notify('layers');
  return clones;
}

export function duplicateLayer(pageId, layerId) {
  if (!state.selectedLayerIds.includes(layerId)) {
    state.selectedLayerIds = [layerId];
    state.selectedLayerId = layerId;
  }
  return duplicateSelectedLayers(pageId);
}

export function moveLayerOrder(pageId, layerId, direction) {
  const page = state.pages.find((p) => p.id === pageId);
  if (!page) return;

  // Move all currently selected layers (or whole group) together by 1 step
  const selSet = new Set(state.selectedLayerIds.length ? state.selectedLayerIds : [layerId]);
  const indices = [];
  page.layers.forEach((l, i) => {
    if (selSet.has(l.id)) indices.push(i);
  });
  if (!indices.length) return;

  if (direction === 'up') {
    const maxIdx = indices[indices.length - 1];
    if (maxIdx >= page.layers.length - 1) return;
    pushHistory();
    for (let i = indices.length - 1; i >= 0; i--) {
      const idx = indices[i];
      const [moved] = page.layers.splice(idx, 1);
      page.layers.splice(idx + 1, 0, moved);
    }
  } else {
    const minIdx = indices[0];
    if (minIdx <= 0) return;
    pushHistory();
    for (let i = 0; i < indices.length; i++) {
      const idx = indices[i];
      const [moved] = page.layers.splice(idx, 1);
      page.layers.splice(idx - 1, 0, moved);
    }
  }
  notify('layers');
}

export function reorderLayerIndex(pageId, fromIdx, toIdx) {
  const page = state.pages.find((p) => p.id === pageId);
  if (!page) return;
  if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
  if (fromIdx >= page.layers.length || toIdx >= page.layers.length) return;
  pushHistory();
  const [moved] = page.layers.splice(fromIdx, 1);
  page.layers.splice(toIdx, 0, moved);
  notify('layers');
}

/**
 * Move an entire Group's member layers together as a contiguous block above/below targetIdx.
 * In page.layers, higher index = visually higher (frontmost).
 */
export function reorderGroupBlock(pageId, groupId, targetLayerIdx, placeVisuallyAbove = true) {
  const page = state.pages.find((p) => p.id === pageId);
  if (!page || !groupId) return;
  if (targetLayerIdx < 0 || targetLayerIdx >= page.layers.length) return;

  const targetLayer = page.layers[targetLayerIdx];
  if (targetLayer.groupId === groupId) return;

  const members = page.layers.filter((l) => l.groupId === groupId);
  if (!members.length) return;

  pushHistory();
  const remaining = page.layers.filter((l) => l.groupId !== groupId);

  // If dropping onto another group, place above/below that ENTIRE target group so we don't split it
  let insertPos;
  if (targetLayer.groupId) {
    const tGid = targetLayer.groupId;
    if (placeVisuallyAbove) {
      let lastIdx = -1;
      remaining.forEach((l, i) => {
        if (l.groupId === tGid) lastIdx = i;
      });
      insertPos = lastIdx + 1;
    } else {
      insertPos = remaining.findIndex((l) => l.groupId === tGid);
    }
  } else {
    const tIdx = remaining.findIndex((l) => l.id === targetLayer.id);
    insertPos = placeVisuallyAbove ? tIdx + 1 : tIdx;
  }

  if (insertPos < 0) insertPos = 0;
  if (insertPos > remaining.length) insertPos = remaining.length;

  remaining.splice(insertPos, 0, ...members);
  page.layers = remaining;
  notify('layers');
}

/**
 * Copy currently selected layers (and their groups / internal connector bindings) to clipboard.
 */
export function copySelectedLayers(pageId) {
  const page = state.pages.find((p) => p.id === pageId);
  if (!page) return 0;
  const selSet = new Set(state.selectedLayerIds);
  if (state.selectedLayerId) selSet.add(state.selectedLayerId);
  const targets = page.layers.filter((l) => selSet.has(l.id));
  if (!targets.length) return 0;

  const groupsCopy = {};
  for (const l of targets) {
    if (l.groupId && page.groups && page.groups[l.groupId]) {
      groupsCopy[l.groupId] = JSON.parse(JSON.stringify(page.groups[l.groupId]));
    }
  }

  state.clipboard = {
    layers: JSON.parse(JSON.stringify(targets)),
    groups: groupsCopy,
    sourcePageId: page.id,
    pasteCount: 0,
  };
  notify('clipboard');
  return targets.length;
}

/**
 * Paste clipboard layers onto targetPageId.
 * Cascades offset (+18pt) when pasting onto the same page; keeps original position when pasting onto another page.
 */
export function pasteClipboardLayers(targetPageId) {
  const page = state.pages.find((p) => p.id === targetPageId);
  if (!page || !state.clipboard || !state.clipboard.layers.length) return [];
  ensurePageGroups(page);

  pushHistory();
  state.clipboard.pasteCount += 1;

  const samePage = state.clipboard.sourcePageId === page.id;
  const offset = samePage ? 18 * state.clipboard.pasteCount : 0;

  const srcLayers = state.clipboard.layers;
  const idMap = new Map();
  const groupMap = new Map();
  srcLayers.forEach((l) => idMap.set(l.id, createId('layer')));

  const pasted = srcLayers.map((orig) => {
    const clone = JSON.parse(JSON.stringify(orig));
    clone.id = idMap.get(orig.id);
    clone.locked = false;

    if (clone.type === 'line') {
      clone.x1 += offset;
      clone.y1 += offset;
      clone.x2 += offset;
      clone.y2 += offset;
      if (clone.startBind?.layerId && idMap.has(clone.startBind.layerId)) {
        clone.startBind = { ...clone.startBind, layerId: idMap.get(clone.startBind.layerId) };
      } else {
        clone.startBind = null;
      }
      if (clone.endBind?.layerId && idMap.has(clone.endBind.layerId)) {
        clone.endBind = { ...clone.endBind, layerId: idMap.get(clone.endBind.layerId) };
      } else {
        clone.endBind = null;
      }
      syncConnectorBounds(clone);
    } else {
      clone.x += offset;
      clone.y += offset;
    }

    if (orig.groupId && state.clipboard.groups[orig.groupId]) {
      const sameGrpCount = srcLayers.filter((s) => s.groupId === orig.groupId).length;
      if (sameGrpCount >= 2) {
        if (!groupMap.has(orig.groupId)) {
          const newGid = createId('grp');
          groupMap.set(orig.groupId, newGid);
          const origGrp = state.clipboard.groups[orig.groupId];
          page.groups[newGid] = {
            id: newGid,
            name: samePage ? `${origGrp.name} ${t('layers.pasteSuffix')}` : origGrp.name,
            collapsed: false,
          };
        }
        clone.groupId = groupMap.get(orig.groupId);
      } else {
        clone.groupId = null;
      }
    } else {
      clone.groupId = null;
    }

    return clone;
  });

  page.layers.push(...pasted);
  syncConnectedLines(page);

  state.selectedLayerIds = pasted.map((l) => l.id);
  state.selectedLayerId = pasted[pasted.length - 1].id;
  notify('layers');
  return pasted;
}

export function selectMultipleLayers(layerIds) {
  const page = getSelectedPage();
  if (!page) return;
  const valid = layerIds.filter((id) => page.layers.some((l) => l.id === id));
  state.selectedLayerIds = valid;
  state.selectedLayerId = valid[valid.length - 1] || null;
  notify('selection');
}

export function moveLayerToExtreme(pageId, direction) {
  const page = state.pages.find((p) => p.id === pageId);
  if (!page) return;
  const selSet = new Set(state.selectedLayerIds.length ? state.selectedLayerIds : [state.selectedLayerId].filter(Boolean));
  if (!selSet.size) return;
  pushHistory();
  const moving = page.layers.filter((l) => selSet.has(l.id));
  const rest = page.layers.filter((l) => !selSet.has(l.id));
  page.layers = direction === 'front' ? [...rest, ...moving] : [...moving, ...rest];
  notify('layers');
}

export function alignSelectedLayers(pageId, mode) {
  const page = state.pages.find((p) => p.id === pageId);
  if (!page) return;
  const targets = getSelectedLayers().filter((l) => !l.locked && l.type !== 'line');
  if (targets.length < 2) return;

  pushHistory();
  const minX = Math.min(...targets.map((l) => l.x));
  const maxX = Math.max(...targets.map((l) => l.x + l.width));
  const minY = Math.min(...targets.map((l) => l.y));
  const maxY = Math.max(...targets.map((l) => l.y + l.height));
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  for (const l of targets) {
    if (mode === 'left') l.x = minX;
    else if (mode === 'center') l.x = midX - l.width / 2;
    else if (mode === 'right') l.x = maxX - l.width;
    else if (mode === 'top') l.y = minY;
    else if (mode === 'middle') l.y = midY - l.height / 2;
    else if (mode === 'bottom') l.y = maxY - l.height;
  }

  syncConnectedLines(page);
  notify('layers');
}

export function distributeSelectedLayers(pageId, axis) {
  const page = state.pages.find((p) => p.id === pageId);
  if (!page) return;
  const targets = getSelectedLayers().filter((l) => !l.locked && l.type !== 'line');
  if (targets.length < 3) return;

  pushHistory();
  if (axis === 'h') {
    const sorted = [...targets].sort((a, b) => a.x - b.x);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const totalSpan = last.x + last.width - first.x;
    const sumW = sorted.reduce((s, l) => s + l.width, 0);
    const gap = (totalSpan - sumW) / (sorted.length - 1);
    let cursor = first.x;
    for (const l of sorted) {
      l.x = cursor;
      cursor += l.width + gap;
    }
  } else {
    const sorted = [...targets].sort((a, b) => a.y - b.y);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const totalSpan = last.y + last.height - first.y;
    const sumH = sorted.reduce((s, l) => s + l.height, 0);
    const gap = (totalSpan - sumH) / (sorted.length - 1);
    let cursor = first.y;
    for (const l of sorted) {
      l.y = cursor;
      cursor += l.height + gap;
    }
  }

  syncConnectedLines(page);
  notify('layers');
}

export function addBatchLayersToPages(pageIds, layerFactory) {
  const idSet = new Set(pageIds);
  const targets = state.pages.filter((p) => idSet.has(p.id));
  if (!targets.length) return 0;

  pushHistory();
  let added = 0;
  targets.forEach((page, seqIdx) => {
    ensurePageGroups(page);
    const pageIndexInDoc = state.pages.indexOf(page);
    const data = layerFactory(page, pageIndexInDoc, seqIdx, targets.length, state.pages.length);
    if (!data) return;
    page.layers.push({
      id: createId('layer'),
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      groupId: null,
      ...data,
    });
    added += 1;
  });

  if (added > 0) notify('pages');
  return added;
}

export function setActiveTool(tool) {
  if (SHAPE_TYPES.includes(tool)) {
    state.activeShapeTool = tool;
  }
  if (LINE_TYPES.includes(tool)) {
    state.activeLineTool = tool;
  }
  if (tool === 'draw' || tool === 'eraser' || (tool === 'highlight' && state.highlightSettings.mode === 'pen')) {
    state.selectedLayerId = null;
    state.selectedLayerIds = [];
  }
  if (state.activeTool === tool) {
    notify('tool');
    return;
  }
  state.activeTool = tool;
  notify('tool');
}

export function setHighlightMode(mode) {
  state.highlightSettings.mode = mode === 'pen' ? 'pen' : 'shape';
  if (state.highlightSettings.mode === 'pen' && state.activeTool === 'highlight') {
    state.selectedLayerId = null;
    state.selectedLayerIds = [];
  }
  notify('tool');
}

export function setEraserMode(mode) {
  state.eraserSettings.mode = mode === 'partial' ? 'partial' : 'stroke';
  notify('tool');
}

export function isToolKeepActive(tool = state.activeTool) {
  const group = getToolKeepGroup(tool);
  if (!group) return false;
  return Boolean(state.toolKeepMap[group]);
}

export function setToolKeepActive(toolOrGroup, keepActive) {
  const group = Object.prototype.hasOwnProperty.call(DEFAULT_TOOL_KEEP_MAP, toolOrGroup)
    ? toolOrGroup
    : getToolKeepGroup(toolOrGroup);
  if (!group) return;
  state.toolKeepMap[group] = Boolean(keepActive);
  try {
    localStorage.setItem('pdfStudio.toolKeepMap', JSON.stringify(state.toolKeepMap));
  } catch (_) { /* ignore */ }
  notify('tool');
}

export function resetToolKeepDefaults() {
  state.toolKeepMap = { ...DEFAULT_TOOL_KEEP_MAP };
  try {
    localStorage.removeItem('pdfStudio.toolKeepMap');
  } catch (_) { /* ignore */ }
  notify('tool');
}

export function maybeResetToolAfterUse(usedTool = state.activeTool) {
  if (!isToolKeepActive(usedTool)) {
    setActiveTool('select');
  }
}

export function setZoom(z) {
  const clamped = Math.max(0.25, Math.min(3.0, Math.round(z * 100) / 100));
  if (state.zoom === clamped) return;
  state.zoom = clamped;
  notify('zoom');
}
