# Design: Semantic Code Search

> Search over a large codebase — why code is not prose, and what that changes.

## The question

Phrasings: "Design semantic search over our company's codebase." / "Build the retrieval layer for an
AI coding assistant over a 30M-LOC monorepo." What they're testing: whether you understand that code
is a **structured, cross-referenced artifact** — so prose-RAG defaults (fixed-size chunks, pure
embedding retrieval, batch reindexing) each fail in a specific way — and whether you can design the
hybrid of classic code-intelligence (symbols, ASTs) with embeddings that production systems actually
use. This question separates people who have built RAG from people who have only built it over PDFs.

## Clarifying questions to ask

1. **Who queries, human or LLM agent?** (Agents issue 5–20 retrievals per task and tolerate ~100–300 ms;
   humans issue one and expect an IDE-fast experience. Agent traffic also changes what "good" is:
   the consumer is a context window, so ranking for usefulness-as-context beats click-ranking.)
2. **Monorepo or many repos, and how big?** (30M LOC monorepo vs. 3k small repos changes sharding
   and permissions: per-repo ACLs matter in the multi-repo case.)
3. **Query types to support?** (Natural language "where do we validate JWTs" vs. symbol lookup
   `validateToken` vs. "find usages" — the last is a call-graph query embeddings cannot answer.)
4. **Freshness requirement?** (Search over yesterday's code misleads an agent editing today's.
   Commit-to-searchable SLA drives the whole indexing design.)
5. **Can code leave the environment?** (Embedding via external API vs. self-hosted model — many
   orgs forbid shipping source to a third party; also decides whether the vector store may hold
   plaintext snippets or only pointers.)
6. **Languages?** (Tree-sitter covers the mainstream; a Cobol tail gets line-based chunking fallback.)

## The design

### Requirements (assumed)

30M-LOC monorepo (~400k files), 3k engineers, both IDE users and coding agents. NL and symbol
queries; p95 < 300 ms retrieval; commit-to-searchable < 60 s on changed files; source never leaves
the VPC (self-hosted embedding model); per-path ACLs are coarse (assume repo-visible to all
engineers; note where per-path filtering would slot in).

### Why code ≠ prose — say this before the architecture

- **Structure is meaning.** A function is a natural retrieval unit; a fixed 512-token window that
  splits a function mid-body or glues two unrelated functions produces semantically broken chunks.
  Chunk boundaries must come from the parse tree, not a token counter.
- **Identifiers are exact-match tokens.** `getUserByEmail` is one opaque token to an embedding but a
  precise handle to a symbol index. Most real developer queries contain at least one identifier —
  a pure-embedding system loses exactly those queries.
- **Meaning is non-local.** What `processOrder` does depends on callees defined elsewhere; usages,
  definitions, and implementations are graph relations. Embeddings capture "what this text is about,"
  not "what references this" — you need a symbol/reference index alongside vectors.
- **Churn is constant and localized.** Thousands of commits/day touching ~0.1% of files daily —
  incremental indexing is the core engineering problem, where for prose RAG it's often an afterthought.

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

### Architecture

```mermaid
flowchart LR
  subgraph Indexing
    G["Git: commit / merge events"] --> D["Diff service: Merkle tree of file hashes"]
    D --> PW["Parse workers: tree-sitter AST"]
    PW --> CH["AST chunker: function/class units"]
    PW --> SY["Symbol extractor: defs, refs"]
    CH --> EM["Self-hosted embedder"]
    EM --> VX["Vector index (HNSW)"]
    SY --> SX["Symbol + trigram index"]
  end
  subgraph Serving
    Q["Query: NL or identifier"] --> QC["Query classifier + embed"]
    QC --> VX
    QC --> SX
    VX --> FU["Fusion (RRF)"]
    SX --> FU
    FU --> RR["Rerank top 100 → 20"]
    RR --> EXP["Optional graph expand: defs/callees of hits"]
    EXP --> OUT["Ranked snippets + file:line"]
  end
```

**AST-aware chunking.** Parse with tree-sitter (one grammar per language, uniform API). Chunk rule:
each top-level function/method/class is a chunk; oversized nodes split at child boundaries (a class
into methods, a long function at block boundaries); tiny adjacent nodes (imports, constants) merge
up to a ~300–500-token budget. Each chunk is embedded with a context header — file path, enclosing
class, imports summary, docstring — because `def process(self, item)` is meaningless without knowing
it's in `billing/invoices.py`. Measured effect in the literature (cAST): structure-aligned chunks
beat fixed-size on both retrieval and downstream codegen benchmarks.

**Two indexes, one query plane.**
- *Symbol/keyword side*: exact + trigram index over identifiers (handles `getUserByEmail`, camelCase
  splitting, substring matches — the Zoekt/GitHub-Blackbird family) plus a def/ref table from the
  extractor for go-to-definition and find-usages.
- *Vector side*: HNSW over chunk embeddings from a code-specific model for NL → code intent queries.
- A lightweight query classifier routes: identifier-shaped queries hit symbols first; NL queries fan
  out to both; results merge with reciprocal rank fusion, then a small cross-encoder reranks 100 → 20
  (~40 ms). For agent consumers, an optional **graph expansion** step pulls definitions of symbols
  referenced by top hits — the retrieved function plus its immediate callees is a far better context
  block than the function alone.

**Incremental re-indexing on commits — the deep-dive magnet.** Maintain a Merkle tree of file-content
hashes per branch head (the approach Cursor documents publicly). On push: compare trees root-down to
find changed files in O(changed) not O(total); re-parse and re-chunk only those; diff chunks by
content hash so an edit touching one function re-embeds one chunk, not the file's twenty. Deletes
tombstone immediately; upserts land in the vector index's write buffer (searchable pre-merge in HNSW
implementations with a WAL/buffer tier). Branch handling: index main fully; serve feature-branch
queries as main's index + an overlay of that branch's changed files, avoiding per-branch full copies.
Commit-to-searchable p95 target: 30 s (parse ~1 s, embed ~2 s for a typical diff; the budget is queue
headroom for merge-train bursts — provision for 10x average, and the 4–6 h full rebuild path stays
available for embedding-model upgrades as a blue/green swap).

### Serving path — latency budget

| Stage | p50 | p95 |
|---|---|---|
| Query classify + embed | 15 ms | 40 ms |
| Symbol/trigram search | 10 ms | 30 ms |
| ANN search (parallel with symbols) | 15 ms | 40 ms |
| Fusion + rerank 100 → 20 | 40 ms | 90 ms |
| Graph expansion (agent mode) | 20 ms | 60 ms |
| **Total** | **~90 ms** | **~260 ms** |

### Evaluation

Golden set of 300+ (query → expected file:line spans), three slices scored separately — NL intent,
identifier lookup, find-usages — because a mean over slices hides regressions in one. recall@10 and
MRR per slice on every chunker/model/fusion change. Online: click-through position for humans; for
agents the metric that matters is **task-level** — did the coding agent's edit succeed with retrieved
context — sampled via agent-trace review, since snippet-level relevance can look fine while the agent
starves for the one callee it needed. Mine zero-click and agent-retry queries weekly into the golden set.

### Operations

Index divergence is the characteristic failure: a dropped git event leaves the index silently stale →
reconcile by comparing Merkle roots against git every 10 min; on drift, replay the gap. Parser
failures (new syntax, generated files) fall back to line-window chunking and are logged per-language;
generated/vendored code is excluded by pattern (it's 30–50% of many monorepos and pure noise —
excluding it is a quality *and* cost win worth stating). Embedding-model upgrade = full 4–6 h rebuild
into a shadow index, eval-gated cutover, keep the old index for instant rollback.

## Deep-dive traps

1. **"Why not just grep? It's a monorepo, ripgrep is fast."** Concede the half-truth: for identifier
   queries, lexical search is excellent — that's why the design keeps a trigram/symbol index and
   routes those queries to it. Grep fails on intent queries ("where do we throttle outbound
   webhooks") where the vocabulary in the query appears nowhere in the code, and on ranking (10k
   matches, no relevance order). The design is grep + structure + embeddings, not embeddings instead of grep.
2. **"An engineer renames a function used in 400 files. What does your index do?"** The defining
   file re-chunks and re-embeds (~1 chunk). The 400 call sites changed one token each — content
   hashes differ, so those chunks re-embed too (~400 chunks, ~30 s through the queue). The def/ref
   table updates transactionally with the symbol extractor pass. Point out the subtlety: embeddings
   of *semantically unchanged* callers churn — content-hash diffing can't tell a rename from logic
   change; that's accepted cost, and it's why re-embed throughput is provisioned above average churn.
3. **"Embeddings capture 'what code is about' — how do you answer 'what breaks if I change this'?"**
   You don't, with vectors — that's the def/ref graph's job, and it must be exact, not approximate:
   a 95%-recall usages list is a broken refactor. Keep impact queries on the symbol side entirely;
   use embeddings only for discovery-shaped questions. Knowing which questions must never be answered
   probabilistically is the senior signal here.
4. **"How does this change if code can't be sent to any external API?"** It's already designed for
   that: self-hosted embedding model (open-weight code embedders are competitive), vector store in
   VPC. Extra hardening if required: store embeddings + file:line pointers only, hydrate snippet text
   from the git host at query time under the caller's credentials — the index then never holds
   plaintext, which also solves per-path ACLs (hydration fails for unauthorized files; filter hits by
   the caller's repo grants before hydration to avoid oracle leaks via result counts).
5. **"Your NL recall is fine but agents still retrieve useless context. Why?"** Snippet relevance ≠
   context sufficiency: the agent got the right function but not its helper, or five near-duplicate
   hits from generated code crowding out the one distinct file. Fixes: graph expansion of top hits,
   near-duplicate collapse at rank time, and evaluating on agent task success rather than recall@k alone.

## Go deeper

- [The technology behind GitHub's new code search — GitHub Engineering](https://github.blog/2023-02-06-the-technology-behind-githubs-new-code-search/) —
  Blackbird: ngram indexing and sharding for exact code search at extreme scale; the lexical half of this design.
- [Securely indexing large codebases — Cursor](https://cursor.com/blog/secure-codebase-indexing) —
  the Merkle-tree incremental sync and privacy-preserving indexing pipeline this design borrows.
- [How Cody understands your codebase — Sourcegraph](https://sourcegraph.com/blog/how-cody-understands-your-codebase) —
  context-fetching for a production coding assistant, including their move away from pure embeddings.
- [cAST: Enhancing Code Retrieval-Augmented Generation with Structural Chunking via Abstract Syntax Tree](https://arxiv.org/abs/2506.15655) —
  the measured case for AST-aligned chunking over fixed-size.
