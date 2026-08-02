# ANN Indexes

> HNSW and its parameters, IVF, quantization — the recall/speed/memory triangle.

!!! info "Prerequisites"

    - [Embeddings](embeddings.md) — what is being indexed (fixed-length vectors) and why dimension drives memory.
    - [Similarity metrics](similarity-metrics.md) — the index is built for one metric; ranking identities under normalization.

## The intuition

Exact nearest-neighbor search is honest: compare the query to every stored vector, keep the best *k*. That linear scan works until the corpus is millions of vectors and the budget is a few milliseconds.

**Approximate Nearest Neighbor (ANN)** indexes organize vectors so search skips almost everything and still usually finds the true neighbors. The price is **recall** — the fraction of the true top-*k* you get back. You buy speed and lower cost; some true neighbors will be missed.

One picture carries the rest of the page. Think of a city map. **HNSW** is a multi-layer road network: hop far on sparse upper layers, then refine on dense local streets. **IVF** is zoning: only search neighborhoods near the query. **Quantization** packs lighter suitcases so more of the city fits in RAM — then double-checks the shortlist with full luggage when accuracy matters.

!!! tip "Key insight"

    Every production ANN config is a point on the **recall / latency / memory triangle**. Improve two corners only by spending the third. Tuning is choosing where *your* product sits — not chasing 100% recall by default.

## Why it exists

Exact search is O(*N*·*d*) per query. With SIMD that is often fine up to roughly a million vectors. Product corpora and multi-tenant stores blow past that.

Four constraints force the trade:

1. **Latency budgets are milliseconds.** A RAG or search request cannot scan tens of millions of high-dimensional vectors on the hot path.
2. **RAM is finite.** Float32 alone is `dims × 4 × N` bytes before graph overhead; replicas multiply it.
3. **Perfect recall is rarely the product metric.** Users need a good-enough shortlist into a [reranker](rerankers.md) or LLM. 95–99% recall@10 at a few milliseconds usually beats 100% at hundreds of milliseconds.
4. **Indexes encode one metric.** Neighborhoods are built for cosine, L2, or inner product. Build and query with the geometry the embedding model expects.

Always brute force fails the latency curve. Quantization without rescoring can collapse recall. Vendor defaults are starting points — unmeasured, they leave free recall or free latency on the table.

## The core idea

Three ideas dominate, and they compose.

**HNSW** (Hierarchical Navigable Small World) is a layered proximity graph and the usual online default. Sparse upper layers have long-range links; layer 0 holds every vector. Search greedily hops in the upper layers, then refines with a candidate beam at the bottom — roughly O(log *N*), often 95–99% recall at single-digit milliseconds over millions of vectors. The bill is memory: graph plus vectors in RAM.

**IVF** (inverted file) runs k-means into `nlist` clusters and stores each vector in its nearest list. Queries scan only the `nprobe` closest lists. Simpler and cheaper to build than HNSW, natural with compression, but recall drops when the true neighbor sits in an unprobed cluster, and the partition needs training on representative data.

**Quantization** compresses vectors (float32 → int8, product codes, or bits) by 4–32×+. Alone it hurts ranking; with **rescoring** — over-fetch on compressed codes, re-rank with full-precision vectors — most recall returns while the RAM win stays.

The rest of the page is how these three move you around the triangle, and what breaks when you tune one corner alone.

## How it actually works

HNSW search as a layered greedy walk:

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

    classDef primary fill:#C9CFF5,stroke:#3644B0,color:#22242E,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px
    class L2,G2,L1,G1,L0,EF,TOP primary
    class Q support
    class MISS,LOW danger
```

**Flat search** (FAISS `IndexFlat` and cousins) is brute force: recall = 100%. Use it below ~1M vectors when latency allows, and always as ground truth when measuring ANN recall. Production may never serve flat; the lab still needs it.

**HNSW.** Skip-list layering (long hops on top) plus navigable small-world graphs (greedy routing with short and long links). On **insert**, each vector draws its top layer from an exponential distribution — most nodes exist only at layer 0 — then connects to `M` best neighbors among `efConstruction` candidates (layer 0 often allows 2·*M* links). On **search**, greedy-descend from the entry point; at layer 0 keep a beam of size `efSearch` and return top-*k*. If the true neighbor never enters the beam, recall drops (the red path above).

| Parameter | Meaning | Raising it → | Typical |
|---|---|---|---|
| `M` | links per node per layer | recall ↑, memory ↑, build ↑; diminishing past ~32–64 | 16–64 |
| `efConstruction` | build-time candidate list | graph quality ↑, build time ↑; size unchanged | 100–500 |
| `efSearch` | query-time candidate list | recall ↑, latency ↑; must be ≥ *k* | 50–400 |

`efSearch` is the live dial — no rebuild. Illustratively, 100 → 400 can move recall ~90% → ~98% at ~2× latency; measure on your data. Memory ≈ *d* × 4 bytes (vectors) + ~2·*M* × 4 bytes/node (graph). Example: M=16 → ~128 B graph overhead/vector; 1M × 768-d float32 ≈ 3 GB vectors + ~0.15 GB graph.

!!! tip "Key insight"

    **efSearch is live; M and efConstruction are bake-time.** Raise efSearch first and plot the recall–latency curve. Rebuild with higher M/efConstruction only when that curve's *ceiling* is too low — graph quality, not query budget.

**IVF.** Train k-means → `nlist` centroids; each vector joins its nearest posting list. Query: scan the `nprobe` nearest lists (~`nprobe/nlist` of the data). FAISS guidance: `nlist` roughly 4·√*N* to 16·√*N*. `nprobe` is the recall/latency dial (typical 8–128; `nprobe = nlist` ≡ brute force). Classic failure: edge-of-cell queries whose true neighbor sits just across a boundary. After a model swap or heavy drift, stale centroids route into the wrong lists until you retrain.

**Quantization.**

| Method | Mechanism | Compression | Recall cost |
|---|---|---|---|
| Scalar (int8) | float32 → 8-bit per dim | 4× | ~1% — near-free |
| Product (PQ) | *m* sub-vectors → 8-bit codebook IDs; distances via lookup tables | 8–64× (768-d: 3072 B → 96 B at *m*=96) | large alone (~50% possible); needs rescoring |
| Binary | sign bit per dim; Hamming (XOR+popcount) | 32× | coarse pass; with rescoring often ~95%+ |

**Rescoring:** search compressed for top-100, re-rank with float32, return top-10. Compression buys speed/memory; rescore restores accuracy.

!!! warning "Common misconception"

    Quantization without a rescoring plan is how teams "save 32× memory" and ship 50% recall. Compression is the coarse stage; full-precision rescore on an over-fetched shortlist makes PQ/binary production-safe.

**Composites.** `IVF-PQ` scans compressed codes inside probed clusters — classic FAISS at large *N*. Managed DBs often run **HNSW + int8/binary**. DiskANN-style graphs keep codes in RAM and full vectors + graph on NVMe for roughly 10–100× cheaper capacity at higher latency when pure HNSW no longer fits.

**Triangle (indicative, 1M × 768-d):** Flat = 100% recall, ~50–200 ms, ~3 GB. HNSW (M=16, ef=100) ≈ 95–99%, 1–5 ms, ~3.2 GB. IVF (nprobe=16) ≈ 90–95%, 5–20 ms. IVF-PQ ≈ 70–90% before rescore, ~0.1–0.3 GB. HNSW + binary + rescore ≈ 95%+ at ~0.2 GB RAM + disk.

## The flows

| Flow | Sequence | When | Breaks when |
|---|---|---|---|
| **Online HNSW** | embed → greedy descent → efSearch beam → top-*k* → optional filter/rescore | Low-latency serving | efSearch &lt; *k*; tombstones; metric mismatch; selective filters empty the beam |
| **IVF** | embed → nprobe centroids → scan lists → top-*k* | Memory-sensitive / batch; often +PQ | Stale centroids; nprobe too low on edge-of-cell queries |
| **Build / rebuild** | train if IVF → insert → recall vs flat → blue/green swap | New corpus, model change, post-delete compaction | Hot-path rebuild; no recall check; swap without rollback |
| **Quantized + rescore** | ANN on codes → over-fetch → float32 rescore → top-*k* | Large *N* or tight RAM | Small over-fetch; no full-precision store; compressed scores treated as final |

On [the governed enterprise platform](../index.md#the-running-example), online serving is typically HNSW over per-tenant or entitlement-filtered collections. Rebuilds run offline after embedding-model migrations, with recall@*k* vs flat on a golden sample before cutover.

## A worked example

**Corpus:** 1M × 768-d float32 (~3 GB). **Need:** p95 vector latency under ~10 ms, recall@10 ≥ 95% into hybrid + rerank.

Start HNSW at M=16, efConstruction=200 (~3.2 GB with graph). Serve efSearch=100, *k*=50 (over-fetch for the reranker). Ballpark 1–5 ms and mid/high-90s recall@10 — only if you measure.

If recall@10 is 91%, raise efSearch to 200–400. Latency roughly doubles; recall often moves toward 97–99%. If the ceiling stays low, rebuild with higher M/efConstruction. If RAM is the constraint, int8 + rescore top-100 → top-50: ~4× less vector memory, ~1% tax before rescore.

**Measure recall.** Sample ~1,000 real queries. True top-10 via flat under the *same* metric. ANN recovery fraction = recall. Plot vs efSearch (or nprobe); pick the SLA knee. Without flat, "looks fine" means nothing.

**Scale jump.** 100M × 1536-d ≈ 600 GB float32 — pure HNSW in RAM is off the table. Truncate if Matryoshka, quantize with disk-backed rescoring, or IVF-PQ / DiskANN-style NVMe. Always validate vs flat.

!!! warning "What omissions look like"

    - **No flat baseline** → tuning blind.
    - **efSearch at library default forever** → free recall unused, or p99 spikes.
    - **Deletes without compaction** → HNSW **tombstones**; routes through dead nodes.
    - **IVF centroids from last year's embeddings** → silent recall decay after model swap.
    - **PQ without rescoring** → memory green, relevance red.
    - **Heavy filters after ANN** → fewer than *k* hits. See [filtering and metadata](../03-vector-databases/filtering-and-metadata.md).

## Production concerns

**Measure on your data.** Sample real queries, recall@*k* vs flat, tune efSearch/nprobe to the curve knee. Defaults are not answers. See [evals and testing](../07-production/evals-and-testing.md).

**Memory is usually the HNSW bill.** RAM ≈ (*d* × 4 + ~2*M* × 4) × *N* × replicas. That forces quantization or disk indexes more often than average latency does. See [scaling and operations](../03-vector-databases/scaling-and-operations.md).

**Deletes and churn.** Inserts are incremental; deletes are often tombstones until rebuild/compaction. High-churn corpora need scheduled reindexing.

**IVF drift.** Centroids go stale when data or the embedding model shifts. Retrain after model migrations the same way you re-embed.

**Filtered search.** Post-filters can return &lt; *k*; heavy filters also blunt graph shortcuts. Pre-filter, filter-aware indexes, or measured over-fetch — [filtering and metadata](../03-vector-databases/filtering-and-metadata.md).

**Build time.** High efConstruction over large *N* is hours of CPU — offline blue/green, not hot-path mutation ([reliability](../07-production/reliability.md)). Graph latency varies by query difficulty; p99 matters more than mean ([latency](../07-production/latency.md)).

## Common drill-downs

**When is exact still fine?** Below ~1M vectors with SIMD, often single-digit ms — and still your only ground truth for recall@*k*.

**HNSW vs IVF?** HNSW: online default, best recall/latency, RAM-hungry, incremental inserts. IVF(-PQ): cheaper memory, fast builds, batch/billion-scale with compression; training + nprobe, fragile at cell edges.

**efSearch maxed, recall stuck at 85%?** Graph ceiling. Rebuild higher M/efConstruction; check tombstones, quantization without rescore, metric mismatch. More efSearch cannot invent missing edges.

**How does PQ compress?** Split into *m* sub-vectors; each → 1-byte centroid ID (256 per sub-space). 768-d float32 (3072 B) → *m* bytes. Distance ≈ sum of table lookups.

**Why binary works?** Sign bits + Hamming (XOR+popcount). High-d angular structure is enough for a coarse pass; float rescore often keeps ~95%+ recall at 32× less memory.

## Test yourself

??? question "Recall@10 is 99% offline on a random sample but users report bad results after a large ACL rollout. What went wrong?"

    Unfiltered ANN recall ≠ **filtered** quality. Entitlement post-filters can discard most of the shortlist. Re-measure recall **with production filters**. Fix via pre-filter, filter-aware indexes, or over-fetch with measured post-filter recall.

??? question "You raised efSearch from 64 to 512. Latency doubled but recall barely moved from 88%. What does that tell you?"

    The **graph quality ceiling** is the bottleneck. Rebuild with higher M/efConstruction; inspect tombstones and quantization; confirm metric matches the model.

??? question "IVF worked for a year. After re-embedding with a new model into the same nlist centroids, recall collapsed. Why?"

    Centroids live in the **old** embedding space. Retrain k-means on new-model vectors, rebuild lists, retune nprobe against flat in the new space.

??? question "Memory-first config for 20M × 1024-d with ~95% recall@50 into a reranker?"

    Raw float32 ≈ 80 GB before graph. int8 HNSW + rescore; binary in RAM + float from disk; or IVF-PQ with large over-fetch then refine. Over-fetch (e.g. 200–500 → 50), measure vs flat, keep full-precision available for rescore.

??? question "Why keep flat search if production never serves it?"

    Only definition of 100% recall for your metric and data. Without it, every efSearch/nprobe choice is folklore. Flat is the lab instrument; HNSW/IVF are the factory.

## Go deeper

- [Efficient and robust ANN with HNSW graphs — Malkov & Yashunin](https://arxiv.org/abs/1603.09320) — the HNSW paper.
- [Hierarchical Navigable Small Worlds — Pinecone](https://www.pinecone.io/learn/series/faiss/hnsw/) — mechanics and parameters with FAISS code.
- [Product Quantization — Pinecone](https://www.pinecone.io/learn/series/faiss/product-quantization/) — PQ memory/recall tradeoffs.
- [Guidelines to choose an index — FAISS wiki](https://github.com/facebookresearch/faiss/wiki/Guidelines-to-choose-an-index) — index selection and nlist rules of thumb.
- [DiskANN — Microsoft Research](https://www.microsoft.com/en-us/research/project/project-akupara-approximate-nearest-neighbor-search-for-large-scale-semantic-search/) — disk-based graph ANN at billion scale.
- [HNSW Explained — James Briggs](https://www.youtube.com/watch?v=QvKMwLjdK-s) — video: intuition then FAISS code.

## Where this connects

- [Vector database landscape](../03-vector-databases/landscape.md) — which stores expose HNSW/IVF/quantization and their defaults.
- [Filtering and metadata](../03-vector-databases/filtering-and-metadata.md) — selective filters vs ANN recall.
- [Hybrid search](hybrid-search.md) — ANN is the dense arm; BM25 is the other.
- [Rerankers](rerankers.md) — ANN maximizes shortlist recall; the cross-encoder buys precision.
