# Adaptive Multi-Platform Layout & PWA Support

PDF Layer Studio runs on a **single URL** and adapts automatically across **Desktop**, **iPad / Tablet**, and **Mobile** viewports with full feature parity and **Add to Home Screen (PWA)** installability.

## Platform Breakpoints & Layout Modes

`js/app.js` (`initAdaptiveLayout()`) synchronizes `document.documentElement.dataset.layout` (`desktop` | `tablet` | `mobile`) with CSS media queries in `css/styles.css`:

| Mode | Viewport Width | Workspace Layout |
| :--- | :--- | :--- |
| **Desktop** | `> 1080px` | Classic 3-pane studio: left Pages sidebar, center Toolstrip + Canvas + Statusbar, right split Properties (top) & Layers (bottom) sidebar with draggable pane resizers. |
| **iPad / Tablet** | `768px – 1080px` | Full-width center canvas; left Pages sidebar and right Inspector/Layers sidebar convert into slide-over drawers toggled from the Topbar (`#btn-toggle-pages-drawer`, `#btn-toggle-inspector-drawer`). Right drawer switches full-height between `Properties` and `Layers` via segmented tabs. Secondary Topbar actions live in `#more-actions-sheet`. |
| **Mobile** | `< 768px` | Full-screen canvas (`100dvh` + `env(safe-area-inset-*)`), compact Topbar (Add PDF, Undo/Redo, Zoom Fit, Export, More), horizontally scrollable thumb-reachable Toolstrip above a 4-tab Bottom Navigation Bar (`#mobile-bottom-nav`: Pages, Layers, Properties, More). Tapping tabs opens/switches Bottom Sheets docked directly above the bottom nav bar; Pages sheet uses a 2-column thumbnail grid. |

## Touch Ergonomics & Canvas Gestures

Implemented across `css/styles.css` (`@media (pointer: coarse)`) and `js/interactions.js`:

- **60fps GPU Pinch-to-Zoom & 2-Finger Pan with Zero Flicker:** Unified Pointer-Event (`activeTouchPointers`) + TouchEvent/Safari `gesture*` handlers on `#canvas-viewport` (with `touch-action: none` on `.canvas-viewport.has-active-page`) apply pure GPU `translate3d(...) scale(...)` transforms during live pinching, committing `setZoom()` with exact focal-point scroll anchoring on release. `renderBasePageToCanvas()` in `js/pdfEngine.js` double-buffers PDF.js onto an offscreen canvas before atomically swapping into `#pdf-base-canvas`, and `renderStage()` debounces zoom-only PDF re-renders (130 ms) so zooming never flashes blank white.
- **Watertight Multi-Touch Gesture Isolation:** Landing a second touch pointer (`activeTouchPointers.size >= 2`, `touches.length >= 2`, or `!e.isPrimary`) immediately increments `pinchGeneration` and calls `abortActiveStageGesture()`, cancelling any in-progress single-finger pen, highlighter, eraser, shape, or connector gesture, and keeping touch drawing locked until all fingers lift plus a 260 ms cooldown (`lastPinchEndAt`).
- **High-Sampling Smooth Pen Engine (`120–240 Hz`):** `handleFreehandDrawGesture()` ingests all hardware samples via `PointerEvent.getCoalescedEvents()`, applies light real-time EMA jitter filtering (`alpha = 0.62` touch / `0.78` stylus & mouse), lowers sample threshold to `0.45 / zoom` pt, and renders `.toFixed(2)` quadratic Bezier previews via `requestAnimationFrame`.
- **Single-Finger Empty Background Pan:** On touch devices with the `select` tool active, dragging empty page background smoothly pans the viewport while tapping deselects layers.
- **Touch Double-Tap Inline Editing:** Tracks double-taps within 340 ms on unlocked text and shape layers to launch `startInlineTextEdit()` / `startInlineShapeTextEdit()`.
- **Long-Press Context Menu:** Holding a layer for 520 ms dispatches `studio:open-context-menu` to open `#stage-context-menu` at the touch coordinates.
- **Contextual Tool Options Bar (`#tool-options-bar`):** Houses quick settings and one-tap `.quick-color-presets` swatches for Highlight (`ปากกา/กรอบ`, presets, color, eyedropper, tip width), Eraser (`ลบทั้งเส้น/ลบเฉพาะจุด`, brush size), Draw/Pen (presets, color, eyedropper, tip width), and Text/Shapes/Lines (`#general-color-quick-options`). On Mobile it docks directly above `.toolstrip` so controls appear immediately without horizontal scrolling; on Desktop/Tablet it sits cleanly below `.toolstrip`.
- **Mobile Visual-Viewport Lock & Toolbar Auto-Scaling (`initMobileViewportGuard()` in `js/app.js`, `css/styles.css`, `index.html`):** Combines `maximum-scale=1.0, user-scalable=no`, global `gesture*` / 2-finger `touchmove` prevention, and toolbar `touch-action: manipulation` / `pan-x` with a real-time `window.visualViewport` failsafe that dynamically pins and counter-scales `.app-shell` (`translate3d(offsetLeft, offsetTop, 0) scale(1 / vv.scale)`), popovers, and modals whenever mobile Safari/Chrome zooms the browser viewport or opens the soft keyboard — ensuring toolbars never drift off-screen.
- **Mobile Single-Tap Selection & Slider Drag Stability:** Stage layer `pointerdown` stops propagation and `#canvas-viewport` checks exact background targets (`viewport` / `#page-stage-wrapper`) so synchronous `renderStage()` DOM rebuilds never cancel single-tap layer selection on touchscreens. `#properties-panel` tracks active range-slider drags (`isDraggingPropSlider` + `touch-action: pan-x`) so mobile browsers can drag sliders smoothly (including during multi-select batch edits) without losing the thumb mid-drag.
- **macOS Compatibility:** Full `⌘` (Command) shortcut parity (`⌘+Click` multi-select with Mac `Ctrl+Click` context-menu guard, `⌘A` select all, `⌘G`/`⌘⇧G` group/ungroup, `⌘+`/`⌘-`/`⌘0` zoom, `⌘C`/`⌘X`/`⌘V`/`⌘D`/`⌘Z`), proportional MacBook Trackpad pinch-zoom, and automatic `⌘` shortcut labels on macOS.
- **Floating Page Switcher Pill (`#adaptive-page-switcher`):** Appears at the top-center of the canvas viewport on Mobile and Tablet whenever pages exist, offering 1-tap `‹` / `›` page navigation and a center `หน้า X / Y` indicator that opens the Pages Drawer / Bottom Sheet.
- **Floating Touch Selection Bar (`#touch-selection-bar`):** Appears when layer(s) are selected on Tablet/Mobile for 1-tap `Edit Text`, `Properties`, `Duplicate`, `Delete`, and `More (...)`.
- **Enlarged Touch Hit Targets:** Resize handles, rotation knob, connector endpoints, and crop handles expand with invisible `::after` hit zones on coarse pointers; `pointercancel` cleanup prevents stuck drag listeners.
- **Touch Page Reordering:** Up/Down (`↑`/`↓`) buttons appear inside `.page-card-actions` on touch/tablet/mobile viewports to reorder pages without HTML5 drag-and-drop.
- **Body-Mounted Tool Popovers (`#shapes-popover`, `#lines-popover`):** Mounted directly under `<body>` (outside `.toolstrip`'s `overflow-x: auto` container) and positioned via `position: fixed` using `window.visualViewport` so iOS Safari Portrait (e.g., iPhone 13 Pro Max `428×926`) never clips popovers when opening upward above the bottom toolstrip.
- **Smart Popover Positioning:** Both popovers open upward above the bottom Toolstrip on Mobile Portrait and downward below the Toolstrip on Tablet/Desktop/Landscape, always clamped inside the viewport.

## PWA ("Add to Home Screen")

- **`manifest.json`:** Standalone display mode (`display: "standalone"`), `#0f1117` background, `#161922` theme color, and SVG + PNG icons (`icons/icon.svg`, `icons/icon-192.png`, `icons/icon-512.png`, `icons/icon-maskable-512.png`).
- **Apple / iOS Metadata (`index.html`):** `viewport-fit=cover`, `apple-mobile-web-app-capable`, `apple-mobile-web-app-status-bar-style="black-translucent"`, and `apple-touch-icon` (`icons/apple-touch-icon.png`).
- **Service Worker (`sw.js`):** Network-first app-shell caching for fast updates, offline shell fallback, and browser PWA installability.
- **iOS / iPadOS File Export & Project Save (`js/projectIO.js`, `js/app.js`):**
  - Uses the **Web Share API (`navigator.share({ files })`)** for native iOS Share Sheet ("Save to Files" / AirDrop) support in both Safari and Add-to-Home-Screen PWA standalone mode, with a 60-second Blob URL lifetime and `target="_blank"` anchor fallback.
  - Because async PDF generation expires iOS user-activation tokens, `#export-modal` presents a 1-tap `#export-ready-box` (`บันทึกลงเครื่อง / แชร์` + direct download link) on iOS/iPadOS once the PDF finishes building.
  - Project `.pdflayer.json` export is accessible from Desktop Topbar, Mobile/Tablet `เพิ่มเติม` sheet, and `#btn-export-save-json` inside the Export Modal; `#input-project-file` accepts `.json,.pdflayer.json,application/json,text/plain` for iOS Files app compatibility.
- **Install Triggers (`initPwaSupport()` in `js/app.js`):** Captures `beforeinstallprompt` for native one-tap installation on Android/Chrome/Desktop (`#btn-install-app-topbar` and `#btn-more-install-app`), hides install buttons when already running in `standalone` mode, and opens an interactive 3-step Safari guide modal (`#ios-install-modal`) on iOS/iPadOS.
