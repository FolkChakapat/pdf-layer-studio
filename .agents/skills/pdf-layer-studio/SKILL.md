---
name: pdf-layer-studio
description: >-
  Generate, edit, and validate `.pdflayer.json` project files that open directly
  in PDF Layer Studio for live web viewing, interactive editing, and high-DPI PDF
  export. Use when the user asks to create slides, presentations, diagrams,
  flowcharts, system architecture charts, infographics, worksheets, forms,
  reports, or annotated PDFs as editable PDF Layer Studio JSON projects.
---

# PDF Layer Studio Project Generator

Create rich, editable multi-page `.pdflayer.json` files that render identically
in **PDF Layer Studio** (web app: `https://pdf-layer-studio.cchokcha.workers.dev`
or any local/self-hosted instance) and export cleanly to high-DPI PDF.

## When to Read References

- Read [references/schema.md](./references/schema.md) before authoring any
  `.pdflayer.json` to get the exact field names, valid enums, page presets,
  font families, shape types, connector routing options, and a complete example.

## Workflow

### 1. Plan Pages and Canvas Dimensions

Pick the page preset that fits the user's request (`baseWidth` × `baseHeight` in PDF points):

| Use Case | Preset (`pageLabel`) | `baseWidth` | `baseHeight` |
| :--- | :--- | ---: | ---: |
| Document / Report / Form | `A4 แนวตั้ง` (A4 Portrait) | `595.28` | `841.89` |
| Landscape Diagram / Sheet | `A4 แนวนอน` (A4 Landscape) | `841.89` | `595.28` |
| Widescreen Presentation | `PowerPoint 16:9` | `960` | `540` |
| Classic Slide Deck | `PowerPoint 4:3` | `720` | `540` |
| Poster / Large Chart | `A3 แนวตั้ง` | `841.89` | `1190.55` |
| Flyer / Card | `A5 แนวตั้ง` | `419.53` | `595.28` |
| US Document | `US Letter` | `612` | `792` |
| Social / Square Graphic | `สี่เหลี่ยมจัตุรัส 1:1` | `720` | `720` |

Blank pages require no PDF file: set `"sourceId": null`, `"sourcePageIndex": -1`,
`"intrinsicRotation": 0`, `"rotation": 0`, `"baseVisible": true`.

### 2. Design for Clean Visual Rendering

Apply these layout principles so the result looks intentional and legible on first load:

- **Coordinate System & Z-Order:** Origin `(0, 0)` is the **top-left** of the page;
  units are PDF points (`pt`). `page.layers` draws bottom-to-top: index `0` is
  backmost (backgrounds, section cards), and the last item is frontmost (labels,
  badges, callouts).
- **Safe Margins & Spacing:** Keep at least `32–48 pt` outer margin on A4 and
  `36–48 pt` on 16:9 slides. Maintain consistent gutters (`16–24 pt`) between cards.
- **Typography & Clipping Prevention:**
  - Supported web fonts: `Sarabun` (default Thai/EN), `Noto Sans Thai`, `Kanit`,
    `Prompt`, `Inter`, `Georgia`.
  - Text boxes clip overflow (`overflow: hidden` / canvas clip). Always allocate
    **20–30% extra height** (and generous width) for Thai text with tall tone
    marks and multi-line paragraphs (and multi-line watermarks). Optional
    `"underline": true` renders crisp underlines on both web stage and PDF/JPG export.
  - **Clickable Hyperlinks (`link`):** Any `text`, `image`, or shape layer
    (`SHAPE_TYPES`) can carry an optional `"link": "https://..."` (or `mailto:` / `tel:`)
    URL. PDF Layer Studio displays a clickable `🔗` badge on the canvas and embeds
    standards-compliant clickable PDF URI Link Annotations (`/Subtype /Link`) on
    high-DPI PDF export.
  - Use a clear hierarchy: e.g., Title `26–34 pt` (`700`), Section Heading
    `16–20 pt` (`700`), Body `13–16 pt` (`400`), Caption/Badge `10–12 pt` (`600`).
- **Prefer Shape Labels & Smart Connectors for Diagrams:**
  - Every shape (`rect`, `roundedRect`, `ellipse`, `triangle`, `diamond`,
    `hexagon`, `star`, `blockArrow`, `callout`, `database`) natively renders
    centered/aligned text via its `label` properties—no separate text layer needed
    for box titles.
  - Connect shapes using `type: "line"` with `startBind` and `endBind`
    (`{ "layerId": "<shape_id>", "anchor": "top"|"right"|"bottom"|"left"|"center" }`).
    When the user drags shapes on the web canvas, bound connectors follow automatically.
  - Use `route: "elbow"` for clean 90° flowcharts/architecture diagrams,
    `route: "straight"` for direct links, and `route: "curved"` (the default
    arrow style in the Studio toolbar, with `"curveStyle": "free"` or `"arch"`)
    for smooth curves and feedback loops.
- **Group Logical Units:** Put multi-layer cards, headers, or diagram clusters into
  `page.groups` via matching `groupId` so the user can move or collapse them cleanly.
- **Color Palette:** Pick a cohesive palette (1 primary accent, 1 secondary accent,
  neutral dark ink `#0f172a` / `#1e293b`, muted slate `#475569` / `#64748b`, soft
  tinted card fills like `#eef2ff`, `#ecfdf5`, `#fef3c7`, `#f8fafc`).

### 3. Build the `.pdflayer.json` File

- For simple 1-page graphics, write the `.pdflayer.json` file directly.
- For multi-page decks, tables, grids, or complex flowcharts, write a small Python
  script that computes aligned grid coordinates and emits `<name>.pdflayer.json`
  (this prevents arithmetic drift and misaligned columns).
- To embed existing local assets:
  - **Local image → `image` layer snippet:**
    ```bash
    python scripts/validate_project.py embed-image path/to/image.png
    ```
  - **Local PDF → `sources` entry snippet:**
    ```bash
    python scripts/validate_project.py embed-pdf path/to/file.pdf --id src_1
    ```

### 4. Validate and Auto-Sync Connectors (Required)

Always run the bundled validator with `--fix` before finishing:

```bash
python scripts/validate_project.py path/to/output.pdflayer.json --fix
```

What `--fix` automatically guarantees:
1. Verifies the required envelope (`format: "pdf-layer-studio-project"`, `version: 1`,
   `pages`, `sources`, `sourceOrder`, `selectedPageId`) and unique IDs.
2. Computes exact `x1, y1, x2, y2` for every `line` layer with `startBind`/`endBind`
   (including rotated target shapes) and exact connector bounding boxes (`x, y, width, height`).
3. Converts any `worldStrokes` helper array on `draw` layers into normalized
   `strokes` (`nx`, `ny` in `[0, 1]`) with a properly padded bounding box.
4. Checks for missing fields, invalid enums, broken group/source references,
   hyperlink URL safety (`link` on `text`, `image`, and shape layers), and
   warns if any layer overflows page bounds or has insufficient height for
   multi-line text.

Fix any reported errors and re-run until validation exits with code `0`.

### 5. Deliver to the User

Give the user the output `.pdflayer.json` file path (or JSON snippet if requested)
and remind them they can open or insert it directly in **PDF Layer Studio** via
the **Import JSON** (`นำเข้า JSON`) modal (choosing a file or pasting JSON text,
either to start a fresh project or to insert between existing pages) or by
drag-and-dropping the file onto the page, then edit every layer freely and export
to high-DPI **PDF** (with clickable hyperlinks preserved) or **JPG** (single `.jpg`
or multi-page `.zip`). The web studio also supports bilingual **TH / EN** UI
switching and importing `.jpg` pages alongside PDFs.

## Optional: Local Python MCP Server (Semantic Tools + Visual Self-Check)

When working inside an MCP-enabled client connected to the bundled local MCP server
(`python -m mcp_server`, see `mcp_server/README.md`), prefer the MCP tools for
multi-page projects, PDF annotations, or iterative visual polish:

- Use `create_project` / `import_pdf_as_project`, `add_layers`, `connect_layers`,
  `arrange_layers`, and `update_layers` to avoid writing boilerplate JSON defaults
  or embedding large base64 strings in chat context.
- Use `inspect_project` for base64-free summaries and `inspect_pdf_page_text` to
  read exact top-left `(x, y, width, height)` coordinates from imported PDF pages.
- Call `render_page_preview` (with optional `show_grid=True`) to visually inspect
  the real rendered Thai/English typography and connector routing before delivering,
  `open_studio_canvas` to launch or refresh the Interactive MCP App Canvas in-chat
  or in the side pane for live drag/resize/inline editing, and `export_pdf` /
  `export_jpg` when the user wants final rendered outputs on disk.
