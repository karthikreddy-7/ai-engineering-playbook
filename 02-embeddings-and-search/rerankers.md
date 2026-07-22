# Rerankers

> Bi-encoder vs cross-encoder, and two-stage retrieval.

## The interview answer

Embedding retrieval is a **bi-encoder**: query and document are encoded *separately* into fixed vectors, and relevance is approximated by their similarity. That separation is what makes it scalable — documents are embedded once, offline, and a query needs one model call plus an ANN lookup. But it's also the accuracy ceiling: each side is compressed to a single vector with no knowledge of the other, so the model can only measure "generally about the same topic," not "actually answers this question."

A **cross-encoder** (reranker) feeds the query and a candidate document *together* through one transformer. Every query token attends to every document token, so the model sees exact matches, negation, and whether the document addresses the query's intent — and outputs a calibrated relevance score. It's substantially more accurate, and completely unscalable as a retriever: scoring a query against 10M documents means 10M full forward passes, and nothing can be precomputed because the input is the *pair*.

Production systems get both via **two-stage retrieval**: stage 1, a fast retriever (vector or hybrid) over-fetches ~50–150 candidates optimizing *recall*; stage 2, the cross-encoder rescores just those candidates for *precision*, and the top 3–10 go into the LLM context. Typical cost is 50–200 ms extra latency for a large relevance gain — usually the single highest-leverage upgrade to a mediocre RAG pipeline, because it both fixes ordering and lets you send fewer, better chunks to the model.

## How it actually works

**Architecture difference, precisely.**

| | Bi-encoder | Cross-encoder |
|---|---|---|
| Input | query and doc encoded independently | one sequence: `[CLS] query [SEP] document` |
| Interaction | none until similarity op | full cross-attention at every layer |
| Output | two vectors → cosine/dot | single relevance logit/score |
| Precompute docs? | yes — the whole point | no — score depends on the pair |
| Query cost, N docs | 1 encode + ANN (~sub-linear) | N forward passes |
| Quality | topical similarity | fine-grained relevance (handles negation, "which one answers this") |

Why cross-encoders win on quality: the bi-encoder must anticipate every future query when compressing a document into one vector — an information bottleneck. The cross-encoder defers judgment until it sees the actual query and can compare token-by-token. Cross-encoders are typically trained on labeled relevance data (e.g. MS MARCO) as classifiers/regressors over pairs; listwise variants score candidates in context of each other.

**Two-stage retrieval mechanics.**
1. Retrieve top-K candidates (K = 50–150) with vector/hybrid search. K is a recall knob: the reranker cannot surface what stage 1 missed.
2. Score all (query, candidate) pairs with the cross-encoder — batched on GPU or a single API call taking the query + document list.
3. Take top-n (3–10) by reranker score into the prompt. Optionally threshold on the calibrated score to drop weak hits entirely — useful for "say I don't know" behavior.

**Late interaction (ColBERT) — the middle ground.** Encode documents to *per-token* vectors offline; at query time compute MaxSim: for each query token take its max similarity over the document's token vectors and sum. Token-level interaction (better than single-vector) with offline doc encoding (unlike a cross-encoder), at the price of storing hundreds of vectors per document. Worth naming in interviews as the third point on the accuracy/cost spectrum.

**Current options (2026).**

| Option | Type | Notes |
|---|---|---|
| Cohere Rerank 4.0 (pro/fast), 3.5 | API | multilingual (100+ langs); pro = accuracy, fast = latency; the common managed default |
| Voyage rerank-2.5 / lite | API | strong quality/latency; instruction-following variants |
| BAAI bge-reranker-v2-m3 | open, ~0.6B | Apache-2.0, multilingual, the standard self-host pick |
| Jina jina-reranker-v3 | open, ~0.6B | listwise — ranks candidates jointly in shared context |
| cross-encoder/ms-marco-MiniLM (sentence-transformers) | open, tiny | CPU-viable baseline; fine for modest quality bars |
| LLM-as-reranker (listwise prompting) | API | flexible, custom criteria; slowest and priciest — last resort or offline |

## Production concerns

- **Latency budget**: reranking 100 candidates adds ~50–200 ms (API or GPU-batched). Tune candidate count K — the latency/cost lever — by measuring where recall@K plateaus; reranking 1000 candidates rarely beats reranking the right 100.
- **Cost**: rerank APIs bill per query×candidates; at high QPS this rivals generation cost. Levers: smaller K, "fast/lite" model tiers, caching (query, doc)-scores for repeated queries, self-hosting bge on a modest GPU.
- **Document length**: cross-encoders have context limits and quality degrades on very long docs; rerank at chunk granularity, or use models with explicit long-doc handling/chunk-max aggregation.
- **Score semantics**: reranker scores are better calibrated than cosine similarity, so absolute thresholds ("drop below 0.2") are actually usable — but still validate per model/domain.
- **Failure isolation**: the reranker is a separate network/model dependency; on timeout, degrade gracefully to stage-1 ordering rather than failing retrieval.
- **Evaluation**: measure the delta — nDCG@10 / MRR with and without reranking on a golden set, plus end-to-end answer quality. If stage-1 recall@K is low, fix retrieval first; a reranker cannot rescue candidates that never arrived.

## Questions they ask

**Q: Bi-encoder vs cross-encoder — the core difference?**
Bi-encoder encodes query and doc independently into vectors, relevance ≈ vector similarity — precomputable, ANN-scalable, but no query-doc token interaction. Cross-encoder encodes the pair jointly with full cross-attention and outputs a relevance score — far more accurate, nothing precomputable, O(N) forward passes.

**Q: Why exactly are cross-encoders more accurate?**
The bi-encoder compresses each document into one vector *before* knowing the query — an information bottleneck that can only capture general topicality. The cross-encoder sees both texts at once, so attention can align specific tokens, catch negation, and judge whether the doc answers the actual question.

**Q: Why can't you just use a cross-encoder for retrieval?**
No index structure applies: the score is a function of the pair, so nothing about documents can be precomputed. 10M docs = 10M transformer passes per query — seconds-to-minutes of GPU per query vs milliseconds for ANN.

**Q: Describe two-stage retrieval and how you'd size each stage.**
Stage 1: fast retriever (hybrid/vector) fetches top-K for recall; stage 2: cross-encoder rescores K for precision; top 3–10 go to the LLM. Size K where stage-1 recall@K plateaus on a golden set (often 50–150); size final n by context budget and answer-quality evals.

**Q: Retrieval quality is poor. Reranker, better embeddings, or better chunking — how do you decide?**
Diagnose with recall@K of stage 1: if the right chunks are in the top-100 but not the top-5, a reranker fixes ordering cheaply. If they're not in the top-100 at all, reranking can't help — fix chunking, embeddings, or add hybrid search. Measure before buying.

**Q: What is late interaction / ColBERT?**
Store per-token embeddings offline; score by MaxSim (sum over query tokens of max similarity to doc tokens). Token-level matching without per-query doc encoding — between bi- and cross-encoder in both accuracy and cost, but storage-heavy (hundreds of vectors per doc).

**Q: When would you use an LLM as the reranker?**
When ranking criteria go beyond relevance (recency, source authority, "prefer official docs") or for low-QPS/offline pipelines — listwise prompting is flexible but 10–100× slower and pricier than a purpose-built cross-encoder, which wins for standard relevance at scale.

**Q: How do you evaluate whether the reranker is earning its latency?**
A/B on a golden set: nDCG@10/MRR uplift stage-1 vs reranked, then end-to-end answer correctness with the same context budget. Keep it if quality gain is material at acceptable p95 latency and cost; drop K until the gain starts eroding.

## Go deeper

- [Rerankers and Two-Stage Retrieval — Pinecone](https://www.pinecone.io/learn/series/rag/rerankers/) — the canonical applied writeup of why and how, with code.
- [Cross Encoders — Sentence Transformers docs](https://sbert.net/docs/cross_encoder/usage/usage.html) — reference open-source implementation and usage patterns.
- [Rerank — Cohere docs](https://docs.cohere.com/docs/rerank-overview) — a production rerank API: models, limits, integration shape.
- [Advanced RAG 04 — Reranking with Cross Encoders, and Cohere API — Sam Witteveen](https://www.youtube.com/watch?v=ZFbaA9eM0uo) — popular hands-on video comparing reranking approaches in a RAG pipeline.
