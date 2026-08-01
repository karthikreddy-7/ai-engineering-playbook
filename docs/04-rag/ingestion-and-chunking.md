# Ingestion & Chunking

> Parsing, chunking strategies (fixed / recursive / semantic / structural), chunk-size tradeoffs, metadata design.

## The interview answer

Ingestion is the offline half of RAG: parse documents to clean text, split them into chunks, attach metadata, embed, and index. It's unglamorous and it's where most real-world RAG quality is won or lost — retrieval can only surface what ingestion preserved.

**Parsing is the first trap.** PDFs are a *layout* format, not a text format: text arrives in draw order, not reading order; two-column layouts interleave; tables flatten into word soup; headers/footers repeat into every chunk; scanned pages need OCR. Good pipelines use layout-aware parsers (or a vision model for hard documents) and preserve structure — headings, table boundaries, lists — because chunking wants those boundaries.

**Chunking is a precision/context tradeoff.** A chunk must be small enough that its embedding is specific (one topic → one clean vector, and retrieval returns only relevant text) but large enough that the LLM gets usable context (a lone sentence out of context is unanswerable). The strategies, cheapest first:

1. **Fixed-size** — every N tokens, blind to content. Baseline only; splits mid-sentence and mid-thought.
2. **Recursive** — try splitting on paragraphs, then sentences, then words until pieces fit the size budget. Respects natural boundaries at near-zero cost; the default that's genuinely hard to beat in benchmarks.
3. **Structural / layout-aware** — split on document structure: headings, sections, table boundaries, code blocks (Markdown/HTML/code-aware splitters). Wins whenever documents *have* structure — which is most enterprise content.
4. **Semantic** — embed sentences, cut where consecutive-sentence similarity drops. Content-adaptive but costs embedding calls at ingest and benchmarks inconsistently — it can fragment text into tiny chunks that retrieve poorly.

Typical numbers: **256–512 tokens** per chunk as a starting point, **10–20% overlap**, tuned by measuring retrieval recall on an eval set — never by intuition. And every chunk carries **metadata** (source, section, timestamp, ACL tags) because production retrieval is always filtered retrieval.

## How it actually works

**Why chunk size moves retrieval quality.** An embedding is a fixed-size vector regardless of input length. Small chunks → each vector represents one idea → high retrieval precision, but the generator may lack surrounding context. Large chunks → each vector is an average of several topics → specific queries match diluted vectors → recall drops; and each retrieved chunk drags more irrelevant tokens into the prompt. This tension is fundamental, which is why "decouple what you match from what you send" patterns exist (small-to-big, parent-child — see [retrieval-patterns.md](retrieval-patterns.md)).

**Overlap** repeats the tail of chunk *n* at the head of chunk *n+1* so facts straddling a boundary survive in at least one chunk intact. It costs storage and can return near-duplicate chunks (dedupe at retrieval); past ~20% it's waste. Structural chunking needs less overlap because its boundaries are real topic boundaries.

**The context-loss problem and its fixes.** A chunk saying "Revenue grew 3%" is ambiguous — which company, which quarter? Chunking amputates the document context the embedding needed. Three fixes:

| Fix | Mechanism | Cost |
|---|---|---|
| Contextual retrieval (Anthropic) | LLM writes 50–100 tokens situating each chunk in its document; prepend before embedding + BM25 indexing | One LLM pass over corpus at ingest (~$1/M doc tokens with prompt caching); cut retrieval failures ~35–49% in Anthropic's benchmark |
| Heading-path prefixes | Prepend `Doc > Section > Subsection` breadcrumb to each chunk | Nearly free; needs structural parsing |
| Late chunking | Embed the full document with a long-context embedding model, *then* pool token embeddings per chunk — each chunk vector carries document-wide context | Long-context embedding model required; results vary by model |

**Tables and figures** need special handling: never split a table mid-row; either keep it whole (Markdown-serialized), or generate an LLM text summary of the table and embed *that* with a pointer to the raw table. Same summarize-and-point trick for images/charts in multimodal corpora.

**Metadata design at ingest** — decide before indexing, because backfilling means re-processing the corpus:

- **Identity:** `doc_id`, `chunk_id`, `source_uri`, content hash (drives incremental re-indexing).
- **Filterable:** department, product, doc type, language, `updated_at` — everything you'll ever want in a `WHERE` clause.
- **Security:** ACL/tenant tags — permissions must be enforceable as retrieval filters (see [production-rag.md](production-rag.md)).
- **Provenance:** page/section for citations and for fetching parent context.

## Production concerns

- **Parsing is the top silent failure.** Retrieval metrics look "mysteriously bad" because chunks contain interleaved columns or shredded tables. Eyeball random chunks per document type before ever tuning embeddings; add per-source parse-quality checks (extracted-text length vs page count, table count).
- **Ingest cost scales with cleverness:** recursive splitting is CPU-only; semantic chunking adds an embedding pass; contextual retrieval adds an LLM pass over the whole corpus. At 10M documents that ordering is the difference between an afternoon and a real budget line — reserve LLM-per-chunk work for high-value corpora.
- **Idempotency and incremental updates:** hash each doc; re-parse → re-chunk → re-embed only changed docs, and delete the old chunks (orphaned stale chunks are a classic wrong-answer source). Chunk IDs deterministic from `(doc_id, position)` keep updates clean.
- **One corpus, many formats:** route by type — structural splitter for Markdown/HTML, code-aware for source files, layout parser for PDF. A single one-size splitter across mixed content is a common root cause of bimodal retrieval quality.
- **Changing chunking = full re-index.** Chunk experiments require re-embedding the corpus, so build the offline eval harness (retrieval recall on a golden set) *first*, and version your index so you can A/B old vs new chunking safely.

## Questions they ask

**Q: How do you choose chunk size?**
Start at 256–512 tokens with 10–15% overlap, then treat it as a measured hyperparameter: build a query→relevant-chunk eval set and sweep size against recall@k and answer quality. Push smaller when queries are factoid and precision matters; larger when answers need synthesis. State the tradeoff: small = precise vectors but starved context; large = diluted vectors and bloated prompts.

**Q: Fixed vs recursive vs semantic chunking — when does each win?**
Fixed: never, except as a baseline. Recursive: the default — respects sentence/paragraph boundaries, free, benchmarks near the top. Structural: wins when documents have exploitable structure (headings, HTML, code) — usually the best real-world choice. Semantic: only when content has no structure and topics shift unpredictably (transcripts, chat logs); costs embeddings at ingest and can over-fragment.

**Q: Why is PDF parsing hard?**
PDF encodes glyph positions, not semantics. Reading order must be inferred (multi-column breaks naive extractors), tables are just positioned text with no row/column markup, headers/footers repeat into content, and scanned PDFs are images requiring OCR. That's why layout-aware parsers and increasingly vision-LLM parsing exist as a distinct pipeline stage.

**Q: What do you do with tables in RAG?**
Never let the splitter cut one. Keep the table atomic (Markdown-serialized so the LLM reads it), and if it's large, embed an LLM-generated summary of the table while storing the full table as the payload to send at generation time. Row-level questions over big tables are often better served by text-to-SQL than by embedding rows.

**Q: What is overlap for, and what's the downside?**
It preserves facts that straddle chunk boundaries so at least one chunk holds them whole. Downsides: storage/embedding cost and near-duplicate retrieval results crowding the top-k (dedupe before prompting). 10–20% suffices; structure-aware boundaries need less.

**Q: A chunk in isolation loses document context — how do you fix that?**
Cheapest: prepend the heading path. Better: contextual retrieval — LLM-generate a short situating blurb per chunk, prepend before embedding and BM25 indexing (Anthropic: ~49% retrieval-failure reduction combined with hybrid search, ~$1 per million doc tokens with caching). Alternative: late chunking with a long-context embedding model.

**Q: What metadata do you attach at ingest and why then?**
Source/IDs for citations and re-indexing, filterable fields for scoping queries, ACL tags for security-by-filter, timestamps for freshness/recency ranking. At ingest because filters only work if every chunk carries the fields — backfilling means reprocessing the corpus.

**Q: How do you evaluate a chunking change?**
Offline: golden set of (query, relevant-doc/passage) pairs; measure recall@k, MRR, and token-level overlap of retrieved vs relevant text before/after (document-level hit rate hides partial-chunk misses). Then end-to-end answer quality on the same queries, since chunking changes what the generator sees. Ship behind an index version so rollback is instant.

## Go deeper

- [Chunking Strategies for LLM Applications — Pinecone](https://www.pinecone.io/learn/chunking-strategies/) — the standard survey of methods and selection criteria.
- [Evaluating Chunking Strategies for Retrieval — Chroma Research](https://www.trychroma.com/research/evaluating-chunking) — token-level eval methodology; shows recall swings up to ~9% from chunking alone and that popular defaults are suboptimal.
- [Introducing Contextual Retrieval — Anthropic](https://www.anthropic.com/news/contextual-retrieval) — the contextual-chunk technique, failure-rate numbers, and cost math.
- [Building Performant RAG Applications for Production — LlamaIndex](https://developers.llamaindex.ai/python/framework/optimizing/production_rag/) — decoupling retrieval chunks from synthesis chunks, structured retrieval.
- [The 5 Levels Of Text Splitting For Retrieval — Greg Kamradt](https://www.youtube.com/watch?v=8OJC21T2SL4) — the widely-cited walkthrough from character splits to semantic and agentic chunking, with code.
