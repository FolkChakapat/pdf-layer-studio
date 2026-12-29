import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import {
  SHAPE_META,
  buildShapeSvgElement,
  computeConnectorGeometry,
  getArrowheadPoints,
  getDashArray,
} from '../../js/shapes.js';

const SHAPE_TYPE_SET = new Set(Object.keys(SHAPE_META));
const SUPPORTED_FONTS = ['Sarabun', 'Noto Sans Thai', 'Kanit', 'Prompt', 'Inter', 'Georgia'];

const app = new App({ name: 'PDF Layer Studio', version: '1.0.0' }, {});

const uiState = {
  projectPath: null,
  availableProjects: [],
  pageIndex: 0,
  pageCount: 0,
  page: null,
  pageWidth: 960,
  pageHeight: 540,
  baseImageDataUrl: null,
  selectedLayerId: null,
  zoom: 0.75,
  autoFit: true,
  showGrid: false,
  sidebarOpen: true,
  busy: false,
  statusMsg: 'Ready',
  statusIsError: false,
  capabilities: {},
  editingLayerId: null,
};

let dragCtx = null;

function setStatus(msg, isError = false) {
  uiState.statusMsg = msg;
  uiState.statusIsError = isError;
  const el = document.getElementById('status-msg');
  if (el) {
    el.textContent = msg;
    el.className = isError ? 'status-error' : 'status-toast';
  }
}

function parseToolJson(result) {
  if (!result) return null;
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const textBlock = (result.content || []).find((c) => c && c.type === 'text' && c.text);
  if (!textBlock) return null;
  try {
    return JSON.parse(textBlock.text);
  } catch {
    return { text: textBlock.text };
  }
}

async function callServer(name, args = {}) {
  const res = await app.callServerTool({ name, arguments: args });
  if (res?.isError) {
    const errText = (res.content || []).map((c) => c.text || '').join(' ') || `Tool ${name} failed`;
    throw new Error(errText);
  }
  return parseToolJson(res);
}

function getSelectedLayer() {
  if (!uiState.page || !uiState.selectedLayerId) return null;
  return (uiState.page.layers || []).find((l) => l.id === uiState.selectedLayerId) || null;
}

function getLayerAnchorPoint(layer, anchor = 'center') {
  const x = Number(layer.x) || 0;
  const y = Number(layer.y) || 0;
  const w = Number(layer.width) || 0;
  const h = Number(layer.height) || 0;
  const cx = x + w / 2;
  const cy = y + h / 2;
  let lx = 0;
  let ly = 0;
  if (anchor === 'top') ly = -h / 2;
  else if (anchor === 'bottom') ly = h / 2;
  else if (anchor === 'left') lx = -w / 2;
  else if (anchor === 'right') lx = w / 2;
  const deg = Number(layer.rotation) || 0;
  if (!deg) return { x: cx + lx, y: cy + ly };
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return { x: cx + lx * c - ly * s, y: cy + lx * s + ly * c };
}

function syncBoundConnectorsLocally(page) {
  if (!page || !Array.isArray(page.layers)) return;
  const byId = new Map(page.layers.map((l) => [l.id, l]));
  for (const l of page.layers) {
    if (l.type !== 'line') continue;
    if (l.startBind?.layerId && byId.has(l.startBind.layerId)) {
      const pt = getLayerAnchorPoint(byId.get(l.startBind.layerId), l.startBind.anchor || 'center');
      l.x1 = pt.x;
      l.y1 = pt.y;
    }
    if (l.endBind?.layerId && byId.has(l.endBind.layerId)) {
      const pt = getLayerAnchorPoint(byId.get(l.endBind.layerId), l.endBind.anchor || 'center');
      l.x2 = pt.x;
      l.y2 = pt.y;
    }
    const pad = Math.max(10, (Number(l.strokeWidth) || 2) * 3);
    const minX = Math.min(l.x1, l.x2) - pad;
    const minY = Math.min(l.y1, l.y2) - pad;
    const maxX = Math.max(l.x1, l.x2) + pad;
    const maxY = Math.max(l.y1, l.y2) + pad;
    l.x = minX;
    l.y = minY;
    l.width = Math.max(20, maxX - minX);
    l.height = Math.max(20, maxY - minY);
  }
}

async function syncModelSelectionContext() {
  if (!uiState.capabilities?.updateModelContext) return;
  const layer = getSelectedLayer();
  if (!layer || !uiState.projectPath || !uiState.page) {
    try {
      await app.updateModelContext({ content: [] });
    } catch {
      /* ignore */
    }
    return;
  }

  const labelText = `Selected: ${layer.name || layer.id} (p.${uiState.pageIndex + 1})`;
  const payload = {
    projectPath: uiState.projectPath,
    pageId: uiState.page.id,
    pageIndex: uiState.pageIndex,
    selectedLayer: {
      id: layer.id,
      type: layer.type,
      name: layer.name,
      x: layer.x,
      y: layer.y,
      width: layer.width,
      height: layer.height,
      text: layer.text,
      label: layer.label,
      fill: layer.fill,
      stroke: layer.stroke,
      color: layer.color,
      groupId: layer.groupId,
    },
  };

  try {
    await app.updateModelContext({
      content: [
        {
          type: 'text',
          text: `User selected a layer in PDF Layer Studio:\n${JSON.stringify(payload, null, 2)}`,
          _meta: {
            'com.google.antigravity/ui': {
              label: labelText,
              description: `${layer.type} (${Math.round(layer.x || 0)}, ${Math.round(layer.y || 0)})`,
            },
          },
        },
      ],
    });
  } catch {
    /* ignore */
  }
}

async function loadPageState(projectPath, pageIndex = 0, keepSelection = false) {
  if (!projectPath) {
    uiState.projectPath = null;
    uiState.page = null;
    uiState.pageCount = 0;
    renderApp();
    return;
  }

  uiState.busy = true;
  setStatus('Loading page...');
  try {
    const data = await callServer('app_load_page_state', {
      project_path: projectPath,
      page_index: pageIndex,
    });
    uiState.projectPath = data.projectPath;
    uiState.pageIndex = data.pageIndex;
    uiState.pageCount = data.pageCount;
    uiState.pageWidth = data.pageWidth;
    uiState.pageHeight = data.pageHeight;
    uiState.page = data.page;
    uiState.baseImageDataUrl = data.baseImageDataUrl || null;
    if (!keepSelection || !(data.page?.layers || []).some((l) => l.id === uiState.selectedLayerId)) {
      uiState.selectedLayerId = null;
    }
    if (uiState.autoFit) {
      computeFitZoom();
    }
    renderApp();
    setStatus(`Loaded ${data.page?.pageLabel || data.page?.id} (${Math.round(data.pageWidth)}×${Math.round(data.pageHeight)} pt)`);
    await syncModelSelectionContext();
  } catch (err) {
    setStatus(`Load failed: ${err.message}`, true);
  } finally {
    uiState.busy = false;
  }
}

async function refreshProjectList() {
  try {
    const res = await callServer('app_list_projects', {});
    if (Array.isArray(res?.projects)) {
      uiState.availableProjects = res.projects;
    }
  } catch {
    /* ignore */
  }
}

async function persistChanges(changes, successMsg = 'Saved') {
  if (!uiState.projectPath || !uiState.page) return;
  try {
    const res = await callServer('app_save_layer_changes', {
      project_path: uiState.projectPath,
      page_id: uiState.page.id,
      changes,
    });
    if (res?.page) {
      uiState.page = res.page;
      if (res.selectedLayerId) {
        uiState.selectedLayerId = res.selectedLayerId;
      }
      renderStage();
      renderSidebar();
      await syncModelSelectionContext();
    }
    setStatus(successMsg);
  } catch (err) {
    setStatus(`Save failed: ${err.message}`, true);
  }
}

function computeFitZoom() {
  const vp = document.getElementById('studio-viewport');
  const availW = (vp?.clientWidth || 680) - 44;
  const availH = (vp?.clientHeight || 460) - 44;
  if (availW <= 40 || availH <= 40) {
    uiState.zoom = 0.65;
    return;
  }
  const z = Math.min(availW / Math.max(1, uiState.pageWidth), availH / Math.max(1, uiState.pageHeight), 1.35);
  uiState.zoom = Math.max(0.2, Math.round(z * 100) / 100);
}

function buildConnectorSvg(layer) {
  const w = Math.max(1, Number(layer.width) || 1);
  const h = Math.max(1, Number(layer.height) || 1);
  const lx1 = (Number(layer.x1) || 0) - (Number(layer.x) || 0);
  const ly1 = (Number(layer.y1) || 0) - (Number(layer.y) || 0);
  const lx2 = (Number(layer.x2) || 0) - (Number(layer.x) || 0);
  const ly2 = (Number(layer.y2) || 0) - (Number(layer.y) || 0);
  const sw = Number(layer.strokeWidth) || 2.5;
  const stroke = layer.stroke || '#475569';

  const geom = computeConnectorGeometry(lx1, ly1, lx2, ly2, {
    route: layer.route || 'straight',
    startBind: layer.startBind || null,
    endBind: layer.endBind || null,
    strokeWidth: sw,
    arrowStart: layer.arrowStart || 'none',
    arrowEnd: layer.arrowEnd || 'none',
    curveStyle: layer.curveStyle || 'free',
    curveOffset: layer.curveOffset,
    cp1Offset: layer.cp1Offset || null,
    cp2Offset: layer.cp2Offset || null,
  });

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);

  // Wide invisible hit path for easy selection
  const hit = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  hit.setAttribute('d', geom.hitD || geom.d);
  hit.setAttribute('fill', 'none');
  hit.setAttribute('stroke', 'transparent');
  hit.setAttribute('stroke-width', String(Math.max(14, sw + 10)));
  hit.setAttribute('class', 'conn-hit');
  svg.appendChild(hit);

  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', geom.d);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', stroke);
  path.setAttribute('stroke-width', String(sw));
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  const dashArr = getDashArray(layer.dash, sw);
  if (dashArr.length) path.setAttribute('stroke-dasharray', dashArr.join(' '));
  svg.appendChild(path);

  if (layer.arrowStart === 'arrow') {
    const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
    poly.setAttribute('points', getArrowheadPoints(lx1, ly1, geom.startAng, sw));
    poly.setAttribute('fill', stroke);
    svg.appendChild(poly);
  }
  if (layer.arrowEnd === 'arrow') {
    const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
    poly.setAttribute('points', getArrowheadPoints(lx2, ly2, geom.endAng, sw));
    poly.setAttribute('fill', stroke);
    svg.appendChild(poly);
  }

  return svg;
}

function buildDrawSvg(layer) {
  const w = Math.max(1, Number(layer.width) || 1);
  const h = Math.max(1, Number(layer.height) || 1);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.style.width = '100%';
  svg.style.height = '100%';
  if (layer.isHighlighter) svg.style.mixBlendMode = 'multiply';

  const strokes = Array.isArray(layer.strokes) ? layer.strokes : [];
  for (const s of strokes) {
    const pts = s.points || [];
    if (!pts.length) continue;
    const d = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${(p.nx * w).toFixed(2)} ${(p.ny * h).toFixed(2)}`)
      .join(' ');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', s.stroke || layer.stroke || '#1e293b');
    path.setAttribute('stroke-width', String(s.strokeWidth || layer.strokeWidth || 3));
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);
  }
  return svg;
}

function buildGridSvg(pageW, pageH) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'stage-grid-overlay');
  svg.setAttribute('viewBox', `0 0 ${pageW} ${pageH}`);
  for (let x = 50; x < pageW; x += 50) {
    const major = x % 100 === 0;
    const ln = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    ln.setAttribute('x1', String(x));
    ln.setAttribute('y1', '0');
    ln.setAttribute('x2', String(x));
    ln.setAttribute('y2', String(pageH));
    ln.setAttribute('stroke', major ? 'rgba(37,99,235,0.28)' : 'rgba(100,116,139,0.14)');
    ln.setAttribute('stroke-width', major ? '1' : '0.5');
    svg.appendChild(ln);
    if (major) {
      const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      t.setAttribute('x', String(x + 2));
      t.setAttribute('y', '10');
      t.setAttribute('font-size', '9');
      t.setAttribute('fill', 'rgba(29,78,216,0.85)');
      t.textContent = String(x);
      svg.appendChild(t);
    }
  }
  for (let y = 50; y < pageH; y += 50) {
    const major = y % 100 === 0;
    const ln = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    ln.setAttribute('x1', '0');
    ln.setAttribute('y1', String(y));
    ln.setAttribute('x2', String(pageW));
    ln.setAttribute('y2', String(y));
    ln.setAttribute('stroke', major ? 'rgba(37,99,235,0.28)' : 'rgba(100,116,139,0.14)');
    ln.setAttribute('stroke-width', major ? '1' : '0.5');
    svg.appendChild(ln);
    if (major) {
      const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      t.setAttribute('x', '2');
      t.setAttribute('y', String(y + 10));
      t.setAttribute('font-size', '9');
      t.setAttribute('fill', 'rgba(29,78,216,0.85)');
      t.textContent = String(y);
      svg.appendChild(t);
    }
  }
  return svg;
}

function startInlineEdit(layer) {
  if (layer.locked) return;
  if (layer.type !== 'text' && !SHAPE_TYPE_SET.has(layer.type)) return;
  uiState.editingLayerId = layer.id;
  renderStage();
}

function renderStage() {
  const vp = document.getElementById('studio-viewport');
  if (!vp) return;
  vp.innerHTML = '';

  if (!uiState.page) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.innerHTML = `
      <h3>No PDF Layer Studio project loaded</h3>
      <p>Pick a <code>.pdflayer.json</code> project from the dropdown above, create a new slide/document, or ask the AI to generate one.</p>
    `;
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;justify-content:center;margin-top:12px;';
    for (const [label, preset] of [['+ New 16:9 Slide', 'ppt-16-9'], ['+ New A4 Page', 'a4-portrait']]) {
      const b = document.createElement('button');
      b.className = 'btn primary';
      b.textContent = label;
      b.onclick = () => createNewQuickProject(preset);
      row.appendChild(b);
    }
    empty.appendChild(row);
    vp.appendChild(empty);
    return;
  }

  const z = uiState.zoom;
  const wrap = document.createElement('div');
  wrap.className = 'stage-wrap';
  wrap.style.width = `${Math.round(uiState.pageWidth * z)}px`;
  wrap.style.height = `${Math.round(uiState.pageHeight * z)}px`;

  const surface = document.createElement('div');
  surface.className = 'stage-surface';
  surface.style.width = `${uiState.pageWidth}px`;
  surface.style.height = `${uiState.pageHeight}px`;
  surface.style.transform = `scale(${z})`;

  surface.addEventListener('pointerdown', (e) => {
    if (e.target === surface) {
      uiState.selectedLayerId = null;
      uiState.editingLayerId = null;
      renderStage();
      renderSidebar();
      syncModelSelectionContext();
    }
  });

  if (uiState.baseImageDataUrl && uiState.page.baseVisible !== false) {
    const baseImg = document.createElement('img');
    baseImg.className = 'stage-base-img';
    baseImg.src = uiState.baseImageDataUrl;
    surface.appendChild(baseImg);
  }

  for (const layer of uiState.page.layers || []) {
    if (layer.visible === false) continue;

    const el = document.createElement('div');
    el.className = 'stage-layer';
    if (layer.type === 'line') el.classList.add('stage-layer-line');
    if (layer.locked) el.classList.add('locked');
    if (layer.id === uiState.selectedLayerId) el.classList.add('selected');

    el.dataset.layerId = layer.id;
    el.style.left = `${layer.x}px`;
    el.style.top = `${layer.y}px`;
    el.style.width = `${layer.width}px`;
    el.style.height = `${layer.height}px`;
    el.style.opacity = String(layer.opacity ?? 1);
    if (layer.rotation && layer.type !== 'line') {
      el.style.transform = `rotate(${layer.rotation}deg)`;
    }

    if (layer.type === 'text') {
      const box = document.createElement('div');
      box.className = 'layer-text-box';
      box.style.fontFamily = `"${layer.fontFamily || 'Sarabun'}", "Sarabun", sans-serif`;
      box.style.fontSize = `${layer.fontSize || 16}px`;
      box.style.fontWeight = String(layer.fontWeight || '400');
      box.style.fontStyle = layer.fontStyle || 'normal';
      box.style.textDecoration = layer.underline ? 'underline' : 'none';
      box.style.color = layer.color || '#0f172a';
      box.style.background = layer.bgColor && layer.bgColor !== 'transparent' ? layer.bgColor : 'transparent';
      box.style.textAlign = layer.align || 'left';
      box.style.lineHeight = String(layer.lineHeight || 1.35);
      box.style.padding = `${layer.padding ?? 6}px`;
      box.style.justifyContent =
        layer.vAlign === 'middle' ? 'center' : layer.vAlign === 'bottom' ? 'flex-end' : 'flex-start';
      box.textContent = layer.text || '';
      el.appendChild(box);
    } else if (SHAPE_TYPE_SET.has(layer.type) || layer.type === 'highlight') {
      el.appendChild(buildShapeSvgElement(layer));
      if (layer.label) {
        const lbl = document.createElement('div');
        lbl.className = 'shape-label-overlay';
        lbl.style.fontFamily = `"${layer.labelFontFamily || 'Sarabun'}", "Sarabun", sans-serif`;
        lbl.style.fontSize = `${layer.labelFontSize || 14}px`;
        lbl.style.fontWeight = String(layer.labelFontWeight || '600');
        lbl.style.color = layer.labelColor || '#0f172a';
        lbl.style.textAlign = layer.labelAlign || 'center';
        lbl.style.justifyContent =
          layer.labelVAlign === 'top' ? 'flex-start' : layer.labelVAlign === 'bottom' ? 'flex-end' : 'center';
        lbl.textContent = layer.label;
        el.appendChild(lbl);
      }
    } else if (layer.type === 'image') {
      const img = document.createElement('img');
      img.className = 'layer-img-el';
      img.src = layer.src || '';
      if (layer.borderRadius) img.style.borderRadius = `${layer.borderRadius}px`;
      el.appendChild(img);
    } else if (layer.type === 'line') {
      el.appendChild(buildConnectorSvg(layer));
    } else if (layer.type === 'draw') {
      el.appendChild(buildDrawSvg(layer));
    }

    if (layer.link) {
      const pill = document.createElement('span');
      pill.className = 'layer-link-pill';
      pill.title = layer.link;
      pill.textContent = '🔗';
      el.appendChild(pill);
    }

    // Inline editor if active
    if (uiState.editingLayerId === layer.id) {
      const ta = document.createElement('textarea');
      ta.className = 'inline-editor';
      const isText = layer.type === 'text';
      ta.value = isText ? (layer.text || '') : (layer.label || '');
      ta.style.fontSize = `${isText ? (layer.fontSize || 16) : (layer.labelFontSize || 14)}px`;
      ta.addEventListener('pointerdown', (e) => e.stopPropagation());
      const commit = async () => {
        const val = ta.value;
        uiState.editingLayerId = null;
        const field = isText ? 'text' : 'label';
        if (layer[field] !== val) {
          layer[field] = val;
          await persistChanges([{ op: 'update', layerId: layer.id, props: { [field]: val } }], 'Text updated');
        } else {
          renderStage();
        }
      };
      ta.addEventListener('blur', commit);
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          uiState.editingLayerId = null;
          renderStage();
        } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          ta.blur();
        }
      });
      el.appendChild(ta);
      setTimeout(() => { ta.focus(); ta.select(); }, 0);
    }

    // Selection & drag
    el.addEventListener('pointerdown', (e) => {
      if (e.target.classList.contains('resize-handle') || e.target.classList.contains('inline-editor')) return;
      e.stopPropagation();
      uiState.selectedLayerId = layer.id;
      uiState.editingLayerId = null;
      renderStage();
      renderSidebar();
      syncModelSelectionContext();

      if (layer.locked || layer.type === 'line') return;
      dragCtx = {
        mode: 'move',
        layerId: layer.id,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: Number(layer.x) || 0,
        origY: Number(layer.y) || 0,
        moved: false,
      };
    });

    el.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      startInlineEdit(layer);
    });

    // Resize handles on selected non-line unlocked layers
    if (layer.id === uiState.selectedLayerId && layer.type !== 'line' && !layer.locked && uiState.editingLayerId !== layer.id) {
      for (const dir of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) {
        const h = document.createElement('div');
        h.className = `resize-handle rh-${dir}`;
        h.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          dragCtx = {
            mode: 'resize',
            dir,
            layerId: layer.id,
            startClientX: e.clientX,
            startClientY: e.clientY,
            origX: Number(layer.x) || 0,
            origY: Number(layer.y) || 0,
            origW: Number(layer.width) || 20,
            origH: Number(layer.height) || 20,
            moved: false,
          };
        });
        el.appendChild(h);
      }
    }

    surface.appendChild(el);
  }

  if (uiState.showGrid) {
    surface.appendChild(buildGridSvg(uiState.pageWidth, uiState.pageHeight));
  }

  wrap.appendChild(surface);
  vp.appendChild(wrap);
}

window.addEventListener('pointermove', (e) => {
  if (!dragCtx || !uiState.page) return;
  const layer = (uiState.page.layers || []).find((l) => l.id === dragCtx.layerId);
  if (!layer) return;

  const dx = (e.clientX - dragCtx.startClientX) / uiState.zoom;
  const dy = (e.clientY - dragCtx.startClientY) / uiState.zoom;
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && !dragCtx.moved) return;
  dragCtx.moved = true;

  if (dragCtx.mode === 'move') {
    layer.x = Math.round((dragCtx.origX + dx) * 10) / 10;
    layer.y = Math.round((dragCtx.origY + dy) * 10) / 10;
  } else if (dragCtx.mode === 'resize') {
    const dir = dragCtx.dir;
    let nx = dragCtx.origX;
    let ny = dragCtx.origY;
    let nw = dragCtx.origW;
    let nh = dragCtx.origH;
    if (dir.includes('e')) nw = Math.max(16, dragCtx.origW + dx);
    if (dir.includes('s')) nh = Math.max(16, dragCtx.origH + dy);
    if (dir.includes('w')) {
      const clamped = Math.min(dx, dragCtx.origW - 16);
      nx = dragCtx.origX + clamped;
      nw = dragCtx.origW - clamped;
    }
    if (dir.includes('n')) {
      const clamped = Math.min(dy, dragCtx.origH - 16);
      ny = dragCtx.origY + clamped;
      nh = dragCtx.origH - clamped;
    }
    layer.x = Math.round(nx * 10) / 10;
    layer.y = Math.round(ny * 10) / 10;
    layer.width = Math.round(nw * 10) / 10;
    layer.height = Math.round(nh * 10) / 10;
  }

  syncBoundConnectorsLocally(uiState.page);
  renderStage();
});

window.addEventListener('pointerup', async () => {
  if (!dragCtx) return;
  const ctx = dragCtx;
  dragCtx = null;
  if (!ctx.moved || !uiState.page) return;
  const layer = (uiState.page.layers || []).find((l) => l.id === ctx.layerId);
  if (!layer) return;

  await persistChanges(
    [
      {
        op: 'update',
        layerId: layer.id,
        props: { x: layer.x, y: layer.y, width: layer.width, height: layer.height },
      },
    ],
    `Updated ${layer.name || layer.id} (${Math.round(layer.x)}, ${Math.round(layer.y)})`
  );
});

window.addEventListener('keydown', async (e) => {
  if (!uiState.selectedLayerId || uiState.editingLayerId) return;
  const tag = (document.activeElement?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
  const layer = getSelectedLayer();
  if (!layer || layer.locked) return;

  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    const lid = layer.id;
    uiState.selectedLayerId = null;
    await persistChanges([{ op: 'delete', layerId: lid }], 'Layer deleted');
  } else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && layer.type !== 'line') {
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    layer.x = Math.round((Number(layer.x) + dx) * 10) / 10;
    layer.y = Math.round((Number(layer.y) + dy) * 10) / 10;
    syncBoundConnectorsLocally(uiState.page);
    renderStage();
    await persistChanges([{ op: 'update', layerId: layer.id, props: { x: layer.x, y: layer.y } }], 'Nudged');
  }
});

function createPropInput(label, value, type, onChange) {
  const wrap = document.createElement('div');
  wrap.className = 'prop-field';
  const lbl = document.createElement('label');
  lbl.textContent = label;
  const inp = document.createElement('input');
  inp.className = 'prop-input';
  inp.type = type;
  inp.value = value ?? '';
  inp.addEventListener('change', () => onChange(type === 'number' ? Number(inp.value) : inp.value));
  wrap.append(lbl, inp);
  return wrap;
}

function createColorField(label, value, onChange) {
  const wrap = document.createElement('div');
  wrap.className = 'prop-field';
  const lbl = document.createElement('label');
  lbl.textContent = label;
  const row = document.createElement('div');
  row.className = 'color-row';
  const swatch = document.createElement('input');
  swatch.type = 'color';
  swatch.className = 'color-swatch';
  swatch.value = /^#[0-9a-f]{6}$/i.test(value || '') ? value : '#4f46e5';
  const txt = document.createElement('input');
  txt.type = 'text';
  txt.className = 'prop-input';
  txt.value = value || 'transparent';
  swatch.addEventListener('change', () => {
    txt.value = swatch.value;
    onChange(swatch.value);
  });
  txt.addEventListener('change', () => onChange(txt.value.trim() || 'transparent'));
  row.append(swatch, txt);
  wrap.append(lbl, row);
  return wrap;
}

function renderSidebar() {
  const sb = document.getElementById('studio-sidebar');
  if (!sb) return;
  sb.className = uiState.sidebarOpen ? 'sidebar' : 'sidebar collapsed';
  sb.innerHTML = '';

  // Properties section
  const propsSec = document.createElement('div');
  propsSec.className = 'panel-section props-section';
  const pTitle = document.createElement('div');
  pTitle.className = 'panel-title';
  pTitle.innerHTML = '<span>Properties</span>';
  propsSec.appendChild(pTitle);

  const layer = getSelectedLayer();
  if (!layer) {
    const hint = document.createElement('div');
    hint.style.color = 'var(--fg-2)';
    hint.innerHTML = uiState.page
      ? 'Click any layer on the canvas to move, resize, or edit its properties. Double-click text/shapes to edit inline.'
      : 'No active page.';
    propsSec.appendChild(hint);
  } else {
    const updateProp = (props, msg = 'Saved') =>
      persistChanges([{ op: 'update', layerId: layer.id, props }], msg);

    propsSec.appendChild(
      createPropInput('Name', layer.name || layer.id, 'text', (v) => updateProp({ name: v }))
    );

    if (layer.type === 'text' || SHAPE_TYPE_SET.has(layer.type)) {
      const field = layer.type === 'text' ? 'text' : 'label';
      const wrap = document.createElement('div');
      wrap.className = 'prop-field';
      const lbl = document.createElement('label');
      lbl.textContent = layer.type === 'text' ? 'Text' : 'Shape Label';
      const ta = document.createElement('textarea');
      ta.className = 'prop-textarea';
      ta.value = layer[field] || '';
      ta.addEventListener('change', () => updateProp({ [field]: ta.value }, 'Text saved'));
      wrap.append(lbl, ta);
      propsSec.appendChild(wrap);
    }

    if (layer.type !== 'line') {
      const grid = document.createElement('div');
      grid.className = 'prop-grid';
      grid.append(
        createPropInput('X', Math.round((layer.x || 0) * 10) / 10, 'number', (v) => updateProp({ x: v })),
        createPropInput('Y', Math.round((layer.y || 0) * 10) / 10, 'number', (v) => updateProp({ y: v })),
        createPropInput('W', Math.round((layer.width || 20) * 10) / 10, 'number', (v) => updateProp({ width: Math.max(10, v) })),
        createPropInput('H', Math.round((layer.height || 20) * 10) / 10, 'number', (v) => updateProp({ height: Math.max(10, v) }))
      );
      propsSec.appendChild(grid);
    }

    if (layer.type === 'text') {
      const row = document.createElement('div');
      row.className = 'prop-grid';
      const ffWrap = document.createElement('div');
      ffWrap.className = 'prop-field';
      const ffLbl = document.createElement('label');
      ffLbl.textContent = 'Font';
      const ffSel = document.createElement('select');
      ffSel.className = 'prop-input';
      for (const f of SUPPORTED_FONTS) {
        const opt = document.createElement('option');
        opt.value = f;
        opt.textContent = f;
        if ((layer.fontFamily || 'Sarabun') === f) opt.selected = true;
        ffSel.appendChild(opt);
      }
      ffSel.addEventListener('change', () => updateProp({ fontFamily: ffSel.value }));
      ffWrap.append(ffLbl, ffSel);
      row.append(
        ffWrap,
        createPropInput('Size (pt)', layer.fontSize || 16, 'number', (v) => updateProp({ fontSize: Math.max(8, v) }))
      );
      propsSec.appendChild(row);
      propsSec.appendChild(createColorField('Text Color', layer.color || '#0f172a', (v) => updateProp({ color: v })));
      propsSec.appendChild(createColorField('Background', layer.bgColor || 'transparent', (v) => updateProp({ bgColor: v })));
    } else if (SHAPE_TYPE_SET.has(layer.type) || layer.type === 'highlight') {
      propsSec.appendChild(createColorField('Fill', layer.fill || '#eef2ff', (v) => updateProp({ fill: v })));
      if (layer.type !== 'highlight') {
        propsSec.appendChild(createColorField('Stroke', layer.stroke || '#4f46e5', (v) => updateProp({ stroke: v })));
        propsSec.appendChild(
          createPropInput('Label Size', layer.labelFontSize || 14, 'number', (v) => updateProp({ labelFontSize: Math.max(8, v) }))
        );
      }
    } else if (layer.type === 'line') {
      propsSec.appendChild(createColorField('Stroke', layer.stroke || '#475569', (v) => updateProp({ stroke: v })));
      propsSec.appendChild(
        createPropInput('Stroke Width', layer.strokeWidth || 2.5, 'number', (v) => updateProp({ strokeWidth: Math.max(1, v) }))
      );
    }

    if (layer.type === 'text' || layer.type === 'image' || SHAPE_TYPE_SET.has(layer.type)) {
      propsSec.appendChild(
        createPropInput('Hyperlink (URL)', layer.link || '', 'text', (v) => updateProp({ link: v.trim() }))
      );
    }

    const actions = document.createElement('div');
    actions.className = 'prop-actions';

    const btnFront = document.createElement('button');
    btnFront.className = 'btn';
    btnFront.textContent = 'Front';
    btnFront.onclick = () => persistChanges([{ op: 'zorder', layerId: layer.id, direction: 'front' }], 'Brought to front');

    const btnBack = document.createElement('button');
    btnBack.className = 'btn';
    btnBack.textContent = 'Back';
    btnBack.onclick = () => persistChanges([{ op: 'zorder', layerId: layer.id, direction: 'back' }], 'Sent to back');

    const btnDel = document.createElement('button');
    btnDel.className = 'btn danger';
    btnDel.textContent = 'Delete';
    btnDel.onclick = async () => {
      const lid = layer.id;
      uiState.selectedLayerId = null;
      await persistChanges([{ op: 'delete', layerId: lid }], 'Layer deleted');
    };

    actions.append(btnFront, btnBack, btnDel);

    if (uiState.capabilities?.message) {
      const btnAsk = document.createElement('button');
      btnAsk.className = 'btn primary';
      btnAsk.textContent = 'Ask AI to refine';
      btnAsk.onclick = async () => {
        try {
          await app.sendMessage({
            role: 'user',
            content: [
              {
                type: 'text',
                text: `Please refine layer "${layer.id}" (${layer.name || layer.type}) on page "${uiState.page.id}" in "${uiState.projectPath}" and reopen the Studio Canvas once updated.`,
              },
            ],
          });
          setStatus('Sent refinement request to chat');
        } catch (err) {
          setStatus(`Message failed: ${err.message}`, true);
        }
      };
      actions.appendChild(btnAsk);
    }

    propsSec.appendChild(actions);
  }
  sb.appendChild(propsSec);

  // Layers list section
  const layersSec = document.createElement('div');
  layersSec.className = 'panel-section layers-section';
  const lTitle = document.createElement('div');
  lTitle.className = 'panel-title';
  const allLayers = uiState.page?.layers || [];
  lTitle.innerHTML = `<span>Layers (${allLayers.length})</span>`;
  layersSec.appendChild(lTitle);

  const list = document.createElement('div');
  list.className = 'layers-list';
  for (let i = allLayers.length - 1; i >= 0; i--) {
    const l = allLayers[i];
    const row = document.createElement('div');
    row.className = `layer-row${l.id === uiState.selectedLayerId ? ' selected' : ''}`;
    row.onclick = () => {
      uiState.selectedLayerId = l.id;
      uiState.editingLayerId = null;
      renderStage();
      renderSidebar();
      syncModelSelectionContext();
    };

    const badge = document.createElement('span');
    badge.className = 'layer-row-badge';
    badge.textContent = l.type;

    const name = document.createElement('span');
    name.className = 'layer-row-name';
    name.textContent = l.name || l.text || l.label || l.id;

    const eye = document.createElement('button');
    eye.className = 'layer-eye-btn';
    eye.title = 'Toggle visibility';
    eye.textContent = l.visible === false ? '🙈' : '👁';
    eye.onclick = (e) => {
      e.stopPropagation();
      const nextVis = l.visible === false;
      persistChanges([{ op: 'update', layerId: l.id, props: { visible: nextVis } }], nextVis ? 'Layer shown' : 'Layer hidden');
    };

    row.append(badge, name, eye);
    list.appendChild(row);
  }
  layersSec.appendChild(list);
  sb.appendChild(layersSec);
}

async function createNewQuickProject(preset) {
  try {
    setStatus('Creating project...');
    const res = await callServer('app_create_quick_project', { preset });
    await refreshProjectList();
    if (res?.projectPath) {
      await loadPageState(res.projectPath, 0);
    }
  } catch (err) {
    setStatus(`Create failed: ${err.message}`, true);
  }
}

async function quickAddLayer(kind) {
  if (!uiState.page) return;
  const cx = Math.round(uiState.pageWidth / 2 - 100);
  const cy = Math.round(uiState.pageHeight / 2 - 36);
  let spec;
  if (kind === 'text') {
    spec = { type: 'text', x: cx, y: cy, w: 220, h: 48, text: 'ข้อความใหม่ / New Text', fontSize: 18, fontWeight: '600' };
  } else if (kind === 'highlight') {
    spec = { type: 'highlight', x: cx, y: cy, w: 200, h: 28, fill: '#fde047' };
  } else {
    spec = { type: 'roundedRect', x: cx, y: cy, w: 200, h: 80, fill: '#eef2ff', stroke: '#4f46e5', label: 'New Card' };
  }
  await persistChanges([{ op: 'add', spec }], `Added ${kind}`);
}

async function triggerExport(fmt) {
  if (!uiState.projectPath) return;
  setStatus(`Exporting ${fmt.toUpperCase()}...`);
  try {
    const res = await callServer('app_export_project', {
      project_path: uiState.projectPath,
      format: fmt,
      dpi_scale: fmt === 'pdf' ? 3 : 2,
    });
    const outPath = res?.outputPath || res?.files?.[0]?.path;
    setStatus(`Exported ${fmt.toUpperCase()}: ${outPath || 'done'}`);
  } catch (err) {
    setStatus(`Export failed: ${err.message}`, true);
  }
}

function renderTopbar() {
  const tb = document.getElementById('studio-topbar');
  if (!tb) return;
  tb.innerHTML = '';

  const brand = document.createElement('div');
  brand.className = 'brand-pill';
  brand.innerHTML = '<span class="brand-dot"></span><span>PDF Layer Studio</span>';
  tb.appendChild(brand);

  // Project dropdown
  const sel = document.createElement('select');
  sel.className = 'select-input';
  sel.title = 'Switch .pdflayer.json project';
  const list = [...uiState.availableProjects];
  if (uiState.projectPath && !list.includes(uiState.projectPath)) {
    list.unshift(uiState.projectPath);
  }
  if (!list.length) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = '(No projects found)';
    sel.appendChild(opt);
  } else {
    for (const p of list) {
      const opt = document.createElement('option');
      opt.value = p;
      opt.textContent = p.split(/[\\/]/).pop() || p;
      opt.title = p;
      if (p === uiState.projectPath) opt.selected = true;
      sel.appendChild(opt);
    }
  }
  sel.addEventListener('change', () => {
    if (sel.value) {
      uiState.autoFit = true;
      loadPageState(sel.value, 0);
    }
  });
  tb.appendChild(sel);

  const btnRefresh = document.createElement('button');
  btnRefresh.className = 'btn';
  btnRefresh.title = 'Reload from disk';
  btnRefresh.textContent = '↻';
  btnRefresh.onclick = async () => {
    await refreshProjectList();
    if (uiState.projectPath) await loadPageState(uiState.projectPath, uiState.pageIndex, true);
  };
  tb.appendChild(btnRefresh);

  const sep1 = document.createElement('span');
  sep1.className = 'sep';
  tb.appendChild(sep1);

  // Page nav
  const btnPrev = document.createElement('button');
  btnPrev.className = 'btn';
  btnPrev.textContent = '◀';
  btnPrev.disabled = !uiState.page || uiState.pageIndex <= 0;
  btnPrev.onclick = () => loadPageState(uiState.projectPath, uiState.pageIndex - 1);

  const pageInd = document.createElement('span');
  pageInd.style.cssText = 'font-size:11.5px;color:var(--fg-2);padding:0 3px;white-space:nowrap;';
  pageInd.textContent = uiState.pageCount ? `${uiState.pageIndex + 1} / ${uiState.pageCount}` : '0 / 0';

  const btnNext = document.createElement('button');
  btnNext.className = 'btn';
  btnNext.textContent = '▶';
  btnNext.disabled = !uiState.page || uiState.pageIndex >= uiState.pageCount - 1;
  btnNext.onclick = () => loadPageState(uiState.projectPath, uiState.pageIndex + 1);
  tb.append(btnPrev, pageInd, btnNext);

  const sep2 = document.createElement('span');
  sep2.className = 'sep';
  tb.appendChild(sep2);

  // Quick Add
  for (const [label, kind] of [['+ Text', 'text'], ['+ Card', 'shape'], ['+ HL', 'highlight']]) {
    const b = document.createElement('button');
    b.className = 'btn';
    b.textContent = label;
    b.disabled = !uiState.page;
    b.onclick = () => quickAddLayer(kind);
    tb.appendChild(b);
  }

  const btnGrid = document.createElement('button');
  btnGrid.className = `btn${uiState.showGrid ? ' active' : ''}`;
  btnGrid.textContent = 'Grid';
  btnGrid.disabled = !uiState.page;
  btnGrid.onclick = () => {
    uiState.showGrid = !uiState.showGrid;
    renderTopbar();
    renderStage();
  };
  tb.appendChild(btnGrid);

  // Zoom controls
  const btnZOut = document.createElement('button');
  btnZOut.className = 'btn';
  btnZOut.textContent = '−';
  btnZOut.disabled = !uiState.page;
  btnZOut.onclick = () => {
    uiState.autoFit = false;
    uiState.zoom = Math.max(0.25, Math.round((uiState.zoom - 0.1) * 100) / 100);
    renderTopbar();
    renderStage();
  };

  const btnFit = document.createElement('button');
  btnFit.className = 'btn';
  btnFit.textContent = `${Math.round(uiState.zoom * 100)}%`;
  btnFit.title = 'Fit to view';
  btnFit.disabled = !uiState.page;
  btnFit.onclick = () => {
    uiState.autoFit = true;
    computeFitZoom();
    renderTopbar();
    renderStage();
  };

  const btnZIn = document.createElement('button');
  btnZIn.className = 'btn';
  btnZIn.textContent = '+';
  btnZIn.disabled = !uiState.page;
  btnZIn.onclick = () => {
    uiState.autoFit = false;
    uiState.zoom = Math.min(2.5, Math.round((uiState.zoom + 0.1) * 100) / 100);
    renderTopbar();
    renderStage();
  };
  tb.append(btnZOut, btnFit, btnZIn);

  const sp = document.createElement('span');
  sp.className = 'spacer';
  tb.appendChild(sp);

  // Export & panel toggle
  const btnPdf = document.createElement('button');
  btnPdf.className = 'btn primary';
  btnPdf.textContent = 'Export PDF';
  btnPdf.disabled = !uiState.projectPath;
  btnPdf.onclick = () => triggerExport('pdf');

  const btnJpg = document.createElement('button');
  btnJpg.className = 'btn';
  btnJpg.textContent = 'JPG';
  btnJpg.disabled = !uiState.projectPath;
  btnJpg.onclick = () => triggerExport('jpg');

  const btnInspector = document.createElement('button');
  btnInspector.className = `btn${uiState.sidebarOpen ? ' active' : ''}`;
  btnInspector.textContent = 'Inspector';
  btnInspector.onclick = () => {
    uiState.sidebarOpen = !uiState.sidebarOpen;
    renderTopbar();
    renderSidebar();
    if (uiState.autoFit) {
      computeFitZoom();
      renderStage();
    }
  };
  tb.append(btnPdf, btnJpg, btnInspector);
}

function renderApp() {
  const root = document.getElementById('studio-root');
  if (!root) return;
  if (!document.getElementById('studio-topbar')) {
    root.innerHTML = `
      <div id="studio-topbar" class="topbar"></div>
      <div class="workspace">
        <div id="studio-viewport" class="viewport"></div>
        <aside id="studio-sidebar" class="sidebar"></aside>
      </div>
      <div class="statusbar">
        <span id="status-msg" class="status-toast">Ready</span>
        <span class="spacer"></span>
        <span>Drag to move · Handles to resize · Double-click text/shapes to edit</span>
      </div>
    `;
  }
  renderTopbar();
  renderStage();
  renderSidebar();
}

function applyThemeContext(ctx) {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
}

async function handleToolPayload(payload) {
  if (!payload || typeof payload !== 'object') return;
  if (Array.isArray(payload.availableProjects)) {
    uiState.availableProjects = payload.availableProjects;
  }
  if (payload.projectPath) {
    uiState.autoFit = true;
    await loadPageState(payload.projectPath, payload.pageIndex ?? 0, true);
  } else {
    await refreshProjectList();
    if (uiState.availableProjects.length > 0) {
      await loadPageState(uiState.availableProjects[0], 0);
    } else {
      renderApp();
    }
  }
}

// Register all handlers BEFORE connect() per MCP Apps spec
app.ontoolinput = ({ arguments: args }) => {
  renderApp();
  if (args?.project_path) {
    setStatus(`Opening ${args.project_path}...`);
  }
};

app.ontoolresult = (result) => {
  const parsed = parseToolJson(result);
  handleToolPayload(parsed);
};

app.ontoolcancelled = () => {
  setStatus('Operation cancelled', true);
};

app.onhostcontextchanged = (ctx) => {
  applyThemeContext(ctx);
};

window.addEventListener('resize', () => {
  if (uiState.autoFit && uiState.page) {
    computeFitZoom();
    renderTopbar();
    renderStage();
  }
});

renderApp();

(async () => {
  try {
    await app.connect();
    uiState.capabilities = app.getHostCapabilities() || {};
    applyThemeContext(app.getHostContext());
    renderSidebar();
  } catch (err) {
    setStatus(`MCP App connect error: ${err?.message || err}`, true);
  }
})();
