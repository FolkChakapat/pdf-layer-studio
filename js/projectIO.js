/**
 * Save & Load full projects (.pdflayer.json) including embedded source PDFs & all per-page layers.
 * Supports loading from File or raw JSON text, and both full-project replacement and merging/inserting
 * pages into an existing document (with collision-free ID remapping & Undo support).
 */

import { state, createId, pushHistory, syncConnectedLines, syncConnectorBounds, notify } from './state.js';
import { clearPdfCache } from './pdfEngine.js';

function uint8ToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, chunk);
  }
  return btoa(binary);
}

function base64ToUint8(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Strip UTF-8 BOM and optional Markdown code fences (```json ... ```) before parsing JSON.
 */
function sanitizeJsonInput(rawText) {
  let text = String(rawText || '').replace(/^\uFEFF/, '').trim();
  if (!text) return '';
  const fenceMatch = text.match(/^```(?:json|pdflayer)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i);
  if (fenceMatch) {
    text = fenceMatch[1].trim();
  }
  return text;
}

/**
 * Parse and validate a PDF Layer Studio JSON string (from file or pasted text).
 * Returns { data, pageCount, layerCount, sourceCount }.
 */
export function parseProjectJsonText(rawText) {
  const cleaned = sanitizeJsonInput(rawText);
  if (!cleaned) {
    throw new Error('กรุณาวางข้อความ JSON หรือเลือกไฟล์ก่อน');
  }

  let data;
  try {
    data = JSON.parse(cleaned);
  } catch (err) {
    throw new Error(`รูปแบบ JSON ไม่ถูกต้อง (${err.message})`);
  }

  if (!data || typeof data !== 'object' || data.format !== 'pdf-layer-studio-project' || !Array.isArray(data.pages)) {
    throw new Error('ข้อมูลนี้ไม่ใช่รูปแบบโปรเจกต์ของ PDF Layer Studio (ต้องมี "format": "pdf-layer-studio-project" และ "pages")');
  }

  if (data.pages.length === 0) {
    throw new Error('โปรเจกต์ JSON นี้ไม่มีหน้าเอกสาร (pages ว่างเปล่า)');
  }

  const sources = data.sources && typeof data.sources === 'object' ? data.sources : {};
  let layerCount = 0;

  for (let i = 0; i < data.pages.length; i++) {
    const p = data.pages[i];
    if (!p || typeof p !== 'object') {
      throw new Error(`ข้อมูลหน้าลำดับที่ ${i + 1} ไม่ถูกต้อง`);
    }
    if (p.sourceId && !sources[p.sourceId]) {
      throw new Error(`หน้าลำดับที่ ${i + 1} อ้างถึง sourceId "${p.sourceId}" ที่ไม่พบใน sources`);
    }
    if (Array.isArray(p.layers)) {
      layerCount += p.layers.length;
    }
  }

  return {
    data,
    pageCount: data.pages.length,
    layerCount,
    sourceCount: Object.keys(sources).length,
  };
}

function normalizeImportedPage(rawPage, { remapIds = false, sourceIdMap = null } = {}) {
  const clone = JSON.parse(JSON.stringify(rawPage));
  const rawBaseW = parseFloat(clone.baseWidth);
  const rawBaseH = parseFloat(clone.baseHeight);
  const baseWidth = Number.isFinite(rawBaseW) && rawBaseW >= 120 ? Math.min(4000, rawBaseW) : 595.28;
  const baseHeight = Number.isFinite(rawBaseH) && rawBaseH >= 120 ? Math.min(4000, rawBaseH) : 841.89;

  const origSourceId = clone.sourceId || null;
  const mappedSourceId = origSourceId
    ? (sourceIdMap && sourceIdMap.has(origSourceId) ? sourceIdMap.get(origSourceId) : origSourceId)
    : null;

  const page = {
    id: remapIds || !clone.id ? createId('page') : String(clone.id),
    sourceId: mappedSourceId,
    sourcePageIndex: mappedSourceId ? (Number.isInteger(clone.sourcePageIndex) ? clone.sourcePageIndex : 0) : -1,
    intrinsicRotation: Number.isFinite(clone.intrinsicRotation) ? clone.intrinsicRotation : 0,
    baseWidth,
    baseHeight,
    pageLabel: clone.pageLabel || (mappedSourceId ? undefined : `หน้าเปล่า (${Math.round(baseWidth)}×${Math.round(baseHeight)})`),
    rotation: Number.isFinite(clone.rotation) ? clone.rotation : 0,
    baseVisible: clone.baseVisible !== false,
    groups: {},
    layers: [],
  };

  const groupIdMap = new Map();
  const rawGroups = clone.groups && typeof clone.groups === 'object' ? clone.groups : {};
  for (const [oldGid, grp] of Object.entries(rawGroups)) {
    if (!grp || typeof grp !== 'object') continue;
    const newGid = remapIds ? createId('grp') : oldGid;
    groupIdMap.set(oldGid, newGid);
    page.groups[newGid] = {
      id: newGid,
      name: grp.name || 'Group',
      collapsed: Boolean(grp.collapsed),
    };
  }

  const rawLayers = Array.isArray(clone.layers) ? clone.layers : [];
  const layerIdMap = new Map();
  rawLayers.forEach((l, idx) => {
    if (!l || typeof l !== 'object') return;
    const origId = l.id ? String(l.id) : `imported_layer_${idx}`;
    layerIdMap.set(origId, remapIds || !l.id ? createId('layer') : origId);
  });

  page.layers = rawLayers
    .filter((l) => l && typeof l === 'object' && l.type)
    .map((l, idx) => {
      const origId = l.id ? String(l.id) : `imported_layer_${idx}`;
      const nl = {
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        groupId: null,
        ...l,
        id: layerIdMap.get(origId),
      };
      if (nl.groupId && groupIdMap.has(nl.groupId)) {
        nl.groupId = groupIdMap.get(nl.groupId);
      } else if (nl.groupId && !page.groups[nl.groupId]) {
        nl.groupId = null;
      }
      if (nl.startBind && nl.startBind.layerId) {
        if (layerIdMap.has(nl.startBind.layerId)) {
          nl.startBind = { ...nl.startBind, layerId: layerIdMap.get(nl.startBind.layerId) };
        } else {
          nl.startBind = null;
        }
      }
      if (nl.endBind && nl.endBind.layerId) {
        if (layerIdMap.has(nl.endBind.layerId)) {
          nl.endBind = { ...nl.endBind, layerId: layerIdMap.get(nl.endBind.layerId) };
        } else {
          nl.endBind = null;
        }
      }
      if (nl.type === 'line') {
        syncConnectorBounds(nl);
      }
      return nl;
    });

  syncConnectedLines(page);
  return page;
}

/**
 * Import parsed project JSON data into state.
 * @param {object} data - Validated project JSON payload
 * @param {object} options
 * @param {'replace'|'insert'} [options.mode='replace']
 * @param {'after-selected'|'before-selected'|'start'|'end'|'after-page'} [options.position='after-selected']
 * @param {number} [options.afterPageNumber=0] - 1-based page number when position === 'after-page' (0 inserts before page 1)
 */
export function importProjectJsonData(
  data,
  { mode = 'replace', position = 'after-selected', afterPageNumber = 0 } = {}
) {
  if (!data || data.format !== 'pdf-layer-studio-project' || !Array.isArray(data.pages) || data.pages.length === 0) {
    throw new Error('ไฟล์นี้ไม่ใช่ไฟล์โปรเจกต์ของ PDF Layer Studio');
  }

  const effectiveMode = mode === 'insert' && state.pages.length > 0 ? 'insert' : 'replace';

  if (effectiveMode === 'replace') {
    clearPdfCache();

    const restoredSources = {};
    for (const [sid, src] of Object.entries(data.sources || {})) {
      restoredSources[sid] = {
        id: src.id || sid,
        name: src.name || 'document.pdf',
        color: src.color || '#6366f1',
        pageCount: src.pageCount || 1,
        bytes: base64ToUint8(src.bytesBase64),
      };
    }

    state.sources = restoredSources;
    state.sourceOrder = Array.isArray(data.sourceOrder)
      ? data.sourceOrder.filter((sid) => Boolean(restoredSources[sid]))
      : Object.keys(restoredSources);
    state.pages = data.pages.map((p) => normalizeImportedPage(p, { remapIds: false }));
    state.selectedPageId = data.selectedPageId && state.pages.some((p) => p.id === data.selectedPageId)
      ? data.selectedPageId
      : state.pages[0]?.id || null;
    state.selectedPageIds = state.selectedPageId ? [state.selectedPageId] : [];
    state.lastClickedPageIndex = state.pages.findIndex((p) => p.id === state.selectedPageId);
    state.selectedLayerId = null;
    state.selectedLayerIds = [];
    state.historyPast = [];
    state.historyFuture = [];

    notify('project-loaded');
    return {
      mode: 'replace',
      addedCount: state.pages.length,
      insertedAtIndex: 0,
    };
  }

  // Merge / Insert into existing document with collision-free IDs & Undo snapshot
  pushHistory();

  const sourceIdMap = new Map();
  const rawSources = data.sources && typeof data.sources === 'object' ? data.sources : {};
  const orderedSourceIds = Array.isArray(data.sourceOrder) && data.sourceOrder.length > 0
    ? data.sourceOrder.filter((sid) => Boolean(rawSources[sid]))
    : Object.keys(rawSources);

  // Only import sources actually referenced by the incoming pages
  const usedIncomingSources = new Set(data.pages.map((p) => p?.sourceId).filter(Boolean));
  for (const oldSid of orderedSourceIds) {
    if (!usedIncomingSources.has(oldSid)) continue;
    const src = rawSources[oldSid];
    if (!src || !src.bytesBase64) continue;
    const newSid = state.sources[oldSid] ? createId('src') : oldSid;
    sourceIdMap.set(oldSid, newSid);
    state.sources[newSid] = {
      id: newSid,
      name: src.name || 'document.pdf',
      color: src.color || '#6366f1',
      pageCount: src.pageCount || 1,
      bytes: base64ToUint8(src.bytesBase64),
    };
    state.sourceOrder.push(newSid);
  }

  const newPages = data.pages.map((p) =>
    normalizeImportedPage(p, { remapIds: true, sourceIdMap })
  );

  const selIdx = state.pages.findIndex((p) => p.id === state.selectedPageId);
  let insertIdx = state.pages.length;
  if (position === 'start') {
    insertIdx = 0;
  } else if (position === 'end') {
    insertIdx = state.pages.length;
  } else if (position === 'before-selected') {
    insertIdx = selIdx >= 0 ? selIdx : 0;
  } else if (position === 'after-page') {
    const parsed = parseInt(afterPageNumber, 10);
    const clamped = Number.isFinite(parsed) ? Math.max(0, Math.min(state.pages.length, parsed)) : state.pages.length;
    insertIdx = clamped;
  } else {
    // 'after-selected' (default)
    insertIdx = selIdx >= 0 ? selIdx + 1 : state.pages.length;
  }

  state.pages.splice(insertIdx, 0, ...newPages);
  state.selectedPageId = newPages[0]?.id || state.selectedPageId;
  state.selectedPageIds = newPages.length > 0 ? [newPages[0].id] : state.selectedPageIds;
  state.lastClickedPageIndex = insertIdx;
  state.selectedLayerId = null;
  state.selectedLayerIds = [];

  notify('pages');
  return {
    mode: 'insert',
    addedCount: newPages.length,
    insertedAtIndex: insertIdx,
  };
}

export function importProjectFromText(rawText, options = {}) {
  const { data } = parseProjectJsonText(rawText);
  return importProjectJsonData(data, options);
}

export function exportProjectJson() {
  // Only include sources that are still referenced by at least one page
  const usedSourceIds = new Set(state.pages.map((p) => p.sourceId).filter(Boolean));
  const serializedSources = {};
  const serializedOrder = [];

  for (const sid of state.sourceOrder) {
    if (!usedSourceIds.has(sid)) continue;
    const src = state.sources[sid];
    if (!src) continue;
    serializedSources[sid] = {
      id: src.id,
      name: src.name,
      color: src.color,
      pageCount: src.pageCount,
      bytesBase64: uint8ToBase64(src.bytes),
    };
    serializedOrder.push(sid);
  }

  const payload = {
    format: 'pdf-layer-studio-project',
    version: 1,
    savedAt: new Date().toISOString(),
    sourceOrder: serializedOrder,
    sources: serializedSources,
    pages: state.pages,
    selectedPageId: state.selectedPageId,
  };

  return JSON.stringify(payload);
}

export function isAppleTouchDevice() {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

export function canShareFile(file) {
  try {
    return Boolean(
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] })
    );
  } catch (_) {
    return false;
  }
}

export async function shareBlobFile(blob, filename) {
  const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
  if (!canShareFile(file)) {
    return { shared: false, reason: 'unsupported' };
  }
  try {
    await navigator.share({ files: [file], title: filename });
    return { shared: true };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return { shared: false, reason: 'cancelled' };
    }
    return { shared: false, reason: err?.name || 'error', error: err };
  }
}

export function triggerAnchorDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  if (isAppleTouchDevice()) {
    a.target = '_blank';
  }
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Keep Blob URL alive long enough for mobile/iOS browsers to finish saving
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export async function downloadBlob(blob, filename) {
  if (isAppleTouchDevice()) {
    const res = await shareBlobFile(blob, filename);
    if (res.shared || res.reason === 'cancelled') {
      return res;
    }
  }
  triggerAnchorDownload(blob, filename);
  return { shared: false, downloaded: true };
}

export function createProjectJsonBlob() {
  const json = exportProjectJson();
  return new Blob([json], { type: 'application/json' });
}

export async function saveProjectToFile(filename = 'project.pdflayer.json') {
  const blob = createProjectJsonBlob();
  return downloadBlob(blob, filename);
}

export async function loadProjectFromFile(file, options = { mode: 'replace' }) {
  const text = await file.text();
  const res = importProjectFromText(text, options);
  return res.addedCount;
}
