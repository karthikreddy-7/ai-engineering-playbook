# ANN Indexes

> HNSW and its parameters, IVF, quantization — the recall/speed/memory triangle.

## The interview answer

Exact nearest-neighbor search compares the query against every vector — O(N·d) per query. With SIMD that's fine up to roughly a million vectors, but it doesn't scale, so production systems use **Approximate Nearest Neighbor (ANN)** indexes: data structures that trade a little **recall** (fraction of the true top-k actually returned) for orders-of-magnitude speedups.

The dominant index is **HNSW** — Hierarchical Navigable Small World — a layered proximity graph. The top layers contain few nodes with long-range links; each layer down is denser. A query greedily hops toward its target in the sparse upper layers (coarse, fast), then refines in the dense bottom layer that contains every vector. Search is roughly O(log N), and recall in the 95–99% range is typical at single-digit-millisecond latency over millions of vectors. Its cost: the whole graph plus all vectors live in RAM, and memory is its main weakness.

The main alternative is **IVF** — inverted file index: k-means the corpus into `nlist` clusters, and at query time scan only the `nprobe` closest clusters. Simpler, smaller, faster to build, but recall drops when the true neighbor sits in an unprobed cluster.

Orthogonal to both is **quantization** — compressing vectors (float32 → int8, product codes, or single bits) to cut memory 4–32×+, usually combined with a rescoring pass on full-precision vectors to claw recall back. Every configuration is a point on the **recall / latency / memory triangle**: you can improve two at the expense of the third, and tuning means choosing where on that surface your product needs to sit.

## How it actually works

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

**Composites**: `IVF-PQ` (scan compressed codes inside probed clusters — the classic billion-scale FAISS recipe), `HNSW + int8/binary` (what most managed vector DBs run), and disk-based graphs (DiskANN-style) that keep compressed vectors in RAM and full vectors + graph on NVMe for ~10–100× cheaper capacity at higher latency.

**The triangle in one table** (indicative, 1M × 768-d):

| Index | Recall@10 | Latency | Memory |
|---|---|---|---|
| Flat | 100% | ~50–200 ms CPU | 3 GB |
| HNSW (M=16, ef=100) | ~95–99% | ~1–5 ms | ~3.2 GB |
| IVF (nprobe=16) | ~90–95% | ~5–20 ms | ~3.1 GB |
| IVF-PQ | ~70–90% (rescore to recover) | ~1–10 ms | ~0.1–0.3 GB |
| HNSW + binary + rescore | ~95%+ | ~1–5 ms | ~0.2 GB + disk |

## Production concerns

- **Measure recall on your data** — run flat search as ground truth over a sampled query set, compute recall@k of the ANN config, tune efSearch/nprobe to the knee of the recall-latency curve. Vendors' defaults are a starting point, not an answer.
- **Memory is the HNSW bill**: RAM ≈ (d × 4 + ~2M × 4) bytes × N × replicas before quantization. This — not latency — is usually what forces quantization or disk-based indexes.
- **Deletes and churn**: HNSW handles inserts incrementally but deletes are tombstoned — the graph keeps routing through dead nodes, degrading recall and latency until a rebuild/compaction. High-churn corpora need scheduled reindexing.
- **IVF drift**: centroids trained once go stale as data shifts; recall decays silently. Monitor and retrain.
- **Filtered search interacts badly with ANN**: post-filtering ANN results can return < k items when the filter is selective; graph traversal under heavy filters loses its shortcuts. See the vector-databases section for pre/post-filter strategies.
- **Build time and cold start**: HNSW with high efConstruction over 100M vectors is hours of CPU — plan index builds as offline jobs with blue/green swap, not inline mutations.
- **Latency tail**: p99 matters; graph search latency varies with query difficulty, and efSearch bounds the worst case better than the average.

## Questions they ask

**Q: Why approximate search at all — when is exact fine?**
Brute force is O(N·d) per query; below ~1M vectors with SIMD it's often single-digit ms and perfectly fine (and it's your recall ground truth). Beyond that, latency and cost force ANN, which buys 10–1000× speed for a few points of recall.

**Q: Explain HNSW in 60 seconds.**
A multi-layer proximity graph: few nodes and long links on top, everything with short links at the bottom — a skip list crossed with a small-world graph. Search greedily descends: coarse hops in upper layers localize the region in ~log N steps, the bottom layer refines with a candidate beam of size efSearch. High recall at millisecond latency; cost is everything in RAM.

**Q: What do M, efConstruction, and efSearch each control?**
M: links per node — memory and base graph quality, fixed at build. efConstruction: build-time beam width — graph quality vs build time, fixed at build. efSearch: query-time beam width — the live recall/latency dial, must be ≥ k.

**Q: Your HNSW recall is 85% and you need 97%. What do you do?**
First raise efSearch (no rebuild) and measure the recall/latency curve. If the ceiling is too low, the graph is the problem: rebuild with higher M/efConstruction. Also check for tombstone buildup from deletes and for aggressive quantization without rescoring.

**Q: HNSW vs IVF — when each?**
HNSW: best recall/latency, incremental inserts, RAM-hungry — default for online serving. IVF(-PQ): cheaper memory, fast builds, natural for batch/offline or billion-scale with PQ compression, but needs training and nprobe tuning, and recall is more fragile.

**Q: How does product quantization actually compress a vector?**
Split the d-dim vector into m sub-vectors; k-means each sub-space to 256 centroids; store each sub-vector as its centroid's 1-byte ID. A 768-d float32 vector (3072 B) becomes m bytes (e.g. 96). Distances are approximated by summing precomputed query-to-centroid lookup tables.

**Q: What is binary quantization and why does it work at all?**
Keep only the sign of each dimension — 1 bit — and compare with Hamming distance (XOR + popcount, extremely fast). In high dimensions sign patterns preserve enough angular information, especially for models trained with quantization in mind; used as a coarse filter with float rescoring, it retains ~95%+ recall at 32× less memory.

**Q: What does rescoring/refinement mean in a quantized index?**
Over-fetch from the compressed index (top-100 for a top-10 need), then re-rank that shortlist with full-precision vectors. The compressed pass provides speed/memory; the rescore pass restores accuracy.

**Q: 100M vectors, 1536-d, tight budget — sketch the index.**
1536 × 4 B × 100M ≈ 600 GB float32 — pure HNSW in RAM is off the table. Options: Matryoshka-truncate to 512-d (≈200 GB), int8 (÷4), binary (÷32 → ~19 GB) with disk-backed rescoring, or IVF-PQ, or a DiskANN-style NVMe index. Realistic: truncation + scalar/binary quantization + rescoring, recall-validated against a flat baseline on sampled queries.

## Go deeper

- [Efficient and robust approximate nearest neighbor search using Hierarchical Navigable Small World graphs — Malkov & Yashunin](https://arxiv.org/abs/1603.09320) — the HNSW paper.
- [Hierarchical Navigable Small Worlds — Pinecone (FAISS series)](https://www.pinecone.io/learn/series/faiss/hnsw/) — the best walkthrough of HNSW mechanics and parameter effects, with FAISS code.
- [Product Quantization — Pinecone (FAISS series)](https://www.pinecone.io/learn/series/faiss/product-quantization/) — PQ mechanics and measured memory/recall tradeoffs.
- [FAISS wiki](https://github.com/facebookresearch/faiss/wiki) — index catalog and the practical "which index should I use" guidance.
- [HNSW for Vector Search Explained and Implemented with Faiss — James Briggs](https://www.youtube.com/watch?v=QvKMwLjdK-s) — widely-watched video building HNSW intuition then code.
