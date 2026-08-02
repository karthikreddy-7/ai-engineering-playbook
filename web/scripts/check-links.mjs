#!/usr/bin/env node
/**
 * The replacement for `mkdocs build --strict`.
 *
 * MkDocs failed the build on three things, and losing any of them would let a
 * broken site reach production silently:
 *   1. internal links pointing at pages that don't exist
 *   2. `#anchor` fragments with no matching heading
 *   3. pages left out of the nav
 *
 * Next.js will happily build all three, so this enforces them instead. Run it
 * in CI after the build.
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import GithubSlugger from 'github-slugger';

const ROOT = path.resolve(import.meta.dirname, '..');
const DOCS = path.resolve(ROOT, 'content', 'docs');

// ------------------------------------------------------------------ collect

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return walk(full);
    return e.name.endsWith('.mdx') ? [full] : [];
  });
}

const files = walk(DOCS);

/** file path -> `/docs/...` url, with `index` collapsing onto its folder */
function urlOf(file) {
  const rel = path.relative(DOCS, file).split(path.sep).join('/').replace(/\.mdx$/, '');
  const trimmed = rel.replace(/(^|\/)index$/, '');
  return trimmed ? `/docs/${trimmed}` : '/docs';
}

/** Headings become anchors; fenced code is stripped so `# comment` lines don't count. */
function anchorsOf(source) {
  const slugger = new GithubSlugger();
  const anchors = new Set();
  const body = source.replace(/^---\n[\s\S]*?\n---\n/, '').replace(/```[\s\S]*?```/g, '');

  for (const m of body.matchAll(/^(#{1,6})\s+(.+?)\s*$/gm)) {
    const text = m[2]
      .replace(/`([^`]*)`/g, '$1')
      .replace(/\*\*?([^*]*)\*\*?/g, '$1')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/&lt;/g, '<')
      .trim();
    anchors.add(slugger.slug(text));
  }
  return anchors;
}

const pages = new Map();
for (const file of files) {
  const source = fs.readFileSync(file, 'utf8');
  pages.set(urlOf(file), { file, source, anchors: anchorsOf(source) });
}

// ------------------------------------------------------------------- checks

const errors = [];
const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/');

// 1 + 2: internal links and anchors
for (const [, page] of pages) {
  const body = page.source.replace(/```[\s\S]*?```/g, '');

  for (const m of body.matchAll(/\]\((\/docs[^)\s]*)\)/g)) {
    const href = m[1];
    const [target, hash] = href.split('#');
    const clean = target.replace(/\/$/, '') || '/docs';

    const dest = pages.get(clean);
    if (!dest) {
      errors.push(`${rel(page.file)}: link to missing page ${href}`);
      continue;
    }
    if (hash && !dest.anchors.has(hash)) {
      errors.push(`${rel(page.file)}: no heading "#${hash}" on ${clean}`);
    }
  }

  // a leftover `.md` target means the rewrite missed one
  for (const m of body.matchAll(/\]\(([^)\s]*\.md(?:#[^)\s]*)?)\)/g)) {
    errors.push(`${rel(page.file)}: unconverted markdown link ${m[1]}`);
  }
}

// 3: nav coverage
const listed = new Set();
for (const file of files) {
  const dir = path.dirname(file);
  const metaPath = path.join(dir, 'meta.json');
  if (!fs.existsSync(metaPath)) continue;
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  for (const name of meta.pages ?? []) {
    listed.add(path.join(dir, `${name}.mdx`));
  }
}

const rootMeta = JSON.parse(fs.readFileSync(path.join(DOCS, 'meta.json'), 'utf8'));
for (const name of rootMeta.pages ?? []) listed.add(path.join(DOCS, `${name}.mdx`));

for (const file of files) {
  if (!listed.has(file)) errors.push(`${rel(file)}: not referenced by any meta.json (would be nav-orphaned)`);
}

// 4: leftover MkDocs syntax the codemod should have caught
for (const [, page] of pages) {
  for (const m of page.source.matchAll(/^(!!!|\?\?\?\+?|===)\s+\S+/gm)) {
    errors.push(`${rel(page.file)}: unconverted MkDocs block "${m[0].trim()}"`);
  }
}

// ------------------------------------------------------------------ report

const anchorCount = [...pages.values()].reduce((n, p) => n + p.anchors.size, 0);
console.log(`Checked ${pages.size} pages / ${anchorCount} anchors.`);

if (errors.length === 0) {
  console.log('No broken internal links, missing anchors, or nav orphans.');
  process.exit(0);
}

console.error(`\n${errors.length} problem(s):`);
for (const e of errors) console.error(`  ${e}`);
process.exit(1);
