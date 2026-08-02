# Design: Enterprise RAG

> RAG over 10M documents for 50k users — the canonical question.

!!! info "Prerequisites"

    - [How to reason about AI system design](how-to-answer.md) — the six-phase skeleton this walkthrough follows.
    - [RAG pipeline](../04-rag/rag-pipeline.md) — end-to-end retrieval + generation before enterprise constraints.
    - [Filtering and metadata](../03-vector-databases/filtering-and-metadata.md) — why ACL pre-filters matter inside ANN.
    - [Production RAG](../04-rag/production-rag.md) — freshness, ACLs, cost, and degradation patterns.

## The problem

Design a company-wide knowledge assistant: natural-language Q&A with citations over roughly **10M internal documents** for **50k employees**. Interview variants ("document search at that scale," "productionize RAG for the enterprise") are the same system.

Generation is the easy 10%. Enterprise hardness is four constraints tutorial RAG never hits: **ingestion at scale**, **incremental freshness**, **per-user access control**, and **retrieval quality you can measure**. Miss any one and the product leaks, lies with confidence, or never ships.

In [the governed enterprise platform](../index.md#the-running-example), this is the entitlement-filtered retrieval layer employees use every day — and the layer that fails loudly if an M&A doc leaks or last week's policy is still what the assistant cites.

## Why it is hard

Tutorial RAG is: chunk a folder of PDFs, embed, top-k, prompt. That shape collapses here.

Sources are heterogeneous (SharePoint, Confluence, Drive, tickets, scanned PDFs), so connectors and layout-aware parsing become a subsystem. Permissions are per-document and change — "the assistant leaked the M&A doc" kills the project — so ACL at retrieval is a core axis. Freshness rules out nightly batch when a 9:00 edit must be answerable at 9:05. Enterprise queries are full of exact-match tokens (error codes, codenames, acronyms) that pure dense retrieval loses, so **hybrid search** (dense ANN + BM25, fused by rank) is structural. Quality without measurement is theater: golden set, deploy gates, a loop that mines real failures. Cost is real but secondary at this QPS.

Alternatives that lose: pure keyword (no NL intent), pure dense without ACLs (compliance failure), nightly reindex (stale answers that look authoritative).

## Requirements and scale

### Clarifying questions (each tied to a design consequence)

1. **Sources and formats?** Connector complexity; scanned PDFs need OCR.
2. **Per-user permissions?** Almost always yes → ACL at retrieval is core.
3. **Freshness?** Minutes → event-driven incremental indexing.
4. **Latency and mode?** Streaming chat ~1s TTFT; search page <500ms total.
5. **Multilingual or structured?** Embedding choice; scope text-to-SQL out if possible.
6. **Budget?** Model tier and caching aggressiveness.

### Requirements (assumed)

| Kind | Requirement |
|---|---|
| Functional | NL Q&A with citations over 10M docs; per-doc ACLs; edits visible within ~15 min |
| Non-functional | p95 TTFT < 1.5s; ≥90% recall@10; cite or refuse; ~$10k/month serving |

### Capacity estimates

Illustrative arithmetic (prices as mid-2026 orders of magnitude):

| Quantity | Estimate | Derivation |
|---|---|---|
| Corpus / chunks | ~25B tokens → ~50M chunks | 10M × ~2.5k tok; ~512-tok chunks |
| Vector storage | ~300 GB fp32 → ~75 GB int8 | 1536-dim ≈ 6 KB/vec; int8 + HNSW |
| Embed once | ~$500–3,000 | 25B × ~$0.02–0.13/M |
| Query load | ~0.3 QPS avg, ~3 QPS peak | 50k × 10% DAU × 5 q/day; peak ~10× |
| LLM cost | ~$0.015–0.02/q → ~$9–13k/mo | ~4k in + 300 out (~$3/$15 per M); 750k q/mo |
| Index churn | ~1–2 docs/s | ~1% of corpus/day |

**Takeaway:** at 3 QPS peak this is not throughput — it is quality, freshness, and permissions.

## The design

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

  classDef primary fill:#C9CFF5,stroke:#3644B0,color:#22242E,stroke-width:2px
  classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
  classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
  classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px

  class QP,R,F,RR,G primary
  class S,C,Q1,P,E,ACL,U,L,EV support
  class VI store
```

Two planes plus a loop: **ingestion** keeps the index honest, **serving** answers under ACL, **eval** turns failures into the next golden set. The loop is the deliverable.

### Ingestion plane

Connectors emit create/update/delete events (webhooks or change-token polls) into a queue. Workers parse (layout-aware PDF for the hard 20% — [ingestion and chunking](../04-rag/ingestion-and-chunking.md)), chunk at ~512 tokens on headings, then **prepend a short document-context string** before embedding. That is **contextual retrieval**: the chunk keeps which company, quarter, or policy it belongs to. Anthropic reported ~49% fewer top-20 retrieval failures with contextual embeddings + BM25, ~67% with a reranker (their evals — directional, not a guarantee on your corpus). Batch-embed and upsert into both indexes. Full backfill at ~100k tokens/s is ~3 days for 25B tokens. Re-embed with a **blue/green index swap**, never in place.

### Index and hybrid retrieval

One **HNSW** vector index (int8, ~75 GB on 2–3 nodes with replication) plus BM25 over the same chunks. Fuse ranks with **reciprocal rank fusion (RRF)** — rank-based, so you need not calibrate BM25 against cosine. Hybrid exists because embeddings compress rare identifiers away; BM25 catches them. See [hybrid search](../02-embeddings-and-search/hybrid-search.md), [ANN indexes](../02-embeddings-and-search/ann-indexes.md), [vector DB landscape](../03-vector-databases/landscape.md), [scaling and operations](../03-vector-databases/scaling-and-operations.md).

### ACL enforcement — core, not optional

Store principal lists as chunk metadata, synced from source permission APIs. Expand the caller's groups once per session (5-min TTL). Enforce as a **pre-filter inside the ANN query** (filtered HNSW), not after top-k. Post-filter empties results when the authorized subset is sparse in embedding space — and a bug fails open (data leak). Deletes and revocations take a **fast lane** (~1 min vs ~15 min for content).

!!! warning "Common misconception"

    Post-filtering ACLs after top-k looks simpler but fails open under bugs and fails closed under sparse permissions. Pre-filter inside ANN is the enterprise default.

### Serving path — latency budget

| Stage | p50 | p95 |
|---|---|---|
| Query rewrite (optional; skip short queries) | 150 ms | 300 ms |
| Embed query | 20 ms | 50 ms |
| Hybrid retrieve top 100 (parallel, ACL pre-filtered) | 30 ms | 80 ms |
| Cross-encoder 100 → 8 ([rerankers](../02-embeddings-and-search/rerankers.md)) | 60 ms | 120 ms |
| Context assembly (~4k tokens) | 5 ms | 10 ms |
| LLM TTFT (streaming) | 400 ms | 900 ms |
| **Total to first token** | **~0.7 s** | **~1.5 s** |

p95 stack: 300+50+80+120+10+900 = **1,460 ms**. A **cross-encoder** scores (query, passage) jointly — more accurate than bi-encoder cosine, too slow for the full corpus — so it only sees the hybrid top 100. Under load, rerank is the first stage you shed.

### Evaluation

Golden set of 300–500 (query → relevant chunk → reference answer): seed synthetic, replace with mined real queries. Track **recall@10** and **MRR** for retrieval separately from faithfulness (LLM-as-judge, human spot-check) — [RAG evaluation](../04-rag/rag-evaluation.md). Gate every prompt/chunk/embed/model change: >2-point recall drop blocks deploy. Online metrics feed weekly triage into the set.

## Key decisions and tradeoffs

| Decision | Choice | Why / tradeoff |
|---|---|---|
| Retrieval | Hybrid + RRF | Extra index; catches identifier queries dense loses |
| ACL | Pre-filter in ANN | Harder than post-filter; avoids empty results and fail-open |
| Chunks / rerank | ~512 tok + context headers; 100→8 | Headers cost embed tokens; +60–120 ms, first shed under load |
| Freshness | Event-driven, 15 min / 1 min ACL | More parts than nightly batch; correct for trust |
| Serving / re-embed | Few nodes; blue/green | No multi-region at 3 QPS; 2× storage at cutover |
| Grounding | Cite or refuse | More refusals; fewer silent hallucinations |

!!! tip "Key insight"

    At this scale the dominant surface is **who can see what** and **whether the right chunk was retrieved** — not LLM tokens per second.

## The flows

### Flow A — Online query

Auth question → optional rewrite → embed + expand groups → hybrid top 100 with ACL pre-filter → cross-encoder top 8 → ~4k context with citations → stream grounded answer or refuse → log full trace.

**Breaks when:** ACL metadata is stale, fusion is mis-weighted, or the supporting chunk never enters context.

### Flow B — Incremental ingest

Webhook/poll → queue → parse/re-chunk → contextual headers → batch embed → upsert → update doc→chunk map. Target: answerable within ~15 min.

**Breaks when:** missed events, tables dropped by the parser, or upsert races a delete.

### Flow C — Permission revoke / delete (fast lane)

Revoke or delete → priority queue → update/tombstone all chunks via doc→chunk map → invalidate group-cache on membership change. Next query within ~1 min. Semantic cache keys must include a **permission-set hash** so answers cannot cross ACL boundaries.

**Breaks when:** cache is not ACL-scoped, or group cache is not invalidated on membership events.

### Flow D — Eval gate

CI golden set on every change; >2-point recall drop blocks deploy. Weekly online mining grows the set. Canary only after the gate passes.

**Breaks when:** synthetic-only goldens miss identifier queries, or mining never runs.

## Failure modes and degradation

| Failure | Response |
|---|---|
| LLM outage | Fallback via [gateway](design-llm-gateway.md); extractive top passages |
| Index node loss | Replicas; rebuild from document store, not sources |
| Cost drift | Per-team metering; alert at 120% of forecast |
| Model upgrade regression | Pin versions; eval gate; canary ~5% |
| Poisoned documents | Treat chunks as untrusted ([security](../07-production/security.md)); no write actions |
| Overload | Drop rerank → shrink k → skip rewrite → smaller model → extractive |

See [reliability](../07-production/reliability.md) and [latency](../07-production/latency.md).

## Common drill-downs

**User lost access to a doc.** Permission event → fast lane → retag chunks via doc→chunk map → pre-filter excludes them. Invalidate that user's group cache. If semantic cache lacks a permission-set hash, a cached answer still leaks.

**Why hybrid?** Embeddings compress rare identifiers (`SKU-4471`, "Project Foxtrot") into one vector; BM25 catches them if you already keep a text index for filters.

**Recall@10 is 70% — where first?** Chunking bugs → missing keyword path → vocabulary mismatch (rewrite or contextual headers) → only then model shopping. Segment eval by query type first.

**10M → 500M docs?** Shard by department; prioritize backfill by access frequency; represent "everyone" groups specially. That scale is [document Q&A at scale](design-document-qa-at-scale.md).

**Stop stale or deleted answers?** Fast-lane tombstones (~1 min). Prompt includes chunk `last-modified` and prefers recency on conflict. Citations are versioned links.

## Test yourself

??? question "Peak load is ~3 QPS. A proposal adds multi-region active-active vector indexes 'for scale.' How do you respond?"

    Reject as premature. 3 QPS is trivial for a single-region replica set. Multi-region active-active adds ACL consistency risk and doubles ops surface without buying latency internal employees usually need. Spend complexity on hybrid quality, ACL pre-filters, and the eval loop.

??? question "Post-filter ACLs after top 100. A restricted user often gets empty answers. Diagnose."

    Post-filter strips unauthorized hits after global ANN. Sparse authorized subsets empty the 100 → thin context → refusal or hallucination. Fix: filtered HNSW / pre-filter. Also audit fail-open: skipping the post-filter is a data leak.

??? question "Monthly LLM spend is ~$12k pre-cache against a $10k budget. Which levers, in order?"

    750k × $0.015 ≈ $11.25k. First: prompt-prefix cache on stable system + retrieval template. Second: skip rewrite / smaller model for high-confidence short queries. Third: exact response cache keyed by (permission-set hash, normalized query, corpus version). Do not cut retrieval quality first. See [cost](../07-production/cost.md).

??? question "After switching embedding models, recall@10 drops 5 points on identifier queries only. What failed?"

    Dense side changed; re-check BM25 path, RRF weights, and the identifier slice of the golden set — not only mean recall.

??? question "Full re-embed takes ~3 days. How do you cut over without a quality hole?"

    Blue/green: shadow index, golden-set gate, dual-write final sync, cut reads when metrics pass, keep old index for rollback. Never re-embed in place.


## Go deeper

- [Introducing Contextual Retrieval — Anthropic](https://www.anthropic.com/news/contextual-retrieval) —
  chunk-context before embed/BM25; measured failure reductions (~49% / ~67% with rerank in their evals).
- [Systematically Improving Your RAG — Jason Liu](https://jxnl.co/writing/2024/05/22/systematically-improving-your-rag/) —
  synthetic evals first, hybrid search, feedback mining.
- [Building A Generative AI Platform — Chip Huyen](https://huyenchip.com/2024/07/25/genai-platform.html) —
  where enterprise RAG sits in the full platform (gateway, caches, guardrails, observability).
- [Building Production-Ready RAG Applications: Jerry Liu — AI Engineer](https://www.youtube.com/watch?v=TRjq7t2Ms5I) —
  production concerns for this class of system.

## Where this connects

- [Document Q&A at scale](design-document-qa-at-scale.md) — same retrieval under multi-tenant SaaS throughput.
- [LLM gateway](design-llm-gateway.md) — model routing, budgets, and fallback — call this, do not hard-code a provider.
- [Advanced RAG](../04-rag/advanced-rag.md) — agentic and graph patterns when single-shot hybrid is not enough.
- [Observability](../07-production/observability.md) — per-stage traces for recall and cost regressions.

