# Project Log

## 2026-12-28 — Branch Model & Cloudflare Workers Static Assets CI/CD

- Synced local default branch from `main` to `dev` (`origin/dev`) and added `staging` and `prod` branches.
- Added `cloudflare.config.ts` (assets-only Workers Static Assets config with `workersDev: true`, `previewUrls: true`, and `observability` enabled).
- Added `.github/workflows/deploy.yml` using `cf` CLI:
  - `dev` → Preview URL (`dev`)
  - `staging` → Preview URL (`staging`)
  - `prod` → Production URL
  - Pull requests → JS syntax check + `cf deploy ./dist --dry-run`
- Updated `.gitignore` to exclude `dist/` and `.cloudflare/`.
- Verified JS syntax checks and `cf deploy ./dist --dry-run` locally (`cf 1.4.0`, 14 static asset files packaged cleanly).
- Initialized project LLM Wiki under `wiki/`.
