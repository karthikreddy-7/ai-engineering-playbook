#!/usr/bin/env node
/**
 * Generate Fumadocs `meta.json` files from the curated `nav:` block in mkdocs.yml.
 *
 * This matters more than it looks: page order inside each section is
 * pedagogical, not alphabetical ("How LLMs Work" precedes "Tokens & Context"
 * because the second depends on the first). Letting Fumadocs fall back to
 * filename sorting would quietly destroy the learning path.
 *
 * mkdocs.yml can't go through a stock YAML parser - it carries
 * `!!python/name:` tags - so this reads the nav block directly. The format is
 * regular enough that a targeted parser is safer than a permissive one.
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.resolve(ROOT, 'content', 'docs');
const MKDOCS = path.resolve(ROOT, '..', 'mkdocs.yml');

const lines = fs.readFileSync(MKDOCS, 'utf8').replace(/\r\n/g, '\n').split('\n');

const navStart = lines.findIndex((l) => /^nav:\s*$/.test(l));
if (navStart === -1) throw new Error('no `nav:` block in mkdocs.yml');

const unquoteRe = /^"(.*)"$|^'(.*)'$/;
function unquote(s) {
  const m = s.match(unquoteRe);
  return m ? (m[1] ?? m[2]) : s;
}

/** @type {{ title: string, dir: string, pages: string[] }[]} */
const sections = [];
/** @type {string[]} */
const rootPages = [];
let current = null;

for (let i = navStart + 1; i < lines.length; i++) {
  const line = lines[i];
  if (line.trim() === '') continue;
  if (!/^\s/.test(line)) break; // dedented out of nav

  // top level: `  - Title: path.md` or `  - Title:`
  const top = line.match(/^ {2}- (.+?):\s*(.*)$/);
  if (top) {
    const [, title, target] = top;
    if (target) {
      rootPages.push(path.basename(target, '.md'));
      current = null;
    } else {
      current = { title: unquote(title), dir: null, pages: [] };
      sections.push(current);
    }
    continue;
  }

  // nested: `      - Title: dir/page.md` or `      - dir/page.md`
  const page = line.match(/^ {4,}- (?:(.+?):\s*)?(\S+\.md)\s*$/);
  if (page && current) {
    const target = page[2];
    current.dir ??= path.posix.dirname(target);
    current.pages.push(path.basename(target, '.md'));
    continue;
  }

  console.warn(`  ! unparsed nav line ${i + 1}: ${line.trim()}`);
}

// index first inside every section, matching MkDocs' navigation.indexes behaviour
for (const s of sections) {
  s.pages.sort((a, b) => (a === 'index' ? -1 : b === 'index' ? 1 : 0));
}

const written = [];

function write(dir, data) {
  const dest = path.join(OUT, dir, 'meta.json');
  if (!fs.existsSync(path.dirname(dest))) return; // section not migrated yet
  fs.writeFileSync(dest, JSON.stringify(data, null, 2) + '\n', 'utf8');
  written.push(path.relative(ROOT, dest));
}

write('.', { pages: [...rootPages, ...sections.map((s) => s.dir)] });
for (const s of sections) write(s.dir, { title: s.title, pages: s.pages });

console.log(`${written.length} meta.json file(s) written:`);
for (const w of written) console.log(`  ${w}`);
