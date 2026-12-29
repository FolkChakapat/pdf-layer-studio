#!/usr/bin/env node
/**
 * Bundles `mcp_server/app_src/main.js` (+ `@modelcontextprotocol/ext-apps` + `../../js/shapes.js`)
 * and `styles.css` into a single self-contained HTML file `mcp_server/studio_app.html`
 * suitable for serving via `ui://pdf-layer-studio/studio.html` (`text/html;profile=mcp-app`).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outHtmlPath = path.resolve(__dirname, '..', 'studio_app.html');
const cssPath = path.join(__dirname, 'styles.css');
const entryPath = path.join(__dirname, 'main.js');

const result = await esbuild.build({
  entryPoints: [entryPath],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2022'],
  write: false,
  platform: 'browser',
});

const jsBundle = result.outputFiles[0].text;
const cssRaw = fs.readFileSync(cssPath, 'utf-8');

// Escape closing script tags defensively inside inline <script>
const safeJs = jsBundle.replace(/<\/script>/gi, '<\\/script>');

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>PDF Layer Studio — Interactive MCP App</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link
    href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Kanit:ital,wght@0,400;0,600;0,700;1,400&family=Noto+Sans+Thai:wght@400;600;700&family=Prompt:ital,wght@0,400;0,600;0,700;1,400&family=Sarabun:ital,wght@0,400;0,600;0,700;1,400;1,700&display=swap"
    rel="stylesheet"
  />
  <style>
${cssRaw}
  </style>
</head>
<body>
  <div id="studio-root" class="studio-shell"></div>
  <script>
${safeJs}
  </script>
</body>
</html>
`;

fs.writeFileSync(outHtmlPath, html, 'utf-8');
const kb = (Buffer.byteLength(html, 'utf-8') / 1024).toFixed(1);
console.log(`Built ${outHtmlPath} (${kb} KiB)`);
