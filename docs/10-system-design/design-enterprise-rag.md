# Design: Enterprise RAG

> RAG over 10M documents for 50k users — the canonical question.

## The question

Phrasings: "Design a company-wide knowledge assistant over all our internal documents." /
"Design document search + Q&A over 10M documents for 50k employees." / "Productionize RAG for an
enterprise." What they're testing: can you go beyond the tutorial pipeline to the four things that
make enterprise RAG hard — **ingestion at scale, incremental freshness, per-user access control,
and retrieval quality you can measure**. The generation step is the easy 10%.

## Clarifying questions to ask

1. **What are the document sources and formats?** (SharePoint/Confluence/Drive/PDFs — decides
   connector complexity and whether parsing is a major subsystem. PDFs with tables/scans need OCR
   and layout-aware parsing; wikis are trivial.)
2. **Do users have different permissions on documents?** (Almost always yes in enterprise. ACL
   enforcement at retrieval time becomes a core design axis, and "the assistant leaked the M&A doc"
   is the failure mode that kills the project.)
3. **Freshness requirement?** (If a doc edited at 9:00 must be answerable at 9:05, you need
   event-driven incremental indexing, not nightly batch.)
4. **Latency target and interaction mode?** (Chat with streaming tolerates ~1s to first token;
   a search-results page wants <500ms total.)
5. **Multilingual? Structured data too?** (Embedding model choice; whether you also need text-to-SQL —
   scope it out if possible.)
6. **Budget sensitivity?** (Decides model tier and how aggressive caching must be.)

## The design

### Requirements (assumed after clarification)

Functional: natural-language Q&A with citations over 10M mixed documents; respects per-document ACLs;
answers reflect edits within ~15 minutes. Non-functional: p95 time-to-first-token < 1.5s; ≥90%
retrieval recall@10 on a golden set; grounded answers only (cite or refuse); ~$10k/month serving budget.

### Capacity estimates

| Quantity | Estimate | Derivation |
|---|---|---|
| Corpus tokens | ~25B | 10M docs × ~2,500 tokens avg |
| Chunks | ~50M | 512-token chunks, ~10% overlap |
| Vector storage | ~300 GB fp32 → ~75 GB int8 | 1536-dim × 4 B = 6 KB/vector; int8 + HNSW graph overhead |
| One-time embedding cost | ~$500–3,000 | 25B tokens × $0.02–0.13/M (small vs large embedding model) |
| Query load | 25k/day ≈ 0.3 QPS avg, ~3 QPS peak | 50k users × 10% DAU × 5 queries/day |
| LLM cost/query | ~$0.015–0.02 | ~4k prompt + 300 completion tokens at ~$3/$15 per M (mid-tier, mid-2026) |
| Monthly LLM cost | ~$9–13k pre-caching | 750k queries × $0.015; caching + model tiering brings it under budget |
| Index churn | ~100k docs/day ≈ 1–2 docs/s | ~1% daily churn — trivially absorbed by a queue |

Takeaway to say aloud: at 3 QPS peak, this is **not** a throughput problem — it's a quality, freshness,
and permissions problem. Don't over-engineer serving; spend complexity on retrieval and eval.

### Architecture

```mermaid
flowchart LR
  subgraph Ingestion
    S["Sources: wiki, drive, tickets"] --> C["Connectors + CDC"]
    C --> Q1["Ingest queue"]
    Q1 --> P["Parse + chunk 512 tok"]
    P --> E["Embed batch"]
    E --> VI["Vector index + keyword index"]
    C --> ACL["ACL sync service"]
    ACL --> VI
  end
  subgraph Serving
    U["User query"] --> QP["Query rewrite + embed"]
    QP --> R["Hybrid retrieve top 100"]
    VI --> R
    R --> F["ACL filter"]
    F --> RR["Cross-encoder rerank to top 8"]
    RR --> G["LLM generate + cite"]
    G --> U
  end
  G --> L["Trace logs"] --> EV["Eval + golden set"] --> QP
```

**Ingestion plane.** Per-source connectors emit create/update/delete events (webhooks where the source
supports them, else polling with change tokens) into a queue. Workers parse (layout-aware PDF parsing
for the hard 20%), chunk at ~512 tokens respecting headings, prepend a 1–2 sentence document-context
string to each chunk before embedding (contextual retrieval — cuts retrieval failure rate materially),
embed in batches (50% cheaper via batch API), and upsert. Full corpus backfill: 25B tokens at ~5k
tokens/s/worker with 20 workers ≈ 3 days — plan re-embedding (new model) as a blue/green index swap,
never in place.

**Index.** One vector index (HNSW, int8-quantized, ~75 GB — fits on 2–3 nodes with replication) plus
a BM25/keyword index over the same chunks. Hybrid matters in enterprise because queries are full of
exact-match tokens embeddings handle poorly: error codes, project codenames, acronyms, people.
Merge with reciprocal rank fusion.

**ACL enforcement — the part to volunteer.** Store principal lists (users/groups) as metadata on
every chunk, synced from the source systems' permission APIs; expand the querying user's groups once
per session (cached, 5-min TTL). Enforce as a **pre-filter inside the ANN query** (filtered HNSW),
not post-retrieval — post-filtering can return 0 results for a user who matches few docs, and worse,
a bug fails open. Permission changes flow through the same event queue as content changes; deletes
and permission revocations get a fast lane (target: enforced within 1 minute, vs 15 for content).

### Serving path — latency budget

| Stage | p50 | p95 | Notes |
|---|---|---|---|
| Query rewrite (small LLM, optional) | 150 ms | 300 ms | Skip for short keyword-ish queries |
| Embed query | 20 ms | 50 ms | |
| Hybrid retrieval (ANN + BM25, parallel) | 30 ms | 80 ms | top 100 candidates, ACL pre-filtered |
| Cross-encoder rerank 100 → 8 | 60 ms | 120 ms | The recall-vs-latency knob |
| Context assembly | 5 ms | 10 ms | ~4k tokens |
| LLM time-to-first-token | 400 ms | 900 ms | Streaming; total generation 2–4s |
| **Total to first token** | **~0.7 s** | **~1.5 s** | Meets target |

### Evaluation

- **Golden set**: 300–500 (query → relevant-chunk → reference-answer) triples; seed with synthetic
  questions generated per document, then replace with mined real queries. Track recall@10 and MRR for
  retrieval separately from faithfulness/answer-quality (LLM-as-judge with a rubric, spot-checked by humans).
- **Gate**: eval suite runs on every prompt, chunking, embedding, or model change; a >2-point recall
  drop blocks deploy.
- **Online**: citation-click rate, thumbs ratio, refusal rate, p95 latency, $/query. Weekly triage of
  worst-rated answers feeds the golden set — the loop is the deliverable, not the score.

### Operations

Failure modes and responses: **LLM provider outage** → fallback provider behind a gateway; degrade to
extractive "here are the top passages" mode, which keeps search alive with zero generation. **Index
node loss** → replicas; rebuild from the document store, not from sources. **Cost drift** → per-team
token metering, alert at 120% of forecast. **Quality regression on model upgrade** → pinned versions,
eval gate, canary on 5% of traffic. **Poisoned/lookalike documents** → retrieved text is untrusted:
instruct-and-delimit, and never let this system's output trigger actions.

## Deep-dive traps

1. **"A user just lost access to a document. Walk me through what happens."** Strong answer: the
   source emits a permission event → fast-lane queue → metadata update on all chunks of that doc
   (doc→chunk mapping kept in the doc store) → enforced on next query via pre-filter; group-membership
   cache TTL (5 min) bounds staleness, and you can invalidate that user's cache entry on the event for
   ~immediate enforcement. Also: the semantic cache must be ACL-scoped, or a cached answer leaks
   across permission boundaries — cache key includes the permission-set hash.
2. **"Why hybrid retrieval? Wouldn't a better embedding model do?"** Embeddings compress 512 tokens
   into one vector — rare exact identifiers (SKU-4471, "Project Foxtrot") are precisely what gets lost.
   BM25 catches them at ~zero marginal cost since you need a text index for filters anyway. Show you
   know the failure classes, not just the pattern.
3. **"Your recall@10 is 70%. Where do you look first?"** In order of measured payoff: chunking bugs
   (mid-table splits, lost headings) → missing keyword path for identifier queries → query/document
   vocabulary mismatch (fix with query rewrite or contextual chunk headers) → only then embedding
   model shopping. Segment the eval by query type before changing anything global.
4. **"10M docs becomes 500M. What breaks?"** Vector index no longer fits a few nodes → shard by
   tenant/department (queries rarely span shards); embedding backfill becomes a weeks-long job →
   prioritize by access frequency; ACL metadata explodes for org-wide docs → represent "everyone"
   groups specially instead of materializing 50k principals per chunk; eval set must grow per domain.
5. **"How do you stop it answering from stale or deleted content?"** Deletes get the fast lane
   (tombstone in index within 1 min); generation prompt includes each chunk's last-modified date and
   instructs recency preference on conflict; citations carry versioned links so a stale answer is at
   least auditable.

## Go deeper

- [Introducing Contextual Retrieval — Anthropic](https://www.anthropic.com/news/contextual-retrieval) —
  the chunk-context technique above, with measured retrieval-failure reductions.
- [Systematically Improving Your RAG — Jason Liu](https://jxnl.co/writing/2024/05/22/systematically-improving-your-rag/) —
  the retrieval-first improvement loop: synthetic evals, hybrid search, feedback mining.
- [Building A Generative AI Platform — Chip Huyen](https://huyenchip.com/2024/07/25/genai-platform.html) —
  where enterprise RAG sits inside the full platform: gateway, caches, guardrails, observability.
- [Building Production-Ready RAG Applications: Jerry Liu — AI Engineer](https://www.youtube.com/watch?v=TRjq7t2Ms5I) —
  the most-watched conference talk on exactly this question's production concerns.
