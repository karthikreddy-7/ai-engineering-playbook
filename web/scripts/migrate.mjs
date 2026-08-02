#!/usr/bin/env node
/**
 * MkDocs Material -> Fumadocs MDX migration.
 *
 * Usage:
 *   node scripts/migrate.mjs                       # every page under ../docs
 *   node scripts/migrate.mjs 04-rag/rag-pipeline.md  # just these
 *
 * What it converts:
 *   !!! type "Title"        -> <Callout type=... title=...>
 *   ??? question "Q"        -> <Quiz id=... question=...>     (the Test yourself blocks)
 *   ???+ / ??? other        -> <Accordion>
 *   === "Tab"               -> <Tabs items={[...]}><Tab>
 *   ```mermaid              -> <Mermaid chart={`...`} />
 *   **Q**\nA (rapid-fire)   -> <Deck><Flashcard q=...>
 *   [x](../a/b.md#frag)     -> [x](/docs/a/b#frag)
 *   H1 + lead blockquote    -> frontmatter title/description
 *
 * Anything it cannot convert confidently is left alone and reported at the end,
 * so the manual pass has a worklist instead of a diff to read.
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const ROOT = path.resolve(import.meta.dirname, '..');
const SRC = path.resolve(ROOT, '..', 'docs');
const OUT = path.resolve(ROOT, 'content', 'docs');
const DOCS_BASE = '/docs';

/** MkDocs admonition type -> fumadocs Callout type */
const CALLOUT_TYPE = {
  info: 'info',
  note: 'info',
  abstract: 'info',
  tip: 'idea',
  warning: 'warn',
  danger: 'error',
  success: 'success',
  example: 'info',
};

const warnings = [];
function warn(file, message) {
  warnings.push(`${file}: ${message}`);
}

// ---------------------------------------------------------------- utilities

/** Plain string attribute when the value allows it, JS expression when it doesn't. */
const jsAttr = (value) =>
  /["{}\\\n]/.test(value) ? `{${JSON.stringify(value)}}` : `"${value}"`;

/** Split a line into code spans (untouched) and prose (escaped/rewritten). */
function mapProse(line, fn) {
  return line
    .split(/(`[^`\n]*`)/g)
    .map((part) => (part.startsWith('`') ? part : fn(part)))
    .join('');
}

/**
 * MDX parses `{` as an expression and `<` as JSX. The playbook uses both as
 * plain text (`{correct, incorrect}`, `T < 1`, `needing <seconds latency`).
 *
 * Every `<` is escaped, not just the ones that don't look like tags: a scan of
 * the source confirmed the content pages contain no raw HTML at all, so a
 * tag-shaped `<` is always prose. (The landing page does use raw HTML, and is
 * hand-authored as JSX instead of going through here.)
 */
function escapeMdx(text) {
  return text.replace(/[{}]/g, (c) => `\\${c}`).replace(/</g, '&lt;');
}

/** `../03-vector-databases/landscape.md#anchor` -> `/docs/03-vector-databases/landscape#anchor` */
function resolveLink(href, relPath) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#') || href.startsWith('/')) return href;

  const hashAt = href.indexOf('#');
  const target = hashAt === -1 ? href : href.slice(0, hashAt);
  const hash = hashAt === -1 ? '' : href.slice(hashAt);
  if (!target.endsWith('.md')) return href;

  const dir = path.posix.dirname(relPath.split(path.sep).join('/'));
  let abs = path.posix.normalize(path.posix.join(dir, target)).replace(/\.md$/, '');
  abs = abs.replace(/(^|\/)index$/, '');

  const url = `${DOCS_BASE}/${abs}`.replace(/\/+$/, '') || DOCS_BASE;
  return url + hash;
}

function rewriteLinks(text, relPath) {
  return text.replace(/\]\(([^)\s]+)\)/g, (_m, href) => `](${resolveLink(href, relPath)})`);
}

/** Collect the 4-space-indented body that follows a block marker. */
function takeIndentedBody(lines, start) {
  const body = [];
  let i = start;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === '') {
      body.push('');
      i++;
      continue;
    }
    if (!/^\s{4}/.test(line)) break;
    body.push(line.slice(4));
    i++;
  }
  while (body.length && body[body.length - 1] === '') body.pop();
  return [body, i];
}

/** Wrap markdown children so MDX treats them as markdown, not JSX text. */
const withChildren = (open, body, close) => [open, '', ...body, '', close, ''];

// ------------------------------------------------------------- block parser

function convertBlocks(lines, ctx) {
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // fenced code — copied verbatim, except mermaid which becomes a component
    const fence = line.match(/^(```+)(.*)$/);
    if (fence) {
      const [, ticks, info] = fence;
      const body = [];
      i++;
      while (i < lines.length && !lines[i].startsWith(ticks)) body.push(lines[i++]);
      i++; // closing fence

      if (info.trim() === 'mermaid') {
        const chart = body.join('\n').replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
        out.push(`<Mermaid chart={\`${chart}\`} />`);
      } else {
        out.push(`${ticks}${info}`, ...body, ticks);
      }
      continue;
    }

    // !!! / ??? admonitions
    const adm = line.match(/^(!!!|\?\?\?\+?)\s+([a-z-]+)(?:\s+"(.*)")?\s*$/);
    if (adm) {
      const [, marker, kind, title] = adm;
      const [rawBody, next] = takeIndentedBody(lines, i + 1);
      const body = convertBlocks(rawBody, ctx);
      i = next;

      const collapsible = marker.startsWith('???');

      if (collapsible && kind === 'question') {
        // the Test yourself blocks — the highest-value thing on the page
        const id = `${ctx.slug}-q${++ctx.quizCount}`;
        out.push(
          ...withChildren(
            `<Quiz id="${id}" question=${jsAttr(title ?? 'Question')}>`,
            body,
            '</Quiz>',
          ),
        );
      } else if (collapsible) {
        out.push(
          `<Accordions type="single">`,
          ...withChildren(`<Accordion title=${jsAttr(title ?? kind)}>`, body, '</Accordion>'),
          `</Accordions>`,
        );
      } else {
        const type = CALLOUT_TYPE[kind];
        if (!type) warn(ctx.relPath, `unmapped admonition type "${kind}" -> defaulted to info`);
        const attrs = [`type="${type ?? 'info'}"`];
        if (title) attrs.push(`title=${jsAttr(title)}`);
        out.push(...withChildren(`<Callout ${attrs.join(' ')}>`, body, '</Callout>'));
      }
      continue;
    }

    // === "Tab" groups
    if (/^===\s+"(.*)"\s*$/.test(line)) {
      const titles = [];
      const bodies = [];
      while (i < lines.length) {
        const m = lines[i].match(/^===\s+"(.*)"\s*$/);
        if (!m) break;
        const [rawBody, next] = takeIndentedBody(lines, i + 1);
        titles.push(m[1]);
        bodies.push(convertBlocks(rawBody, ctx));
        i = next;
        while (i < lines.length && lines[i].trim() === '') i++;
      }

      out.push(`<Tabs items={${JSON.stringify(titles)}}>`);
      titles.forEach((t, n) => {
        out.push(...withChildren(`<Tab value=${jsAttr(t)}>`, bodies[n], '</Tab>'));
      });
      out.push('</Tabs>');
      continue;
    }

    out.push(mapProse(line, (prose) => escapeMdx(rewriteLinks(prose, ctx.relPath))));
    i++;
  }

  return out;
}

// ------------------------------------------------------- rapid-fire decks

/**
 * Rapid-fire pages are `**Question**` / answer pairs under `##` headings.
 * Each heading's run of pairs becomes one drillable deck.
 *
 * Runs over already-block-converted lines, so callouts and links on the page
 * around the cards have been handled before this sees them.
 */
function convertDeck(lines, ctx) {
  const out = [];
  let i = 0;
  let heading = 'Deck';

  while (i < lines.length) {
    const h = lines[i].match(/^##\s+(.*)$/);
    if (h) heading = h[1];

    const q = lines[i].match(/^\*\*(.+)\*\*$/);
    const answerFollows = q && lines[i + 1] && lines[i + 1].trim() !== '' && !lines[i + 1].startsWith('**');

    if (!answerFollows) {
      out.push(lines[i]);
      i++;
      continue;
    }

    const cards = [];
    while (i < lines.length) {
      const m = lines[i].match(/^\*\*(.+)\*\*$/);
      if (!m || !lines[i + 1] || lines[i + 1].trim() === '') break;

      const answer = [];
      i++;
      while (i < lines.length && lines[i].trim() !== '') answer.push(lines[i++]);
      while (i < lines.length && lines[i].trim() === '') i++;

      cards.push({ q: m[1], answer });
    }

    out.push(`<Deck title=${jsAttr(heading)}>`);
    for (const card of cards) {
      const id = `${ctx.slug}-c${++ctx.cardCount}`;
      out.push(...withChildren(`<Flashcard id="${id}" q=${jsAttr(stripInline(card.q))}>`, card.answer, '</Flashcard>'));
    }
    out.push('</Deck>', '');
  }

  return out;
}

const stripInline = (s) => s.replace(/\*\*(.*?)\*\*/g, '$1').replace(/`([^`]*)`/g, '$1');

// -------------------------------------------------------------- page build

function convertFile(relPath) {
  const raw = fs.readFileSync(path.join(SRC, relPath), 'utf8');
  let lines = raw.replace(/\r\n/g, '\n').split('\n');

  // drop any existing MkDocs frontmatter (hide: navigation/toc etc.)
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end !== -1) lines = lines.slice(end + 1);
  }

  // title from the H1
  let title = null;
  const h1 = lines.findIndex((l) => /^#\s+/.test(l));
  if (h1 !== -1) {
    title = lines[h1].replace(/^#\s+/, '').trim();
    lines.splice(h1, 1);
  } else {
    warn(relPath, 'no H1 found — title guessed from filename');
    title = path.basename(relPath, '.md');
  }

  // description from the lead blockquote
  let description = null;
  const lead = lines.findIndex((l) => l.trim() !== '');
  if (lead !== -1 && lines[lead].startsWith('> ')) {
    const quote = [];
    let j = lead;
    while (j < lines.length && lines[j].startsWith('>')) quote.push(lines[j++].replace(/^>\s?/, ''));
    description = quote.join(' ').trim();
    lines.splice(lead, j - lead);
  }

  const slug = relPath.replace(/\.md$/, '').split(path.sep).join('-');
  const ctx = { relPath, slug, quizCount: 0, cardCount: 0 };

  const isDeck = relPath.split(path.sep)[0] === '11-rapid-fire' && !relPath.endsWith('index.md');
  const converted = convertBlocks(lines, ctx);
  const body = isDeck ? convertDeck(converted, ctx) : converted;

  const frontmatter = ['---', `title: ${yaml(title)}`];
  if (description) frontmatter.push(`description: ${yaml(description)}`);
  frontmatter.push('---', '');

  const text = [...frontmatter, ...body].join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';

  return { text, ctx, isDeck };
}

const yaml = (s) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

// -------------------------------------------------------------------- main

function walk(dir, base = '') {
  return fs.readdirSync(path.join(SRC, dir === '' ? '.' : dir), { withFileTypes: true }).flatMap((e) => {
    const rel = path.join(base, e.name);
    if (e.isDirectory()) return walk(path.join(dir, e.name), rel);
    return e.name.endsWith('.md') ? [rel] : [];
  });
}

/**
 * The landing page is the one file built from raw HTML (`md_in_html` blocks and
 * `{ .md-button }` attributes). None of that survives mechanically, so it is
 * hand-authored at content/docs/index.mdx and excluded here.
 */
const HAND_AUTHORED = new Set(['index.md']);

const targets = process.argv.slice(2).length
  ? process.argv.slice(2).map((p) => p.split('/').join(path.sep))
  : walk('').filter((p) => !HAND_AUTHORED.has(p));

let quizzes = 0;
let cards = 0;

for (const rel of targets) {
  const { text, ctx } = convertFile(rel);
  const dest = path.join(OUT, rel.replace(/\.md$/, '.mdx'));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, text, 'utf8');
  quizzes += ctx.quizCount;
  cards += ctx.cardCount;
  console.log(`  ${rel} -> ${path.relative(ROOT, dest)}`);
}

console.log(
  `\n${targets.length} page(s), ${quizzes} quiz block(s), ${cards} flashcard(s).`,
);

if (warnings.length) {
  console.log(`\n${warnings.length} thing(s) to check by hand:`);
  for (const w of warnings) console.log(`  - ${w}`);
}
