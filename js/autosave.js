/**
 * IndexedDB Auto-Save & Recovery for PDF Layer Studio.
 * Persists full workspace state (including binary source PDFs, pages, groups, and layers) locally in browser.
 */

import { state, notify } from './state.js';
import { clearPdfCache } from './pdfEngine.js';

const DB_NAME = 'PDFLayerStudioDB';
const DB_VERSION = 1;
const STORE_NAME = 'autosave';
const RECORD_KEY = 'latest';

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveAutosaveSnapshot() {
  if (state.pages.length === 0) return false;
  try {
    const db = await openDb();
    const usedSourceIds = new Set(state.pages.map((p) => p.sourceId).filter(Boolean));
    const sourcesToSave = {};
    const sourceOrder = [];
    for (const sid of state.sourceOrder) {
      if (!usedSourceIds.has(sid) || !state.sources[sid]) continue;
      const src = state.sources[sid];
      sourcesToSave[sid] = {
        id: src.id,
        name: src.name,
        color: src.color,
        pageCount: src.pageCount,
        bytes: new Uint8Array(src.bytes),
      };
      sourceOrder.push(sid);
    }

    const record = {
      savedAt: Date.now(),
      pageCount: state.pages.length,
      layerCount: state.pages.reduce((s, p) => s + (p.layers?.length || 0), 0),
      sourceOrder,
      sources: sourcesToSave,
      pages: JSON.parse(JSON.stringify(state.pages)),
      selectedPageId: state.selectedPageId,
    };

    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record, RECORD_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch (err) {
    console.warn('Autosave skipped:', err);
    return false;
  }
}

export async function getAutosaveMeta() {
  try {
    const db = await openDb();
    const record = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (!record || !Array.isArray(record.pages) || record.pages.length === 0) return null;
    return {
      savedAt: record.savedAt,
      pageCount: record.pageCount || record.pages.length,
      layerCount: record.layerCount || 0,
    };
  } catch (_) {
    return null;
  }
}

export async function restoreAutosaveSnapshot() {
  const db = await openDb();
  const record = await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
  db.close();

  if (!record || !Array.isArray(record.pages)) {
    throw new Error('ไม่พบข้อมูล Auto-Save');
  }

  clearPdfCache();

  const restoredSources = {};
  for (const [sid, src] of Object.entries(record.sources || {})) {
    restoredSources[sid] = {
      ...src,
      bytes: src.bytes instanceof Uint8Array ? src.bytes : new Uint8Array(src.bytes),
    };
  }

  state.sources = restoredSources;
  state.sourceOrder = (record.sourceOrder || []).filter((sid) => Boolean(restoredSources[sid]));
  state.pages = record.pages.map((p) => ({ groups: {}, ...p }));
  state.selectedPageId = record.selectedPageId && state.pages.some((p) => p.id === record.selectedPageId)
    ? record.selectedPageId
    : state.pages[0]?.id || null;
  state.selectedPageIds = state.selectedPageId ? [state.selectedPageId] : [];
  state.lastClickedPageIndex = state.pages.findIndex((p) => p.id === state.selectedPageId);
  state.selectedLayerId = null;
  state.selectedLayerIds = [];
  state.historyPast = [];
  state.historyFuture = [];

  notify('project-loaded');
  return state.pages.length;
}

export async function clearAutosaveSnapshot() {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(RECORD_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (_) {
    /* ignore */
  }
}
