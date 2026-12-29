# Project Log

## 2026-12-29 — Interactive MCP App Canvas (SEP-1865 + Antigravity Side Pane & Global View)

- Upgraded `mcp_server/` with a full single-file **Interactive MCP App** (`ui://pdf-layer-studio/studio.html`, MIME `text/html;profile=mcp-app`, CSP allowing Google Fonts):
  - Built `mcp_server/app_src/` (`main.js`, `styles.css`, `build_app.mjs`, `package.json`) using `@modelcontextprotocol/ext-apps` (`App`, `applyDocumentTheme`, `applyHostStyleVariables`) and directly bundling `js/shapes.js` into self-contained `mcp_server/studio_app.html` (`~553 KiB`).
  - Added public entrypoint tool `open_studio_canvas` (`aux_pane` with `hideFloatingComposer: true` + `global` entrypoints, safe `{}` empty-args launch) and 5 app-only tools (`visibility: ["app"]`): `app_list_projects`, `app_load_page_state` (with `render_base_png` headless PDF background rendering), `app_save_layer_changes` (eager persistence for drag/resize/inline text/props/add/delete/z-order + live bound-connector syncing), `app_create_quick_project`, and `app_export_project`.
  - Added Antigravity plugin template under `mcp_server/antigravity-plugin/` (`plugin.json`, `mcp_config.json`) and live selection context pills (`updateModelContext`) + `Ask AI to refine` (`sendMessage`) gated by `getHostCapabilities()`.
- Verified all 20 tools (15 public + 5 app-only), 3 resources, stdio wire `_meta`, and interactive save/export flows via `.\.venv\Scripts\python.exe mcp_server/test_mcp.py`.
- Synchronized `.agents/skills/pdf-layer-studio/SKILL.md` (and global mirror `~/.gemini/config/skills/pdf-layer-studio/SKILL.md`), `README.md`, `mcp_server/README.md`, and `wiki/mcp-server.md`.

## 2026-12-29 — Local Python MCP Server (Semantic Authoring + Headless Visual Preview & Export)

- Added a local Python MCP server under `mcp_server/` (`server.py`, `__main__.py`, `project_engine.py`, `headless_bridge.py`, `render_runner.html`, `test_mcp.py`, `requirements.txt`, `README.md`) supporting both MCP SDK v2 (`MCPServer`) and v1 (`FastMCP`) over `stdio` (default) or `streamable-http`/`sse`, plus root `.venv/` setup and `.gitignore` entries:
  - **Part 1 (Semantic Authoring & Token Efficiency — 9 tools):** `create_project`, `inspect_project` (strips all base64 payloads), `manage_pages`, `add_layers` (auto-fills schema defaults and embeds local `image_path` assets), `connect_layers`, `update_layers` (surgical single-page or cross-page edits + connector re-sync), `delete_layers`, `arrange_layers` (align, distribute, row/column/grid, Z-order), and `validate_project` backed directly by `.agents/skills/pdf-layer-studio/scripts/validate_project.py`.
  - **Part 2 (Visual Headless Preview & PDF Pipeline — 5 tools):** `import_pdf_as_project` (`pypdf` exact dimensions & rotations), `inspect_pdf_page_text` (`pdf.js` top-left bounding boxes for accurate annotations/whiteouts), `render_page_preview` (returns inline MCP `ImageContent` PNG rendered via real frontend ES modules & Google Fonts in headless Chromium CDP, with optional `show_grid=True` 50pt/100pt ruler), `export_pdf` (high-DPI merged PDF with preserved vectors & clickable Link Annotations), and `export_jpg`.
  - **Resources (2):** `pdflayer://presets` and `pdflayer://schema`.
- Verified all 14 tools, 2 resources, stdio MCP client handshake, real Thai/English Chromium PNG rendering, PDF Link Annotation export, JPG export, and PDF round-trip import via `python mcp_server/test_mcp.py`.
- Synchronized `.agents/skills/pdf-layer-studio/SKILL.md` (and global mirror `~/.gemini/config/skills/pdf-layer-studio/SKILL.md`), updated `README.md`, and documented architecture in `wiki/mcp-server.md` and `wiki/index.md`.

## 2026-12-29 — Add Project Memory Rule (`AGENTS.md`) for Mandatory Skill Sync

- Added always-on workspace rule [`AGENTS.md`](../AGENTS.md) requiring every project update to review and synchronize `.agents/skills/pdf-layer-studio/` (`SKILL.md`, `references/schema.md`, `scripts/validate_project.py`) and mirror changes to the global skill copy at `~/.gemini/config/skills/pdf-layer-studio/`.
- Updated `wiki/index.md` to reference `AGENTS.md`.

## 2026-12-29 — Quick Zoom Shortcuts (`100%` & `Fit to Screen`)

- Added dedicated **`100%`** (`#btn-zoom-100`, shortcut `Ctrl+1`/`⌘1`/`1`, highlighted when at `100%`) and **`Fit to Screen`** (`#btn-zoom-fit-btn`, shortcut `Ctrl+0`/`⌘0`/`0`) quick buttons inside `.zoom-controls` on Desktop/Tablet and inside `#more-actions-sheet` on Mobile/Tablet (`index.html`, `css/styles.css`, `js/app.js`, `js/renderer.js`, `js/i18n.js`).
- Bumped Service Worker cache to `pdf-layer-studio-v13` (`sw.js`).

## 2026-12-29 — Hyperlinks (Text/Image/Shapes + PDF Link Annotations), Multi-Line Watermark Fix, Curved Arrow Default & Skill Update

- **Clickable Hyperlinks on Text, Images & Shapes (`js/state.js`, `js/renderer.js`, `js/pdfEngine.js`, `js/i18n.js`, `css/styles.css`):**
  - Added optional `link` URL property (normalized via `normalizeHyperlinkUrl()`, rejecting unsafe schemes) to `text`, `image`, and `SHAPE_TYPES` layers, plus optional `underline` toggle (`U`) for `text` layers (rendered on stage and high-DPI PDF/JPG exports).
  - Added a **Hyperlink (`🔗`)** section in Properties Inspector with URL input, Open in New Tab (`↗`), and Clear (`✕`), clickable `🔗` stage badges (`.layer-link-badge`), and `🔗` indicators in the Layers stack.
  - Upgraded `exportMergedPdf()` (`attachPdfLinkAnnotations()`) to embed standards-compliant PDF URI Link Annotations (`/Subtype /Link` with `/S /URI`) matching each visible linked layer's bounding box (including rotated layers).
- **Multi-Line Watermark & Auto-Expanding Text Height Fix (`index.html`, `js/app.js`, `js/state.js`, `js/renderer.js`):**
  - Upgraded `#wm-text` in `#batch-overlay-modal` to a multi-line `<textarea>` and computed exact wrapped `boxW` / `boxH` using `measureTextBoxMetrics()` (`Canvas 2D` + Thai `Intl.Segmenter`).
  - Added center-preserving auto-height expansion (`maybeExpandTextLayerHeight()`) inside `updateLayer()` whenever editing `text`, `fontSize`, or `lineHeight` would overflow a text box (preserving vertical center when `vAlign === 'middle'` so rotated watermarks never clip or drift off-center), and updated `.layer-text-content` vertical alignment to `safe center` / `safe flex-end`.
- **Curved Arrow Default (`js/state.js`, `index.html`, `js/app.js`, `js/renderer.js`):**
  - Changed default `state.activeLineTool` (toolbar icon, split button, and `A` shortcut) from `'arrow'` to `'curvedArrow'` (`ลูกศรโค้ง`).
- **Updated `pdf-layer-studio` Agent Skill (`.agents/skills/pdf-layer-studio/` & global `~/.gemini/config/skills/pdf-layer-studio/`):**
  - Documented `link` (hyperlinks), `underline`, multi-line text/watermark sizing, curved arrow default, JPG import/export, and TH/EN UI in `SKILL.md` and `references/schema.md`, and added `link` URL validation & `--fix` scheme normalization to `scripts/validate_project.py`.
- Bumped Service Worker cache to `pdf-layer-studio-v12` (`sw.js`).

## 2026-12-29 — JPG Document Import/Export, Thai/English Language Switcher & Live Composite Page Thumbnails

- **JPG Document Import & Export (`js/pdfEngine.js`, `js/projectIO.js`, `js/app.js`, `index.html`, `css/styles.css`):**
  - Added `importJpgFiles()` with EXIF orientation detection and native JPEG embedding into 1-page in-memory PDFs (aspect-ratio normalized to A4/16:9 point scales) so imported JPG documents seamlessly support layers, rotation, Undo/Redo, Auto-Save, `.pdflayer.json`, and PDF/JPG export. Added entry points in Topbar (`#btn-import-jpg`), Empty Welcome Screen (`#btn-welcome-import-jpg`), Pages Sidebar (`#btn-sidebar-add-jpg`), Full-Screen Page Grid Modal, Adaptive More Actions Sheet, and drag-and-drop onto empty workspace or pages areas.
  - Added `renderPageToJpgBlob()`, `exportPagesAsJpg()`, and a zero-dependency pure-JS UTF-8 `buildZipBlob()` (ZIP STORE) packager. Upgraded `#export-modal` with a **PDF / JPG** format toggle, JPG compression quality slider (`60%–100%`), and multi-page output choice (single `.zip` archive or separate `.jpg` downloads) across All, Selected, and Custom Range scopes, with iOS/iPadOS Ready-to-Save Share Sheet support.
- **Bilingual Thai / English Language Switcher (`js/i18n.js`, `index.html`, `css/styles.css`, `js/app.js`, `js/renderer.js`, `js/state.js`, `js/interactions.js`, `js/eyedropper.js`, `js/imageTools.js`, `js/pdfEngine.js`):**
  - Added `js/i18n.js` (`localStorage: pdfStudio.lang`, default `th`) with full `th`/`en` translation dictionaries, `data-i18n*` DOM translation runner, macOS `⌘` shortcut localization, and reactive `onLangChange()` updates.
  - Added instant **TH / EN** segmented toggle (`#lang-toggle-group`) in the Topbar (Desktop/Tablet/Mobile) and inside `#more-actions-sheet`.
- **Live Composite Page Thumbnails (`js/pdfEngine.js`, `js/renderer.js`):**
  - Added offscreen double-buffered `renderCompositePageToCanvas()` rendering both the base PDF page and all visible layers in exact z-order for `#pages-list` and `#page-grid-modal`.
  - Replaced static base-only thumbnail cache keys with a fast deterministic FNV-1a `computePageThumbKey(page)` fingerprint covering base dimensions, rotation, visibility, and every visible layer's geometry/style/strokes, plus debounced in-place thumbnail refresh (`scheduleActivePageThumbRefresh()`) on `layer-props` edits for zero-flicker live previews.
- Updated `sw.js` (`APP_SHELL` includes `./js/i18n.js`, cache bumped to `pdf-layer-studio-v11`) and verified all 3 features live across Desktop (`1440×900`) and Mobile (`390×844`) with 0 console errors.

## 2026-12-29 — Import JSON Modal (File or Raw Text, Start Fresh or Insert Between Pages)

- **Flexible JSON Project Importer (`js/projectIO.js`):**
  - Added `parseProjectJsonText()` (auto-strips UTF-8 BOM and Markdown ```` ```json ... ``` ```` code fences, validates schema, and returns page/layer/source counts) and `importProjectJsonData()` / `importProjectFromText()`.
  - Supports both full-project replacement (`mode: 'replace'`) and **mid-document page insertion (`mode: 'insert'`)** at `after-selected`, `before-selected`, `start`, `end`, or `after-page` (exact 1-based slot) with collision-free ID remapping (`sources`, `pages`, `groups`, `layers`, and bound connector `startBind`/`endBind` + `syncConnectedLines()`) and full single-step Undo (`pushHistory()`).
- **Import JSON Modal & Multi-Entry UI (`index.html`, `css/styles.css`, `js/app.js`):**
  - Added `#import-json-modal` with segmented **Paste JSON Text** (monospace textarea + Clipboard paste + Clear) and **Choose File** (drag-and-drop zone + `.json`/`.pdflayer.json` picker) tabs, live validation/summary preview, and dynamic placement controls whenever the workspace already contains pages.
  - Added entry points on the Empty Welcome Screen (`#btn-welcome-import-json`), Desktop Topbar (`#btn-load-project`), Left Pages Sidebar (`#btn-sidebar-import-json`), Full-Screen Page Grid Modal (`#btn-grid-import-json`), and Adaptive Mobile/Tablet More Sheet (`#btn-more-import-json`); dragging a `.json` file onto an existing workspace now opens `#import-json-modal` preloaded so users can insert without accidentally replacing open work.
- Bumped Service Worker cache to `pdf-layer-studio-v10` (`sw.js`) and verified live across Desktop (`1440×900`, fenced text import + file insert between pages + Undo) and Mobile (`390×844`) with 0 console errors.

## 2026-12-29 — Portable `pdf-layer-studio` Agent Skill

- Created a self-contained, portable AI agent skill under `.agents/skills/pdf-layer-studio/` (and installed a matching global copy at `~/.gemini/config/skills/pdf-layer-studio/` for cross-workspace use):
  - `SKILL.md`: End-to-end authoring workflow, page size presets, layout/typography guidelines, and verification steps for generating `.pdflayer.json` projects.
  - `references/schema.md`: Full `.pdflayer.json` v1 specification covering top-level envelope, base64 PDF `sources`, blank/PDF pages, `groups`, `text`, all 10 `SHAPE_TYPES`, smart `line` connectors (`startBind`/`endBind`, `straight`/`elbow`/`curved`), `highlight`, multi-stroke `draw`, and `image` layers.
  - `scripts/validate_project.py`: Zero-dependency Python 3 validator, UTF-8/BOM-safe parser, `--fix` auto-syncer (computes exact rotated anchor points + connector bounding boxes and normalizes `worldStrokes` on `draw` layers), plus `embed-image` and `embed-pdf` asset helpers.
- Verified `--fix --strict` validation and `embed-image` end-to-end (`0 errors, 0 warnings`).

## 2026-12-29 — Mobile Visual-Viewport Lock & Toolbar Auto-Scaling on Browser Zoom

- **Prevented Browser-Level Page Zoom Clipping Toolbars Off-Screen (`index.html`, `css/styles.css`, `js/app.js`, `js/interactions.js`, `sw.js`):**
  - Updated `<meta name="viewport">` to include `maximum-scale=1.0, user-scalable=no, viewport-fit=cover`, added `overscroll-behavior: none`, and applied `touch-action: manipulation` / `touch-action: pan-x` to mobile toolbars so rapid taps or edge pinches never zoom the outer browser page.
  - Added global `gesturestart`/`gesturechange`/`gestureend` and multi-touch `touchmove` prevention in `initMobileViewportGuard()` (`js/app.js`) so Safari/mobile browsers cannot hijack 2-finger pinches started near chrome bars.
  - Added live `window.visualViewport` auto-scaling & pinning (`.app-shell.vv-locked` with `translate3d(vv.offsetLeft, vv.offsetTop, 0) scale(1 / vv.scale)` and matching `vv.width * scale × vv.height * scale` dimensions), plus counter-scaled popover/modal positioning (`positionToolPopover`, `html.vv-zoomed`) and effective-scale pointer math in `getPageCoordsFromPointer()`, `handleRotateGesture()`, and `applyPinchTransform()` (`js/interactions.js`), guaranteeing toolbars remain 100% on-screen and interactive even if mobile Safari forces viewport zoom or opens the soft keyboard.
  - Bumped Service Worker cache to `pdf-layer-studio-v9`.

## 2026-12-29 — Major Studio Upgrade (11-Item Productivity, Mobile & macOS Batch)

- **Blank Page Size Presets & PowerPoint Slide Mode (`js/state.js`, `js/app.js`, `js/renderer.js`, `index.html`, `css/styles.css`):**
  - Added `#page-size-modal` with 8 presets (`PAGE_SIZE_PRESETS`), including **PowerPoint 16:9** (`960×540 pt`) and **PowerPoint 4:3** (`720×540 pt`), A4 Portrait/Landscape, A3, A5, US Letter, and Square 1:1, plus custom `W × H` inputs, a Swap Orientation button, and a **Resize Current Blank Page** action (`resizeBlankPage()`). Blank page cards, Base layer rows, and the statusbar now display `page.pageLabel`.
- **Split Shape & Line Tool Buttons + Free Curve Default (`index.html`, `css/styles.css`, `js/app.js`, `js/renderer.js`, `js/shapes.js`, `js/interactions.js`):**
  - Split `#shapes-dropdown` into `#btn-shape-use` (1-tap immediate activation) + `#btn-shape-menu` (caret popover) and `#lines-dropdown` into `#btn-line-use` + `#btn-line-menu`.
  - Changed curved arrow default `curveStyle` from `'arch'` to `'free'` (`โค้งอิสระ` with dual Bezier handles) and changed `DEFAULT_TOOL_KEEP_MAP.shape` to `true` (Shapes now stay active by default).
- **Database Cylinder Shape (`js/state.js`, `js/shapes.js`, `js/interactions.js`, `index.html`):**
  - Added `'database'` (`ฐานข้อมูล`) to `SHAPE_TYPES`, `SHAPE_META`, `#shapes-popover`, live SVG drag preview, stage SVG renderer, and Canvas 2D high-DPI PDF export.
- **Quick Color Presets Near Tools & Unified `16pt` Default Font Size (`index.html`, `css/styles.css`, `js/state.js`, `js/app.js`, `js/renderer.js`, `js/interactions.js`, `js/pdfEngine.js`):**
  - Added `.quick-color-presets` swatch strips directly inside `#tool-options-bar` for Highlight, Pen/Draw, and a new `#general-color-quick-options` strip for Text, Shapes, and Lines (`state.toolColors`), while preserving all color controls in Properties.
  - Unified default font size across Text layers and Shape labels to `DEFAULT_FONT_SIZE = 16` (`16pt`).
- **Multi-Select Batch Property Editing (`js/state.js`, `js/renderer.js`):**
  - Added `updateLayersBatch(pageId, layerIds, patchOrFn, recordHistory)` and upgraded Properties `bindProp()` so editing Opacity, Rotation, Width/Height, Fill/Stroke/Stroke Width, Typography (cross-mapped between Text layers and Shape labels), and Line styles updates all unlocked selected layers simultaneously in a single Undo step.
- **Visible Off-Board Pasteboard (`css/styles.css`):**
  - Changed `.layers-container` from `overflow: hidden` to `overflow: visible` (with expanded `.page-stage-wrapper` padding) so elements positioned partially or fully outside page boundaries remain visible on the dark pasteboard while PDF export still clips cleanly to page bounds.
- **Mobile Bug Fixes (`js/interactions.js`, `js/renderer.js`, `css/styles.css`):**
  - **Single-tap selection fix:** Guarded `viewport` touch background pan/deselect to exact empty-background targets (`e.target === viewport || e.target.id === 'page-stage-wrapper'`) and called `e.stopPropagation()` on stage layer `pointerdown`, preventing synchronous DOM rebuilds inside `renderStage()` from detaching `e.target` and falsely triggering deselect on single taps.
  - **Properties range slider drag fix:** Added `ensurePropSliderDragGuard()` (`isDraggingPropSlider` tracked via `pointerdown`/`touchstart` on range inputs in `#properties-panel`) plus `touch-action: pan-x` on `.prop-range-row input[type="range"]`, preventing `renderPropertiesPanel()` from rebuilding sliders mid-drag on iOS/mobile (where range inputs do not receive focus on touch).
- **macOS Keyboard & Trackpad Support (`js/app.js`, `js/interactions.js`, `js/renderer.js`):**
  - Added `⌘+Click` multi-select (guarding Mac `Ctrl+Click` so native right-click context menus remain unobstructed), `⌘A` select-all unlocked layers, `⌘+`/`⌘-`/`⌘0` zoom shortcuts, smooth proportional MacBook Trackpad pinch-to-zoom (`wheel` with `ctrlKey`), and automatic `⌘` shortcut labels on macOS (`initMacShortcutLabels()`).
- Bumped Service Worker cache to `pdf-layer-studio-v8` (`sw.js`) and verified all 11 items live across Desktop (`1440×900`) and Mobile (`428×926`) with 0 console errors.

## 2026-12-29 — Dual Curve Styles: Smooth Arch (`โค้งมน`) & Free Bezier (`โค้งอิสระ`)

- Added `curveStyle: 'arch' | 'free'` setting to curved connectors (`js/shapes.js`, `js/renderer.js`, `js/interactions.js`):
  - **`โค้งมน` (`arch`):** Symmetrical arch with a single apex bend handle (`curve-bend`), slider (`-100%..+100%`), and 1-tap side flip.
  - **`โค้งอิสระ` (`free`):** Organic S-curve / classic anchor-normal routing with two independent draggable Bezier control handles (`curve-cp1`, `curve-cp2`), dashed amber tangent guide lines on selection, mirror flip (`สลับฝั่ง ⇄`), and reset (`รีเซ็ตโค้ง`), exported identically to high-DPI PDF.
- Bumped Service Worker cache to `pdf-layer-studio-v7`.

## 2026-12-29 — Trash Can Delete Icons in Layers Panel

- Replaced the `#btn-layer-del` header button label (`✕`) in `index.html` with a clear Trash Can SVG icon (disabled unless at least one selected layer is unlocked) and added a per-row Trash Can delete button (`btnRowDel`) to each layer row in `js/renderer.js` (`css/styles.css`), bumping Service Worker cache to `pdf-layer-studio-v6`.

## 2026-12-29 — Adjustable Curved Arrow Direction & Bend Handle

- Added signed `curveOffset` support to curved connectors in `js/shapes.js` (`computeConnectorGeometry` + `drawConnectorOnCanvas`) so curved lines/arrows bend cleanly in either direction and export identically to high-DPI PDF.
- Added an interactive amber diamond curve handle (`data-handle="curve-bend"`, `.handle-curve-bend`) at the exact curve apex (`t = 0.5`) on stage (`js/renderer.js`, `js/interactions.js`, `css/styles.css`) for direct mouse/touch dragging to bend or flip curves live.
- Added curved direction & bend controls (`ความโค้ง` slider `-100%..+100%` + `โค้งอีกฝั่ง` / `สลับฝั่ง ⇄` / `โค้งฝั่งนี้` buttons) inside the Line/Arrow Properties inspector (`js/renderer.js`); bumped Service Worker cache to `pdf-layer-studio-v5`.

## 2026-12-29 — Set Highlight Default Mode to Pen

- Changed `state.highlightSettings.mode` default from `'shape'` to `'pen'` in `js/state.js` and updated initial `#highlight-quick-options` toggle state in `index.html` (showing `[ปากกา | กรอบ]` with `ปากกา` active and tip size slider visible by default).
- Bumped Service Worker cache version to `pdf-layer-studio-v4` in `sw.js`.

## 2026-12-29 — Per-Tool Sticky Settings & iOS Portrait Popover Clipping Fix

- **Per-Tool Sticky / Auto-Reset Settings (`js/state.js`, `js/renderer.js`, `js/app.js`, `index.html`, `css/styles.css`):**
  - Replaced the single global `autoResetTool` boolean with per-tool `state.toolKeepMap` (`localStorage: pdfStudio.toolKeepMap`).
  - Defaults: **`draw` (Pen), `highlight`, `eraser` = keep active (`true`)**; **`text`, `shape`, `line`, `image` = auto-reset to Select (`false`)**.
  - Toolstrip button (`#btn-tool-lock-mode`) toggles the active tool's setting directly when on an editing tool, and opens `#tool-lock-modal` (full per-tool settings checklist + Reset Defaults) when on `select` or via `#btn-more-tool-lock` in the More Sheet.
- **Fixed iPhone Portrait Shapes & Lines Popover Clipping (`index.html`, `css/styles.css`, `js/app.js`, `sw.js`):**
  - Moved `#shapes-popover` and `#lines-popover` out of `.toolstrip` (`overflow-x: auto; -webkit-overflow-scrolling: touch`) directly to `<body>` root so iOS Safari WebKit never clips fixed popovers in portrait mode.
  - Updated `positionToolPopover()` to use `window.visualViewport` coordinates for exact upward/downward placement across iPhone Portrait, iPhone Landscape, iPad, and Desktop; bumped Service Worker cache to `pdf-layer-studio-v3`.

## 2026-12-28 — Remove `staging` Branch (Simplify to `dev` + `prod`)

- Deleted local and remote `staging` branch (`origin/staging`), simplifying the repository to a 2-branch model (`dev` for active development + CI dry-run, `prod` for Cloudflare Workers & GitHub Pages production).
- Removed `staging` triggers and preview deploy step from `.github/workflows/deploy.yml` and updated `wiki/index.md` and `wiki/ci-cd-deployment.md`.

## 2026-12-28 — Unified Pointer-Event Pinch Isolation & 120–240 Hz Smooth Pen Sampling

- **Watertight 2-Finger Pinch Isolation (`js/interactions.js`, `js/renderer.js`, `css/styles.css`, `sw.js`):**
  - Rebuilt 2-finger pinch-to-zoom around a unified `activeTouchPointers` Pointer-Event tracker (synchronized 1:1 with stage `pointerdown`/`pointermove`/`pointerup`) plus `touchstart`/`touchmove`/`gesture*` prevention and `.canvas-viewport.has-active-page { touch-action: none }` so iOS Safari never hijacks 2-finger pinch.
  - Added `pinchGeneration` counter and 260 ms post-pinch cooldown (`lastPinchEndAt`) so staggered finger landings/lifts during 2-finger pinch in Pen or Highlighter mode can never commit a stray stroke.
  - Bumped Service Worker cache name in `sw.js` (`pdf-layer-studio-v2`) so installed mobile/iPad PWAs immediately evict stale assets.
- **High-Sampling Smooth Pen Engine (`js/interactions.js`):**
  - Added `PointerEvent.getCoalescedEvents()` ingestion for full 120–240 Hz touch/Apple Pencil hardware sampling, sub-pixel minimum distance (`0.45 / zoom` pt), light real-time EMA jitter smoothing (`alpha = 0.62` touch / `0.78` mouse & pen), `.toFixed(2)` Bezier path precision, and rAF-batched live preview updates.

## 2026-12-28 — iPhone/iPad Native File Export (Save to Files) & JSON Project Shortcut

- **Fixed iOS Safari / PWA Standalone File Saving (`js/projectIO.js`, `js/app.js`, `index.html`, `css/styles.css`):**
  - Replaced short 1.5 s Blob URL revocation with 60 s lifetime and added Web Share API (`navigator.share({ files })`) support (`shareBlobFile`, `canShareFile`, `isAppleTouchDevice`) so iPhone/iPad users can save PDFs and `.pdflayer.json` projects directly to the iOS Files app or AirDrop.
  - Added `#export-ready-box` inside `#export-modal` for iOS/iPadOS after async PDF builds finish, providing a fresh 1-tap `บันทึกลงเครื่อง / แชร์` button (preserving iOS user activation) plus a direct `<a target="_blank" download>` fallback.
  - Added a quick `บันทึกโปรเจกต์ (.json)` button directly inside the Export Modal footer (`#btn-export-save-json`) alongside the Topbar and More Actions sheet buttons, and widened `#input-project-file` `accept` to `.json,.pdflayer.json,application/json,text/plain` so `.pdflayer.json` is never greyed out in iOS Files.

## 2026-12-28 — Zero-Flicker Double-Buffered Zoom & 2-Finger Pinch Gesture Cancellation

- **Eliminated Zoom Flicker (`js/pdfEngine.js`, `js/renderer.js`, `js/interactions.js`):**
  - Refactored `renderBasePageToCanvas()` to render PDF.js onto an offscreen `<canvas>` and atomically swap pixels into `#pdf-base-canvas` only when the latest render sequence finishes, preventing blank-white flashes during zoom.
  - Added 130 ms debounce in `renderStage()` for zoom-only re-renders while immediately scaling CSS display dimensions smoothly.
  - Upgraded 2-finger pinch-to-zoom on `#canvas-viewport` to GPU-composited `transform: translate3d(...) scale(...)` during active pinching, committing `setZoom()` + exact focal-point scroll anchoring once on `touchend`.
- **Eliminated Stray Pen/Highlighter Strokes During 2-Finger Pinch (`js/interactions.js`):**
  - Added an active-gesture abort registry (`registerActiveGestureCancel` / `abortActiveStageGesture`) triggered immediately on `touches.length >= 2` or secondary `pointerdown` (`!e.isPrimary`), aborting in-progress pen, highlighter, eraser, shape, and connector gestures before committing.
  - Added 45 ms / 4 px touch preview grace delay in `handleFreehandDrawGesture()` and 65 ms / 5 px grace delay in `handleEraserGesture()`.
- Updated `wiki/responsive-pwa.md` and verified zero-flicker rapid zoom & single-pointer drawing at `http://127.0.0.1:8080` (0 console errors).

## 2026-12-28 — Update GitHub Pages URL & Remote Origin (`chakapat-cho`)

- Updated GitHub Pages mirror URL from `folkchakapat.github.io` to `https://chakapat-cho.github.io/pdf-layer-studio/` in `README.md` and `wiki/ci-cd-deployment.md` following the GitHub username rename.
- Updated local git `origin` remote URL to `https://github.com/chakapat-cho/pdf-layer-studio.git`.

## 2026-12-28 — Single-Layer Multi-Stroke Ink Merging (Pen & Pen Highlighter)

- Upgraded `draw` layers (`js/state.js`, `js/renderer.js`, `js/pdfEngine.js`, `js/interactions.js`) to a multi-stroke `strokes: [{ points, stroke, strokeWidth }, ...]` model via `getDrawLayerStrokes(layer)` while maintaining 100% backward compatibility with legacy single-stroke `layer.points` projects.
- Consecutive pen strokes automatically merge into a single unlocked, visible `ปากกา / วาดเส้น` layer per page (and pen highlighter strokes merge into a single separate `ไฮไลต์ (ปากกา)` layer), each preserving individual stroke color and tip width, expanding the layer bounding box dynamically, and pushing per-stroke Undo snapshots.
- Updated both Eraser modes to operate at the individual stroke level inside merged ink layers: `ลบทั้งเส้น` removes only the touched stroke(s), and `ลบเฉพาะจุด` splits only the touched stroke into sub-strokes inside the same single layer (removing the layer only when all strokes are erased).
- Properties panel displays stroke count (`สไตล์เส้นวาด / ลายเซ็น (N เส้น)`) and applies color/tip-width edits across all strokes in the layer; live resize updates all SVG `<path>` elements together; high-DPI PDF export draws every stroke accurately.
- Verified live at `http://127.0.0.1:8080` across pen merging, per-stroke Undo, whole-stroke & partial erasing, Properties, and pen highlighter merging (0 console errors).

## 2026-12-28 — Dual-Mode Pen/Highlight Eraser & Distraction-Free Pen Writing

- **Eraser Tool (`eraser`, shortcut `E`) replacing `ปิดทับ` (`whiteout`)** (`index.html`, `js/state.js`, `js/interactions.js`, `js/renderer.js`, `js/app.js`, `css/styles.css`):
  - Scoped strictly to unlocked, visible pen (`draw`) and highlight (`highlight` / freehand highlighter) layers — never deletes text, images, shapes, or connectors.
  - Supports two modes selectable via `#eraser-quick-options` (`state.eraserSettings.mode`):
    - **Whole Stroke (`stroke`, default):** Removes any hit pen stroke or highlight layer immediately on sweep.
    - **Partial (`partial`):** Subdivides and splits `draw` strokes precisely where the eraser brush passes (and splits unrotated highlight boxes horizontally), with adjustable brush size (`6–48px`), live `#eraser-cursor` ring, and single-step Undo support per sweep.
- **No Bounding Box While Writing with Pen** (`js/interactions.js`, `js/state.js`, `js/renderer.js`, `css/styles.css`):
  - Pen and freehand highlighter strokes are added with `selectAfter = false` and active selection is cleared when entering `draw`, `eraser`, or `highlight (pen)` mode; stage CSS suppresses hover frames and selection handles while writing/erasing (strokes remain fully selectable and editable via the Select tool).
- **Contextual Tool Options Bar (`#tool-options-bar`) & Mobile Topbar Polish:** Extracted Highlight, Eraser, and Pen quick settings out of `.toolstrip` into `#tool-options-bar` so Mobile displays tool settings immediately above `.toolstrip` without horizontal scrolling (and Desktop/Tablet show it cleanly below `.toolstrip`); marked `#btn-install-app-topbar` as `desktop-only` so `beforeinstallprompt` never clips the Mobile `Export PDF` button (`index.html`, `css/styles.css`, `js/renderer.js`).
- **Floating Mobile/Tablet Page Switcher Pill (`#adaptive-page-switcher`):** Added an on-canvas `‹ หน้า X / Y ›` pill at the top-center of `.editor-center` on Mobile and Tablet for immediate 1-tap previous/next page switching and opening the Pages Bottom Sheet/Drawer (`index.html`, `css/styles.css`, `js/renderer.js`, `js/app.js`).
- Verified live at `http://127.0.0.1:8080` (0 console errors).

## 2026-12-28 — Highlight Pen/Shape Modes, Custom Export Page Ranges & Sticky Tool Toggle

- **Highlight Shape & Pen Modes + Tip Size (`index.html`, `js/state.js`, `js/interactions.js`, `js/renderer.js`, `css/styles.css`):**
  - Added dual modes to the Highlight tool (`state.highlightSettings.mode`: `'shape'` for rectangular boxes, `'pen'` for translucent freehand highlighter strokes) with inline color picker, eyedropper, and tip size slider (`6–48px`).
  - Expanded Pen/Draw (`draw`) tip size slider to `1–32px` and Properties panel stroke width up to `64pt`; freehand highlight layers render with `🖍` badge and `สไตล์ปากกาไฮไลต์` inspector title and export cleanly via `pdfEngine.js`.
  - Enabled centered multi-row wrapping on Desktop `.toolstrip` so active quick-options never overflow into sidebars.
- **Custom Export Page Range (`index.html`, `js/app.js`, `js/pdfEngine.js`):**
  - Added `ระบุเลขหน้า` (`custom`) scope in `#export-modal` supporting comma lists (`1,2,3`), ranges (`1-5`), and combinations (`1,3-5`) with live validation, matched-page preview, and exact ordered page export in `exportMergedPdf()`.
- **Sticky Tool vs Auto-Reset Setting (`js/state.js`, `js/interactions.js`, `js/renderer.js`, `js/app.js`):**
  - Added persistent `state.autoResetTool` (`localStorage: pdfStudio.autoResetTool`) defaulting to `false` (keep active tool until user switches manually) with a toggle button in the Toolstrip (`#btn-tool-lock-mode`) and More Actions sheet (`#btn-more-tool-lock`), plus a blur guard so finishing inline text editing doesn't spawn an unintended extra text layer.
- Verified all 3 features live at `http://127.0.0.1:8080` with 0 console errors.

## 2026-12-28 — Single-URL Adaptive Desktop/iPad/Mobile Layout & PWA Support

- Implemented full-feature single-URL adaptive layouts in `index.html`, `css/styles.css`, `js/app.js`, and `js/renderer.js`:
  - **Desktop (`> 1080px`):** Preserves the full 3-pane studio layout unchanged.
  - **iPad / Tablet (`768px – 1080px`):** Full-width canvas with slide-over Left (Pages) and Right (tabbed Properties/Layers) drawers plus More Actions menu.
  - **Mobile (`< 768px`):** Full-screen canvas (`100dvh` + safe-area insets), compact Topbar, thumb-reachable scrollable Toolstrip, 4-tab Bottom Navigation Bar with docked Bottom Sheets, and Floating Touch Selection Bar.
- Added touch gestures and ergonomics in `js/interactions.js` and `css/styles.css`: 2-finger pinch-to-zoom & pan, single-finger background pan, touch double-tap inline text editing, long-press context menu, enlarged touch handle hit zones, `pointercancel` cleanup, and touch-friendly page reorder buttons.
- Added PWA ("Add to Home Screen") support: `manifest.json`, `sw.js` (Network-First app-shell Service Worker), SVG + PNG icons in `icons/`, iOS Safari install guide modal, and updated `.github/workflows/deploy.yml` and `serve.py` to bundle and serve all PWA assets.
- Verified across Desktop (`1440x900`), iPad (`820x1180`), and Mobile (`390x844`) viewports with zero console errors; added `wiki/responsive-pwa.md`.

## 2026-12-28 — Restrict `dev` to CI-Only & Record `cchokcha.workers.dev`

- Updated `.github/workflows/deploy.yml` so pushes to `dev` run CI validation only (`node --check` + `cf deploy ./dist --dry-run`) without deploying a public preview URL.
- Kept `staging` deploying to the `staging` Preview URL (`https://staging-pdf-layer-studio.cchokcha.workers.dev`) and `prod` deploying to the Production URL (`https://pdf-layer-studio.cchokcha.workers.dev`).
- Updated `README.md` Live Demo section to list both Cloudflare Workers (`https://pdf-layer-studio.cchokcha.workers.dev`) and GitHub Pages (`https://folkchakapat.github.io/pdf-layer-studio/`).
- Updated `wiki/index.md` and `wiki/ci-cd-deployment.md` with the new `cchokcha.workers.dev` subdomain and CI-only `dev` policy.

## 2026-12-28 — Branch Model & Cloudflare Workers Static Assets CI/CD

- Synced local default branch from `main` to `dev` (`origin/dev`) and added `staging` and `prod` branches.
- Added `cloudflare.config.ts` (assets-only Workers Static Assets config with `workersDev: true`, `previewUrls: true`, and `observability` enabled).
- Added `.github/workflows/deploy.yml` using `cf` CLI.
- Updated `.gitignore` to exclude `dist/` and `.cloudflare/`.
- Verified JS syntax checks and `cf deploy ./dist --dry-run` locally (`cf 1.4.0`, 14 static asset files packaged cleanly).
- Initialized project LLM Wiki under `wiki/`.
