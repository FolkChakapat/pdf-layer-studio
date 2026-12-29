# Local Python MCP Server

PDF Layer Studio includes a local **Model Context Protocol (MCP)** server under [`mcp_server/`](../mcp_server/) combining token-efficient semantic project authoring with headless Chromium visual previews and high-DPI export.

## Architecture

```text
MCP Client (Claude Desktop / Cursor / Antigravity / VS Code)
    │  stdio (default) or Streamable HTTP
    ▼
mcp_server/server.py (FastMCP — 14 Tools, 2 Resources)
    ├── mcp_server/project_engine.py
    │     • Semantic layer builders & surgical multi-layer edits
    │     • Base64-free project inspection (`inspect_project`)
    │     • Alignment, distribution, row/column/grid layout (`arrange_layers`)
    │     • Local image/PDF embedding (`pypdf` + Pillow)
    │     • Canonical validation & connector auto-sync (`validate_project.py`)
    │
    └── mcp_server/headless_bridge.py + render_runner.html
          • Embedded loopback HTTP server serving real frontend ES modules
          • Lazy reusable Chromium CDP session (Playwright Chromium / Chrome / Edge)
          • Loopback token-authenticated job/result transfer (zero CDP payload limit)
          • Pixel-identical PNG previews (`ImageContent`) + optional 50pt/100pt grid
          • `pdf.js` text bounding-box extraction (`inspect_pdf_page_text`)
          • Exact `pdfEngine.js` high-DPI PDF & JPG exports
```

## Tools & Resources

- **Part 1 — Semantic Authoring (9 tools):** `create_project`, `inspect_project`, `manage_pages`, `add_layers`, `connect_layers`, `update_layers`, `delete_layers`, `arrange_layers`, `validate_project`.
- **Part 2 — Visual Preview & PDF Pipeline (5 tools):** `import_pdf_as_project`, `inspect_pdf_page_text`, `render_page_preview`, `export_pdf`, `export_jpg`.
- **Part 3 — Interactive MCP App (1 public + 5 app-only tools):**
  - Public entrypoint (`aux_pane` + `global`): `open_studio_canvas` (linked via `_meta.ui.resourceUri = "ui://pdf-layer-studio/studio.html"`).
  - App-only (`visibility: ["app"]`): `app_list_projects`, `app_load_page_state` (pre-renders base PDF page PNG if needed), `app_save_layer_changes` (eagerly persists drag/resize/inline text/props/add/delete/z-order + syncs connectors), `app_create_quick_project`, `app_export_project`.
  - UI Bundle: `mcp_server/app_src/` (`@modelcontextprotocol/ext-apps` + `../../js/shapes.js` + `esbuild`) compiles to single-file `mcp_server/studio_app.html` (`~553 KiB`), with `mcp_server/antigravity-plugin/` ready for `~/.gemini/config/plugins/pdf-layer-studio/`.
- **Resources (3):** `ui://pdf-layer-studio/studio.html` (`text/html;profile=mcp-app`), `pdflayer://presets`, and `pdflayer://schema`.

## Running & Testing

- **Virtual environment (root `.venv/`, gitignored):** `uv venv --seed .venv` then `uv pip install --python .\.venv\Scripts\python.exe -r mcp_server/requirements.txt` (compatible with both MCP SDK v2 `MCPServer` and v1 `FastMCP`).
- **Run stdio server:** `.\.venv\Scripts\python.exe -m mcp_server` (or `.\.venv\Scripts\python.exe mcp_server/server.py`)
- **Run Streamable HTTP:** `.\.venv\Scripts\python.exe -m mcp_server --transport streamable-http --port 8765`
- **End-to-end verification:** `.\.venv\Scripts\python.exe mcp_server/test_mcp.py`
- **Client configuration examples:** See [`mcp_server/README.md`](../mcp_server/README.md).
