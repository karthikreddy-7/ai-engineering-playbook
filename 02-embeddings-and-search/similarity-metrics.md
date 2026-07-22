# Similarity Metrics

> Cosine vs dot product vs euclidean; normalization; when the choice matters.

## The interview answer

Three metrics cover almost all vector search. **Dot product** (`a·b = Σ aᵢbᵢ`) measures alignment scaled by both vectors' magnitudes. **Cosine similarity** (`a·b / (‖a‖‖b‖)`) is the dot product with magnitude divided out — it compares *direction only*, ranging −1 to 1. **Euclidean (L2) distance** (`‖a−b‖`) is straight-line distance between the points.

The key fact interviewers probe: **on unit-normalized vectors the three are equivalent for ranking.** If ‖a‖ = ‖b‖ = 1, then cosine equals dot product exactly, and squared L2 distance is `2 − 2·cos(a,b)` — a monotonic transformation, so all three return identical nearest-neighbor orderings. Most modern embedding APIs (OpenAI included) return normalized vectors, so in practice the "choice" is often a no-op, and dot product is preferred because it skips computing norms.

When it does matter: use the metric the **embedding model was trained with** — the model's loss shaped the geometry, and querying with a different metric queries a geometry the model never optimized. And when magnitude carries signal — recommendation systems often encode popularity or confidence in vector length — dot product preserves that signal while cosine deliberately discards it.

## How it actually works

**Definitions and properties.**

| Metric | Formula | Range | Sensitive to magnitude? | Cost per comparison |
|---|---|---|---|---|
| Dot product | `Σ aᵢbᵢ` | −∞ … ∞ | Yes | d mults + d−1 adds (cheapest) |
| Cosine | `a·b / (‖a‖‖b‖)` | −1 … 1 | No | dot + 2 norms + 1 div |
| Euclidean (L2) | `√Σ(aᵢ−bᵢ)²` | 0 … ∞ | Yes | d subs + d mults + sqrt |

**The normalization identity.** For unit vectors: `‖a−b‖² = ‖a‖² + ‖b‖² − 2a·b = 2 − 2a·b`. Smaller L2 ⇔ larger dot ⇔ larger cosine. This is why vector DBs implement cosine as "normalize at write and query time, then use dot product" — same ranking, cheaper math, and dot product SIMD-vectorizes cleanly.

**What each metric "means" geometrically.**
- Cosine asks: do these vectors point the same way? A short and a long vector in the same direction are identical to cosine. Good default for text similarity, where document length shouldn't dominate relevance.
- Dot product asks: aligned *and* large? A high-magnitude vector scores high against many queries — a "hubness" effect. In recommenders this is a feature: item norm learns popularity (matrix factorization scores are literally user·item dot products, i.e. MIPS — maximum inner product search).
- Euclidean asks: how far apart as points? Natural for data where absolute position matters — k-means centroids, image descriptors, scientific measurements.

**Distance vs similarity conventions.** Databases report either similarity (higher = closer) or distance (lower = closer). Weaviate's cosine *distance* is `1 − cosine similarity` (range 0–2); FAISS METRIC_INNER_PRODUCT returns similarities while METRIC_L2 returns squared distances (it skips the sqrt — monotonic, so ranking is unchanged). Know which convention your store uses before writing threshold logic.

**Index interaction.** HNSW and IVF are built *for* a metric — the graph edges / cluster assignments encode that metric's neighborhood structure. You cannot build with L2 and query with dot product. Pure MIPS (unnormalized dot product) is not a proper metric (no triangle inequality), so libraries either use specialized MIPS support or reduce it to cosine/L2 via normalization or an extra-dimension transform.

## Production concerns

- **Model–metric mismatch is a silent quality bug**: retrieval still returns results, they're just worse. Check the model card ("trained with cosine similarity") and configure the index to match.
- **Normalize once, at the right place.** If the store expects normalized vectors for its dot-product-as-cosine trick, un-normalized writes corrupt rankings. If the API already normalizes (OpenAI does), double-normalizing is harmless; *assuming* normalization that isn't there is not. Note: truncating Matryoshka embeddings destroys unit norm — re-normalize after truncation.
- **Score thresholds are metric- and model-specific.** "Filter results below 0.8 cosine" is meaningless across models — different models occupy different similarity ranges (many never produce scores below ~0.6 for any pair). Calibrate thresholds empirically per model; better, avoid absolute-score cutoffs and use a reranker.
- **Cost**: metric choice is a rounding error next to index choice — all three are O(d) with SIMD. Choose for correctness (match training), not speed; take the free dot-product shortcut only when vectors are truly normalized.
- **Hubness at high dimension**: with unnormalized dot product, a few high-norm vectors appear in everyone's top-k. If you see the same documents dominating unrelated queries, check norms.

## Questions they ask

**Q: Cosine vs dot product — what's the actual difference?**
Cosine = dot product ÷ both magnitudes: direction only, range −1..1. Dot product also rewards magnitude, so longer vectors score higher. On unit vectors they're identical.

**Q: When are cosine, dot product, and euclidean equivalent?**
When vectors are L2-normalized: cosine ≡ dot, and L2² = 2 − 2cos, a monotonic map — all three produce the same nearest-neighbor ranking.

**Q: Why do vector databases often use dot product internally even when you configure "cosine"?**
They normalize vectors at ingest/query, after which dot product equals cosine but is cheaper — no norm computation per comparison and clean SIMD.

**Q: When would you deliberately prefer dot product over cosine?**
When magnitude encodes signal — recommender item embeddings where norm captures popularity/confidence (MIPS), or any model explicitly trained with inner-product loss.

**Q: How do you decide which metric to use for a given embedding model?**
Use the metric the model was trained with (model card / docs). The training loss shaped the space for that metric; anything else queries an ungeoptimized geometry.

**Q: Is a cosine similarity of 0.75 "good"?**
Unanswerable without the model — score distributions differ wildly across models, and many models compress all pairs into a narrow high band. Thresholds must be calibrated on your data, per model.

**Q: A teammate switched the index metric from cosine to L2 and nothing broke — why, and is it safe?**
If vectors are normalized, rankings are identical (L2² = 2 − 2cos), so retrieval is unchanged — but any absolute-score thresholds and "similarity" semantics in code are now wrong (distances, lower-is-better). Safe for ranking, hazardous for score logic.

## Go deeper

- [Vector Similarity Explained — Pinecone](https://www.pinecone.io/learn/vector-similarity/) — the three metrics with visuals and use-case guidance.
- [Distance metrics — Weaviate docs](https://docs.weaviate.io/weaviate/config-refs/distances) — how a real vector DB defines cosine/dot/L2 distances, ranges, and conventions.
- [Cosine Similarity, Clearly Explained!!! — StatQuest with Josh Starmer](https://www.youtube.com/watch?v=e9U0QAFbfLI) — the canonical short video on the geometry.
