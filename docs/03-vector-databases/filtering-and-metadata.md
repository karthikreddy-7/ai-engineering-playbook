# Filtering & Metadata

> Pre- vs post-filtering, and why filters break recall.

!!! info "Prerequisites"

    - [ANN indexes](../02-embeddings-and-search/ann-indexes.md) — HNSW graph traversal is what filters interrupt; you need the search model before filter composition.
    - [Vector database landscape](landscape.md) — engines differ on post-filter vs filter-aware traversal; this page explains *why* that axis matters.
    - [Embeddings](../02-embeddings-and-search/embeddings.md) — what is retrieved; metadata lives beside the vector, not inside it.

## The intuition

Nearest-neighbor search answers: "which vectors are closest to this query?" Product retrieval almost always adds: "…among documents this user may see, from these sources, newer than this date." That second clause is a **structured filter** — a predicate on metadata beside the embedding, not inside it.

Picture an open-plan office where everyone sits near people who do similar work (the HNSW graph). You want the ten people most similar to a visitor **who also hold a Floor-7 badge**. Grab the ten nearest in the whole building, then check badges, and you may get zero Floor-7 employees — the real matches sat just outside the unfiltered top-10. List Floor 7 first, then walk only among them, and the "similar work" paths break when most neighbors live on other floors. Modern engines add extra hallways and a planner so the walk stays connected under the badge constraint.

!!! tip "Key insight"

    Filter **selectivity** (share of the corpus that matches) decides the failure mode. Loose filters leave post-filter enough survivors. Tight filters empty the candidate list or punch holes in the graph. Neither pure strategy is safe for arbitrary predicates.

## Why it exists

Unfiltered top-k is a research default, not a product default. Enterprise RAG, multi-tenant SaaS, and any system with ACLs need structured predicates on every query.

Authorization is not a ranking preference — returning a forbidden neighbor is a security bug, so tenant and ACL checks must run inside the retrieval path. Business scopes (source, doc type, language, region, recency) are cheap predicates; stuffing them into the embedding is the wrong tool. The ANN graph was built without tomorrow's `WHERE` clause, so masking nodes severs assumed paths.

Alternatives lose differently. **Post-filter only** collapses recall under selective ACLs. **Always brute-force the allow-list** dies when match sets are large. **Encode filters into the vector** fails open on security. **Filter only after retrieval** leaks snippets into logs, rerankers, and prompts. Dedicated strategies exist so recall, latency, and security can hold together.

## The core idea

Real retrieval is "nearest neighbors among documents that pass predicates." The ANN index and the filter do not naturally compose, so three strategies compete.

**Post-filtering** runs vector search first — retrieve top-k, then drop non-matches. Expected survivors ≈ k × selectivity: at 1%, top-100 yields ~1 survivor on average, often zero. Relevant chunks exist; they were never in the unfiltered shortlist. Overfetching only helps mildly — at 0.1% you need ~k × 1000 candidates, and ANN work approaches brute force on the filtered subset. No constant overfetch is both cheap and safe for arbitrary filters.

**Pre-filtering** resolves the predicate first — matching IDs via an inverted index over metadata, then search only those. Recall against the filtered set is correct. Small match sets brute-force exactly; large ones walk the graph under a mask. HNSW links were built without the filter, so mid-selectivity masks (~1–20% of the corpus) disconnect the graph and greedy search dies early in a pocket.

**Filter-aware search** is what production engines add: extra graph links or multi-hop expansion so connectivity holds, plus a **query planner** that estimates cardinality and switches between exact scan (few matches) and filtered graph traversal (many matches). Know which strategy your engine uses — it decides whether filtered queries lose recall, lose latency, or neither.

## How it actually works

```mermaid
flowchart TD
    Q["query vector<br/>plus predicates"] --> POST["post-filter path"]
    Q --> PRE["pre-filter path"]
    Q --> AWARE["filter-aware path"]

    POST --> ANN1["ANN top-k<br/>unfiltered"]
    ANN1 --> DROP["drop non-matching"]
    DROP --> EMPTY["too few survivors<br/>when selective"]

    PRE --> INV["inverted index<br/>build allow-list"]
    INV --> SMALL["small set:<br/>brute-force distances"]
    INV --> LARGE["large set:<br/>masked graph walk"]
    LARGE --> DISC["graph disconnects<br/>mid-selectivity"]

    AWARE --> PLAN["cardinality<br/>estimate"]
    PLAN --> BF["exact scan<br/>if few match"]
    PLAN --> FG["connected filtered<br/>graph traversal"]
    BF --> OK["k results<br/>recall holds"]
    FG --> OK

    classDef primary fill:#C9CFF5,stroke:#3644B0,color:#22242E,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px
    class AWARE,PLAN,BF,FG,OK primary
    class Q,POST,PRE,ANN1,INV,SMALL,LARGE support
    class DROP store
    class EMPTY,DISC danger
```

**Payload indexes** make the allow-list cheap (keyword → posting list; range structures for numerics/dates). Without them, filtered queries degrade toward full payload scans, and planners cannot estimate cardinality.

| Engine | Strategy | Mechanism |
|---|---|---|
| Qdrant | Filterable HNSW + planner | Extra graph links; cardinality picks brute-force vs graph. Create **payload indexes before ingest** so HNSW builds filter-aware edges; indexing later needs rebuild |
| Weaviate | Pre-filter; ACORN default (v1.34+) | Allow-list + ACORN multi-hop expansion and extra matching entry points; flat-search cutoff on very restrictive filters |
| pgvector | Post-filter + iterative scans | Index scan, then `WHERE`; iterative scan (0.8.0+, `strict_order` / `relaxed_order`) continues until enough rows — bounded by `hnsw.max_scan_tuples` (default 20k) |
| Pinecone | Single-stage filtered query | Metadata indexed with vectors; filter during search. `$in` / `$nin` capped at 10k values per operator |
| Milvus | Partition + bitmask | Partitions prune segments; remaining searched with a filter bitset |

**ACORN** (Stanford, 2024) frames predicate-agnostic HNSW with multi-hop expansion over the filtered subgraph. Weaviate's strategy is named after it (custom implementation inspired by the paper).

!!! tip "Key insight"

    Mid-selectivity filters (~1–20%) are the danger band for naive graph masking: too large to brute-force cheaply, selective enough to punch holes in HNSW. Planners and ACORN-style expansion earn their keep here.

!!! warning "Common misconception"

    "Overfetch top-200 and filter in the app" does not fix arbitrary ACLs. Survivors still scale with selectivity, and unauthorized candidates already crossed into logs and rerankers.

**Metadata on every chunk.** Deterministic `doc_id` / `chunk_id`; low-cardinality routing fields (`source`, `doc_type`, `language`) — **index them**; `updated_at` as numeric epoch; `acl` group tags with array-contains at query time; `version` / `embedding_model` for shadow reindexes; display fields (`title`, `url`) returned but not filtered on. Keep payloads lean and flat-typed — nested JSON fights inverted indexes and cardinality estimates.

## The flows

| Flow | Sequence | When | What breaks it |
|---|---|---|---|
| **Post-filter** | ANN top-k → predicates → survivors | broad filters; engines without better options | selective ACL/tenant; empty results while docs exist |
| **Pre-filter + exact** | allow-list → brute-force → top-k | small match sets (low thousands) | huge allow-lists without graph fallback |
| **Pre-filter + masked HNSW** | bitmask → skip non-matches in graph | large sets without extra links | mid-selectivity disconnect |
| **Filter-aware planned** | estimate cardinality → exact *or* filterable/ACORN graph | Qdrant/Weaviate-class RAG | wrong estimate flips plan, spikes p95 |
| **pgvector iterative** | HNSW scan → `WHERE` → continue until k | Postgres on 0.8.0+ | scans off; `max_scan_tuples` hit; no partial index |
| **Partition prune** | route to tenant/namespace → smaller graph | tenant/region always present | metadata-only tenancy + missed filter → leak |

On [the governed enterprise platform](../index.md#the-running-example), every retrieval path injects tenant and entitlement filters server-side. Personal vs org-wide stores often isolate physically (namespace or collection), with finer ACL arrays on chunks for group-level security inside a tenant.

## A worked example

**Setup.** 1M chunks. User may only see groups `{G_finance, G_audit}` — about **1%** match (10,000 chunks). Product wants **k = 10**.

**Post-filter** (illustrative): top-100 unfiltered → expected survivors ≈ 1. Overfetch for ~10 survivors needs ~1000 candidates (k / selectivity); at 0.1% that is ~10,000. Outcome: often 0–2 chunks and "RAG found nothing."

**Filter-aware** (illustrative): resolve `acl CONTAINS ANY (...)` → ~10k IDs; planner chooses exact scan or filtered graph; return true nearest neighbors **among** the 10k. Measure recall against filtered ground truth, not global top-k.

**pgvector.** Iterative scans **off**: HNSW returns `ef_search` candidates (say 40), `WHERE` drops most, `LIMIT 10` returns **~1 row**. Fix order: enable iterative scans → partial index on hot `doc_type` → partition by `tenant_id`. Even with iterative scans on, a very selective filter can hit `max_scan_tuples` and undershoot k — a latency safety valve, not silent success.

=== "Metadata on each chunk"

    ```text
    {
      "doc_id": "policy-441",
      "chunk_id": "policy-441#7",
      "source": "sharepoint",
      "doc_type": "policy",
      "language": "en",
      "updated_at": 1717200000,
      "acl": ["G_finance", "G_legal"],
      "embedding_model": "text-embedding-3-large",
      "version": 3,
      "title": "Travel and expense policy",
      "url": "https://intranet.example/policies/441"
    }
    ```

=== "Query-time enforcement"

    ```text
    # resolve user → groups in the app/gateway first
    groups = ["G_finance", "G_audit"]

    # mandatory filters inside the store — never only after ANN
    filter = must[
      tenant_id = current_tenant,
      acl contains_any groups,
      updated_at >= now - 90d
    ]
    search(vector=q, filter=filter, limit=10)
    ```

!!! warning "What each omission looks like in production"

    - **Post-filter ACLs in app code** → empty UX under selective users; unauthorized snippets in logs/rerankers.
    - **No iterative scans on pgvector** → `LIMIT 10` returns 2–3 rows; teams blame the model.
    - **Unindexed payload fields** → full scans; p95 collapses under load.
    - **Recency in the embedding** → stale docs rank high; a timestamp filter is correct and cheap.
    - **High-cardinality tag soup / huge `id IN (...)`** → inverted indexes explode; Pinecone's 10k `$in` cap fails hard.
    - **Tenant only as soft metadata** → one missed filter is a cross-tenant breach.

## Production concerns

ACL filtering is a **correctness and security** requirement — enforce it in the store query, inject the tenant filter server-side on every path. One miss is a breach ([scaling and operations](scaling-and-operations.md); [security](../07-production/security.md)).

Watch **filtered recall** separately. Global recall@k hides empty sets for sparse-ACL users. Track "returned < k" and recall by selectivity bucket; mid-selectivity is where graph engines quietly underperform ([RAG evaluation](../04-rag/rag-evaluation.md), [evals and testing](../07-production/evals-and-testing.md)).

**Latency** is often bimodal on planner-based engines (exact-scan vs graph). A filter that flips the plan can move p95 sharply — pin selectivity in load tests ([latency](../07-production/latency.md)). On Qdrant, payload indexes created after HNSW was built leave you without filter-aware edges until rebuild.

**Cardinality and cost.** Cap unbounded user tags. Pinecone's 10k values-per-`$in` stops naive huge ACL lists — group tags or physical isolation scale better. Serverless filters do not necessarily cut billed reads; isolation you want billed cheaply must be a namespace ([cost](../07-production/cost.md)).

**Freshness** (last 90 days) is a range filter on `updated_at`, not a similarity trick. Filter first; optional recency boost only among already-eligible hits ([production RAG](../04-rag/production-rag.md)).

## Common drill-downs

**How does Qdrant's filterable HNSW stay connected?**
Payload indexes resolve the filter; cardinality routes exact scan vs graph. At build time — with payload indexes already present — Qdrant adds extra edges so filtered subgraphs stay navigable. Index after the fact and you lack connectivity repair until rebuild.

**pgvector returns 3 rows for LIMIT 10 with a WHERE. Fix ladder?**
HNSW produced `ef_search` candidates; `WHERE` discarded most; scan stopped. Enable iterative scans (`strict_order` / `relaxed_order`); raise `ef_search` if needed; partial HNSW for a hot predicate; partition for tenant. Watch `max_scan_tuples`.

**Partition vs metadata filter?**
Mandatory low-cardinality scopes (tenant, region, environment) belong in partitions/namespaces — smaller graphs and hard isolation. Metadata filters are for ad-hoc combinable predicates. Soft-filter tenancy alone is a security review item.

**Document-level security without re-embedding on permission change?**
Resolve user → groups at request time; push `acl contains_any(groups)` as a mandatory store filter. Permission changes update the ACL payload. Short-TTL cache on group membership so revokes land quickly.

## Test yourself

??? question "A support bot returns great answers for admins but empty contexts for normal employees. Unfiltered recall@10 looks fine. What do you check first?"

    Filter selectivity and strategy. Admins often match broad ACLs (post-filter still fills k). Employees match sparse group tags → post-filter empties the shortlist. Check whether ACLs run inside the store or only in app code, whether iterative scans / filter-aware search is on, and "returned < k" rates by role. Measure recall against *filtered* ground truth.

??? question "Why can a 5% filter hurt HNSW more than a 0.05% filter on some engines?"

    At 0.05%, a good planner often brute-forces the small allow-list — exact and fast. At 5%, the engine walks the graph under a mask; without extra links or multi-hop expansion, masked nodes sever paths and greedy search dies in a pocket. Mid-selectivity is the awkward middle: too big for naive exact scan, selective enough to disconnect the graph.

??? question "You must enforce document-level security for regulated content. Is 'retrieve 50, then drop unauthorized in the service' acceptable?"

    No. It fails closed on UX under selective users and fails open on security: unauthorized text enters the process, logs, traces, caches, and possibly rerankers before the drop. Resolve groups at request time and push `acl contains_any` as a mandatory store filter. Permission changes update payload ACL, not re-embedding.

??? question "pgvector: `ORDER BY embedding <=> $q LIMIT 10` plus a selective WHERE returns 2 rows. Mechanism and fix ladder?"

    HNSW produces candidates sized by `ef_search`. Postgres applies `WHERE` and stops when LIMIT is satisfied *from the scan's perspective* — without iterative scans it does not keep pulling until 10 *matching* rows exist. Fixes: enable iterative scans (0.8.0+); partial index for a hot predicate; partition by tenant; exact search on tiny subsets. If iterative scans still undershoot k, check `max_scan_tuples`.

??? question "Should 'last 90 days only' be baked into the embedding text or applied as metadata?"

    Metadata range filter on `updated_at` (numeric epoch). Recency is a predicate, not a semantic neighbor relation. Encoding dates into text muddies similarity and cannot hard-guarantee the window. Filter first; optional recency boost among already-eligible hits.

## Go deeper

- [A Complete Guide to Filtering in Vector Search — Qdrant](https://qdrant.tech/articles/vector-search-filtering/) — pre/post/filterable-HNSW, payload indexes, cardinality planning.
- [Filtered search (pre-filtering) — Weaviate docs](https://docs.weaviate.io/weaviate/concepts/prefiltering) — allow-list, ACORN vs sweeping, flat-search cutoff.
- [pgvector README — filtering and iterative scans](https://github.com/pgvector/pgvector) — post-filter behavior, scan modes, partial indexes, partitions, bounds.
- [ACORN paper (arXiv:2403.04871)](https://arxiv.org/abs/2403.04871) — predicate-agnostic filtered HNSW; problem framing and throughput-at-fixed-recall results.
- [Filter by metadata — Pinecone docs](https://docs.pinecone.io/guides/search/filter-by-metadata) — single-stage filtered query and `$in` / `$nin` limits (10k values).

## Where this connects

- [Scaling and operations](scaling-and-operations.md) — namespace vs shared collection + filter: physical isolation vs query-correctness.
- [Vector database landscape](landscape.md) — which engines are post-filter, planner-based, or ACORN-style.
- [Production RAG](../04-rag/production-rag.md) — ACLs, freshness, and degradation in a full pipeline.
- [Ingestion and chunking](../04-rag/ingestion-and-chunking.md) — metadata design starts at ingest; bad payloads cannot be fixed only at query time.
