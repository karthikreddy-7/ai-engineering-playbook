#!/usr/bin/env node
/**
 * Deterministic fidelity check: does each migrated MDX page still contain
 * everything its MkDocs source did?
 *
 * Reduces both files to a bag of prose words, normalising away only the things
 * the migration is *supposed* to change (block markers, JSX tags, link targets,
 * MDX escapes), then diffs the bags. Any word in the source that is missing
 * from the output is real content loss.
 *
 * Also compares structural counts: an admonition that lost its Callout, or a
 * `??? question` that lost its Quiz, shows up here even if the prose survived.
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const ROOT = path.resolve(import.meta.dirname, '..');
const SRC = path.resolve(ROOT, '..', 'docs');
const OUT = path.resolve(ROOT, 'content', 'docs');

/** Hand-authored, so a mechanical diff against the source is meaningless. */
const SKIP = new Set(['index.md']);

const stripFrontmatter = (s) => s.replace(/^---\n[\s\S]*?\n---\n?/, '');
const stripFences = (s) => s.replace(/```[\s\S]*?```/g, ' ');
const stripLinkTargets = (s) => s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');

function words(text) {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&')
    .replace(/\\([{}])/g, '$1')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter((w) => w.length > 2); // drop noise words that normalise inconsistently
}

function sourceWords(raw) {
  let t = stripFrontmatter(raw);
  t = stripFences(t);
  // block markers keep their quoted titles, which survive as JSX attributes
  t = t.replace(/^\s*(?:!!!|\?\?\?\+?)\s+[a-z-]+(?:\s+"(.*)")?\s*$/gm, ' $1 ');
  t = t.replace(/^\s*===\s+"(.*)"\s*$/gm, ' $1 ');
  t = stripLinkTargets(t);
  return words(t);
}

function migratedWords(raw) {
  const fm = raw.match(/^---\n([\s\S]*?)\n---/);
  // the H1 and lead blockquote of the source now live here
  const fmText = fm ? fm[1].replace(/^(title|description):\s*/gm, ' ') : '';

  let t = stripFrontmatter(raw);
  t = stripFences(t);
  t = t.replace(/<Mermaid[\s\S]*?\/>/g, ' '); // matches the source's mermaid fence

  // JSX attribute strings are content (Callout titles, Quiz questions, card fronts)
  const attrs = [];
  for (const m of t.matchAll(/(?:title|question|q|value)=(?:"([^"]*)"|\{"((?:[^"\\]|\\.)*)"\})/g)) {
    attrs.push((m[1] ?? m[2] ?? '').replace(/\\"/g, '"').replace(/\\\\/g, '\\'));
  }

  // Inline code is prose here, and it legitimately contains angle brackets
  // (`<document>`, `Bearer <access_token>`). Pull it out before the JSX tag
  // stripper runs, or the stripper eats it and reports phantom content loss.
  const inlineCode = [...t.matchAll(/`([^`\n]*)`/g)].map((m) => m[1]);
  t = t.replace(/`[^`\n]*`/g, ' ');

  t = t.replace(/<\/?[A-Za-z][^>]*>/g, ' '); // drop the tags themselves
  t = stripLinkTargets(t);

  return words([fmText, t, attrs.join(' '), inlineCode.join(' ')].join(' '));
}

/** Counts that must line up one-for-one across the migration. */
function counts(src, mdx) {
  const n = (s, re) => (s.match(re) ?? []).length;
  return [
    ['callout', n(src, /^\s*!!!\s+/gm), n(mdx, /<Callout\b/g)],
    ['quiz', n(src, /^\s*\?\?\?\s+question\b/gm), n(mdx, /<Quiz\b/g)],
    ['tab', n(src, /^\s*===\s+"/gm), n(mdx, /<Tab\s/g)],
    ['mermaid', n(src, /^```mermaid\s*$/gm), n(mdx, /<Mermaid\b/g)],
    ['heading', n(src, /^#{2,6}\s+/gm), n(mdx, /^#{2,6}\s+/gm)],
    // `\s*` matters: source tables nested in `=== "Tab"` blocks are indented,
    // and get dedented on the way out
    ['table row', n(src, /^\s*\|/gm), n(mdx, /^\s*\|/gm)],
  ];
}

function walk(dir, base = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) return walk(path.join(dir, e.name), rel);
    return e.name.endsWith('.md') && !SKIP.has(rel) ? [rel] : [];
  });
}

const problems = [];
const pages = walk(SRC).sort();

for (const rel of pages) {
  const srcRaw = fs.readFileSync(path.join(SRC, rel), 'utf8').replace(/\r\n/g, '\n');
  const mdxPath = path.join(OUT, rel.replace(/\.md$/, '.mdx'));

  if (!fs.existsSync(mdxPath)) {
    problems.push(`${rel}: no migrated file`);
    continue;
  }
  const mdxRaw = fs.readFileSync(mdxPath, 'utf8').replace(/\r\n/g, '\n');

  // structural counts
  for (const [label, a, b] of counts(srcRaw, mdxRaw)) {
    if (a !== b) problems.push(`${rel}: ${label} count ${a} -> ${b}`);
  }

  // prose preservation
  const have = new Map();
  for (const w of migratedWords(mdxRaw)) have.set(w, (have.get(w) ?? 0) + 1);

  const missing = new Map();
  for (const w of sourceWords(srcRaw)) {
    const left = have.get(w) ?? 0;
    if (left > 0) have.set(w, left - 1);
    else missing.set(w, (missing.get(w) ?? 0) + 1);
  }

  if (missing.size > 0) {
    const sample = [...missing.entries()]
      .map(([w, n]) => (n > 1 ? `${w} x${n}` : w))
      .slice(0, 12)
      .join(', ');
    problems.push(`${rel}: ${missing.size} word(s) in source but not output: ${sample}`);
  }
}

console.log(`Compared ${pages.length} page(s) against their MkDocs sources.`);

if (problems.length === 0) {
  console.log('No content loss and no structural drift.');
  process.exit(0);
}

console.error(`\n${problems.length} discrepancy(ies):`);
for (const p of problems) console.error(`  ${p}`);
process.exit(1);
