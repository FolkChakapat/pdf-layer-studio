# PDF Layer Studio

A 100% client-side web application for merging multiple PDF files and editing each page with Photoshop/Figma-style layers (Thai & English text, images, shapes, highlights, and freehand/signature drawings). All processing happens locally in the browser—no PDF files are uploaded to any server.

**Live Demo:**
- **Cloudflare Workers:** https://pdf-layer-studio.cchokcha.workers.dev
- **GitHub Pages:** https://chakapat-cho.github.io/pdf-layer-studio/

## Features

- **Multi-PDF Merge, Split & Batch Tools**
  - Import multiple PDF files (via button or drag-and-drop) with color-coded source badges and lazy thumbnail rendering for large PDFs.
  - Select single or multiple pages (`Ctrl+Click` / `Shift+Click`) to drag-reorder blocks of pages, batch-rotate, batch-delete, or **Split / Extract only selected pages** into a new PDF.
  - **Auto Page Numbering & Watermarks**: Batch-insert formatted page numbers (`1 / N`, custom position & range) or diagonal semi-transparent watermarks across all, selected, or custom-range pages in one click.
  - Built-in **Demo PDF** generator and **IndexedDB Auto-Save** with one-click session recovery on reload.
- **Per-Page Layer System, Grouping & Resizable Studio**
  - Resizable Properties (top-right), Layers (bottom-right), and left/right sidebars with persisted preferences.
  - Independent layer stack on every page with drag-and-drop Z-order reordering for both individual layers and entire **Layer Groups** (`Ctrl+G` / `Ctrl+Shift+G`).
  - Right-click **Context Menu** on the canvas (Copy, Cut, Paste, Duplicate, Bring to Front, Send to Back, Group/Ungroup, Lock, Delete).
  - Full Undo/Redo (`Ctrl+Z` / `Ctrl+Y`), **Marquee Box Selection**, **Align & Distribute** toolbar, and **Space + Drag Hand Pan**.
- **Rich Layer Types, Image Tools & Smart Connectors**
  - **Text (`T`)**: Full Thai & English support with Google Fonts (`Sarabun`, `Noto Sans Thai`, `Kanit`, `Prompt`, `Inter`, `Georgia`), double-click inline editing, horizontal & vertical icon alignment, and Recent Color Swatches.
  - **Images (`I`) + Remove Background & Crop**: Import PNG/JPEG/WebP/GIF or paste screenshots (`Ctrl+V`); remove backgrounds client-side (Smart Edge Flood-Fill or Global Color Key with tolerance, anti-aliased edge feathering, click-to-sample BG color, and non-destructive restore original); interactively **Crop** with aspect ratio presets.
  - **Shapes Dropdown (`R`, `O`) with Inline Text**: 9 vector shapes (Rectangle, Rounded Rectangle, Ellipse, Triangle, Diamond, Hexagon, 5-Point Star, Block Arrow, Callout) — double-click any shape to type centered Flowchart/diagram text directly inside.
  - **Smart Lines & Arrows (`L`, `A`)**: Straight, Arrow, Double-headed Arrow, **90° Elbow**, and **Curved** connectors with magnetic anchor-port snapping that automatically follow moved, resized, or rotated shapes.
  - **Smart Whiteout (`W`)**, **Highlights (`H`)**, and **Freehand / Signature (`P`)**: Smart Whiteout samples surrounding PDF background color automatically to cleanly cover existing text.
  - **Transform & Color Controls**: Element-to-element smart alignment guides while dragging or resizing (`Alt` to bypass snap), 8-way resize handles, rotation handle, Copy/Cut/Paste (`Ctrl+C`/`Ctrl+X`/`Ctrl+V`) across pages (works in both Thai & English keyboard layouts), and a live magnifying-loupe **Eyedropper** color sampler on every color input.
- **High-DPI Merged PDF Export**
  - Preserves original PDF pages as crisp vectors while compositing visible layers at high resolution (2x or 3x DPI) with accurate Thai typography shaping and exact Z-order.
- **Save & Reload Projects (`.pdflayer.json`)**
  - Serialize all source PDFs, page ordering, rotations, and editable layers into a single JSON project file to resume editing later.

## Running Locally

Requires only Python 3.7+ (no Node.js or build step needed):

```powershell
python serve.py
```

Then open `http://127.0.0.1:8080` in your browser. You can optionally pass a custom port:

```powershell
python serve.py 3000
```

## Local MCP Server & Interactive MCP App (AI Agent Integration)

PDF Layer Studio also includes a local Python **Model Context Protocol (MCP)** server (`mcp_server/`) providing 15 public tools (semantic authoring, base64-free inspection, headless Chromium PNG visual preview, PDF text-coordinate extraction, high-DPI PDF/JPG export, and an **Interactive MCP App Canvas** via `open_studio_canvas` / `ui://pdf-layer-studio/studio.html` for live in-chat & side-pane drag/resize/inline editing) plus 5 app-only persistence tools.

```powershell
.\.venv\Scripts\python.exe -m mcp_server
```

See [`mcp_server/README.md`](./mcp_server/README.md) for `.venv` setup, client configuration, Antigravity plugin packaging, and tool documentation.

## Project Structure

```text
├── index.html          # Application shell, toolbar, sidebars, and export modal
├── css/
│   └── styles.css      # Studio UI theme and layout styles
├── js/
│   ├── app.js          # Bootstrap, toolbar bindings, dropdowns, shortcuts, export modal
│   ├── state.js        # Reactive store, groups, multi-page/layer selection, connector bindings
│   ├── shapes.js       # Shared SVG & Canvas geometry for all 9 shapes and arrow connectors
│   ├── pdfEngine.js    # PDF.js page renderer, demo PDF builder, pdf-lib merge & export
│   ├── renderer.js     # DOM renderers for pages, stage layers, groups, and properties
│   ├── interactions.js # Element-to-element smart guides, marquee, hand pan, whiteout, snapping
│   ├── eyedropper.js   # Live magnifying-loupe eyedropper color picker for PDF pages & layers
│   ├── imageTools.js   # Client-side image background remover (flood-fill/chroma) & crop modal
│   ├── autosave.js     # IndexedDB automatic workspace persistence & recovery
│   └── projectIO.js    # Project JSON save/load serialization
├── serve.py            # Local Python HTTP server
└── README.md
```

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `V` / `Esc` | Select tool |
| `T` | Add Text tool |
| `I` | Insert Image |
| `R` | Rectangle tool |
| `O` | Ellipse tool |
| `L` / `A` | Line / Arrow connector tool |
| `H` | Highlight tool |
| `W` | Smart Whiteout (auto background cover) |
| `P` | Freehand / Signature tool |
| `Space + Drag` | Hand Pan across zoomed page |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | Copy / Cut / Paste layers (same page or across pages) |
| `Ctrl+G` / `Ctrl+Shift+G` | Group / Ungroup selected layers |
| `Ctrl+Z` / `Ctrl+Y` | Undo / Redo |
| `Ctrl+D` | Duplicate selected layer |
| `Delete` | Delete selected layer |
| `Arrow` / `Shift+Arrow` | Nudge selected layer (1pt / 10pt) |
| `+` / `-` / `0` | Zoom in / Zoom out / Fit to screen |
