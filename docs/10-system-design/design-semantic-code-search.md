# Design: Semantic Code Search

> Search over a large codebase — why code is not prose, and what that changes.

!!! info "Prerequisites"

    - [How to reason about AI system design](how-to-answer.md) — capacity, deep dives, eval planes.
    - [Hybrid search](../02-embeddings-and-search/hybrid-search.md) — fusion of lexical and dense signals.
    - [Ingestion and chunking](../04-rag/ingestion-and-chunking.md) — why boundary choice dominates retrieval.
    - [ANN indexes](../02-embeddings-and-search/ann-indexes.md) — HNSW tradeoffs for the vector leg.

## The problem

Design semantic search over a company's codebase — or the retrieval layer for an AI coding assistant
over a **~30M-LOC monorepo**. Users are both humans in an IDE and LLM agents that issue many
retrievals per task.

The design must support natural-language intent queries ("where do we validate JWTs"), symbol lookup
(`validateToken`), and graph-shaped questions ("find usages") under a tight retrieval latency budget
and a commit-to-searchable freshness SLA — without shipping source to a third party if policy forbids it.

In [the governed enterprise platform](../index.md#the-running-example), this is the sibling of
document RAG: same retrieval instinct, different artifact. Code is structured, cross-referenced, and
constantly churning; treating it like PDFs produces a search system that feels smart in demos and
wrong in the editor.

## Why it is hard

Code is **not** prose. Four properties break prose-RAG defaults:

1. **Structure is meaning.** A function is a natural retrieval unit; a fixed 512-token window that
   splits a function mid-body or glues two unrelated functions produces semantically broken chunks.
   Chunk boundaries must come from the parse tree, not a token counter.
2. **Identifiers are exact-match tokens.** `getUserByEmail` is one opaque token to an embedding but a
   precise handle to a symbol index. Most real developer queries contain at least one identifier —
   a pure-embedding system loses exactly those queries.
3. **Meaning is non-local.** What `processOrder` does depends on callees defined elsewhere; usages,
   definitions, and implementations are graph relations. Embeddings capture "what this text is about,"
   not "what references this" — you need a symbol/reference index alongside vectors.
4. **Churn is constant and localized.** Thousands of commits/day touching ~0.1% of files daily —
   incremental indexing is the core engineering problem, where for prose RAG it is often an afterthought.

Prose-RAG defaults that each fail in a specific way:

| Prose default | Failure on code |
|---|---|
| Fixed-size chunks | Split functions; glue unrelated units |
| Pure embedding retrieval | Miss identifier and find-usages queries |
| Batch reindex nightly | Agents edit against yesterday's truth |
| Click-based ranking only | Agents need context sufficiency, not click MRR |

This question separates engineers who have built RAG over documents from engineers who have built
retrieval over a live codebase.

## Requirements and scale

### Clarifying questions (each tied to a design consequence)

1. **Who queries, human or LLM agent?** Agents issue 5–20 retrievals per task and tolerate ~100–300 ms;
   humans issue one and expect an IDE-fast experience. Agent traffic also changes what "good" is:
   the consumer is a context window, so ranking for usefulness-as-context beats click-ranking.
2. **Monorepo or many repos, and how big?** 30M LOC monorepo vs. 3k small repos changes sharding
   and permissions: per-repo ACLs matter in the multi-repo case.
3. **Query types to support?** Natural language "where do we validate JWTs" vs. symbol lookup
   `validateToken` vs. "find usages" — the last is a call-graph query embeddings cannot answer.
4. **Freshness requirement?** Search over yesterday's code misleads an agent editing today's.
   Commit-to-searchable SLA drives the whole indexing design.
5. **Can code leave the environment?** Embedding via external API vs. self-hosted model — many
   orgs forbid shipping source to a third party; also decides whether the vector store may hold
   plaintext snippets or only pointers.
6. **Languages?** Tree-sitter covers the mainstream; a Cobol tail gets line-based chunking fallback.

### Requirements (assumed)

| Kind | Requirement |
|---|---|
| Corpus | 30M-LOC monorepo (~400k files) |
| Users | 3k engineers, both IDE users and coding agents |
| Query types | NL and symbol queries |
| Latency | p95 < 300 ms retrieval |
| Freshness | Commit-to-searchable < 60 s on changed files |
| Privacy | Source never leaves the VPC (self-hosted embedding model) |
| ACLs | Per-path ACLs are coarse (assume repo-visible to all engineers; note where per-path filtering would slot in) |

### Capacity estimates

| Quantity | Estimate | Derivation |
|---|---|---|
| Source size | ~1.5 GB, ~1.2B tokens | 30M LOC × ~40 tokens/line effective |
| Chunks | ~4M | AST chunks avg ~300 tokens (functions/classes/blocks) |
| Vector storage | ~12 GB int8 | 4M × 768-dim code-embedding model; fits one node + replica |
| Full index build | ~4–6 h | embedding-bound: ~1.2B tokens through self-hosted GPU workers (~2 GPUs) |
| Daily churn | ~2k commits, ~15k changed files | → ~150k chunks/day re-embedded ≈ 2/s average — trivial if incremental |
| Query load | ~20 QPS peak | 3k engineers + agents at ~5–20 retrievals/task |
| Serving cost | ~$2–3k/month | 2 embedding GPUs + vector/symbol index nodes; no per-query API cost |

**Explicit arithmetic:**

- **Tokens:** 30,000,000 LOC × 40 tokens/line ≈ **1,200,000,000 tokens (1.2B)**.
- **Chunks:** at ~300 tokens/chunk average, 1.2B / 300 = **4,000,000 chunks**.
- **Vector storage:** 768-dim int8 ≈ 768 bytes ≈ 0.75 KB raw; with HNSW overhead planning
  **~3 KB/vector** order lands near 4M × 3 KB = 12 GB — matches **~12 GB int8** design figure for a
  768-dim code model on one node + replica.
- **Daily re-embed:** 150,000 chunks/day / 86,400 ≈ **1.74 ≈ 2 chunks/s** average — trivial if
  incremental; bursts need 10× headroom.
- **Full rebuild:** 1.2B tokens through ~2 GPUs in **4–6 hours** (embedding-bound); blue/green only.

## The design

```mermaid
flowchart LR
  subgraph Indexing
    G["Git: commit / merge events"] --> D["Diff service: Merkle tree of file hashes"]
    D --> PW["Parse workers: tree-sitter AST"]
    PW --> CH["AST chunker: function/class units"]
    PW --> SY["Symbol extractor: defs, refs"]
    CH --> EM["Self-hosted embedder"]
    EM --> VX["Vector index HNSW"]
    SY --> SX["Symbol + trigram index"]
  end
  subgraph Serving
    Q["Query: NL or identifier"] --> QC["Query classifier + embed"]
    QC --> VX
    QC --> SX
    VX --> FU["Fusion RRF"]
    SX --> FU
    FU --> RR["Rerank top 100 to 20"]
    RR --> EXP["Optional graph expand: defs/callees"]
    EXP --> OUT["Ranked snippets + file:line"]
  end

  classDef primary fill:#C9CFF5,stroke:#3644B0,color:#22242E,stroke-width:2px
  classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
  classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
  classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px

  class QC,FU,RR,EXP,OUT primary
  class G,D,PW,CH,SY,EM,Q support
  class VX,SX store
```

### AST-aware chunking

Parse with tree-sitter (one grammar per language, uniform API). Chunk rule:

- Each top-level function/method/class is a chunk.
- Oversized nodes split at child boundaries (a class into methods, a long function at block boundaries).
- Tiny adjacent nodes (imports, constants) merge up to a ~300–500-token budget.

Each chunk is embedded with a **context header** — file path, enclosing class, imports summary,
docstring — because `def process(self, item)` is meaningless without knowing it is in
`billing/invoices.py`. Measured effect in the literature (cAST): structure-aligned chunks beat
fixed-size on both retrieval and downstream codegen benchmarks.

!!! tip "Key insight"

    The chunker is the retrieval model for code. A better embedding on bad boundaries loses to a
    mediocre embedding on AST-aligned units with path/class headers.

### Two indexes, one query plane

- **Symbol/keyword side:** exact + trigram index over identifiers (handles `getUserByEmail`, camelCase
  splitting, substring matches — the Zoekt/GitHub-Blackbird family) plus a def/ref table from the
  extractor for go-to-definition and find-usages.
- **Vector side:** HNSW over chunk embeddings from a code-specific model for NL → code intent queries.
- A lightweight **query classifier** routes: identifier-shaped queries hit symbols first; NL queries fan
  out to both; results merge with reciprocal rank fusion, then a small cross-encoder reranks 100 → 20
  (~40 ms). For agent consumers, an optional **graph expansion** step pulls definitions of symbols
  referenced by top hits — the retrieved function plus its immediate callees is a far better context
  block than the function alone.

### Incremental re-indexing on commits — the deep-dive magnet

Maintain a Merkle tree of file-content hashes per branch head (the approach Cursor documents publicly).
On push:

1. Compare trees root-down to find changed files in O(changed) not O(total).
2. Re-parse and re-chunk only those files.
3. Diff chunks by content hash so an edit touching one function re-embeds one chunk, not the file's twenty.
4. Deletes tombstone immediately; upserts land in the vector index's write buffer (searchable
   pre-merge in HNSW implementations with a WAL/buffer tier).

**Branch handling:** index main fully; serve feature-branch queries as main's index + an overlay of
that branch's changed files, avoiding per-branch full copies.

**Commit-to-searchable p95 target: 30 s** (parse ~1 s, embed ~2 s for a typical diff; the budget is
queue headroom for merge-train bursts — provision for 10× average). The **4–6 h full rebuild** path
stays available for embedding-model upgrades as a blue/green swap. SLA requirement is commit-to-
searchable **< 60 s**; 30 s p95 leaves headroom.

### Serving path — latency budget

| Stage | p50 | p95 |
|---|---|---|
| Query classify + embed | 15 ms | 40 ms |
| Symbol/trigram search | 10 ms | 30 ms |
| ANN search (parallel with symbols) | 15 ms | 40 ms |
| Fusion + rerank 100 → 20 | 40 ms | 90 ms |
| Graph expansion (agent mode) | 20 ms | 60 ms |
| **Total** | **~90 ms** | **~260 ms** |

p95 without graph expand: 40 + 30 + 40 + 90 = **200 ms** (ANN and symbol in parallel → max(30,40)=40).
With graph expand: 200 + 60 = **260 ms** < 300 ms target.

### Evaluation

Golden set of 300+ (query → expected file:line spans), three slices scored separately — **NL intent**,
**identifier lookup**, **find-usages** — because a mean over slices hides regressions in one.
recall@10 and MRR per slice on every chunker/model/fusion change.

Online: click-through position for humans; for agents the metric that matters is **task-level** —
did the coding agent's edit succeed with retrieved context — sampled via agent-trace review, since
snippet-level relevance can look fine while the agent starves for the one callee it needed. Mine
zero-click and agent-retry queries weekly into the golden set.

## Key decisions and tradeoffs

| Decision | Choice | Tradeoff |
|---|---|---|
| Chunking | AST-aligned, not fixed tokens | Language grammar coverage; Cobol-like tails need fallback |
| Indexes | Symbol/trigram + vector + def/ref | Three stores to keep consistent; correct query-class coverage |
| Embeddings | Self-hosted code model in VPC | GPU ops cost; no per-query API; source stays inside |
| Incremental sync | Merkle file hashes + chunk content hashes | Complexity vs full reindex; only viable path at monorepo churn |
| Branch search | Main + overlay | Not a full per-branch index; rare deep-branch queries may miss unindexed history |
| Agent context | Optional graph expansion | +20–60 ms; large gain in context sufficiency |
| Generated/vendored code | Exclude by pattern | Risk of missing generated sources of truth; usually 30–50% noise reduction |

!!! warning "Common misconception"

    "Embeddings capture what code is about, so they can answer impact analysis." They cannot
    reliably. "What breaks if I change this?" needs an **exact** def/ref graph. A 95%-recall usages
    list is a broken refactor tool.

## The flows

### Flow A — Natural-language query (human or agent)

1. Query classifier labels NL intent.
2. Embed query; fan out to vector ANN and symbol/trigram in parallel.
3. Reciprocal rank fusion → cross-encoder rerank 100 → 20.
4. Optional graph expansion for agent mode (defs/callees of top hits).
5. Return ranked snippets with file:line.

**Breaks when:** chunk headers omit path/class, fusion over-weights dense on identifier-heavy NL, or
generated code crowds the top ranks.

### Flow B — Identifier / find-usages query

1. Classifier detects identifier shape (or explicit find-usages intent).
2. Symbol/trigram and def/ref table are primary; vectors optional for ranking context.
3. Return exact defs/refs with file:line — **no approximate substitution** for usages lists.

**Breaks when:** symbol extractor missed a language construct, or someone routes usages through ANN.

### Flow C — Commit incremental index

1. Git commit/merge event → Merkle diff of file hashes.
2. Parse only changed files; re-chunk; content-hash diff chunks.
3. Re-embed changed chunks only; tombstone deletes; update def/ref.
4. Searchable within tens of seconds (p95 ~30 s; SLA < 60 s).

**Breaks when:** git events drop (index divergence), or content-hash treats renames as full logical churn
(accepted cost — re-embed throughput provisioned above average).

### Flow D — Embedding model upgrade

1. Full 4–6 h rebuild into shadow index.
2. Slice-wise eval gate (NL / identifier / usages).
3. Cut over; keep old index for instant rollback.

**Breaks when:** cutover without per-slice metrics (mean recall hides a dead identifier path).

## Failure modes and degradation

| Failure | Response |
|---|---|
| Dropped git event / silent staleness | Reconcile Merkle roots against git every 10 min; on drift, replay the gap |
| Parser failure (new syntax, generated files) | Fall back to line-window chunking; log per-language |
| Generated/vendored noise | Exclude by pattern — 30–50% of many monorepos; quality *and* cost win |
| Embedding-model upgrade risk | Shadow index, eval-gated cutover, keep old for rollback |
| Overload on query path | Skip graph expansion first, then skip rerank, then symbol-only for identifier-shaped queries |
| Privacy tightening | Store embeddings + file:line only; hydrate snippet text from git host at query time under caller credentials |

Index divergence is the **characteristic** failure for code search: the index looks healthy while
serving yesterday's truth. Heartbeat reconciliation is not optional ops polish.

## Common drill-downs

**Why not just grep? It's a monorepo, ripgrep is fast.**

Concede the half-truth: for identifier queries, lexical search is excellent — that's why the design
keeps a trigram/symbol index and routes those queries to it. Grep fails on intent queries ("where do
we throttle outbound webhooks") where the vocabulary in the query appears nowhere in the code, and
on ranking (10k matches, no relevance order). The design is grep + structure + embeddings, not
embeddings instead of grep.

**An engineer renames a function used in 400 files. What does your index do?**

The defining file re-chunks and re-embeds (~1 chunk). The 400 call sites changed one token each —
content hashes differ, so those chunks re-embed too (~400 chunks, ~30 s through the queue). The
def/ref table updates transactionally with the symbol extractor pass. Point out the subtlety:
embeddings of *semantically unchanged* callers churn — content-hash diffing can't tell a rename from
logic change; that's accepted cost, and it's why re-embed throughput is provisioned above average churn.

**Embeddings capture "what code is about" — how do you answer "what breaks if I change this"?**

You don't, with vectors — that's the def/ref graph's job, and it must be exact, not approximate:
a 95%-recall usages list is a broken refactor. Keep impact queries on the symbol side entirely;
use embeddings only for discovery-shaped questions. Knowing which questions must never be answered
probabilistically is the distinction that matters in practice.

**How does this change if code can't be sent to any external API?**

It's already designed for that: self-hosted embedding model (open-weight code embedders are
competitive), vector store in VPC. Extra hardening if required: store embeddings + file:line
pointers only, hydrate snippet text from the git host at query time under the caller's credentials —
the index then never holds plaintext, which also solves per-path ACLs (hydration fails for
unauthorized files; filter hits by the caller's repo grants before hydration to avoid oracle leaks
via result counts).

**Your NL recall is fine but agents still retrieve useless context. Why?**

Snippet relevance ≠ context sufficiency: the agent got the right function but not its helper, or five
near-duplicate hits from generated code crowding out the one distinct file. Fixes: graph expansion of
top hits, near-duplicate collapse at rank time, and evaluating on agent task success rather than
recall@k alone.

## Test yourself

??? question "Fixed 512-token chunks with 50-token overlap on a Python monorepo. Name two concrete retrieval failures."

    (1) A 600-token function is split mid-body so neither chunk embeds the full algorithm or signature
    context. (2) End of one function + start of the next are glued into one vector, so ANN returns a
    chimera snippet that confuses agents. AST chunking at function/method boundaries with path/class
    headers fixes both classes.

??? question "Daily churn is 150k chunks. You batch-reindex the whole 4M chunks every night. What goes wrong for agents?"

    Average re-embed load is only ~2/s if incremental, but nightly full reindex means daytime commits
    are invisible until night — agents edit against stale code, and a 4–6 h full build also steals
    GPU from serving embeds. Incremental Merkle + chunk-hash is mandatory; full rebuild is for model
    upgrades only.

??? question "p95 total is 260 ms with graph expand. Product wants 100 ms. What do you cut first and why?"

    Drop graph expansion for human IDE path (save ~20–60 ms) and keep it for agents who need context
    sufficiency. Next: cap rerank candidates (100 → 50) trading a little ranking quality. Do not drop
    the symbol index — identifier queries would regress sharply for a small average latency win.

??? question "Mean recall@10 improved after a model change, but find-usages complaints spike. Diagnose."

    Slices were not scored separately. The dense model improved NL while a symbol-extractor or fusion
    regression broke the usages path — mean hid it. Always gate on NL / identifier / find-usages
    slices independently; usages must stay on the exact graph.

??? question "Vendored and generated code are 40% of the tree. Keep them in the index or not?"

    Default exclude by pattern: they dominate ANN with near-duplicates and inflate embed cost. If a
    team must search generated protobuf stubs, allowlist specific paths rather than indexing all
    vendor trees. Measure agent task success before/after — noise reduction often helps more than
    another embedding upgrade.

## Go deeper

- [The technology behind GitHub's new code search — GitHub Engineering](https://github.blog/2023-02-06-the-technology-behind-githubs-new-code-search/) —
  Blackbird: ngram indexing and sharding for exact code search at extreme scale; the lexical half of this design.
- [Securely indexing large codebases — Cursor](https://cursor.com/blog/secure-codebase-indexing) —
  the Merkle-tree incremental sync and privacy-preserving indexing pipeline this design borrows.
- [How Cody understands your codebase — Sourcegraph](https://sourcegraph.com/blog/how-cody-understands-your-codebase) —
  context-fetching for a production coding assistant, including their move away from pure embeddings.
- [cAST: Enhancing Code Retrieval-Augmented Generation with Structural Chunking via Abstract Syntax Tree](https://arxiv.org/abs/2506.15655) —
  the measured case for AST-aligned chunking over fixed-size.

## Where this connects

- [Enterprise RAG](design-enterprise-rag.md) — same hybrid + eval discipline over prose documents;
  contrast chunking and freshness assumptions.
- [Hybrid search](../02-embeddings-and-search/hybrid-search.md) — RRF and when lexical wins — the
  mechanism behind symbol+vector fusion.
- [Agent foundations](../05-agents/agent-foundations.md) — how coding agents consume retrieval as
  multi-step context, not single-shot search.
- [Open source and self-hosting](../08-model-landscape/open-source-self-hosting.md) — serving the
  code embedding model inside the VPC.
