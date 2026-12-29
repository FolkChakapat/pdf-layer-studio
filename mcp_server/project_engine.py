#!/usr/bin/env python3
"""
Core project engine for the PDF Layer Studio MCP Server.

Provides token-efficient semantic authoring, surgical multi-layer updates,
layout/alignment utilities, base64-free project inspection, local image/PDF
embedding, and validation backed directly by the repository's canonical
`validate_project.py` script.
"""

from __future__ import annotations

import base64
import copy
import datetime
import importlib.util
import json
import mimetypes
import re
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from pypdf import PdfReader

REPO_ROOT = Path(__file__).resolve().parent.parent
VALIDATOR_PATH = REPO_ROOT / ".agents" / "skills" / "pdf-layer-studio" / "scripts" / "validate_project.py"
SCHEMA_MD_PATH = REPO_ROOT / ".agents" / "skills" / "pdf-layer-studio" / "references" / "schema.md"


def _load_validator_module():
    spec = importlib.util.spec_from_file_location("pdflayer_validator", str(VALIDATOR_PATH))
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Unable to load validator module from {VALIDATOR_PATH}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


validator = _load_validator_module()

PROJECT_FORMAT: str = validator.PROJECT_FORMAT
SHAPE_TYPES: set[str] = set(validator.SHAPE_TYPES)
VALID_LAYER_TYPES: set[str] = set(validator.VALID_LAYER_TYPES)
SUPPORTED_FONTS: List[str] = sorted(validator.SUPPORTED_FONTS)

PAGE_PRESETS: Dict[str, Dict[str, Any]] = {
    "a4-portrait": {"baseWidth": 595.28, "baseHeight": 841.89, "pageLabel": "A4 แนวตั้ง"},
    "a4-landscape": {"baseWidth": 841.89, "baseHeight": 595.28, "pageLabel": "A4 แนวนอน"},
    "ppt-16-9": {"baseWidth": 960.0, "baseHeight": 540.0, "pageLabel": "PowerPoint 16:9"},
    "ppt-4-3": {"baseWidth": 720.0, "baseHeight": 540.0, "pageLabel": "PowerPoint 4:3"},
    "a3-portrait": {"baseWidth": 841.89, "baseHeight": 1190.55, "pageLabel": "A3 แนวตั้ง"},
    "a5-portrait": {"baseWidth": 419.53, "baseHeight": 595.28, "pageLabel": "A5 แนวตั้ง"},
    "us-letter": {"baseWidth": 612.0, "baseHeight": 792.0, "pageLabel": "US Letter"},
    "square-1-1": {"baseWidth": 720.0, "baseHeight": 720.0, "pageLabel": "สี่เหลี่ยมจัตุรัส 1:1"},
}

PRESET_ALIASES: Dict[str, str] = {
    "a4": "a4-portrait",
    "a4_portrait": "a4-portrait",
    "a4_landscape": "a4-landscape",
    "16:9": "ppt-16-9",
    "16x9": "ppt-16-9",
    "widescreen": "ppt-16-9",
    "slide": "ppt-16-9",
    "4:3": "ppt-4-3",
    "4x3": "ppt-4-3",
    "a3": "a3-portrait",
    "a5": "a5-portrait",
    "letter": "us-letter",
    "1:1": "square-1-1",
    "square": "square-1-1",
}

SOURCE_PALETTE: List[str] = [
    "#6366f1",
    "#10b981",
    "#f59e0b",
    "#ec4899",
    "#06b6d4",
    "#8b5cf6",
    "#f97316",
    "#14b8a6",
]


def now_iso() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z")


def make_unique_id(prefix: str, existing: set[str]) -> str:
    i = 1
    while f"{prefix}_{i}" in existing:
        i += 1
    candidate = f"{prefix}_{i}"
    existing.add(candidate)
    return candidate


def resolve_preset(
    preset: Optional[str] = "a4-portrait",
    width: Optional[float] = None,
    height: Optional[float] = None,
    page_label: Optional[str] = None,
) -> Tuple[float, float, str]:
    if width is not None and height is not None:
        w = max(120.0, min(4000.0, float(width)))
        h = max(120.0, min(4000.0, float(height)))
        label = page_label or f"Custom ({round(w)}×{round(h)})"
        return (w, h, label)

    key = (preset or "a4-portrait").strip().lower()
    key = PRESET_ALIASES.get(key, key)
    if key not in PAGE_PRESETS:
        raise ValueError(
            f"Unknown page preset '{preset}'. Valid presets: {sorted(PAGE_PRESETS.keys())}"
        )
    spec = PAGE_PRESETS[key]
    return (
        float(spec["baseWidth"]),
        float(spec["baseHeight"]),
        page_label or str(spec["pageLabel"]),
    )


def resolve_project_path(project_path: str) -> Path:
    p = Path(project_path).expanduser()
    if not p.is_absolute():
        p = (Path.cwd() / p).resolve()
    return p


def load_project(project_path: str) -> Tuple[Path, Dict[str, Any]]:
    path = resolve_project_path(project_path)
    if not path.is_file():
        raise FileNotFoundError(f"Project file not found: {path}")
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    if not isinstance(data, dict) or data.get("format") != PROJECT_FORMAT:
        raise ValueError(f"Not a valid PDF Layer Studio project file: {path}")
    return (path, data)


def save_project(path: Path, data: Dict[str, Any], *, fix: bool = True) -> Dict[str, Any]:
    data["savedAt"] = now_iso()
    errors, warnings, modified = validator.validate_and_fix(data, fix=fix)
    if errors:
        raise ValueError("Project validation failed:\n" + "\n".join(f"- {e}" for e in errors))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return {
        "path": str(path),
        "warnings": warnings,
        "fixed": modified,
        "pageCount": len(data.get("pages", [])),
        "layerCount": sum(len(p.get("layers", [])) for p in data.get("pages", [])),
    }


def find_page(
    data: Dict[str, Any],
    page_id: Optional[str] = None,
    page_index: Optional[int] = None,
) -> Tuple[int, Dict[str, Any]]:
    pages = data.get("pages") or []
    if not pages:
        raise ValueError("Project has no pages.")

    if page_id:
        for idx, page in enumerate(pages):
            if page.get("id") == page_id:
                return (idx, page)
        raise ValueError(f"Page id '{page_id}' not found. Available: {[p.get('id') for p in pages]}")

    if page_index is not None:
        if page_index < 0 or page_index >= len(pages):
            raise IndexError(f"page_index {page_index} out of range (0..{len(pages) - 1})")
        return (page_index, pages[page_index])

    sel = data.get("selectedPageId")
    if sel:
        for idx, page in enumerate(pages):
            if page.get("id") == sel:
                return (idx, page)
    return (0, pages[0])


def create_project_file(
    project_path: str,
    *,
    preset: str = "a4-portrait",
    width: Optional[float] = None,
    height: Optional[float] = None,
    page_label: Optional[str] = None,
    overwrite: bool = False,
) -> Dict[str, Any]:
    path = resolve_project_path(project_path)
    if path.exists() and not overwrite:
        raise FileExistsError(f"File already exists: {path} (set overwrite=True to replace)")

    bw, bh, label = resolve_preset(preset, width, height, page_label)
    data: Dict[str, Any] = {
        "format": PROJECT_FORMAT,
        "version": 1,
        "savedAt": now_iso(),
        "sourceOrder": [],
        "sources": {},
        "selectedPageId": "page_1",
        "pages": [
            {
                "id": "page_1",
                "sourceId": None,
                "sourcePageIndex": -1,
                "intrinsicRotation": 0,
                "baseWidth": bw,
                "baseHeight": bh,
                "pageLabel": label,
                "rotation": 0,
                "baseVisible": True,
                "groups": {},
                "layers": [],
            }
        ],
    }
    meta = save_project(path, data, fix=True)
    meta["page"] = {"id": "page_1", "width": bw, "height": bh, "pageLabel": label}
    return meta


def summarize_layer(layer: Dict[str, Any]) -> Dict[str, Any]:
    """Return a compact, base64-free summary of a layer for token-efficient LLM inspection."""
    ltype = layer.get("type")
    out: Dict[str, Any] = {
        "id": layer.get("id"),
        "type": ltype,
        "name": layer.get("name", ""),
    }
    if ltype == "line":
        out.update(
            {
                "x1": layer.get("x1"),
                "y1": layer.get("y1"),
                "x2": layer.get("x2"),
                "y2": layer.get("y2"),
                "route": layer.get("route", "straight"),
                "arrowStart": layer.get("arrowStart", "none"),
                "arrowEnd": layer.get("arrowEnd", "none"),
                "stroke": layer.get("stroke"),
            }
        )
        if layer.get("startBind"):
            out["startBind"] = layer["startBind"]
        if layer.get("endBind"):
            out["endBind"] = layer["endBind"]
    else:
        out.update(
            {
                "x": layer.get("x"),
                "y": layer.get("y"),
                "width": layer.get("width"),
                "height": layer.get("height"),
            }
        )
        if layer.get("rotation"):
            out["rotation"] = layer["rotation"]

    if layer.get("groupId"):
        out["groupId"] = layer["groupId"]
    if layer.get("visible") is False:
        out["visible"] = False
    if layer.get("locked") is True:
        out["locked"] = True
    if layer.get("opacity", 1) != 1:
        out["opacity"] = layer["opacity"]
    if layer.get("link"):
        out["link"] = layer["link"]

    if ltype == "text":
        out["text"] = layer.get("text", "")
        out["fontSize"] = layer.get("fontSize")
        out["fontFamily"] = layer.get("fontFamily")
        out["color"] = layer.get("color")
        if layer.get("bgColor") and layer.get("bgColor") != "transparent":
            out["bgColor"] = layer["bgColor"]
    elif ltype in SHAPE_TYPES:
        out["fill"] = layer.get("fill")
        out["stroke"] = layer.get("stroke")
        if layer.get("label"):
            out["label"] = layer["label"]
    elif ltype == "highlight":
        out["fill"] = layer.get("fill")
    elif ltype == "image":
        out["naturalWidth"] = layer.get("naturalWidth")
        out["naturalHeight"] = layer.get("naturalHeight")
        src = str(layer.get("src") or "")
        out["srcSummary"] = f"<{src[:32]}... {len(src)} chars>" if len(src) > 48 else src
    elif ltype == "draw":
        strokes = layer.get("strokes") or []
        out["isHighlighter"] = bool(layer.get("isHighlighter", False))
        out["strokeCount"] = len(strokes)

    return out


def inspect_project_summary(
    project_path: str,
    *,
    page_id: Optional[str] = None,
    include_layers: bool = True,
) -> Dict[str, Any]:
    path, data = load_project(project_path)
    sources_meta = []
    for sid in data.get("sourceOrder") or list((data.get("sources") or {}).keys()):
        src = (data.get("sources") or {}).get(sid)
        if not isinstance(src, dict):
            continue
        b64 = src.get("bytesBase64") or ""
        sources_meta.append(
            {
                "id": sid,
                "name": src.get("name"),
                "pageCount": src.get("pageCount"),
                "color": src.get("color"),
                "approxBytes": int(len(b64) * 0.75),
            }
        )

    pages_out = []
    for idx, p in enumerate(data.get("pages") or []):
        if page_id and p.get("id") != page_id:
            continue
        ew, eh = validator.get_effective_page_size(p)
        entry: Dict[str, Any] = {
            "index": idx,
            "id": p.get("id"),
            "pageLabel": p.get("pageLabel", ""),
            "width": ew,
            "height": eh,
            "rotation": p.get("rotation", 0),
            "sourceId": p.get("sourceId"),
            "sourcePageIndex": p.get("sourcePageIndex"),
            "baseVisible": p.get("baseVisible", True),
            "groups": list((p.get("groups") or {}).values()),
            "layerCount": len(p.get("layers") or []),
        }
        if include_layers:
            entry["layers"] = [summarize_layer(l) for l in (p.get("layers") or [])]
        pages_out.append(entry)

    return {
        "path": str(path),
        "savedAt": data.get("savedAt"),
        "selectedPageId": data.get("selectedPageId"),
        "sourceCount": len(sources_meta),
        "sources": sources_meta,
        "pageCount": len(data.get("pages") or []),
        "pages": pages_out,
    }


def _build_image_layer_from_file(spec: Dict[str, Any], lid: str) -> Dict[str, Any]:
    img_path = Path(str(spec["image_path"])).expanduser()
    if not img_path.is_absolute():
        img_path = (Path.cwd() / img_path).resolve()
    if not img_path.is_file():
        raise FileNotFoundError(f"Image file not found: {img_path}")

    raw = img_path.read_bytes()
    mime, _ = mimetypes.guess_type(str(img_path))
    if not mime or not mime.startswith("image/"):
        mime = "image/png"
    b64 = base64.b64encode(raw).decode("ascii")
    nat_w, nat_h = validator.detect_image_dimensions(raw, mime)
    if nat_w is None or nat_h is None:
        try:
            from PIL import Image as PilImage
            import io

            with PilImage.open(io.BytesIO(raw)) as im:
                nat_w, nat_h = im.size
        except Exception:
            nat_w, nat_h = (320, 240)

    req_w = spec.get("width", spec.get("w"))
    req_h = spec.get("height", spec.get("h"))
    max_w = float(spec.get("max_width", spec.get("maxWidth", 320.0)))

    if req_w is not None and req_h is not None:
        w, h = float(req_w), float(req_h)
    elif req_w is not None:
        w = float(req_w)
        h = round(w * (nat_h / max(1, nat_w)), 2)
    elif req_h is not None:
        h = float(req_h)
        w = round(h * (nat_w / max(1, nat_h)), 2)
    else:
        w = float(nat_w)
        h = float(nat_h)
        if w > max_w:
            scale = max_w / w
            w = round(w * scale, 2)
            h = round(h * scale, 2)

    layer: Dict[str, Any] = {
        "id": lid,
        "type": "image",
        "name": spec.get("name") or img_path.stem,
        "x": float(spec.get("x", 48.0)),
        "y": float(spec.get("y", 48.0)),
        "width": w,
        "height": h,
        "src": f"data:{mime};base64,{b64}",
        "naturalWidth": int(nat_w),
        "naturalHeight": int(nat_h),
        "preserveAspect": bool(spec.get("preserveAspect", True)),
        "borderRadius": float(spec.get("borderRadius", 0)),
        "rotation": float(spec.get("rotation", 0)),
        "opacity": float(spec.get("opacity", 1)),
        "visible": bool(spec.get("visible", True)),
        "locked": bool(spec.get("locked", False)),
        "groupId": spec.get("groupId"),
    }
    if spec.get("link"):
        layer["link"] = str(spec["link"])
    return layer


def expand_layer_spec(spec: Dict[str, Any], existing_ids: set[str], default_group_id: Optional[str] = None) -> Dict[str, Any]:
    """Expand a concise semantic layer spec into a complete PDF Layer Studio layer object."""
    if not isinstance(spec, dict):
        raise ValueError("Each layer spec must be an object.")

    ltype = spec.get("type")
    if not ltype:
        if "image_path" in spec or "src" in spec:
            ltype = "image"
        elif "startBind" in spec or "endBind" in spec or "from_layer" in spec or "x1" in spec:
            ltype = "line"
        elif "worldStrokes" in spec or "strokes" in spec:
            ltype = "draw"
        elif "text" in spec:
            ltype = "text"
        else:
            ltype = "roundedRect"

    if ltype not in VALID_LAYER_TYPES:
        raise ValueError(f"Invalid layer type '{ltype}'. Valid types: {sorted(VALID_LAYER_TYPES)}")

    raw_id = spec.get("id")
    if raw_id:
        lid = str(raw_id)
        if lid in existing_ids:
            raise ValueError(f"Duplicate layer id '{lid}' on this page.")
        existing_ids.add(lid)
    else:
        lid = make_unique_id(f"layer_{ltype}", existing_ids)

    gid = spec.get("groupId", default_group_id)

    if ltype == "image" and spec.get("image_path"):
        layer = _build_image_layer_from_file(spec, lid)
        if layer.get("groupId") is None and gid is not None:
            layer["groupId"] = gid
        return layer

    width = spec.get("width", spec.get("w"))
    height = spec.get("height", spec.get("h"))

    common: Dict[str, Any] = {
        "id": lid,
        "type": ltype,
        "name": spec.get("name") or lid,
        "rotation": float(spec.get("rotation", 0)),
        "opacity": float(spec.get("opacity", 0.45 if ltype == "highlight" else 1)),
        "visible": bool(spec.get("visible", True)),
        "locked": bool(spec.get("locked", False)),
        "groupId": gid,
    }

    if ltype == "text":
        text_val = str(spec.get("text", ""))
        fs = float(spec.get("fontSize", 16))
        lh = float(spec.get("lineHeight", 1.35))
        pad = float(spec.get("padding", 6))
        line_count = max(1, text_val.count("\n") + 1)
        default_h = round(line_count * fs * lh * 1.25 + pad * 2, 1)
        layer = {
            **common,
            "x": float(spec.get("x", 48)),
            "y": float(spec.get("y", 48)),
            "width": float(width if width is not None else 240),
            "height": float(height if height is not None else max(36.0, default_h)),
            "text": text_val,
            "fontFamily": spec.get("fontFamily", "Sarabun"),
            "fontSize": fs,
            "fontWeight": str(spec.get("fontWeight", "400")),
            "fontStyle": spec.get("fontStyle", "normal"),
            "underline": bool(spec.get("underline", False)),
            "color": spec.get("color", "#0f172a"),
            "bgColor": spec.get("bgColor", "transparent"),
            "align": spec.get("align", "left"),
            "vAlign": spec.get("vAlign", "top"),
            "lineHeight": lh,
            "padding": pad,
        }
        if spec.get("link"):
            layer["link"] = str(spec["link"])
        return layer

    if ltype in SHAPE_TYPES:
        layer = {
            **common,
            "x": float(spec.get("x", 48)),
            "y": float(spec.get("y", 48)),
            "width": float(width if width is not None else 180),
            "height": float(height if height is not None else 72),
            "fill": spec.get("fill", "#eef2ff"),
            "stroke": spec.get("stroke", "#4f46e5"),
            "strokeWidth": float(spec.get("strokeWidth", 2)),
            "borderRadius": float(spec.get("borderRadius", 14 if ltype == "roundedRect" else 0)),
            "label": str(spec.get("label", "")),
            "labelFontFamily": spec.get("labelFontFamily", "Sarabun"),
            "labelFontSize": float(spec.get("labelFontSize", 14)),
            "labelFontWeight": str(spec.get("labelFontWeight", "600")),
            "labelColor": spec.get("labelColor", "#0f172a"),
            "labelAlign": spec.get("labelAlign", "center"),
            "labelVAlign": spec.get("labelVAlign", "middle"),
        }
        if spec.get("link"):
            layer["link"] = str(spec["link"])
        return layer

    if ltype == "highlight":
        return {
            **common,
            "x": float(spec.get("x", 48)),
            "y": float(spec.get("y", 48)),
            "width": float(width if width is not None else 180),
            "height": float(height if height is not None else 24),
            "fill": spec.get("fill", "#fde047"),
            "stroke": "transparent",
            "strokeWidth": 0,
            "borderRadius": float(spec.get("borderRadius", 3)),
        }

    if ltype == "line":
        start_bind = spec.get("startBind")
        end_bind = spec.get("endBind")
        if not start_bind and spec.get("from_layer"):
            start_bind = {"layerId": spec["from_layer"], "anchor": spec.get("from_anchor", "right")}
        if not end_bind and spec.get("to_layer"):
            end_bind = {"layerId": spec["to_layer"], "anchor": spec.get("to_anchor", "left")}

        route = spec.get("route", "straight")
        layer = {
            **common,
            "x": float(spec.get("x", 0)),
            "y": float(spec.get("y", 0)),
            "width": float(width if width is not None else 20),
            "height": float(height if height is not None else 20),
            "x1": float(spec.get("x1", 0)),
            "y1": float(spec.get("y1", 0)),
            "x2": float(spec.get("x2", 100)),
            "y2": float(spec.get("y2", 0)),
            "route": route,
            "arrowStart": spec.get("arrowStart", "none"),
            "arrowEnd": spec.get("arrowEnd", "arrow"),
            "stroke": spec.get("stroke", "#475569"),
            "strokeWidth": float(spec.get("strokeWidth", 2.5)),
            "dash": spec.get("dash", "solid"),
            "startBind": start_bind,
            "endBind": end_bind,
        }
        if route == "curved":
            layer["curveStyle"] = spec.get("curveStyle", "free")
            layer["curveOffset"] = float(spec.get("curveOffset", 0.25))
            if spec.get("cp1Offset") is not None:
                layer["cp1Offset"] = spec["cp1Offset"]
            if spec.get("cp2Offset") is not None:
                layer["cp2Offset"] = spec["cp2Offset"]
        return layer

    if ltype == "draw":
        layer = {
            **common,
            "isHighlighter": bool(spec.get("isHighlighter", False)),
            "stroke": spec.get("stroke", "#1e293b"),
            "strokeWidth": float(spec.get("strokeWidth", 18 if spec.get("isHighlighter") else 3)),
            "x": float(spec.get("x", 48)),
            "y": float(spec.get("y", 48)),
            "width": float(width if width is not None else 120),
            "height": float(height if height is not None else 60),
        }
        if spec.get("isHighlighter") and "opacity" not in spec:
            layer["opacity"] = 0.45
        if "worldStrokes" in spec:
            layer["worldStrokes"] = spec["worldStrokes"]
        elif "strokes" in spec:
            layer["strokes"] = spec["strokes"]
        else:
            raise ValueError("draw layer requires 'worldStrokes' or 'strokes'.")
        return layer

    if ltype == "image":
        if not spec.get("src"):
            raise ValueError("image layer requires either 'image_path' (local file) or 'src' (data URL).")
        layer = {
            **common,
            "x": float(spec.get("x", 48)),
            "y": float(spec.get("y", 48)),
            "width": float(width if width is not None else 200),
            "height": float(height if height is not None else 150),
            "src": str(spec["src"]),
            "naturalWidth": int(spec.get("naturalWidth", width or 200)),
            "naturalHeight": int(spec.get("naturalHeight", height or 150)),
            "preserveAspect": bool(spec.get("preserveAspect", True)),
            "borderRadius": float(spec.get("borderRadius", 0)),
        }
        if spec.get("link"):
            layer["link"] = str(spec["link"])
        return layer

    raise ValueError(f"Unsupported layer type: {ltype}")


def add_layers_to_page(
    project_path: str,
    layers: List[Dict[str, Any]],
    *,
    page_id: Optional[str] = None,
    group_id: Optional[str] = None,
    group_name: Optional[str] = None,
) -> Dict[str, Any]:
    path, data = load_project(project_path)
    _, page = find_page(data, page_id=page_id)

    page.setdefault("groups", {})
    page.setdefault("layers", [])

    if group_id:
        if group_id not in page["groups"]:
            page["groups"][group_id] = {
                "id": group_id,
                "name": group_name or group_id,
                "collapsed": False,
            }

    existing_ids = {str(l.get("id")) for l in page["layers"] if isinstance(l, dict) and l.get("id")}
    added_ids: List[str] = []

    for spec in layers:
        layer_gid = spec.get("groupId", group_id)
        if layer_gid and layer_gid not in page["groups"]:
            page["groups"][layer_gid] = {
                "id": layer_gid,
                "name": group_name or layer_gid,
                "collapsed": False,
            }
        built = expand_layer_spec(spec, existing_ids, default_group_id=group_id)
        page["layers"].append(built)
        added_ids.append(built["id"])

    meta = save_project(path, data, fix=True)
    meta["pageId"] = page["id"]
    meta["addedLayerIds"] = added_ids
    return meta


def connect_layers_on_page(
    project_path: str,
    connections: List[Dict[str, Any]],
    *,
    page_id: Optional[str] = None,
) -> Dict[str, Any]:
    layer_specs: List[Dict[str, Any]] = []
    for c in connections:
        spec: Dict[str, Any] = {
            "type": "line",
            "id": c.get("id"),
            "name": c.get("name") or f"{c.get('from_layer')} -> {c.get('to_layer')}",
            "startBind": {
                "layerId": c["from_layer"],
                "anchor": c.get("from_anchor", "right"),
            },
            "endBind": {
                "layerId": c["to_layer"],
                "anchor": c.get("to_anchor", "left"),
            },
            "route": c.get("route", "elbow"),
            "arrowStart": c.get("arrow_start", c.get("arrowStart", "none")),
            "arrowEnd": c.get("arrow_end", c.get("arrowEnd", "arrow")),
            "stroke": c.get("stroke", "#475569"),
            "strokeWidth": float(c.get("stroke_width", c.get("strokeWidth", 2.5))),
            "dash": c.get("dash", "solid"),
            "groupId": c.get("group_id", c.get("groupId")),
        }
        if spec["route"] == "curved":
            spec["curveStyle"] = c.get("curve_style", c.get("curveStyle", "free"))
            spec["curveOffset"] = float(c.get("curve_offset", c.get("curveOffset", 0.25)))
        layer_specs.append(spec)
    return add_layers_to_page(project_path, layer_specs, page_id=page_id)


def update_layers_in_project(
    project_path: str,
    updates: Dict[str, Any],
    *,
    page_id: Optional[str] = None,
    layer_ids: Optional[List[str]] = None,
    group_id: Optional[str] = None,
    layer_type: Optional[str] = None,
    dx: float = 0.0,
    dy: float = 0.0,
) -> Dict[str, Any]:
    path, data = load_project(project_path)
    if page_id == "*":
        target_pages = data.get("pages") or []
    else:
        _, p = find_page(data, page_id=page_id)
        target_pages = [p]

    id_set = set(layer_ids) if layer_ids else None
    updated_count = 0
    updated_ids: List[str] = []

    alias_map = {"w": "width", "h": "height"}
    normalized_updates = {alias_map.get(k, k): v for k, v in (updates or {}).items()}

    for page in target_pages:
        for layer in page.get("layers") or []:
            if id_set is not None and layer.get("id") not in id_set:
                continue
            if group_id is not None and layer.get("groupId") != group_id:
                continue
            if layer_type is not None and layer.get("type") != layer_type:
                continue

            for k, v in normalized_updates.items():
                if k == "id":
                    continue
                layer[k] = v

            if dx or dy:
                if layer.get("type") == "line":
                    if not layer.get("startBind"):
                        layer["x1"] = round(float(layer.get("x1", 0)) + dx, 3)
                        layer["y1"] = round(float(layer.get("y1", 0)) + dy, 3)
                    if not layer.get("endBind"):
                        layer["x2"] = round(float(layer.get("x2", 0)) + dx, 3)
                        layer["y2"] = round(float(layer.get("y2", 0)) + dy, 3)
                else:
                    layer["x"] = round(float(layer.get("x", 0)) + dx, 3)
                    layer["y"] = round(float(layer.get("y", 0)) + dy, 3)

            updated_count += 1
            updated_ids.append(f"{page.get('id')}:{layer.get('id')}")

    meta = save_project(path, data, fix=True)
    meta["updatedCount"] = updated_count
    meta["updatedLayers"] = updated_ids
    return meta


def delete_layers_from_page(
    project_path: str,
    layer_ids: List[str],
    *,
    page_id: Optional[str] = None,
) -> Dict[str, Any]:
    path, data = load_project(project_path)
    _, page = find_page(data, page_id=page_id)
    remove_set = set(layer_ids)

    orig_layers = page.get("layers") or []
    kept = [l for l in orig_layers if l.get("id") not in remove_set]
    removed_count = len(orig_layers) - len(kept)

    # Clear broken connector bindings pointing to deleted layers
    for l in kept:
        if l.get("type") == "line":
            sb = l.get("startBind")
            if isinstance(sb, dict) and sb.get("layerId") in remove_set:
                l["startBind"] = None
            eb = l.get("endBind")
            if isinstance(eb, dict) and eb.get("layerId") in remove_set:
                l["endBind"] = None

    page["layers"] = kept
    # Cleanup empty groups
    used_groups = {l.get("groupId") for l in kept if l.get("groupId")}
    page["groups"] = {gid: grp for gid, grp in (page.get("groups") or {}).items() if gid in used_groups}

    meta = save_project(path, data, fix=True)
    meta["removedCount"] = removed_count
    return meta


def arrange_layers_on_page(
    project_path: str,
    layer_ids: List[str],
    action: str,
    *,
    page_id: Optional[str] = None,
    gap: float = 20.0,
    columns: int = 2,
    start_x: Optional[float] = None,
    start_y: Optional[float] = None,
) -> Dict[str, Any]:
    """Align, distribute, lay out in row/column/grid, or change Z-order of layers."""
    path, data = load_project(project_path)
    _, page = find_page(data, page_id=page_id)
    layers = page.get("layers") or []
    by_id = {l.get("id"): l for l in layers}

    selected = [by_id[lid] for lid in layer_ids if lid in by_id]
    if not selected:
        raise ValueError("No matching layer_ids found on page.")

    act = action.strip().lower()
    if act == "bring_to_front":
        id_set = set(layer_ids)
        page["layers"] = [l for l in layers if l.get("id") not in id_set] + [
            l for l in layers if l.get("id") in id_set
        ]
    elif act == "send_to_back":
        id_set = set(layer_ids)
        page["layers"] = [l for l in layers if l.get("id") in id_set] + [
            l for l in layers if l.get("id") not in id_set
        ]
    else:
        non_lines = [l for l in selected if l.get("type") != "line"]
        if not non_lines:
            raise ValueError(f"Action '{act}' requires non-line layers.")

        if act == "align_left":
            ref = min(float(l["x"]) for l in non_lines)
            for l in non_lines:
                l["x"] = round(ref, 3)
        elif act == "align_right":
            ref = max(float(l["x"]) + float(l["width"]) for l in non_lines)
            for l in non_lines:
                l["x"] = round(ref - float(l["width"]), 3)
        elif act == "align_center_x":
            min_x = min(float(l["x"]) for l in non_lines)
            max_x = max(float(l["x"]) + float(l["width"]) for l in non_lines)
            cx = (min_x + max_x) / 2.0
            for l in non_lines:
                l["x"] = round(cx - float(l["width"]) / 2.0, 3)
        elif act == "align_top":
            ref = min(float(l["y"]) for l in non_lines)
            for l in non_lines:
                l["y"] = round(ref, 3)
        elif act == "align_bottom":
            ref = max(float(l["y"]) + float(l["height"]) for l in non_lines)
            for l in non_lines:
                l["y"] = round(ref - float(l["height"]), 3)
        elif act == "align_center_y":
            min_y = min(float(l["y"]) for l in non_lines)
            max_y = max(float(l["y"]) + float(l["height"]) for l in non_lines)
            cy = (min_y + max_y) / 2.0
            for l in non_lines:
                l["y"] = round(cy - float(l["height"]) / 2.0, 3)
        elif act == "distribute_h":
            ordered = sorted(non_lines, key=lambda l: float(l["x"]))
            if len(ordered) >= 3:
                first_x = float(ordered[0]["x"])
                last_end = float(ordered[-1]["x"]) + float(ordered[-1]["width"])
                total_w = sum(float(l["width"]) for l in ordered)
                spacing = (last_end - first_x - total_w) / (len(ordered) - 1)
                cur = first_x
                for l in ordered:
                    l["x"] = round(cur, 3)
                    cur += float(l["width"]) + spacing
        elif act == "distribute_v":
            ordered = sorted(non_lines, key=lambda l: float(l["y"]))
            if len(ordered) >= 3:
                first_y = float(ordered[0]["y"])
                last_end = float(ordered[-1]["y"]) + float(ordered[-1]["height"])
                total_h = sum(float(l["height"]) for l in ordered)
                spacing = (last_end - first_y - total_h) / (len(ordered) - 1)
                cur = first_y
                for l in ordered:
                    l["y"] = round(cur, 3)
                    cur += float(l["height"]) + spacing
        elif act == "row":
            cur_x = float(start_x if start_x is not None else non_lines[0]["x"])
            base_y = float(start_y if start_y is not None else non_lines[0]["y"])
            for l in non_lines:
                l["x"] = round(cur_x, 3)
                l["y"] = round(base_y, 3)
                cur_x += float(l["width"]) + float(gap)
        elif act == "column":
            base_x = float(start_x if start_x is not None else non_lines[0]["x"])
            cur_y = float(start_y if start_y is not None else non_lines[0]["y"])
            for l in non_lines:
                l["x"] = round(base_x, 3)
                l["y"] = round(cur_y, 3)
                cur_y += float(l["height"]) + float(gap)
        elif act == "grid":
            cols = max(1, int(columns))
            sx = float(start_x if start_x is not None else non_lines[0]["x"])
            sy = float(start_y if start_y is not None else non_lines[0]["y"])
            col_widths = [0.0] * cols
            row_count = (len(non_lines) + cols - 1) // cols
            row_heights = [0.0] * row_count
            for idx, l in enumerate(non_lines):
                r, c = divmod(idx, cols)
                col_widths[c] = max(col_widths[c], float(l["width"]))
                row_heights[r] = max(row_heights[r], float(l["height"]))
            for idx, l in enumerate(non_lines):
                r, c = divmod(idx, cols)
                lx = sx + sum(col_widths[:c]) + c * float(gap)
                ly = sy + sum(row_heights[:r]) + r * float(gap)
                l["x"] = round(lx, 3)
                l["y"] = round(ly, 3)
        else:
            raise ValueError(
                f"Unknown arrange action '{action}'. Valid: align_left, align_center_x, align_right, "
                "align_top, align_center_y, align_bottom, distribute_h, distribute_v, row, column, "
                "grid, bring_to_front, send_to_back"
            )

    meta = save_project(path, data, fix=True)
    meta["action"] = act
    meta["affectedIds"] = [l.get("id") for l in selected]
    return meta


def manage_project_pages(
    project_path: str,
    action: str,
    *,
    page_id: Optional[str] = None,
    preset: str = "a4-portrait",
    width: Optional[float] = None,
    height: Optional[float] = None,
    page_label: Optional[str] = None,
    rotation: Optional[int] = None,
    insert_index: Optional[int] = None,
    target_order: Optional[List[str]] = None,
) -> Dict[str, Any]:
    path, data = load_project(project_path)
    pages = data.setdefault("pages", [])
    existing_pids = {str(p.get("id")) for p in pages if p.get("id")}
    act = action.strip().lower()

    if act == "add_blank":
        bw, bh, label = resolve_preset(preset, width, height, page_label)
        pid = make_unique_id("page", existing_pids)
        new_page = {
            "id": pid,
            "sourceId": None,
            "sourcePageIndex": -1,
            "intrinsicRotation": 0,
            "baseWidth": bw,
            "baseHeight": bh,
            "pageLabel": label,
            "rotation": 0,
            "baseVisible": True,
            "groups": {},
            "layers": [],
        }
        if insert_index is not None and 0 <= insert_index <= len(pages):
            pages.insert(insert_index, new_page)
        else:
            pages.append(new_page)
        data["selectedPageId"] = pid
        meta = save_project(path, data, fix=True)
        meta["createdPageId"] = pid
        return meta

    if act == "duplicate":
        idx, src_page = find_page(data, page_id=page_id)
        clone = copy.deepcopy(src_page)
        new_pid = make_unique_id("page", existing_pids)
        clone["id"] = new_pid
        pages.insert(idx + 1, clone)
        data["selectedPageId"] = new_pid
        meta = save_project(path, data, fix=True)
        meta["createdPageId"] = new_pid
        return meta

    if act == "delete":
        if len(pages) <= 1:
            raise ValueError("Cannot delete the last remaining page in a project.")
        idx, target = find_page(data, page_id=page_id)
        pages.pop(idx)
        if data.get("selectedPageId") == target.get("id"):
            data["selectedPageId"] = pages[min(idx, len(pages) - 1)]["id"]
        meta = save_project(path, data, fix=True)
        meta["deletedPageId"] = target.get("id")
        return meta

    if act == "rotate":
        _, target = find_page(data, page_id=page_id)
        rot = int(rotation if rotation is not None else 90) % 360
        if rot not in (0, 90, 180, 270):
            raise ValueError("rotation must be 0, 90, 180, or 270.")
        target["rotation"] = rot
        meta = save_project(path, data, fix=True)
        meta["pageId"] = target["id"]
        meta["rotation"] = rot
        return meta

    if act == "resize":
        _, target = find_page(data, page_id=page_id)
        if target.get("sourceId") is not None:
            raise ValueError("Only blank pages can be resized directly.")
        bw, bh, label = resolve_preset(preset, width, height, page_label)
        target["baseWidth"] = bw
        target["baseHeight"] = bh
        if page_label:
            target["pageLabel"] = page_label
        else:
            target["pageLabel"] = label
        meta = save_project(path, data, fix=True)
        meta["pageId"] = target["id"]
        return meta

    if act == "set_label":
        _, target = find_page(data, page_id=page_id)
        target["pageLabel"] = str(page_label or "")
        meta = save_project(path, data, fix=True)
        meta["pageId"] = target["id"]
        return meta

    if act == "reorder":
        if not target_order:
            raise ValueError("target_order (list of page IDs) is required for reorder.")
        by_id = {p["id"]: p for p in pages}
        if set(target_order) != set(by_id.keys()) or len(target_order) != len(pages):
            raise ValueError(f"target_order must contain every page id exactly once: {list(by_id.keys())}")
        data["pages"] = [by_id[pid] for pid in target_order]
        meta = save_project(path, data, fix=True)
        meta["order"] = target_order
        return meta

    raise ValueError(
        f"Unknown page action '{action}'. Valid: add_blank, duplicate, delete, rotate, resize, set_label, reorder"
    )


def import_pdf_into_project(
    pdf_path: str,
    project_path: str,
    *,
    mode: str = "replace",
    color: Optional[str] = None,
    overwrite: bool = True,
) -> Dict[str, Any]:
    """
    Import a local PDF file into a new or existing `.pdflayer.json` project,
    preserving exact page dimensions and intrinsic rotation.
    """
    src_pdf = Path(pdf_path).expanduser()
    if not src_pdf.is_absolute():
        src_pdf = (Path.cwd() / src_pdf).resolve()
    if not src_pdf.is_file():
        raise FileNotFoundError(f"PDF file not found: {src_pdf}")

    raw_bytes = src_pdf.read_bytes()
    reader = PdfReader(str(src_pdf))
    num_pages = len(reader.pages)
    if num_pages == 0:
        raise ValueError(f"PDF has 0 pages: {src_pdf}")

    proj_path = resolve_project_path(project_path)
    if mode == "append" and proj_path.is_file():
        _, data = load_project(str(proj_path))
    else:
        if proj_path.exists() and not overwrite and mode != "append":
            raise FileExistsError(f"Project file already exists: {proj_path} (set overwrite=True or mode='append')")
        data = {
            "format": PROJECT_FORMAT,
            "version": 1,
            "savedAt": now_iso(),
            "sourceOrder": [],
            "sources": {},
            "selectedPageId": None,
            "pages": [],
        }

    existing_sids = set((data.get("sources") or {}).keys())
    sid = make_unique_id("src", existing_sids)
    chosen_color = color or SOURCE_PALETTE[len(data.get("sourceOrder") or []) % len(SOURCE_PALETTE)]

    data.setdefault("sources", {})[sid] = {
        "id": sid,
        "name": src_pdf.name,
        "color": chosen_color,
        "pageCount": num_pages,
        "bytesBase64": base64.b64encode(raw_bytes).decode("ascii"),
    }
    data.setdefault("sourceOrder", []).append(sid)

    existing_pids = {str(p.get("id")) for p in data.get("pages") or [] if p.get("id")}
    added_pages: List[Dict[str, Any]] = []

    for idx, pdf_page in enumerate(reader.pages):
        box = pdf_page.cropbox or pdf_page.mediabox
        raw_w = float(box.width)
        raw_h = float(box.height)
        rot = int(pdf_page.get("/Rotate", 0) or 0) % 360
        # Match pdf.js viewport({ scale: 1 }) effective width/height when rotated 90/270
        if rot in (90, 270):
            bw, bh = raw_h, raw_w
        else:
            bw, bh = raw_w, raw_h
        pid = make_unique_id("page", existing_pids)
        page_obj = {
            "id": pid,
            "sourceId": sid,
            "sourcePageIndex": idx,
            "intrinsicRotation": rot,
            "baseWidth": round(bw, 2),
            "baseHeight": round(bh, 2),
            "pageLabel": f"{src_pdf.stem} p.{idx + 1}",
            "rotation": 0,
            "baseVisible": True,
            "groups": {},
            "layers": [],
        }
        data.setdefault("pages", []).append(page_obj)
        added_pages.append({"id": pid, "width": page_obj["baseWidth"], "height": page_obj["baseHeight"], "intrinsicRotation": rot})

    if not data.get("selectedPageId") and data["pages"]:
        data["selectedPageId"] = data["pages"][0]["id"]

    meta = save_project(proj_path, data, fix=True)
    meta["sourceId"] = sid
    meta["importedPages"] = added_pages
    return meta


def discover_project_files(directory: Optional[str] = None, limit: int = 30) -> List[str]:
    """Find `.pdflayer.json` project files in the given directory (or cwd / repo root)."""
    roots: List[Path] = []
    if directory:
        roots.append(resolve_project_path(directory))
    else:
        cwd = Path.cwd().resolve()
        roots.append(cwd)
        if REPO_ROOT != cwd:
            roots.append(REPO_ROOT)

    found: List[str] = []
    seen: set[str] = set()
    skip_dirs = {".git", ".venv", "venv", "node_modules", "dist", "__pycache__"}

    for root in roots:
        if not root.is_dir():
            continue
        for item in sorted(root.iterdir()):
            if item.is_file() and item.name.endswith(".pdflayer.json"):
                s = str(item.resolve())
                if s not in seen:
                    seen.add(s)
                    found.append(s)
            elif item.is_dir() and item.name not in skip_dirs:
                try:
                    for sub in sorted(item.glob("*.pdflayer.json")):
                        s = str(sub.resolve())
                        if s not in seen:
                            seen.add(s)
                            found.append(s)
                except OSError:
                    pass
            if len(found) >= limit:
                return found[:limit]
    return found[:limit]


def apply_app_layer_changes(
    project_path: str,
    page_id: str,
    changes: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """Apply interactive UI edits (update, add, delete, zorder) eagerly and return synced page."""
    path, data = load_project(project_path)
    _, page = find_page(data, page_id=page_id)
    layers = page.setdefault("layers", [])
    existing_ids = {str(l.get("id")) for l in layers if isinstance(l, dict) and l.get("id")}
    selected_layer_id: Optional[str] = None

    for ch in changes or []:
        if not isinstance(ch, dict):
            continue
        op = str(ch.get("op") or "").lower()

        if op == "update":
            lid = ch.get("layerId")
            props = ch.get("props") or {}
            for l in layers:
                if l.get("id") == lid:
                    for k, v in props.items():
                        if k == "id":
                            continue
                        l[k] = v
                    selected_layer_id = lid
                    break

        elif op == "add":
            spec = ch.get("spec") or {}
            built = expand_layer_spec(spec, existing_ids)
            layers.append(built)
            selected_layer_id = built["id"]

        elif op == "delete":
            lid = ch.get("layerId")
            page["layers"] = [l for l in layers if l.get("id") != lid]
            layers = page["layers"]
            for l in layers:
                if l.get("type") == "line":
                    if isinstance(l.get("startBind"), dict) and l["startBind"].get("layerId") == lid:
                        l["startBind"] = None
                    if isinstance(l.get("endBind"), dict) and l["endBind"].get("layerId") == lid:
                        l["endBind"] = None

        elif op == "zorder":
            lid = ch.get("layerId")
            direction = str(ch.get("direction") or "front").lower()
            target = next((l for l in layers if l.get("id") == lid), None)
            if target is not None:
                rest = [l for l in layers if l.get("id") != lid]
                page["layers"] = (rest + [target]) if direction == "front" else ([target] + rest)
                layers = page["layers"]
                selected_layer_id = lid

    meta = save_project(path, data, fix=True)
    _, updated_page = find_page(data, page_id=page_id)
    ew, eh = validator.get_effective_page_size(updated_page)
    return {
        "ok": True,
        "path": meta["path"],
        "pageWidth": ew,
        "pageHeight": eh,
        "page": updated_page,
        "selectedLayerId": selected_layer_id,
        "warnings": meta["warnings"],
    }


def validate_project_file(project_path: str, *, fix: bool = True, strict: bool = False) -> Dict[str, Any]:
    path, data = load_project(project_path)
    errors, warnings, modified = validator.validate_and_fix(data, fix=fix)
    if fix and modified and not errors:
        path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    passed = (not errors) and (not (strict and warnings))
    return {
        "passed": passed,
        "path": str(path),
        "fixed": bool(fix and modified and not errors),
        "errors": errors,
        "warnings": warnings,
        "pageCount": len(data.get("pages") or []),
        "layerCount": sum(len(p.get("layers") or []) for p in (data.get("pages") or [])),
    }
