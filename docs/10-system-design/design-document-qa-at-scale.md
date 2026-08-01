# Design: Document Q&A at Scale

> High-volume document question-answering with freshness and access control.

## The question

Phrasings: "Design a document Q&A API serving thousands of customers as a SaaS product." /
"Your RAG demo works; make it serve 500 QPS across 2,000 tenants with an SLA." Where
[design-enterprise-rag.md](design-enterprise-rag.md) is a quality-and-permissions problem at tiny QPS,
this is the **throughput and multi-tenancy** variant: they're testing whether you can take a pipeline
you already know and make it survive scale — tenant isolation, cache design, per-stage latency
engineering, and what you shed when overloaded. Expect the interviewer to push on tail latency and
noisy neighbors rather than on retrieval quality.

## Clarifying questions to ask

1. **Tenant size distribution?** (2,000 tenants is never uniform — expect a power law: 20 tenants
   with 5M docs, a long tail with 1k. Decides tiered isolation: dedicated shards for whales, shared
   partitioned storage for the tail.)
2. **What's the SLA — latency, availability, freshness — and are they per-tenant?** (A contractual
   p95 changes the design from "fast on average" to "engineered tails": hedged requests, admission
   control, per-tenant quotas.)
3. **Freshness: what happens after a customer uploads/updates a document?** ("Searchable in 1 min"
   vs. "by tomorrow" is a 10x difference in indexing architecture.)
4. **Query mix: repeated or unique?** (Support-KB tenants see heavy repetition — caching gold;
   legal-discovery tenants see unique queries — caching useless. Probably both exist; cache per-tenant.)
5. **Data isolation requirements — logical or physical?** (Some enterprise customers contractually
   require dedicated infrastructure or region pinning; that's a product tier, not a per-request choice.)
6. **Sync answers or async jobs allowed?** (Bulk QA over 10k docs should be an async batch endpoint
   at 50% cost, keeping the interactive path clean.)

## The design

### Requirements (assumed)

2,000 tenants, ~100M documents total (top 20 tenants hold ~50%), 500 QPS peak sustained, multi-region.
SLA: p95 ≤ 2.5 s full answer, p95 ≤ 800 ms to first token; upload-to-queryable ≤ 5 min (contractual);
99.9% availability; strict tenant isolation (a cross-tenant leak is a company-ending bug).

### Capacity estimates

| Quantity | Estimate | Derivation |
|---|---|---|
| Corpus | ~250B tokens → ~500M chunks | 100M docs × ~2.5k tokens; 512-token chunks |
| Vector storage | ~750 GB int8 (1536-dim) | 500M × 1.5 KB; ~12–15 shards + replicas |
| Query load | 500 QPS peak ≈ 20M/day | assume 60% interactive, 40% API/batch |
| LLM tokens/query | ~4k in / 300 out | 8 chunks + question + system prompt |
| Raw LLM spend | ~$300k/month uncached | 20M/day × ~$0.015 (mid-tier ~$3/$15 per M, mid-2026) |
| After caching + tiering | ~$120–150k/month | 25–30% response-cache hits + small-model routing + prompt caching |
| Ingest throughput | ~1M docs/day sustained, 10x burst | onboarding a whale tenant is the burst case |
| LLM throughput needed | ~2M tokens/min peak | needs provider TPM headroom across 2+ providers or reserved capacity |

Say aloud: at this scale the LLM API bill dwarfs infrastructure 10:1 — the cache and routing layers
are not optimizations, they are the unit-economics design.

### Architecture

```mermaid
flowchart LR
  U["Client API call (tenant JWT)"] --> AC["Admission control: per-tenant rate + priority"]
  AC --> L1["L1: exact response cache"]
  L1 -- miss --> L2["L2: semantic cache (per-tenant)"]
  L2 -- miss --> RET["Retrieval: tenant-partitioned hybrid search"]
  RET --> RR["Rerank (sheddable)"]
  RR --> GEN["Generation: model router + prompt cache"]
  GEN --> U
  GEN --> LOGS["Traces → eval + cache fill"]
  subgraph Ingest
    UP["Upload API"] --> IQ["Queue (per-tenant fairness)"]
    IQ --> PR["Parse/chunk/embed workers (autoscaled)"]
    PR --> VS["Vector store shards"]
    PR --> INV["Cache invalidation events"]
  end
  VS --> RET
  INV --> L1
  INV --> L2
```

**Multi-tenant isolation — three tiers, one code path.**
- *Tail tenants (~1,900)*: shared vector collections partitioned by `tenant_id` payload with
  mandatory filtering — one collection per embedding model, never per tenant (thousands of
  collections is an operational anti-pattern; per-tenant filtered partitions are the documented
  pattern in every major vector DB).
- *Whale tenants (~20)*: dedicated shards — isolates their index size from tail latency and gives
  noisy-neighbor containment; tenants get promoted when they cross ~1M docs or sustained QPS thresholds.
- *Contractual-isolation tier*: dedicated cluster/region — priced as such.
  Enforcement is structural: `tenant_id` comes only from the verified JWT, injected by middleware
  into every store query; application code physically cannot omit the filter (a repository layer
  refuses unfiltered queries). Embedding cost/query and cache namespaces are tenant-scoped too —
  isolation is an every-layer property, not a database setting.

**Freshness pipeline.** Upload → durable queue → parse/chunk/embed → shard upsert → cache
invalidation event for that tenant's affected entries. Per-tenant fairness in the queue (weighted
round-robin) so a whale's 5M-doc backfill cannot blow the 5-min SLA for a tail tenant's single
upload — the burst case is exactly why fairness is designed in, not added later. Track
upload-to-queryable as a first-class SLI per tenant; deletes and permission changes take a fast lane
(< 60 s) since serving deleted content is worse than serving slowly.

**Caching — four layers, cheapest first.**

| Layer | Hit rate (est.) | Saves | Key design point |
|---|---|---|---|
| L1 exact response | 10–20% (support-KB tenants much higher) | full pipeline (~$0.015 + 2 s) | key = hash(tenant, normalized query, corpus version); invalidated by ingest events |
| L2 semantic response | +5–10% | full pipeline | per-tenant only — cross-tenant semantic hits are a data leak; similarity ≥ 0.97 with answer-safety check; off for tenants who opt out |
| Provider prompt cache | 60–90% of input tokens on stable prefixes | up to ~90% of prefix input cost | order prompt as [static system + tenant instructions] before [query]; per-tenant prefix reuse is high |
| Embedding cache | 20–40% of query embeds | 20 ms + embed cost | trivial, do it |

**Generation with a model router.** Classifier (or heuristic: query length, retrieval score margin)
routes ~60% of queries — simple factual lookups with high-confidence retrieval — to a small model
(~$0.3/$2.5 per M, TTFT ~200 ms); the rest to mid-tier. Router mistakes are caught by the eval loop,
not guessed at. Batch/async endpoints run on provider batch APIs at ~50% discount with minutes-level
SLA.

### Serving path — per-stage latency budget (cache-miss path)

| Stage | p50 | p95 | Degradation lever |
|---|---|---|---|
| Admission + auth + cache probes | 8 ms | 20 ms | — |
| Query embed | 15 ms | 40 ms | cache |
| Hybrid retrieval (tenant-filtered) | 40 ms | 120 ms | shrink k, drop BM25 leg |
| Rerank 60 → 8 | 50 ms | 110 ms | **first thing shed under load** |
| Generation TTFT | 350 ms | 800 ms | route to small model |
| Generation total (300 tok streamed) | 1.2 s | 2.2 s | cap max_tokens |
| **End-to-end** | **~1.6 s** | **≤ 2.5 s** | meets SLA with ~10% headroom |

Tail control: hedge retrieval reads (send to replica at p90 timer); per-tenant concurrency caps so
one tenant's burst queues their own requests, not the region's; strict timeout per stage with the
degradation lever attached to each.

### Evaluation

Per-tenant quality floors, not one global average — a global metric hides one tenant's broken corpus.
Nightly: canary query set per tier (synthetic + mined) through the full stack, tracking retrieval
recall, judge-scored faithfulness, and end-to-end latency; alert on per-tenant deltas. The semantic
cache gets its own eval: sampled cache hits re-answered fresh and compared — cache-staleness or
false-hit rate above ~1% tightens the similarity threshold automatically. Online: thumbs ratio,
$/query per tenant (both a COGS metric and an anomaly signal), deflection into support for the
product's own docs.

### Operations — degradation ladder

Explicit, ordered, and rehearsed; each step trades quality for staying up:

1. Shed reranking (answer quality dips slightly; saves ~100 ms and rerank fleet capacity).
2. Route all traffic to the small model (quality dips, cost and TTFT improve; survives mid-tier
   provider incident).
3. Serve L1/L2 cache with relaxed similarity threshold + "may be outdated" flag.
4. Retrieval-only mode: return top passages with citations, no generation (survives total LLM
   provider outage — the product degrades to good search, not to a 503).
5. Admission control rejects batch/free-tier first; paid interactive traffic last.

Provider strategy: two LLM providers behind a gateway with reserved/provisioned throughput on the
primary at this volume; automatic failover drills monthly. Corpus-affecting incidents (bad chunker
deploy) recover from the document store via shard-scoped reindex, blue/green.

## Deep-dive traps

1. **"Prove tenant A can never see tenant B's data."** Layers: JWT-derived tenant_id injected by
   middleware (never client-supplied), repository layer that cannot express an unfiltered query,
   tenant-scoped cache namespaces (the classic leak is the cache, not the DB — an unscoped semantic
   cache serves tenant A's answer to tenant B's similar question), integration tests that adversarially
   query cross-tenant, and a periodic auditor job sampling stored vectors' payloads against ownership
   records. Name the cache leak unprompted; it's the one they're fishing for.
2. **"Your p95 is 2.5 s but p99 is 9 s. Walk me through fixing the tail."** Decompose by stage from
   traces: usual culprits are (a) generation-length outliers — cap max_tokens, stream, and measure
   TTFT separately from completion; (b) ANN searches on the biggest shared shard — promote the whale
   causing it to a dedicated shard; (c) cold cache after deploys — warm L1 from the top-1k queries per
   tenant; (d) provider TTFT spikes — hedge to the secondary at a p95-based timer for high-tier tenants.
3. **"A tenant uploads 5M documents at 9 am. What breaks?"** Without design: the shared ingest queue
   backs up and every tenant misses the 5-min freshness SLA. With it: per-tenant fair queuing caps
   their share, autoscaled workers absorb what fairness allows, the tenant gets an async bulk-import
   path with progress reporting instead of the interactive pipeline, and their promotion to a
   dedicated shard is triggered before the index bloats shared-tier search latency.
4. **"Why is your semantic cache per-tenant? You'd get a much higher hit rate globally."** Because a
   0.97-similar query from another tenant must be answered from *that tenant's* corpus — a global
   answer cache is both a data leak and a correctness bug (same question, different tenant docs,
   different correct answer). Global caching is only legitimate for tenant-agnostic artifacts (query
   embeddings of common phrasings). Showing you saw the trap beats the hit rate.
5. **"Where does the money actually go, and what's your first cost lever?"** ~10:1 LLM API vs.
   infra. First lever: prompt-prefix caching (near-free, mechanical, up to ~90% off repeated input
   tokens). Second: small-model routing for the easy 60%. Third: response caches. Only then
   infra tuning — quantization and shard right-sizing are real but an order of magnitude smaller.

## Go deeper

- [Multitenancy — Qdrant docs](https://qdrant.tech/documentation/guides/multiple-partitions/) —
  partition-by-payload vs. tiered shard isolation and tenant promotion; the vendor-documented version
  of this design's isolation tiers.
- [Prompt caching — Claude Docs](https://platform.claude.com/docs/en/docs/build-with-claude/prompt-caching) —
  mechanics of the biggest cost lever: prefix rules, TTLs, cache-hit pricing.
- [Building A Generative AI Platform — Chip Huyen](https://huyenchip.com/2024/07/25/genai-platform.html) —
  the cache hierarchy, router, and gateway layers in full-platform context.
- [Your AI Product Needs Evals — Hamel Husain](https://hamel.dev/blog/posts/evals/) — building the
  eval process that per-tenant quality floors depend on.
- [A Survey of Techniques for Maximizing LLM Performance — OpenAI](https://www.youtube.com/watch?v=ahnGLM-RC1Y) —
  the optimization decision framework behind the model-routing and quality levers here.
