# Embeddings

> What embeddings are, how models produce them, dimensionality, MTEB, choosing a model.

## The interview answer

An embedding is a fixed-length vector of floats — typically 384 to 3072 dimensions — that represents the *meaning* of a piece of text as a point in high-dimensional space. The model is trained so that semantically similar texts land close together and unrelated texts land far apart, which turns "find relevant documents" into "find nearby vectors" — a geometry problem computers solve fast.

The models that produce them are transformer encoders trained with **contrastive learning**: the training data is millions of pairs that should match (question ↔ answer, title ↔ body, paraphrase ↔ paraphrase). The loss pulls matching pairs together and pushes non-matching pairs (other examples in the same batch) apart. The result is a space where distance approximates relevance.

Three practical facts complete the answer. First, the whole input is compressed into *one* vector, so a 500-token chunk and a 5-word query both become the same-sized vector — that lossy compression is why retrieval quality depends heavily on chunking. Second, embeddings from different models are **not comparable**: you must embed queries and documents with the same model and version, and changing models means re-embedding the entire corpus. Third, choosing a model is an empirical decision — start from the MTEB leaderboard as a shortlist, then evaluate on your own data, because leaderboard rank does not guarantee rank on your domain.

## How it actually works

**Architecture.** A transformer encoder (BERT-style, or increasingly an LLM decoder backbone) produces one contextual vector per token. A **pooling** step collapses these into a single vector: mean pooling over tokens, the [CLS] token, or last-token pooling for decoder-based models. The output is usually L2-normalized to unit length.

**Contrastive training, one level down.** The dominant loss is InfoNCE / MultipleNegativesRankingLoss: for a batch of (query, positive) pairs, every other positive in the batch serves as a negative. The model maximizes similarity of true pairs relative to all in-batch negatives — which is why large batch sizes help (more, harder negatives). Training typically runs in two stages:

1. **Weakly-supervised pretraining** on billions of naturally-occurring pairs (title/body, question/answer from forums, citation pairs).
2. **Supervised fine-tuning** on labeled relevance data with **hard negatives** — documents that look topically similar but are wrong — mined by running retrieval and picking high-ranking non-answers. Hard negatives are what teach the model fine distinctions.

**Asymmetry and instructions.** Queries and documents differ in length and style, so many models train with prefixes (`query:` / `passage:`) or free-text task instructions. Omitting the required prefix at inference silently degrades quality — a classic production bug.

**Dimensionality tradeoffs.** More dimensions = more capacity, but cost scales linearly everywhere:

| Dimensions | Typical models | Storage per 1M vectors (float32) |
|---|---|---|
| 384 | all-MiniLM-L6-v2 | ~1.5 GB |
| 768–1024 | bge, e5, Cohere | ~3–4 GB |
| 1536 | text-embedding-3-small | ~6 GB |
| 3072–4096 | text-embedding-3-large, LLM-based | ~12–16 GB |

Storage = dims × 4 bytes × count (before index overhead); distance computation and index memory scale with dims too. Quality gains flatten well before 4096 — dimension count is a cost knob more than a quality knob.

**Matryoshka embeddings (MRL).** Trained with the loss applied simultaneously at several prefix lengths (e.g. 768, 512, 256, 128, 64), forcing the most important information into the earliest dimensions. You can then **truncate** a stored embedding to the first N dims (and re-normalize) and keep most quality — an MRL model at ~8% of full size retains ~98% of performance. OpenAI's `text-embedding-3` models expose this as the `dimensions` API parameter; `text-embedding-3-large` truncated to 256 dims still beats the older ada-002 at 1536. Enables adaptive retrieval: coarse search over short vectors, rescore top candidates with full vectors.

**Choosing a model — the actual procedure.**
1. **Filter** MTEB by hard constraints: language(s), max sequence length (512 vs 8k+ tokens changes your chunking strategy), dimensions, license (self-host vs API), price.
2. **Shortlist 2–4**: as of 2026 that usually means one API model (Gemini embedding, OpenAI text-embedding-3, Cohere embed-v4, Voyage) and one open model (Qwen3-Embedding, bge/e5 family). Note MTEB was revised (v2) — scores across versions are not comparable, and top labs partly train on retrieval data similar to the benchmark, so treat rankings as a shortlist, not a verdict.
3. **Evaluate on your own golden set**: 50–200 real queries with known relevant chunks; measure recall@k and nDCG@k per model. Domain shift (legal, medical, code, internal jargon) routinely reorders the leaderboard.

## Production concerns

- **Model lock-in**: vectors are useless without the exact model that made them. A model swap or provider deprecation forces a full corpus re-embed — budget for it (tokens × price) and design the pipeline to support versioned, dual-write re-indexing with cutover.
- **Cost**: API embedding is cheap per call (order of $0.02–$0.13 per 1M tokens for OpenAI's text-embedding-3 tier) but re-embedding 100M chunks is not; self-hosting shifts cost to GPUs and ops.
- **Latency**: query-time embedding adds one network hop (typically tens of ms via API); batch document embedding is throughput-bound — batch requests, parallelize, respect rate limits.
- **Input limits**: text beyond the model's max tokens is truncated silently — enforce chunk sizes upstream or you index half-empty meaning.
- **Normalization and prefixes** must be identical between indexing and querying; drift here produces quietly-bad retrieval that no error log will show.
- **Storage math compounds**: dims × 4 bytes × chunks × replicas, plus index overhead. Matryoshka truncation and quantization (see ann-indexes.md) are the levers.

## Questions they ask

**Q: What is an embedding, in one sentence?**
A learned fixed-length vector representation of content where geometric proximity approximates semantic similarity, enabling meaning-based search via nearest-neighbor lookup.

**Q: How are embedding models trained?**
Contrastive learning on massive pair datasets: pull true (query, positive) pairs together, push in-batch and mined hard negatives apart (InfoNCE-style loss). Usually weakly-supervised pretraining on web-scale pairs, then fine-tuning with hard negatives.

**Q: Can you compare vectors from two different embedding models?**
No — each model defines its own space; even same-dimension vectors from different models (or versions) are geometrically unrelated. Same model, same version, same preprocessing for both sides of every comparison.

**Q: What are Matryoshka embeddings and why do they matter?**
Models trained with loss at multiple prefix dimensions, so truncating a vector to its first N dims keeps most quality. They let you cut storage and search cost several-fold post-hoc (e.g. OpenAI's `dimensions` parameter) and enable coarse-search-then-rescore retrieval.

**Q: How would you choose an embedding model for a new project?**
Filter MTEB by language, context length, license, and cost; shortlist one API and one open model; then benchmark recall@k/nDCG on a golden set of my own queries — MTEB rank is a prior, not a decision.

**Q: Why does a bigger embedding dimension not always help?**
Quality gains saturate while storage, memory, and distance-computation cost grow linearly with dims; past ~1–3k dims you mostly buy cost, not recall. Measured recall on your data decides.

**Q: What happens if you embed a document longer than the model's context window?**
The tail is truncated — silently, in most stacks — so its content becomes unsearchable. That's why chunking to within the model's limit is enforced upstream of embedding.

**Q: Your retrieval quality dropped after a "routine" model upgrade. What happened?**
Query and document embeddings now come from different spaces — the corpus was embedded with the old model. Any model change requires re-embedding everything and cutting over atomically (or dual-indexing during migration).

## Go deeper

- [MTEB Leaderboard — Hugging Face](https://huggingface.co/spaces/mteb/leaderboard) — the standard embedding benchmark; filter, don't just sort.
- [Matryoshka Representation Learning — Kusupati et al.](https://arxiv.org/abs/2205.13147) — the MRL paper.
- [Introduction to Matryoshka Embedding Models — Hugging Face blog](https://huggingface.co/blog/matryoshka) — training mechanics plus measured truncation results.
- [OpenAI Embeddings guide](https://developers.openai.com/api/docs/guides/embeddings) — the `dimensions` parameter and canonical use cases.
- [Sentence Transformers documentation](https://sbert.net/) — the reference open-source stack for training and serving embedding models.
- [The Illustrated Word2vec — Jay Alammar](https://jalammar.github.io/illustrated-word2vec/) — the classic visual intuition for embedding spaces.
- [Word Embedding and Word2Vec, Clearly Explained!!! — StatQuest with Josh Starmer](https://www.youtube.com/watch?v=viZrOnJclY0) — the canonical beginner-to-solid video on how embedding training shapes the space.
