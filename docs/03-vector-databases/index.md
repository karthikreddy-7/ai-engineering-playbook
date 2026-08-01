# Vector Databases

> Where the vectors live — and everything that gets hard once they do.

!!! info "Prerequisites"

    - [Embeddings](../02-embeddings-and-search/embeddings.md) — what you're storing.
    - [ANN Indexes](../02-embeddings-and-search/ann-indexes.md) — the data structure a vector DB
      is mostly a wrapper around. Read that first or this section reads as vendor trivia.

## Why this section exists

A vector database is not a new category of database so much as **an ANN index plus the boring
things an index alone doesn't give you**: durability, updates and deletes, metadata filtering,
multi-tenancy, backups, replication, and an API that isn't a Python process holding everything in
RAM.

That framing is the whole section. Interviewers rarely want a feature comparison; they want to
know whether you understand *what problem the product is solving over a raw index*, and whether
you can pick one without cargo-culting. The two questions that actually come up:

1. **"Do you even need a dedicated vector DB?"** — often no. If you already run Postgres and have
   a few million vectors, `pgvector` keeps your vectors transactionally consistent with the rows
   they describe, which is worth more than marginal QPS.
2. **"How do you filter by permissions without destroying recall?"** — the question that separates
   people who've shipped retrieval from people who've demoed it. Filtering and ANN search interact
   badly, and the failure is silent: you get results, they're just the wrong ones.

## What's in here

| Page | The question it answers |
|---|---|
| [The Landscape](landscape.md) | pgvector vs Pinecone vs Qdrant vs Weaviate vs Chroma vs FAISS — a decision framework, not a feature dump |
| [Filtering & Metadata](filtering-and-metadata.md) | Pre- vs post-filtering, why filters break recall, and how to design metadata you can actually query |
| [Scaling & Operations](scaling-and-operations.md) | Sharding, index rebuilds, multi-tenancy, backup, and consistency between source of truth and index |

## Where this connects

- [RAG](../04-rag/index.md) — retrieval is where all of this gets exercised; entitlement-filtered
  retrieval in particular is a [filtering](filtering-and-metadata.md) problem wearing a RAG hat.
- [Production](../07-production/index.md) — the index is a cache of your corpus, and every cache
  has a staleness story.
- [Design: Enterprise RAG](../10-system-design/design-enterprise-rag.md) — the sizing and sharding
  maths from here, under interview time pressure.
