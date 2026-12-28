# Project Log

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
