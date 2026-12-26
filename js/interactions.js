/**
 * Canvas Stage Interactions:
 *  - Drag to move single layer, multi-selected layers, or whole Groups with smart snap guides
 *  - Live connector following (arrows stretch/rotate automatically when connected shapes move/resize/rotate!)
 *  - 8-handle resize & rotation with 15° Shift snap
 *  - Inline double-click text editing (supports top/middle/bottom vertical alignment & Thai IME)
 *  - All 9 Shapes + Highlight drag-to-draw
 *  - Smart Lines & Arrows drawing with magnetic anchor-port snapping + draggable endpoints
 *  - Smooth Freehand / Signature drawing tool
 */

import {
  state,
  SHAPE_TYPES,
  LINE_TYPES,
  getSelectedPage,
  getSelectedLayers,
  getEffectivePageSize,
  getLayerAnchorPoint,
  syncConnectorBounds,
  syncConnectedLines,
  selectLayer,
  selectMultipleLayers,
  addLayer,
  updateLayer,
  setActiveTool,
  pushHistory,
  notify,
} from './state.js';
import {
  applyLayerNodeStyle,
  updateConnectorNodeSvg,
  syncGeometryInputsLive,
  buildSmoothSvgPath,
  renderStage,
} from './renderer.js';
import {
  buildShapeSvgElement,
  getShapePolygonPoints,
  computeConnectorGeometry,
  getArrowheadPoints,
} from './shapes.js';

const SNAP_TOLERANCE_PT = 6;
const ANCHOR_SNAP_RADIUS_PT = 18;
const ANCHOR_NAMES = ['top', 'right', 'bottom', 'left'];

function getPageCoordsFromPointer(e, stageEl) {
  const rect = stageEl.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) / state.zoom,
    y: (e.clientY - rect.top) / state.zoom,
  };
}

/* ==================== Element-to-Element Smart Alignment Guides ==================== */

function clearSmartGuides() {
  const svg = document.getElementById('smart-guides-svg');
  if (!svg) return;
  svg.classList.add('hidden');
  svg.innerHTML = '';
}

function renderSmartGuides(page, guides, spacingGuides = []) {
  const svg = document.getElementById('smart-guides-svg');
  if (!svg) return;
  if ((!guides || !guides.length) && (!spacingGuides || !spacingGuides.length)) {
    clearSmartGuides();
    return;
  }

  const { width: pageW, height: pageH } = getEffectivePageSize(page);
  svg.classList.remove('hidden');
  svg.setAttribute('viewBox', `0 0 ${pageW} ${pageH}`);
  svg.innerHTML = '';

  const z = Math.max(0.4, state.zoom);
  const strokeW = Math.max(0.8, 1.2 / z);

  // 1. Render Edge / Center alignment lines
  for (const g of guides || []) {
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    if (g.axis === 'v') {
      line.setAttribute('x1', String(g.pos));
      line.setAttribute('x2', String(g.pos));
      line.setAttribute('y1', String(g.from));
      line.setAttribute('y2', String(g.to));
    } else {
      line.setAttribute('y1', String(g.pos));
      line.setAttribute('y2', String(g.pos));
      line.setAttribute('x1', String(g.from));
      line.setAttribute('x2', String(g.to));
    }
    line.setAttribute('stroke', g.isPage ? '#06b6d4' : '#f43f5e');
    line.setAttribute('stroke-width', String(strokeW));
    if (g.isCenter || g.isPage) {
      line.setAttribute('stroke-dasharray', `${4 / z} ${3 / z}`);
    }
    svg.appendChild(line);

    if (!g.isPage) {
      const r = Math.max(1.8, 2.6 / z);
      const pts =
        g.axis === 'v'
          ? [[g.pos, g.from], [g.pos, g.to]]
          : [[g.from, g.pos], [g.to, g.pos]];
      for (const [cx, cy] of pts) {
        const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        dot.setAttribute('cx', String(cx));
        dot.setAttribute('cy', String(cy));
        dot.setAttribute('r', String(r));
        dot.setAttribute('fill', '#f43f5e');
        svg.appendChild(dot);
      }
    }
  }

  // 2. Render Spacing / Distance I-beam indicators & numeric pills
  const capHalf = 5 / z;
  const fontSize = 10 / z;
  const pillH = 15 / z;
  const pillPadX = 4.5 / z;

  for (const sp of spacingGuides || []) {
    const gap = Math.abs(sp.to - sp.from);
    if (gap < 1) continue;
    const color = sp.isEqual ? '#f43f5e' : '#0ea5e9';
    const grp = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    grp.setAttribute('class', sp.isEqual ? 'spacing-guide equal' : 'spacing-guide neighbor');

    // Highlighted gap band (subtle translucent fill when equal spacing snaps!)
    if (sp.isEqual && sp.bandFrom != null && sp.bandTo != null) {
      const band = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      if (sp.axis === 'v') {
        band.setAttribute('x', String(sp.bandFrom));
        band.setAttribute('y', String(Math.min(sp.from, sp.to)));
        band.setAttribute('width', String(Math.max(2, sp.bandTo - sp.bandFrom)));
        band.setAttribute('height', String(gap));
      } else {
        band.setAttribute('x', String(Math.min(sp.from, sp.to)));
        band.setAttribute('y', String(sp.bandFrom));
        band.setAttribute('width', String(gap));
        band.setAttribute('height', String(Math.max(2, sp.bandTo - sp.bandFrom)));
      }
      band.setAttribute('fill', color);
      band.setAttribute('fill-opacity', '0.13');
      grp.appendChild(band);
    }

    // Main I-beam stem + 2 end-caps
    const addLine = (x1, y1, x2, y2) => {
      const el = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      el.setAttribute('x1', String(x1));
      el.setAttribute('y1', String(y1));
      el.setAttribute('x2', String(x2));
      el.setAttribute('y2', String(y2));
      el.setAttribute('stroke', color);
      el.setAttribute('stroke-width', String(strokeW * 1.15));
      grp.appendChild(el);
    };

    const mid = (sp.from + sp.to) / 2;
    let labelCx, labelCy;

    if (sp.axis === 'v') {
      addLine(sp.cross, sp.from, sp.cross, sp.to);
      addLine(sp.cross - capHalf, sp.from, sp.cross + capHalf, sp.from);
      addLine(sp.cross - capHalf, sp.to, sp.cross + capHalf, sp.to);
      labelCx = sp.cross + 16 / z;
      labelCy = mid;
    } else {
      addLine(sp.from, sp.cross, sp.to, sp.cross);
      addLine(sp.from, sp.cross - capHalf, sp.from, sp.cross + capHalf);
      addLine(sp.to, sp.cross - capHalf, sp.to, sp.cross + capHalf);
      labelCx = mid;
      labelCy = sp.cross - 13 / z;
    }

    // Rounded badge pill with distance in pt
    const textStr = `${Math.round(gap)}`;
    const pillW = Math.max(18 / z, textStr.length * (6.2 / z) + pillPadX * 2);

    const pill = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    pill.setAttribute('x', String(labelCx - pillW / 2));
    pill.setAttribute('y', String(labelCy - pillH / 2));
    pill.setAttribute('width', String(pillW));
    pill.setAttribute('height', String(pillH));
    pill.setAttribute('rx', String(3.5 / z));
    pill.setAttribute('fill', color);
    grp.appendChild(pill);

    const txt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    txt.setAttribute('x', String(labelCx));
    txt.setAttribute('y', String(labelCy));
    txt.setAttribute('fill', '#ffffff');
    txt.setAttribute('font-size', String(fontSize));
    txt.setAttribute('font-weight', '700');
    txt.setAttribute('font-family', 'Inter, system-ui, sans-serif');
    txt.setAttribute('text-anchor', 'middle');
    txt.setAttribute('dominant-baseline', 'central');
    txt.textContent = textStr;
    grp.appendChild(txt);

    svg.appendChild(grp);
  }
}

function collectSnapTargets(page, excludeIdSet) {
  const { width: pageW, height: pageH } = getEffectivePageSize(page);
  const vTargets = [
    { pos: 0, from: 0, to: pageH, isPage: true, isCenter: false },
    { pos: pageW / 2, from: 0, to: pageH, isPage: true, isCenter: true },
    { pos: pageW, from: 0, to: pageH, isPage: true, isCenter: false },
  ];
  const hTargets = [
    { pos: 0, from: 0, to: pageW, isPage: true, isCenter: false },
    { pos: pageH / 2, from: 0, to: pageW, isPage: true, isCenter: true },
    { pos: pageH, from: 0, to: pageW, isPage: true, isCenter: false },
  ];

  for (const l of page.layers) {
    if (excludeIdSet.has(l.id) || l.visible === false || l.type === 'line') continue;
    const left = l.x;
    const right = l.x + l.width;
    const cx = l.x + l.width / 2;
    const top = l.y;
    const bottom = l.y + l.height;
    const cy = l.y + l.height / 2;

    vTargets.push(
      { pos: left, from: top, to: bottom, isPage: false, isCenter: false },
      { pos: cx, from: top, to: bottom, isPage: false, isCenter: true },
      { pos: right, from: top, to: bottom, isPage: false, isCenter: false }
    );
    hTargets.push(
      { pos: top, from: left, to: right, isPage: false, isCenter: false },
      { pos: cy, from: left, to: right, isPage: false, isCenter: true },
      { pos: bottom, from: left, to: right, isPage: false, isCenter: false }
    );
  }
  return { vTargets, hTargets };
}

/**
 * Detect equal-spacing snaps (3+ elements) AND immediate nearest-neighbor distance readouts (2+ elements).
 */
function computeSpacingSuggestions(page, box, excludeIdSet, tol) {
  const others = page.layers.filter(
    (l) => !excludeIdSet.has(l.id) && l.visible !== false && l.type !== 'line'
  );
  if (!others.length) {
    return { spacingDx: null, spacingDy: null, distX: Infinity, distY: Infinity, getGuides: () => [] };
  }

  const boxW = box.right - box.left;
  const boxH = box.bottom - box.top;

  // --- Vertical spacing candidates (elements sharing horizontal band with moving box) ---
  const vPeers = others
    .filter((l) => l.x < box.right + 48 && l.x + l.width > box.left - 48)
    .sort((a, b) => a.y - b.y);

  let bestDy = null;
  let bestDistY = tol;
  let matchedVSpacings = [];

  for (let i = 0; i < vPeers.length; i++) {
    const A = vPeers[i];
    const aBot = A.y + A.height;
    for (let j = i + 1; j < vPeers.length; j++) {
      const B = vPeers[j];
      const gapAB = B.y - aBot;
      if (gapAB < 0) continue;

      // Only pair A & B if they are adjacent in the vertical stack (no peer strictly between them)
      const hasBetween = vPeers.some((C, k) => k > i && k < j && C.y >= aBot - 1 && C.y + C.height <= B.y + 1);
      if (hasBetween) continue;

      const bBot = B.y + B.height;
      const bandFrom = Math.max(Math.min(A.x, B.x, box.left), Math.min(A.x + A.width, B.x + B.width, box.right) - Math.min(A.width, B.width, boxW));
      const bandTo = Math.min(Math.max(A.x + A.width, B.x + B.width, box.right), bandFrom + Math.min(A.width, B.width, boxW));

      // Candidate 1: Moving box BELOW B with gap == gapAB
      const targetTopBelow = bBot + gapAB;
      const dBelow = Math.abs(targetTopBelow - box.top);
      if (dBelow < bestDistY) {
        bestDistY = dBelow;
        bestDy = targetTopBelow - box.top;
        matchedVSpacings = [
          { from: aBot, to: B.y, peerA: A, peerB: B },
          { from: bBot, to: targetTopBelow, peerA: B, peerB: null },
        ];
      }

      // Candidate 2: Moving box ABOVE A with gap == gapAB
      const targetTopAbove = A.y - gapAB - boxH;
      const dAbove = Math.abs(targetTopAbove - box.top);
      if (dAbove < bestDistY) {
        bestDistY = dAbove;
        bestDy = targetTopAbove - box.top;
        matchedVSpacings = [
          { from: targetTopAbove + boxH, to: A.y, peerA: null, peerB: A },
          { from: aBot, to: B.y, peerA: A, peerB: B },
        ];
      }

      // Candidate 3: Moving box CENTERED BETWEEN A and B
      if (gapAB >= boxH + 2) {
        const eqGap = (gapAB - boxH) / 2;
        const targetTopMid = aBot + eqGap;
        const dMid = Math.abs(targetTopMid - box.top);
        if (dMid < bestDistY) {
          bestDistY = dMid;
          bestDy = targetTopMid - box.top;
          matchedVSpacings = [
            { from: aBot, to: targetTopMid, peerA: A, peerB: null },
            { from: targetTopMid + boxH, to: B.y, peerA: null, peerB: B },
          ];
        }
      }
    }
  }

  // --- Horizontal spacing candidates (elements sharing vertical band with moving box) ---
  const hPeers = others
    .filter((l) => l.y < box.bottom + 48 && l.y + l.height > box.top - 48)
    .sort((a, b) => a.x - b.x);

  let bestDx = null;
  let bestDistX = tol;
  let matchedHSpacings = [];

  for (let i = 0; i < hPeers.length; i++) {
    const A = hPeers[i];
    const aRight = A.x + A.width;
    for (let j = i + 1; j < hPeers.length; j++) {
      const B = hPeers[j];
      const gapAB = B.x - aRight;
      if (gapAB < 0) continue;

      const hasBetween = hPeers.some((C, k) => k > i && k < j && C.x >= aRight - 1 && C.x + C.width <= B.x + 1);
      if (hasBetween) continue;

      const bRight = B.x + B.width;

      // Candidate 1: Moving box RIGHT of B with gap == gapAB
      const targetLeftRight = bRight + gapAB;
      const dRight = Math.abs(targetLeftRight - box.left);
      if (dRight < bestDistX) {
        bestDistX = dRight;
        bestDx = targetLeftRight - box.left;
        matchedHSpacings = [
          { from: aRight, to: B.x, peerA: A, peerB: B },
          { from: bRight, to: targetLeftRight, peerA: B, peerB: null },
        ];
      }

      // Candidate 2: Moving box LEFT of A with gap == gapAB
      const targetLeftLeft = A.x - gapAB - boxW;
      const dLeft = Math.abs(targetLeftLeft - box.left);
      if (dLeft < bestDistX) {
        bestDistX = dLeft;
        bestDx = targetLeftLeft - box.left;
        matchedHSpacings = [
          { from: targetLeftLeft + boxW, to: A.x, peerA: null, peerB: A },
          { from: aRight, to: B.x, peerA: A, peerB: B },
        ];
      }

      // Candidate 3: Moving box CENTERED BETWEEN A and B
      if (gapAB >= boxW + 2) {
        const eqGap = (gapAB - boxW) / 2;
        const targetLeftMid = aRight + eqGap;
        const dMid = Math.abs(targetLeftMid - box.left);
        if (dMid < bestDistX) {
          bestDistX = dMid;
          bestDx = targetLeftMid - box.left;
          matchedHSpacings = [
            { from: aRight, to: targetLeftMid, peerA: A, peerB: null },
            { from: targetLeftMid + boxW, to: B.x, peerA: null, peerB: B },
          ];
        }
      }
    }
  }

  // Build final visual spacing guides after final snappedBox position is known
  const getGuides = (snappedBox, usedSpacingX, usedSpacingY) => {
    const out = [];
    const sCx = (snappedBox.left + snappedBox.right) / 2;
    const sCy = (snappedBox.top + snappedBox.bottom) / 2;

    if (usedSpacingY && matchedVSpacings.length) {
      for (const m of matchedVSpacings) {
        const lA = m.peerA ? { l: m.peerA.x, r: m.peerA.x + m.peerA.width } : { l: snappedBox.left, r: snappedBox.right };
        const lB = m.peerB ? { l: m.peerB.x, r: m.peerB.x + m.peerB.width } : { l: snappedBox.left, r: snappedBox.right };
        const ovL = Math.max(lA.l, lB.l);
        const ovR = Math.min(lA.r, lB.r);
        const cross = ovR > ovL ? (ovL + ovR) / 2 : sCx;
        out.push({
          axis: 'v',
          from: m.from,
          to: m.to,
          cross,
          bandFrom: ovR > ovL ? ovL : null,
          bandTo: ovR > ovL ? ovR : null,
          isEqual: true,
        });
      }
    } else if (vPeers.length > 0) {
      // Show live nearest-neighbor vertical distance readout (above and/or below) within 180pt
      let nearestAbove = null;
      let nearestBelow = null;
      for (const p of vPeers) {
        if (p.x >= snappedBox.right || p.x + p.width <= snappedBox.left) continue;
        const gAbove = snappedBox.top - (p.y + p.height);
        if (gAbove >= 1 && gAbove <= 180 && (!nearestAbove || gAbove < nearestAbove.gap)) {
          nearestAbove = { gap: gAbove, peer: p };
        }
        const gBelow = p.y - snappedBox.bottom;
        if (gBelow >= 1 && gBelow <= 180 && (!nearestBelow || gBelow < nearestBelow.gap)) {
          nearestBelow = { gap: gBelow, peer: p };
        }
      }
      if (nearestAbove) {
        const p = nearestAbove.peer;
        const ovL = Math.max(p.x, snappedBox.left);
        const ovR = Math.min(p.x + p.width, snappedBox.right);
        out.push({ axis: 'v', from: p.y + p.height, to: snappedBox.top, cross: (ovL + ovR) / 2, isEqual: false });
      }
      if (nearestBelow) {
        const p = nearestBelow.peer;
        const ovL = Math.max(p.x, snappedBox.left);
        const ovR = Math.min(p.x + p.width, snappedBox.right);
        out.push({ axis: 'v', from: snappedBox.bottom, to: p.y, cross: (ovL + ovR) / 2, isEqual: false });
      }
    }

    if (usedSpacingX && matchedHSpacings.length) {
      for (const m of matchedHSpacings) {
        const lA = m.peerA ? { t: m.peerA.y, b: m.peerA.y + m.peerA.height } : { t: snappedBox.top, b: snappedBox.bottom };
        const lB = m.peerB ? { t: m.peerB.y, b: m.peerB.y + m.peerB.height } : { t: snappedBox.top, b: snappedBox.bottom };
        const ovT = Math.max(lA.t, lB.t);
        const ovB = Math.min(lA.b, lB.b);
        const cross = ovB > ovT ? (ovT + ovB) / 2 : sCy;
        out.push({
          axis: 'h',
          from: m.from,
          to: m.to,
          cross,
          bandFrom: ovB > ovT ? ovT : null,
          bandTo: ovB > ovT ? ovB : null,
          isEqual: true,
        });
      }
    } else if (hPeers.length > 0) {
      let nearestLeft = null;
      let nearestRight = null;
      for (const p of hPeers) {
        if (p.y >= snappedBox.bottom || p.y + p.height <= snappedBox.top) continue;
        const gLeft = snappedBox.left - (p.x + p.width);
        if (gLeft >= 1 && gLeft <= 180 && (!nearestLeft || gLeft < nearestLeft.gap)) {
          nearestLeft = { gap: gLeft, peer: p };
        }
        const gRight = p.x - snappedBox.right;
        if (gRight >= 1 && gRight <= 180 && (!nearestRight || gRight < nearestRight.gap)) {
          nearestRight = { gap: gRight, peer: p };
        }
      }
      if (nearestLeft) {
        const p = nearestLeft.peer;
        const ovT = Math.max(p.y, snappedBox.top);
        const ovB = Math.min(p.y + p.height, snappedBox.bottom);
        out.push({ axis: 'h', from: p.x + p.width, to: snappedBox.left, cross: (ovT + ovB) / 2, isEqual: false });
      }
      if (nearestRight) {
        const p = nearestRight.peer;
        const ovT = Math.max(p.y, snappedBox.top);
        const ovB = Math.min(p.y + p.height, snappedBox.bottom);
        out.push({ axis: 'h', from: snappedBox.right, to: p.x, cross: (ovT + ovB) / 2, isEqual: false });
      }
    }

    return out;
  };

  return { spacingDx: bestDx, spacingDy: bestDy, distX: bestDistX, distY: bestDistY, getGuides };
}

/**
 * Compute snapped delta (dxAdj, dyAdj), alignment guides, AND spacing/distance guides for a moving box.
 */
function computeSmartSnapForBox(page, box, excludeIdSet) {
  const { vTargets, hTargets } = collectSnapTargets(page, excludeIdSet);
  const tol = SNAP_TOLERANCE_PT / Math.max(0.5, Math.min(state.zoom, 1.5));

  const boxXs = [box.left, (box.left + box.right) / 2, box.right];
  const boxYs = [box.top, (box.top + box.bottom) / 2, box.bottom];

  let bestDx = null;
  let bestDistX = tol;
  for (const bx of boxXs) {
    for (const t of vTargets) {
      const d = Math.abs(t.pos - bx);
      if (d < bestDistX) {
        bestDistX = d;
        bestDx = t.pos - bx;
      }
    }
  }

  let bestDy = null;
  let bestDistY = tol;
  for (const by of boxYs) {
    for (const t of hTargets) {
      const d = Math.abs(t.pos - by);
      if (d < bestDistY) {
        bestDistY = d;
        bestDy = t.pos - by;
      }
    }
  }

  // Merge with Equal-Spacing suggestions (if equal-spacing snap is closer or edge snap didn't match)
  const sp = computeSpacingSuggestions(page, box, excludeIdSet, tol);
  let usedSpacingX = false;
  let usedSpacingY = false;

  if (sp.spacingDx !== null && (bestDx === null || sp.distX < bestDistX)) {
    bestDx = sp.spacingDx;
    usedSpacingX = true;
  } else if (sp.spacingDx !== null && bestDx !== null && Math.abs(sp.spacingDx - bestDx) < 0.8) {
    usedSpacingX = true;
  }

  if (sp.spacingDy !== null && (bestDy === null || sp.distY < bestDistY)) {
    bestDy = sp.spacingDy;
    usedSpacingY = true;
  } else if (sp.spacingDy !== null && bestDy !== null && Math.abs(sp.spacingDy - bestDy) < 0.8) {
    usedSpacingY = true;
  }

  const adjX = bestDx !== null ? bestDx : 0;
  const adjY = bestDy !== null ? bestDy : 0;
  const snappedBox = {
    left: box.left + adjX,
    right: box.right + adjX,
    top: box.top + adjY,
    bottom: box.bottom + adjY,
  };
  const finalXs = [snappedBox.left, (snappedBox.left + snappedBox.right) / 2, snappedBox.right];
  const finalYs = [snappedBox.top, (snappedBox.top + snappedBox.bottom) / 2, snappedBox.bottom];

  const guides = [];
  const seenV = new Set();
  for (const bx of finalXs) {
    for (const t of vTargets) {
      if (Math.abs(t.pos - bx) < 0.5) {
        const key = `${Math.round(t.pos * 2)}:${t.isPage ? 'p' : 'e'}`;
        if (seenV.has(key)) continue;
        seenV.add(key);
        guides.push({
          axis: 'v',
          pos: t.pos,
          from: t.isPage ? t.from : Math.min(t.from, snappedBox.top),
          to: t.isPage ? t.to : Math.max(t.to, snappedBox.bottom),
          isPage: t.isPage,
          isCenter: t.isCenter,
        });
      }
    }
  }

  const seenH = new Set();
  for (const by of finalYs) {
    for (const t of hTargets) {
      if (Math.abs(t.pos - by) < 0.5) {
        const key = `${Math.round(t.pos * 2)}:${t.isPage ? 'p' : 'e'}`;
        if (seenH.has(key)) continue;
        seenH.add(key);
        guides.push({
          axis: 'h',
          pos: t.pos,
          from: t.isPage ? t.from : Math.min(t.from, snappedBox.left),
          to: t.isPage ? t.to : Math.max(t.to, snappedBox.right),
          isPage: t.isPage,
          isCenter: t.isCenter,
        });
      }
    }
  }

  const spacingGuides = sp.getGuides(snappedBox, usedSpacingX, usedSpacingY);
  return { adjX, adjY, guides, spacingGuides };
}

/* ==================== Smart Anchor Ports for Connectors ==================== */

function isConnectableLayer(layer) {
  return (
    layer &&
    layer.visible !== false &&
    layer.type !== 'line' &&
    layer.type !== 'draw' &&
    layer.type !== 'highlight'
  );
}

function findNearestAnchor(page, pt, excludeLayerId = null) {
  let best = null;
  let bestDist = ANCHOR_SNAP_RADIUS_PT;

  for (const layer of page.layers) {
    if (!isConnectableLayer(layer) || layer.id === excludeLayerId) continue;
    for (const anchor of ANCHOR_NAMES) {
      const apt = getLayerAnchorPoint(layer, anchor);
      const dist = Math.hypot(pt.x - apt.x, pt.y - apt.y);
      if (dist <= bestDist) {
        bestDist = dist;
        best = { layerId: layer.id, anchor, x: apt.x, y: apt.y };
      }
    }
  }
  return best;
}

function renderAnchorPortsOverlay(page, snappedBind = null, excludeLayerId = null) {
  const overlay = document.getElementById('anchors-overlay');
  if (!overlay) return;
  if (!page) {
    overlay.classList.add('hidden');
    overlay.innerHTML = '';
    return;
  }

  const zoom = state.zoom;
  overlay.classList.remove('hidden');
  overlay.innerHTML = '';

  for (const layer of page.layers) {
    if (!isConnectableLayer(layer) || layer.id === excludeLayerId) continue;
    for (const anchor of ANCHOR_NAMES) {
      const apt = getLayerAnchorPoint(layer, anchor);
      const dot = document.createElement('div');
      const isSnapped =
        snappedBind &&
        snappedBind.layerId === layer.id &&
        snappedBind.anchor === anchor;
      dot.className = `anchor-port${isSnapped ? ' snapped' : ''}`;
      dot.style.left = `${apt.x * zoom}px`;
      dot.style.top = `${apt.y * zoom}px`;
      overlay.appendChild(dot);
    }
  }
}

function hideAnchorPortsOverlay() {
  const overlay = document.getElementById('anchors-overlay');
  if (!overlay) return;
  overlay.classList.add('hidden');
  overlay.innerHTML = '';
}

function updateAllConnectorNodesLive(stageEl, page) {
  syncConnectedLines(page);
  for (const l of page.layers) {
    if (l.type !== 'line') continue;
    const cNode = stageEl.querySelector(`.stage-layer[data-layer-id="${l.id}"]`);
    if (cNode) {
      updateConnectorNodeSvg(cNode, l, state.zoom);
    }
  }
}

/* ==================== Inline Text Editing ==================== */

export function startInlineTextEdit(layerId) {
  const page = getSelectedPage();
  if (!page) return;
  const layer = page.layers.find((l) => l.id === layerId);
  if (!layer || layer.type !== 'text' || layer.locked) return;

  const node = document.querySelector(`.stage-layer[data-layer-id="${layerId}"]`);
  if (!node) return;
  const innerEl = node.querySelector('.layer-text-inner');
  if (!innerEl) return;

  node.classList.add('editing-text');
  const handles = node.querySelector('.selection-handles');
  if (handles) handles.style.display = 'none';

  innerEl.contentEditable = 'true';
  innerEl.focus();

  const range = document.createRange();
  range.selectNodeContents(innerEl);
  range.collapse(false);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);

  const originalText = layer.text || '';
  let finished = false;

  const finish = (cancel = false) => {
    if (finished) return;
    finished = true;
    innerEl.contentEditable = 'false';
    node.classList.remove('editing-text');
    const newText = cancel ? originalText : innerEl.innerText.replace(/\r\n/g, '\n');
    if (newText !== originalText) {
      updateLayer(page.id, layer.id, { text: newText }, true);
    } else {
      renderStage();
    }
  };

  const onBlur = () => {
    innerEl.removeEventListener('blur', onBlur);
    innerEl.removeEventListener('keydown', onKeyDown);
    finish(false);
  };

  const onKeyDown = (ke) => {
    ke.stopPropagation();
    if (ke.key === 'Escape') {
      innerEl.removeEventListener('blur', onBlur);
      innerEl.removeEventListener('keydown', onKeyDown);
      finish(true);
    }
  };

  innerEl.addEventListener('blur', onBlur);
  innerEl.addEventListener('keydown', onKeyDown);
}

export function startInlineShapeTextEdit(layerId) {
  const page = getSelectedPage();
  if (!page) return;
  const layer = page.layers.find((l) => l.id === layerId);
  if (!layer || !SHAPE_TYPES.includes(layer.type) || layer.locked) return;

  const node = document.querySelector(`.stage-layer[data-layer-id="${layerId}"]`);
  if (!node) return;
  const innerEl = node.querySelector('.shape-label-inner');
  if (!innerEl) return;

  node.classList.add('editing-shape-text');
  const handles = node.querySelector('.selection-handles');
  if (handles) handles.style.display = 'none';

  innerEl.contentEditable = 'true';
  innerEl.focus();

  const range = document.createRange();
  range.selectNodeContents(innerEl);
  range.collapse(false);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);

  const originalLabel = layer.label || '';
  let finished = false;

  const finish = (cancel = false) => {
    if (finished) return;
    finished = true;
    innerEl.contentEditable = 'false';
    node.classList.remove('editing-shape-text');
    const newLabel = cancel ? originalLabel : innerEl.innerText.replace(/\r\n/g, '\n');
    if (newLabel !== originalLabel) {
      updateLayer(page.id, layer.id, { label: newLabel }, true);
    } else {
      renderStage();
    }
  };

  const onBlur = () => {
    innerEl.removeEventListener('blur', onBlur);
    innerEl.removeEventListener('keydown', onKeyDown);
    finish(false);
  };
  const onKeyDown = (ke) => {
    ke.stopPropagation();
    if (ke.key === 'Escape') {
      innerEl.removeEventListener('blur', onBlur);
      innerEl.removeEventListener('keydown', onKeyDown);
      finish(true);
    }
  };

  innerEl.addEventListener('blur', onBlur);
  innerEl.addEventListener('keydown', onKeyDown);
}

/* ==================== Smart Background Color Sampler for Whiteout ==================== */

function sampleSurroundingBgHex(page, x, y, w, h) {
  const baseCanvas = document.getElementById('pdf-base-canvas');
  if (!baseCanvas || baseCanvas.width === 0 || baseCanvas.height === 0) return '#ffffff';
  const { width: pageW, height: pageH } = getEffectivePageSize(page);
  const ctx = baseCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return '#ffffff';

  const sx = baseCanvas.width / Math.max(1, pageW);
  const sy = baseCanvas.height / Math.max(1, pageH);
  const samplePts = [
    [x - 3, y - 3],
    [x + w + 3, y - 3],
    [x - 3, y + h + 3],
    [x + w + 3, y + h + 3],
    [x + w / 2, y - 3],
    [x + w / 2, y + h + 3],
  ];

  let rSum = 0, gSum = 0, bSum = 0, count = 0;
  for (const [px, py] of samplePts) {
    const cx = Math.max(0, Math.min(baseCanvas.width - 1, Math.round(px * sx)));
    const cy = Math.max(0, Math.min(baseCanvas.height - 1, Math.round(py * sy)));
    try {
      const p = ctx.getImageData(cx, cy, 1, 1).data;
      if (p[3] > 200) {
        rSum += p[0];
        gSum += p[1];
        bSum += p[2];
        count += 1;
      }
    } catch (_) { /* ignore */ }
  }
  if (!count) return '#ffffff';
  return (
    '#' +
    [rSum / count, gSum / count, bSum / count]
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
  );
}

/* ==================== Main Stage Pointer Listeners ==================== */

export function initCanvasInteractions() {
  const stage = document.getElementById('page-stage');
  const viewport = document.getElementById('canvas-viewport');
  const previewSvg = document.getElementById('draw-preview-svg');

  // Spacebar Hand Pan state
  let spacePanning = false;
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || e.repeat) return;
    const el = document.activeElement;
    const tag = (el?.tagName || '').toLowerCase();
    if (el?.isContentEditable || tag === 'textarea' || tag === 'select' || (tag === 'input' && !['checkbox', 'radio', 'range', 'color', 'button'].includes((el.type || '').toLowerCase()))) {
      return;
    }
    e.preventDefault();
    spacePanning = true;
    viewport?.classList.add('panning-ready');
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      spacePanning = false;
      viewport?.classList.remove('panning-ready', 'panning-active');
    }
  });
  window.addEventListener('blur', () => {
    spacePanning = false;
    viewport?.classList.remove('panning-ready', 'panning-active');
  });

  viewport?.addEventListener('pointerdown', (e) => {
    if (!spacePanning || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    viewport.classList.add('panning-active');
    const startX = e.clientX;
    const startY = e.clientY;
    const startScrollL = viewport.scrollLeft;
    const startScrollT = viewport.scrollTop;

    const onMove = (me) => {
      viewport.scrollLeft = startScrollL - (me.clientX - startX);
      viewport.scrollTop = startScrollT - (me.clientY - startY);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      viewport.classList.remove('panning-active');
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }, true);

  // Show anchor ports on hover when line/arrow tool is active
  stage.addEventListener('pointermove', (e) => {
    if (e.buttons !== 0) return;
    const page = getSelectedPage();
    if (!page || !LINE_TYPES.includes(state.activeTool)) {
      if (!e.buttons) hideAnchorPortsOverlay();
      return;
    }
    const pt = getPageCoordsFromPointer(e, stage);
    const snap = findNearestAnchor(page, pt);
    renderAnchorPortsOverlay(page, snap);
  });

  stage.addEventListener('pointerleave', (e) => {
    if (e.buttons === 0) {
      hideAnchorPortsOverlay();
    }
  });

  // Double-click text layer OR shape layer to edit inline text
  stage.addEventListener('dblclick', (e) => {
    const layerNode = e.target.closest('.stage-layer');
    if (!layerNode) return;
    const layerId = layerNode.dataset.layerId;
    const page = getSelectedPage();
    const layer = page?.layers.find((l) => l.id === layerId);
    if (!layer || layer.locked) return;
    if (layer.type === 'text') {
      e.stopPropagation();
      selectLayer(layerId, { expandGroup: false });
      startInlineTextEdit(layerId);
    } else if (SHAPE_TYPES.includes(layer.type)) {
      e.stopPropagation();
      selectLayer(layerId, { expandGroup: false });
      startInlineShapeTextEdit(layerId);
    }
  });

  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || spacePanning) return;
    const page = getSelectedPage();
    if (!page) return;

    if (e.target.closest('.stage-layer.editing-text, .stage-layer.editing-shape-text')) {
      return;
    }

    // Release focus from any Properties input/textarea so Ctrl+C / Ctrl+V / Delete work immediately on stage
    if (document.activeElement && document.activeElement !== document.body && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }

    const tool = state.activeTool;

    // 1. Text creation
    if (tool === 'text') {
      e.preventDefault();
      const pt = getPageCoordsFromPointer(e, stage);
      const { width: pageW, height: pageH } = getEffectivePageSize(page);
      const w = 220;
      const h = 54;
      const layer = addLayer(page.id, {
        type: 'text',
        x: Math.max(0, Math.min(pageW - w, pt.x - 10)),
        y: Math.max(0, Math.min(pageH - h, pt.y - 16)),
        width: w,
        height: h,
        text: 'ข้อความใหม่',
        fontFamily: 'Sarabun',
        fontSize: 20,
        fontWeight: '400',
        fontStyle: 'normal',
        color: '#111827',
        bgColor: 'transparent',
        align: 'left',
        vAlign: 'top',
        lineHeight: 1.35,
        padding: 6,
      });
      setActiveTool('select');
      if (layer) {
        setTimeout(() => startInlineTextEdit(layer.id), 30);
      }
      return;
    }

    // 2. All 9 Shapes + Highlight + Smart Whiteout creation
    if (SHAPE_TYPES.includes(tool) || tool === 'highlight' || tool === 'whiteout') {
      e.preventDefault();
      handleShapeDrawGesture(e, stage, previewSvg, page, tool);
      return;
    }

    // 3. Lines & Smart Arrow Connectors creation
    if (LINE_TYPES.includes(tool)) {
      e.preventDefault();
      handleConnectorDrawGesture(e, stage, previewSvg, page, tool);
      return;
    }

    // 4. Freehand / Signature drawing
    if (tool === 'draw') {
      e.preventDefault();
      handleFreehandDrawGesture(e, stage, previewSvg, page);
      return;
    }

    // 5. Select tool: Resize / Rotate / Connector Endpoint handles
    const handleEl = e.target.closest('[data-handle]');
    const layerNode = e.target.closest('.stage-layer');

    if (handleEl && layerNode) {
      e.preventDefault();
      e.stopPropagation();
      const layer = page.layers.find((l) => l.id === layerNode.dataset.layerId);
      if (!layer || layer.locked) return;
      const handle = handleEl.dataset.handle;
      if (handle === 'endpoint-start' || handle === 'endpoint-end') {
        handleEndpointDragGesture(e, stage, layerNode, page, layer, handle === 'endpoint-start');
      } else if (handle === 'rotate') {
        handleRotateGesture(e, stage, layerNode, page, layer);
      } else {
        handleResizeGesture(e, stage, layerNode, page, layer, handle);
      }
      return;
    }

    // 6. Select & Move Layer (supports Ctrl multi-select & Group move!)
    if (layerNode) {
      e.preventDefault();
      const layerId = layerNode.dataset.layerId;
      const layer = page.layers.find((l) => l.id === layerId);
      if (!layer) return;

      const isCtrl = e.ctrlKey || e.metaKey;
      const alreadyInMulti = state.selectedLayerIds.includes(layerId);

      if (isCtrl) {
        selectLayer(layerId, { ctrl: true, expandGroup: false });
        return;
      }

      if (!alreadyInMulti) {
        selectLayer(layerId, { ctrl: false, expandGroup: true });
      } else if (state.selectedLayerId !== layerId) {
        state.selectedLayerId = layerId;
        notify('selection');
      }

      const movingLayers = getSelectedLayers().filter((l) => !l.locked);
      if (movingLayers.length > 0) {
        handleMoveGesture(e, stage, page, layer, movingLayers);
      }
      return;
    }

    // Clicked empty background -> start Marquee Box Selection (or deselect on simple click)
    e.preventDefault();
    handleMarqueeSelectGesture(e, stage, page);
  });
}

/* ==================== Marquee / Box Selection Gesture ==================== */

function handleMarqueeSelectGesture(startEvt, stageEl, page) {
  const marqueeEl = document.getElementById('marquee-box');
  const startPt = getPageCoordsFromPointer(startEvt, stageEl);
  let dragged = false;
  let curPt = startPt;

  const onMove = (e) => {
    curPt = getPageCoordsFromPointer(e, stageEl);
    const dx = curPt.x - startPt.x;
    const dy = curPt.y - startPt.y;
    if (!dragged && Math.hypot(dx, dy) < 4) return;
    dragged = true;

    const x = Math.min(startPt.x, curPt.x);
    const y = Math.min(startPt.y, curPt.y);
    const w = Math.abs(dx);
    const h = Math.abs(dy);
    if (marqueeEl) {
      marqueeEl.classList.remove('hidden');
      marqueeEl.style.left = `${x * state.zoom}px`;
      marqueeEl.style.top = `${y * state.zoom}px`;
      marqueeEl.style.width = `${w * state.zoom}px`;
      marqueeEl.style.height = `${h * state.zoom}px`;
    }
  };

  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    if (marqueeEl) marqueeEl.classList.add('hidden');

    if (!dragged) {
      if (state.selectedLayerId !== null || state.selectedLayerIds.length > 0) {
        selectLayer(null);
      }
      return;
    }

    const left = Math.min(startPt.x, curPt.x);
    const top = Math.min(startPt.y, curPt.y);
    const right = Math.max(startPt.x, curPt.x);
    const bottom = Math.max(startPt.y, curPt.y);

    const hitIds = [];
    for (const l of page.layers) {
      if (l.visible === false) continue;
      const lx1 = l.x;
      const ly1 = l.y;
      const lx2 = l.x + l.width;
      const ly2 = l.y + l.height;
      const intersects = !(lx2 < left || lx1 > right || ly2 < top || ly1 > bottom);
      if (intersects) hitIds.push(l.id);
    }

    if (hitIds.length > 0) {
      selectMultipleLayers(hitIds);
    } else {
      selectLayer(null);
    }
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

/* ==================== Move Gesture (Single, Multi-Select, or Group) ==================== */

function handleMoveGesture(startEvt, stageEl, page, anchorLayer, movingLayers) {
  const startPt = getPageCoordsFromPointer(startEvt, stageEl);
  const movingIdSet = new Set(movingLayers.map((l) => l.id));

  const origPositions = new Map();
  for (const l of movingLayers) {
    if (l.type === 'line') {
      origPositions.set(l.id, { x1: l.x1, y1: l.y1, x2: l.x2, y2: l.y2 });
    } else {
      origPositions.set(l.id, { x: l.x, y: l.y });
    }
  }

  const nonLineMoving = movingLayers.filter((l) => l.type !== 'line');
  let moved = false;

  const onMove = (e) => {
    const curPt = getPageCoordsFromPointer(e, stageEl);
    let dx = curPt.x - startPt.x;
    let dy = curPt.y - startPt.y;

    if (!moved && Math.hypot(dx, dy) < 2) return;
    if (!moved) {
      pushHistory();
      moved = true;
    }

    // Element-to-Element + Page Smart Alignment Guides (hold Alt to temporarily bypass snap)
    if (nonLineMoving.length > 0 && !e.altKey) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const l of nonLineMoving) {
        const orig = origPositions.get(l.id);
        minX = Math.min(minX, orig.x + dx);
        minY = Math.min(minY, orig.y + dy);
        maxX = Math.max(maxX, orig.x + dx + l.width);
        maxY = Math.max(maxY, orig.y + dy + l.height);
      }
      const { adjX, adjY, guides, spacingGuides } = computeSmartSnapForBox(
        page,
        { left: minX, right: maxX, top: minY, bottom: maxY },
        movingIdSet
      );
      dx += adjX;
      dy += adjY;
      renderSmartGuides(page, guides, spacingGuides);
    } else {
      clearSmartGuides();
    }

    // Apply delta to all moving layers
    for (const l of movingLayers) {
      const orig = origPositions.get(l.id);
      const nodeEl = stageEl.querySelector(`.stage-layer[data-layer-id="${l.id}"]`);
      if (l.type === 'line') {
        if (movingLayers.length === 1) {
          l.startBind = null;
          l.endBind = null;
        } else {
          if (l.startBind && !movingIdSet.has(l.startBind.layerId)) l.startBind = null;
          if (l.endBind && !movingIdSet.has(l.endBind.layerId)) l.endBind = null;
        }
        l.x1 = orig.x1 + dx;
        l.y1 = orig.y1 + dy;
        l.x2 = orig.x2 + dx;
        l.y2 = orig.y2 + dy;
        syncConnectorBounds(l);
        if (nodeEl) updateConnectorNodeSvg(nodeEl, l, state.zoom);
      } else {
        l.x = orig.x + dx;
        l.y = orig.y + dy;
        if (nodeEl) applyLayerNodeStyle(nodeEl, l, state.zoom);
      }
    }

    // Live-update any arrows/lines connected to moved shapes!
    updateAllConnectorNodesLive(stageEl, page);
    syncGeometryInputsLive(anchorLayer);
  };

  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    clearSmartGuides();
    if (moved) {
      notify('layer-props');
    }
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

/* ==================== 8-Way Resize Gesture ==================== */

function handleResizeGesture(startEvt, stageEl, nodeEl, page, layer, handle) {
  const startPt = getPageCoordsFromPointer(startEvt, stageEl);
  const orig = { x: layer.x, y: layer.y, w: layer.width, h: layer.height };
  const aspect = orig.w / Math.max(1, orig.h);
  let resized = false;

  const onMove = (e) => {
    const curPt = getPageCoordsFromPointer(e, stageEl);
    const dx = curPt.x - startPt.x;
    const dy = curPt.y - startPt.y;

    if (!resized) {
      pushHistory();
      resized = true;
    }

    let x = orig.x;
    let y = orig.y;
    let w = orig.w;
    let h = orig.h;

    if (handle.includes('e')) w = Math.max(12, orig.w + dx);
    if (handle.includes('s')) h = Math.max(12, orig.h + dy);
    if (handle.includes('w')) {
      w = Math.max(12, orig.w - dx);
      x = orig.x + (orig.w - w);
    }
    if (handle.includes('n')) {
      h = Math.max(12, orig.h - dy);
      y = orig.y + (orig.h - h);
    }

    const lockAspect = e.shiftKey || (layer.type === 'image' && layer.preserveAspect !== false);
    if (lockAspect && handle.length === 2) {
      if (Math.abs(w - orig.w) >= Math.abs(h - orig.h)) {
        const newH = Math.max(12, w / aspect);
        if (handle.includes('n')) y = orig.y + (orig.h - newH);
        h = newH;
      } else {
        const newW = Math.max(12, h * aspect);
        if (handle.includes('w')) x = orig.x + (orig.w - newW);
        w = newW;
      }
    }

    // Smart edge-alignment snapping while resizing (when not locked aspect & Alt not held)
    if (!lockAspect && !e.altKey) {
      const { vTargets, hTargets } = collectSnapTargets(page, new Set([layer.id]));
      const tol = SNAP_TOLERANCE_PT / Math.max(0.5, Math.min(state.zoom, 1.5));
      const guides = [];

      if (handle.includes('e')) {
        const right = x + w;
        const hit = vTargets.find((t) => Math.abs(t.pos - right) < tol);
        if (hit && hit.pos - x >= 12) {
          w = hit.pos - x;
          guides.push({ axis: 'v', pos: hit.pos, from: hit.isPage ? hit.from : Math.min(hit.from, y), to: hit.isPage ? hit.to : Math.max(hit.to, y + h), isPage: hit.isPage, isCenter: hit.isCenter });
        }
      } else if (handle.includes('w')) {
        const hit = vTargets.find((t) => Math.abs(t.pos - x) < tol);
        if (hit && x + w - hit.pos >= 12) {
          w = x + w - hit.pos;
          x = hit.pos;
          guides.push({ axis: 'v', pos: hit.pos, from: hit.isPage ? hit.from : Math.min(hit.from, y), to: hit.isPage ? hit.to : Math.max(hit.to, y + h), isPage: hit.isPage, isCenter: hit.isCenter });
        }
      }

      if (handle.includes('s')) {
        const bottom = y + h;
        const hit = hTargets.find((t) => Math.abs(t.pos - bottom) < tol);
        if (hit && hit.pos - y >= 12) {
          h = hit.pos - y;
          guides.push({ axis: 'h', pos: hit.pos, from: hit.isPage ? hit.from : Math.min(hit.from, x), to: hit.isPage ? hit.to : Math.max(hit.to, x + w), isPage: hit.isPage, isCenter: hit.isCenter });
        }
      } else if (handle.includes('n')) {
        const hit = hTargets.find((t) => Math.abs(t.pos - y) < tol);
        if (hit && y + h - hit.pos >= 12) {
          h = y + h - hit.pos;
          y = hit.pos;
          guides.push({ axis: 'h', pos: hit.pos, from: hit.isPage ? hit.from : Math.min(hit.from, x), to: hit.isPage ? hit.to : Math.max(hit.to, x + w), isPage: hit.isPage, isCenter: hit.isCenter });
        }
      }

      renderSmartGuides(page, guides);
    } else {
      clearSmartGuides();
    }

    layer.x = x;
    layer.y = y;
    layer.width = w;
    layer.height = h;
    applyLayerNodeStyle(nodeEl, layer, state.zoom);

    if (layer.type === 'draw') {
      const svg = nodeEl.querySelector('svg');
      const path = svg?.querySelector('path');
      if (svg && path) {
        svg.setAttribute('viewBox', `0 0 ${Math.max(1, w)} ${Math.max(1, h)}`);
        path.setAttribute('d', buildSmoothSvgPath(layer.points, w, h));
      }
    } else if (SHAPE_TYPES.includes(layer.type) || layer.type === 'highlight') {
      const oldSvg = nodeEl.querySelector('svg.layer-shape-el');
      if (oldSvg) {
        oldSvg.replaceWith(buildShapeSvgElement(layer));
      }
    }

    updateAllConnectorNodesLive(stageEl, page);
    syncGeometryInputsLive(layer);
  };

  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    clearSmartGuides();
    if (resized) {
      notify('layer-props');
    }
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

/* ==================== Rotation Gesture ==================== */

function handleRotateGesture(startEvt, stageEl, nodeEl, page, layer) {
  const rect = stageEl.getBoundingClientRect();
  const centerX = rect.left + (layer.x + layer.width / 2) * state.zoom;
  const centerY = rect.top + (layer.y + layer.height / 2) * state.zoom;
  let rotated = false;

  const onMove = (e) => {
    if (!rotated) {
      pushHistory();
      rotated = true;
    }
    const rad = Math.atan2(e.clientY - centerY, e.clientX - centerX);
    let deg = (rad * 180) / Math.PI + 90;
    if (deg < 0) deg += 360;
    if (e.shiftKey) {
      deg = Math.round(deg / 15) * 15;
    } else {
      deg = Math.round(deg);
    }
    layer.rotation = deg % 360;
    applyLayerNodeStyle(nodeEl, layer, state.zoom);
    updateAllConnectorNodesLive(stageEl, page);
    syncGeometryInputsLive(layer);
  };

  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    if (rotated) {
      notify('layer-props');
    }
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

/* ==================== Smart Connector Draw & Endpoint Drag ==================== */

function renderConnectorPreviewSvg(previewSvg, page, x1, y1, x2, y2, tool, startBind = null, endBind = null) {
  const { width: pageW, height: pageH } = getEffectivePageSize(page);
  previewSvg.classList.remove('hidden');
  previewSvg.setAttribute('viewBox', `0 0 ${pageW} ${pageH}`);
  previewSvg.innerHTML = '';

  const color = '#4f46e5';
  const sw = 2.5;
  const len = Math.hypot(x2 - x1, y2 - y1);
  const route = tool === 'elbowArrow' ? 'elbow' : tool === 'curvedArrow' ? 'curved' : 'straight';
  const hasEndArrow = tool !== 'line';
  const hasStartArrow = tool === 'doubleArrow';

  const geom = computeConnectorGeometry(x1, y1, x2, y2, {
    route,
    startBind,
    endBind,
    strokeWidth: sw,
    arrowStart: hasStartArrow ? 'arrow' : 'none',
    arrowEnd: hasEndArrow ? 'arrow' : 'none',
  });

  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', geom.d);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', color);
  path.setAttribute('stroke-width', String(sw));
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  previewSvg.appendChild(path);

  if (hasEndArrow && len > 4) {
    const pts = getArrowheadPoints(x2, y2, geom.endAng, sw);
    const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
    poly.setAttribute('points', pts.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' '));
    poly.setAttribute('fill', color);
    previewSvg.appendChild(poly);
  }
  if (hasStartArrow && len > 4) {
    const pts = getArrowheadPoints(x1, y1, geom.startAng, sw);
    const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
    poly.setAttribute('points', pts.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' '));
    poly.setAttribute('fill', color);
    previewSvg.appendChild(poly);
  }
}

function handleConnectorDrawGesture(startEvt, stageEl, previewSvg, page, tool) {
  const rawStart = getPageCoordsFromPointer(startEvt, stageEl);
  const startSnap = findNearestAnchor(page, rawStart);

  const x1 = startSnap ? startSnap.x : rawStart.x;
  const y1 = startSnap ? startSnap.y : rawStart.y;
  const startBind = startSnap ? { layerId: startSnap.layerId, anchor: startSnap.anchor } : null;

  let x2 = x1;
  let y2 = y1;
  let endBind = null;

  renderAnchorPortsOverlay(page, startBind);
  renderConnectorPreviewSvg(previewSvg, page, x1, y1, x2, y2, tool, startBind, null);

  const onMove = (e) => {
    const pt = getPageCoordsFromPointer(e, stageEl);
    const endSnap = findNearestAnchor(page, pt, startBind?.layerId || null);

    if (endSnap) {
      x2 = endSnap.x;
      y2 = endSnap.y;
      endBind = { layerId: endSnap.layerId, anchor: endSnap.anchor };
      renderAnchorPortsOverlay(page, endBind);
    } else {
      endBind = null;
      x2 = pt.x;
      y2 = pt.y;
      if (e.shiftKey) {
        const ang = Math.atan2(y2 - y1, x2 - x1);
        const len = Math.hypot(x2 - x1, y2 - y1);
        const snappedAng = Math.round(ang / (Math.PI / 12)) * (Math.PI / 12);
        x2 = x1 + Math.cos(snappedAng) * len;
        y2 = y1 + Math.sin(snappedAng) * len;
      }
      renderAnchorPortsOverlay(page, null);
    }

    renderConnectorPreviewSvg(previewSvg, page, x1, y1, x2, y2, tool, startBind, endBind);
  };

  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    previewSvg.classList.add('hidden');
    previewSvg.innerHTML = '';
    hideAnchorPortsOverlay();

    if (Math.hypot(x2 - x1, y2 - y1) < 8) {
      x2 = x1 + 140;
      y2 = tool === 'elbowArrow' || tool === 'curvedArrow' ? y1 + 60 : y1;
      endBind = null;
    }

    const route = tool === 'elbowArrow' ? 'elbow' : tool === 'curvedArrow' ? 'curved' : 'straight';
    addLayer(page.id, {
      type: 'line',
      route,
      x1,
      y1,
      x2,
      y2,
      startBind,
      endBind,
      arrowStart: tool === 'doubleArrow' ? 'arrow' : 'none',
      arrowEnd: tool === 'line' ? 'none' : 'arrow',
      stroke: '#1e293b',
      strokeWidth: 2.5,
      dash: 'solid',
    });
    setActiveTool('select');
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

function handleEndpointDragGesture(startEvt, stageEl, nodeEl, page, layer, isStart) {
  let dragged = false;
  const otherBindId = isStart ? layer.endBind?.layerId : layer.startBind?.layerId;
  renderAnchorPortsOverlay(page, isStart ? layer.startBind : layer.endBind, otherBindId);

  const onMove = (e) => {
    if (!dragged) {
      pushHistory();
      dragged = true;
    }
    const pt = getPageCoordsFromPointer(e, stageEl);
    const snap = findNearestAnchor(page, pt, otherBindId);

    let nx = snap ? snap.x : pt.x;
    let ny = snap ? snap.y : pt.y;
    const bind = snap ? { layerId: snap.layerId, anchor: snap.anchor } : null;

    if (!snap && e.shiftKey) {
      const ox = isStart ? layer.x2 : layer.x1;
      const oy = isStart ? layer.y2 : layer.y1;
      const ang = Math.atan2(ny - oy, nx - ox);
      const len = Math.hypot(nx - ox, ny - oy);
      const snappedAng = Math.round(ang / (Math.PI / 12)) * (Math.PI / 12);
      nx = ox + Math.cos(snappedAng) * len;
      ny = oy + Math.sin(snappedAng) * len;
    }

    if (isStart) {
      layer.x1 = nx;
      layer.y1 = ny;
      layer.startBind = bind;
    } else {
      layer.x2 = nx;
      layer.y2 = ny;
      layer.endBind = bind;
    }

    syncConnectorBounds(layer);
    updateConnectorNodeSvg(nodeEl, layer, state.zoom);
    renderAnchorPortsOverlay(page, bind, otherBindId);
  };

  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    hideAnchorPortsOverlay();
    if (dragged) {
      notify('layer-props');
    }
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

/* ==================== All 9 Shapes & Highlight Draw Gesture ==================== */

function handleShapeDrawGesture(startEvt, stageEl, previewSvg, page, tool) {
  const startPt = getPageCoordsFromPointer(startEvt, stageEl);
  const { width: pageW, height: pageH } = getEffectivePageSize(page);

  previewSvg.classList.remove('hidden');
  previewSvg.setAttribute('viewBox', `0 0 ${pageW} ${pageH}`);
  previewSvg.innerHTML = '';

  const isHighlight = tool === 'highlight';
  const isWhiteout = tool === 'whiteout';
  const defaultStyle = isHighlight
    ? { fill: '#fde047', stroke: 'transparent', strokeWidth: 0, opacity: 0.45, borderRadius: 3 }
    : isWhiteout
      ? { fill: '#ffffff', stroke: '#94a3b8', strokeWidth: 1, opacity: 0.85, borderRadius: 0 }
      : {
          fill: '#eef2ff',
          stroke: '#4f46e5',
          strokeWidth: 2,
          opacity: 1,
          borderRadius: tool === 'roundedRect' ? 14 : 0,
        };

  const tag = tool === 'ellipse' ? 'ellipse' : tool === 'rect' || tool === 'roundedRect' || isHighlight || isWhiteout ? 'rect' : 'polygon';
  const previewEl = document.createElementNS('http://www.w3.org/2000/svg', tag);
  previewEl.setAttribute('fill', defaultStyle.fill);
  previewEl.setAttribute('fill-opacity', isHighlight ? '0.45' : '0.3');
  previewEl.setAttribute('stroke', defaultStyle.stroke);
  previewEl.setAttribute('stroke-width', String(defaultStyle.strokeWidth || 1));
  previewSvg.appendChild(previewEl);

  let curX = startPt.x;
  let curY = startPt.y;

  const updatePreview = (x, y, w, h) => {
    if (tool === 'ellipse') {
      previewEl.setAttribute('cx', String(x + w / 2));
      previewEl.setAttribute('cy', String(y + h / 2));
      previewEl.setAttribute('rx', String(w / 2));
      previewEl.setAttribute('ry', String(h / 2));
    } else if (tag === 'rect') {
      previewEl.setAttribute('x', String(x));
      previewEl.setAttribute('y', String(y));
      previewEl.setAttribute('width', String(w));
      previewEl.setAttribute('height', String(h));
      previewEl.setAttribute('rx', String(defaultStyle.borderRadius));
    } else {
      const pts = getShapePolygonPoints(tool, Math.max(2, w), Math.max(2, h), 1);
      if (pts) {
        previewEl.setAttribute(
          'points',
          pts.map(([px, py]) => `${(x + px).toFixed(1)},${(y + py).toFixed(1)}`).join(' ')
        );
      }
    }
  };

  const onMove = (e) => {
    const pt = getPageCoordsFromPointer(e, stageEl);
    curX = pt.x;
    curY = pt.y;
    let w = Math.abs(curX - startPt.x);
    let h = Math.abs(curY - startPt.y);
    if (e.shiftKey) {
      const side = Math.max(w, h);
      w = side;
      h = side;
    }
    const x = curX >= startPt.x ? startPt.x : startPt.x - w;
    const y = curY >= startPt.y ? startPt.y : startPt.y - h;
    updatePreview(x, y, w, h);
  };

  const onUp = (e) => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    previewSvg.classList.add('hidden');
    previewSvg.innerHTML = '';

    let w = Math.abs(curX - startPt.x);
    let h = Math.abs(curY - startPt.y);
    if (e.shiftKey) {
      const side = Math.max(w, h);
      w = side;
      h = side;
    }
    let x = curX >= startPt.x ? startPt.x : startPt.x - w;
    let y = curY >= startPt.y ? startPt.y : startPt.y - h;

    if (w < 8 && h < 8) {
      w = isHighlight || isWhiteout ? 180 : 140;
      h = isHighlight || isWhiteout ? 26 : tool === 'blockArrow' ? 68 : 96;
      x = Math.max(0, Math.min(pageW - w, startPt.x - w / 2));
      y = Math.max(0, Math.min(pageH - h, startPt.y - h / 2));
    }

    if (isWhiteout) {
      const bgHex = sampleSurroundingBgHex(page, x, y, w, h);
      addLayer(page.id, {
        type: 'rect',
        name: 'ปิดทับ (Whiteout)',
        x,
        y,
        width: Math.max(12, w),
        height: Math.max(12, h),
        fill: bgHex,
        stroke: 'transparent',
        strokeWidth: 0,
        opacity: 1,
        borderRadius: 0,
      });
    } else {
      addLayer(page.id, {
        type: tool,
        x,
        y,
        width: Math.max(12, w),
        height: Math.max(12, h),
        fill: isHighlight ? '#fde047' : 'transparent',
        stroke: defaultStyle.stroke,
        strokeWidth: defaultStyle.strokeWidth,
        opacity: defaultStyle.opacity,
        borderRadius: defaultStyle.borderRadius,
      });
    }
    setActiveTool('select');
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

/* ==================== Freehand / Signature Draw Gesture ==================== */

function handleFreehandDrawGesture(startEvt, stageEl, previewSvg, page) {
  const startPt = getPageCoordsFromPointer(startEvt, stageEl);
  const { width: pageW, height: pageH } = getEffectivePageSize(page);
  const rawPoints = [{ x: startPt.x, y: startPt.y }];

  previewSvg.classList.remove('hidden');
  previewSvg.setAttribute('viewBox', `0 0 ${pageW} ${pageH}`);
  previewSvg.innerHTML = '';

  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', state.drawSettings.color);
  path.setAttribute('stroke-width', String(state.drawSettings.strokeWidth));
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  previewSvg.appendChild(path);

  const renderRawPath = () => {
    if (rawPoints.length === 1) {
      path.setAttribute('d', `M ${rawPoints[0].x} ${rawPoints[0].y} l 0.1 0.1`);
      return;
    }
    let d = `M ${rawPoints[0].x.toFixed(1)} ${rawPoints[0].y.toFixed(1)}`;
    for (let i = 1; i < rawPoints.length - 1; i++) {
      const mx = (rawPoints[i].x + rawPoints[i + 1].x) / 2;
      const my = (rawPoints[i].y + rawPoints[i + 1].y) / 2;
      d += ` Q ${rawPoints[i].x.toFixed(1)} ${rawPoints[i].y.toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
    }
    const last = rawPoints[rawPoints.length - 1];
    d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
    path.setAttribute('d', d);
  };
  renderRawPath();

  const onMove = (e) => {
    const pt = getPageCoordsFromPointer(e, stageEl);
    const prev = rawPoints[rawPoints.length - 1];
    if (Math.hypot(pt.x - prev.x, pt.y - prev.y) < 1.5) return;
    rawPoints.push({ x: pt.x, y: pt.y });
    renderRawPath();
  };

  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    previewSvg.classList.add('hidden');
    previewSvg.innerHTML = '';

    if (rawPoints.length < 2) return;

    const pad = Math.max(6, state.drawSettings.strokeWidth * 1.5);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of rawPoints) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }

    const x = minX - pad;
    const y = minY - pad;
    const w = Math.max(16, maxX - minX + pad * 2);
    const h = Math.max(16, maxY - minY + pad * 2);

    const normalized = rawPoints.map((p) => ({
      nx: (p.x - x) / w,
      ny: (p.y - y) / h,
    }));

    addLayer(
      page.id,
      {
        type: 'draw',
        x,
        y,
        width: w,
        height: h,
        points: normalized,
        stroke: state.drawSettings.color,
        strokeWidth: state.drawSettings.strokeWidth,
      },
      true
    );
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}
