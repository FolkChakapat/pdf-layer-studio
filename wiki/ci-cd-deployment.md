# CI/CD & Cloudflare Deployment

PDF Layer Studio deploys as an assets-only **Cloudflare Worker (Workers Static Assets)** via GitHub Actions using the official Cloudflare CLI (`cf`).

## Live Environments

- **Production — Cloudflare Workers (`prod`):** `https://pdf-layer-studio.cchokcha.workers.dev`
- **Staging Preview — Cloudflare Workers (`staging`):** `https://staging-pdf-layer-studio.cchokcha.workers.dev`
- **Mirror — GitHub Pages:** `https://folkchakapat.github.io/pdf-layer-studio/`
- **Development (`dev`):** Not deployed to Cloudflare (CI validation only, local testing via `python serve.py`).

## Configuration

- **`cloudflare.config.ts`**: Configures Worker name `pdf-layer-studio`, `workersDev: true`, `previewUrls: true`, and full `observability` (logs + traces).
  - **Design note:** Exports a plain configuration object (`export default { ... }`) rather than importing `defineConfig` from `"cf/config"` so global `cf` in CI can load the config without requiring `package.json` or local `node_modules`.
- **`.github/workflows/deploy.yml`**:
  1. Validates every file in `js/*.js` and `sw.js` using `node --check`.
  2. Packages only web runtime files (`index.html`, `manifest.json`, `sw.js`, `css/`, `js/`, `icons/`) into `dist/` (excluding `serve.py`, `README.md`, `wiki/`, and repo metadata).
  3. Installs `cf` globally on Node.js 24 and runs:
     - **Push to `dev` or Pull Requests (`staging`, `prod`):** `cf deploy ./dist --dry-run` (CI validation only, no secrets needed, no public deployment).
     - **Push to `staging`:** `cf previews deploy ./dist --preview-name staging` → Staging Preview URL.
     - **Push to `prod`:** `cf deploy ./dist` → Production `workers.dev` URL.
  4. Supports manual runs via `workflow_dispatch` and cancels superseded runs per branch via `concurrency`.

## Required GitHub Repository Secrets

Configured under **Settings → Secrets and variables → Actions**:

- `CLOUDFLARE_API_TOKEN` — Scoped to the Cloudflare account with `Workers Scripts: Edit`.
- `CLOUDFLARE_ACCOUNT_ID` — Target Cloudflare Account ID.

## Free-Tier Notes

- Static asset requests served directly by Workers Static Assets are **free and unlimited**.
- GitHub Actions runs build/validation directly on GitHub runners and uploads prebuilt assets via `cf`, keeping deployments fast (~14–18s) and independent of Cloudflare Git build quotas.
