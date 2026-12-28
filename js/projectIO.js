/**
 * Save & Load full projects (.pdflayer.json) including embedded source PDFs & all per-page layers.
 */

import { state, notify } from './state.js';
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

export async function loadProjectFromFile(file) {
  const text = await file.text();
  const data = JSON.parse(text);

  if (data.format !== 'pdf-layer-studio-project' || !Array.isArray(data.pages)) {
    throw new Error('ไฟล์นี้ไม่ใช่ไฟล์โปรเจกต์ของ PDF Layer Studio');
  }

  clearPdfCache();

  const restoredSources = {};
  for (const [sid, src] of Object.entries(data.sources || {})) {
    restoredSources[sid] = {
      id: src.id,
      name: src.name,
      color: src.color,
      pageCount: src.pageCount,
      bytes: base64ToUint8(src.bytesBase64),
    };
  }

  state.sources = restoredSources;
  state.sourceOrder = Array.isArray(data.sourceOrder)
    ? data.sourceOrder.filter((sid) => Boolean(restoredSources[sid]))
    : Object.keys(restoredSources);
  state.pages = data.pages.map((p) => ({
    groups: {},
    ...p,
  }));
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
  return data.pages.length;
}
