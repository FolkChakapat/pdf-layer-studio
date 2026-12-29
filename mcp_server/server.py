#!/usr/bin/env python3
"""
PDF Layer Studio — Local Python MCP Server (Option 1 + 2).

Combines:
  1. Token-efficient semantic authoring, surgical multi-layer edits, layout/alignment,
     connector auto-sync, asset embedding, and base64-free project inspection.
  2. Visual headless Chromium rendering (PNG previews returned directly as MCP ImageContent
     so LLMs can visually inspect and fix layouts), PDF text-box coordinate extraction,
     and high-DPI PDF / JPG export powered by the repository's exact frontend engine.

Run via stdio (default for Claude Desktop, Cursor, Antigravity, VS Code):
  python -m mcp_server
  python mcp_server/server.py

Or Streamable HTTP:
  python -m mcp_server --transport streamable-http --port 8765
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Dict, List, Optional

# Ensure sibling imports work when executed directly as `python mcp_server/server.py`
if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import mcp.types as types

try:
    from mcp.server.mcpserver import Image, MCPServer as _MCPServer
    _MCP_V2 = True
except ImportError:
    from mcp.server.fastmcp import FastMCP as _MCPServer, Image
    _MCP_V2 = False

from mcp_server.headless_bridge import find_chromium_executable, get_bridge
from mcp_server.project_engine import (
    PAGE_PRESETS,
    REPO_ROOT,
    SCHEMA_MD_PATH,
    SHAPE_TYPES,
    SUPPORTED_FONTS,
    add_layers_to_page,
    apply_app_layer_changes,
    arrange_layers_on_page,
    connect_layers_on_page,
    create_project_file,
    delete_layers_from_page,
    discover_project_files,
    find_page,
    import_pdf_into_project,
    inspect_project_summary,
    load_project,
    manage_project_pages,
    resolve_project_path,
    update_layers_in_project,
    validate_project_file,
    validator,
)


@asynccontextmanager
async def _lifespan(_app: _MCPServer):
    try:
        yield
    finally:
        await get_bridge().close()


mcp = _MCPServer(
    "pdf-layer-studio",
    instructions=(
        "PDF Layer Studio MCP Server for creating, editing, visually previewing, and "
        "exporting `.pdflayer.json` projects and annotated PDFs. Use `create_project` or "
        "`import_pdf_as_project` to start, `add_layers`/`connect_layers`/`update_layers`/"
        "`arrange_layers` for token-efficient edits (defaults and base64 are handled by "
        "the server), `inspect_project` for base64-free summaries, `render_page_preview` "
        "to visually verify layout/Thai typography before finishing, and `export_pdf` or "
        "`export_jpg` for final deliverables."
    ),
    lifespan=_lifespan,
)


def _as_json(obj: Any) -> str:
    return json.dumps(obj, ensure_ascii=False, indent=2)


# =============================================================================
# Part 1: Semantic Authoring & Token-Efficient Inspection Tools
# =============================================================================


@mcp.tool()
def create_project(
    project_path: str,
    preset: str = "a4-portrait",
    width: Optional[float] = None,
    height: Optional[float] = None,
    page_label: Optional[str] = None,
    overwrite: bool = False,
) -> str:
    """Create a new `.pdflayer.json` project with one blank page.

    Presets: a4-portrait, a4-landscape, ppt-16-9 (16:9), ppt-4-3 (4:3),
    a3-portrait, a5-portrait, us-letter, square-1-1 (or pass custom width & height in pt).
    """
    res = create_project_file(
        project_path,
        preset=preset,
        width=width,
        height=height,
        page_label=page_label,
        overwrite=overwrite,
    )
    return _as_json(res)


@mcp.tool()
def inspect_project(
    project_path: str,
    page_id: Optional[str] = None,
    include_layers: bool = True,
) -> str:
    """Inspect a `.pdflayer.json` project with ALL base64 PDF/image payloads stripped.

    Returns page sizes, source metadata, groups, and concise layer summaries so you can
    inspect and edit large projects without consuming context window tokens.
    """
    res = inspect_project_summary(project_path, page_id=page_id, include_layers=include_layers)
    return _as_json(res)


@mcp.tool()
def manage_pages(
    project_path: str,
    action: str,
    page_id: Optional[str] = None,
    preset: str = "a4-portrait",
    width: Optional[float] = None,
    height: Optional[float] = None,
    page_label: Optional[str] = None,
    rotation: Optional[int] = None,
    insert_index: Optional[int] = None,
    target_order: Optional[List[str]] = None,
) -> str:
    """Manage project pages: add_blank, duplicate, delete, rotate, resize, set_label, reorder."""
    res = manage_project_pages(
        project_path,
        action,
        page_id=page_id,
        preset=preset,
        width=width,
        height=height,
        page_label=page_label,
        rotation=rotation,
        insert_index=insert_index,
        target_order=target_order,
    )
    return _as_json(res)


@mcp.tool()
def add_layers(
    project_path: str,
    layers: List[Dict[str, Any]],
    page_id: Optional[str] = None,
    group_id: Optional[str] = None,
    group_name: Optional[str] = None,
) -> str:
    """Add one or more layers to a page using concise semantic specs (server fills all defaults).

    Supported types: text, rect, roundedRect, ellipse, triangle, diamond, hexagon, star,
    blockArrow, callout, database, highlight, draw (accepts worldStrokes), line (accepts
    startBind/endBind or from_layer/to_layer), and image (pass local `image_path` to auto-embed
    base64 with natural aspect ratio). Supports shorthand `w`/`h` for `width`/`height` and
    optional clickable `link` URL on text, image, and shape layers.
    """
    res = add_layers_to_page(
        project_path,
        layers,
        page_id=page_id,
        group_id=group_id,
        group_name=group_name,
    )
    return _as_json(res)


@mcp.tool()
def connect_layers(
    project_path: str,
    connections: List[Dict[str, Any]],
    page_id: Optional[str] = None,
) -> str:
    """Connect existing layers with smart magnetic connectors (endpoints auto-computed).

    Each item in `connections`: {from_layer, to_layer, from_anchor?, to_anchor?, route?,
    arrow_start?, arrow_end?, stroke?, stroke_width?, dash?, curve_style?, curve_offset?,
    id?, name?, group_id?}. Anchors: top|right|bottom|left|center. Routes: straight|elbow|curved.
    """
    res = connect_layers_on_page(project_path, connections, page_id=page_id)
    return _as_json(res)


@mcp.tool()
def update_layers(
    project_path: str,
    updates: Dict[str, Any],
    page_id: Optional[str] = None,
    layer_ids: Optional[List[str]] = None,
    group_id: Optional[str] = None,
    layer_type: Optional[str] = None,
    dx: float = 0.0,
    dy: float = 0.0,
) -> str:
    """Surgically update properties and/or nudge (dx, dy) matching layers without rewriting the file.

    Pass `page_id="*"` to update matching layers across ALL pages (e.g., restyle headers/footers).
    Bound connectors automatically re-sync when target shapes move or resize.
    """
    res = update_layers_in_project(
        project_path,
        updates,
        page_id=page_id,
        layer_ids=layer_ids,
        group_id=group_id,
        layer_type=layer_type,
        dx=dx,
        dy=dy,
    )
    return _as_json(res)


@mcp.tool()
def delete_layers(
    project_path: str,
    layer_ids: List[str],
    page_id: Optional[str] = None,
) -> str:
    """Delete one or more layers from a page and clean up orphaned connector bindings/groups."""
    res = delete_layers_from_page(project_path, layer_ids, page_id=page_id)
    return _as_json(res)


@mcp.tool()
def arrange_layers(
    project_path: str,
    layer_ids: List[str],
    action: str,
    page_id: Optional[str] = None,
    gap: float = 20.0,
    columns: int = 2,
    start_x: Optional[float] = None,
    start_y: Optional[float] = None,
) -> str:
    """Align, distribute, lay out, or reorder Z-index of layers, then auto-sync connectors.

    Actions: align_left, align_center_x, align_right, align_top, align_center_y, align_bottom,
    distribute_h, distribute_v, row, column, grid, bring_to_front, send_to_back.
    """
    res = arrange_layers_on_page(
        project_path,
        layer_ids,
        action,
        page_id=page_id,
        gap=gap,
        columns=columns,
        start_x=start_x,
        start_y=start_y,
    )
    return _as_json(res)


@mcp.tool()
def validate_project(
    project_path: str,
    fix: bool = True,
    strict: bool = False,
) -> str:
    """Validate and optionally auto-fix a `.pdflayer.json` file using the canonical validator."""
    res = validate_project_file(project_path, fix=fix, strict=strict)
    return _as_json(res)


# =============================================================================
# Part 2: Visual Headless Preview, PDF Import & High-DPI Export Tools
# =============================================================================


@mcp.tool()
def import_pdf_as_project(
    pdf_path: str,
    project_path: str,
    mode: str = "replace",
    color: Optional[str] = None,
    overwrite: bool = True,
) -> str:
    """Import a local PDF into a new (`mode="replace"`) or existing (`mode="append"`) `.pdflayer.json` project.

    Embeds the PDF bytes in `sources` and creates pages with exact dimensions and rotation.
    """
    res = import_pdf_into_project(
        pdf_path,
        project_path,
        mode=mode,
        color=color,
        overwrite=overwrite,
    )
    return _as_json(res)


@mcp.tool()
async def inspect_pdf_page_text(
    project_path: str,
    page_index: int = 0,
    page_id: Optional[str] = None,
) -> str:
    """Extract text items with exact top-left (x, y, width, height) coordinates from a PDF-backed page.

    Ideal for placing Smart Whiteouts, highlights, signatures, or form text accurately over an existing PDF.
    """
    _, data = load_project(project_path)
    idx, _ = find_page(data, page_id=page_id, page_index=page_index if page_id is None else None)
    meta, _ = await get_bridge().run_job("inspect_pdf_text", data, {"pageIndex": idx})
    return _as_json(meta)


@mcp.tool()
async def render_page_preview(
    project_path: str,
    page_index: int = 0,
    page_id: Optional[str] = None,
    scale: float = 1.5,
    show_grid: bool = False,
    save_png_path: Optional[str] = None,
) -> List[Any]:
    """Render a page via the real PDF Layer Studio engine in headless Chromium and return a PNG image.

    Returns both metadata and an inline PNG image so you can visually inspect Thai typography,
    overflow/clipping, connector routing, and overall visual balance. Set `show_grid=True` to
    overlay a 50pt/100pt coordinate ruler for precision placement (not saved to the project).
    """
    _, data = load_project(project_path)
    idx, _ = find_page(data, page_id=page_id, page_index=page_index if page_id is None else None)
    meta, png_bytes = await get_bridge().run_job(
        "render_png",
        data,
        {"pageIndex": idx, "scale": scale, "showGrid": show_grid},
    )
    if not png_bytes:
        raise RuntimeError("Headless renderer returned empty PNG payload.")

    saved_to = None
    if save_png_path:
        out_p = resolve_project_path(save_png_path)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_bytes(png_bytes)
        saved_to = str(out_p)

    summary = {
        "pageId": meta.get("pageId"),
        "pageIndex": idx,
        "pageSizePt": [meta.get("pageWidth"), meta.get("pageHeight")],
        "imageSizePx": [meta.get("pixelWidth"), meta.get("pixelHeight")],
        "effectiveScale": meta.get("effectiveScale"),
        "showGrid": show_grid,
        "savedPngPath": saved_to,
    }
    return [
        types.TextContent(type="text", text=_as_json(summary)),
        Image(data=png_bytes, format="png").to_image_content(),
    ]


@mcp.tool()
async def export_pdf(
    project_path: str,
    output_pdf_path: str,
    dpi_scale: int = 3,
    page_ids: Optional[List[str]] = None,
) -> str:
    """Export a `.pdflayer.json` project to a high-DPI merged PDF via PDF Layer Studio's real export engine.

    Preserves base PDF pages as vectors, composites visible layers at 1x-4x DPI (default 3x),
    and embeds clickable PDF URI Link Annotations for layers with `link`.
    """
    _, data = load_project(project_path)
    meta, pdf_bytes = await get_bridge().run_job(
        "export_pdf",
        data,
        {"dpiScale": dpi_scale, "pageIds": page_ids},
        timeout=180.0,
    )
    if not pdf_bytes:
        raise RuntimeError("Headless PDF export returned empty payload.")

    out_path = resolve_project_path(output_pdf_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(pdf_bytes)

    return _as_json(
        {
            "ok": True,
            "outputPdfPath": str(out_path),
            "pageCount": meta.get("pageCount"),
            "dpiScale": meta.get("dpiScale"),
            "bytes": len(pdf_bytes),
        }
    )


@mcp.tool()
async def export_jpg(
    project_path: str,
    output_dir: str,
    dpi_scale: float = 2.0,
    quality: float = 0.92,
    page_ids: Optional[List[str]] = None,
    base_name: Optional[str] = None,
) -> str:
    """Export one or more pages of a `.pdflayer.json` project as high-DPI JPEG files."""
    proj_path, data = load_project(project_path)
    pages = data.get("pages") or []
    if page_ids:
        target_indices = [i for i, p in enumerate(pages) if p.get("id") in set(page_ids)]
    else:
        target_indices = list(range(len(pages)))
    if not target_indices:
        raise ValueError("No matching pages to export.")

    out_dir = resolve_project_path(output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    stem = base_name or proj_path.name.replace(".pdflayer.json", "").replace(".json", "")
    pad = max(2, len(str(len(target_indices))))

    exported: List[Dict[str, Any]] = []
    bridge = get_bridge()
    for out_i, p_idx in enumerate(target_indices, start=1):
        meta, jpg_bytes = await bridge.run_job(
            "export_jpg",
            data,
            {"pageIndex": p_idx, "dpiScale": dpi_scale, "quality": quality},
        )
        if not jpg_bytes:
            raise RuntimeError(f"Empty JPEG output for page index {p_idx}")
        fname = f"{stem}.jpg" if len(target_indices) == 1 else f"{stem}-page-{str(out_i).zfill(pad)}.jpg"
        fpath = out_dir / fname
        fpath.write_bytes(jpg_bytes)
        exported.append({"pageId": meta.get("pageId"), "path": str(fpath), "bytes": len(jpg_bytes)})

    return _as_json({"ok": True, "count": len(exported), "files": exported})


# =============================================================================
# Part 3: Interactive MCP App (SEP-1865 + Antigravity Side Pane & Global View)
# =============================================================================

APP_URI = "ui://pdf-layer-studio/studio.html"
APP_HTML_PATH = Path(__file__).resolve().parent / "studio_app.html"

APP_RESOURCE_META: Dict[str, Any] = {
    "ui": {
        "prefersBorder": True,
        "csp": {
            "resourceDomains": [
                "https://fonts.googleapis.com",
                "https://fonts.gstatic.com",
            ],
        },
    },
}

STUDIO_PANE_META: Dict[str, Any] = {
    "ui": {"resourceUri": APP_URI},
    "com.google.antigravity/ui": {
        "entrypoints": [
            {"type": "aux_pane", "title": "PDF Layer Studio", "hideFloatingComposer": True},
            {"type": "global", "title": "PDF Layer Studio"},
        ]
    },
}

APP_ONLY_META: Dict[str, Any] = {"ui": {"visibility": ["app"]}}


@mcp.tool(
    title="Open PDF Layer Studio Canvas",
    meta=STUDIO_PANE_META,
)
def open_studio_canvas(
    project_path: Optional[str] = None,
    page_index: int = 0,
) -> Dict[str, Any]:
    """Open or refresh the Interactive PDF Layer Studio Canvas MCP App (in-chat / side pane / global).

    All arguments are optional so users can also launch it directly from the side pane '+' menu
    or sidebar. Calling this tool again after editing layers refreshes the open canvas in place.
    """
    available = discover_project_files()
    resolved_path: Optional[str] = None
    page_count = 0
    layer_count = 0

    if project_path:
        p, data = load_project(project_path)
        resolved_path = str(p)
        page_count = len(data.get("pages") or [])
        idx, page = find_page(data, page_index=max(0, min(page_index, max(0, page_count - 1))))
        page_index = idx
        layer_count = len(page.get("layers") or [])
        if resolved_path not in available:
            available.insert(0, resolved_path)
    elif available:
        resolved_path = available[0]
        try:
            _, data = load_project(resolved_path)
            page_count = len(data.get("pages") or [])
            page_index = 0
            layer_count = len((data.get("pages") or [{}])[0].get("layers") or [])
        except Exception:
            resolved_path = None

    return {
        "projectPath": resolved_path,
        "pageIndex": page_index,
        "pageCount": page_count,
        "layerCount": layer_count,
        "availableProjects": available,
    }


@mcp.tool(meta=APP_ONLY_META)
def app_list_projects(directory: Optional[str] = None) -> Dict[str, Any]:
    """App-only: list `.pdflayer.json` project files for the MCP App project switcher."""
    return {"projects": discover_project_files(directory=directory)}


@mcp.tool(meta=APP_ONLY_META)
async def app_load_page_state(
    project_path: str,
    page_index: int = 0,
) -> Dict[str, Any]:
    """App-only: load full page state (and pre-rendered base PDF image if applicable) for the interactive canvas."""
    path, data = load_project(project_path)
    pages = data.get("pages") or []
    idx = max(0, min(int(page_index), max(0, len(pages) - 1)))
    _, page = find_page(data, page_index=idx)
    ew, eh = validator.get_effective_page_size(page)

    base_data_url: Optional[str] = None
    if page.get("sourceId") and page.get("baseVisible", True):
        _, png_bytes = await get_bridge().run_job(
            "render_base_png",
            data,
            {"pageIndex": idx, "scale": 1.5},
        )
        if png_bytes:
            base_data_url = "data:image/png;base64," + base64.b64encode(png_bytes).decode("ascii")

    return {
        "projectPath": str(path),
        "pageIndex": idx,
        "pageCount": len(pages),
        "pageWidth": ew,
        "pageHeight": eh,
        "page": page,
        "baseImageDataUrl": base_data_url,
    }


@mcp.tool(meta=APP_ONLY_META)
def app_save_layer_changes(
    project_path: str,
    page_id: str,
    changes: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """App-only: eagerly persist interactive canvas edits (drag, resize, inline text, props, add, delete, z-order)."""
    return apply_app_layer_changes(project_path, page_id, changes)


@mcp.tool(meta=APP_ONLY_META)
def app_create_quick_project(
    preset: str = "ppt-16-9",
    directory: Optional[str] = None,
) -> Dict[str, Any]:
    """App-only: create a new blank `.pdflayer.json` file from the empty-state quick buttons."""
    base_dir = resolve_project_path(directory) if directory else REPO_ROOT
    idx = 1
    while (base_dir / f"studio-project-{idx}.pdflayer.json").exists():
        idx += 1
    target = base_dir / f"studio-project-{idx}.pdflayer.json"
    meta = create_project_file(str(target), preset=preset, overwrite=False)
    return {"projectPath": meta["path"], "page": meta.get("page")}


@mcp.tool(meta=APP_ONLY_META)
async def app_export_project(
    project_path: str,
    format: str = "pdf",
    dpi_scale: int = 3,
) -> Dict[str, Any]:
    """App-only: export the active project to PDF or JPG directly from the Studio Canvas toolbar."""
    proj_path, _ = load_project(project_path)
    stem = proj_path.name.replace(".pdflayer.json", "").replace(".json", "")
    fmt = format.strip().lower()
    if fmt == "jpg":
        out_dir = proj_path.parent / f"{stem}_jpg"
        raw_json = await export_jpg(str(proj_path), str(out_dir), dpi_scale=float(dpi_scale))
        return json.loads(raw_json)
    out_pdf = proj_path.parent / f"{stem}.pdf"
    raw_json = await export_pdf(str(proj_path), str(out_pdf), dpi_scale=int(dpi_scale))
    parsed = json.loads(raw_json)
    parsed["outputPath"] = parsed.get("outputPdfPath")
    return parsed


# =============================================================================
# MCP Resources (On-demand reference context & Interactive App HTML)
# =============================================================================


@mcp.resource(
    APP_URI,
    name="PDF Layer Studio Interactive Canvas",
    mime_type="text/html;profile=mcp-app",
    meta=APP_RESOURCE_META,
)
def resource_studio_app_html() -> str:
    """Self-contained single-file HTML MCP App for live visual editing inside MCP hosts."""
    override = os.environ.get("PDF_STUDIO_APP_HTML", "").strip()
    html_path = Path(override) if override else APP_HTML_PATH
    if not html_path.is_file():
        raise FileNotFoundError(
            f"MCP App bundle not found at {html_path}. Run `npm install && npm run build` inside mcp_server/app_src/."
        )
    return html_path.read_text(encoding="utf-8")


@mcp.resource("pdflayer://presets")
def resource_presets() -> str:
    """Compact reference of supported page presets, shapes, fonts, and browser status."""
    return _as_json(
        {
            "pagePresets": PAGE_PRESETS,
            "shapeTypes": sorted(SHAPE_TYPES),
            "supportedFonts": SUPPORTED_FONTS,
            "connectorRoutes": ["straight", "elbow", "curved"],
            "connectorAnchors": ["top", "right", "bottom", "left", "center"],
            "chromiumExecutable": find_chromium_executable(),
        }
    )


@mcp.resource("pdflayer://schema")
def resource_schema() -> str:
    """Full `.pdflayer.json` v1 schema reference markdown."""
    return SCHEMA_MD_PATH.read_text(encoding="utf-8")


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="PDF Layer Studio Local MCP Server")
    parser.add_argument(
        "--transport",
        choices=["stdio", "streamable-http", "sse"],
        default="stdio",
        help="MCP transport protocol (default: stdio)",
    )
    parser.add_argument("--host", default="127.0.0.1", help="Host for HTTP/SSE transports")
    parser.add_argument("--port", type=int, default=8765, help="Port for HTTP/SSE transports")
    args = parser.parse_args(argv)

    if args.transport == "stdio":
        mcp.run(transport="stdio")
    elif _MCP_V2:
        mcp.run(transport=args.transport, host=args.host, port=args.port)
    else:
        mcp.settings.host = args.host
        mcp.settings.port = args.port
        mcp.run(transport=args.transport)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
