# PDF Layer Studio — Project Wiki

This is the persistent knowledge base for **PDF Layer Studio**, a 100% client-side web application for merging PDF files and editing pages with Photoshop/Figma-style layers (text, images, shapes, connectors, dual-mode highlights, freehand drawings, and a dual-mode pen/highlight eraser).

## Architecture Overview

- **Runtime:** Pure static web app (`index.html`, `manifest.json`, `sw.js`, `css/styles.css`, `js/*.js`, `icons/*`) with zero build step, single-URL adaptive Desktop/iPad/Mobile layouts, PWA Add-to-Home-Screen support, and no Node.js runtime dependency.
- **Core Browser Libraries (CDN):** `pdfjs-dist@3.11.174`, `pdf-lib@1.17.1`, `@pdf-lib/fontkit@1.1.1`, and Google Fonts for Thai & Latin typography.
- **Local Development Server:** Python static server via `serve.py` (`python serve.py [port]`).

## Branching Model

| Branch | Role | CI/CD Behavior |
| :--- | :--- | :--- |
| `dev` | Active development (default branch) | CI only (`node --check` + `cf deploy ./dist --dry-run`; not deployed publicly) |
| `prod` | Production release | Cloudflare Workers Production (`https://pdf-layer-studio.cchokcha.workers.dev`) & GitHub Pages (`https://chakapat-cho.github.io/pdf-layer-studio/`) |

## Wiki Pages

- [Adaptive Multi-Platform Layout & PWA Support](./responsive-pwa.md) — Single-URL Desktop/iPad/Mobile layouts, touch gestures, and PWA installation setup.
- [CI/CD & Cloudflare Deployment](./ci-cd-deployment.md) — GitHub Actions workflow, `cloudflare.config.ts`, secrets, and branch deployment setup.
- [Local Python MCP Server](./mcp-server.md) — Token-efficient semantic authoring tools, base64-free inspection, headless Chromium visual PNG previews, PDF text coordinate extraction, and high-DPI PDF/JPG export.
- [Change Log](./log.md) — Chronological log of project infrastructure and feature updates.

## Agent Rules & Skills

- [Project Rules (`AGENTS.md`)](../AGENTS.md) — Always-on workspace rules requiring the `pdf-layer-studio` skill (project copy and global mirror), Service Worker cache, and wiki to stay synchronized on every project update.
- [`pdf-layer-studio` Skill](../.agents/skills/pdf-layer-studio/SKILL.md) — Portable AI agent skill (schema reference + zero-dependency Python validator/connector auto-syncer/asset embedder) for generating `.pdflayer.json` projects from anywhere. Also installed globally at `~/.gemini/config/skills/pdf-layer-studio/`.
