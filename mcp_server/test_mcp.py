#!/usr/bin/env python3
"""
End-to-end verification suite for the PDF Layer Studio Local Python MCP Server.

Tests both:
  1. Semantic authoring, layout/alignment, connector auto-sync, surgical updates,
     image embedding, base64-free inspection, and canonical validation.
  2. Real headless Chromium rendering (PNG previews + coordinate grid), high-DPI
     PDF export (including clickable Link Annotations), JPG export, PDF import,
     and pdf.js text coordinate extraction.
"""

from __future__ import annotations

import asyncio
import json
import sys
import tempfile
from pathlib import Path

from PIL import Image as PilImage
from pypdf import PdfReader

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from mcp_server.headless_bridge import get_bridge
from mcp_server.server import mcp


def unwrap_blocks(res):
    if hasattr(res, "content") and isinstance(res.content, list):
        return res.content
    if isinstance(res, tuple) and len(res) >= 1 and isinstance(res[0], list):
        return res[0]
    return res


async def call_json(tool_name: str, args: dict) -> dict:
    res = unwrap_blocks(await mcp.call_tool(tool_name, args))
    assert res and len(res) >= 1, f"{tool_name} returned empty response"
    return json.loads(res[0].text)


async def run_all_tests(keep_preview_dir: Path | None = None) -> None:
    tools = await mcp.list_tools()
    resources = await mcp.list_resources()
    print(f"[MCP] Registered {len(tools)} tools, {len(resources)} resources")
    assert len(tools) == 20, f"Expected 20 tools (15 public + 5 app-only), got {len(tools)}"
    assert len(resources) == 3, f"Expected 3 resources, got {len(resources)}"

    # Verify MCP App resource & tool metadata (SEP-1865 + Antigravity entrypoints)
    tools_by_name = {t.name: t for t in tools}
    canvas_tool = tools_by_name["open_studio_canvas"]
    canvas_meta = getattr(canvas_tool, "meta", None) or {}
    assert canvas_meta.get("ui", {}).get("resourceUri") == "ui://pdf-layer-studio/studio.html"
    assert len(canvas_meta.get("com.google.antigravity/ui", {}).get("entrypoints", [])) == 2
    for app_tool_name in (
        "app_list_projects",
        "app_load_page_state",
        "app_save_layer_changes",
        "app_create_quick_project",
        "app_export_project",
    ):
        am = getattr(tools_by_name[app_tool_name], "meta", None) or {}
        assert am.get("ui", {}).get("visibility") == ["app"], f"{app_tool_name} missing app-only visibility"

    ui_res = next((r for r in resources if str(r.uri) == "ui://pdf-layer-studio/studio.html"), None)
    assert ui_res is not None, "Missing ui://pdf-layer-studio/studio.html resource"
    ui_mime = getattr(ui_res, "mime_type", None) or getattr(ui_res, "mimeType", None)
    assert ui_mime == "text/html;profile=mcp-app", f"Wrong UI MIME type: {ui_mime}"
    print("[PASS] MCP App metadata (resourceUri, entrypoints, app-only visibility, MIME type)")

    with tempfile.TemporaryDirectory(prefix="pdflayer_mcp_test_") as tmp_str:
        tmp = Path(tmp_str)
        proj = tmp / "demo.pdflayer.json"
        logo_png = tmp / "badge.png"

        # Create a small sample PNG image to verify zero-base64 local embedding
        img = PilImage.new("RGBA", (120, 120), (79, 70, 229, 255))
        for y in range(30, 90):
            for x in range(30, 90):
                img.putpixel((x, y), (248, 250, 252, 255))
        img.save(logo_png)

        # 1. Create 16:9 project
        r = await call_json("create_project", {"project_path": str(proj), "preset": "16:9", "overwrite": True})
        assert r["pageCount"] == 1
        print("[PASS] create_project")

        # 2. Add concise semantic layers (background, Thai title w/ link, 3 flowchart cards, highlight, local PNG)
        r = await call_json(
            "add_layers",
            {
                "project_path": str(proj),
                "group_id": "grp_main",
                "group_name": "Main Slide",
                "layers": [
                    {
                        "id": "bg",
                        "type": "rect",
                        "x": 0,
                        "y": 0,
                        "w": 960,
                        "h": 540,
                        "fill": "#f8fafc",
                        "stroke": "transparent",
                        "strokeWidth": 0,
                    },
                    {
                        "id": "header_bar",
                        "type": "rect",
                        "x": 0,
                        "y": 0,
                        "w": 960,
                        "h": 84,
                        "fill": "#0f172a",
                        "stroke": "transparent",
                        "strokeWidth": 0,
                    },
                    {
                        "id": "title",
                        "type": "text",
                        "x": 44,
                        "y": 16,
                        "w": 760,
                        "h": 54,
                        "text": "PDF Layer Studio MCP — ทดสอบภาษาไทยและแผนผัง",
                        "fontFamily": "Kanit",
                        "fontSize": 26,
                        "fontWeight": "700",
                        "color": "#ffffff",
                        "vAlign": "middle",
                        "link": "https://pdf-layer-studio.cchokcha.workers.dev",
                    },
                    {
                        "id": "logo",
                        "type": "image",
                        "image_path": str(logo_png),
                        "x": 864,
                        "y": 18,
                        "w": 48,
                    },
                    {
                        "id": "step_1",
                        "type": "roundedRect",
                        "x": 60,
                        "y": 180,
                        "w": 220,
                        "h": 110,
                        "fill": "#eef2ff",
                        "stroke": "#4f46e5",
                        "label": "1. Semantic MCP\nสร้างเลเยอร์ประหยัด Token",
                    },
                    {
                        "id": "step_2",
                        "type": "roundedRect",
                        "x": 100,
                        "y": 180,
                        "w": 220,
                        "h": 110,
                        "fill": "#ecfdf5",
                        "stroke": "#10b981",
                        "label": "2. Headless Preview\nAI มองเห็นภาพจริง",
                    },
                    {
                        "id": "step_3",
                        "type": "database",
                        "x": 140,
                        "y": 180,
                        "w": 220,
                        "h": 110,
                        "fill": "#fef3c7",
                        "stroke": "#d97706",
                        "label": "3. High-DPI Export\nPDF / JPG พร้อมลิงก์",
                    },
                    {
                        "id": "hl_1",
                        "type": "highlight",
                        "x": 60,
                        "y": 350,
                        "w": 360,
                        "h": 34,
                        "fill": "#fde047",
                    },
                    {
                        "id": "note",
                        "type": "text",
                        "x": 60,
                        "y": 348,
                        "w": 840,
                        "h": 42,
                        "text": "หมายเหตุ: เรนเดอร์ด้วยเอนจินจริงของ PDF Layer Studio พร้อมฟอนต์ Google Fonts ภาษาไทย",
                        "fontSize": 16,
                        "fontWeight": "600",
                        "color": "#1e293b",
                        "vAlign": "middle",
                    },
                ],
            },
        )
        assert len(r["addedLayerIds"]) == 9
        print("[PASS] add_layers (with auto image embedding)")

        # 3. Arrange 3 cards in a clean horizontal row
        r = await call_json(
            "arrange_layers",
            {
                "project_path": str(proj),
                "layer_ids": ["step_1", "step_2", "step_3"],
                "action": "row",
                "gap": 70,
                "start_x": 80,
                "start_y": 175,
            },
        )
        assert r["action"] == "row"
        print("[PASS] arrange_layers (row)")

        # 4. Connect cards with elbow + curved feedback connectors
        r = await call_json(
            "connect_layers",
            {
                "project_path": str(proj),
                "connections": [
                    {"id": "c1", "from_layer": "step_1", "to_layer": "step_2", "route": "elbow"},
                    {"id": "c2", "from_layer": "step_2", "to_layer": "step_3", "route": "elbow"},
                    {
                        "id": "c_loop",
                        "from_layer": "step_3",
                        "from_anchor": "bottom",
                        "to_layer": "step_1",
                        "to_anchor": "bottom",
                        "route": "curved",
                        "curve_style": "arch",
                        "curve_offset": -0.22,
                        "dash": "dashed",
                        "stroke": "#6366f1",
                    },
                ],
            },
        )
        assert len(r["addedLayerIds"]) == 3
        print("[PASS] connect_layers")

        # 5. Surgical update (nudge step_2 down 10pt and verify c1/c2 auto-resync)
        r = await call_json(
            "update_layers",
            {
                "project_path": str(proj),
                "layer_ids": ["step_2"],
                "updates": {"strokeWidth": 3},
                "dy": 10,
            },
        )
        assert r["updatedCount"] == 1

        # 6. Inspect project without base64 bloat
        summary = await call_json("inspect_project", {"project_path": str(proj)})
        summary_str = json.dumps(summary)
        assert "iVBORw0KGgo" not in summary_str, "Base64 leaked into inspect_project!"
        layers_by_id = {l["id"]: l for l in summary["pages"][0]["layers"]}
        assert layers_by_id["c1"]["y2"] == 185 + 55, f"Connector c1 did not auto-sync: {layers_by_id['c1']}"
        print("[PASS] update_layers + inspect_project (base64 stripped, connectors synced)")

        # 7. Validate
        val = await call_json("validate_project", {"project_path": str(proj), "fix": True})
        assert val["passed"] is True, f"Validation failed: {val}"
        print("[PASS] validate_project")

        # 8. Headless Chromium PNG preview (with & without grid)
        preview_out = (keep_preview_dir / "mcp_preview.png") if keep_preview_dir else (tmp / "preview.png")
        preview_grid_out = (keep_preview_dir / "mcp_preview_grid.png") if keep_preview_dir else (tmp / "preview_grid.png")

        res_preview = unwrap_blocks(await mcp.call_tool(
            "render_page_preview",
            {
                "project_path": str(proj),
                "page_index": 0,
                "scale": 1.5,
                "show_grid": False,
                "save_png_path": str(preview_out),
            },
        ))
        assert len(res_preview) == 2
        img_mime = getattr(res_preview[1], "mime_type", None) or getattr(res_preview[1], "mimeType", None)
        assert img_mime == "image/png"
        assert preview_out.is_file() and preview_out.read_bytes()[:8] == b"\x89PNG\r\n\x1a\n"
        pmeta = json.loads(res_preview[0].text)
        assert pmeta["imageSizePx"] == [1440, 810], f"Unexpected preview px: {pmeta}"
        print(f"[PASS] render_page_preview -> {preview_out} ({pmeta['imageSizePx']})")

        res_grid = unwrap_blocks(await mcp.call_tool(
            "render_page_preview",
            {
                "project_path": str(proj),
                "page_index": 0,
                "scale": 1.0,
                "show_grid": True,
                "save_png_path": str(preview_grid_out),
            },
        ))
        assert len(res_grid) == 2 and preview_grid_out.is_file()
        print(f"[PASS] render_page_preview (show_grid=True) -> {preview_grid_out}")

        # 9. High-DPI PDF export + verify clickable link annotation
        pdf_out = tmp / "exported.pdf"
        exp = await call_json(
            "export_pdf",
            {"project_path": str(proj), "output_pdf_path": str(pdf_out), "dpi_scale": 2},
        )
        assert exp["ok"] is True and pdf_out.is_file()
        reader = PdfReader(str(pdf_out))
        assert len(reader.pages) == 1
        annots = reader.pages[0].get("/Annots") or []
        assert len(annots) >= 1, "Expected clickable PDF URI Link Annotation on title layer!"
        print(f"[PASS] export_pdf -> {pdf_out.stat().st_size} bytes, {len(annots)} link annotation(s)")

        # 10. JPG export
        jpg_dir = tmp / "jpg_out"
        jexp = await call_json(
            "export_jpg",
            {"project_path": str(proj), "output_dir": str(jpg_dir), "dpi_scale": 1.5},
        )
        assert jexp["ok"] is True and jexp["count"] == 1
        jpg_file = Path(jexp["files"][0]["path"])
        assert jpg_file.is_file() and jpg_file.read_bytes()[:2] == b"\xff\xd8"
        print(f"[PASS] export_jpg -> {jpg_file.name} ({jpg_file.stat().st_size} bytes)")

        # 11. Import PDF back into a fresh project + inspect PDF page
        proj_from_pdf = tmp / "imported_pdf.pdflayer.json"
        imp = await call_json(
            "import_pdf_as_project",
            {"pdf_path": str(pdf_out), "project_path": str(proj_from_pdf), "mode": "replace"},
        )
        assert imp["pageCount"] == 1 and imp["sourceId"] == "src_1"

        txt_info = await call_json(
            "inspect_pdf_page_text",
            {"project_path": str(proj_from_pdf), "page_index": 0},
        )
        assert txt_info["ok"] is True and txt_info["hasBasePdf"] is True
        print(f"[PASS] import_pdf_as_project + inspect_pdf_page_text ({txt_info['pageWidth']}x{txt_info['pageHeight']})")

        # 12. Verify rendering existing repository diagram (`ml-pipeline-diagram.pdflayer.json`)
        ml_diag = REPO_ROOT / "ml-pipeline-diagram.pdflayer.json"
        if ml_diag.is_file():
            ml_png = (keep_preview_dir / "ml_pipeline_preview.png") if keep_preview_dir else (tmp / "ml.png")
            res_ml = unwrap_blocks(await mcp.call_tool(
                "render_page_preview",
                {"project_path": str(ml_diag), "page_index": 0, "scale": 1.25, "save_png_path": str(ml_png)},
            ))
            assert len(res_ml) == 2 and ml_png.is_file()
            print(f"[PASS] render_page_preview on ml-pipeline-diagram.pdflayer.json -> {ml_png}")

        # 13. Part 3 — Interactive MCP App tools (open_studio_canvas with {} and with project, app_* tools)
        opened_empty = await call_json("open_studio_canvas", {})
        assert isinstance(opened_empty.get("availableProjects"), list)
        opened = await call_json("open_studio_canvas", {"project_path": str(proj), "page_index": 0})
        assert opened["projectPath"] == str(proj) and opened["pageCount"] == 1
        print("[PASS] open_studio_canvas (empty-args entrypoint + targeted project)")

        # Load blank-page state and PDF-backed page state (baseImageDataUrl rendered via Chromium)
        state_blank = await call_json("app_load_page_state", {"project_path": str(proj), "page_index": 0})
        assert state_blank["pageWidth"] == 960 and state_blank["baseImageDataUrl"] is None
        state_pdf = await call_json("app_load_page_state", {"project_path": str(proj_from_pdf), "page_index": 0})
        assert str(state_pdf.get("baseImageDataUrl") or "").startswith("data:image/png;base64,")
        print("[PASS] app_load_page_state (blank page + PDF base PNG render)")

        # Eager interactive edit save (move + add + zorder + delete)
        saved = await call_json(
            "app_save_layer_changes",
            {
                "project_path": str(proj),
                "page_id": "page_1",
                "changes": [
                    {"op": "update", "layerId": "step_1", "props": {"x": 92, "y": 170}},
                    {"op": "add", "spec": {"id": "app_card", "type": "roundedRect", "x": 400, "y": 420, "w": 160, "h": 50, "label": "Added in App"}},
                    {"op": "zorder", "layerId": "app_card", "direction": "front"},
                ],
            },
        )
        assert saved["ok"] is True and any(l["id"] == "app_card" for l in saved["page"]["layers"])
        # Verify bound connector c1 followed step_1 automatically
        c1 = next(l for l in saved["page"]["layers"] if l["id"] == "c1")
        assert c1["x1"] == 92 + 220 and c1["y1"] == 170 + 55
        print("[PASS] app_save_layer_changes (drag/add/zorder + bound connector auto-sync)")

        # Export PDF directly from MCP App tool
        app_exp = await call_json("app_export_project", {"project_path": str(proj), "format": "pdf", "dpi_scale": 2})
        assert app_exp["ok"] is True and Path(app_exp["outputPath"]).is_file()
        print(f"[PASS] app_export_project -> {app_exp['outputPath']}")

    await get_bridge().close()
    print("\nALL MCP END-TO-END TESTS PASSED!")


if __name__ == "__main__":
    out_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    if out_dir:
        out_dir.mkdir(parents=True, exist_ok=True)
    asyncio.run(run_all_tests(keep_preview_dir=out_dir))
