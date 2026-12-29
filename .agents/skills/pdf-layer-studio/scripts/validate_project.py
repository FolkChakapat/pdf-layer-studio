#!/usr/bin/env python3
"""
Validator, connector auto-syncer, and asset embedding helper for
PDF Layer Studio `.pdflayer.json` project files (v1).

Zero external dependencies (Python 3.8+ standard library only).

Usage:
  python validate_project.py <project.pdflayer.json> [--fix] [--strict]
  python validate_project.py embed-image <image_path> [--id layer_img] [--x 48] [--y 48] [--max-width 320]
  python validate_project.py embed-pdf <pdf_path> [--id src_1] [--color "#6366f1"]
"""

from __future__ import annotations

import argparse
import base64
import datetime
import json
import math
import mimetypes
import re
import struct
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

PROJECT_FORMAT = "pdf-layer-studio-project"
SHAPE_TYPES = {
    "rect",
    "roundedRect",
    "ellipse",
    "triangle",
    "diamond",
    "hexagon",
    "star",
    "blockArrow",
    "callout",
    "database",
}
VALID_LAYER_TYPES = SHAPE_TYPES | {"text", "image", "highlight", "draw", "line"}
VALID_ANCHORS = {"top", "right", "bottom", "left", "center"}
VALID_ROUTES = {"straight", "elbow", "curved"}
VALID_CURVE_STYLES = {"free", "arch"}
VALID_ARROWS = {"none", "arrow"}
VALID_DASHES = {"solid", "dashed", "dotted"}
VALID_ALIGNS = {"left", "center", "right"}
VALID_VALIGNS = {"top", "middle", "bottom"}
SUPPORTED_FONTS = {"Sarabun", "Noto Sans Thai", "Kanit", "Prompt", "Inter", "Georgia"}
LINKABLE_TYPES = SHAPE_TYPES | {"text", "image"}
UNSAFE_LINK_SCHEME_RE = re.compile(r"^\s*(javascript|data|vbscript):", re.IGNORECASE)
SAFE_LINK_SCHEME_RE = re.compile(r"^\s*(https?:|mailto:|tel:)", re.IGNORECASE)


def is_num(val: Any) -> bool:
    return isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(val)


def get_effective_page_size(page: Dict[str, Any]) -> Tuple[float, float]:
    bw = float(page.get("baseWidth", 595.28))
    bh = float(page.get("baseHeight", 841.89))
    rot = int(page.get("rotation", 0) or 0) % 360
    if rot in (90, 270):
        return (bh, bw)
    return (bw, bh)


def get_layer_anchor_point(layer: Dict[str, Any], anchor: str = "center") -> Tuple[float, float]:
    """Matches getLayerAnchorPoint() in js/state.js exactly."""
    x = float(layer.get("x", 0))
    y = float(layer.get("y", 0))
    w = float(layer.get("width", 0))
    h = float(layer.get("height", 0))
    cx = x + w / 2.0
    cy = y + h / 2.0
    lx = 0.0
    ly = 0.0
    if anchor == "top":
        ly = -h / 2.0
    elif anchor == "bottom":
        ly = h / 2.0
    elif anchor == "left":
        lx = -w / 2.0
    elif anchor == "right":
        lx = w / 2.0

    deg = float(layer.get("rotation", 0) or 0)
    if not deg:
        return (round(cx + lx, 3), round(cy + ly, 3))
    rad = math.radians(deg)
    cos_a = math.cos(rad)
    sin_a = math.sin(rad)
    return (
        round(cx + lx * cos_a - ly * sin_a, 3),
        round(cy + lx * sin_a + ly * cos_a, 3),
    )


def sync_connector_bounds(layer: Dict[str, Any]) -> None:
    """Matches syncConnectorBounds() in js/state.js exactly."""
    sw = float(layer.get("strokeWidth", 2) or 2)
    pad = max(10.0, sw * 3.0)
    x1 = float(layer.get("x1", 0))
    y1 = float(layer.get("y1", 0))
    x2 = float(layer.get("x2", 0))
    y2 = float(layer.get("y2", 0))
    min_x = min(x1, x2) - pad
    min_y = min(y1, y2) - pad
    max_x = max(x1, x2) + pad
    max_y = max(y1, y2) + pad
    layer["x"] = round(min_x, 3)
    layer["y"] = round(min_y, 3)
    layer["width"] = round(max(20.0, max_x - min_x), 3)
    layer["height"] = round(max(20.0, max_y - min_y), 3)


def normalize_world_strokes(layer: Dict[str, Any]) -> bool:
    """
    Convert optional helper field `worldStrokes` (page coordinates) into the
    normalized `strokes` + tight padded bounding box expected by PDF Layer Studio.
    Matches buildDrawLayerFromWorldStrokes() in js/interactions.js.
    """
    world_strokes = layer.get("worldStrokes")
    if not isinstance(world_strokes, list) or not world_strokes:
        return False

    max_sw = float(layer.get("strokeWidth", 3) or 3)
    min_x = math.inf
    min_y = math.inf
    max_x = -math.inf
    max_y = -math.inf

    for s in world_strokes:
        sw = float(s.get("strokeWidth", max_sw) or max_sw)
        if sw > max_sw:
            max_sw = sw
        for p in s.get("points", []):
            px = float(p["x"])
            py = float(p["y"])
            min_x = min(min_x, px)
            min_y = min(min_y, py)
            max_x = max(max_x, px)
            max_y = max(max_y, py)

    if not math.isfinite(min_x):
        return False

    pad = max(6.0, max_sw * 0.75)
    x = min_x - pad
    y = min_y - pad
    w = max(12.0, max_x - min_x + pad * 2.0)
    h = max(12.0, max_y - min_y + pad * 2.0)

    normalized = []
    for s in world_strokes:
        normalized.append(
            {
                "stroke": s.get("stroke") or layer.get("stroke") or "#1e293b",
                "strokeWidth": float(s.get("strokeWidth") or layer.get("strokeWidth") or 3),
                "points": [
                    {
                        "nx": round((float(p["x"]) - x) / w, 6),
                        "ny": round((float(p["y"]) - y) / h, 6),
                    }
                    for p in s.get("points", [])
                ],
            }
        )

    layer["x"] = round(x, 3)
    layer["y"] = round(y, 3)
    layer["width"] = round(w, 3)
    layer["height"] = round(h, 3)
    layer["rotation"] = 0
    layer["strokes"] = normalized
    layer.pop("worldStrokes", None)
    layer.pop("points", None)
    return True


def validate_and_fix(data: Any, fix: bool = False) -> Tuple[List[str], List[str], bool]:
    errors: List[str] = []
    warnings: List[str] = []
    modified = False

    if not isinstance(data, dict):
        return (["Root JSON value must be an object."], [], False)

    # Top-level envelope
    if data.get("format") != PROJECT_FORMAT:
        if fix and "format" not in data:
            data["format"] = PROJECT_FORMAT
            modified = True
        else:
            errors.append(f'Top-level "format" must be "{PROJECT_FORMAT}".')

    if data.get("version") != 1:
        if fix and "version" not in data:
            data["version"] = 1
            modified = True
        else:
            warnings.append('Top-level "version" should be 1.')

    if "savedAt" not in data and fix:
        data["savedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z")
        modified = True

    if "sources" not in data:
        if fix:
            data["sources"] = {}
            modified = True
        else:
            errors.append('Missing top-level "sources" object.')

    sources = data.get("sources")
    if sources is not None and not isinstance(sources, dict):
        errors.append('Top-level "sources" must be an object.')
        sources = {}

    if "sourceOrder" not in data:
        if fix:
            data["sourceOrder"] = list(sources.keys()) if isinstance(sources, dict) else []
            modified = True
        else:
            warnings.append('Missing top-level "sourceOrder" array.')
    elif not isinstance(data["sourceOrder"], list):
        errors.append('Top-level "sourceOrder" must be an array.')

    # Validate sources
    if isinstance(sources, dict):
        for sid, src in sources.items():
            if not isinstance(src, dict):
                errors.append(f'sources["{sid}"] must be an object.')
                continue
            b64 = src.get("bytesBase64")
            if not isinstance(b64, str) or not b64:
                errors.append(f'sources["{sid}"].bytesBase64 must be a non-empty base64 string.')
            else:
                try:
                    raw = base64.b64decode(b64, validate=True)
                    if not raw.startswith(b"%PDF"):
                        warnings.append(f'sources["{sid}"].bytesBase64 does not begin with "%PDF" header.')
                except Exception as exc:
                    errors.append(f'sources["{sid}"].bytesBase64 is invalid base64: {exc}')

    pages = data.get("pages")
    if not isinstance(pages, list) or len(pages) == 0:
        errors.append('Top-level "pages" must be a non-empty array.')
        return (errors, warnings, modified)

    seen_page_ids = set()
    for p_idx, page in enumerate(pages):
        p_label = f"pages[{p_idx}]"
        if not isinstance(page, dict):
            errors.append(f"{p_label} must be an object.")
            continue

        pid = page.get("id")
        if not isinstance(pid, str) or not pid.strip():
            if fix:
                pid = f"page_{p_idx + 1}"
                page["id"] = pid
                modified = True
            else:
                errors.append(f'{p_label} missing non-empty string "id".')
        elif pid in seen_page_ids:
            errors.append(f'{p_label} has duplicate page id "{pid}".')
        if isinstance(pid, str):
            seen_page_ids.add(pid)
            p_label = f'page "{pid}"'

        # Page defaults
        if fix:
            if "sourceId" not in page:
                page["sourceId"] = None
                modified = True
            if "sourcePageIndex" not in page:
                page["sourcePageIndex"] = -1 if page["sourceId"] is None else 0
                modified = True
            if "intrinsicRotation" not in page:
                page["intrinsicRotation"] = 0
                modified = True
            if "rotation" not in page:
                page["rotation"] = 0
                modified = True
            if "baseVisible" not in page:
                page["baseVisible"] = True
                modified = True
            if "groups" not in page or not isinstance(page.get("groups"), dict):
                page["groups"] = {}
                modified = True

        sid = page.get("sourceId")
        if sid is not None:
            if not isinstance(sources, dict) or sid not in sources:
                errors.append(f'{p_label} references unknown sourceId "{sid}".')
            spi = page.get("sourcePageIndex")
            if not isinstance(spi, int) or spi < 0:
                errors.append(f'{p_label} with sourceId "{sid}" must have non-negative integer sourcePageIndex.')

        bw = page.get("baseWidth")
        bh = page.get("baseHeight")
        if not is_num(bw) or not is_num(bh) or bw < 120 or bh < 120 or bw > 4000 or bh > 4000:
            errors.append(f"{p_label} baseWidth/baseHeight must be numbers in [120, 4000].")

        rot = page.get("rotation", 0)
        if rot not in (0, 90, 180, 270):
            warnings.append(f"{p_label} rotation ({rot}) should be 0, 90, 180, or 270.")

        groups = page.get("groups", {})
        if not isinstance(groups, dict):
            errors.append(f'{p_label} "groups" must be an object.')
            groups = {}

        layers = page.get("layers")
        if not isinstance(layers, list):
            errors.append(f'{p_label} "layers" must be an array.')
            continue

        page_w, page_h = get_effective_page_size(page)
        seen_layer_ids = set()
        layers_by_id: Dict[str, Dict[str, Any]] = {}

        # Pass 1: register layer IDs & convert draw worldStrokes
        for l_idx, layer in enumerate(layers):
            if not isinstance(layer, dict):
                errors.append(f"{p_label}.layers[{l_idx}] must be an object.")
                continue
            lid = layer.get("id")
            if not isinstance(lid, str) or not lid.strip():
                if fix:
                    lid = f"{pid}_layer_{l_idx + 1}"
                    layer["id"] = lid
                    modified = True
                else:
                    errors.append(f'{p_label}.layers[{l_idx}] missing non-empty string "id".')
            elif lid in seen_layer_ids:
                errors.append(f'{p_label} has duplicate layer id "{lid}".')
            if isinstance(lid, str):
                seen_layer_ids.add(lid)
                layers_by_id[lid] = layer

            if fix and layer.get("type") == "draw" and "worldStrokes" in layer:
                if normalize_world_strokes(layer):
                    modified = True

        # Pass 2: validate each layer & sync connectors
        for l_idx, layer in enumerate(layers):
            if not isinstance(layer, dict):
                continue
            lid = layer.get("id", f"index_{l_idx}")
            l_label = f'{p_label} -> layer "{lid}"'
            ltype = layer.get("type")

            if ltype not in VALID_LAYER_TYPES:
                errors.append(f'{l_label} has invalid type "{ltype}".')
                continue

            if fix:
                for k, default_val in (
                    ("rotation", 0),
                    ("opacity", 1),
                    ("visible", True),
                    ("locked", False),
                    ("groupId", None),
                ):
                    if k not in layer:
                        layer[k] = default_val
                        modified = True

            gid = layer.get("groupId")
            if gid is not None and gid not in groups:
                errors.append(f'{l_label} references undefined groupId "{gid}".')

            opacity = layer.get("opacity", 1)
            if not is_num(opacity) or opacity < 0 or opacity > 1:
                errors.append(f"{l_label} opacity must be a number in [0, 1].")

            # Type-specific checks
            if ltype == "line":
                route = layer.get("route", "straight")
                if route not in VALID_ROUTES:
                    errors.append(f'{l_label} invalid route "{route}".')
                if route == "curved":
                    cstyle = layer.get("curveStyle", "free")
                    if cstyle not in VALID_CURVE_STYLES:
                        errors.append(f'{l_label} invalid curveStyle "{cstyle}".')
                if layer.get("arrowStart", "none") not in VALID_ARROWS:
                    errors.append(f'{l_label} invalid arrowStart.')
                if layer.get("arrowEnd", "none") not in VALID_ARROWS:
                    errors.append(f'{l_label} invalid arrowEnd.')
                if layer.get("dash", "solid") not in VALID_DASHES:
                    errors.append(f'{l_label} invalid dash style.')

                # Validate and optionally sync startBind / endBind
                for bind_key, xk, yk in (("startBind", "x1", "y1"), ("endBind", "x2", "y2")):
                    bind = layer.get(bind_key)
                    if bind is not None:
                        if not isinstance(bind, dict) or bind.get("layerId") not in layers_by_id:
                            errors.append(f'{l_label} {bind_key} references missing layerId.')
                        else:
                            anchor = bind.get("anchor", "center")
                            if anchor not in VALID_ANCHORS:
                                errors.append(f'{l_label} {bind_key} has invalid anchor "{anchor}".')
                            elif fix:
                                target = layers_by_id[bind["layerId"]]
                                ax, ay = get_layer_anchor_point(target, anchor)
                                if layer.get(xk) != ax or layer.get(yk) != ay:
                                    layer[xk] = ax
                                    layer[yk] = ay
                                    modified = True

                if not all(is_num(layer.get(k)) for k in ("x1", "y1", "x2", "y2")):
                    errors.append(f"{l_label} must have numeric x1, y1, x2, y2 (or valid startBind/endBind with --fix).")
                elif fix:
                    old_box = (layer.get("x"), layer.get("y"), layer.get("width"), layer.get("height"))
                    sync_connector_bounds(layer)
                    new_box = (layer.get("x"), layer.get("y"), layer.get("width"), layer.get("height"))
                    if old_box != new_box:
                        modified = True
                elif not all(is_num(layer.get(k)) for k in ("x", "y", "width", "height")):
                    errors.append(f"{l_label} missing bounding box x/y/width/height (run with --fix to compute).")
                continue

            # Non-line layers require x, y, width, height
            if not all(is_num(layer.get(k)) for k in ("x", "y", "width", "height")):
                errors.append(f"{l_label} must have numeric x, y, width, height.")
                continue

            lx, ly, lw, lh = float(layer["x"]), float(layer["y"]), float(layer["width"]), float(layer["height"])
            if lw <= 0 or lh <= 0:
                errors.append(f"{l_label} width and height must be positive.")

            if lx < -1 or ly < -1 or lx + lw > page_w + 1 or ly + lh > page_h + 1:
                warnings.append(
                    f"{l_label} bounds ({lx:.1f},{ly:.1f} {lw:.1f}x{lh:.1f}) extend beyond page ({page_w:.1f}x{page_h:.1f})."
                )

            # Optional hyperlink URL validation (text, image, and shape layers)
            raw_link = layer.get("link")
            if raw_link is not None and raw_link != "":
                if not isinstance(raw_link, str):
                    errors.append(f'{l_label} "link" must be a string URL.')
                elif ltype not in LINKABLE_TYPES:
                    warnings.append(f'{l_label} sets "link" on non-linkable type "{ltype}" (supported on text, image, and shapes).')
                elif UNSAFE_LINK_SCHEME_RE.match(raw_link):
                    errors.append(f'{l_label} "link" uses disallowed URL scheme.')
                elif not SAFE_LINK_SCHEME_RE.match(raw_link):
                    if fix:
                        cleaned = raw_link.strip()
                        if "@" in cleaned and " " not in cleaned and "/" not in cleaned:
                            layer["link"] = f"mailto:{cleaned}"
                        else:
                            layer["link"] = f"https://{cleaned}"
                        modified = True
                    else:
                        warnings.append(f'{l_label} "link" ("{raw_link}") should include https://, http://, mailto:, or tel: scheme.')

            if ltype == "text":
                if not isinstance(layer.get("text"), str):
                    errors.append(f'{l_label} must have string "text".')
                ff = layer.get("fontFamily", "Sarabun")
                if ff not in SUPPORTED_FONTS:
                    warnings.append(f'{l_label} uses non-bundled fontFamily "{ff}" (supported: {sorted(SUPPORTED_FONTS)}).')
                if layer.get("align", "left") not in VALID_ALIGNS:
                    errors.append(f'{l_label} invalid align.')
                if layer.get("vAlign", "top") not in VALID_VALIGNS:
                    errors.append(f'{l_label} invalid vAlign.')
                fs = float(layer.get("fontSize", 16) or 16)
                pad = float(layer.get("padding", 6) if layer.get("padding") is not None else 6)
                line_count = max(1, str(layer.get("text", "")).count("\n") + 1)
                min_h = line_count * fs * float(layer.get("lineHeight", 1.35) or 1.35) + pad * 2
                if lh + 2 < min_h:
                    warnings.append(
                        f"{l_label} height ({lh:.1f}pt) may clip {line_count} explicit line(s) at {fs}pt (recommended >= {min_h:.1f}pt)."
                    )

            elif ltype in SHAPE_TYPES:
                if layer.get("label"):
                    ff = layer.get("labelFontFamily", "Sarabun")
                    if ff not in SUPPORTED_FONTS:
                        warnings.append(f'{l_label} uses non-bundled labelFontFamily "{ff}".')

            elif ltype == "image":
                src = layer.get("src")
                if not isinstance(src, str) or not src:
                    errors.append(f'{l_label} must have non-empty "src" data URL.')
                elif not src.startswith("data:image/"):
                    warnings.append(f'{l_label} "src" is not a data:image/ URL; external URLs may fail CORS during PDF export.')

            elif ltype == "draw":
                strokes = layer.get("strokes")
                legacy_pts = layer.get("points")
                if isinstance(strokes, list) and len(strokes) > 0:
                    for s_idx, s in enumerate(strokes):
                        pts = s.get("points") if isinstance(s, dict) else None
                        if not isinstance(pts, list) or len(pts) == 0:
                            errors.append(f"{l_label}.strokes[{s_idx}] must have non-empty points array.")
                            continue
                        for p in pts:
                            if not isinstance(p, dict) or not is_num(p.get("nx")) or not is_num(p.get("ny")):
                                errors.append(f"{l_label}.strokes[{s_idx}] points must have numeric nx and ny.")
                                break
                elif not (isinstance(legacy_pts, list) and len(legacy_pts) > 0):
                    errors.append(f'{l_label} must have non-empty "strokes" array (or "worldStrokes" with --fix).')

    # Check selectedPageId
    sel_pid = data.get("selectedPageId")
    if sel_pid not in seen_page_ids:
        first_pid = pages[0].get("id") if isinstance(pages[0], dict) else None
        if fix and first_pid:
            data["selectedPageId"] = first_pid
            modified = True
        else:
            warnings.append('Top-level "selectedPageId" does not match any page id.')

    return (errors, warnings, modified)


def detect_image_dimensions(raw: bytes, mime: str) -> Tuple[Optional[int], Optional[int]]:
    """Best-effort natural image size parser for PNG, JPEG, GIF, WebP, and SVG (no PIL required)."""
    # PNG
    if raw[:8] == b"\x89PNG\r\n\x1a\n" and len(raw) >= 24:
        w, h = struct.unpack(">II", raw[16:24])
        return (w, h)
    # GIF
    if raw[:6] in (b"GIF87a", b"GIF89a") and len(raw) >= 10:
        w, h = struct.unpack("<HH", raw[6:10])
        return (w, h)
    # JPEG
    if raw[:2] == b"\xff\xd8":
        i = 2
        while i + 9 < len(raw):
            if raw[i] != 0xFF:
                break
            marker = raw[i + 1]
            i += 2
            if marker in (0xD8, 0xD9, 0x01) or (0xD0 <= marker <= 0xD7):
                continue
            if i + 2 > len(raw):
                break
            seg_len = struct.unpack(">H", raw[i : i + 2])[0]
            if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                if i + 7 <= len(raw):
                    h, w = struct.unpack(">HH", raw[i + 3 : i + 7])
                    return (w, h)
                break
            i += seg_len
    # SVG
    if "svg" in mime or raw.lstrip().startswith(b"<svg") or b"<svg" in raw[:512]:
        text = raw[:2048].decode("utf-8", errors="ignore")
        vb = re.search(r'viewBox\s*=\s*["\']\s*[\d.\-]+\s+[\d.\-]+\s+([\d.]+)\s+([\d.]+)\s*["\']', text)
        if vb:
            return (int(round(float(vb.group(1)))), int(round(float(vb.group(2)))))
        mw = re.search(r'\bwidth\s*=\s*["\']([\d.]+)', text)
        mh = re.search(r'\bheight\s*=\s*["\']([\d.]+)', text)
        if mw and mh:
            return (int(round(float(mw.group(1)))), int(round(float(mh.group(1)))))
    return (None, None)


def cmd_embed_image(args: argparse.Namespace) -> int:
    path = Path(args.image_path)
    if not path.is_file():
        print(f"Error: Image not found: {path}", file=sys.stderr)
        return 1
    raw = path.read_bytes()
    mime, _ = mimetypes.guess_type(str(path))
    if not mime or not mime.startswith("image/"):
        mime = "image/png"
    b64 = base64.b64encode(raw).decode("ascii")
    nat_w, nat_h = detect_image_dimensions(raw, mime)
    w = float(nat_w or args.max_width)
    h = float(nat_h or round(w * 0.75))
    if w > args.max_width:
        scale = args.max_width / w
        w = round(w * scale, 2)
        h = round(h * scale, 2)

    layer = {
        "id": args.id,
        "type": "image",
        "name": path.stem,
        "x": args.x,
        "y": args.y,
        "width": w,
        "height": h,
        "src": f"data:{mime};base64,{b64}",
        "naturalWidth": nat_w or int(round(w)),
        "naturalHeight": nat_h or int(round(h)),
        "preserveAspect": True,
        "borderRadius": 0,
        "rotation": 0,
        "opacity": 1,
        "visible": True,
        "locked": False,
        "groupId": None,
    }
    print(json.dumps(layer, ensure_ascii=False, indent=2))
    return 0


def cmd_embed_pdf(args: argparse.Namespace) -> int:
    path = Path(args.pdf_path)
    if not path.is_file():
        print(f"Error: PDF not found: {path}", file=sys.stderr)
        return 1
    raw = path.read_bytes()
    if not raw.startswith(b"%PDF"):
        print(f"Warning: {path} does not start with %PDF header.", file=sys.stderr)
    # Approximate page count by counting /Type /Page markers (excluding /Pages)
    page_count = max(1, len(re.findall(rb"/Type\s*/Page\b(?!s)", raw)))
    entry = {
        "id": args.id,
        "name": path.name,
        "color": args.color,
        "pageCount": args.pages or page_count,
        "bytesBase64": base64.b64encode(raw).decode("ascii"),
    }
    print(json.dumps(entry, ensure_ascii=False, indent=2))
    return 0


def cmd_validate(args: argparse.Namespace) -> int:
    path = Path(args.project_path)
    if not path.is_file():
        print(f"Error: File not found: {path}", file=sys.stderr)
        return 1

    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except Exception as exc:
        print(f"Error: Failed to parse JSON: {exc}", file=sys.stderr)
        return 1

    errors, warnings, modified = validate_and_fix(data, fix=args.fix)

    if args.fix and modified and not errors:
        path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"[FIXED] Updated {path}")

    for w in warnings:
        print(f"[WARN]  {w}")
    for e in errors:
        print(f"[ERROR] {e}", file=sys.stderr)

    page_count = len(data.get("pages", [])) if isinstance(data, dict) and isinstance(data.get("pages"), list) else 0
    layer_count = sum(
        len(p.get("layers", []))
        for p in (data.get("pages", []) if isinstance(data, dict) else [])
        if isinstance(p, dict) and isinstance(p.get("layers"), list)
    )

    if errors or (args.strict and warnings):
        print(f"Validation FAILED ({len(errors)} error(s), {len(warnings)} warning(s)).", file=sys.stderr)
        return 1

    print(f"Validation PASSED: {page_count} page(s), {layer_count} layer(s), {len(warnings)} warning(s).")
    return 0


def main(argv: List[str]) -> int:
    if len(argv) >= 2 and argv[1] in ("embed-image", "embed-pdf"):
        parser = argparse.ArgumentParser(description="PDF Layer Studio asset helper")
        sub = parser.add_subparsers(dest="cmd", required=True)

        p_img = sub.add_parser("embed-image", help="Create an image layer JSON snippet from a local image file")
        p_img.add_argument("image_path")
        p_img.add_argument("--id", default="layer_image_1")
        p_img.add_argument("--x", type=float, default=48.0)
        p_img.add_argument("--y", type=float, default=48.0)
        p_img.add_argument("--max-width", type=float, default=320.0)
        p_img.set_defaults(func=cmd_embed_image)

        p_pdf = sub.add_parser("embed-pdf", help="Create a sources entry JSON snippet from a local PDF file")
        p_pdf.add_argument("pdf_path")
        p_pdf.add_argument("--id", default="src_1")
        p_pdf.add_argument("--color", default="#6366f1")
        p_pdf.add_argument("--pages", type=int, default=0, help="Override detected PDF page count")
        p_pdf.set_defaults(func=cmd_embed_pdf)

        parsed = parser.parse_args(argv[1:])
        return parsed.func(parsed)

    parser = argparse.ArgumentParser(description="Validate and auto-fix PDF Layer Studio .pdflayer.json projects")
    parser.add_argument("project_path", help="Path to .pdflayer.json file")
    parser.add_argument("--fix", action="store_true", help="Auto-sync bound connectors, draw worldStrokes, and defaults")
    parser.add_argument("--strict", action="store_true", help="Fail if any warnings are emitted")
    parsed = parser.parse_args(argv[1:])
    return cmd_validate(parsed)


if __name__ == "__main__":
    sys.exit(main(sys.argv))
