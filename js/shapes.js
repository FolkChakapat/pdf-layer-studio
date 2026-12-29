/**
 * Shared vector geometry definitions for all 9 Shapes + Smart Connectors (Straight, 90° Elbow, Curved).
 * Used identically by DOM/SVG stage renderer, drag preview, and high-DPI PDF export canvas.
 */

export const SHAPE_META = {
  rect: { label: 'สี่เหลี่ยม', badge: '▭' },
  roundedRect: { label: 'มุมมน', badge: '▢' },
  ellipse: { label: 'วงกลม', badge: '◯' },
  triangle: { label: 'สามเหลี่ยม', badge: '△' },
  diamond: { label: 'ข้าวหลามตัด', badge: '◇' },
  hexagon: { label: 'หกเหลี่ยม', badge: '⬡' },
  star: { label: 'ดาว', badge: '★' },
  blockArrow: { label: 'ลูกศรทึบ', badge: '⇨' },
  callout: { label: 'คำพูด', badge: '💬' },
  database: { label: 'ฐานข้อมูล', badge: '⛁' },
};

export const LINE_META = {
  line: { label: 'เส้นตรง', badge: '╱' },
  arrow: { label: 'ลูกศร', badge: '↗' },
  doubleArrow: { label: 'ลูกศรสองหัว', badge: '⤢' },
  elbowArrow: { label: 'ลูกศรหักมุม', badge: '↱' },
  curvedArrow: { label: 'ลูกศรโค้ง', badge: '↷' },
};

/**
 * Compute polygon vertices for polygon-based shapes inside box (w, h) inset by half-stroke pad.
 */
export function getShapePolygonPoints(type, w, h, pad = 0) {
  const x0 = pad;
  const y0 = pad;
  const iw = Math.max(2, w - pad * 2);
  const ih = Math.max(2, h - pad * 2);
  const cx = x0 + iw / 2;
  const cy = y0 + ih / 2;

  if (type === 'triangle') {
    return [
      [cx, y0],
      [x0 + iw, y0 + ih],
      [x0, y0 + ih],
    ];
  }
  if (type === 'diamond') {
    return [
      [cx, y0],
      [x0 + iw, cy],
      [cx, y0 + ih],
      [x0, cy],
    ];
  }
  if (type === 'hexagon') {
    const dx = iw * 0.25;
    return [
      [x0 + dx, y0],
      [x0 + iw - dx, y0],
      [x0 + iw, cy],
      [x0 + iw - dx, y0 + ih],
      [x0 + dx, y0 + ih],
      [x0, cy],
    ];
  }
  if (type === 'star') {
    const pts = [];
    const rxOuter = iw / 2;
    const ryOuter = ih / 2;
    const rxInner = rxOuter * 0.4;
    const ryInner = ryOuter * 0.4;
    for (let i = 0; i < 10; i++) {
      const angle = -Math.PI / 2 + (i * Math.PI) / 5;
      const rx = i % 2 === 0 ? rxOuter : rxInner;
      const ry = i % 2 === 0 ? ryOuter : ryInner;
      pts.push([cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry]);
    }
    return pts;
  }
  if (type === 'blockArrow') {
    const headW = Math.min(iw * 0.42, ih * 0.75);
    const bodyX = x0 + iw - headW;
    const bodyTop = y0 + ih * 0.28;
    const bodyBot = y0 + ih * 0.72;
    return [
      [x0, bodyTop],
      [bodyX, bodyTop],
      [bodyX, y0],
      [x0 + iw, cy],
      [bodyX, y0 + ih],
      [bodyX, bodyBot],
      [x0, bodyBot],
    ];
  }
  if (type === 'callout') {
    const boxBot = y0 + ih * 0.76;
    return [
      [x0, y0],
      [x0 + iw, y0],
      [x0 + iw, boxBot],
      [x0 + iw * 0.38, boxBot],
      [x0 + iw * 0.16, y0 + ih],
      [x0 + iw * 0.2, boxBot],
      [x0, boxBot],
    ];
  }
  return null;
}

/**
 * Create an SVG element for any shape layer in box (w, h).
 */
export function buildShapeSvgElement(layer) {
  const w = Math.max(1, layer.width);
  const h = Math.max(1, layer.height);
  const fill = layer.fill && layer.fill !== 'transparent' ? layer.fill : 'none';
  const sw = layer.stroke && layer.stroke !== 'transparent' ? (layer.strokeWidth || 0) : 0;
  const stroke = sw > 0 ? layer.stroke : 'none';
  const pad = sw / 2;

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'layer-shape-el');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', 'none');

  if (layer.type === 'rect' || layer.type === 'roundedRect' || layer.type === 'highlight') {
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    const r = layer.type === 'roundedRect'
      ? (layer.borderRadius ?? 14)
      : (layer.borderRadius || 0);
    el.setAttribute('x', String(pad));
    el.setAttribute('y', String(pad));
    el.setAttribute('width', String(Math.max(1, w - sw)));
    el.setAttribute('height', String(Math.max(1, h - sw)));
    el.setAttribute('rx', String(Math.min(r, w / 2, h / 2)));
    el.setAttribute('fill', fill);
    el.setAttribute('stroke', stroke);
    el.setAttribute('stroke-width', String(sw));
    if (layer.type === 'highlight') {
      svg.style.mixBlendMode = 'multiply';
    }
    svg.appendChild(el);
    return svg;
  }

  if (layer.type === 'ellipse') {
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse');
    el.setAttribute('cx', String(w / 2));
    el.setAttribute('cy', String(h / 2));
    el.setAttribute('rx', String(Math.max(0.5, w / 2 - pad)));
    el.setAttribute('ry', String(Math.max(0.5, h / 2 - pad)));
    el.setAttribute('fill', fill);
    el.setAttribute('stroke', stroke);
    el.setAttribute('stroke-width', String(sw));
    svg.appendChild(el);
    return svg;
  }

  if (layer.type === 'database') {
    const rx = Math.max(2, w / 2 - pad);
    const ry = Math.max(4, Math.min((h - sw) * 0.16, rx * 0.42));
    const cx = w / 2;
    const topY = pad + ry;
    const botY = Math.max(topY + 2, h - pad - ry);
    const leftX = pad;
    const rightX = w - pad;

    // Cylinder body + bottom arc
    const body = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    body.setAttribute(
      'd',
      `M ${leftX.toFixed(2)} ${topY.toFixed(2)} ` +
      `A ${rx.toFixed(2)} ${ry.toFixed(2)} 0 0 1 ${rightX.toFixed(2)} ${topY.toFixed(2)} ` +
      `L ${rightX.toFixed(2)} ${botY.toFixed(2)} ` +
      `A ${rx.toFixed(2)} ${ry.toFixed(2)} 0 0 1 ${leftX.toFixed(2)} ${botY.toFixed(2)} Z`
    );
    body.setAttribute('fill', fill);
    body.setAttribute('stroke', stroke);
    body.setAttribute('stroke-width', String(sw));
    body.setAttribute('stroke-linejoin', 'round');

    // Top ellipse rim (drawn on top for crisp 3D cylinder lid)
    const topLid = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse');
    topLid.setAttribute('cx', cx.toFixed(2));
    topLid.setAttribute('cy', topY.toFixed(2));
    topLid.setAttribute('rx', rx.toFixed(2));
    topLid.setAttribute('ry', ry.toFixed(2));
    topLid.setAttribute('fill', fill);
    topLid.setAttribute('stroke', stroke);
    topLid.setAttribute('stroke-width', String(sw));

    svg.append(body, topLid);
    return svg;
  }

  const pts = getShapePolygonPoints(layer.type, w, h, pad);
  if (pts) {
    const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
    poly.setAttribute('points', pts.map(([px, py]) => `${px.toFixed(2)},${py.toFixed(2)}`).join(' '));
    poly.setAttribute('fill', fill);
    poly.setAttribute('stroke', stroke);
    poly.setAttribute('stroke-width', String(sw));
    poly.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(poly);
  }
  return svg;
}

/**
 * Draw any shape onto a 2D Canvas context (for high-DPI PDF export).
 */
export function drawShapeOnCanvas(ctx, layer) {
  const w = Math.max(1, layer.width);
  const h = Math.max(1, layer.height);
  const hasFill = layer.fill && layer.fill !== 'transparent';
  const sw = layer.stroke && layer.stroke !== 'transparent' ? (layer.strokeWidth || 0) : 0;
  const pad = sw / 2;

  if (layer.type === 'highlight') {
    ctx.globalCompositeOperation = 'multiply';
  }

  if (layer.type === 'rect' || layer.type === 'roundedRect' || layer.type === 'highlight') {
    const r = layer.type === 'roundedRect' ? (layer.borderRadius ?? 14) : (layer.borderRadius || 0);
    const rad = Math.max(0, Math.min(r, Math.min(w - sw, h - sw) / 2));
    const x = pad;
    const y = pad;
    const rw = Math.max(1, w - sw);
    const rh = Math.max(1, h - sw);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + rw - rad, y);
    ctx.quadraticCurveTo(x + rw, y, x + rw, y + rad);
    ctx.lineTo(x + rw, y + rh - rad);
    ctx.quadraticCurveTo(x + rw, y + rh, x + rw - rad, y + rh);
    ctx.lineTo(x + rad, y + rh);
    ctx.quadraticCurveTo(x, y + rh, x, y + rh - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  } else if (layer.type === 'ellipse') {
    ctx.beginPath();
    ctx.ellipse(w / 2, h / 2, Math.max(0.5, w / 2 - pad), Math.max(0.5, h / 2 - pad), 0, 0, Math.PI * 2);
  } else if (layer.type === 'database') {
    const rx = Math.max(2, w / 2 - pad);
    const ry = Math.max(4, Math.min((h - sw) * 0.16, rx * 0.42));
    const cx = w / 2;
    const topY = pad + ry;
    const botY = Math.max(topY + 2, h - pad - ry);

    // Cylinder body fill & stroke
    ctx.beginPath();
    ctx.ellipse(cx, topY, rx, ry, 0, Math.PI, 0, false);
    ctx.lineTo(cx + rx, botY);
    ctx.ellipse(cx, botY, rx, ry, 0, 0, Math.PI, false);
    ctx.closePath();
    if (hasFill) {
      ctx.fillStyle = layer.fill;
      ctx.fill();
    }
    if (sw > 0) {
      ctx.strokeStyle = layer.stroke;
      ctx.lineWidth = sw;
      ctx.lineJoin = 'round';
      ctx.stroke();
    }

    // Top ellipse rim
    ctx.beginPath();
    ctx.ellipse(cx, topY, rx, ry, 0, 0, Math.PI * 2);
    if (hasFill) {
      ctx.fillStyle = layer.fill;
      ctx.fill();
    }
    if (sw > 0) {
      ctx.strokeStyle = layer.stroke;
      ctx.lineWidth = sw;
      ctx.stroke();
    }
    return;
  } else {
    const pts = getShapePolygonPoints(layer.type, w, h, pad);
    if (!pts) return;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i][0], pts[i][1]);
    }
    ctx.closePath();
  }

  if (hasFill) {
    ctx.fillStyle = layer.fill;
    ctx.fill();
  }
  if (sw > 0) {
    ctx.strokeStyle = layer.stroke;
    ctx.lineWidth = sw;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
}

/* ==================== Connectors: Straight, 90° Elbow, Smooth Curved ==================== */

export function getArrowheadPoints(tx, ty, angleRad, strokeWidth = 2.5) {
  const headLen = Math.max(10, strokeWidth * 4.2);
  const headSpread = Math.PI / 6.5;
  const p1 = [tx - headLen * Math.cos(angleRad - headSpread), ty - headLen * Math.sin(angleRad - headSpread)];
  const p2 = [tx - headLen * Math.cos(angleRad + headSpread), ty - headLen * Math.sin(angleRad + headSpread)];
  return [[tx, ty], p1, p2];
}

export function getDashArray(dash, sw = 2.5) {
  if (dash === 'dashed') return [Math.max(6, sw * 3), Math.max(4, sw * 2)];
  if (dash === 'dotted') return [Math.max(2, sw * 1.1), Math.max(4, sw * 2)];
  return [];
}

function anchorNormal(anchor) {
  if (anchor === 'top') return [0, -1];
  if (anchor === 'bottom') return [0, 1];
  if (anchor === 'left') return [-1, 0];
  if (anchor === 'right') return [1, 0];
  return null;
}

/**
 * Compute full path geometry (SVG `d`, canvas draw instructions, start & end arrowhead angles)
 * for any connector route: 'straight' | 'elbow' | 'curved'.
 */
export function computeConnectorGeometry(
  x1,
  y1,
  x2,
  y2,
  {
    route = 'straight',
    startBind = null,
    endBind = null,
    strokeWidth = 2.5,
    arrowStart = 'none',
    arrowEnd = 'none',
    curveStyle = 'free',
    curveOffset,
    cp1Offset = null,
    cp2Offset = null,
  } = {}
) {
  const dist = Math.hypot(x2 - x1, y2 - y1);
  const headLen = Math.max(10, strokeWidth * 4.2);

  if (route === 'elbow') {
    const sA = startBind?.anchor;
    const eA = endBind?.anchor;
    const sHoriz = sA === 'left' || sA === 'right';
    const sVert = sA === 'top' || sA === 'bottom';
    const eHoriz = eA === 'left' || eA === 'right';
    const eVert = eA === 'top' || eA === 'bottom';

    let pts;
    if (sHoriz && eVert) {
      pts = [[x1, y1], [x2, y1], [x2, y2]];
    } else if (sVert && eHoriz) {
      pts = [[x1, y1], [x1, y2], [x2, y2]];
    } else if (sVert || (!sHoriz && (eVert || Math.abs(y2 - y1) > Math.abs(x2 - x1)))) {
      const midY = (y1 + y2) / 2;
      pts = [[x1, y1], [x1, midY], [x2, midY], [x2, y2]];
    } else {
      const midX = (x1 + x2) / 2;
      pts = [[x1, y1], [midX, y1], [midX, y2], [x2, y2]];
    }

    // Deduplicate zero-length consecutive segments for clean tangent angles
    const clean = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const prev = clean[clean.length - 1];
      if (Math.hypot(pts[i][0] - prev[0], pts[i][1] - prev[1]) > 0.5) {
        clean.push(pts[i]);
      }
    }
    if (clean.length < 2) clean.push([x2, y2]);

    const startAng = Math.atan2(clean[0][1] - clean[1][1], clean[0][0] - clean[1][0]);
    const endAng = Math.atan2(
      clean[clean.length - 1][1] - clean[clean.length - 2][1],
      clean[clean.length - 1][0] - clean[clean.length - 2][0]
    );

    const trimmed = clean.map((p) => [...p]);
    if (arrowStart === 'arrow' && Math.hypot(trimmed[1][0] - trimmed[0][0], trimmed[1][1] - trimmed[0][1]) > headLen) {
      trimmed[0][0] -= Math.cos(startAng) * headLen * 0.65;
      trimmed[0][1] -= Math.sin(startAng) * headLen * 0.65;
    }
    const lastIdx = trimmed.length - 1;
    if (arrowEnd === 'arrow' && Math.hypot(trimmed[lastIdx][0] - trimmed[lastIdx - 1][0], trimmed[lastIdx][1] - trimmed[lastIdx - 1][1]) > headLen) {
      trimmed[lastIdx][0] -= Math.cos(endAng) * headLen * 0.65;
      trimmed[lastIdx][1] -= Math.sin(endAng) * headLen * 0.65;
    }

    const d = trimmed.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join(' ');
    const hitD = clean.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join(' ');
    return { kind: 'polyline', pts: trimmed, d, hitD, startAng, endAng };
  }

  if (route === 'curved') {
    const n1 = anchorNormal(startBind?.anchor);
    const n2 = anchorNormal(endBind?.anchor);
    const handleDist = Math.max(38, Math.min(180, dist * 0.42));
    const dx = x2 - x1;
    const dy = y2 - y1;
    const safeDist = Math.max(1, dist);
    const nx = -dy / safeDist;
    const ny = dx / safeDist;

    let cx1, cy1, cx2, cy2;

    if (curveStyle === 'free') {
      // Organic / Free Bezier curve: uses custom dragged cp1/cp2 offsets if set,
      // otherwise classic anchor-normal routing or smooth S-curve
      if (cp1Offset && typeof cp1Offset.dx === 'number' && typeof cp1Offset.dy === 'number') {
        cx1 = x1 + cp1Offset.dx;
        cy1 = y1 + cp1Offset.dy;
      } else if (n1) {
        cx1 = x1 + n1[0] * handleDist;
        cy1 = y1 + n1[1] * handleDist;
      } else {
        const sign = typeof curveOffset === 'number' && curveOffset < 0 ? -1 : 1;
        cx1 = x1 + dx * 0.25 + nx * (Math.max(24, dist) * 0.28 * sign);
        cy1 = y1 + dy * 0.25 + ny * (Math.max(24, dist) * 0.28 * sign);
      }

      if (cp2Offset && typeof cp2Offset.dx === 'number' && typeof cp2Offset.dy === 'number') {
        cx2 = x2 + cp2Offset.dx;
        cy2 = y2 + cp2Offset.dy;
      } else if (n2) {
        cx2 = x2 + n2[0] * handleDist;
        cy2 = y2 + n2[1] * handleDist;
      } else {
        const sign = typeof curveOffset === 'number' && curveOffset < 0 ? -1 : 1;
        cx2 = x2 - dx * 0.25 - nx * (Math.max(24, dist) * 0.28 * sign);
        cy2 = y2 - dy * 0.25 - ny * (Math.max(24, dist) * 0.28 * sign);
      }
    } else {
      // Smooth Arch ('arch'): symmetric bow curve with single apex control
      const effOffset = typeof curveOffset === 'number' ? curveOffset : 0.25;
      const bend = Math.max(20, dist) * effOffset;
      const ctrlScale = bend * (4 / 3);
      cx1 = x1 + dx * 0.25 + nx * ctrlScale;
      cy1 = y1 + dy * 0.25 + ny * ctrlScale;
      cx2 = x2 - dx * 0.25 + nx * ctrlScale;
      cy2 = y2 - dy * 0.25 + ny * ctrlScale;
    }

    // Exact point on cubic Bezier at t = 0.5 (for arch bend handle)
    const curveHandle = {
      x: 0.125 * x1 + 0.375 * cx1 + 0.375 * cx2 + 0.125 * x2,
      y: 0.125 * y1 + 0.375 * cy1 + 0.375 * cy2 + 0.125 * y2,
    };

    const startAng = Math.atan2(y1 - cy1, x1 - cx1);
    const endAng = Math.atan2(y2 - cy2, x2 - cx2);

    const sx = arrowStart === 'arrow' && dist > headLen ? x1 - Math.cos(startAng) * headLen * 0.5 : x1;
    const sy = arrowStart === 'arrow' && dist > headLen ? y1 - Math.sin(startAng) * headLen * 0.5 : y1;
    const ex = arrowEnd === 'arrow' && dist > headLen ? x2 - Math.cos(endAng) * headLen * 0.5 : x2;
    const ey = arrowEnd === 'arrow' && dist > headLen ? y2 - Math.sin(endAng) * headLen * 0.5 : y2;

    const d = `M ${sx.toFixed(2)} ${sy.toFixed(2)} C ${cx1.toFixed(2)} ${cy1.toFixed(2)}, ${cx2.toFixed(2)} ${cy2.toFixed(2)}, ${ex.toFixed(2)} ${ey.toFixed(2)}`;
    const hitD = `M ${x1.toFixed(2)} ${y1.toFixed(2)} C ${cx1.toFixed(2)} ${cy1.toFixed(2)}, ${cx2.toFixed(2)} ${cy2.toFixed(2)}, ${x2.toFixed(2)} ${y2.toFixed(2)}`;
    return {
      kind: 'cubic',
      sx,
      sy,
      cx1,
      cy1,
      cx2,
      cy2,
      ex,
      ey,
      curveHandle,
      cp1: { x: cx1, y: cy1 },
      cp2: { x: cx2, y: cy2 },
      d,
      hitD,
      startAng,
      endAng,
    };
  }

  // Default: 'straight'
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const trimStart = arrowStart === 'arrow' && dist > headLen ? headLen * 0.65 : 0;
  const trimEnd = arrowEnd === 'arrow' && dist > headLen ? headLen * 0.65 : 0;
  const sx = x1 + Math.cos(angle) * trimStart;
  const sy = y1 + Math.sin(angle) * trimStart;
  const ex = x2 - Math.cos(angle) * trimEnd;
  const ey = y2 - Math.sin(angle) * trimEnd;

  const d = `M ${sx.toFixed(2)} ${sy.toFixed(2)} L ${ex.toFixed(2)} ${ey.toFixed(2)}`;
  const hitD = `M ${x1.toFixed(2)} ${y1.toFixed(2)} L ${x2.toFixed(2)} ${y2.toFixed(2)}`;
  return { kind: 'line', sx, sy, ex, ey, d, hitD, startAng: angle + Math.PI, endAng: angle };
}

/**
 * Draw a connector/line/arrow layer onto a 2D Canvas context (in page coordinates).
 */
export function drawConnectorOnCanvas(ctx, layer) {
  const { x1, y1, x2, y2 } = layer;
  const sw = layer.strokeWidth || 2.5;
  const color = layer.stroke || '#1e293b';
  const len = Math.hypot(x2 - x1, y2 - y1);

  const geom = computeConnectorGeometry(x1, y1, x2, y2, {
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

  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = sw;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash(getDashArray(layer.dash, sw));

  ctx.beginPath();
  if (geom.kind === 'polyline') {
    ctx.moveTo(geom.pts[0][0], geom.pts[0][1]);
    for (let i = 1; i < geom.pts.length; i++) {
      ctx.lineTo(geom.pts[i][0], geom.pts[i][1]);
    }
  } else if (geom.kind === 'cubic') {
    ctx.moveTo(geom.sx, geom.sy);
    ctx.bezierCurveTo(geom.cx1, geom.cy1, geom.cx2, geom.cy2, geom.ex, geom.ey);
  } else {
    ctx.moveTo(geom.sx, geom.sy);
    ctx.lineTo(geom.ex, geom.ey);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  if (layer.arrowEnd === 'arrow' && len > 2) {
    const pts = getArrowheadPoints(x2, y2, geom.endAng, sw);
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    ctx.lineTo(pts[1][0], pts[1][1]);
    ctx.lineTo(pts[2][0], pts[2][1]);
    ctx.closePath();
    ctx.fill();
  }
  if (layer.arrowStart === 'arrow' && len > 2) {
    const pts = getArrowheadPoints(x1, y1, geom.startAng, sw);
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    ctx.lineTo(pts[1][0], pts[1][1]);
    ctx.lineTo(pts[2][0], pts[2][1]);
    ctx.closePath();
    ctx.fill();
  }
}
