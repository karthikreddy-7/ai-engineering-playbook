#!/usr/bin/env node
/**
 * Post-processes the static export for GitHub Pages.
 *
 * 1. `.nojekyll` — without it GitHub Pages runs the output through Jekyll,
 *    which ignores directories beginning with an underscore. That silently
 *    deletes `_next/`, and the site loads with no CSS or JS at all.
 *
 * 2. Redirect stubs — the MkDocs site published pages at `/04-rag/rag-pipeline/`,
 *    with no `/docs` segment. Fumadocs serves them under `/docs/...`, so every
 *    bookmark and inbound link to the old site would 404. This writes a small
 *    forwarding page at each old URL.
 *
 * Runs automatically after `pnpm build` via the `postbuild` script.
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.resolve(ROOT, 'out');
const SRC = path.resolve(ROOT, '..', 'docs');
const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

if (!fs.existsSync(OUT)) {
  console.error('no out/ directory — run the build first');
  process.exit(1);
}

// 1. Jekyll opt-out
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');

// 2. legacy URL redirects
function walk(dir, base = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) return walk(path.join(dir, e.name), rel);
    return e.name.endsWith('.md') ? [rel] : [];
  });
}

/** `04-rag/rag-pipeline.md` -> `04-rag/rag-pipeline`, `04-rag/index.md` -> `04-rag` */
function legacyPath(rel) {
  return rel.replace(/\.md$/, '').replace(/(^|\/)index$/, '');
}

const page = (target) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Redirecting…</title>
<link rel="canonical" href="${target}">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0; url=${target}">
<script>location.replace(${JSON.stringify(target)} + location.hash);</script>
</head>
<body>
<p>This page has moved to <a href="${target}">${target}</a>.</p>
</body>
</html>
`;

let written = 0;
let skipped = 0;

for (const rel of walk(SRC)) {
  const legacy = legacyPath(rel);
  if (legacy === '') continue; // the old landing page is now the home page

  const dest = path.join(OUT, legacy, 'index.html');

  // never clobber a real page — the new site's own routes always win
  if (fs.existsSync(dest)) {
    skipped++;
    continue;
  }

  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, page(`${BASE}/docs/${legacy}/`), 'utf8');
  written++;
}

console.log(`postbuild: .nojekyll written, ${written} legacy redirect(s)${skipped ? `, ${skipped} skipped (real page exists)` : ''}`);
console.log(`postbuild: basePath = ${BASE || '(none)'}`);
