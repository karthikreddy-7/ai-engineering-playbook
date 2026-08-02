# web — the Fumadocs learning platform

Next.js 16 + [Fumadocs](https://fumadocs.dev) + TypeScript, configured for
[static export](https://nextjs.org/docs/app/guides/static-exports) so it deploys to any static host.

## The one rule

**`docs/*.md` at the repo root is the source of truth. `web/content/docs/*.mdx` is generated.**

Write and edit prose in `docs/`, exactly as before. Never hand-edit a generated `.mdx` — the next
`pnpm run migrate` overwrites it, and CI fails the build if the two drift apart.

The single exception is `content/docs/index.mdx` (the landing page), which is hand-authored: the
MkDocs original was built from raw HTML that has no mechanical translation. It's excluded from the
migration script.

```bash
pnpm install
pnpm run migrate   # docs/*.md  ->  content/docs/*.mdx, plus nav from mkdocs.yml
pnpm dev           # http://localhost:3000
pnpm run check     # everything CI enforces
pnpm build         # static export to out/
```

## Scripts

| Script | What it does |
|---|---|
| `scripts/migrate.mjs` | Converts MkDocs Markdown to MDX — callouts, quizzes, tabs, mermaid, flashcards, link rewriting |
| `scripts/nav.mjs` | Generates `meta.json` nav files from the curated `nav:` block in `mkdocs.yml` |
| `scripts/check-links.mjs` | The replacement for `mkdocs build --strict` — broken internal links, missing anchors, nav orphans |
| `scripts/verify-migration.mjs` | Diffs every migrated page against its source for content loss and structural drift |

Both check scripts run in CI (`.github/workflows/web.yml`) and exit non-zero on failure. Next.js
builds broken links happily, so these are what keep the correctness policy enforced.

## What the migration produces

| MkDocs | Becomes | Why |
|---|---|---|
| `!!! info "X"` | `<Callout type="info">` | direct equivalent |
| `!!! tip "X"` | `<Callout type="idea">` | lightbulb suits "Key insight" |
| `!!! warning "X"` | `<Callout type="warn">` | direct equivalent |
| `??? question "Q"` | `<Quiz>` | 230 of them — reveal, then self-grade |
| `=== "Tab"` | `<Tabs><Tab>` | direct equivalent |
| ` ```mermaid ` | `<Mermaid>` | client-rendered, follows the theme |
| `**Q**` / answer pairs | `<Deck><Flashcard>` | 155 of them — drillable rapid-fire decks |
| `[x](../a/b.md)` | `[x](/docs/a/b)` | resolved to real URLs |
| H1 + lead `>` quote | frontmatter `title` / `description` | Fumadocs renders these itself |

## The learning-platform components

These are the reason for the move — a docs theme can't provide them.

- `components/quiz.tsx` — the "Test yourself" blocks. Reveal, then grade yourself honestly. The
  grade feeds section progress.
- `components/flashcards.tsx` — drill mode for the rapid-fire decks: keyboard nav, shuffle, and a
  "weak only" filter that drills what you flagged.
- `components/progress-overview.tsx` — the dashboard on the home page. Needs both the page tree
  (server) and learner state (client), which is why it lives in app code and not in content.
- `lib/progress.ts` — localStorage-backed store. No account, no server; the site stays static.

## Deploying

Static export, so `out/` is the whole site.

- **Vercel** — set the project's **Root Directory** to `web`. Everything else is detected.
- **GitHub Pages** — publish `web/out`. If serving from a subpath, set `basePath` in
  `next.config.mjs` first.
