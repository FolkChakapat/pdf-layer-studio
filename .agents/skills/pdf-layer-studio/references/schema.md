# PDF Layer Studio `.pdflayer.json` Schema Reference (v1)

This document defines the exact JSON format loaded by `loadProjectFromFile()` in
PDF Layer Studio.

## 1. Top-Level Project Envelope

```json
{
  "format": "pdf-layer-studio-project",
  "version": 1,
  "savedAt": "2026-12-29T14:00:00.000Z",
  "sourceOrder": [],
  "sources": {},
  "pages": [],
  "selectedPageId": "page_1"
}
```

| Field | Type | Required | Notes |
| :--- | :--- | :---: | :--- |
| `format` | `string` | Yes | Must be exactly `"pdf-layer-studio-project"`. |
| `version` | `number` | Yes | Currently `1`. |
| `savedAt` | `string` | Recommended | ISO-8601 UTC timestamp. |
| `sourceOrder` | `string[]` | Yes | Ordered list of source IDs present in `sources`. Empty `[]` for blank-page-only projects. |
| `sources` | `Record<string, Source>` | Yes | Map of embedded base64 PDFs keyed by `id`. Empty `{}` when no base PDF is used. |
| `pages` | `Page[]` | Yes | Ordered array of pages (at least 1 page). |
| `selectedPageId` | `string \| null` | Recommended | Initially focused page `id` (defaults to `pages[0].id`). |

### Embedded PDF Source (`sources[sid]`)

Only required when at least one page references a base PDF via `page.sourceId`.

```json
{
  "id": "src_1",
  "name": "document.pdf",
  "color": "#6366f1",
  "pageCount": 2,
  "bytesBase64": "JVBERi0xLjQK..."
}
```

---

## 2. Page Object (`pages[i]`)

```json
{
  "id": "page_1",
  "sourceId": null,
  "sourcePageIndex": -1,
  "intrinsicRotation": 0,
  "baseWidth": 960,
  "baseHeight": 540,
  "pageLabel": "PowerPoint 16:9",
  "rotation": 0,
  "baseVisible": true,
  "groups": {
    "grp_header": {
      "id": "grp_header",
      "name": "Header Group",
      "collapsed": false
    }
  },
  "layers": []
}
```

| Field | Type | Notes |
| :--- | :--- | :--- |
| `id` | `string` | Unique page ID (e.g., `"page_1"`). |
| `sourceId` | `string \| null` | `null` for blank pages, or a key in `sources`. |
| `sourcePageIndex` | `number` | `-1` for blank pages; 0-based page index inside the source PDF otherwise. |
| `intrinsicRotation` | `number` | `0`, `90`, `180`, or `270` (`0` for blank pages). |
| `baseWidth` | `number` | Page width in PDF points (`120`–`4000`). |
| `baseHeight` | `number` | Page height in PDF points (`120`–`4000`). |
| `pageLabel` | `string` | Optional human-readable page label shown on thumbnails and status bar. |
| `rotation` | `number` | Additional clockwise rotation (`0`, `90`, `180`, `270`). If `90` or `270`, effective canvas size swaps `baseWidth` and `baseHeight`. |
| `baseVisible` | `boolean` | Show/hide the base PDF background (white canvas when `false` or blank). |
| `groups` | `Record<string, Group>` | Layer folders keyed by group `id`. Each entry has `{ id, name, collapsed }`. |
| `layers` | `Layer[]` | Ordered bottom-to-top (index `0` is backmost, last element is frontmost). |

---

## 3. Common Layer Fields

Every layer object supports these base fields:

| Field | Type | Default | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `string` | required | Unique within the page (e.g., `"layer_title"`). |
| `type` | `string` | required | One of: `"text"`, `"image"`, `"highlight"`, `"draw"`, `"line"`, or any shape type below. |
| `name` | `string` | auto | Display name in the Layers panel. |
| `x` | `number` | required | Left edge in page points (`pt`). |
| `y` | `number` | required | Top edge in page points (`pt`). |
| `width` | `number` | required | Box width in `pt`. |
| `height` | `number` | required | Box height in `pt`. |
| `rotation` | `number` | `0` | Clockwise rotation in degrees (ignored on `type: "line"`). |
| `opacity` | `number` | `1` | `0` to `1`. |
| `visible` | `boolean` | `true` | `false` hides the layer from both stage and PDF export. |
| `locked` | `boolean` | `false` | Prevents accidental edits on stage until unlocked. |
| `groupId` | `string \| null` | `null` | Optional key in `page.groups`. Keep members of the same group contiguous in `page.layers`. |
| `link` | `string` | `""` | Optional hyperlink URL (`https://...`, `http://...`, `mailto:...`, `tel:...`) supported on `text`, `image`, and `SHAPE_TYPES` layers. Embedded as a clickable PDF Link Annotation (`/Subtype /Link`) when exporting to PDF. |

---

## 4. Layer Types

### 4.1 Text Layer (`type: "text"`)

```json
{
  "id": "layer_title",
  "type": "text",
  "name": "Slide Title",
  "x": 48,
  "y": 40,
  "width": 864,
  "height": 64,
  "rotation": 0,
  "opacity": 1,
  "visible": true,
  "locked": false,
  "groupId": null,
  "text": "Quarterly Architecture Review\nQ4 2026 Summary",
  "fontFamily": "Sarabun",
  "fontSize": 28,
  "fontWeight": "700",
  "fontStyle": "normal",
  "underline": false,
  "color": "#0f172a",
  "bgColor": "transparent",
  "align": "left",
  "vAlign": "middle",
  "lineHeight": 1.35,
  "padding": 6,
  "link": "https://example.com"
}
```

- **Supported `fontFamily` values:** `"Sarabun"`, `"Noto Sans Thai"`, `"Kanit"`, `"Prompt"`, `"Inter"`, `"Georgia"`.
- **`fontWeight`:** `"400"`, `"500"`, `"600"`, `"700"`, `"800"` (or `"normal"` / `"bold"`).
- **`fontStyle`:** `"normal"` | `"italic"`.
- **`underline`:** Optional `boolean` (`false` by default). Draws an underline on stage and in high-DPI PDF/JPG exports.
- **`align`:** `"left"` | `"center"` | `"right"`.
- **`vAlign`:** `"top"` | `"middle"` | `"bottom"`.
- **`bgColor`:** Hex color (e.g., `"#eef2ff"`) or `"transparent"`. Renders with a `4 pt` rounded corner background.
- **`text`:** Supports `\n` line breaks and Thai word segmentation (`Intl.Segmenter`). Ensure `height` accommodates all lines (including multi-line watermarks).
- **`link`:** Optional clickable URL (`https://`, `http://`, `mailto:`, `tel:`). Exported as a native PDF URI Link Annotation.

---

### 4.2 Shape Layers (10 Built-in Shapes)

Valid `type` values (`SHAPE_TYPES`):
- `"rect"` — Rectangle (`borderRadius` defaults to `0`)
- `"roundedRect"` — Rounded rectangle (`borderRadius` defaults to `14`)
- `"ellipse"` — Circle / Ellipse
- `"triangle"` — Isosceles triangle
- `"diamond"` — Flowchart decision diamond
- `"hexagon"` — Process / preparation hexagon
- `"star"` — 5-point star
- `"blockArrow"` — Right-pointing filled block arrow (rotate `90`/`180`/`270` for other directions)
- `"callout"` — Speech bubble with bottom-left tail
- `"database"` — 3D database cylinder

```json
{
  "id": "node_api",
  "type": "roundedRect",
  "name": "API Gateway",
  "x": 120,
  "y": 200,
  "width": 180,
  "height": 76,
  "rotation": 0,
  "opacity": 1,
  "visible": true,
  "locked": false,
  "groupId": null,
  "fill": "#eef2ff",
  "stroke": "#4f46e5",
  "strokeWidth": 2,
  "borderRadius": 12,
  "label": "API Gateway\n(Cloudflare Worker)",
  "labelFontFamily": "Sarabun",
  "labelFontSize": 14,
  "labelFontWeight": "600",
  "labelColor": "#1e1b4b",
  "labelAlign": "center",
  "labelVAlign": "middle",
  "link": "https://example.com/api-docs"
}
```

- Set `"fill": "transparent"` for outline-only shapes, or `"stroke": "transparent"` and `"strokeWidth": 0` for borderless fills.
- All shapes optionally render centered/aligned text via `label` and `label*` fields (padded by `8 pt` inside the box) and optionally carry a clickable `"link"` URL.

---

### 4.3 Smart Connector / Line / Arrow (`type: "line"`)

Connectors are defined by world endpoints `(x1, y1)` → `(x2, y2)` and can bind to
anchor ports on any shape or layer via `startBind` / `endBind`.

```json
{
  "id": "conn_1",
  "type": "line",
  "name": "API to DB",
  "x": 290,
  "y": 228,
  "width": 140,
  "height": 20,
  "x1": 300,
  "y1": 238,
  "x2": 420,
  "y2": 238,
  "route": "elbow",
  "arrowStart": "none",
  "arrowEnd": "arrow",
  "stroke": "#475569",
  "strokeWidth": 2.5,
  "dash": "solid",
  "startBind": { "layerId": "node_api", "anchor": "right" },
  "endBind": { "layerId": "node_db", "anchor": "left" },
  "rotation": 0,
  "opacity": 1,
  "visible": true,
  "locked": false,
  "groupId": null
}
```

| Field | Valid Values | Notes |
| :--- | :--- | :--- |
| `route` | `"straight"` \| `"elbow"` \| `"curved"` | Default `"straight"`. `"elbow"` draws crisp 90° orthogonal segments. |
| `arrowStart`, `arrowEnd` | `"none"` \| `"arrow"` | Set both to `"arrow"` for bidirectional arrows. |
| `dash` | `"solid"` \| `"dashed"` \| `"dotted"` | Line stroke style. |
| `startBind`, `endBind` | `{ "layerId": string, "anchor": Anchor } \| null` | `Anchor` is `"top"` \| `"right"` \| `"bottom"` \| `"left"` \| `"center"`. |
| `curveStyle` | `"free"` \| `"arch"` | Only for `route: "curved"`. `"arch"` bends symmetrically using `curveOffset`; `"free"` uses Bezier `cp1Offset`/`cp2Offset` or anchor normals. |
| `curveOffset` | `number` (e.g., `-1.0` to `1.0`, default `0.25`) | Bend magnitude/direction for `"arch"` (or sign for default `"free"` S-curve). |
| `cp1Offset`, `cp2Offset` | `{ "dx": number, "dy": number } \| null` | Optional relative Bezier handle offsets from `(x1, y1)` and `(x2, y2)` when `curveStyle: "free"`. |

**Bounding box rule:** Always keep `x, y, width, height` synced from `(x1, y1)` and `(x2, y2)` with `pad = max(10, strokeWidth * 3)`. Running `validate_project.py --fix` computes `x1, y1, x2, y2` from `startBind`/`endBind` and updates `x, y, width, height` automatically.

---

### 4.4 Rectangular Highlight (`type: "highlight"`)

Renders a rectangle with `mix-blend-mode: multiply` so underlying text or PDF content stays crisp.

```json
{
  "id": "hl_1",
  "type": "highlight",
  "name": "Key Metric Highlight",
  "x": 48,
  "y": 140,
  "width": 210,
  "height": 24,
  "fill": "#fde047",
  "stroke": "transparent",
  "strokeWidth": 0,
  "borderRadius": 3,
  "opacity": 0.45,
  "rotation": 0,
  "visible": true,
  "locked": false,
  "groupId": null
}
```

---

### 4.5 Freehand Ink / Pen Highlighter (`type: "draw"`)

Uses normalized stroke coordinates (`nx`, `ny` in `[0, 1]` relative to the layer's `x, y, width, height`).

```json
{
  "id": "draw_1",
  "type": "draw",
  "name": "Signature",
  "isHighlighter": false,
  "x": 60,
  "y": 680,
  "width": 160,
  "height": 48,
  "stroke": "#1e293b",
  "strokeWidth": 3,
  "opacity": 1,
  "rotation": 0,
  "visible": true,
  "locked": false,
  "groupId": null,
  "strokes": [
    {
      "stroke": "#1e293b",
      "strokeWidth": 3,
      "points": [
        { "nx": 0.05, "ny": 0.75 },
        { "nx": 0.35, "ny": 0.2 },
        { "nx": 0.65, "ny": 0.8 },
        { "nx": 0.95, "ny": 0.35 }
      ]
    }
  ]
}
```

- Set `"isHighlighter": true`, `"opacity": 0.45`, and wider `strokeWidth` (e.g., `18`) for a freehand highlighter layer.
- **Helper shortcut:** You may author a `draw` layer with `"worldStrokes": [{ "stroke": "#1e293b", "strokeWidth": 3, "points": [{ "x": 70, "y": 710 }, ...] }]` and run `validate_project.py --fix`; the script automatically computes the tight padded bounding box and normalized `strokes`, then removes `worldStrokes`.

---

### 4.6 Image Layer (`type: "image"`)

```json
{
  "id": "img_logo",
  "type": "image",
  "name": "Company Logo",
  "x": 820,
  "y": 32,
  "width": 96,
  "height": 96,
  "src": "data:image/png;base64,iVBORw0KGgo...",
  "naturalWidth": 256,
  "naturalHeight": 256,
  "preserveAspect": true,
  "borderRadius": 8,
  "rotation": 0,
  "opacity": 1,
  "visible": true,
  "locked": false,
  "groupId": null,
  "link": "https://example.com"
}
```

- `src` should be a base64 `data:image/<png|jpeg|webp|svg+xml>;base64,...` URL so the project works 100% offline with no CORS issues during high-DPI PDF/JPG export.
- Optional `"link"` embeds a clickable PDF Link Annotation over the image bounds when exporting to PDF.

---

## 5. Minimal Complete Example (1-Page 16:9 Flowchart)

```json
{
  "format": "pdf-layer-studio-project",
  "version": 1,
  "savedAt": "2026-12-29T14:00:00.000Z",
  "sourceOrder": [],
  "sources": {},
  "selectedPageId": "page_1",
  "pages": [
    {
      "id": "page_1",
      "sourceId": null,
      "sourcePageIndex": -1,
      "intrinsicRotation": 0,
      "baseWidth": 960,
      "baseHeight": 540,
      "pageLabel": "PowerPoint 16:9",
      "rotation": 0,
      "baseVisible": true,
      "groups": {},
      "layers": [
        {
          "id": "bg_header",
          "type": "rect",
          "name": "Header Banner",
          "x": 0,
          "y": 0,
          "width": 960,
          "height": 88,
          "fill": "#1e293b",
          "stroke": "transparent",
          "strokeWidth": 0,
          "borderRadius": 0,
          "rotation": 0,
          "opacity": 1,
          "visible": true,
          "locked": false,
          "groupId": null
        },
        {
          "id": "txt_title",
          "type": "text",
          "name": "Title",
          "x": 40,
          "y": 20,
          "width": 880,
          "height": 48,
          "text": "Sample System Flow",
          "fontFamily": "Sarabun",
          "fontSize": 26,
          "fontWeight": "700",
          "fontStyle": "normal",
          "color": "#ffffff",
          "bgColor": "transparent",
          "align": "left",
          "vAlign": "middle",
          "lineHeight": 1.3,
          "padding": 4,
          "rotation": 0,
          "opacity": 1,
          "visible": true,
          "locked": false,
          "groupId": null
        },
        {
          "id": "box_client",
          "type": "roundedRect",
          "name": "Client",
          "x": 100,
          "y": 220,
          "width": 200,
          "height": 88,
          "fill": "#eef2ff",
          "stroke": "#4f46e5",
          "strokeWidth": 2,
          "borderRadius": 12,
          "label": "Web Client",
          "labelFontFamily": "Sarabun",
          "labelFontSize": 16,
          "labelFontWeight": "700",
          "labelColor": "#312e81",
          "labelAlign": "center",
          "labelVAlign": "middle",
          "rotation": 0,
          "opacity": 1,
          "visible": true,
          "locked": false,
          "groupId": null
        },
        {
          "id": "box_db",
          "type": "database",
          "name": "Database",
          "x": 640,
          "y": 214,
          "width": 160,
          "height": 100,
          "fill": "#ecfdf5",
          "stroke": "#059669",
          "strokeWidth": 2,
          "label": "PostgreSQL",
          "labelFontFamily": "Sarabun",
          "labelFontSize": 15,
          "labelFontWeight": "700",
          "labelColor": "#065f46",
          "labelAlign": "center",
          "labelVAlign": "middle",
          "rotation": 0,
          "opacity": 1,
          "visible": true,
          "locked": false,
          "groupId": null
        },
        {
          "id": "conn_client_db",
          "type": "line",
          "name": "Request Flow",
          "x": 290,
          "y": 254,
          "width": 360,
          "height": 20,
          "x1": 300,
          "y1": 264,
          "x2": 640,
          "y2": 264,
          "route": "straight",
          "arrowStart": "none",
          "arrowEnd": "arrow",
          "stroke": "#475569",
          "strokeWidth": 2.5,
          "dash": "solid",
          "startBind": { "layerId": "box_client", "anchor": "right" },
          "endBind": { "layerId": "box_db", "anchor": "left" },
          "rotation": 0,
          "opacity": 1,
          "visible": true,
          "locked": false,
          "groupId": null
        }
      ]
    }
  ]
}
```
