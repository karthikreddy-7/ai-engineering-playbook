# Ingestion & Chunking

> Parsing, chunking strategies (fixed / recursive / semantic / structural), chunk-size tradeoffs, metadata design.

!!! info "Prerequisites"

    - [The RAG Pipeline](rag-pipeline.md) — this page is the offline half, in detail.
    - [Embeddings](../02-embeddings-and-search/embeddings.md) — specifically that one embedding is
      one fixed-size vector no matter how much text you feed it. That single fact drives every
      decision below.

## The intuition

Think of chunking as **cutting a book into index cards**, where each card must satisfy two people
who want opposite things:

- The **librarian** (retrieval) wants small cards. One idea per card means the card is easy to file
  in exactly the right place and easy to find again. A card covering nine topics gets filed
  somewhere vague and found by nobody.
- The **reader** (the LLM) wants big cards. A card reading *"Revenue grew 3%"* is useless — whose
  revenue, which quarter, compared to what?

Every chunking strategy is a negotiated settlement between those two. And where you cut matters as
much as how big the pieces are: cutting a sentence in half serves neither party.

!!! tip "Key insight"

    You are not really choosing a *size*. You are choosing **what a single retrievable idea is in
    your corpus** — and good documents already tell you, in their headings, paragraphs, and section
    breaks. That's why structure-aware splitting beats clever size heuristics in practice: the
    author already did the segmentation work, and blind token counting throws it away.

## Why it exists

Two hard constraints force chunking on you whether you want it or not:

1. **An embedding is a fixed-size vector.** Feed it a sentence, get 1024 floats. Feed it fifty
   pages, get 1024 floats. The second vector is an *average* of everything on those pages, so a
   specific question ("what's the notice period for contractors?") lands nowhere near it. Meaning
   gets averaged away.
2. **The context window is a budget, and it is also your bill.** Even if you could embed a whole
   document usefully, you can't afford to paste fifty pages into every prompt.

So documents must become retrieval-sized units. And the moment you cut, you create a new problem —
**each fragment loses the context it was sitting in** — which is why half of this page is about
putting that context back.

There's also a brutal practical reason this section matters more than it looks: **retrieval can
only surface what ingestion preserved.** A shredded table is unanswerable no matter how good your
reranker is, and it fails silently — your recall metrics just look mysteriously mediocre.

## The core idea

Ingestion is the offline half of RAG: parse documents to clean text, split them into chunks, attach metadata, embed, and index. It's unglamorous and it's where most real-world RAG quality is won or lost — retrieval can only surface what ingestion preserved.

**Parsing is the first trap.** PDFs are a *layout* format, not a text format: text arrives in draw order, not reading order; two-column layouts interleave; tables flatten into word soup; headers/footers repeat into every chunk; scanned pages need OCR. Good pipelines use layout-aware parsers (or a vision model for hard documents) and preserve structure — headings, table boundaries, lists — because chunking wants those boundaries.

**Chunking is a precision/context tradeoff.** A chunk must be small enough that its embedding is specific (one topic → one clean vector, and retrieval returns only relevant text) but large enough that the LLM gets usable context (a lone sentence out of context is unanswerable). The strategies, cheapest first:

1. **Fixed-size** — every N tokens, blind to content. Baseline only; splits mid-sentence and mid-thought.
2. **Recursive** — try splitting on paragraphs, then sentences, then words until pieces fit the size budget. Respects natural boundaries at near-zero cost; the default that's genuinely hard to beat in benchmarks.
3. **Structural / layout-aware** — split on document structure: headings, sections, table boundaries, code blocks (Markdown/HTML/code-aware splitters). Wins whenever documents *have* structure — which is most enterprise content.
4. **Semantic** — embed sentences, cut where consecutive-sentence similarity drops. Content-adaptive but costs embedding calls at ingest and benchmarks inconsistently — it can fragment text into tiny chunks that retrieve poorly.

Typical numbers: **256–512 tokens** per chunk as a starting point, **10–20% overlap**, tuned by measuring retrieval recall on an eval set — never by intuition. And every chunk carries **metadata** (source, section, timestamp, ACL tags) because production retrieval is always filtered retrieval.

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

**Why chunk size moves retrieval quality.** An embedding is a fixed-size vector regardless of input length. Small chunks → each vector represents one idea → high retrieval precision, but the generator may lack surrounding context. Large chunks → each vector is an average of several topics → specific queries match diluted vectors → recall drops; and each retrieved chunk drags more irrelevant tokens into the prompt. This tension is fundamental, which is why "decouple what you match from what you send" patterns exist (small-to-big, parent-child — see [retrieval-patterns.md](retrieval-patterns.md)).

**Overlap** repeats the tail of chunk *n* at the head of chunk *n+1* so facts straddling a boundary survive in at least one chunk intact. It costs storage and can return near-duplicate chunks (dedupe at retrieval); past ~20% it's waste. Structural chunking needs less overlap because its boundaries are real topic boundaries.

**The context-loss problem and its fixes.** A chunk saying "Revenue grew 3%" is ambiguous — which company, which quarter? Chunking amputates the document context the embedding needed. Three fixes:

| Fix | Mechanism | Cost |
|---|---|---|
| Contextual retrieval (Anthropic) | LLM writes 50–100 tokens situating each chunk in its document; prepend before embedding + BM25 indexing | One LLM pass over corpus at ingest (~$1/M doc tokens with prompt caching); cut retrieval failures ~35–49% in Anthropic's benchmark |
| Heading-path prefixes | Prepend `Doc > Section > Subsection` breadcrumb to each chunk | Nearly free; needs structural parsing |
| Late chunking | Embed the full document with a long-context embedding model, *then* pool token embeddings per chunk — each chunk vector carries document-wide context | Long-context embedding model required; results vary by model |

**Tables and figures** need special handling: never split a table mid-row; either keep it whole (Markdown-serialized), or generate an LLM text summary of the table and embed *that* with a pointer to the raw table. Same summarize-and-point trick for images/charts in multimodal corpora (see [multimodal.md](../09-multimodal/multimodal.md)).

**Metadata design at ingest** — decide before indexing, because backfilling means re-processing the corpus:

- **Identity:** `doc_id`, `chunk_id`, `source_uri`, content hash (drives incremental re-indexing).
- **Filterable:** department, product, doc type, language, `updated_at` — everything you'll ever want in a `WHERE` clause.
- **Security:** ACL/tenant tags — permissions must be enforceable as retrieval filters (see [production-rag.md](production-rag.md) and [filtering-and-metadata.md](../03-vector-databases/filtering-and-metadata.md)).
- **Provenance:** page/section for citations and for fetching parent context.

## The flows

Three operational paths through ingestion — the steady-state path, the change path, and the expensive full rebuild.

| Flow | Sequence | When it applies | What breaks it |
|---|---|---|---|
| **Full ingest (cold start)** | route by type → parse (layout/structure-aware) → split (structural, then recursive to size budget) → restore context (heading path / contextual blurb / late chunking) → attach metadata → embed + BM25 index | New corpus, or first build of an index version | Wrong parser for the format, mid-table splits, missing ACL/filter metadata, structure thrown away |
| **Incremental update** | change event → content-hash compare → re-parse → re-chunk → re-embed changed docs only → delete *all* old chunks by `doc_id` → write new set | Document edit, ACL change, single-source refresh | Upsert without delete-by-doc (orphaned stale chunks); non-deterministic chunk IDs; missed delete events |
| **Chunking experiment / re-index** | build golden set → sweep chunk sizes/strategies → re-embed entire corpus under a new index version → measure recall@k / MRR → A/B or alias flip | Changing chunk size, splitter, overlap, or embedding model | No eval harness first (vibes-only comparison); partial re-embed with mixed models; no versioned rollback |

The operational model: parsing and metadata decisions are almost free to get right once and very expensive to reverse; chunk-boundary experiments always mean re-embedding.

## A worked example

One page from an employee handbook, ingested three ways. The source looks like this:

```text
## Leave Policy
### Annual Leave
Employees accrue 1.75 days per completed month of service. Unused
days carry forward to a maximum of 30.
### Parental Leave
Primary caregivers are entitled to 26 weeks at full pay. ...
```

Now the query: **"how many leave days carry over?"**

=== "Fixed-size (256 tokens, no overlap)"

    The splitter counts tokens and cuts. The boundary lands mid-sentence:

    ```text
    chunk 7:  "...Employees accrue 1.75 days per completed month of service. Unused"
    chunk 8:  "days carry forward to a maximum of 30. ### Parental Leave Primary..."
    ```

    Chunk 7 embeds around *accrual*. Chunk 8 embeds around a blur of carry-forward **and**
    parental leave. Neither is a clean match for the query, and if chunk 8 is retrieved, the model
    sees "days carry forward to a maximum of 30" with no idea what kind of days. **Answer:
    plausible, unsourceable, possibly wrong.**

=== "Recursive (256 tokens, 15% overlap)"

    The splitter tries paragraph boundaries first, so the sentence survives intact and the overlap
    carries the tail forward:

    ```text
    chunk 7:  "Employees accrue 1.75 days per completed month of service.
               Unused days carry forward to a maximum of 30."
    ```

    Retrieval now matches cleanly. But the chunk still doesn't say *what* it's about — embed it
    alone and it competes with every other carry-forward rule in the corpus. **Answer: correct,
    but retrieval is fragile across a large corpus.**

=== "Structural + heading path (recommended)"

    Split on headings, then prepend the breadcrumb before embedding:

    ```text
    chunk 7:  "Employee Handbook 2026 > Leave Policy > Annual Leave
               Employees accrue 1.75 days per completed month of service.
               Unused days carry forward to a maximum of 30."
    metadata: {doc_id: "handbook-2026", section: "Leave Policy/Annual Leave",
               effective_date: "2026-04-01", visible_to: ["all-staff"]}
    ```

    The vector now encodes *annual leave carry-forward*, not *some number about days*. BM25 gets
    the words "Annual Leave" too. The citation can name the exact section. And `effective_date`
    lets you rank the current handbook above the archived one. **Answer: correct, well-retrieved,
    citable, and filterable.** Cost over the naive version: near zero.

The lesson generalizes: **most of the win comes from not destroying structure, not from clever
algorithms.** Semantic chunking and contextual retrieval are real improvements on top of this —
but they're improvements on top of *this*, not substitutes for it.

!!! warning "Common misconception"

    "Semantic chunking is the advanced option, so it must be the best one." It benchmarks
    inconsistently — it can over-fragment prose into tiny chunks that retrieve poorly, and it costs
    an embedding pass over the whole corpus at ingest. Reach for it when content genuinely has no
    structure to exploit (call transcripts, chat logs). For documents with headings, structural
    splitting is both cheaper and better.

## Production concerns

- **Parsing is the top silent failure.** Retrieval metrics look "mysteriously bad" because chunks contain interleaved columns or shredded tables. Eyeball random chunks per document type before ever tuning embeddings; add per-source parse-quality checks (extracted-text length vs page count, table count).
- **Ingest cost scales with cleverness:** recursive splitting is CPU-only; semantic chunking adds an embedding pass; contextual retrieval adds an LLM pass over the whole corpus. At 10M documents that ordering is the difference between an afternoon and a real budget line — reserve LLM-per-chunk work for high-value corpora.
- **Idempotency and incremental updates:** hash each doc; re-parse → re-chunk → re-embed only changed docs, and delete the old chunks (orphaned stale chunks are a classic wrong-answer source). Chunk IDs deterministic from `(doc_id, position)` keep updates clean.
- **One corpus, many formats:** route by type — structural splitter for Markdown/HTML, code-aware for source files, layout parser for PDF. A single one-size splitter across mixed content is a common root cause of bimodal retrieval quality.
- **Changing chunking = full re-index.** Chunk experiments require re-embedding the corpus, so build the offline eval harness (retrieval recall on a golden set) *first*, and version your index so you can A/B old vs new chunking safely. (See [rag-evaluation.md](rag-evaluation.md).)

## Common drill-downs

**How do you choose chunk size?**
Start at 256–512 tokens with 10–15% overlap, then treat it as a measured hyperparameter: build a query→relevant-chunk eval set and sweep size against recall@k and answer quality. Push smaller when queries are factoid and precision matters; larger when answers need synthesis. State the tradeoff: small = precise vectors but starved context; large = diluted vectors and bloated prompts.

**Fixed vs recursive vs semantic chunking — when does each win?**
Fixed: never, except as a baseline. Recursive: the default — respects sentence/paragraph boundaries, free, benchmarks near the top. Structural: wins when documents have exploitable structure (headings, HTML, code) — usually the best real-world choice. Semantic: only when content has no structure and topics shift unpredictably (transcripts, chat logs); costs embeddings at ingest and can over-fragment.

**Why is PDF parsing hard?**
PDF encodes glyph positions, not semantics. Reading order must be inferred (multi-column breaks naive extractors), tables are just positioned text with no row/column markup, headers/footers repeat into content, and scanned PDFs are images requiring OCR. That's why layout-aware parsers and increasingly vision-LLM parsing exist as a distinct pipeline stage.

**What do you do with tables in RAG?**
Never let the splitter cut one. Keep the table atomic (Markdown-serialized so the LLM reads it), and if it's large, embed an LLM-generated summary of the table while storing the full table as the payload to send at generation time. Row-level questions over big tables are often better served by text-to-SQL than by embedding rows.

**What is overlap for, and what's the downside?**
It preserves facts that straddle chunk boundaries so at least one chunk holds them whole. Downsides: storage/embedding cost and near-duplicate retrieval results crowding the top-k (dedupe before prompting). 10–20% suffices; structure-aware boundaries need less.

**A chunk in isolation loses document context — how do you fix that?**
Cheapest: prepend the heading path. Better: contextual retrieval — LLM-generate a short situating blurb per chunk, prepend before embedding and BM25 indexing (Anthropic: ~49% retrieval-failure reduction combined with hybrid search, ~$1 per million doc tokens with caching). Alternative: late chunking with a long-context embedding model.

**What metadata do you attach at ingest and why then?**
Source/IDs for citations and re-indexing, filterable fields for scoping queries, ACL tags for security-by-filter, timestamps for freshness/recency ranking. At ingest because filters only work if every chunk carries the fields — backfilling means reprocessing the corpus.

**How do you evaluate a chunking change?**
Offline: golden set of (query, relevant-doc/passage) pairs; measure recall@k, MRR, and token-level overlap of retrieved vs relevant text before/after (document-level hit rate hides partial-chunk misses). Then end-to-end answer quality on the same queries, since chunking changes what the generator sees. Ship behind an index version so rollback is instant.

## Test yourself

??? question "Your retrieval recall is poor. Why should you look at ten random chunks before touching the embedding model?"

    Because parsing failures are both the most common cause and the most invisible one. If your
    chunks contain interleaved two-column text, repeated page footers, or tables flattened into
    word soup, the embedding model is doing its job perfectly on garbage input. No model swap fixes
    that. Reading actual chunks takes five minutes and rules out (or immediately explains) the
    single largest source of silent RAG failure.

??? question "Why does a heading-path prefix improve retrieval so much for so little cost?"

    Because it puts back exactly the information that chunking removed, in the form the embedding
    model can use. "Unused days carry forward to a maximum of 30" is semantically ambiguous alone;
    prefixed with "Leave Policy > Annual Leave" the vector lands in the right neighbourhood and the
    BM25 index gains the discriminating terms too. It requires only that you parsed structure —
    which you should be doing anyway — and adds a handful of tokens per chunk.

??? question "You want to test 128 / 256 / 512-token chunks. What has to exist before that experiment is meaningful, and what does the experiment cost?"

    You need a golden set — real queries paired with the passages that actually answer them — and
    retrieval metrics (recall@k, MRR) computed against it. Without that you're comparing vibes.
    The cost is that each variant requires **re-embedding the entire corpus**, because chunk
    boundaries determine what gets embedded. That's why chunking is the most expensive RAG
    parameter to change late, and why the eval harness should exist before the first index does.

??? question "A 40-row pricing table gets split across three chunks. Name two failure modes and the fix."

    Failure one: a row's values are separated from the header row, so the model reads numbers with
    no column meaning and misattributes them. Failure two: a query about row 35 retrieves only the
    fragment containing it, and the model can't see the units or currency defined in the table
    header. The fix is to treat the table as atomic — serialize it whole (Markdown) as one payload
    — and if it's too large to embed usefully, embed an LLM-written summary of the table while
    storing the full table as the text sent at generation time.

??? question "Why is 'contextual retrieval' expensive, and when is that expense justified?"

    It runs an LLM pass over every chunk in the corpus to generate a situating blurb. That's one
    inference call per chunk, so cost scales linearly with corpus size — trivial for 10 000 chunks,
    a real budget line for 40 million. Prompt caching on the shared document text brings it down
    substantially (Anthropic quote roughly $1 per million document tokens). It's justified when
    retrieval quality is the product — a high-value, moderately-sized corpus — and hard to justify
    on a huge low-value corpus where heading paths capture most of the same benefit for free.

## Go deeper

- [Chunking Strategies for LLM Applications — Pinecone](https://www.pinecone.io/learn/chunking-strategies/) — the standard survey of methods and selection criteria.
- [Evaluating Chunking Strategies for Retrieval — Chroma Research](https://www.trychroma.com/research/evaluating-chunking) — token-level eval methodology; shows recall swings up to ~9% from chunking alone and that popular defaults are suboptimal.
- [Introducing Contextual Retrieval — Anthropic](https://www.anthropic.com/news/contextual-retrieval) — the contextual-chunk technique, failure-rate numbers, and cost math.
- [Building Performant RAG Applications for Production — LlamaIndex](https://developers.llamaindex.ai/python/framework/optimizing/production_rag/) — decoupling retrieval chunks from synthesis chunks, structured retrieval.
- [The 5 Levels Of Text Splitting For Retrieval — Greg Kamradt](https://www.youtube.com/watch?v=8OJC21T2SL4) — the widely-cited walkthrough from character splits to semantic and agentic chunking, with code.

## Where this connects

- [Retrieval Patterns](retrieval-patterns.md) — parent-child and contextual retrieval are the
  direct answers to the context-loss problem introduced here.
- [Filtering & Metadata](../03-vector-databases/filtering-and-metadata.md) — the metadata you
  design here is what makes filtered retrieval possible at query time.
- [RAG Evaluation](rag-evaluation.md) — the harness that has to exist before any chunking
  experiment means anything.
- [Multimodal](../09-multimodal/multimodal.md) — when parsing hits scanned pages, charts, and
  diagrams, ingestion becomes a vision problem.
- [Production RAG](production-rag.md) — incremental re-indexing, deletes, and the document
  lifecycle around this pipeline.
