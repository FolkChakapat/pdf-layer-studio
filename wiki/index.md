# PDF Layer Studio — Project Wiki

This is the persistent knowledge base for **PDF Layer Studio**, a 100% client-side web application for merging PDF files and editing pages with Photoshop/Figma-style layers (text, images, shapes, connectors, highlights, smart whiteout, and freehand drawings).

## Architecture Overview

- **Runtime:** Pure static web app (`index.html`, `css/styles.css`, `js/*.js`) with zero build step and no Node.js runtime dependency.
- **Core Browser Libraries (CDN):** `pdfjs-dist@3.11.174`, `pdf-lib@1.17.1`, `@pdf-lib/fontkit@1.1.1`, and Google Fonts for Thai & Latin typography.
- **Local Development Server:** Python static server via `serve.py` (`python serve.py [port]`).

## Branching Model

| Branch | Role | Deployment Target |
| :--- | :--- | :--- |
| `dev` | Active development (default branch) | Cloudflare Workers Preview (`dev-pdf-layer-studio.<subdomain>.workers.dev`) |
| `staging` | Pre-release / QA verification | Cloudflare Workers Preview (`staging-pdf-layer-studio.<subdomain>.workers.dev`) |
| `prod` | Production release | Cloudflare Workers Production (`pdf-layer-studio.<subdomain>.workers.dev`) |

## Wiki Pages

- [CI/CD & Cloudflare Deployment](./ci-cd-deployment.md) — GitHub Actions workflow, `cloudflare.config.ts`, secrets, and branch preview setup.
- [Change Log](./log.md) — Chronological log of project infrastructure and feature updates.
