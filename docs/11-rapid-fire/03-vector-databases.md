# Rapid Fire: Vector Databases

> Question → 3-line answer, flashcard style.

## Choosing the store

**Q: pgvector or a dedicated vector DB?**
pgvector when vectors live next to relational data and scale is ≤ a few million vectors at moderate QPS — you get joins, transactions, ACLs, and one database to operate. Dedicated DBs (Qdrant, Weaviate, Milvus, Pinecone) when you need horizontal sharding, very high QPS, or advanced filtered-ANN performance.

**Q: What are pgvector's practical limits?**
Index support (HNSW/IVFFlat) caps at 2000 dimensions (4000 with halfvec); it scales vertically on a single Postgres node; and heavy vector traffic competes with your OLTP workload for the same buffers and CPU. All three are fine at small-to-mid scale — know when you'll outgrow them.

**Q: Why is FAISS "a library, not a database"?**
FAISS gives you in-process index algorithms (HNSW, IVF, PQ) and nothing else: no persistence, no CRUD, no metadata filtering, no replication, no auth, no server. Use it inside a service you build; use a vector DB when you want those properties off the shelf.

**Q: When do you need no index at all?**
Below ~100K vectors, a brute-force exact scan (NumPy, or pgvector without an index) is single-digit milliseconds and gives 100% recall. Don't buy ANN complexity — or a dedicated DB — before the linear scan actually hurts.

**Q: What's your checklist for picking a vector store?**
Scale (vectors now and in 2 years), QPS and latency SLO, filtered-query patterns, hybrid/BM25 support, multi-tenancy model, ops budget (managed vs self-hosted), and whether vectors must join with relational data. The common failure is buying for imagined scale — most workloads fit pgvector.

## Filtering

**Q: Pre-filtering vs post-filtering?**
Pre-filtering restricts the candidate set to filter-matching vectors before/during ANN traversal; post-filtering runs plain ANN top-k first, then discards non-matching hits. Post-filtering is simple but breaks recall; pre-filtering preserves it but needs index support.

**Q: Why does post-filtering destroy recall?**
If a filter matches 1% of the corpus, a top-50 ANN result may contain zero qualifying hits — you return fewer than k results or garbage, and oversampling k×100 wrecks latency. Selective filters must be pushed into the search itself.

**Q: How do vector DBs implement efficient filtered search?**
Filter-aware graph traversal (skip non-matching nodes but keep routing through them mid-path — the ACORN approach), per-partition/payload indexes (Qdrant), or pre-partitioned namespaces so the filter selects a smaller index. This capability gap is a major reason dedicated DBs beat naive HNSW setups.

## Multi-tenancy

**Q: What are the multi-tenancy patterns for vector search?**
(1) Shared collection + mandatory `tenant_id` metadata filter — simplest, scales to many small tenants. (2) Namespace/partition per tenant — physical isolation, better per-tenant performance and deletion. (3) Database/collection per tenant — strongest isolation, heaviest ops; reserve for big or regulated tenants.

**Q: What's the top security rule for shared-index tenancy?**
The tenant filter must be injected server-side from the authenticated session on every query — never trusted from client input, never optional. One missed filter is a cross-tenant data leak through similarity search.

## Operations

**Q: Index rebuild vs incremental upsert?**
HNSW supports incremental inserts, but deletes are tombstones and updates fragment the graph — recall and latency degrade over churn, so schedule periodic rebuilds/compaction (build the new index in the background, swap atomically). IVF centroids also go stale as the data distribution drifts and need retraining.

**Q: How do you size memory for an HNSW index?**
Raw vectors: N × dims × 4 bytes (float32) — 10M × 1536-dim ≈ 61 GB — plus graph overhead of roughly N × M × 2 pointers (~10–30% extra), plus metadata. If that doesn't fit RAM: quantize (int8 = 4× less), reduce dims (Matryoshka), or move to disk-backed/IVF designs.

**Q: How do you keep vectors in sync with the source of truth?**
Treat the index as a derived view: drive it from CDC or an outbox/queue (upsert on create/update, delete on delete), embed asynchronously, and make writes idempotent by document ID. Track index version + last-synced watermark, and re-run a full backfill after schema or model changes.

**Q: How do deletes work, and why do they bite?**
Most engines soft-delete (tombstone) and physically remove only at compaction — so "deleted" vectors still occupy memory and can degrade search until then. For GDPR-style hard deletion guarantees, verify the engine's compaction behavior; per-tenant partitions make wholesale deletion trivial.

**Q: What changes at billion-vector scale?**
Single-node RAM stops working: you shard by partition key across nodes, compress with PQ/binary quantization, adopt disk-based indexes (DiskANN-style), and separate storage from compute (Pinecone-serverless-style architectures). Recall/latency tuning becomes per-shard fan-out plus merge.

_Full treatment: see the [03-vector-databases section](../03-vector-databases/index.md)._
