# Ingestion & Chunking

> Parsing, chunking strategies (fixed / recursive / semantic / structural), chunk-size tradeoffs, metadata design.

!!! info "Prerequisites"

    - [The RAG Pipeline](rag-pipeline.md) — this page is the offline half, in detail.
    - [Embeddings](../02-embeddings-and-search/embeddings.md) — one embedding is one fixed-size
      vector no matter how much text you feed it. That fact drives every decision below.

## The intuition

Chunking is **cutting a book into index cards** for two people who want opposite things.

The **librarian** (retrieval) wants small cards: one idea each, easy to file and find. A card that
covers nine topics gets filed somewhere vague and found by nobody. The **reader** (the LLM) wants
big cards: *"Revenue grew 3%"* alone is useless — whose revenue, which quarter, compared to what?

Every strategy is a settlement between those two. Where you cut matters as much as size: a
mid-sentence break serves neither party.

!!! tip "Key insight"

    You are not really choosing a *size*. You are choosing **what a single retrievable idea is in
    your corpus**. Good documents already mark that in headings, paragraphs, and section breaks —
    so structure-aware splitting beats clever size heuristics. The author did the segmentation work;
    blind token counting throws it away.

## Why it exists

Two constraints force chunking whether you want it or not.

**An embedding is a fixed-size vector.** Feed a sentence or fifty pages and you still get the same
length vector (say 1024 floats). The long input is averaged into one point, so a specific question
("what's the notice period for contractors?") rarely lands near it. Meaning gets diluted.

**The context window is a budget and a bill.** Even if whole-document embeddings worked, you cannot
afford to paste fifty pages into every prompt.

So documents become retrieval-sized units — and the moment you cut, each fragment loses document
context. Half of good ingestion is putting that context back. Stakes: **retrieval can only surface
what ingestion preserved.** A shredded table is unanswerable no matter how good your reranker is,
and it fails silently.

## The core idea

Ingestion is the offline half of RAG: parse to clean text, split into chunks, attach metadata,
embed, and index. It is unglamorous, and it is where most real-world RAG quality is won or lost.

**Parsing is the first trap.** PDFs are a layout format, not a text format. Glyphs arrive in draw
order, not reading order; two-column pages interleave; tables flatten into word soup; headers and
footers repeat into every chunk; scans need OCR. Good pipelines use layout-aware parsers (or a
vision model on hard pages) and keep structure — headings, table boundaries, lists — because
chunking wants those boundaries.

**Chunking balances precision against context.** Small enough that the embedding is specific; large
enough that the LLM can answer. Four strategies, cheapest first:

1. **Fixed-size** — every N tokens, blind to content. Baseline only; splits mid-sentence.
2. **Recursive** — paragraphs, then sentences, then words until pieces fit the budget. Near-zero
   cost; the default that is hard to beat in benchmarks.
3. **Structural / layout-aware** — split on headings, sections, tables, code blocks. Wins when
   documents have structure — most enterprise content.
4. **Semantic** — embed consecutive sentences, cut where similarity drops. Content-adaptive, but
   costs an embedding pass and can over-fragment into tiny chunks that retrieve poorly.

Start around **256–512 tokens** with **10–20% overlap**, then tune on an eval set — never by feel.
Every chunk carries **metadata** (source, section, timestamp, ACL tags) because production
retrieval is almost always filtered retrieval.

## How it actually works

```mermaid
flowchart TD
    SRC["source documents<br/>PDF · HTML · Markdown · code · transcripts"]
    SRC --> ROUTE{"route by type"}
    ROUTE -->|PDF| P1["layout-aware parser<br/>or vision model"]
    ROUTE -->|HTML / Markdown| P2["structural parser<br/>headings preserved"]
    ROUTE -->|source code| P3["code-aware parser<br/>function boundaries"]
    P1 & P2 & P3 --> TXT["clean text<br/>+ structure retained"]
    TXT --> SPLIT["split<br/>structural, then recursive<br/>to fit the size budget"]
    SPLIT --> CTX["restore lost context<br/>heading path · contextual blurb · late chunking"]
    CTX --> META["attach metadata<br/>ids · filters · ACLs · provenance"]
    META --> EMB["embed"]
    META --> BM["BM25 index"]
    EMB --> STORE[("vector store")]
    BM --> STORE

    classDef a fill:#E8EAF8,stroke:#4C5BD4,color:#22242E
    classDef b fill:#C9CFF5,stroke:#3644B0,color:#22242E
    classDef s fill:#FFF4E6,stroke:#D08A2C,color:#22242E
    class SRC,P1,P2,P3,TXT a
    class SPLIT,CTX,META,EMB,BM b
    class STORE s
```

**Size moves quality because compression is lossy.** Small chunks → precise vectors, but the
generator may starve for context. Large chunks → several topics averaged into one vector, so
specific queries miss and each hit drags extra tokens into the prompt. That is why production
systems often **decouple match unit from generation unit** (parent-child / small-to-big; see
[retrieval patterns](retrieval-patterns.md)).

**Overlap** copies the tail of chunk *n* onto the head of chunk *n+1* so a boundary-straddling fact
still appears whole somewhere. Cost: storage and near-duplicate hits (dedupe at retrieval). Past
~20% is mostly waste; structural boundaries need less. Token-level evals show heavy overlap can
hurt efficiency without always buying recall — measure on your corpus.

**Context loss and three fixes.** After the cut, "Revenue grew 3%" no longer says which company or
quarter:

| Fix | Mechanism | Cost |
|---|---|---|
| Heading-path prefix | Prepend `Doc > Section > Subsection` before embed + BM25 | Nearly free; needs structural parse |
| Contextual retrieval (Anthropic) | LLM writes ~50–100 situating tokens; prepend before embed + BM25 | ~$1/M doc tokens with prompt caching (illustrative); Anthropic: ~35% fewer top-20 failures (embeddings), ~49% with hybrid BM25, ~67% with reranking |
| Late chunking | Long-context embedder over the full document, *then* mean-pool token vectors per chunk | Needs a long-context embedder; gains vary by model and length |

Heading paths first. Escalate to contextual retrieval when eval still shows referent failures on a
high-value corpus. Late chunking is the embedding-side alternative when you control the model.

**Tables and figures.** Never split a table mid-row. Keep it atomic (Markdown-serialized), or
embed an LLM summary and store the full table as the generation payload. Same pattern for charts
(see [multimodal](../09-multimodal/multimodal.md)). Row-level questions over large tables often
belong in text-to-SQL, not embedded rows.

**Metadata at ingest** — decide before indexing; backfill means reprocessing:

- **Identity:** `doc_id`, `chunk_id`, `source_uri`, content hash (drives incremental re-index).
- **Filterable:** department, product, doc type, language, `updated_at`.
- **Security:** ACL/tenant tags as retrieval filters (see [production RAG](production-rag.md) and
  [filtering & metadata](../03-vector-databases/filtering-and-metadata.md)).
- **Provenance:** page/section for citations and parent-context fetch.

## The flows

| Flow | Sequence | When | What breaks it |
|---|---|---|---|
| **Full ingest** | route → parse → split (structural, then recursive) → restore context → metadata → embed + BM25 | New corpus or index version | Wrong parser, mid-table splits, missing ACL/filters, structure discarded |
| **Incremental update** | change → content-hash → re-process changed docs → **delete old chunks by `doc_id`** → write new set | Edit, ACL change, single-source refresh | Upsert without delete-by-doc; non-deterministic chunk IDs; missed deletes |
| **Chunking experiment** | golden set → sweep size/strategy → re-embed under new index version → recall@k / MRR → A/B | Changing size, splitter, overlap, or embed model | No eval harness; mixed models in one index; no versioned rollback |

Parsing and metadata are cheap to get right once and expensive to reverse. Chunk-boundary
experiments always mean re-embedding.

## A worked example

One page from an employee handbook on the
[governed enterprise platform](../index.md#the-running-example), ingested three ways:

```text
## Leave Policy
### Annual Leave
Employees accrue 1.75 days per completed month of service. Unused
days carry forward to a maximum of 30.
### Parental Leave
Primary caregivers are entitled to 26 weeks at full pay. ...
```

Query: **"how many leave days carry over?"**

=== "Fixed-size (256 tokens, no overlap)"

    The splitter cuts mid-sentence:

    ```text
    chunk 7:  "...Employees accrue 1.75 days per completed month of service. Unused"
    chunk 8:  "days carry forward to a maximum of 30. ### Parental Leave Primary..."
    ```

    Chunk 7 embeds around *accrual*; chunk 8 blends carry-forward with parental leave. Neither is
    a clean match. **Answer: plausible, unsourceable, possibly wrong.**

=== "Recursive (256 tokens, 15% overlap)"

    Paragraph boundaries first, so the sentence survives:

    ```text
    chunk 7:  "Employees accrue 1.75 days per completed month of service.
               Unused days carry forward to a maximum of 30."
    ```

    Retrieval matches cleanly, but the chunk still does not say *what* it is about — it competes
    with every other carry-forward rule in the corpus. **Answer: correct, but fragile at scale.**

=== "Structural + heading path (recommended)"

    Split on headings, prepend the breadcrumb before embedding:

    ```text
    chunk 7:  "Employee Handbook 2026 > Leave Policy > Annual Leave
               Employees accrue 1.75 days per completed month of service.
               Unused days carry forward to a maximum of 30."
    metadata: {doc_id: "handbook-2026", section: "Leave Policy/Annual Leave",
               effective_date: "2026-04-01", visible_to: ["all-staff"]}
    ```

    The vector encodes *annual leave carry-forward*. BM25 gets "Annual Leave". Citations name the
    section. `effective_date` ranks the current handbook over the archive. **Answer: correct,
    citable, filterable** — at near-zero extra cost.

Most of the win is not destroying structure. Semantic and contextual methods improve on top of
this base; they do not replace it.

!!! warning "Common misconception"

    "Semantic chunking is advanced, so it must be best." It benchmarks inconsistently, can
    over-fragment, and costs an embedding pass. Use it when content has no structure (transcripts,
    chat logs). For headed documents, structural splitting is cheaper and usually better.

## Production concerns

**Parsing is the top silent failure.** Metrics look mysteriously bad because chunks contain
interleaved columns or shredded tables. Sample random chunks per document type before you touch
embedding models. Add per-source sanity checks: text length vs page count, table count,
header/footer repetition.

**Ingest cost scales with cleverness.** Recursive is CPU-only; semantic adds an embedding pass;
contextual retrieval adds an LLM pass. Reserve per-chunk LLM work for high-value corpora where
eval proves the gain.

**Idempotency.** Hash each doc; re-process only what changed; **delete old chunks by `doc_id`**
before writing the new set. Orphaned stale chunks are a classic wrong-answer source. Make chunk
IDs deterministic from `(doc_id, position)`.

**Route by format.** Structural for Markdown/HTML, code-aware for source, layout parser for PDF. A
single splitter across mixed content often yields bimodal quality.

**Changing chunking means a full re-index.** Build the offline eval harness first; version indexes
for A/B and rollback. Popular vendor defaults (large chunks, heavy overlap) often score poorly on
token-level evals — treat defaults as hypotheses. See [RAG evaluation](rag-evaluation.md).

## Common drill-downs

**How do you choose chunk size?**
Start around 256–512 tokens with modest overlap (or none if boundaries are structural). Sweep
against recall@k and answer quality on a golden set. Smaller for factoid precision; larger when
answers need synthesis.

**Fixed vs recursive vs structural vs semantic?**
Fixed: baseline only. Recursive: free default near the top of independent evals. Structural: usual
enterprise choice when headings/HTML/code exist. Semantic: unstructured streams with topic shifts —
pay the cost and watch over-fragmentation.

**How do you restore document context after the cut?**
Cheapest: heading path. Stronger: contextual retrieval (LLM blurb; numbers above). Alternative:
late chunking. Parent-child (match small, return large) is the online cousin — see
[retrieval patterns](retrieval-patterns.md).

**How do you evaluate a chunking change?**
Golden set of (query, relevant passage) pairs; recall@k, MRR, and token-level overlap of retrieved
vs relevant text (document-level hits hide partial misses). Then end-to-end answer quality. Ship
behind an index version.

## Test yourself

??? question "Your retrieval recall is poor. Why look at ten random chunks before touching the embedding model?"

    Parsing failures are common and invisible. Interleaved columns, repeated footers, or tables
    flattened to word soup mean the embedder is doing its job on garbage. No model swap fixes that.

??? question "Why does a heading-path prefix help so much for so little cost?"

    It restores what chunking removed. "Unused days carry forward to a maximum of 30" is ambiguous
    alone; under "Leave Policy > Annual Leave" the vector lands correctly and BM25 gains
    discriminating terms. Cost: structure you should already parse, plus a few tokens per chunk.

??? question "You want to test 128 / 256 / 512-token chunks. What must exist first, and what does the experiment cost?"

    A golden set of real queries paired with answering passages, plus retrieval metrics. Without
    that you are comparing vibes. Each variant re-embeds the whole corpus — chunking is expensive
    to change late.

??? question "A 40-row pricing table is split across three chunks. Name two failure modes and the fix."

    (1) Values lose their header row, so numbers have no column meaning. (2) A query about row 35
    retrieves only that fragment, missing units or currency from the header. Fix: keep the table
    atomic; if too large to embed, embed a summary and store the full table for generation.

??? question "Why is contextual retrieval expensive, and when is it justified?"

    One LLM call per chunk, so cost scales with corpus size. Prompt caching helps (roughly a dollar
    per million document tokens in published figures) but huge corpora still hurt. Justify it when
    retrieval quality is the product and heading paths are not enough.

## Go deeper

- [Chunking Strategies for LLM Applications — Pinecone](https://www.pinecone.io/learn/chunking-strategies/) — survey of methods and selection criteria.
- [Evaluating Chunking Strategies for Retrieval — Chroma](https://www.trychroma.com/research/evaluating-chunking) — token-level eval; chunking can swing recall by ~9%; large vendor defaults often underperform.
- [Introducing Contextual Retrieval — Anthropic](https://www.anthropic.com/news/contextual-retrieval) — mechanism, failure-rate numbers, cost math with prompt caching.
- [Late Chunking — Jina](https://jina.ai/news/late-chunking-in-long-context-embedding-models/) — embed first, pool per chunk; primary source for late chunking.
- [Production RAG tips — LlamaIndex](https://developers.llamaindex.ai/python/framework/optimizing/production_rag/) — decoupling retrieval chunks from synthesis chunks.
- [5 Levels Of Text Splitting — Greg Kamradt](https://www.youtube.com/watch?v=8OJC21T2SL4) — character splits through semantic and agentic chunking.

## Where this connects

- [Retrieval Patterns](retrieval-patterns.md) — parent-child and contextual retrieval answer the
  context-loss problem introduced here.
- [Filtering & Metadata](../03-vector-databases/filtering-and-metadata.md) — the metadata you design
  here is what makes filtered retrieval possible at query time.
- [RAG Evaluation](rag-evaluation.md) — the harness that must exist before any chunking experiment
  means anything.
- [Multimodal](../09-multimodal/multimodal.md) — when parsing hits scans, charts, and diagrams,
  ingestion becomes a vision problem.
- [Production RAG](production-rag.md) — incremental re-indexing, deletes, and the document
  lifecycle around this pipeline.
