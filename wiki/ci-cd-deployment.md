# CI/CD & Cloudflare Deployment

PDF Layer Studio deploys as an assets-only **Cloudflare Worker (Workers Static Assets)** via GitHub Actions using the official Cloudflare CLI (`cf`).

## Configuration

- **`cloudflare.config.ts`**: Configures Worker name `pdf-layer-studio`, `workersDev: true`, `previewUrls: true`, and full `observability` (logs + traces).
  - **Design note:** Exports a plain configuration object (`export default { ... }`) rather than importing `defineConfig` from `"cf/config"` so global `cf` in CI can load the config without requiring `package.json` or local `node_modules`.
- **`.github/workflows/deploy.yml`**:
  1. Validates every file in `js/*.js` using `node --check`.
  2. Packages only web runtime files (`index.html`, `css/`, `js/`) into `dist/` (excluding `serve.py`, `README.md`, `wiki/`, and repo metadata).
  3. Installs `cf` globally on Node.js 24 and runs:
     - **Pull requests (`staging`, `prod`):** `cf deploy ./dist --dry-run` (no secrets needed).
     - **Push to `prod`:** `cf deploy ./dist` → Production `workers.dev` URL.
     - **Push to `dev` or `staging`:** `cf previews deploy ./dist --preview-name "${{ github.ref_name }}"` → Isolated branch Preview URL.
  4. Supports manual runs via `workflow_dispatch` and cancels superseded runs per branch via `concurrency`.

## Required GitHub Repository Secrets

Configured under **Settings → Secrets and variables → Actions**:

- `CLOUDFLARE_API_TOKEN` — Scoped to the Cloudflare account with `Workers Scripts: Edit`.
- `CLOUDFLARE_ACCOUNT_ID` — Target Cloudflare Account ID.

## Free-Tier Notes

- Static asset requests served directly by Workers Static Assets are **free and unlimited**.
- GitHub Actions runs build/validation directly on GitHub runners and uploads prebuilt assets via `cf`, keeping deployments fast (~20–30s) and independent of Cloudflare Git build quotas.
