# Similarity Metrics

> Cosine vs dot product vs euclidean; normalization; when the choice matters.

!!! info "Prerequisites"

    - [Embeddings](embeddings.md) — what the vectors are and why models often L2-normalize them.
    - [How LLMs Work](../01-llm-fundamentals/how-llms-work.md) — enough geometry of high-dimensional spaces to follow ranking arguments.

## The intuition

You have two points on a map. "How similar are they?" can mean three different things:

1. **Do they point the same way?** (ignore how far each is from the origin) — **cosine**
2. **Are they aligned *and* large?** (direction and length both count) — **dot product**
3. **How far apart are the points as locations?** — **euclidean (L2) distance**

Most text embedding search cares about direction: a short query and a long paragraph about the same topic should match. Cosine is built for that. Dot product is cosine's cheaper cousin once vectors sit on the unit sphere. Euclidean is the natural language of "how far as points," which shows up more in clustering and some image/scientific features.

The load-bearing fact: **if every vector has length 1, all three order neighbors the same way.** That is why so many production stacks "choose cosine" and then implement it as normalized dot product.

!!! tip "Key insight"

    Metric choice is usually a **geometry contract with the embedding model**, not a free performance knob. Match the metric the model was trained with; take the free dot-product shortcut only when vectors are truly unit-normalized.

## Why it exists

Once text is a vector, you still need a rule that turns two vectors into a ranking. Without an explicit metric, "nearest neighbor" is undefined.

Hard constraints that force the choice into the open:

1. **Indexes encode a metric.** [HNSW](ann-indexes.md) edges and IVF clusters assume one neighborhood structure. Build with L2 and query with unnormalized dot product and you are searching the wrong graph.
2. **Magnitude may or may not be signal.** In pure semantic text search you usually want to ignore document length in the vector; in recommenders, item norm often *is* popularity.
3. **Score APIs disagree on polarity.** Some stores return similarity (higher better); others return distance (lower better). Threshold logic written for one convention silently inverts under the other.
4. **Training shaped the space for one objective.** A model optimized under cosine loss was not guaranteed to rank correctly under a different geometry.

Alternatives that skip a careful choice — "just use whatever the DB defaults to" or "always cosine for everything" — work until the first model card that says inner product, the first recommender that needs MIPS, or the first absolute threshold that was calibrated under a different range.

## The core idea

Three metrics cover almost all vector search. **Dot product** (`a·b = Σ aᵢbᵢ`) measures alignment scaled by both vectors' magnitudes. **Cosine similarity** (`a·b / (‖a‖‖b‖)`) is the dot product with magnitude divided out — it compares *direction only*, ranging −1 to 1. **Euclidean (L2) distance** (`‖a−b‖`) is straight-line distance between the points.

The key fact: **on unit-normalized vectors the three are equivalent for ranking.** If ‖a‖ = ‖b‖ = 1, then cosine equals dot product exactly, and squared L2 distance is `2 − 2·cos(a,b)` — a monotonic transformation, so all three return identical nearest-neighbor orderings. Most modern embedding APIs (OpenAI included) return normalized vectors, so in practice the "choice" is often a no-op, and dot product is preferred because it skips computing norms.

When it does matter: use the metric the **embedding model was trained with** — the model's loss shaped the geometry, and querying with a different metric queries a geometry the model never optimized. And when magnitude carries signal — recommendation systems often encode popularity or confidence in vector length — dot product preserves that signal while cosine deliberately discards it.

## How it actually works

How the three metrics relate once vectors leave the embedding model:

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

**Definitions and properties.**

| Metric | Formula | Range | Sensitive to magnitude? | Cost per comparison |
|---|---|---|---|---|
| Dot product | `Σ aᵢbᵢ` | −∞ … ∞ | Yes | d mults + d−1 adds (cheapest) |
| Cosine | `a·b / (‖a‖‖b‖)` | −1 … 1 | No | dot + 2 norms + 1 div |
| Euclidean (L2) | `√Σ(aᵢ−bᵢ)²` | 0 … ∞ | Yes | d subs + d mults + sqrt |

**The normalization identity.** For unit vectors: `‖a−b‖² = ‖a‖² + ‖b‖² − 2a·b = 2 − 2a·b`. Smaller L2 ⇔ larger dot ⇔ larger cosine. This is why vector DBs implement cosine as "normalize at write and query time, then use dot product" — same ranking, cheaper math, and dot product SIMD-vectorizes cleanly.

!!! tip "Key insight"

    "Cosine" in a vector DB is often a **write-time contract**, not a different formula at query time: normalize once, then run pure dot products forever. If you write unnormalized vectors into a "cosine" collection that assumes unit length, you corrupt rankings without throwing an error.

**What each metric "means" geometrically.**
- Cosine asks: do these vectors point the same way? A short and a long vector in the same direction are identical to cosine. Good default for text similarity, where document length shouldn't dominate relevance.
- Dot product asks: aligned *and* large? A high-magnitude vector scores high against many queries — a "hubness" effect. In recommenders this is a feature: item norm learns popularity (matrix factorization scores are literally user·item dot products, i.e. MIPS — maximum inner product search).
- Euclidean asks: how far apart as points? Natural for data where absolute position matters — k-means centroids, image descriptors, scientific measurements.

**Distance vs similarity conventions.** Databases report either similarity (higher = closer) or distance (lower = closer). Weaviate's cosine *distance* is `1 − cosine similarity` (range 0–2); FAISS METRIC_INNER_PRODUCT returns similarities while METRIC_L2 returns squared distances (it skips the sqrt — monotonic, so ranking is unchanged). Know which convention your store uses before writing threshold logic.

**Index interaction.** HNSW and IVF are built *for* a metric — the graph edges / cluster assignments encode that metric's neighborhood structure. You cannot build with L2 and query with dot product. Pure MIPS (unnormalized dot product) is not a proper metric (no triangle inequality), so libraries either use specialized MIPS support or reduce it to cosine/L2 via normalization or an extra-dimension transform.

!!! warning "Common misconception"

    Switching the index metric "because L2 is faster" is almost never a free win. Metric math is O(d) with SIMD for all three; the real cost is **mismatch with training and with absolute thresholds**. If vectors are normalized, rankings may look unchanged while every score-based rule in the application quietly breaks.

## The flows

| Flow | Sequence | When it applies | What breaks it |
|---|---|---|---|
| **Normalized text retrieval** | embed → L2-normalize (if API did not) → index with cosine or IP → query with same metric | Default semantic search / RAG over text | Unnormalized writes; double-assuming normalization that is not there |
| **Cosine-as-dot optimization** | normalize at ingest and query → store/search with inner product | High-QPS text search when unit vectors are guaranteed | Matryoshka truncation without re-normalize; partial pipelines that skip query-side norm |
| **MIPS recommender path** | keep item (and maybe user) magnitudes → max inner product search → rank by score | Content or collaborative recs where norm ≈ popularity/confidence | Forcing cosine and wiping the popularity signal; using a pure metric index without MIPS support |
| **Threshold / filter path** | retrieve top-k → apply absolute score cutoff → keep survivors | "Only answer if confident" product rules | Cross-model thresholds; confusing distance with similarity; uncalibrated 0.8 cutoffs |

On [the governed enterprise platform](../index.md#the-running-example), policy RAG uses unit-normalized vectors and cosine-equivalent IP ranking; absolute cosine cutoffs are avoided in favor of a [reranker](rerankers.md) when precision matters. A separate "similar tickets" feature that encodes volume in the vector would deliberately stay on dot product.

## A worked example

Three 2-D toy vectors (easy to compute by hand; the same algebra holds at 1536-d):

| Vector | Components | L2 norm | Meaning in the story |
|---|---|---|---|
| **q** (query) | (0.6, 0.8) | 1.0 | "international travel pre-approval" |
| **d₁** (right chunk) | (0.6, 0.8) | 1.0 | same direction, unit length |
| **d₂** (popular hub) | (1.2, 1.6) | 2.0 | same direction, **double magnitude** |
| **d₃** (wrong topic) | (0.8, −0.6) | 1.0 | orthogonal-ish direction |

| Pair | Dot | Cosine | L2 distance |
|---|---|---|---|
| q · d₁ | 1.0 | 1.0 | 0 |
| q · d₂ | 2.0 | 1.0 | 1.0 |
| q · d₃ | 0.0 | 0.0 | √2 ≈ 1.41 |

**Ranking under cosine:** d₁ and d₂ tie (both perfect direction), then d₃.  
**Ranking under dot product:** d₂ first (hub wins), then d₁, then d₃.  
**If you L2-normalize d₂ first** to (0.6, 0.8): all three metrics agree again — d₁/d₂ tie, d₃ last.

Now the production-shaped version on the platform: OpenAI-style API returns unit vectors; the index is configured for cosine but stores IP after normalize-on-write. For a real query, top hits might show cosine similarities of 0.78, 0.74, 0.71 — **not** transferable as thresholds to a different model whose scores all sit above 0.85.

!!! warning "What each omission looks like in production"

    - **Model trained with cosine, index set to unnormalized L2 on raw vectors** → neighborhood structure wrong; recall drops without a hard error.
    - **Assume OpenAI-style normalization on a model that does not normalize** → IP ≠ cosine; long vectors dominate.
    - **Truncate Matryoshka dims and skip re-normalize** → "unit sphere" identities fail; IP ranking drifts.
    - **Threshold `score > 0.8` copied from a blog** → one model returns everything, another returns nothing.
    - **Switch metric from cosine to L2 on normalized data and keep similarity thresholds** → ranking may stay OK; every absolute-score branch is now wrong polarity/scale.

## Common drill-downs

These are the questions a careful engineer asks one level down once the formulas are clear.

**Cosine vs dot product — what's the actual difference?**
Cosine = dot product ÷ both magnitudes: direction only, range −1..1. Dot product also rewards magnitude, so longer vectors score higher. On unit vectors they're identical.

**When are cosine, dot product, and euclidean equivalent?**
When vectors are L2-normalized: cosine ≡ dot, and L2² = 2 − 2cos, a monotonic map — all three produce the same nearest-neighbor ranking.

**Why do vector databases often use dot product internally even when you configure "cosine"?**
They normalize vectors at ingest/query, after which dot product equals cosine but is cheaper — no norm computation per comparison and clean SIMD.

**When would you deliberately prefer dot product over cosine?**
When magnitude encodes signal — recommender item embeddings where norm captures popularity/confidence (MIPS), or any model explicitly trained with inner-product loss.

**How do you decide which metric to use for a given embedding model?**
Use the metric the model was trained with (model card / docs). The training loss shaped the space for that metric; anything else queries an unoptimized geometry.

**Is a cosine similarity of 0.75 "good"?**
Unanswerable without the model — score distributions differ wildly across models, and many models compress all pairs into a narrow high band. Thresholds must be calibrated on your data, per model.

**A teammate switched the index metric from cosine to L2 and nothing broke — why, and is it safe?**
If vectors are normalized, rankings are identical (L2² = 2 − 2cos), so retrieval is unchanged — but any absolute-score thresholds and "similarity" semantics in code are now wrong (distances, lower-is-better). Safe for ranking, hazardous for score logic.

## Production concerns

- **Model–metric mismatch is a silent quality bug**: retrieval still returns results, they're just worse. Check the model card ("trained with cosine similarity") and configure the index to match.
- **Normalize once, at the right place.** If the store expects normalized vectors for its dot-product-as-cosine trick, un-normalized writes corrupt rankings. If the API already normalizes (OpenAI does), double-normalizing is harmless; *assuming* normalization that isn't there is not. Note: truncating Matryoshka embeddings destroys unit norm — re-normalize after truncation. See [embeddings](embeddings.md).
- **Score thresholds are metric- and model-specific.** "Filter results below 0.8 cosine" is meaningless across models — different models occupy different similarity ranges (many never produce scores below ~0.6 for any pair). Calibrate thresholds empirically per model; better, avoid absolute-score cutoffs and use a [reranker](rerankers.md).
- **Cost**: metric choice is a rounding error next to index choice — all three are O(d) with SIMD. Choose for correctness (match training), not speed; take the free dot-product shortcut only when vectors are truly normalized. Latency budgets live in [latency](../07-production/latency.md).
- **Hubness at high dimension**: with unnormalized dot product, a few high-norm vectors appear in everyone's top-k. If you see the same documents dominating unrelated queries, check norms.
- **Filtering + scores**: entitlement filters on [the platform](../index.md#the-running-example) change the candidate set; do not interpret raw cosine bands as calibrated confidence across ACL slices. See [filtering and metadata](../03-vector-databases/filtering-and-metadata.md).

## Test yourself

??? question "You configure a collection as cosine. The embedding API returns unnormalized vectors. You never normalize on write. What ranking do users actually get?"

    Whatever the DB implements for "cosine" when it *assumes* unit vectors — commonly plain IP over raw vectors, which is **not** cosine. High-magnitude documents dominate; direction-only ranking is gone. Symptoms: a few long or high-norm chunks appear in many unrelated queries (hubness), and quality looks "randomly worse" after a model change that altered norm distributions. Fix: normalize at write and query, or use a true cosine implementation that divides by norms every time (slower, still correct).

??? question "Why is pure MIPS not a metric, and why does that matter for graph indexes?"

    A metric needs non-negativity, identity, symmetry, and triangle inequality. Unnormalized inner product can violate the geometric assumptions HNSW-style greedy routing relies on. Libraries either offer specialized MIPS modes or reduce MIPS to cosine/L2 via normalization or an extra-dimension transform. If you need popularity-in-the-norm, verify the index actually supports MIPS rather than silently treating IP like L2.

??? question "After truncating text-embedding-3-large from 3072 to 256 dimensions, top-k order looks slightly off vs full vectors even though the model card allows truncation. Name two distinct causes."

    (1) Information loss from truncation — expected; residual quality is high but not identical. (2) **Unit norm is destroyed by truncation** — if you still use IP-as-cosine without re-normalizing the 256-d prefix, rankings skew for a second, unnecessary reason. Always re-L2-normalize after MRL truncation. Also confirm the index metric still matches training.

??? question "Weaviate returns cosine *distance* 0.15 for a hit. A dashboard alerts when 'similarity < 0.8'. Is this hit good or bad under that rule?"

    Cosine distance 0.15 means similarity ≈ 1 − 0.15 = 0.85 (for the common `1 − cos` definition, range 0–2 for distance). Under a similarity rule of 0.8, this hit **passes**. The bug class is mixing distance and similarity in one alert: the same number 0.15 would be catastrophic if it were similarity. Always pin polarity and range in the metric layer of your observability stack.

??? question "When would you keep absolute score thresholds instead of 'always top-k + rerank'?"

    When you need an explicit abstain path ("say I don't know") and have calibrated a threshold **per model, per corpus, on held-out queries** with measured precision/recall at that cut. Even then, prefer thresholds on [cross-encoder](rerankers.md) scores (better calibrated) over raw bi-encoder cosine. On multi-tenant enterprise RAG with entitlement filters, top-k + rerank + "answer only from context" usually beats a global cosine gate.

## Go deeper

- [Vector Similarity Explained — Pinecone](https://www.pinecone.io/learn/vector-similarity/) — the three metrics with visuals and use-case guidance.
- [Distance metrics — Weaviate docs](https://docs.weaviate.io/weaviate/config-refs/distances) — how a real vector DB defines cosine/dot/L2 distances, ranges, and conventions.
- [Cosine Similarity, Clearly Explained!!! — StatQuest with Josh Starmer](https://www.youtube.com/watch?v=e9U0QAFbfLI) — the canonical short video on the geometry.

## Where this connects

- [Embeddings](embeddings.md) — where unit-length vectors and Matryoshka truncation come from.
- [ANN indexes](ann-indexes.md) — the index is built for one metric; recall tuning assumes that geometry.
- [Embeddings beyond RAG](embeddings-beyond-rag.md) — recommenders often want dot product so magnitude can carry popularity.
- [Rerankers](rerankers.md) — when absolute bi-encoder scores are untrustworthy, rescore pairs instead of thresholding cosine.
