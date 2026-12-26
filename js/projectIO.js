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

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function saveProjectToFile(filename = 'project.pdflayer.json') {
  const json = exportProjectJson();
  const blob = new Blob([json], { type: 'application/json' });
  downloadBlob(blob, filename);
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
