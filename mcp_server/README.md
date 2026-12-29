# PDF Layer Studio — Local Python MCP Server

A local [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server for **PDF Layer Studio** that combines:

1. **Token-Efficient Semantic Authoring & Inspection**
   - Create, edit, align, and connect `.pdflayer.json` layers using compact semantic tool calls (the server fills all schema defaults and syncs bound connectors via `validate_project.py`).
   - Inspect large multi-page projects with **all base64 PDF and image payloads stripped**, preventing context window bloat.
   - Embed local images and PDFs directly from disk without ever passing base64 strings through the LLM context.
2. **Visual Headless Preview & High-DPI Export (Zero Extra Browser Installs)**
   - Lazily launches your locally installed Chromium-family browser (Playwright Chromium, Google Chrome, Microsoft Edge, or Brave) via Chrome DevTools Protocol (CDP) against an embedded loopback HTTP server serving the repository's real frontend modules.
   - Returns **pixel-identical PNG previews** (`render_page_preview`) directly as MCP `ImageContent` so vision-capable LLMs can inspect Thai/English typography, overflow, and connector routing—and self-correct before finishing.
   - Extracts exact top-left `(x, y, width, height)` bounding boxes of text on imported PDF pages (`inspect_pdf_page_text`) for accurate Smart Whiteout, Highlight, or form-filling placement.
   - Exports final **high-DPI merged PDFs** (preserving base PDF vectors and clickable URI Link Annotations) and **JPEG images** via the exact `pdfEngine.js` export pipeline.

3. **Interactive MCP App Canvas (SEP-1865 + Antigravity Side Pane & Global View)**
   - Ships a single-file interactive UI (`studio_app.html`, built from `mcp_server/app_src/` with `@modelcontextprotocol/ext-apps` and the repository's exact `js/shapes.js` vector & connector engine) served as `ui://pdf-layer-studio/studio.html` (`text/html;profile=mcp-app`).
   - Open directly inside the conversation, side pane (`+` menu), or full-page left sidebar via `open_studio_canvas`.
   - Supports live drag-to-move (bound connectors follow in real time), 8-way resize handles, double-click inline text/label editing, property inspector, layer visibility toggle, 50pt/100pt grid toggle, one-click PDF/JPG export, and live selection context pills (`updateModelContext`) + `Ask AI to refine` chat integration.
   - All canvas edits persist eagerly via app-only tools (`visibility: ["app"]`), hidden from the model to avoid tool-schema overhead.

---

## Requirements & Virtual Environment Setup

- **Python 3.10+** — create a `.venv` at the repository root (already ignored in `.gitignore`) and install dependencies:
  ```powershell
  # Using uv (fast)
  uv venv --seed .venv
  uv pip install --python .\.venv\Scripts\python.exe -r mcp_server/requirements.txt

  # Or using standard Python venv + pip
  python -m venv .venv
  .\.venv\Scripts\pip.exe install -r mcp_server/requirements.txt
  ```
- Compatible with both **MCP Python SDK v2 (`MCPServer`)** and **v1 (`FastMCP`)**.
- Any locally installed Chromium-family browser: Playwright Chromium, Google Chrome, Microsoft Edge, or Brave (override path optionally with `PDF_STUDIO_BROWSER=/path/to/chrome`).
- Internet access on first headless render to load Google Fonts (`Sarabun`, `Noto Sans Thai`, `Kanit`, `Prompt`, `Inter`) and CDN libraries (`pdfjs-dist`, `pdf-lib`, `fontkit`).

---

## Running the Server

### Stdio Transport (Default — Claude Desktop, Cursor, Antigravity, VS Code)

```powershell
.\.venv\Scripts\python.exe -m mcp_server
```

### Streamable HTTP Transport (Optional)

```powershell
.\.venv\Scripts\python.exe -m mcp_server --transport streamable-http --host 127.0.0.1 --port 8765
```

---

## Client Configuration Examples

Replace `<REPO_PATH>` with your absolute path to the `pdf-layer-studio` repository (e.g., `C:/path/to/pdf-layer-studio`):

```json
{
  "mcpServers": {
    "pdf-layer-studio": {
      "command": "<REPO_PATH>/.venv/Scripts/python.exe",
      "args": ["<REPO_PATH>/mcp_server/server.py"]
    }
  }
}
```

> **macOS / Linux:** Use `"<REPO_PATH>/.venv/bin/python"` for `"command"`.

---

## Available Tools (15 Public + 5 App-Only)

### Part 1 — Semantic Authoring & Inspection

| Tool | Purpose |
| :--- | :--- |
| `create_project` | Create a new `.pdflayer.json` project from a preset (`a4-portrait`, `a4-landscape`, `ppt-16-9`, `ppt-4-3`, `a3-portrait`, `a5-portrait`, `us-letter`, `square-1-1`) or custom dimensions. |
| `inspect_project` | Return a compact, **base64-free** summary of pages, sources, groups, and layers. |
| `manage_pages` | `add_blank`, `duplicate`, `delete`, `rotate`, `resize`, `set_label`, or `reorder` pages. |
| `add_layers` | Batch-add layers (`text`, all 10 `SHAPE_TYPES`, `line`, `highlight`, `draw` with `worldStrokes`, or `image` via local `image_path`). Server fills defaults & auto-syncs connectors. |
| `connect_layers` | Wire smart magnetic connectors (`straight`, `elbow`, `curved`) between existing layers by ID and anchor port. |
| `update_layers` | Surgically update properties and/or nudge `(dx, dy)` matching layers on one page or across all pages (`page_id="*"`). Auto-resyncs bound connectors. |
| `delete_layers` | Delete layers and clean up orphaned connector bindings and empty groups. |
| `arrange_layers` | Align (`align_*`), distribute (`distribute_h`/`distribute_v`), lay out (`row`, `column`, `grid`), or reorder Z-index (`bring_to_front`, `send_to_back`). |
| `validate_project` | Run the canonical `validate_project.py` validator with optional `--fix` and `--strict`. |

### Part 2 — Visual Preview, PDF Import & Export

| Tool | Purpose |
| :--- | :--- |
| `import_pdf_as_project` | Embed a local PDF into a new (`mode="replace"`) or existing (`mode="append"`) `.pdflayer.json` project with exact page sizes and rotations. |
| `inspect_pdf_page_text` | Extract PDF page text items with exact top-left `(x, y, width, height)` coordinates via `pdf.js`. |
| `render_page_preview` | Render a page through the real PDF Layer Studio engine in headless Chromium and return an inline PNG (`ImageContent`). Supports `show_grid=True` (50pt/100pt ruler overlay) and `save_png_path`. |
| `export_pdf` | Export a `.pdflayer.json` project to a high-DPI merged PDF (1x–4x DPI, vectors + clickable links preserved). |
| `export_jpg` | Export selected or all pages to crisp JPEG files. |

### Part 3 — Interactive MCP App (Canvas UI)

| Tool | Visibility | Purpose |
| :--- | :---: | :--- |
| `open_studio_canvas` | Model + App (`aux_pane` + `global`) | Open or refresh the Interactive Studio Canvas MCP App. All args optional (supports `{}` launch from `+` menu or sidebar). |
| `app_list_projects` | App-only | List `.pdflayer.json` files for the in-app project switcher. |
| `app_load_page_state` | App-only | Load full page layers and (for PDF-backed pages) a pre-rendered base PNG data URL. |
| `app_save_layer_changes` | App-only | Eagerly persist drag/resize/inline-text/property/add/delete/z-order edits and auto-sync bound connectors. |
| `app_create_quick_project` | App-only | Create a new blank slide/document from the empty-state quick buttons. |
| `app_export_project` | App-only | Trigger high-DPI PDF or JPG export directly from the Canvas toolbar. |

## Available Resources (3)

- `ui://pdf-layer-studio/studio.html` (`text/html;profile=mcp-app`) — Self-contained Interactive Studio Canvas MCP App bundle.
- `pdflayer://presets` — Supported page presets, shapes, fonts, connector options, and detected browser path.
- `pdflayer://schema` — Full `.pdflayer.json` v1 schema reference (`references/schema.md`).

---

## Installing as an Antigravity Plugin (Side Pane & Sidebar App)

Copy the bundled template in `mcp_server/antigravity-plugin/` (updating paths inside `mcp_config.json` if your repo lives elsewhere) into `~/.gemini/config/plugins/pdf-layer-studio/`:

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\.gemini\config\plugins\pdf-layer-studio" | Out-Null
Copy-Item -Force mcp_server\antigravity-plugin\* "$env:USERPROFILE\.gemini\config\plugins\pdf-layer-studio\"
```

Antigravity auto-discovers the plugin without a restart—**PDF Layer Studio** will appear in the side pane `+` menu and the left sidebar.

## Rebuilding the MCP App UI (`studio_app.html`)

Only needed if you edit `mcp_server/app_src/main.js`, `styles.css`, or `js/shapes.js`:

```powershell
cd mcp_server/app_src
npm install
npm run build
```

For fast UI iteration without restarting the server, set `PDF_STUDIO_APP_HTML` to your HTML file path.

---

## Verification

Run the end-to-end test suite (exercises all 14 tools, real Chromium PNG rendering, high-DPI PDF export with link annotations, JPG export, and PDF round-trip import):

```bash
python mcp_server/test_mcp.py
```
