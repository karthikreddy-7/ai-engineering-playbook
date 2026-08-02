# Contributing

Corrections, better sources, and new pages are all welcome. This field moves fast and correctness
beats coverage.

---

## The one rule

> **Write in `docs/`. Never edit `web/content/`.**

`docs/*.md` is the source of truth. `web/content/docs/*.mdx` is **generated** from it by a script,
and regenerated on every CI run. Anything you hand-edit there is silently overwritten the next time
someone runs the migration, and CI will fail your PR for the drift.

```
docs/04-rag/rag-pipeline.md          <- you write this
        |
        |  pnpm run migrate
        v
web/content/docs/04-rag/rag-pipeline.mdx   <- generated, do not touch
```

The single exception is `web/content/docs/index.mdx` (the docs landing page), which is
hand-authored and excluded from the generator.

---

## Quick start

```bash
# prose only — no Node needed
$EDITOR docs/04-rag/rag-pipeline.md

# to preview it
cd web
pnpm install
pnpm run migrate     # docs/*.md -> web/content/docs/*.mdx
pnpm dev             # http://localhost:3000
```

Before opening a PR:

```bash
cd web && pnpm run check
```

That runs everything CI runs. If it passes locally it will pass on CI.

---

## Fixing a typo or a stale fact

1. Edit the `.md` file under `docs/`.
2. Run `pnpm run migrate` in `web/` and commit **both** the `.md` and the regenerated `.mdx`.
3. Open the PR.

If you only changed prose and can't run Node, open the PR with just the `.md` change and say so —
a maintainer will regenerate.

---

## Adding a new page

### 1. Write the Markdown

Create `docs/<NN-section>/<page-name>.md`. Filenames are lowercase and hyphenated.

Start with an H1 and a one-line blockquote. These two become the page's `title` and `description`
in the generated frontmatter, so don't add YAML frontmatter yourself:

```markdown
# Rerankers

> Why two-stage retrieval is the standard shape, and what the cross-encoder buys you.

!!! info "Prerequisites"

    - [Embeddings](embeddings.md) — what the first stage is ranking.
```

### 2. Follow the page shape

Every page answers three questions in order — **why does this exist**, **how does it actually
work**, **what goes wrong in production** — using these sections:

| Section | What goes in it |
|---|---|
| **Prerequisites** | What the page assumes, linked, so a reader can walk *up* |
| **The intuition** | Plain language, one load-bearing analogy, before any terminology |
| **Why it exists** | The specific pain that makes it necessary, and why alternatives lose |
| **The core idea** | The concept stated properly and densely |
| **How it actually works** | One level down, with a diagram: mechanism, parameters, maths |
| **The flows** | The distinct end-to-end paths, what selects each, what breaks it |
| **A worked example** | One concrete input traced with real numbers — then deliberately broken |
| **Production concerns** | Scale, cost, latency, failure modes under real traffic |
| **Common drill-downs** | The questions a good engineer asks one level down |
| **Test yourself** | Scenario questions — reasoning, not recall |
| **Go deeper** | Curated links, each one individually verified |
| **Where this connects** | The natural next topics, and why |

Not every page needs all twelve, but the order is fixed. Copy the nearest existing page as a
skeleton.

### 3. Add it to the nav

Add the page to the `nav:` block in `mkdocs.yml`, in **pedagogical order** — where it can be read
without using an idea introduced later. This is not alphabetical, and it is load-bearing: it drives
both the MkDocs nav and the generated Fumadocs sidebar.

```yaml
  - Embeddings & Search:
      - 02-embeddings-and-search/index.md
      - Embeddings: 02-embeddings-and-search/embeddings.md
      - Rerankers: 02-embeddings-and-search/rerankers.md   # <- here
```

A page missing from the nav **fails the build**. That's deliberate — an orphaned page is invisible.

### 4. Link it from its neighbours

Add it to the section's `index.md` table, and to the **Where this connects** section of at least one
related page. Pages are a web, not a list.

### 5. Regenerate and check

```bash
cd web
pnpm run migrate
pnpm run check
```

---

## Adding a new section

1. Create `docs/<NN-name>/` with an `index.md` (same H1 + blockquote shape, plus a
   **What's in here** table).
2. Add the whole section to `nav:` in `mkdocs.yml`, with the section index first.
3. Add it to the dependency map and the learning path on `web/content/docs/index.mdx`.
4. Run `pnpm run migrate` — the section's `meta.json` is generated for you.

---

## Markdown you can use

The generator converts MkDocs syntax into interactive components. Use the **left** column; the right
column is what readers get.

| Write this | Becomes | Use it for |
|---|---|---|
| `!!! info "Title"` | callout | prerequisites, context |
| `!!! tip "Key insight"` | lightbulb callout | the one thing to remember |
| `!!! warning "Common misconception"` | warning callout | the thing people get wrong |
| `??? question "Scenario?"` | **an interactive quiz** | the *Test yourself* section |
| `=== "Tab name"` | tabbed block | alternative approaches |
| ` ```mermaid ` | rendered diagram | mechanisms and flows |
| `[text](../04-rag/index.md)` | resolved link | cross-references |

Indent admonition and tab bodies by exactly **4 spaces**.

### Two syntax rules that matter

**Links must point at `.md` files, relatively.** The generator rewrites them to real URLs and the
link checker verifies every one resolves, including `#anchors`. Don't write site URLs by hand.

```markdown
[ANN indexes](ann-indexes.md)                        <- same section
[Production RAG](../04-rag/production-rag.md)        <- other section
[the running example](../index.md#the-running-example)
```

**Rapid-fire decks are `**Question**` then answer**, one blank line between pairs. The generator
turns each pair into a drillable flashcard, so the format is not cosmetic:

```markdown
**What is HyDE?**
Hypothetical Document Embeddings: have the LLM write a fake answer, embed that, and search with it.
```

---

## What CI enforces

`pnpm run check` and CI run the same four things. All are blocking.

| Check | What fails the build |
|---|---|
| **content sync** | `web/content/` doesn't match what `pnpm run migrate` produces |
| **links** | a broken internal link, a missing `#anchor`, or a page left out of the nav |
| **fidelity** | content present in a `.md` source but missing from its generated `.mdx` |
| **types, lint, build** | the usual |

The links and fidelity checks exist because Next.js, unlike MkDocs' `--strict`, will happily build a
site full of broken links.

---

## Correctness policy

This is the part that matters most.

- **Fetch every external link before you cite it.** Confirm the page says what your description
  claims. No dead links, no hallucinated citations, no "this probably says".
- **Prefer canonical sources** — official docs, the original paper, the maintainer's own writing —
  over secondary explainers.
- **Mark illustrative numbers as illustrative.** Real measurements need a source. Typical-scale
  figures should say they're typical.
- **Model names, prices, and context limits rot within months.** Mechanisms and tradeoffs don't.
  Prefer writing that stays true, and date anything that won't.

If you're unsure whether something is right, open an issue rather than a PR. A good question is more
useful than a confident wrong edit.
