# Rapid Fire: Embeddings & Search

> Question → 3-line answer, flashcard style.

!!! info "Prerequisites"

    [Embeddings & Search](../02-embeddings-and-search/index.md) — work through the full section first. This deck strengthens recall
    of material you already understand; it will quietly fail you on material you don't.

## How to use this deck

Cover the answer. Read only the question. **Say your answer out loud, in full sentences**, as if
explaining it to someone who hasn't read the page. Then uncover and compare — not "did I know
it?" but *did I say it as cleanly as that?*

Recognising an answer feels almost identical to being able to produce one, and the two come apart
the moment you have to actually explain something. Anything you couldn't say fluently is a signal
to reread its full page, one click away below.

## Embeddings

**What is an embedding?**
A dense vector (typically 384–3072 dims) where semantic similarity maps to geometric closeness — produced by a model trained contrastively to pull related texts together and push unrelated ones apart. It's the bridge that lets "meaning" be searched with math.

**Do more dimensions mean better search?**
No — quality comes from training data and objective, not dimension count; a well-trained 768-dim model beats a mediocre 3072-dim one. More dims cost linearly in storage, memory, and query latency, so use the smallest model that passes your retrieval evals.

**What are Matryoshka embeddings?**
Embeddings trained so the leading dimensions carry most of the information, letting you truncate (e.g. 3072→512) with modest quality loss — OpenAI's text-embedding-3 exposes this via the `dimensions` parameter. Cuts storage and search cost proportionally.

**What happens when you switch embedding models?**
Vectors from different models live in incompatible spaces — you cannot mix them in one index. Migration means re-embedding the entire corpus: version your embeddings, build the new index alongside, and cut over blue/green.

## Similarity metrics

**Why is cosine similarity the default?**
It measures angle only, ignoring vector magnitude, which mostly encodes length/frequency artifacts rather than meaning. Most embedding models are trained with cosine and ship unit-normalized vectors.

**Cosine vs dot product vs euclidean — when do they differ?**
For unit-normalized vectors all three produce identical rankings (cosine = dot; euclidean is a monotone transform of it). They diverge only on unnormalized vectors, where dot product rewards magnitude — so the practical rule is: use the metric the model was trained with.

## ANN indexes

**Why approximate nearest neighbor search at all?**
Exact k-NN is a linear scan — O(N·d) per query — fine to roughly a million vectors, too slow beyond. ANN indexes trade a few points of recall for orders-of-magnitude lower latency.

**How does HNSW work?**
A multi-layer proximity graph: sparse upper layers for coarse long-range hops, denser lower layers for refinement. Search greedily descends from the top layer to layer 0, giving roughly logarithmic query time at high recall — the default index in most vector DBs.

**What do M, efConstruction, and efSearch control in HNSW?**
M = links per node (memory and graph quality; typical 16). efConstruction = candidate-list size at build time (build cost vs index quality; 64–200). efSearch = candidate-list size at query time — the live recall-vs-latency knob, and it must be ≥ k.

**HNSW vs IVF?**
IVF clusters vectors into `nlist` partitions and probes only the `nprobe` nearest at query time: cheap memory, fast builds, but recall drops sharply if the right cluster isn't probed. HNSW gives better recall/latency but holds a graph in RAM and builds slowly. IVF (+ quantization, often on disk) suits billion-scale; HNSW suits most production RAG.

**What is the recall/speed/memory triangle?**
You can optimize two of three: high recall + low latency requires RAM (HNSW over full-precision vectors); shrinking memory (quantization, disk-backed IVF) costs recall or speed. efSearch/nprobe slide you along the recall-latency curve at fixed memory.

**What is vector quantization?**
Compressing vectors: scalar (float32→int8, 4× smaller, ~1–3% recall loss), product quantization (subvectors mapped to codebook entries, 10–100× smaller), binary (1 bit/dim, 32× smaller). Aggressive quantization is paired with oversampling + rescoring against full-precision vectors.

## Hybrid search and reranking

**What is BM25 and why does it still matter?**
The classic lexical ranker: term frequency (with saturation) × inverse document frequency, with document-length normalization. It exactly matches IDs, error codes, names, and jargon — precisely the tokens embeddings blur — so it complements dense retrieval rather than competing with it.

**How does hybrid search with RRF work?**
Run BM25 and vector search in parallel, then merge with Reciprocal Rank Fusion: each doc scores Σ 1/(k + rank_i) across result lists, k≈60. Being rank-based, RRF needs no score normalization across incomparable scoring scales — which is why it's the default fusion method.

**Bi-encoder vs cross-encoder?**
A bi-encoder embeds query and document independently, so doc vectors are precomputable and searchable with ANN — fast but lossy. A cross-encoder feeds the (query, document) pair through full attention jointly — far more accurate, but must run per candidate, so it can't search a corpus.

**How do rerankers fit the pipeline?**
Retrieve top 50–100 cheaply (hybrid search), rerank them with a cross-encoder (Cohere Rerank, bge-reranker class), keep the top 5–10 for the LLM. Typically the biggest precision gain per unit of engineering effort in a RAG stack.

## Evaluation

**What is MTEB?**
The Massive Text Embedding Benchmark — 50+ datasets spanning retrieval, reranking, clustering, classification, and STS. For RAG, look at the retrieval slice, distrust the top of the leaderboard (contamination and overfitting are real), and always eval candidates on your own domain data.

**Which retrieval metrics do you report?**
Recall@k (did the right chunk make the top k — the ceiling on RAG quality), MRR (how high does the first relevant hit rank), nDCG (graded relevance across the list). Measure against a labeled golden set of query→relevant-chunk pairs.

_Full treatment: **[Embeddings & Search](../02-embeddings-and-search/index.md)** — the mechanisms behind every answer above._
