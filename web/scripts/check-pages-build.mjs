#!/usr/bin/env node
/**
 * Verifies a built `out/` directory the way GitHub Pages will actually serve it.
 *
 * Pages has three failure modes that a green `next build` says nothing about,
 * and all three ship silently:
 *   - no `.nojekyll`, so Jekyll strips `_next/` and the site loads unstyled
 *   - assets referenced without the subpath prefix, so every request 404s
 *   - the old MkDocs URLs missing, so every existing bookmark 404s
 *
 * This checks the built files on disk, so it needs no server and runs in CI.
 *
 * Usage: NEXT_PUBLIC_BASE_PATH=/ai-engineering-playbook node scripts/check-pages-build.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.resolve(ROOT, 'out');
const SRC = path.resolve(ROOT, '..', 'docs');
const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

const errors = [];

if (!fs.existsSync(OUT)) {
  console.error('no out/ directory — run the build first');
  process.exit(1);
}

// ------------------------------------------------------------- 1. .nojekyll

if (!fs.existsSync(path.join(OUT, '.nojekyll'))) {
  errors.push('missing .nojekyll — Jekyll would strip _next/ and the site would load unstyled');
}

// -------------------------------------------- 2. legacy URLs still resolve

function walk(dir, base = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) return walk(path.join(dir, e.name), rel);
    return e.name.endsWith('.md') ? [rel] : [];
  });
}

/** Resolve a served URL path to the file Pages would return for it. */
function fileFor(urlPath) {
  const rel = urlPath.startsWith(BASE) ? urlPath.slice(BASE.length) : urlPath;
  const clean = rel.replace(/^\/+/, '').replace(/\/+$/, '');
  for (const candidate of [path.join(OUT, clean, 'index.html'), path.join(OUT, `${clean}.html`)]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

const legacy = walk(SRC)
  .map((r) => r.replace(/\.md$/, '').replace(/(^|\/)index$/, ''))
  .filter(Boolean)
  .sort();

let redirects = 0;

for (const p of legacy) {
  const stub = path.join(OUT, p, 'index.html');
  if (!fs.existsSync(stub)) {
    errors.push(`legacy URL /${p}/ has no page — old bookmarks would 404`);
    continue;
  }

  const html = fs.readFileSync(stub, 'utf8');
  const target = html.match(/http-equiv="refresh" content="0; url=([^"]+)"/)?.[1];

  // a real page here is fine (it means the new site owns this URL too)
  if (!target) continue;
  redirects++;

  if (!target.startsWith(`${BASE}/`)) {
    errors.push(`/${p}/ redirects to "${target}", which is missing the base path`);
    continue;
  }
  if (!fileFor(target)) {
    errors.push(`/${p}/ redirects to "${target}", which does not exist in the build`);
  }
}

// ------------------------------------ 3. assets and links carry the prefix

const pagesToScan = ['index.html', 'docs/index.html', 'docs/04-rag/rag-pipeline/index.html'].filter(
  (p) => fs.existsSync(path.join(OUT, p)),
);

for (const rel of pagesToScan) {
  const html = fs.readFileSync(path.join(OUT, rel), 'utf8');

  for (const m of html.matchAll(/(?:href|src)="(\/[^"]*)"/g)) {
    const url = m[1];
    if (BASE && !url.startsWith(`${BASE}/`) && url !== BASE) {
      errors.push(`${rel}: "${url}" is a root-relative URL without the base path`);
    }
  }

  // the stylesheet is the canary for the Jekyll problem
  const css = html.match(/href="([^"]*\.css)"/)?.[1];
  if (!css) {
    errors.push(`${rel}: no stylesheet referenced`);
  } else {
    const cssFile = path.join(OUT, css.startsWith(BASE) ? css.slice(BASE.length) : css);
    if (!fs.existsSync(cssFile)) errors.push(`${rel}: stylesheet ${css} is not in the build`);
  }
}

// ------------------------------------------------------------------ report

console.log(
  `Checked out/ as GitHub Pages would serve it (base path: ${BASE || 'none'}).\n` +
    `  ${legacy.length} legacy URLs, ${redirects} forwarding, ${pagesToScan.length} pages scanned for prefixes.`,
);

if (errors.length === 0) {
  console.log('Deployable: .nojekyll present, every old URL resolves, every asset prefixed.');
  process.exit(0);
}

console.error(`\n${errors.length} problem(s):`);
for (const e of errors) console.error(`  ${e}`);
process.exit(1);
