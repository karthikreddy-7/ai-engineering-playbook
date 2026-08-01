# Embeddings

> What embeddings are, how models produce them, dimensionality, MTEB, choosing a model.

!!! info "Prerequisites"

    - [How LLMs Work](../01-llm-fundamentals/how-llms-work.md) — transformers and attention at survival depth; embedding models are the same family of encoders.
    - [Tokens & Context Windows](../01-llm-fundamentals/tokens-and-context.md) — chunking and max-sequence limits only make sense once you know how text becomes tokens.

## The intuition

Imagine every document, paragraph, and query as a **point on a map** — not a flat map of cities, but a map with hundreds or thousands of axes. Similar meaning places points near each other. "Reset my password" sits close to "credential recovery procedure"; both sit far from "Q3 revenue forecast."

You do not draw the map by hand. An embedding model learns where each piece of text belongs so that **distance approximates relevance**. Finding the right documents stops being a string-matching problem and becomes a geometry problem: *which stored points are nearest this query point?*

That single move — meaning → fixed-length vector → nearest-neighbor lookup — is the foundation of modern retrieval, recommendations, deduplication, and a long list of "embed then classical ML" patterns.

!!! tip "Key insight"

    An embedding is not a "summary in numbers." It is a **coordinate** in a space the model shaped so that geometric nearness tracks semantic nearness. Everything downstream — ANN indexes, hybrid search, rerankers — is engineering on top of that geometry.

## Why it exists

Keyword search answers "which documents share these tokens?" That fails the moment users paraphrase, use synonyms, or ask in natural language while the corpus uses different words for the same idea.

Three hard constraints make learned vectors necessary:

1. **Exact tokens are a fragile match signal.** "PTO policy" and "vacation leave rules" share almost no surface form, yet they are the same intent for retrieval.
2. **You need a representation computers can compare at scale.** A fixed-length float vector turns every document and every query into the same kind of object, so one distance function ranks the whole corpus.
3. **You cannot hand-craft features for every domain.** Contrastive training on millions of pairs learns the geometry from data instead of from rules you invent and maintain.

The alternatives lose on different axes. **Pure keyword (BM25)** is cheap and excellent on exact IDs, but blind to paraphrase. **Hand-written taxonomies** need constant curation and never cover freestyle questions. **Stuffing the full corpus into an LLM context** does not scale past what fits, costs tokens on every query, and still does not give you a reusable index. Embeddings are the representation layer that makes semantic search, RAG, and "similar items" product features operational.

## The core idea

An embedding is a fixed-length vector of floats — typically 384 to 3072 dimensions — that represents the *meaning* of a piece of text as a point in high-dimensional space. The model is trained so that semantically similar texts land close together and unrelated texts land far apart, which turns "find relevant documents" into "find nearby vectors" — a geometry problem computers solve fast.

The models that produce them are transformer encoders trained with **contrastive learning**: the training data is millions of pairs that should match (question ↔ answer, title ↔ body, paraphrase ↔ paraphrase). The loss pulls matching pairs together and pushes non-matching pairs (other examples in the same batch) apart. The result is a space where distance approximates relevance.

Three practical facts complete the picture. First, the whole input is compressed into *one* vector, so a 500-token chunk and a 5-word query both become the same-sized vector — that lossy compression is why retrieval quality depends heavily on chunking. Second, embeddings from different models are **not comparable**: you must embed queries and documents with the same model and version, and changing models means re-embedding the entire corpus. Third, choosing a model is an empirical decision — start from the MTEB leaderboard as a shortlist, then evaluate on your own data, because leaderboard rank does not guarantee rank on your domain.

## How it actually works

From raw text to a searchable vector, the path is short to describe and full of production traps:

```mermaid
flowchart TD
    TXT["input text<br/>query or chunk"] --> TOK["tokenize<br/>within model max length"]
    TOK --> ENC["transformer encoder<br/>one vector per token"]
    ENC --> POOL["pooling<br/>mean / CLS / last-token"]
    POOL --> NORM["L2 normalize<br/>unit length"]
    NORM --> VEC["fixed vector<br/>384–3072 dims"]
    VEC --> USE{"downstream use"}
    USE --> IDX[("vector index<br/>store + ANN")]
    USE --> CLS["classifier / kNN<br/>other ML"]
    USE --> CMP["compare to<br/>other vectors"]

    classDef primary fill:#4C5BD4,stroke:#3644B0,color:#ffffff,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px
    class ENC,POOL,NORM,VEC primary
    class TXT,TOK,USE,CLS,CMP support
    class IDX store
```

**Architecture.** A transformer encoder (BERT-style, or increasingly an LLM decoder backbone) produces one contextual vector per token. A **pooling** step collapses these into a single vector: mean pooling over tokens, the [CLS] token, or last-token pooling for decoder-based models. The output is usually L2-normalized to unit length. (How that normalization interacts with [similarity metrics](similarity-metrics.md) matters when you choose cosine vs dot product.)

**Contrastive training, one level down.** The dominant loss is InfoNCE / MultipleNegativesRankingLoss: for a batch of (query, positive) pairs, every other positive in the batch serves as a negative. The model maximizes similarity of true pairs relative to all in-batch negatives — which is why large batch sizes help (more, harder negatives). Training typically runs in two stages:

1. **Weakly-supervised pretraining** on billions of naturally-occurring pairs (title/body, question/answer from forums, citation pairs).
2. **Supervised fine-tuning** on labeled relevance data with **hard negatives** — documents that look topically similar but are wrong — mined by running retrieval and picking high-ranking non-answers. Hard negatives are what teach the model fine distinctions.

!!! tip "Key insight"

    In-batch negatives are free hardness: every other positive in the batch is a wrong answer for this query. Larger batches mean more negatives per update, which is why batch size is a first-class training hyperparameter for embedding models — not just a throughput detail.

**Asymmetry and instructions.** Queries and documents differ in length and style, so many models train with prefixes (`query:` / `passage:`) or free-text task instructions. Omitting the required prefix at inference silently degrades quality — a classic production bug.

!!! warning "Common misconception"

    "Same model family, same dimension, so vectors are interchangeable" is false. Different models — and even different *versions* of the same model — define different geometries. Mixing them is not a soft degradation; it is comparing coordinates from unrelated maps.

**Dimensionality tradeoffs.** More dimensions = more capacity, but cost scales linearly everywhere:

| Dimensions | Typical models | Storage per 1M vectors (float32) |
|---|---|---|
| 384 | all-MiniLM-L6-v2 | ~1.5 GB |
| 768–1024 | bge, e5, Cohere | ~3–4 GB |
| 1536 | text-embedding-3-small | ~6 GB |
| 3072–4096 | text-embedding-3-large, LLM-based | ~12–16 GB |

Storage = dims × 4 bytes × count (before index overhead); distance computation and index memory scale with dims too. Quality gains flatten well before 4096 — dimension count is a cost knob more than a quality knob. At large N, that cost is why [ANN indexes](ann-indexes.md) and quantization become non-optional.

**Matryoshka embeddings (MRL).** Trained with the loss applied simultaneously at several prefix lengths (e.g. 768, 512, 256, 128, 64), forcing the most important information into the earliest dimensions. You can then **truncate** a stored embedding to the first N dims (and re-normalize) and keep most quality — an MRL model at ~8% of full size retains ~98% of performance. OpenAI's `text-embedding-3` models expose this as the `dimensions` API parameter; `text-embedding-3-large` truncated to 256 dims still beats the older ada-002 at 1536. Enables adaptive retrieval: coarse search over short vectors, rescore top candidates with full vectors.

**Choosing a model — the actual procedure.**
1. **Filter** MTEB by hard constraints: language(s), max sequence length (512 vs 8k+ tokens changes your chunking strategy), dimensions, license (self-host vs API), price.
2. **Shortlist 2–4**: as of 2026 that usually means one API model (Gemini embedding, OpenAI text-embedding-3, Cohere embed-v4, Voyage) and one open model (Qwen3-Embedding, bge/e5 family). Note MTEB was revised (v2) — scores across versions are not comparable, and top labs partly train on retrieval data similar to the benchmark, so treat rankings as a shortlist, not a verdict.
3. **Evaluate on your own golden set**: 50–200 real queries with known relevant chunks; measure recall@k and nDCG@k per model. Domain shift (legal, medical, code, internal jargon) routinely reorders the leaderboard.

## The flows

| Flow | Sequence | When it applies | What breaks it |
|---|---|---|---|
| **Offline corpus ingest** | parse → chunk → apply model prefixes → embed batch → L2-normalize if required → write vectors + metadata to the index | Building or refreshing a searchable corpus | Silent truncation past max tokens; wrong prefix; model version drift between batches |
| **Online query embed** | receive query → same prefix/instructions as indexing → one embed call → same normalization → hand vector to ANN / hybrid | Every retrieval request | Query path uses a different model, version, or prefix than the index |
| **Model migration / dual-write** | spin up new index (or new namespace) → re-embed full corpus with new model → dual-serve or shadow-query → cut over atomically → retire old vectors | Model upgrade, provider change, dimension change | Partial re-embed; comparing old and new vectors in one space; cutover without a rollback path |
| **Matryoshka adaptive retrieval** | store full (or long-prefix) vectors → search truncated prefixes for candidates → rescore shortlist with full dimensions | Cost-sensitive large corpora where MRL models are in use | Truncating without re-normalizing; rescoring with a different metric than training |

On [the governed enterprise platform](../index.md#the-running-example), offline ingest is a scheduled pipeline over internal wikis and policy PDFs; online query embed is a single hop on the request path before entitlement-filtered vector search. Model migrations are treated as versioned dual-write jobs, not silent API upgrades.

## A worked example

Consider a platform where employees ask policy questions over ~10k internal documents. Trace one chunk and one query.

**Document side (offline).** A 1,200-token expense-policy section is chunked to ~400 tokens with overlap. One chunk reads, roughly: *"International travel requires pre-approval above the threshold; per-diem rates update annually…"* (~90 words, ~120 tokens after tokenization).

| Step | Value |
|---|---|
| Model | 1024-dim API embedding model, max 8k tokens |
| Prefix | `passage:` (as required by the model card) |
| Output | 1024 float32 values, already L2-normalized by the API |
| Storage | 1024 × 4 = 4,096 bytes raw; plus metadata `{doc_id, version, effective_date, acl}` |
| Index write | Vector + metadata into HNSW; same text into BM25 for [hybrid search](hybrid-search.md) |

**Query side (online).** Employee asks: *"Does international travel still need pre-approval?"*

| Step | Value |
|---|---|
| Prefix | `query:` (must match training asymmetry) |
| Embed latency | ~20–40 ms via API |
| Vector | 1024 dims, unit norm |
| Retrieval | ANN top-50 → optional [reranker](rerankers.md) → top 5 into the LLM prompt |

Scores are model-specific; a cosine of 0.82 is not "universally good" — it is only meaningful relative to this model's distribution on this corpus. (See [similarity metrics](similarity-metrics.md).)

!!! warning "What each omission looks like in production"

    - **No chunking (embed the whole 50-page PDF as one vector)** → one point tries to represent every topic; retrieval returns a blob that mentions travel somewhere but not the clause you need.
    - **Wrong or missing `query:` / `passage:` prefix** → still returns neighbors, but ranks are quietly worse; no exception, no alert.
    - **Embed query with model v2 while the corpus is still v1** → geometrically meaningless neighbors; often "confidently irrelevant" top hits.
    - **Text longer than max tokens, truncated at the API** → the policy exception in the tail never enters the vector; that clause is unsearchable.
    - **Truncate a Matryoshka vector and forget to re-normalize** → unit-norm assumptions in the index break; rankings skew.

## Common drill-downs

These are the questions a careful engineer asks one level down once the core idea is clear.

**What is an embedding, in one sentence?**
A learned fixed-length vector representation of content where geometric proximity approximates semantic similarity, enabling meaning-based search via nearest-neighbor lookup.

**How are embedding models trained?**
Contrastive learning on massive pair datasets: pull true (query, positive) pairs together, push in-batch and mined hard negatives apart (InfoNCE-style loss). Usually weakly-supervised pretraining on web-scale pairs, then fine-tuning with hard negatives.

**Can you compare vectors from two different embedding models?**
No — each model defines its own space; even same-dimension vectors from different models (or versions) are geometrically unrelated. Same model, same version, same preprocessing for both sides of every comparison.

**What are Matryoshka embeddings and why do they matter?**
Models trained with loss at multiple prefix dimensions, so truncating a vector to its first N dims keeps most quality. They let you cut storage and search cost several-fold post-hoc (e.g. OpenAI's `dimensions` parameter) and enable coarse-search-then-rescore retrieval.

**How would you choose an embedding model for a new project?**
Filter MTEB by language, context length, license, and cost; shortlist one API and one open model; then benchmark recall@k/nDCG on a golden set of your own queries — MTEB rank is a prior, not a decision.

**Why does a bigger embedding dimension not always help?**
Quality gains saturate while storage, memory, and distance-computation cost grow linearly with dims; past ~1–3k dims you mostly buy cost, not recall. Measured recall on your data decides.

**What happens if you embed a document longer than the model's context window?**
The tail is truncated — silently, in most stacks — so its content becomes unsearchable. That's why chunking to within the model's limit is enforced upstream of embedding.

**Your retrieval quality dropped after a "routine" model upgrade. What happened?**
Query and document embeddings now come from different spaces — the corpus was embedded with the old model. Any model change requires re-embedding everything and cutting over atomically (or dual-indexing during migration).

## Production concerns

- **Model lock-in**: vectors are useless without the exact model that made them. A model swap or provider deprecation forces a full corpus re-embed — budget for it (tokens × price) and design the pipeline to support versioned, dual-write re-indexing with cutover. (Related: [reliability](../07-production/reliability.md) for cutover and fallback patterns.)
- **Cost**: API embedding is cheap per call (order of $0.02–$0.13 per 1M tokens for OpenAI's text-embedding-3 tier) but re-embedding 100M chunks is not; self-hosting shifts cost to GPUs and ops. See [cost](../07-production/cost.md).
- **Latency**: query-time embedding adds one network hop (typically tens of ms via API); batch document embedding is throughput-bound — batch requests, parallelize, respect rate limits. See [latency](../07-production/latency.md).
- **Input limits**: text beyond the model's max tokens is truncated silently — enforce chunk sizes upstream or you index half-empty meaning. Chunking strategy is covered in [ingestion and chunking](../04-rag/ingestion-and-chunking.md).
- **Normalization and prefixes** must be identical between indexing and querying; drift here produces quietly-bad retrieval that no error log will show.
- **Storage math compounds**: dims × 4 bytes × chunks × replicas, plus index overhead. Matryoshka truncation and quantization (see [ann-indexes.md](ann-indexes.md)) are the levers.
- **Observability**: track embedding model ID and version as first-class fields on every vector and every query log so you can detect space mismatch. See [observability](../07-production/observability.md).

## Test yourself

??? question "You embedded 2M support articles with model A. Product wants model B 'because MTEB rank is higher.' What is the full migration plan, and what fails if you only change the query-side model?"

    Plan: (1) freeze model B version and preprocessing (prefixes, max length, dimensions, normalization); (2) re-embed the full corpus into a new index or namespace; (3) dual-write new docs to both; (4) shadow-query a golden set on both indexes and compare recall@k / nDCG; (5) cut over query traffic atomically; (6) retire A. Budget = 2M × tokens-per-doc × price, plus build time for the ANN index. If you only switch the query encoder to B while documents remain A, every distance is cross-space noise — neighbors look plausible in UI terms ("we got results") but relevance collapses. There is no partial compatibility between embedding spaces.

??? question "A teammate says 'use 3072 dimensions for maximum quality.' When is that the wrong call?"

    When storage, RAM for HNSW, and distance cost dominate and measured quality has already saturated. Storage and memory scale linearly with dims; quality gains flatten well before 4096. On a golden set, compare 768 / 1536 / 3072 (or Matryoshka truncations of a large model). If recall@10 moves 0.5 points while memory doubles, you bought cost. Prefer MRL truncation or a smaller model validated on *your* domain over "biggest dimension on the leaderboard."

??? question "Retrieval works in staging and fails in production after a model card update that added required task instructions. Diagnose."

    Classic asymmetry bug: indexing or querying omitted the new instruction/prefix while the other path still uses the old format — or only one environment was updated. The system still returns top-k (no hard error); quality drops because the model was trained to expect asymmetric inputs. Fix: version the full embed config (model ID, instruction template, normalize flag) as a single artifact used by both offline and online paths; add a canary that embeds a fixed pair and checks score drift after deploys.

??? question "Why do hard negatives matter more than simply 'more training data' for fine-grained retrieval?"

    Easy negatives (random docs) only teach coarse separation: sports vs finance. Hard negatives — topically similar but wrong answers mined from a first-stage retriever — force the model to separate "about the same topic" from "actually answers this question." Without them, the space collapses near-misses together and your ANN top-10 fills with related-but-useless chunks. That is exactly the failure mode a later [reranker](rerankers.md) tries to fix at query time; hard-negative fine-tuning reduces how much the reranker must clean up.

??? question "On the governed enterprise platform, a new embedding model is 15% better on public MTEB retrieval. Legal and medical internal jargon dominate the corpus. Do you adopt it?"

    Not on MTEB alone. Domain shift routinely reorders the leaderboard. Build a golden set of 50–200 real internal queries with labeled relevant chunks (entitlement-aware), measure recall@k and nDCG@k for current vs candidate, and check max sequence length against your chunking strategy. If the candidate wins on the golden set *and* passes cost/latency/license constraints, migrate with dual-write. If it only wins on MTEB, keep the current model — leaderboard rank is a shortlist prior, not a production decision.

## Go deeper

- [MTEB Leaderboard — Hugging Face](https://huggingface.co/spaces/mteb/leaderboard) — the standard embedding benchmark; filter, don't just sort.
- [Matryoshka Representation Learning — Kusupati et al.](https://arxiv.org/abs/2205.13147) — the MRL paper.
- [Introduction to Matryoshka Embedding Models — Hugging Face blog](https://huggingface.co/blog/matryoshka) — training mechanics plus measured truncation results.
- [OpenAI Embeddings guide](https://developers.openai.com/api/docs/guides/embeddings) — the `dimensions` parameter and canonical use cases.
- [Sentence Transformers documentation](https://sbert.net/) — the reference open-source stack for training and serving embedding models.
- [The Illustrated Word2vec — Jay Alammar](https://jalammar.github.io/illustrated-word2vec/) — the classic visual intuition for embedding spaces.
- [Word Embedding and Word2Vec, Clearly Explained!!! — StatQuest with Josh Starmer](https://www.youtube.com/watch?v=viZrOnJclY0) — the canonical beginner-to-solid video on how embedding training shapes the space.

## Where this connects

- [Similarity metrics](similarity-metrics.md) — once you have vectors, which distance you use (and whether they are normalized) decides ranking.
- [ANN indexes](ann-indexes.md) — exact scan does not scale; HNSW/IVF/quantization make "find nearby" fast.
- [The RAG pipeline](../04-rag/rag-pipeline.md) — embeddings are the representation layer inside offline ingest and online retrieve.
- [Embeddings beyond RAG](embeddings-beyond-rag.md) — classification, recsys, dedupe, and anomaly detection reuse the same vectors.
