# Rerankers

> Bi-encoder vs cross-encoder, and two-stage retrieval.

!!! info "Prerequisites"

    - [Embeddings](embeddings.md) — bi-encoder retrieval is what produces the candidate pool.
    - [Hybrid search](hybrid-search.md) — production stage-1 is often dense + BM25 fused, not dense alone.
    - [ANN indexes](ann-indexes.md) — why stage-1 can scan millions of vectors in milliseconds.

## The intuition

First-stage retrieval is a **speed-dating** setup: each document wrote a short bio (one vector) ahead of time; the query writes its own bio; you match bios that sound similar. That scales — bios are precomputed — but it is shallow. Two people can share topics and still be a bad answer to the actual question.

A **reranker** sits both people in the same room and lets them talk. The model reads the query and the document *together*, token by token, and only then scores relevance. That is far more accurate and far too expensive to do with every document in the warehouse.

So production systems use **two stages**: a cheap wide net (bi-encoder / hybrid) for recall, then an expensive careful read (cross-encoder) for precision on ~50–150 candidates. The top handful go to the LLM.

!!! tip "Key insight"

    The bi-encoder's accuracy ceiling is structural: each side is compressed **without seeing the other**. The cross-encoder removes that bottleneck by scoring the *pair*. Two-stage retrieval is how you buy that accuracy without paying N transformer passes over the whole corpus.

## Why it exists

Embedding similarity answers "are these roughly about the same topic?" Product answers need "does this chunk actually answer *this* question?"

Hard constraints:

1. **Single-vector compression is lossy.** Negation, constraint details, and "which of these policies applies" need token-level interaction the bi-encoder never computes at query time.
2. **Cross-encoders do not index.** The score is a function of the pair; nothing about documents can be fully precomputed. 10M docs ⇒ 10M forward passes per query — unusable as a sole retriever.
3. **LLM context is scarce.** Stuffing 50 mediocre chunks wastes tokens, confuses the model, and raises cost; 5 sharp chunks usually win.
4. **Stage-1 recall bounds stage-2.** A reranker cannot promote a document that never entered the candidate set.

Alternatives lose. **Larger bi-encoders only** help but keep the independent-encoding bottleneck. **Cross-encoder-only retrieval** does not scale. **Skipping rerank and sending raw top-5 cosine hits** is the common mediocre RAG baseline — often the single highest-leverage upgrade is adding stage-2.

## The core idea

Embedding retrieval is a **bi-encoder**: query and document are encoded *separately* into fixed vectors, and relevance is approximated by their similarity. That separation is what makes it scalable — documents are embedded once, offline, and a query needs one model call plus an ANN lookup. But it's also the accuracy ceiling: each side is compressed to a single vector with no knowledge of the other, so the model can only measure "generally about the same topic," not "actually answers this question."

A **cross-encoder** (reranker) feeds the query and a candidate document *together* through one transformer. Every query token attends to every document token, so the model sees exact matches, negation, and whether the document addresses the query's intent — and outputs a calibrated relevance score. It's substantially more accurate, and completely unscalable as a retriever: scoring a query against 10M documents means 10M full forward passes, and nothing can be precomputed because the input is the *pair*.

Production systems get both via **two-stage retrieval**: stage 1, a fast retriever (vector or hybrid) over-fetches ~50–150 candidates optimizing *recall*; stage 2, the cross-encoder rescores just those candidates for *precision*, and the top 3–10 go into the LLM context. Typical cost is 50–200 ms extra latency for a large relevance gain — usually the single highest-leverage upgrade to a mediocre RAG pipeline, because it both fixes ordering and lets you send fewer, better chunks to the model.

## How it actually works

Two-stage funnel from corpus to prompt:

```mermaid
flowchart TD
    CORP[("corpus<br/>millions of chunks")] --> S1["stage 1<br/>bi-encoder / hybrid ANN"]
    Q["user query"] --> S1
    S1 --> CAND["candidates<br/>K = 50–150"]
    CAND --> S2["stage 2<br/>cross-encoder pairs"]
    Q --> S2
    S2 --> TOP["top n = 3–10<br/>by relevance score"]
    TOP --> LLM["LLM context"]
    S1 --> MISS["relevant doc<br/>not in top-K"]
    MISS --> DEAD["reranker cannot<br/>recover it"]
    S2 --> DROP["topical near-misses<br/>pushed down"]

    classDef primary fill:#4C5BD4,stroke:#3644B0,color:#ffffff,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px
    class S1,S2,TOP primary
    class Q,CAND,LLM,DROP support
    class CORP store
    class MISS,DEAD danger
```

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

!!! tip "Key insight"

    Retrieve→rerank is the same funnel shape as web search: **cheap high-recall first, expensive high-precision second.** Get the order wrong and you either lose the answer forever (narrow first) or blow the latency budget (expensive first).

**Two-stage retrieval mechanics.**
1. Retrieve top-K candidates (K = 50–150) with vector/[hybrid](hybrid-search.md) search. K is a recall knob: the reranker cannot surface what stage 1 missed.
2. Score all (query, candidate) pairs with the cross-encoder — batched on GPU or a single API call taking the query + document list.
3. Take top-n (3–10) by reranker score into the prompt. Optionally threshold on the calibrated score to drop weak hits entirely — useful for "say I don't know" behavior.

**Late interaction (ColBERT) — the middle ground.** Encode documents to *per-token* vectors offline; at query time compute MaxSim: for each query token take its max similarity over the document's token vectors and sum. Token-level interaction (better than single-vector) with offline doc encoding (unlike a cross-encoder), at the price of storing hundreds of vectors per document. Worth naming as the third point on the accuracy/cost spectrum.

**Current options (2026).**

| Option | Type | Notes |
|---|---|---|
| Cohere Rerank 4.0 (pro/fast), 3.5 | API | multilingual (100+ langs); pro = accuracy, fast = latency; the common managed default |
| Voyage rerank-2.5 / lite | API | strong quality/latency; instruction-following variants |
| BAAI bge-reranker-v2-m3 | open, ~0.6B | Apache-2.0, multilingual, the standard self-host pick |
| Jina jina-reranker-v3 | open, ~0.6B | listwise — ranks candidates jointly in shared context |
| cross-encoder/ms-marco-MiniLM (sentence-transformers) | open, tiny | CPU-viable baseline; fine for modest quality bars |
| LLM-as-reranker (listwise prompting) | API | flexible, custom criteria; slowest and priciest — last resort or offline |

!!! warning "Common misconception"

    "Add a reranker" is not a fix for bad stage-1 recall. If the right chunk is not in the top-K, stage-2 only reorders failure. Measure stage-1 recall@K before buying latency.

## The flows

| Flow | Sequence | When it applies | What breaks it |
|---|---|---|---|
| **Happy path two-stage** | hybrid/vector top-K → batch cross-encode pairs → sort → top-n to LLM | Default quality-sensitive RAG | K too small; stage-1 miss; reranker timeout without degrade |
| **Abstain / threshold path** | rerank → drop candidates below calibrated score → if empty, refuse or "I don't know" | High-stakes answers where weak context is worse than no context | Uncalibrated thresholds; treating bi-encoder cosine as if it were reranker-calibrated |
| **Degraded stage-1 only** | reranker timeout/error → serve stage-1 order (or hybrid RRF order) | Partial outages | Fail-closed on rerank errors; no fallback ranking |
| **Offline / LLM listwise** | retrieve K → prompt an LLM to order with custom criteria | Low QPS, editorial rules (authority, recency), batch jobs | High QPS online path; cost explosion |
| **Late-interaction serve** | MaxSim over precomputed token vectors → optional cross-encoder on shortlist | When single-vector stage-1 is too weak but full cross-encode of K is too costly | Storage blowup (hundreds of vectors per doc) |

On [the governed enterprise platform](../index.md#the-running-example), the online path is hybrid top-100 → managed or self-hosted cross-encoder → top 5 entitlement-safe chunks into the generator, with degrade-to-hybrid-order if the rerank dependency fails.

## A worked example

Employee query on the platform:

> *"Does the new expense policy still cover international travel?"*

**Stage 1 (hybrid, K=50)** returns chunks including:

| Rank | Chunk topic | Why stage-1 liked it |
|---|---|---|
| 1 | International travel pre-approval | true answer |
| 2 | Domestic mileage reimbursement | shared token "travel" |
| 3 | Per-diem tables 2026 | related policy |
| … | … | … |
| 17 | Old draft international policy | semantic near-dupe, wrong version |

**Stage 2 (cross-encoder)** scores each (query, chunk) pair jointly (~100–150 ms for 50 pairs via API/GPU batch). Illustrative scores:

| Chunk | Rerank score | Outcome |
|---|---|---|
| International travel pre-approval | 0.91 | keep |
| Per-diem tables 2026 | 0.74 | keep |
| Domestic mileage | 0.22 | drop from top-5 |
| Old draft | 0.48 | demoted; version metadata filter should have removed it earlier |

**Prompt packing:** top 5 by rerank (~2,000 tokens) + "answer only from context; cite chunks." Generator answers with pre-approval + per-diem change, citing the right chunks.

Latency budget sketch: embed ~20 ms + ANN/BM25 ~30 ms + fuse ~1 ms + rerank ~120 ms + generate ~2 s → retrieval still a minority of end-to-end time.

!!! warning "What each omission looks like in production"

    - **No reranker** → domestic mileage stays high; model sees conflicting numbers and hedges or picks wrong.
    - **K=10 only** → true chunk at stage-1 rank 17 never enters; reranker rearranges a bad set.
    - **Rerank 1,000 candidates** → latency/cost spike with little gain past the recall plateau.
    - **No degrade path** → rerank API blip fails the whole answer path though stage-1 was fine.
    - **Rerank whole documents of 20k tokens** → context truncation inside the cross-encoder; score noise. Rerank **chunks**, or use long-doc aggregation strategies.

## Common drill-downs

These are the questions a careful engineer asks one level down when precision stalls.

**Bi-encoder vs cross-encoder — the core difference?**
Bi-encoder encodes query and doc independently into vectors, relevance ≈ vector similarity — precomputable, ANN-scalable, but no query-doc token interaction. Cross-encoder encodes the pair jointly with full cross-attention and outputs a relevance score — far more accurate, nothing precomputable, O(N) forward passes.

**Why exactly are cross-encoders more accurate?**
The bi-encoder compresses each document into one vector *before* knowing the query — an information bottleneck that can only capture general topicality. The cross-encoder sees both texts at once, so attention can align specific tokens, catch negation, and judge whether the doc answers the actual question.

**Why can't you just use a cross-encoder for retrieval?**
No index structure applies: the score is a function of the pair, so nothing about documents can be precomputed. 10M docs = 10M transformer passes per query — seconds-to-minutes of GPU per query vs milliseconds for ANN.

**Describe two-stage retrieval and how you'd size each stage.**
Stage 1: fast retriever (hybrid/vector) fetches top-K for recall; stage 2: cross-encoder rescores K for precision; top 3–10 go to the LLM. Size K where stage-1 recall@K plateaus on a golden set (often 50–150); size final n by context budget and answer-quality evals.

**Retrieval quality is poor. Reranker, better embeddings, or better chunking — how do you decide?**
Diagnose with recall@K of stage 1: if the right chunks are in the top-100 but not the top-5, a reranker fixes ordering cheaply. If they're not in the top-100 at all, reranking can't help — fix chunking, embeddings, or add hybrid search. Measure before buying.

**What is late interaction / ColBERT?**
Store per-token embeddings offline; score by MaxSim (sum over query tokens of max similarity to doc tokens). Token-level matching without per-query doc encoding — between bi- and cross-encoder in both accuracy and cost, but storage-heavy (hundreds of vectors per doc).

**When would you use an LLM as the reranker?**
When ranking criteria go beyond relevance (recency, source authority, "prefer official docs") or for low-QPS/offline pipelines — listwise prompting is flexible but 10–100× slower and pricier than a purpose-built cross-encoder, which wins for standard relevance at scale.

**How do you evaluate whether the reranker is earning its latency?**
A/B on a golden set: nDCG@10/MRR uplift stage-1 vs reranked, then end-to-end answer correctness with the same context budget. Keep it if quality gain is material at acceptable p95 latency and cost; drop K until the gain starts eroding.

## Production concerns

- **Latency budget**: reranking 100 candidates adds ~50–200 ms (API or GPU-batched). Tune candidate count K — the latency/cost lever — by measuring where recall@K plateaus; reranking 1000 candidates rarely beats reranking the right 100. See [latency](../07-production/latency.md).
- **Cost**: rerank APIs bill per query×candidates; at high QPS this rivals generation cost. Levers: smaller K, "fast/lite" model tiers, caching (query, doc)-scores for repeated queries, self-hosting bge on a modest GPU. See [cost](../07-production/cost.md).
- **Document length**: cross-encoders have context limits and quality degrades on very long docs; rerank at chunk granularity, or use models with explicit long-doc handling/chunk-max aggregation. Chunk design: [ingestion and chunking](../04-rag/ingestion-and-chunking.md).
- **Score semantics**: reranker scores are better calibrated than cosine similarity, so absolute thresholds ("drop below 0.2") are actually usable — but still validate per model/domain. Contrast with [similarity metrics](similarity-metrics.md).
- **Failure isolation**: the reranker is a separate network/model dependency; on timeout, degrade gracefully to stage-1 ordering rather than failing retrieval. See [reliability](../07-production/reliability.md).
- **Evaluation**: measure the delta — nDCG@10 / MRR with and without reranking on a golden set, plus end-to-end answer quality. If stage-1 recall@K is low, fix retrieval first; a reranker cannot rescue candidates that never arrived. See [RAG evaluation](../04-rag/rag-evaluation.md) and [evals and testing](../07-production/evals-and-testing.md).

## Test yourself

??? question "nDCG@10 barely moves after adding a reranker, but you were sure stage-1 ordering was messy. What measurements do you pull next?"

    Measure **stage-1 recall@K** for the same K you rerank. If recall@100 is already low, the reranker is reordering a set that lacks the gold chunks — fix hybrid search, chunking, or embeddings first. If recall@100 is high but recall@10 is low, reranking should help; then check whether the cross-encoder domain-mismatches (language, jargon), whether you are truncating long chunks, or whether your gold labels disagree with "relevance" as the model learned it.

??? question "p95 latency jumps 300 ms after rerank-100. Product allows +100 ms. What do you change before abandoning the idea?"

    Reduce K to the recall plateau (often 50–80 beats 100 once measured). Switch to a "fast/lite" rerank tier. Batch efficiently; cache repeated (query, doc_id) scores. Self-host a small cross-encoder on GPU if API overhead dominates. Parallelize stage-1 arms so rerank starts sooner. Only drop rerank if quality uplift at the allowed budget is immaterial on golden + online metrics.

??? question "Why might listwise Jina-style rerankers and pointwise cross-encoders disagree on the same candidate set?"

    Pointwise models score each pair independently; listwise models see candidates **jointly** and can suppress near-duplicates or enforce relative ordering under shared context. On redundant corpora (many near-duplicate policy chunks), listwise behavior can diversify the top-n. On clean disjoint candidates, both often agree. Evaluate on *your* redundancy profile rather than assuming one is universally better.

??? question "A teammate proposes replacing hybrid stage-1 with cross-encoder-only over the full corpus 'for maximum quality.' Respond with scaling math."

    10M chunks × one forward pass each is on the order of millions of transformer inferences per query — seconds to minutes of GPU, not the tens of milliseconds hybrid+ANN needs. Cross-encoders have no ANN shortcut because the input is the pair. Two-stage exists exactly because quality and scalability are optimized at different stages. Keep cross-encoding on K≪N.

??? question "When is LLM-as-reranker justified on the governed enterprise platform?"

    When ranking criteria are **policy-shaped**, not pure relevance: prefer final over draft, prefer HR source of truth, prefer documents the user is entitled to with higher trust tiers, or apply temporary legal holds. Use it offline or at low QPS; for standard relevance at interactive QPS, a purpose-built cross-encoder is typically 10–100× cheaper and faster. Always keep human-approval or audit trails when the reorder affects regulated answers.

## Go deeper

- [Rerankers and Two-Stage Retrieval — Pinecone](https://www.pinecone.io/learn/series/rag/rerankers/) — the canonical applied writeup of why and how, with code.
- [Cross Encoders — Sentence Transformers docs](https://sbert.net/docs/cross_encoder/usage/usage.html) — reference open-source implementation and usage patterns.
- [Rerank — Cohere docs](https://docs.cohere.com/docs/rerank-overview) — a production rerank API: models, limits, integration shape.
- [Advanced RAG 04 — Reranking with Cross Encoders, and Cohere API — Sam Witteveen](https://www.youtube.com/watch?v=ZFbaA9eM0uo) — popular hands-on video comparing reranking approaches in a RAG pipeline.

## Where this connects

- [Hybrid search](hybrid-search.md) — the usual stage-1 that maximizes complementary recall before you rerank.
- [The RAG pipeline](../04-rag/rag-pipeline.md) — where rerank sits between retrieve and augment/generate.
- [RAG evaluation](../04-rag/rag-evaluation.md) — how to prove the reranker earned its latency with nDCG/MRR and answer metrics.
- [Latency](../07-production/latency.md) — budgeting the 50–200 ms stage-2 tax against generation.
