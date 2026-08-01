# RAG

> The most-asked system in applied AI interviews — and the one most candidates describe too shallowly.

!!! info "Prerequisites"

    - [Embeddings](../02-embeddings-and-search/embeddings.md) and
      [ANN Indexes](../02-embeddings-and-search/ann-indexes.md) — retrieval is this section's engine.
    - [Tokens & Context Windows](../01-llm-fundamentals/tokens-and-context.md) — the context budget
      is what chunking is negotiating over.
    - [Hallucination](../01-llm-fundamentals/hallucination.md) — the problem RAG is answering.

## Why this section exists

An LLM's weights froze at a training cutoff and never contained your private data. You need it to
answer from documents it has never seen, and to show its work. You have two options: change the
weights (slow, expensive, bad at facts, no per-user access control) or change the *prompt*. RAG is
the second option, done seriously.

Everyone can say "retrieve documents, put them in the prompt." Interviews are won one level below
that, on a single insight:

!!! tip "The sentence to have ready"

    **Almost every RAG failure is a retrieval failure.** If the right chunk never reaches the
    prompt, no model, no prompt wording, and no amount of temperature tuning can save the answer.
    So the engineering effort — and the evaluation effort — goes into retrieval quality, not
    prompt polish.

Everything in this section follows from taking that sentence seriously.

```mermaid
flowchart TD
    subgraph OFF["OFFLINE — ingestion"]
        D["documents"] --> PA["parse"] --> CH["chunk"] --> EMB["embed"] --> IDX["index<br/>vector + BM25"]
    end
    subgraph ON["ONLINE — query"]
        Q["user query"] --> RW["rewrite"] --> QE["embed"] --> RET["retrieve top-k"]
        RET --> RNK["rerank"] --> AUG["build prompt"] --> GEN["generate + cite"]
    end
    IDX -.-> RET
    GEN --> EV["evaluate<br/>retrieval + generation separately"]

    classDef off fill:#e8eaf6,stroke:#5b6ee1,color:#1a1a2e
    classDef on fill:#5b6ee1,stroke:#3f4fa8,color:#ffffff
    class D,PA,CH,EMB,IDX off
    class Q,RW,QE,RET,RNK,AUG,GEN,EV on
```

## What's in here

| Page | The question it answers |
|---|---|
| [The RAG Pipeline](rag-pipeline.md) | The end-to-end picture — this is the "explain RAG" answer |
| [Ingestion & Chunking](ingestion-and-chunking.md) | Parsing real documents, chunking strategies, the size tradeoff, metadata design |
| [Retrieval Patterns](retrieval-patterns.md) | Query rewriting, HyDE, multi-query, parent-child, contextual retrieval |
| [Advanced RAG](advanced-rag.md) | Agentic RAG and graph RAG — when the extra machinery pays for itself |
| [RAG Evaluation](rag-evaluation.md) | Faithfulness, context precision/recall, golden datasets, LLM-as-judge and its biases |
| [Production RAG](production-rag.md) | Freshness, document lifecycle, per-user ACLs, cost, latency, graceful degradation |

Read in that order. Evaluation before production is deliberate: you cannot productionize what you
cannot measure, and "we shipped it and it felt better" is the answer that ends interviews.

## Where this connects

- [Agents](../05-agents/index.md) — hand retrieval to the model as a tool and RAG becomes
  *agentic* RAG; the loop replaces the fixed pipeline.
- [Security](../07-production/security.md) — retrieved content is untrusted input, which makes RAG
  a prompt-injection surface and a data-leakage surface at once.
- [Design: Enterprise RAG](../10-system-design/design-enterprise-rag.md) — all of this, assembled
  under a whiteboard clock.
