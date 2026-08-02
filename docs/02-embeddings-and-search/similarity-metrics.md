# Similarity Metrics

> Cosine vs dot product vs euclidean; normalization; when the choice matters.

!!! info "Prerequisites"

    - [Embeddings](embeddings.md) — what the vectors are and why models often L2-normalize them.
    - [How LLMs Work](../01-llm-fundamentals/how-llms-work.md) — enough geometry of high-dimensional spaces to follow ranking arguments.

## The intuition

You have two points on a map. "How similar are they?" can mean three different things.

**Cosine** asks whether they point the same way — length does not count. **Dot product** asks whether they are aligned *and* large — direction and length both score. **Euclidean (L2) distance** asks how far apart the points sit as locations.

Most text search cares about direction: a short query and a long paragraph on the same topic should match, so cosine (or its unit-vector shortcut) is the default. Dot product keeps magnitude as signal — recommenders often prefer it. Euclidean fits clustering and many image or scientific features. The load-bearing fact: **if every vector has length 1, all three order neighbors the same way** — so stacks often "choose cosine" and implement it as normalized dot product.

!!! tip "Key insight"

    Metric choice is a **geometry contract with the embedding model**, not a free performance knob. Match the metric the model was trained with. Take the free dot-product shortcut only when vectors are truly unit-normalized.

## Why it exists

Once text is a vector, you still need a rule that turns two vectors into a ranking. Without it, "nearest neighbor" is undefined.

That rule is sticky. [ANN indexes](ann-indexes.md) bake a metric into graph edges and clusters — build with L2 and query with unnormalized inner product, and you walk the wrong neighborhood. Magnitude may be noise (document length) or signal (popularity). APIs disagree on polarity: similarity (higher better) vs distance (lower better), so thresholds invert if you mix them. Training shapes the space for one objective; a cosine-trained model is not guaranteed under another geometry.

"Use the DB default" works until the first model card that says inner product, the first recommender that needs **MIPS** (maximum inner product search), or the first absolute threshold calibrated under another range.

## The core idea

Three metrics cover almost all vector search.

**Dot product** (`a·b = Σ aᵢbᵢ`) is alignment scaled by both magnitudes — range unbounded. **Cosine similarity** (`a·b / (‖a‖‖b‖)`) divides those magnitudes out: direction only, range −1 to 1. **Euclidean (L2) distance** (`‖a−b‖`) is straight-line distance between the points.

On unit-normalized vectors they are equivalent *for ranking*. If ‖a‖ = ‖b‖ = 1, cosine equals the dot product, and squared L2 is `2 − 2·cos(a,b)` — a monotonic map, so nearest-neighbor order is identical. Many APIs (including OpenAI's) return unit vectors, so the "choice" is often a no-op and pure inner product wins: no norms per comparison, clean SIMD. When it *does* matter: use the metric the **model was trained with**, and keep unnormalized **dot product** when magnitude is product signal — cosine deliberately discards it.

## How it actually works

From raw embedding to ranked neighbors, the path branches on normalization:

```mermaid
flowchart TD
    EMB["embedding model<br/>raw vector"] --> CHK{"unit<br/>normalized?"}
    CHK -->|"yes — many text APIs"| UNIT["‖v‖ = 1"]
    CHK -->|"no — some recsys / custom"| RAW["magnitude kept"]
    UNIT --> EQ["cosine ≡ dot<br/>L2² = 2 − 2·dot<br/>same ranking"]
    RAW --> COS["cosine<br/>direction only"]
    RAW --> DOT["dot product<br/>MIPS / popularity"]
    RAW --> L2["euclidean<br/>point distance"]
    EQ --> IDX[("ANN index<br/>metric fixed at build")]
    COS --> IDX
    DOT --> IDX
    L2 --> IDX
    IDX --> RANK["top-k neighbors"]
    RANK --> THR{"absolute score<br/>threshold?"}
    THR -->|"dangerous across models"| RISK["calibrate or avoid"]
    THR -->|"prefer reranker"| OK["rank-based keep"]

    classDef primary fill:#C9CFF5,stroke:#3644B0,color:#22242E,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px
    class UNIT,EQ,RANK primary
    class EMB,CHK,RAW,COS,DOT,L2,THR,OK support
    class IDX store
    class RISK danger
```

**Cost almost never justifies a switch** — all three are O(d) with SIMD. Cosine costs more only when the store divides by norms every comparison, so "cosine" collections often normalize once at write/query and run pure inner product forever. Unnormalized writes into such a collection corrupt rankings with no error.

Cosine asks direction only — good for text. Dot product also rewards magnitude, so high-norm items become hubs: often a feature in recommenders, where item norm tracks popularity and scores are user·item products (**MIPS**). Euclidean is point distance — natural for k-means, image descriptors, absolute measurements.

**Distance vs similarity.** Stores report similarity (higher = closer) or distance (lower = closer). Weaviate's cosine *distance* is `1 − cosine similarity` (range 0–2); cosine mode normalizes then uses dot product. FAISS `METRIC_INNER_PRODUCT` returns similarities; `METRIC_L2` returns *squared* distances (sqrt skipped — ranking unchanged). Pin polarity and range before thresholds.

**Indexes bake the metric.** HNSW and IVF encode one neighborhood structure — you cannot build with L2 and query with unnormalized IP. Pure MIPS is not a proper metric (no triangle inequality), so libraries offer specialized MIPS modes or reduce it to cosine/L2 via normalization or an extra dimension.

!!! warning "Common misconception"

    Switching the index metric "because L2 is faster" is almost never free. The real cost is **mismatch with training and with absolute thresholds**. On normalized data, rankings may look unchanged while every score-based rule quietly breaks on polarity or scale.

## The flows

| Flow | Sequence | When | What breaks it |
|---|---|---|---|
| **Normalized text retrieval** | embed → normalize if needed → index cosine/IP → same metric at query | Default RAG / semantic search | Unnormalized writes; false unit-norm assumption |
| **Cosine-as-dot** | normalize at ingest + query → search with inner product | High-QPS text, unit vectors guaranteed | Matryoshka truncate without re-norm; query skips norm |
| **MIPS recommender** | keep magnitudes → max inner product | Norm ≈ popularity/confidence | Forcing cosine; index without MIPS |
| **Score threshold** | top-k → absolute cutoff | "Only answer if confident" | Cross-model thresholds; distance/similarity mix-ups |

On [the governed enterprise platform](../index.md#the-running-example), policy RAG uses unit-normalized vectors and cosine-equivalent IP; absolute cosine cutoffs lose to a [reranker](rerankers.md) when precision matters. A "similar tickets" feature that encodes volume stays on dot product on purpose.

## A worked example

Three 2-D toy vectors (same algebra at 1536-d). Query **q** = (0.6, 0.8), norm 1 — "international travel pre-approval." **d₁** = (0.6, 0.8), norm 1 — right chunk. **d₂** = (1.2, 1.6), norm 2 — same direction, **double magnitude**. **d₃** = (0.8, −0.6), norm 1 — wrong topic.

| Pair | Dot | Cosine | L2 |
|---|---|---|---|
| q · d₁ | 1.0 | 1.0 | 0 |
| q · d₂ | 2.0 | 1.0 | 1.0 |
| q · d₃ | 0.0 | 0.0 | √2 ≈ 1.41 |

Under cosine, d₁ and d₂ tie, then d₃. Under dot product, hub d₂ wins, then d₁, then d₃. Normalize d₂ to (0.6, 0.8) and all three metrics agree again.

In production shape: an OpenAI-style API returns unit vectors; the index is labeled cosine but stores IP after normalize-on-write. Real top hits might show cosine 0.78, 0.74, 0.71 — **not** transferable as thresholds to a model whose scores all sit above 0.85.

!!! warning "What each omission looks like in production"

    - **Cosine-trained model, unnormalized L2 index** → wrong neighborhoods; recall drops with no hard error.
    - **Assume API normalization when the model does not** → IP ≠ cosine; long vectors dominate.
    - **Matryoshka truncate without re-normalize** → unit-sphere identities fail; IP ranking drifts.
    - **Threshold `score > 0.8` from a blog** → one model returns everything, another nothing.
    - **Cosine → L2 on normalized data, keep similarity thresholds** → ranking OK; absolute-score branches wrong polarity/scale.

## Production concerns

Model–metric mismatch is a silent quality bug: results still return, they are just worse. Read the model card, match the index, and treat metric as part of the embedding version. Normalize once, in the right place: stores that implement cosine as IP need unit vectors at write; *assuming* missing normalization corrupts rankings, while double-normalizing a unit vector is harmless. Truncating [Matryoshka](embeddings.md) embeddings destroys unit norm — re-L2-normalize after.

Score thresholds are model- and metric-specific (many models never score below ~0.6 for any pair). Calibrate per model and corpus, or skip absolute bi-encoder cutoffs and use a [reranker](rerankers.md). Metric math is a rounding error next to index and embedding cost — choose for correctness ([latency](../07-production/latency.md)). Watch **hubness** under unnormalized IP: a few high-norm vectors dominate top-k. Entitlement filters on [the platform](../index.md#the-running-example) change the candidate set — raw cosine is not calibrated confidence across ACL slices. See [filtering and metadata](../03-vector-databases/filtering-and-metadata.md).

## Common drill-downs

**Is cosine 0.75 "good"?**
Unanswerable without the model and corpus. Many models compress all pairs into a narrow high band. Thresholds need held-out calibration per model, or a second-stage score.

**When would you deliberately keep magnitude?**
When it encodes popularity, confidence, or another product signal — recommender matrix factorization is MIPS. Also when the model card specifies inner-product training with unconstrained norms.

**Teammate switched cosine → L2 and nothing broke — safe?**
On unit vectors, rankings are identical (`L2² = 2 − 2cos`), so top-k is unchanged. Absolute thresholds and "similarity" semantics become wrong (distance, lower-is-better). Safe for ranking only.

## Test yourself

??? question "You configure a collection as cosine. The API returns unnormalized vectors. You never normalize on write. What ranking do users actually get?"

    Whatever the DB implements for "cosine" when it *assumes* unit vectors — commonly plain IP over raw vectors, **not** cosine. High-magnitude docs dominate (hubness). Fix: normalize at write and query, or use true cosine that divides by norms every time.

??? question "Why is pure MIPS not a metric, and why does that matter for graph indexes?"

    A metric needs non-negativity, identity, symmetry, and triangle inequality. Unnormalized inner product can violate the assumptions HNSW greedy routing relies on. Libraries offer specialized MIPS modes or reduce MIPS to cosine/L2 via normalization or an extra-dimension transform.

??? question "After truncating text-embedding-3-large from 3072 to 256 dims, top-k looks slightly off vs full vectors even though the model card allows truncation. Name two distinct causes."

    (1) Information loss from truncation — expected. (2) **Unit norm is destroyed by truncation** — IP-as-cosine without re-normalizing the 256-d prefix skews ranking for a second, unnecessary reason. Always re-L2-normalize after MRL truncation.

??? question "Weaviate returns cosine *distance* 0.15. A dashboard alerts when 'similarity < 0.8'. Is this hit good or bad under that rule?"

    Distance 0.15 means similarity ≈ 1 − 0.15 = 0.85 (common `1 − cos` definition, range 0–2). Under a similarity rule of 0.8, this hit **passes**. Mixing distance and similarity is the bug class — pin polarity in observability.

??? question "When would you keep absolute score thresholds instead of 'always top-k + rerank'?"

    When you need an explicit abstain path and have calibrated a threshold **per model, per corpus, on held-out queries**. Prefer [cross-encoder](rerankers.md) scores over raw bi-encoder cosine. On multi-tenant RAG with entitlement filters, top-k + rerank + "answer only from context" usually beats a global cosine gate.

## Go deeper

- [Vector Similarity Explained — Pinecone](https://www.pinecone.io/learn/vector-similarity/) — three metrics and the "match training" rule of thumb.
- [Distance metrics — Weaviate docs](https://docs.weaviate.io/weaviate/config-refs/distances) — cosine/dot/L2 ranges and normalize-then-dot cosine.
- [MetricType and distances — FAISS wiki](https://github.com/facebookresearch/faiss/wiki/MetricType-and-distances) — squared L2 vs inner product conventions.
- [Cosine Similarity, Clearly Explained!!! — StatQuest](https://www.youtube.com/watch?v=e9U0QAFbfLI) — short geometry walkthrough.

## Where this connects

- [Embeddings](embeddings.md) — unit-length vectors and Matryoshka truncation.
- [ANN indexes](ann-indexes.md) — index built for one metric; recall assumes that geometry.
- [Embeddings beyond RAG](embeddings-beyond-rag.md) — recommenders often want dot product for popularity-in-norm.
- [Rerankers](rerankers.md) — rescore pairs when bi-encoder scores are untrustworthy.
