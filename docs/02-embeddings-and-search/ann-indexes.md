# ANN Indexes

> HNSW and its parameters, IVF, quantization — the recall/speed/memory triangle.

!!! info "Prerequisites"

    - [Embeddings](embeddings.md) — what is being indexed (fixed-length vectors) and why dimension drives memory.
    - [Similarity metrics](similarity-metrics.md) — the index is built for one metric; ranking identities under normalization.

## The intuition

Looking up the nearest needle in a haystack of vectors by checking **every** needle is honest — and too slow once the haystack is millions of items tall. Exact search is a linear scan: compare the query to each stored vector, keep the best k.

**Approximate Nearest Neighbor (ANN)** indexes are clever shortcuts. They organize vectors so the search can skip almost all of them and still usually find the true neighbors. You trade a little **recall** (fraction of the true top-k you actually get back) for large speed and cost wins.

Think of a city map with highways and side streets. HNSW is a multi-layer road network: hop long distances on sparse upper layers, then refine on dense local streets. IVF is zoning: only search the neighborhoods closest to your query. Quantization is packing lighter suitcases so more of the city fits in memory — then double-checking the shortlist with the full luggage when accuracy matters.

!!! tip "Key insight"

    Every production ANN config is a point on the **recall / latency / memory triangle**. You can improve two corners only by spending the third. Tuning is choosing where *your* product needs to sit — not chasing 100% recall by default.

## Why it exists

Exact nearest-neighbor search is O(N·d) per query. With SIMD that is often fine up to roughly a million vectors, but product corpora, ticket histories, and multi-tenant document stores blow past that.

Hard constraints:

1. **Latency budgets are milliseconds.** A chat or RAG request cannot spend hundreds of milliseconds scanning tens of millions of 1536-d vectors on the hot path.
2. **RAM and disk are finite.** Float32 vectors alone are `dims × 4 × N` bytes before any graph structure; multi-replica serving multiplies that.
3. **Perfect recall is rarely the product metric.** Users need good-enough top-k into a [reranker](rerankers.md) or LLM; 95–99% recall@10 at 2 ms often beats 100% at 200 ms.
4. **Indexes must match the metric.** The structure encodes neighborhoods for cosine, L2, or IP — not an abstract "similarity."

Alternatives lose differently. **Always brute force** fails the latency and cost curve. **Aggressive premature quantization without rescoring** saves memory but can collapse recall to unusable levels. **One-size vendor defaults** are starting points; unmeasured, they leave free recall or free latency on the table.

## The core idea

Exact nearest-neighbor search compares the query against every vector — O(N·d) per query. With SIMD that's fine up to roughly a million vectors, but it doesn't scale, so production systems use **Approximate Nearest Neighbor (ANN)** indexes: data structures that trade a little **recall** (fraction of the true top-k actually returned) for orders-of-magnitude speedups.

The dominant index is **HNSW** — Hierarchical Navigable Small World — a layered proximity graph. The top layers contain few nodes with long-range links; each layer down is denser. A query greedily hops toward its target in the sparse upper layers (coarse, fast), then refines in the dense bottom layer that contains every vector. Search is roughly O(log N), and recall in the 95–99% range is typical at single-digit-millisecond latency over millions of vectors. Its cost: the whole graph plus all vectors live in RAM, and memory is its main weakness.

The main alternative is **IVF** — inverted file index: k-means the corpus into `nlist` clusters, and at query time scan only the `nprobe` closest clusters. Simpler, smaller, faster to build, but recall drops when the true neighbor sits in an unprobed cluster.

Orthogonal to both is **quantization** — compressing vectors (float32 → int8, product codes, or single bits) to cut memory 4–32×+, usually combined with a rescoring pass on full-precision vectors to claw recall back. Every configuration is a point on the **recall / latency / memory triangle**: you can improve two at the expense of the third, and tuning means choosing where on that surface your product needs to sit.

## How it actually works

HNSW search as a layered greedy walk (the dominant online default):

```mermaid
flowchart TD
    Q["query vector"] --> L2["layer 2<br/>few nodes, long links"]
    L2 --> G2["greedy hop<br/>to closer neighbor"]
    G2 --> L1["layer 1<br/>denser"]
    L1 --> G1["greedy hop<br/>localize region"]
    G1 --> L0["layer 0<br/>all vectors"]
    L0 --> EF["beam of size efSearch<br/>explore candidates"]
    EF --> TOP["return top-k"]
    EF --> MISS["true neighbor never<br/>entered the beam"]
    MISS --> LOW["recall drops"]

    classDef primary fill:#4C5BD4,stroke:#3644B0,color:#ffffff,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px
    class L2,G2,L1,G1,L0,EF,TOP primary
    class Q support
    class MISS,LOW danger
```

**Exact (flat) search.** FAISS `IndexFlat`, brute force. Recall = 100% by definition. Use it (a) below ~1M vectors when latency budget allows, (b) as ground truth for measuring your ANN index's recall. Also the fallback when correctness is non-negotiable.

**HNSW mechanics.** Two ingredients: skip lists (layered express lanes) and navigable small-world graphs (greedy routing works because of a mix of short and long links).
- **Insert**: each new vector draws its top layer from an exponentially decaying distribution (most nodes exist only at layer 0). Descending from the entry point, at each of its layers the algorithm collects `efConstruction` candidates and connects the node to its `M` best neighbors (layer 0 allows 2·M links).
- **Search**: start at the top-layer entry point, greedily move to the neighbor closest to the query until no improvement, drop a layer, repeat. At layer 0, maintain a best-candidate list of size `efSearch` and explore until it stabilizes; return top-k from it.

**HNSW parameters and their effects:**

| Parameter | Meaning | Raising it → | Typical values |
|---|---|---|---|
| `M` | links per node per layer | recall ↑, memory ↑ (linear), build time ↑; diminishing returns past ~32–64 | 16–64 |
| `efConstruction` | candidate list size at build | graph quality/recall ↑, build time ↑ (roughly linear — 400 vs 200 ≈ 2× build); index size unchanged | 100–500 |
| `efSearch` (ef) | candidate list size at query | recall ↑, latency ↑ (roughly linear); must be ≥ k | 50–400 |

`efSearch` is the *runtime* knob — the one you tune without rebuilding. Indicatively, pushing efSearch 100 → 400 can move recall ~90% → ~98% at ~2× the latency. Memory: vectors themselves (d × 4 bytes) plus graph links ≈ 2·M × 4 bytes per node at layer 0 (e.g. M=16 → ~128 bytes/vector of graph overhead; 1M × 768-d float32 ≈ 3 GB vectors + ~0.15 GB graph).

!!! tip "Key insight"

    **efSearch is your live dial; M and efConstruction are bake-time.** When recall is low in production, raise efSearch first and measure the recall–latency curve. Rebuild with higher M/efConstruction only when the curve's ceiling is too low — that is a graph-quality problem, not a query-time budget problem.

**IVF mechanics.** Train k-means → `nlist` centroids; each vector is stored in its nearest centroid's posting list. Query: find the `nprobe` nearest centroids, scan only those lists — scanning nprobe/nlist of the data.
- `nlist`: more, smaller clusters → less scanned per probe but higher chance the true neighbor is in an unprobed cluster. Rule of thumb: nlist ≈ 4·√N to 16·√N.
- `nprobe`: the recall/latency dial (1 = fastest, worst recall; nprobe = nlist ≡ brute force). Typical: 8–128.
- IVF requires a **training step** on representative data; heavy distribution drift (new domain, new embedding model) degrades the partition until retrained. Edge-of-cell queries are the classic recall failure — their true neighbors sit just across a cluster boundary.

**Quantization.**

| Method | Mechanism | Compression | Recall cost |
|---|---|---|---|
| Scalar (int8) | per-dimension float32 → 8-bit | 4× | ~1% — near-free |
| Product (PQ) | split vector into m sub-vectors; each replaced by an 8-bit codebook ID (256 centroids per sub-space); distances via lookup tables | 8–64× (e.g. 768-d: 3072 B → 96 B with m=96 → 32×) | significant alone (recall can drop to ~50%); pair with rescoring |
| Binary | 1 bit per dimension (sign), Hamming distance via XOR+popcount | 32× | works best at ≥ ~1024 dims on models trained to tolerate it; with rescoring ~95%+ recall retained |

**Rescoring / refinement** is the standard fix: search the compressed index for, say, top-100, then re-rank those with full-precision vectors (kept on disk or fetched lazily) to return top-10. Buys back most recall while keeping the RAM win.

!!! warning "Common misconception"

    Quantization without a rescoring plan is how teams "save 32× memory" and quietly ship 50% recall. Compression is the coarse stage; full-precision rescore on an over-fetched shortlist is what makes PQ/binary production-safe.

**Composites**: `IVF-PQ` (scan compressed codes inside probed clusters — the classic billion-scale FAISS recipe), `HNSW + int8/binary` (what most managed vector DBs run), and disk-based graphs (DiskANN-style) that keep compressed vectors in RAM and full vectors + graph on NVMe for ~10–100× cheaper capacity at higher latency.

**The triangle in one table** (indicative, 1M × 768-d):

| Index | Recall@10 | Latency | Memory |
|---|---|---|---|
| Flat | 100% | ~50–200 ms CPU | 3 GB |
| HNSW (M=16, ef=100) | ~95–99% | ~1–5 ms | ~3.2 GB |
| IVF (nprobe=16) | ~90–95% | ~5–20 ms | ~3.1 GB |
| IVF-PQ | ~70–90% (rescore to recover) | ~1–10 ms | ~0.1–0.3 GB |
| HNSW + binary + rescore | ~95%+ | ~1–5 ms | ~0.2 GB + disk |

## The flows

| Flow | Sequence | When it applies | What breaks it |
|---|---|---|---|
| **Online HNSW query** | embed query → enter top layer → greedy descent → efSearch beam at layer 0 → top-k → optional filter/rescore | Low-latency RAG / search serving | efSearch &lt; k; tombstone buildup; metric mismatch; selective filters emptying the beam |
| **IVF query** | embed query → find nprobe nearest centroids → scan those lists → top-k | Memory-sensitive or batch retrieval; often with PQ | Stale centroids after drift; nprobe too low for edge-of-cell queries |
| **Build / rebuild** | sample/train if IVF → insert all vectors with construction params → validate recall vs flat on a query set → blue/green swap | New corpus, model change, compaction after deletes | Inline rebuild on the hot path; no recall measurement; swap without rollback |
| **Quantized search + rescore** | ANN over int8/PQ/binary codes → over-fetch top-K' → rescore with float32 → return top-k | Large N or tight RAM | Over-fetch too small; full-precision vectors unavailable; treating compressed scores as final |

On [the governed enterprise platform](../index.md#the-running-example), online serving is typically HNSW (or vendor equivalent) over per-tenant or entitlement-filtered collections; full rebuilds run offline after embedding-model migrations, with recall@k checked against a flat baseline on a golden query sample before cutover.

## A worked example

**Corpus:** 1M chunks × 768-d float32 from an internal wiki (~3 GB raw vectors).  
**Product need:** p95 query latency under ~10 ms for the vector stage, recall@10 ≥ 95% into a hybrid+rerank pipeline.

| Config | Choices | Expected ballpark |
|---|---|---|
| Index | HNSW, M=16, efConstruction=200 | ~3.2 GB RAM with graph |
| Query | efSearch=100, k=50 (over-fetch for reranker) | ~1–5 ms, recall@10 often mid/high 90s |
| If recall@10 measures 91% | raise efSearch to 200–400, remeasure | latency ~2×, recall toward 97–99% |
| If RAM is the constraint | int8 scalar quant + rescore top-100 → top-50 | ~4× vector memory cut, ~1% recall tax before rescore |

**Measuring recall correctly.** Sample 1,000 real queries. For each, compute true top-10 with flat L2/IP (same metric as the index). Run ANN, compute fraction of true neighbors recovered. Plot recall vs efSearch (or nprobe). Pick the knee that meets the SLA.

**Scale jump:** 100M vectors × 1536-d → 1536 × 4 B × 100M ≈ 600 GB float32. Pure HNSW in RAM is off the table. Realistic sketch from the same playbook: Matryoshka-truncate to 512-d (≈200 GB), int8 (÷4), binary (÷32 → ~19 GB) with disk-backed rescoring, or IVF-PQ / DiskANN-style NVMe — always recall-validated against flat on sampled queries.

!!! warning "What each omission looks like in production"

    - **No flat baseline** → "recall looks fine" means nothing; you are tuning blind.
    - **efSearch left at library default forever** → free recall left on the table, or p99 latency spiking on hard queries.
    - **Deletes without compaction** → HNSW tombstones; graph routes through dead nodes; latency and recall both degrade.
    - **IVF centroids trained once on last year's embeddings** → after a model swap, partitions are wrong; recall decays silently.
    - **PQ without rescoring** → memory dashboard green, relevance dashboard red.
    - **Heavy metadata filters after ANN** → fewer than k results; graph shortcuts stop helping. See [filtering and metadata](../03-vector-databases/filtering-and-metadata.md).

## Common drill-downs

These are the questions a careful engineer asks one level down when choosing and tuning an index.

**Why approximate search at all — when is exact fine?**
Brute force is O(N·d) per query; below ~1M vectors with SIMD it's often single-digit ms and perfectly fine (and it's your recall ground truth). Beyond that, latency and cost force ANN, which buys 10–1000× speed for a few points of recall.

**Explain HNSW in 60 seconds.**
A multi-layer proximity graph: few nodes and long links on top, everything with short links at the bottom — a skip list crossed with a small-world graph. Search greedily descends: coarse hops in upper layers localize the region in ~log N steps, the bottom layer refines with a candidate beam of size efSearch. High recall at millisecond latency; cost is everything in RAM.

**What do M, efConstruction, and efSearch each control?**
M: links per node — memory and base graph quality, fixed at build. efConstruction: build-time beam width — graph quality vs build time, fixed at build. efSearch: query-time beam width — the live recall/latency dial, must be ≥ k.

**Your HNSW recall is 85% and you need 97%. What do you do?**
First raise efSearch (no rebuild) and measure the recall/latency curve. If the ceiling is too low, the graph is the problem: rebuild with higher M/efConstruction. Also check for tombstone buildup from deletes and for aggressive quantization without rescoring.

**HNSW vs IVF — when each?**
HNSW: best recall/latency, incremental inserts, RAM-hungry — default for online serving. IVF(-PQ): cheaper memory, fast builds, natural for batch/offline or billion-scale with PQ compression, but needs training and nprobe tuning, and recall is more fragile.

**How does product quantization actually compress a vector?**
Split the d-dim vector into m sub-vectors; k-means each sub-space to 256 centroids; store each sub-vector as its centroid's 1-byte ID. A 768-d float32 vector (3072 B) becomes m bytes (e.g. 96). Distances are approximated by summing precomputed query-to-centroid lookup tables.

**What is binary quantization and why does it work at all?**
Keep only the sign of each dimension — 1 bit — and compare with Hamming distance (XOR + popcount, extremely fast). In high dimensions sign patterns preserve enough angular information, especially for models trained with quantization in mind; used as a coarse filter with float rescoring, it retains ~95%+ recall at 32× less memory.

**What does rescoring/refinement mean in a quantized index?**
Over-fetch from the compressed index (top-100 for a top-10 need), then re-rank that shortlist with full-precision vectors. The compressed pass provides speed/memory; the rescore pass restores accuracy.

**100M vectors, 1536-d, tight budget — sketch the index.**
1536 × 4 B × 100M ≈ 600 GB float32 — pure HNSW in RAM is off the table. Options: Matryoshka-truncate to 512-d (≈200 GB), int8 (÷4), binary (÷32 → ~19 GB) with disk-backed rescoring, or IVF-PQ, or a DiskANN-style NVMe index. Realistic: truncation + scalar/binary quantization + rescoring, recall-validated against a flat baseline on sampled queries.

## Production concerns

- **Measure recall on your data** — run flat search as ground truth over a sampled query set, compute recall@k of the ANN config, tune efSearch/nprobe to the knee of the recall-latency curve. Vendors' defaults are a starting point, not an answer. Evaluation mindset: [evals and testing](../07-production/evals-and-testing.md).
- **Memory is the HNSW bill**: RAM ≈ (d × 4 + ~2M × 4) bytes × N × replicas before quantization. This — not latency — is usually what forces quantization or disk-based indexes. See also [scaling and operations](../03-vector-databases/scaling-and-operations.md).
- **Deletes and churn**: HNSW handles inserts incrementally but deletes are tombstoned — the graph keeps routing through dead nodes, degrading recall and latency until a rebuild/compaction. High-churn corpora need scheduled reindexing.
- **IVF drift**: centroids trained once go stale as data shifts; recall decays silently. Monitor and retrain.
- **Filtered search interacts badly with ANN**: post-filtering ANN results can return < k items when the filter is selective; graph traversal under heavy filters loses its shortcuts. See [filtering and metadata](../03-vector-databases/filtering-and-metadata.md) for pre/post-filter strategies.
- **Build time and cold start**: HNSW with high efConstruction over 100M vectors is hours of CPU — plan index builds as offline jobs with blue/green swap, not inline mutations. Reliability patterns: [reliability](../07-production/reliability.md).
- **Latency tail**: p99 matters; graph search latency varies with query difficulty, and efSearch bounds the worst case better than the average. See [latency](../07-production/latency.md).

## Test yourself

??? question "Recall@10 is 99% offline on a random query sample but users report bad results after a large ACL rollout. What went wrong?"

    Unfiltered ANN recall does not equal **filtered** retrieval quality. Entitlement post-filters can discard most of the ANN shortlist, so the user-visible set is a random-looking subset of true neighbors — or fewer than k hits. Fix strategies live in pre-filtering, filter-aware indexes, or over-fetching with measured post-filter recall. Re-measure recall **with the same filters production applies**, not only on the raw vector space.

??? question "You raised efSearch from 64 to 512. Latency doubled but recall barely moved from 88%. What does that tell you?"

    You are past the useful range of the query-time dial; the **graph quality ceiling** is the bottleneck. Next: rebuild with higher M and/or efConstruction; inspect tombstones from deletes; check quantization/rescoring; confirm metric matches the embedding model. Spending more efSearch cannot create edges that were never built.

??? question "IVF worked for a year. After re-embedding the corpus with a new model into the same nlist centroids, recall collapsed. Why?"

    Centroids were trained in the **old** embedding space. New vectors land in partitions that no longer match the new geometry; nprobe scans the wrong lists. Retrain k-means on representative vectors from the new model, rebuild posting lists, then retune nprobe against a flat baseline in the new space. Model migrations invalidate IVF training the same way they invalidate stored vectors.

??? question "Design a memory-first config for 20M × 1024-d vectors that must still feed a reranker with ~95% recall@50."

    Raw float32 ≈ 20M × 1024 × 4 ≈ 80 GB before graph. Options: int8 HNSW (~20 GB vectors) + rescore; binary codes in RAM + float rescore from disk; IVF-PQ with large over-fetch then float refine. Always over-fetch (e.g. compressed top-200–500 → rescore to 50) and **measure** recall@50 vs flat on a golden set. Prefer a path that keeps full-precision vectors available for the rescore stage rather than trusting PQ scores alone.

??? question "Why is flat search still mandatory in a stack that will never serve flat in production?"

    It is the only definition of 100% recall for your metric and data. Without it you cannot compute ANN recall@k, cannot know whether a change helped, and cannot set efSearch/nprobe scientifically. Flat is the **lab instrument**; HNSW/IVF are the **factory**. Skip the instrument and every production knob becomes folklore.

## Go deeper

- [Efficient and robust approximate nearest neighbor search using Hierarchical Navigable Small World graphs — Malkov & Yashunin](https://arxiv.org/abs/1603.09320) — the HNSW paper.
- [Hierarchical Navigable Small Worlds — Pinecone (FAISS series)](https://www.pinecone.io/learn/series/faiss/hnsw/) — the best walkthrough of HNSW mechanics and parameter effects, with FAISS code.
- [Product Quantization — Pinecone (FAISS series)](https://www.pinecone.io/learn/series/faiss/product-quantization/) — PQ mechanics and measured memory/recall tradeoffs.
- [FAISS wiki](https://github.com/facebookresearch/faiss/wiki) — index catalog and the practical "which index should I use" guidance.
- [HNSW for Vector Search Explained and Implemented with Faiss — James Briggs](https://www.youtube.com/watch?v=QvKMwLjdK-s) — widely-watched video building HNSW intuition then code.

## Where this connects

- [Vector database landscape](../03-vector-databases/landscape.md) — which stores expose HNSW/IVF/quantization and what they default to.
- [Filtering and metadata](../03-vector-databases/filtering-and-metadata.md) — why selective filters interact badly with ANN recall.
- [Hybrid search](hybrid-search.md) — ANN is the dense arm; BM25 is the other; fusion needs both candidate lists.
- [Rerankers](rerankers.md) — ANN maximizes recall into a shortlist; the cross-encoder buys precision on that shortlist.
