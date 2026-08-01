# Embeddings & Search

> Turning meaning into geometry, then searching that geometry fast enough to matter.

!!! info "Prerequisites"

    - [How LLMs Work](../01-llm-fundamentals/how-llms-work.md) — transformers, and the difference
      between an encoder and a generator.
    - [Tokens & Context Windows](../01-llm-fundamentals/tokens-and-context.md) — embedding models
      have token limits too, and silently truncate past them.

## Why this section exists

Keyword search matches *strings*. Users ask in *meaning*. Someone searching "how much time off do
I get" will never match a document titled "PTO accrual policy" on shared words alone.

The fix is an old idea executed well: represent text as a point in high-dimensional space, trained
so that things meaning the same thing land near each other. Then "find relevant documents" becomes
"find nearby points" — and nearest-neighbour search is a problem computer science has spent
decades making fast.

That single move is the engine under [RAG](../04-rag/index.md), semantic search, recommendations,
deduplication, and clustering. Which means this section is *load-bearing*: nearly every retrieval
question in an interview eventually bottoms out in "…and why does that work?" — and the answer is
here.

The chain you're building:

```mermaid
flowchart LR
    T["text"] --> EM["embedding model"] --> V["vector"]
    V --> S["similarity metric<br/>(what 'near' means)"]
    S --> I["ANN index<br/>(finding 'near' fast)"]
    I --> H["+ keyword search<br/>(hybrid)"]
    H --> RR["+ reranking<br/>(precision)"]
    RR --> OUT["a good top-5"]

    classDef step fill:#e8eaf6,stroke:#5b6ee1,color:#1a1a2e
    class T,EM,V,S,I,H,RR,OUT step
```

Each stage in that chain has its own page, in that order.

## What's in here

| Page | The question it answers |
|---|---|
| [Embeddings](embeddings.md) | What an embedding is, how contrastive training produces one, how to pick a model |
| [Similarity Metrics](similarity-metrics.md) | Cosine vs dot product vs Euclidean — and when the choice actually changes results |
| [ANN Indexes](ann-indexes.md) | HNSW and IVF, quantization, and the recall/speed/memory triangle you trade along |
| [Hybrid Search](hybrid-search.md) | Why BM25 still wins on IDs and rare terms, and how RRF fuses two ranked lists |
| [Rerankers](rerankers.md) | Bi-encoder vs cross-encoder, and why two-stage retrieval is the standard shape |
| [Embeddings Beyond RAG](embeddings-beyond-rag.md) | Classification, recommendation, dedup, anomaly detection — the uses interviewers forget to ask about |

## Where this connects

- [Vector Databases](../03-vector-databases/index.md) — where these vectors live in production, and
  what operating that store costs you.
- [RAG](../04-rag/index.md) — the flagship consumer of everything in this section.
- [Multimodal](../09-multimodal/index.md) — the same geometry trick, applied to images and audio.
