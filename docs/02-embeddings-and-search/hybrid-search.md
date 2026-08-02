# Hybrid Search

> BM25 + dense retrieval, reciprocal rank fusion, and when keyword search wins.

!!! info "Prerequisites"

    - [Embeddings](embeddings.md) — what dense retrieval is matching on.
    - [ANN indexes](ann-indexes.md) — how the vector arm stays fast at corpus scale.
    - [Similarity metrics](similarity-metrics.md) — why raw dense scores cannot be averaged with BM25 naively.

## The intuition

Two librarians share the same warehouse.

The first is a **linguist**: she finds documents about the same *idea* even when the words differ — "reset my password" lands on "credential recovery procedure." She is weak on serial numbers.

The second is a **filing clerk**: he matches exact tokens with ruthless statistical weights. SKUs, error codes, and legal citations are his superpower. He is blind to synonyms.

**Hybrid search** runs both in parallel and merges their ranked lists. Documents both like rise; documents only one finds still surface. That is the robust default over enterprise corpora — technical docs, tickets, catalogs — where the next query might be a paraphrase *or* an identifier.

!!! tip "Key insight"

    Dense and sparse retrieval fail in **opposite** ways. Fusion is complementary coverage: meaning where keywords miss, exact tokens where embeddings blur — not "two average systems."

## Why it exists

Semantic search alone is not enough for production query streams.

1. **Embeddings compress meaning, not tokens.** Part numbers, error codes, names, and unseen jargon retrieve unreliably in pure vector space.
2. **Keyword search has zero paraphrase understanding.** "My payment went through twice" misses "duplicate charge refund policy" when tokens barely overlap.
3. **Raw scores live on incomparable scales.** BM25 is unbounded; cosine is bounded. Naive averages drift when models change.
4. **User queries mix both modes.** You do not choose whether the next request is semantic or lexical.

**Dense only** misses identifiers. **BM25 only** misses paraphrase. **Naive score blending** breaks when re-embedding shifts distributions. **Reciprocal Rank Fusion (RRF)** merges ranked lists using ranks alone — no score calibration required.

## The core idea

**Hybrid search** runs dense (embedding) and sparse (keyword) retrieval in parallel, then fuses the two ranked lists. Dense matches *meaning* but is unreliable on exact tokens. Sparse — in practice **BM25**, the ranking function behind Elasticsearch and most search engines — matches exact terms with statistical weighting, is cheap and explainable, and needs no training, but has no synonym understanding.

The usual merge is **RRF**: each document scores `Σ 1/(k + rank)` across the lists it appears in (k ≈ 60 by convention). RRF uses only *ranks*, never raw scores, so BM25 and cosine never need a common scale. Dual-list hits float up; single-arm hits still surface.

## How it actually works

```mermaid
flowchart TD
    Q["user query"] --> P["parallel retrieve"]
    P --> BM["BM25 arm<br/>inverted index top-k"]
    P --> VE["dense arm<br/>embed + ANN top-k"]
    BM --> FUSE["fuse<br/>RRF or score blend"]
    VE --> FUSE
    FUSE --> RR["optional reranker<br/>cross-encoder"]
    RR --> OUT["top-n chunks<br/>to LLM context"]
    BM --> BAD1["analyzer splits IDs"]
    BAD1 --> DEAD["BM25 arm silent fail"]
    VE --> BAD2["misses exact SKU"]
    FUSE --> OK["consensus rises<br/>single-arm hits kept"]

    classDef primary fill:#C9CFF5,stroke:#3644B0,color:#22242E,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px
    class P,FUSE,OUT primary
    class Q,BM,VE,RR,OK support
    class BAD1,DEAD,BAD2 danger
```

**BM25 at survival depth.** For query q and document d:

```
score(q, d) = Σ over terms t in q:  IDF(t) · ( tf(t,d) · (k1 + 1) ) / ( tf(t,d) + k1 · (1 − b + b · |d|/avgdl) )
```

`IDF(t)` is why an exact SKU is retrieval gold: rare terms weigh more (`ln( (N − df(t) + 0.5) / (df(t) + 0.5) + 1 )` is the usual form).

**`k1`** (default ~1.2) is **term-frequency saturation** — the 2nd occurrence adds a lot, the 20th almost nothing. That is BM25's main upgrade over raw TF-IDF, which grows linearly and lets keyword-stuffed documents win. **`b`** (default 0.75) is **length normalization** relative to the corpus average (b=1 full, b=0 none).

Scoring runs over an **inverted index** (term → posting list). Analyzers decide what counts as a term — misconfigured ones (splitting `ERR-1042`) are a classic silent failure.

!!! tip "Key insight"

    BM25's power on identifiers is almost entirely **IDF**. If your analyzer chops `ERR-1042` into `err` and `1042`, you destroy the rare token and the arm built for exact match goes blind.

**Reciprocal Rank Fusion:**

```
RRF(d) = Σᵣ 1 / (k + rankᵣ(d))        k = 60 by convention
```

Rank-based means no score normalization. **`k`** damps top ranks: with k=60, rank 1 ≈ 0.0164 and rank 10 ≈ 0.0143 — top positions matter, but no single list dominates. Smaller k is more top-heavy. Missing from a list contributes 0. Moderate rank in *both* lists typically beats rank-1 in only one — the consensus effect. The same formula fuses any number of lists (query rewrites, multi-retriever setups like RAG-Fusion).

**Alternative: weighted score fusion.** Normalize each list, then blend: `score = α·dense + (1−α)·sparse`. Higher **alpha** → more vector weight. Weaviate's modern default is **relativeScoreFusion** (normalize then blend; default since v1.24); **rankedFusion** (RRF-style) remains available — pin `fusionType` across upgrades. Alpha is tunable but drifts after re-embedding; RRF is the safer zero-tuning default without a golden set.

!!! warning "Common misconception"

    "Hybrid means averaging BM25 and cosine scores." That is the fragile path. Prefer RRF unless you maintain a golden set and a normalization scheme for alpha fusion.

**Learned sparse.** Models like **SPLADE** produce sparse term-weight vectors with learned expansion — sparse infra with some semantic reach. Several vector DBs support this as a third arm.

**Pipeline.** Query → [BM25 top-k] ∥ [vector top-k] → fuse → optional [reranker](rerankers.md) → top-n to the LLM. Fetch generously (k=50–100 per arm); fusion and reranking re-sort.

## The flows

| Flow | Sequence | When it applies | What breaks it |
|---|---|---|---|
| **Online hybrid** | parallel BM25 + dense → RRF/alpha → optional rerank → top-n | Default RAG / enterprise search | Arm timeout without degrade; analyzer bugs; k too small for consensus |
| **Identifier-heavy** | BM25 dominates via high-IDF tokens | Error codes, SKUs, ticket IDs, cites | Analyzer tokenization of IDs; pure dense only |
| **Paraphrase-heavy** | Dense finds meaning; fusion still surfaces dense hits | Natural-language how-to questions | Pure BM25 only; alpha over-tuned toward sparse |
| **Degraded single-arm** | one arm fails → return the other | Partial outages | Fail-closed on any arm error |
| **Ingest both indexes** | inverted postings + embed/ANN upsert, same consistency domain when possible | Every corpus update | Vector lag after keyword-visible write; divergent filters |

On [the governed enterprise platform](../index.md#the-running-example), policy and ticket search run hybrid by default — employees paste error strings *and* ask free-form questions. Entitlement filters apply to both arms so fusion never resurfaces unauthorized chunks.

## A worked example

| Doc | Text |
|---|---|
| A | "Credential recovery procedure: verify identity, then reset the password in the IAM console." |
| B | "Error ERR_CONN_RESET 10054 indicates the remote host closed the TCP connection." |
| C | "Duplicate charge refund policy: if a payment posts twice, file form FIN-12 within 30 days." |

**Paraphrase** (`"how do I reset my password?"`): BM25 is weak if tokens barely overlap; dense ranks A first; RRF keeps A on top.

**Identifier** (`"ERR_CONN_RESET 10054"`): BM25 ranks B first (rare tokens, huge IDF); dense may return network-ish docs without guaranteeing B; RRF puts B on top via BM25.

**Numeric RRF (k=60),** BM25 rank 1 + dense rank 5: `1/61 + 1/65 ≈ 0.0318` vs ≈ 0.0164 for a single-list rank-1 — consensus beats a lonely champion. Fetch k=50 per arm, fuse, optionally rerank → keep ~5 for the LLM.

!!! warning "What each omission looks like in production"

    - **Dense only** → exact runbook for `ERR_CONN_RESET 10054` missing or buried.
    - **BM25 only** → "my payment went through twice" never finds the duplicate-charge policy.
    - **Analyzer splits IDs** → BM25 arm dead; hybrid looks like dense-only.
    - **Unnormalized score averaging** → re-embed shifts dense ranges; alpha fusion silently reweights.
    - **k=5 per arm before fusion** → no room for consensus.
    - **Fail-closed on BM25 timeout** → unnecessary outage; degrade to dense.

## Production concerns

You usually need **two index infrastructures** (inverted + vector) unless the store does both natively — Elasticsearch/OpenSearch, Weaviate, Qdrant, or Postgres FTS + pgvector. Native beats stitching: one consistency domain, one filter model, in-engine fusion. See [vector databases](../03-vector-databases/landscape.md).

**Latency** ≈ `max(arms) + fusion`. Fusion is trivial; run arms in parallel and budget the [reranker](rerankers.md) separately ([latency](../07-production/latency.md)). **Tuning** alpha or RRF's k matters less than analyzer correctness and candidate depth — measure recall@k *per query type* on a golden set ([RAG evaluation](../04-rag/rag-evaluation.md)).

Failure modes that bite: analyzers that tokenize IDs away; score fusion that drifts after re-embedding (RRF is immune); one arm timing out with no degrade path ([reliability](../07-production/reliability.md)). **Freshness is asymmetric**: inverted indexes update near-instantly; the vector arm waits on embedding and ANN upsert, so new docs may be keyword-findable first ([production RAG](../04-rag/production-rag.md)).

**When to skip hybrid:** homogeneous conversational prose (dense often suffices) or pure ID lookup (keyword alone). Hybrid costs little, so most teams default to it.

## Common drill-downs

**What do k1 and b do?**
k1: term-frequency saturation (0 = binary presence; higher keeps rewarding repetition). b: length normalization (0 = ignore length; 1 = full |d|/avgdl). Defaults 1.2 / 0.75 are robust.

**What does k=60 control in RRF?**
Positional weight flatness. Small k → rank 1 dominates; k=60 compresses the gap so multi-list agreement outweighs a single top hit.

**RRF vs alpha fusion — when each?**
RRF for zero-tuning robustness. Alpha / relative-score fusion when you need explicit semantic vs lexical bias and can re-tune after embedding changes. Pin the vendor fusion algorithm across upgrades.

**Hybrid + reranker?**
Hybrid maximizes *recall* into the pool; the cross-encoder supplies *precision*. After a reranker, fusion order matters less than whether the right doc entered the top 50–100.

## Test yourself

??? question "Hybrid is enabled but identifier queries still fail. Dense logs look healthy. Where do you look first?"

    The BM25 analyzer. If `ERR-1042` is split into `err` and `1042`, IDF on the true token never fires. Check index and query analyzers match, inspect the inverted index for the raw token, and run BM25-only.

??? question "You switch from RRF to alpha score fusion, then re-embed with a stronger model. Relevance drifts. Why might RRF have been safer?"

    Alpha fusion depends on **score scales**. A new embedding model changes cosine/IP distributions; without re-tuning, the blend silently reweights dense vs sparse. RRF uses only ranks, so re-embedding reorders lists without rescaling two numeric schemes.

??? question "With k=60 RRF, can a document at ranks 4 and 6 beat a single-list rank-1?"

    Often yes. Single-list rank-1 ≈ 0.0164; dual ranks 4 and 6 ≈ 0.0308 — roughly **double**. That consensus effect is the point when both arms are competent; if one arm is garbage, fix the arm.

??? question "Should every query class use the same candidate depth k per arm?"

    Start equal (50–100), then measure **recall@k by query type**. Identifiers may saturate BM25 at small k; paraphrases may need deeper dense k. Avoid tiny k before fusion.

??? question "A new doc is keyword-searchable within seconds but not by meaning for a minute. Bug?"

    Usually **freshness asymmetry**: inverted indexes update quickly; the vector arm waits on embedding and ANN upsert. Acceptable if SLAs acknowledge it; otherwise prioritize embed for hot docs or gate semantic-only features until both arms acknowledge the write.

## Go deeper

- [Reciprocal Rank Fusion — Cormack, Clarke & Büttcher (SIGIR 2009)](http://cormack.uwaterloo.ca/cormacksigir09-rrf.pdf) — original RRF paper; two pages.
- [Practical BM25 — Part 2 — Elastic](https://www.elastic.co/blog/practical-bm25-part-2-the-bm25-algorithm-and-its-variables) — hands-on k1 and b.
- [Hybrid search (concepts) — Weaviate docs](https://docs.weaviate.io/weaviate/concepts/search/hybrid-search) — rankedFusion vs relativeScoreFusion and alpha.
- [Weaviate fusion algorithms](https://weaviate.io/blog/hybrid-search-fusion-algorithms) — why relativeScoreFusion became default in v1.24.
- [Hybrid search demo — Qdrant](https://qdrant.tech/course/essentials/day-3/hybrid-search-demo/) — dense + sparse prefetch with RRF/DBSF.

## Where this connects

- [Rerankers](rerankers.md) — hybrid maximizes recall into the pool; the cross-encoder maximizes precision on that pool.
- [Retrieval patterns](../04-rag/retrieval-patterns.md) — multi-query and HyDE add more lists; RRF fuses them the same way.
- [The RAG pipeline](../04-rag/rag-pipeline.md) — hybrid sits in the online retrieve stage of the full ingest/query loop.
- [Filtering and metadata](../03-vector-databases/filtering-and-metadata.md) — both arms must honor the same entitlement filters or fusion leaks.
