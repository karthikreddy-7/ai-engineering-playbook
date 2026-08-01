# Vector Database Landscape

> pgvector vs Pinecone vs Qdrant vs Weaviate vs Chroma vs FAISS — a decision framework, not a feature dump.

!!! info "Prerequisites"

    - [ANN indexes](../02-embeddings-and-search/ann-indexes.md) — HNSW, IVF, and quantization are what every engine wraps; the landscape only makes sense once you know the recall/speed/memory triangle.
    - [Embeddings](../02-embeddings-and-search/embeddings.md) — what is stored (fixed-length vectors) and why dimension drives memory and cost.
    - [Similarity metrics](../02-embeddings-and-search/similarity-metrics.md) — indexes and APIs are built for a chosen metric; mismatches silently corrupt ranking.

## The intuition

A vector *index* is a data structure: it answers "which of these millions of embeddings is closest to this query?" A vector *database* is that index plus everything a product needs around it — durable storage, concurrent writers, metadata filters, backups, replication, and an API clients can call without owning the process.

Think of a library card catalog versus a full library system. The catalog (FAISS, hnswlib) tells you which shelf is nearest your topic. The library system (Qdrant, Weaviate, pgvector, Pinecone, Milvus) also checks out books, tracks who may see restricted stacks, opens branches, and survives a fire. Bolting the catalog alone into a product leaves you rebuilding those operational pieces yourself.

The decision is rarely "which brand is best." It is "when does the second store earn its keep?" Most teams already have Postgres. Adding a `vector` column is often enough until scale, filtered recall, write churn, or isolation force a dedicated engine.

!!! tip "Key insight"

    A dedicated vector DB is a **second consistency domain**. Its value is operational completeness around ANN — not a magic better nearest-neighbor algorithm. Pay that tax only when you have hit a measured limit of "use what you already run."

## Why it exists

Semantic search and RAG need nearest-neighbor lookup over embeddings at product latency. Exact scan works for small corpora; beyond roughly a million vectors, ANN indexes become mandatory. That alone does not force a new product category — FAISS in a batch job, or HNSW inside Postgres, can serve many apps.

Hard constraints that create the dedicated-engine market:

1. **The index is not the product.** Serving needs CRUD, persistence across restarts, concurrent writers, auth, and filters on structured metadata — none of which pure libraries provide.
2. **Consistency with the source of truth.** Embeddings describe rows that live elsewhere. Failed upserts and missed deletes create silent search drift unless the store and pipeline design for reconciliation.
3. **Filtered retrieval is the default.** Real queries are "nearest among docs this user may see" — filter composition is where naive post-filtering collapses recall (see [filtering and metadata](filtering-and-metadata.md)).
4. **Memory and mutation dominate ops.** HNSW wants vectors in RAM; deletes become tombstones; heavy churn forces compaction and rebuilds (see [scaling and operations](scaling-and-operations.md)).
5. **Team capacity varies.** Some organizations will not run another distributed system; others refuse proprietary lock-in or usage-billed surprises.

Alternatives lose differently. **FAISS alone** for a multi-tenant product forces you to invent the database. **Always start on Pinecone** pays managed cost and migration pain before you know you need it. **Always stay on pgvector past its ceiling** turns every latency incident into a Postgres tuning session under OLTP load. The landscape exists so you can match the engine class to the limit you actually hit.

## The core idea

The right framing is not "which vector DB is best" but "when does a dedicated vector DB earn its
operational cost." The default is **pgvector until it hurts**: if the product already runs Postgres,
adding a `vector` column gives ANN search with zero new infrastructure, real transactions (the
embedding commits or rolls back with the row it describes), joins against business tables, one
backup story, and one access-control model. A dedicated vector DB is a second data store — a second
thing to deploy, monitor, secure, back up, and keep consistent with the source of truth. That cost
must be paid for by a concrete limit you've actually hit.

The limits that justify graduating: (1) **scale** — pgvector is a single-node index; once the HNSW
working set outgrows RAM, p95 latency degrades sharply, which in practice caps it around the
tens-of-millions of vectors on a well-provisioned box; (2) **filtered search quality** — pgvector
filters after the index scan, and although iterative index scans (0.8.0+) patch the recall hole,
engines with filter-aware graph traversal (Qdrant, Weaviate) handle selective filters natively;
(3) **write-heavy churn** — constant upserts and deletes bloat a Postgres HNSW index and force
reindexing, while dedicated engines have background optimizers built for it; (4) **operational
isolation** — vector search competing with OLTP for the same buffer cache.

Among dedicated options the split is **managed vs self-hosted**: Pinecone if you want zero
infrastructure and accept a proprietary, usage-billed service; Qdrant or Weaviate if you want
open-source, strong filtering, and are willing to run it (both also sell managed clouds); Milvus
when you genuinely need billion-scale distributed search and have an ops team. Chroma is the
prototyping default — embedded, minimal ceremony. FAISS is not a database at all: it's an in-process
library, the right tool for offline/batch similarity jobs and research, wrong for a served product
that needs CRUD, persistence, and filtering.

## How it actually works

How the pieces nest — library, engine, product:

```mermaid
flowchart TD
    APP["application / RAG service"] --> API["query API<br/>upsert delete filter"]
    API --> META["metadata indexes<br/>WAL segments"]
    META --> ANN["ANN index<br/>HNSW or IVF"]
    ANN --> VEC["vector storage<br/>RAM and or disk"]
    META --> STORE["persistent<br/>collections"]
    API --> REPL["replication<br/>and HA"]
    LIB["FAISS or hnswlib<br/>in-process only"] --> ANN2["index structure<br/>no DB shell"]
    LIB --> DIY["you own CRUD<br/>filters backups"]

    classDef primary fill:#4C5BD4,stroke:#3644B0,color:#ffffff,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px
    class API,META,ANN primary
    class APP,REPL,LIB support
    class VEC,STORE store
    class ANN2,DIY danger
```

**Library vs database.** FAISS (and hnswlib) give you the index data structure only: you build it in
your process's memory, you serialize it to disk yourself, and there is no metadata filtering, no
replication, no concurrent-writer story, no auth. Every vector *database* wraps an ANN index (almost
always HNSW, sometimes IVF or DiskANN variants) with the database parts: a WAL, segment/collection
storage, a metadata store with inverted indexes for filters, an optimizer that merges segments and
purges deletes, replication, and an API layer. That wrapping is the product — Pinecone's blog
"Great Algorithms Are Not Enough" is explicitly about why bolting HNSW onto existing storage
engines degrades under churn.

**Architecture differences that matter:**

- **pgvector** — extension inside Postgres; HNSW and IVFFlat index types; `vector` (≤2,000 dims
  indexed), `halfvec` (2-byte floats), `bit`, `sparsevec` types; index build wants the graph in
  `maintenance_work_mem`; queries respect MVCC, so dead tuples from updates bloat the index until
  vacuum. Version 0.8.x; `pgvectorscale` adds a DiskANN-style index for larger-than-RAM workloads.
- **Qdrant** — Rust, single binary; collections split into segments, each with its own HNSW;
  filterable HNSW (extra graph links + a query planner that picks brute-force vs graph traversal by
  filter cardinality); scalar/product/binary quantization; mmap or on-disk vectors for RAM relief.
- **Weaviate** — Go; per-collection shards; native BM25 + vector hybrid search with fusion; ACORN
  filter strategy (default since v1.34); native multi-tenancy with per-tenant shards that can be
  offloaded to S3 when cold.
- **Milvus** — genuinely distributed: separate query, data, and index nodes over object storage and
  a message log; segments sealed and compacted in the background. Highest scale ceiling, highest
  ops burden; Zilliz Cloud is the managed form.
- **Pinecone** — closed-source serverless: storage on object store, compute spun up per query,
  namespaces as the partitioning primitive, billed in read/write units. You trade control and
  self-hosting for the lowest ops burden on the list.
- **Chroma** — embedded-first (runs in your Python process, persists locally), with a client/server
  mode and a serverless cloud. Optimized for developer experience, not for large-scale ops.

!!! tip "Key insight"

    The architecture split that matters most in production is **where the graph lives and how filters join it** — not brand marketing. pgvector inherits Postgres MVCC and post-filter semantics; Qdrant/Weaviate invest in filter-aware traversal; Milvus separates storage and compute for scale; Pinecone hides the graph behind usage units. Choose the failure mode you can operate.

**Comparison on the axes that matter:**

| | Scale ceiling (practical) | Filtered search | Hybrid (BM25+vector) | Ops burden | Cost model |
|---|---|---|---|---|---|
| pgvector | ~10s of millions, single node | Post-filter + iterative scans; partial indexes/partitioning as workarounds | Via `tsvector` + manual fusion | None new (it's your Postgres) | Existing Postgres bill |
| FAISS | RAM of one process; billions offline with IVF/PQ | None (DIY) | None | N/A (library) | Free; your compute |
| Chroma | Millions; prototype scale | Basic where-filters | Limited | Minimal | Free local; usage-based cloud |
| Qdrant | Hundreds of millions (cluster) | Best-in-class (filterable HNSW + planner) | Sparse vectors + fusion | Moderate (single binary, easy start) | OSS free; managed cloud |
| Weaviate | Hundreds of millions (cluster) | Strong (ACORN) | Native, first-class | Moderate | OSS free; managed cloud |
| Milvus | Billions | Good (partition + filter) | Sparse + dense hybrid | Highest (distributed system) | OSS free; Zilliz Cloud |
| Pinecone | Billions | Good, single-stage | Sparse indexes | Lowest | Usage-based (RU/WU), can spike |

**On benchmarks:** almost every public vector-DB benchmark is vendor-run — Qdrant's own benchmark
suite openly says the authors know their engine best and may misconfigure competitors.
ANN-Benchmarks is neutral but library-level (recall vs QPS for algorithms, no filtering, no CRUD).
Treat all headline QPS numbers as directional; benchmark on your own data, your own filters, your
own hardware before deciding anything.

!!! warning "Common misconception"

    "We picked the winner of a public QPS chart" is not a decision. Those charts omit your filters, your concurrent mix, your upsert churn, and your consistency model. Fair comparison is recall@k vs brute force on *your* embeddings, p95 under load, and behavior during merge/rebuild — on hardware you control.

Elasticsearch/OpenSearch deserve a mention as a hybrid path: Lucene HNSW, mature BM25, zero new infra if you already run them for search. Caveats are JVM heap pressure with large vector segments, historically slower ANN than purpose-built engines, and segment-merge behavior affecting freshness — same "use what you run" logic as pgvector, with different operational fingerprints.

## The flows

| Flow | Sequence | When it applies | What breaks it |
|---|---|---|---|
| **Greenfield prototype** | embed locally → Chroma or FAISS in-process → measure retrieval quality | demos, offline eval, corpus still small | treating prototype store as production multi-tenant truth |
| **pgvector-first product path** | add `vector` column + HNSW → transactional upsert with source row → query with WHERE + iterative scans | existing Postgres, corpus under ~10s of millions, moderate churn | HNSW working set outgrows RAM; selective filters empty top-k; OLTP cache contention |
| **Graduate to dedicated engine** | dual-write or CDC reindex → rebuild collection → verify recall@k vs old path → cut traffic → decommission old index | measured limit on scale, filtered recall, churn, or isolation | cutover without dual-write window; no reconciliation for drift |
| **Managed serverless path** | create index/namespaces → client upsert/query → pay RU/WU | small platform team, spiky load, accept lock-in | unmodeled cost at corpus×query scale; hard migration when leaving |
| **Self-hosted cluster path** | size RAM for graph → deploy Qdrant/Weaviate/Milvus with replication → monitor segments/tombstones | steady high volume, data residency, filter-heavy RAG | single-node SPOF; under-provisioned merges; treating OSS as zero-ops |

On [the governed enterprise platform](../index.md#the-running-example), the usual progression is pgvector (or the firm's existing search stack) for early internal RAG, then a dedicated or managed vector store when entitlement-filtered retrieval over large document sets hits recall or latency limits — always with a rebuild pipeline from the source document store, because the vector index is derived data.

## A worked example

**Setting.** An internal knowledge assistant for ~10–15k daily users over ~10k policy and wiki documents (~200k chunks after parsing). Embeddings are 1536-dim. The product already runs Postgres for documents, ACLs, and audit. Leadership wants semantic search in the first release without a new platform team.

**Decision path with real-ish numbers.**

| Stage | Choice | Why |
|---|---|---|
| v0 retrieval | pgvector HNSW on a `chunks` table; `acl` and `tenant_id` as columns | Zero new infra; embedding commits with the chunk row; joins for display metadata |
| Working set | 200k × 1536 × 4 B ≈ 1.2 GB raw vectors; ~1.8 GB with 1.5× graph/meta headroom | Comfortably single-node; not the tens-of-millions ceiling |
| Filters | `tenant_id` + acl array-contains on every query; iterative scans enabled | Correctness first; selectivity not extreme for most users |
| When to revisit | p95 ANN stage > budget under load, or filtered recall@10 falls vs unfiltered baseline | Graduate only on measurement |

**What "graduate" would look like later.** Corpus grows to tens of millions of chunks (merged ticket history + multi-region policies). Selective ACL filters return sparse top-k even with iterative scans; vector traffic contends with OLTP. Team stands up Qdrant (or Weaviate for native hybrid) with filterable HNSW, migrates via CDC from the document table, keeps Postgres as source of truth, and treats re-embedding as DR.

=== "pgvector path"

    ```text
    INSERT INTO chunks (id, doc_id, content, embedding, tenant_id, acl)
    VALUES ($id, $doc, $text, $vec, $tenant, $groups);
    -- same transaction as the document write when possible

    SELECT id, content, 1 - (embedding <=> $q) AS score
    FROM chunks
    WHERE tenant_id = $tenant AND acl && $user_groups
    ORDER BY embedding <=> $q
    LIMIT 10;
    -- iterative index scans keep scanning until k matches survive the WHERE
    ```

=== "Dedicated engine path"

    ```text
    # after CDC / outbox: deterministic point id = doc_id + chunk_id
    upsert(collection, points=[{id, vector, payload: {tenant, acl, ...}}])
    query(vector=q, filter=must[tenant, acl-any], limit=10)
    # filter applied during search, not only after top-k
    ```

!!! warning "What each omission looks like in production"

    - **Skip "until it hurts"** → second database, dual-write drift, and ops load before any user benefit.
    - **Skip transactional coupling on pgvector** → docs in Postgres without vectors, or vectors for deleted docs.
    - **Skip own-data benchmarks when switching** → vendor QPS charts that omit your ACL filters and churn.
    - **Skip export/rebuild plan on managed** → locked into proprietary APIs when pricing or residency forces a move.
    - **Treat FAISS as the product store** → no durable multi-writer CRUD, no filter story, restarts become outages.

## Common drill-downs

These are the questions engineers ask one level down when choosing or defending a store.

**You're adding RAG to an existing product. Which vector store?**
pgvector, if Postgres is already there and corpus is under ~10M chunks: no new infra, transactional
consistency with source data, joins for metadata. Revisit only when hitting a measured limit —
latency at scale, filtered recall, or write churn.

**When does a dedicated vector DB beat pgvector?**
When the HNSW working set exceeds single-node RAM (tens of millions of vectors), when selective
metadata filters degrade recall/latency, when heavy upsert/delete churn forces frequent reindexing,
or when vector load must be isolated from OLTP. Cite the mechanism, not the brand.

**FAISS vs a vector database?**
FAISS is an in-process ANN library: no persistence, filtering, replication, or concurrent CRUD —
you build those or you don't have them. Right for offline batch jobs, dedup, research, and
custom-index needs (GPU, exotic quantization). A database earns its keep the moment the index must
be served, filtered, and mutated by a product.

**Managed (Pinecone) vs self-hosted (Qdrant/Milvus)?**
Managed: near-zero ops, elastic, usage-billed — cost scales with data+queries and you accept
lock-in. Self-hosted: control, predictable infra cost, data residency — you own memory sizing,
upgrades, replication, and on-call. Small team + spiky load → managed. Steady high volume +
platform team → self-hosted is usually cheaper past break-even.

**Why not Elasticsearch/OpenSearch — we already run it for search?**
Legitimate option: it has HNSW (Lucene), mature BM25, so hybrid is native and it's zero new infra —
same "use what you run" logic as pgvector. Caveats: JVM heap pressure with large vector segments,
historically slower ANN than dedicated engines, and segment-merge behavior affects freshness.

**How would you compare two candidate vector DBs fairly?**
Own data, own embedding model, own filters. Measure recall@k against exact brute-force ground
truth, p95/p99 latency under concurrent load, ingest throughput, and behavior during segment
merge/rebuild. Distrust vendor benchmarks — even honest ones misconfigure competitors.

**Where does Chroma fit?**
Prototyping and small production: embedded, zero-setup, pleasant API. Its ceiling is scale and ops
maturity — fine for a demo or an internal tool, not for hundreds of millions of vectors under load.

**Does a long-context model or "just use grep" remove the need for vector DBs?**
For small corpora, honestly, often yes — stuffing 50 documents into a 1M-token context or lexical
search can beat a badly tuned RAG stack. Vector DBs earn their place when corpus size × query
volume makes per-query full-context reading impossible on cost/latency grounds.

## Production concerns

- **The second-database tax is the real cost.** A dedicated vector DB means a second consistency
  domain: your source of truth and your index can drift (failed upserts, missed deletes). Teams end
  up building a reconciliation/rebuild pipeline anyway — budget for it in the decision. See
  [reliability](../07-production/reliability.md) for outbox/CDC patterns and
  [production RAG](../04-rag/production-rag.md) for freshness and ACL coupling.
- **Memory is the dominant cost driver** for self-hosted HNSW engines: vectors must effectively live
  in RAM (see [scaling and operations](scaling-and-operations.md) for sizing math). Quantization and disk-backed indexes are
  the levers; managed serverless (Pinecone) converts this to per-query billing instead.
- **Managed pricing failure mode:** usage-based read units scale with data scanned, so a fat
  namespace or unfiltered scans make cost grow with corpus size, not just traffic. Model cost at
  target scale before committing; migrations off a proprietary API are expensive. Tie this to
  [cost](../07-production/cost.md) accounting.
- **Self-hosted failure modes:** OOM during index build or segment merge; recall silently dropping
  as tombstones accumulate; a single-node Qdrant/Weaviate is a SPOF until you configure replication.
- **Latency:** all engines return single-digit-ms ANN at small scale; differences appear under
  concurrent load, filters, and larger-than-RAM working sets — which is exactly what vendor
  benchmarks rarely show. See [latency](../07-production/latency.md).
- **Lock-in gradient:** pgvector < Qdrant/Weaviate/Milvus (OSS, exportable) < Pinecone (proprietary
  API and index format; leaving means re-embedding pipelines and rewriting query code).

## Test yourself

??? question "Your RAG service already uses Postgres for documents. A colleague wants Pinecone 'because everyone uses it for vectors.' How do you decide?"

    Start from measured need, not brand. With Postgres already present, pgvector gives transactional consistency, one backup domain, and joins for free. Estimate working-set RAM: `N × dims × 4 × ~1.5`. If you are well under tens of millions of vectors, filters are not destroying recall, and churn is moderate, Pinecone is premature second-database tax plus lock-in. Graduate when p95, filtered recall@k, reindex pain, or OLTP isolation force it — and then compare managed vs self-hosted on ops capacity and cost at *target* corpus × QPS, not on a blog chart.

??? question "A batch job uses FAISS to cluster and dedup nightly. Product now wants interactive 'similar tickets' in the UI. What is missing?"

    FAISS is an in-process library: no multi-writer CRUD API, no durable concurrent serving model, no first-class metadata filters, no replication story. Interactive product search needs a store (or a carefully engineered service around FAISS) that persists across restarts, accepts upserts/deletes safely, and applies ACLs. Either wrap FAISS with that machinery yourself or move serving to pgvector/Qdrant/etc., keeping FAISS for the offline jobs where it still fits.

??? question "Vendor A shows 3× the QPS of Vendor B on a public chart. Why might B still win for your ACL-heavy enterprise RAG?"

    Public charts are often unfiltered ANN on synthetic data, tuned by people who know their own engine. Your workload is concurrent load + selective ACL/tenant filters + upsert churn + merge windows. Filter-aware graph traversal, planner behavior under mid-selectivity filters, and memory under your dim/count matter more than peak QPS. Fair bake-off: own embeddings, own filter distribution, recall@k vs brute force, p95/p99 under load, and metrics during compaction.

??? question "When would Elasticsearch already in the stack beat introducing Qdrant?"

    When hybrid BM25+vector is first-class for the product, the team already operates the cluster well, and ANN quality/latency at your scale is acceptable. You avoid a second system and reuse analyzers, security, and ops. You lose when large vector segments stress the JVM heap, ANN lags dedicated engines under your filters, or merge/freshness behavior fails the retrieval SLO — then a purpose-built engine earns the second-database cost.

??? question "Long-context models keep getting larger. Does that delete the vector-DB category?"

    For small, stable corpora, stuffing documents or using strong lexical search can beat a sloppy RAG stack. Vector stores earn their place when corpus size × query volume makes full-context reads per query impossible on cost and latency, or when entitlement filtering and freshness require indexed retrieval rather than "put everything in the prompt." Long context raises the threshold; it does not remove multi-million-chunk enterprise search.

## Go deeper

- [pgvector README](https://github.com/pgvector/pgvector) — index types, vector types, iterative scans, tuning; the single best document on Postgres vector search.
- [Great Algorithms Are Not Enough — Pinecone blog](https://www.pinecone.io/blog/hnsw-not-enough/) — why a great ANN algorithm bolted onto a storage engine degrades under churn; vendor-written but the mechanisms are real.
- [Qdrant vector search benchmarks](https://qdrant.tech/benchmarks/) — open-source benchmark suite with an unusually honest FAQ about vendor bias; read the methodology, not just the charts.
- [ANN-Benchmarks](https://ann-benchmarks.com/) — neutral, library-level recall-vs-QPS comparisons (FAISS, hnswlib, ScaNN…); no filtering or CRUD, so it bounds algorithms, not databases.
- [Vector databases are so hot right now. WTF are they? — Fireship](https://www.youtube.com/watch?v=klTvEwg3oJ4) — 7-minute landscape orientation; the canonical quick explainer.
- [What is a Vector Database? — IBM Technology](https://www.youtube.com/watch?v=t9IDoenf-lo) — whiteboard-style conceptual grounding of vectors, indexes, and where a vector DB sits in an AI stack.

## Where this connects

- [Filtering and metadata](filtering-and-metadata.md) — the filtered-search axis in the comparison table is often why teams leave naive post-filter stacks; read this before trusting any engine's "supports filters" claim.
- [Scaling and operations](scaling-and-operations.md) — memory formulas, tombstones, multi-tenancy patterns, and backup/rebuild: the operational tax after you pick an engine.
- [ANN indexes](../02-embeddings-and-search/ann-indexes.md) — HNSW/IVF/quantization mechanics underneath every row of the landscape table.
- [Production RAG](../04-rag/production-rag.md) — how store choice shows up as freshness, ACL, cost, and degradation in a full retrieval product.
