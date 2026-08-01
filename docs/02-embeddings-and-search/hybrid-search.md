# Hybrid Search

> BM25 + dense retrieval, reciprocal rank fusion, and when keyword search wins.

!!! info "Prerequisites"

    - [Embeddings](embeddings.md) — what dense retrieval is matching on.
    - [ANN indexes](ann-indexes.md) — how the vector arm stays fast at corpus scale.
    - [Similarity metrics](similarity-metrics.md) — why raw dense scores cannot be averaged with BM25 naively.

## The intuition

Two librarians share the same warehouse.

The first is a **linguist**: she finds documents about the same *idea* even when the words differ — "reset my password" lands on "credential recovery procedure." She is weak when you hand her a serial number.

The second is a **filing clerk**: he matches exact tokens with ruthless statistical weights. SKUs, error codes, and legal citations are his superpower. He is blind to synonyms.

**Hybrid search** runs both in parallel and merges their ranked lists. Documents both like rise to the top; documents only one finds still surface. That is why hybrid is the robust default over real enterprise corpora — technical docs, tickets, catalogs — where the next query might be a paraphrase *or* an identifier.

!!! tip "Key insight"

    Dense and sparse retrieval fail in **opposite** ways. Fusion is not "two average systems." It is complementary coverage: meaning where keywords miss, exact tokens where embeddings blur.

## Why it exists

Semantic search alone is not enough for production query streams.

Hard constraints:

1. **Embeddings compress meaning, not tokens.** Part numbers, error codes, people's names, section cites, and fresh jargon the model never saw retrieve unreliably in pure vector space.
2. **Keyword search has zero paraphrase understanding.** "My payment went through twice" will not match "duplicate charge refund policy" if the tokens barely overlap.
3. **Raw scores live on incomparable scales.** BM25 is unbounded; cosine is bounded. You cannot average them without normalization games that drift when models change.
4. **User queries mix both modes.** You do not get to choose whether the next request is semantic or lexical.

Alternatives lose. **Dense only** misses identifiers. **BM25 only** misses paraphrase. **Learned score blending without care** breaks when re-embedding shifts score distributions. **Reciprocal Rank Fusion (RRF)** exists specifically to merge heterogeneous ranked lists using ranks alone — no score calibration required.

## The core idea

Dense (embedding) retrieval and sparse (keyword) retrieval fail in opposite ways, so production search runs both and fuses the results. Dense retrieval matches *meaning* — "how do I reset my password" finds "credential recovery procedure" — but is unreliable on exact tokens: part numbers, error codes, people's names, legal citations, fresh jargon the embedding model never saw. Sparse retrieval — in practice **BM25**, the 30-year-old ranking function behind Elasticsearch and most search engines — matches exact terms with strong statistical weighting, is cheap, explainable, and needs no training, but has zero understanding of synonyms or paraphrase.

Hybrid search runs both queries in parallel against the same corpus and merges the two ranked lists, most commonly with **Reciprocal Rank Fusion (RRF)**: each document scores `Σ 1/(k + rank)` across the lists it appears in (k ≈ 60). RRF uses only *ranks*, never raw scores — which sidesteps the fact that BM25 scores and cosine similarities live on incomparable scales. Documents ranked well by both systems float to the top; documents found by only one still surface.

The practical payoff: hybrid is the robust default for RAG over real-world corpora — technical docs, support tickets, product catalogs — because user queries mix semantic questions with exact identifiers, and you don't get to choose which arrives next.

## How it actually works

End-to-end hybrid path from query to fused candidates:

```mermaid
flowchart TD
    Q["user query"] --> P["parallel retrieve"]
    P --> BM["BM25 arm<br/>inverted index top-k"]
    P --> VE["dense arm<br/>embed + ANN top-k"]
    BM --> FUSE["fuse<br/>RRF or alpha blend"]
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

- `IDF(t) = ln( (N − df(t) + 0.5) / (df(t) + 0.5) + 1 )` — rare terms weigh more; a term in every document is worth ~nothing. This is why an exact SKU is retrieval gold to BM25: near-maximal IDF.
- `tf` with `k1` (default ~1.2): **term-frequency saturation** — the 2nd occurrence of a term adds a lot, the 20th adds almost nothing. Higher k1 → slower saturation. This is BM25's main upgrade over raw TF-IDF, which grows linearly and lets keyword-stuffed documents win.
- `b` (default 0.75): **length normalization** — divides TF's effect by how long the document is relative to the corpus average. b=1: full normalization; b=0: none. Prevents long documents winning just by containing more words.

Served from an **inverted index** (term → posting list of documents), so scoring touches only documents containing query terms — sub-millisecond at scale. Tokenization/stemming/analyzers decide what counts as "a term," and misconfigured analyzers (e.g. splitting `ERR-1042`) are a classic silent failure.

!!! tip "Key insight"

    BM25's power on identifiers is almost entirely **IDF**. A token that appears in one document out of millions is pure gold. If your analyzer chops `ERR-1042` into `err`, `1042`, you destroy the rare token and the arm that exists for exact match goes blind.

**Reciprocal Rank Fusion.** Given result lists R₁…Rₙ:

```
RRF(d) = Σᵣ 1 / (k + rankᵣ(d))        k = 60 by convention
```

- Rank-based → no score normalization needed; robust to scale mismatch between BM25 and vector scores.
- `k` damps the top ranks: with k=60, rank 1 contributes 1/61 ≈ 0.0164, rank 10 → 1/70 ≈ 0.0143 — top positions matter but no single list dominates. Smaller k → top-heavy fusion.
- Missing from a list = contributes 0. Appearing at moderate rank in *both* lists typically beats rank-1 in only one — the consensus effect that makes RRF work.
- Generalizes to n lists: multiple query rewrites, multiple retrievers (this is also the fusion step in RAG-Fusion).

**Alternative: weighted score fusion.** Normalize each list's scores (min-max or z-score), then blend: `score = α·dense + (1−α)·sparse`. Weaviate exposes exactly this `alpha` (1 = pure vector, 0 = pure BM25, default 0.75, with relativeScoreFusion as the modern default algorithm). More tunable than RRF — you can bias toward semantic or lexical per use case — but sensitive to score-distribution drift; RRF is the safer zero-tuning default.

!!! warning "Common misconception"

    "Hybrid means averaging BM25 and cosine scores." That is the fragile path. Prefer RRF (ranks only) unless you have a golden set and a maintained normalization scheme for alpha fusion.

**Learned sparse (worth naming).** Models like SPLADE produce sparse term-weight vectors with learned expansion (adds related terms it didn't see) — sparse infra with some semantic reach; supported natively by several vector DBs as a third retrieval arm.

**Pipeline shape**: query → [BM25 top-k] ∥ [vector top-k] → fuse (RRF/alpha) → optional [reranker](rerankers.md) → top-n to the LLM. Fetch generously (k=50–100 per arm) since fusion + reranking will re-sort.

## The flows

| Flow | Sequence | When it applies | What breaks it |
|---|---|---|---|
| **Online hybrid query** | query → parallel BM25 + dense top-k → RRF/alpha fuse → optional rerank → top-n | Default RAG / enterprise search | One arm times out without degrade; analyzer bugs; k too small so fusion has nothing to merge |
| **Identifier-heavy query** | BM25 dominates via high-IDF exact tokens; dense may still add near-paraphrases | Error codes, SKUs, ticket IDs, statute cites | Analyzer tokenization of IDs; pure dense path only |
| **Paraphrase-heavy query** | Dense finds meaning; BM25 may return little; fusion still surfaces dense hits | Natural-language how-to questions | Pure BM25 path only; over-tuned alpha toward sparse |
| **Degraded single-arm** | timeout/error on one arm → return the other arm's ranking | Partial outages | Fail-closed on any arm error; no circuit breaker |
| **Ingest both indexes** | chunk → write inverted postings + embed/ANN upsert in one consistency domain when possible | Every corpus update | Vector lag after keyword-visible write; dual systems with divergent filters |

On [the governed enterprise platform](../index.md#the-running-example), policy and ticket search run hybrid by default: employees paste error strings *and* ask free-form questions. Entitlement filters apply to both arms so fusion never resurfaces unauthorized chunks.

## A worked example

Corpus snippets (simplified):

| Doc | Text |
|---|---|
| A | "Credential recovery procedure: verify identity, then reset the password in the IAM console." |
| B | "Error ERR_CONN_RESET 10054 indicates the remote host closed the TCP connection." |
| C | "Duplicate charge refund policy: if a payment posts twice, file form FIN-12 within 30 days." |

**Query 1 — paraphrase:** `"how do I reset my password?"`

| Arm | Ranking (illustrative) |
|---|---|
| BM25 | weak matches (shared words like "reset" if present); may miss A if tokens differ |
| Dense | A first (same meaning) |
| RRF | A on top; others lower |

**Query 2 — identifier:** `"ERR_CONN_RESET 10054"`

| Arm | Ranking |
|---|---|
| BM25 | B first — rare tokens, huge IDF |
| Dense | may return network-ish docs; B not guaranteed rank-1 |
| RRF | B firmly on top via BM25; dense consensus if present |

**Numeric RRF sketch (k=60)** for a doc at rank 1 in BM25 and rank 5 in dense:

`1/(60+1) + 1/(60+5) = 1/61 + 1/65 ≈ 0.01639 + 0.01538 ≈ 0.0318`

A doc at rank 1 in only one list scores ≈ 0.0164 — consensus beats a single-list champion.

Fetch k=50 per arm, fuse, then rerank top 50 → keep 5 for the LLM (~extra 50–200 ms if a cross-encoder follows).

!!! warning "What each omission looks like in production"

    - **Dense only** → `ERR_CONN_RESET 10054` returns vaguely related networking prose; the exact runbook is missing or buried.
    - **BM25 only** → "my payment went through twice" never finds the duplicate-charge policy.
    - **Analyzer splits `ERR_CONN_RESET`** → BM25 arm dead for the queries it exists for; hybrid looks like dense-only.
    - **Score averaging without normalization** → after a re-embed, dense score ranges shift and alpha fusion silently reweights.
    - **k=5 per arm before fusion** → no room for consensus; RRF cannot promote moderate dual hits.
    - **Fail the whole query when BM25 times out** → unnecessary outage; degrade to dense.

## Common drill-downs

These are the questions a careful engineer asks one level down when designing retrieval.

**Why isn't semantic search alone enough?**
Embeddings compress meaning, not tokens — exact identifiers (SKUs, error codes, names, citations), rare jargon, and out-of-vocabulary terms retrieve unreliably. BM25 nails exactly those via IDF-weighted exact match. Real query streams mix both types.

**Walk me through the BM25 formula.**
Per query term: IDF (rarity) × a TF term that *saturates* — `tf·(k1+1)/(tf + k1·(1−b+b·|d|/avgdl))`. k1 (~1.2) controls how fast repeated occurrences stop adding score; b (~0.75) controls how much long documents are penalized. Sum over query terms.

**What do k1 and b do, concretely?**
k1: term-frequency saturation — 0 makes TF binary (present/absent), higher values keep rewarding repetition longer. b: document-length normalization — 0 ignores length, 1 fully normalizes by |d|/avgdl. Defaults 1.2 / 0.75 are robust; tune only with a relevance test set.

**Write down RRF and explain why it beats score averaging.**
`RRF(d) = Σ 1/(k + rank_r(d))`, k≈60. It's rank-based, so it never compares BM25 scores (unbounded) with cosine scores (bounded) directly — no normalization, no sensitivity to score-distribution drift, and consensus across lists is rewarded naturally.

**What does k=60 actually control in RRF?**
The flatness of positional weight. Small k → rank 1 dominates (1/(1+1)=0.5 vs 1/(1+10)≈0.09); k=60 compresses the gap (0.0164 vs 0.0143) so agreement across retrievers outweighs a single retriever's top hit.

**RRF vs alpha-weighted fusion — when each?**
RRF: zero-tuning, robust, works across any number of heterogeneous lists — the default. Alpha score-fusion: when you need explicit semantic/lexical bias per query class and can maintain score normalization; it's what Weaviate exposes and it edges out RRF when tuned on a golden set.

**Give queries where keyword beats semantic, and the reverse.**
Keyword wins: `ERR_CONN_RESET 10054`, `invoice INV-2024-00317`, `"section 80C"`, a person's name. Semantic wins: "my payment went through twice, how do I get money back" matching a "duplicate charge refund policy" doc sharing almost no tokens.

**How does hybrid search interact with a reranker?**
Hybrid maximizes *recall* into the candidate pool from two complementary retrievers; the cross-encoder reranker then supplies *precision* over that pool. Fusion ordering matters less when a reranker follows — its job is mainly to get the right documents into the top 50–100.

## Production concerns

- **Two index infrastructures** (inverted + vector) unless your store does both natively (Elasticsearch/OpenSearch, Weaviate, Qdrant, pgvector + Postgres FTS). Native beats stitching two systems: one consistency domain, one filter model, in-engine fusion. Landscape: [vector databases](../03-vector-databases/landscape.md).
- **Latency = max(arms) + fusion** (fusion is trivial). BM25 is rarely the bottleneck; run arms in parallel, budget the reranker separately. See [latency](../07-production/latency.md).
- **Tuning**: alpha / k per query class matter less than analyzer correctness and candidate depth. Evaluate on a golden set: hybrid typically buys its biggest wins on identifier-heavy and jargon-heavy queries — measure recall@k per query type, not just in aggregate. See [RAG evaluation](../04-rag/rag-evaluation.md).
- **Failure modes**: analyzer tokenizes IDs/code away (BM25 arm silently dead for exactly the queries it exists for); score fusion drifts when re-embedding shifts score distributions (RRF immune); one arm timing out — degrade to the other arm rather than failing the query. See [reliability](../07-production/reliability.md).
- **Freshness asymmetry**: inverted indexes update near-instantly; vector arms wait on embedding. Newly ingested docs may be keyword-findable before they're semantically findable — usually acceptable, worth knowing. See [production RAG](../04-rag/production-rag.md).
- **When to skip hybrid**: purely conversational queries over homogeneous prose (dense alone often suffices) or pure ID lookup (keyword alone). Hybrid costs little, so most teams default to it and tune weights instead of removing arms.

## Test yourself

??? question "Hybrid is enabled but identifier queries still fail. Dense logs look healthy. Where do you look first?"

    The BM25 analyzer and tokenization path. If `ERR-1042` is lowercased and split into `err` and `1042`, IDF on the true token never fires. Check the same analyzer at index and query time, inspect the inverted index for the raw token, and run BM25-only for that query. Hybrid cannot save an arm that never indexes the terms users type.

??? question "You switch from RRF to alpha=0.75 score fusion. A week later you re-embed the corpus with a stronger model. Relevance on mixed queries drifts. Why might RRF have been safer?"

    Alpha fusion depends on **score scales**. A new embedding model changes cosine/IP distributions; without re-tuning normalization and alpha, the blend silently reweights dense vs sparse. RRF uses only ranks, so re-embedding can change each list's order but does not require rescaling two numeric schemes against each other. Retune alpha on a golden set after any model change — or stay on RRF as the default.

??? question "Rank-1 dense and rank-1 BM25 are different documents. With k=60 RRF, can a document at ranks 4 and 6 beat a single-list rank-1?"

    Often yes — that is the consensus effect. Single-list rank-1 scores 1/61 ≈ 0.0164. Dual ranks 4 and 6 score 1/64 + 1/66 ≈ 0.0156 + 0.0152 ≈ 0.0308, roughly **double**. Fusion is designed so moderate agreement outweighs a lonely champion. That is desirable when both arms are competent; if one arm is garbage, consensus can still over-promote shared false friends — fix the bad arm rather than abandoning fusion.

??? question "Should every query class use the same candidate depth k per arm?"

    Start equal (50–100) for simplicity, then measure **recall@k by query type** on a golden set. Identifier queries may saturate BM25 recall at small k; paraphrase queries may need deeper dense k before a reranker. Avoid tiny k before fusion. After a reranker, fusion order matters less than whether the right doc entered the pool at all.

??? question "On the governed enterprise platform, a new doc is searchable by keyword within seconds but not by meaning for a minute. Is that a bug?"

    Usually **freshness asymmetry**, not a bug: inverted indexes update quickly; the vector arm waits on embedding and ANN upsert. Acceptable if product copy and SLAs acknowledge it; problematic if users only use semantic phrasing for brand-new policies. Mitigations: prioritize embed for hot docs, show "keyword-only until embedding completes," or block semantic-only features until both arms acknowledge the write.

## Go deeper

- [Reciprocal Rank Fusion outperforms Condorcet and individual rank learning methods — Cormack, Clarke & Büttcher (SIGIR 2009)](http://cormack.uwaterloo.ca/cormacksigir09-rrf.pdf) — the original RRF paper; two pages, worth reading.
- [Practical BM25 — Part 2: The BM25 Algorithm and its Variables — Elastic](https://www.elastic.co/blog/practical-bm25-part-2-the-bm25-algorithm-and-its-variables) — the best hands-on explanation of k1 and b, from the people who serve it at scale.
- [Hybrid Search Explained — Weaviate blog](https://weaviate.io/blog/hybrid-search-explained) — dense+sparse fusion and the alpha parameter in a real engine.
- [A no nonsense intro to BM25 — Abhishek Thakur](https://www.youtube.com/watch?v=TW9vHU1GpU4) — applied BM25 walkthrough.
- [What is reciprocal rank fusion? — Abhishek Thakur](https://www.youtube.com/watch?v=2uBcjEecr38) — RRF worked through by hand.

## Where this connects

- [Rerankers](rerankers.md) — hybrid maximizes recall into the pool; the cross-encoder maximizes precision on that pool.
- [Retrieval patterns](../04-rag/retrieval-patterns.md) — multi-query and HyDE add more lists; RRF fuses them the same way.
- [The RAG pipeline](../04-rag/rag-pipeline.md) — hybrid sits in the online retrieve stage of the full ingest/query loop.
- [Filtering and metadata](../03-vector-databases/filtering-and-metadata.md) — both arms must honor the same entitlement filters or fusion leaks.
