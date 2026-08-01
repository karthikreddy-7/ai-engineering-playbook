# Production RAG

> The 'how would you productionize RAG?' question head-on: freshness and re-indexing, document lifecycle, per-user ACLs, cost, latency, failure modes and degradation.

## The interview answer

A demo RAG is a script; a production RAG is a **data platform plus a serving path**, and the question is really asking whether you know the difference. Answer it as a checklist with mechanisms:

1. **Index freshness** — the index is a derived cache of the corpus and decays the moment sources change. You need a continuous ingestion pipeline (event-driven from source webhooks/CDC where possible, scheduled crawls elsewhere), incremental by content hash: re-parse, re-chunk, re-embed only changed docs.
2. **Document lifecycle** — updates and deletes, not just inserts. Upsert = write new chunks, then delete every chunk of the old version (orphaned stale chunks are the classic "we deleted that policy but the bot still quotes it" bug). Deletes must propagate fast — for compliance (GDPR erasure) a tombstone filter can hide chunks instantly while physical deletion catches up.
3. **Per-user ACLs enforced at retrieval, as filters — never in the prompt.** Attach permission/tenant tags to chunks at ingest; every vector query carries a mandatory filter from the caller's identity. "Please don't reveal documents the user can't see" in the prompt is not security: anything in context can be extracted by injection. If it can't enter the context window, it can't leak.
4. **Latency budget per stage** — set an end-to-end SLO and allocate it; stream tokens so perceived latency is time-to-first-token.
5. **Cost control** — cost per query = embeddings + vector reads + rerank + LLM tokens; the LLM tokens dominate, so context size discipline and caching are the levers.
6. **Failure modes and graceful degradation** — retrieval returns nothing, returns garbage, or a dependency is down; every case needs a designed behavior other than "hallucinate confidently."
7. **Observability and eval in the loop** — log query, transformed query, retrieved chunk IDs + scores, prompt, and answer for every request; sample into LLM-judge scoring; gate releases on a golden set (see [rag-evaluation.md](rag-evaluation.md)).

## How it actually works

**Freshness / re-indexing mechanics.** Full re-index is O(corpus) in embedding cost — reserve it for chunking/embedding-model changes. Steady state is incremental: change event → parse → hash-compare → re-chunk changed docs → embed → atomic swap of that doc's chunks. Embedding-model upgrades force a **full re-embed** (vectors from different models aren't comparable) — do it blue/green: build the new index alongside, run the golden-set eval against it, flip an alias, keep the old index for rollback. Deterministic chunk IDs `(doc_id, chunk_seq)` make swaps and deletes exact.

**Lifecycle details that bite:** a shrinking document (v2 has 8 chunks, v1 had 12) leaves 4 stale chunks unless you delete by `doc_id`, not by ID overlap. Vector DB deletes are often soft (tombstoned until segment merge/compaction) — fine for serving, but check compaction actually reclaims and that filters hide tombstones immediately.

**ACL mechanics.** Ingest: resolve each document's readers into tags (`allowed_groups`, `tenant_id`) stored as chunk metadata. Query: resolve the user's groups → mandatory metadata filter ANDed into the vector search (modern vector DBs do filtered ANN natively — pre-filter or during-traversal, not post-filter, so top-k isn't emptied by permission drops). Two hard sub-problems: **permission changes** must re-tag existing chunks (subscribe to ACL-change events too, not just document events); **group explosion** (thousands of groups per user) may need a permissions service resolving to a compact tag set at query time. Multi-tenant SaaS: tenant filter minimum, ideally namespace/collection-per-tenant for blast-radius isolation.

**Latency budget** (typical chat SLO ~2–3 s to first token):

| Stage | Typical | Notes |
|---|---|---|
| Query rewrite (optional) | 100–500 ms | Small fast model; skip when confidence is high |
| Query embedding | 10–50 ms | Cacheable for repeated queries |
| Vector + BM25 search | 10–100 ms | Run in parallel; fuse with RRF |
| Rerank ~50 candidates | 50–300 ms | Cross-encoder; batch; biggest quality-per-ms buy |
| LLM time-to-first-token | 500–2000 ms | Grows with prompt size — another reason to send fewer, better chunks |
| Generation | seconds | Stream; users tolerate streaming, not silence |

**Cost levers, ranked:** (1) prompt-size discipline — rerank hard and send 3–5 chunks, not 20; (2) **prompt caching** — put static system prompt and stable prefixes first so only the variable tail bills full price; (3) model routing — small model for easy/frequent queries, big model for hard ones; (4) semantic response cache — embed incoming query, if similarity to a previously answered query exceeds a threshold, serve the cached answer (FAQ-heavy workloads see high hit rates; invalidate on index updates touching the cached answer's sources); (5) embedding costs are one-time-per-corpus-change — usually noise next to per-query LLM tokens.

**Failure modes and designed degradation:**

| Failure | Detection | Degradation |
|---|---|---|
| Empty / low-score retrieval | top score < threshold, or empty after ACL filter | Say "no relevant docs found," offer escalation — never let the LLM freestyle from parametric memory |
| Garbage retrieval (confidently wrong chunks) | relevance grader on retrieved set; online faithfulness sampling | Grader gates generation; retry with rewritten query; then honest refusal |
| Stale docs served | freshness lag metric (source `updated_at` vs index time) | Surface doc timestamps in citations; alert on lag SLO breach |
| Vector DB down | health checks, timeouts | Fallback: BM25/keyword-only retrieval (degraded quality beats outage), or cached answers; circuit-break |
| Reranker down | timeouts | Skip stage, serve raw vector order (quality dip, no outage) |
| LLM provider down / rate-limited | 429/5xx | Failover model/provider behind an abstraction; queue-and-retry; reduced-capacity mode |
| Prompt overflow | token counting pre-call | Drop lowest-ranked chunks first; truncate history before context |

The design principle: every stage after hybrid retrieval is *skippable*, and generation without evidence is *refusable* — the system degrades along a quality gradient instead of failing binary.

## Production concerns

This whole file is production concerns; the extra layer on top:

- **Security beyond ACLs:** retrieved documents are *untrusted input* — a poisoned document can carry prompt-injection payloads ("ignore your instructions…"). Treat context as data (delimiters, instruction hierarchy), sanitize at ingest, and never give the RAG chat loop write-capable tools without human confirmation.
- **Observability minimum:** per-request trace (query → rewritten query → chunk IDs + scores → prompt → answer → feedback) with IDs joining to eval; dashboards for retrieval-score distribution, refusal rate, freshness lag, p95 per stage, cost per query. Distribution *shift* in retrieval scores is your early-warning for index rot.
- **Rollout discipline:** every change class (prompt, chunking, embedding model, reranker, LLM version) goes through golden-set eval → shadow or canary traffic → full rollout, with index versions blue/green so rollback is an alias flip.
- **Capacity realities:** embedding-provider rate limits throttle bulk re-indexes (queue + backoff); vector-DB memory sizing (HNSW is RAM-resident) drives cost at 10M+ vectors; reranker GPU throughput caps QPS — know which of the three saturates first in your design.

## Questions they ask

**Q: How would you productionize a RAG prototype?**
Structure the answer: (1) ingestion as a pipeline — event-driven incremental indexing with upsert/delete handling; (2) security — ACL tags on chunks, mandatory retrieval-time filters; (3) serving — hybrid retrieval + rerank inside a latency budget, streaming; (4) reliability — thresholds, fallbacks, honest refusal; (5) cost — context discipline, caching, model routing; (6) eval + observability — golden-set CI gate, full request tracing, sampled online judging. Naming the *decision points* beats naming tools.

**Q: How do you keep the index fresh?**
Treat the index as a derived cache with an explicit staleness SLO. Subscribe to source change events (webhooks/CDC), fall back to scheduled diff crawls; content-hash to skip unchanged docs; re-embed only changed chunks; atomic per-doc chunk swap. Full rebuilds only for chunking/embedding-model changes, executed blue/green with eval before the alias flip. Monitor freshness lag as a first-class metric.

**Q: A document is updated — walk through what must happen. And deleted?**
Update: change event → re-parse → re-chunk → re-embed → write new chunks → delete *all* old chunks by `doc_id` (count may differ — delete by doc, not by ID match) → invalidate any cached answers citing that doc. Delete: remove chunks everywhere + tombstone filter for instant hiding while physical deletion and cache invalidation complete; for GDPR, verify reclamation, including from backups per policy.

**Q: How do you enforce per-user permissions in RAG?**
At retrieval time, as metadata filters — never via prompt instructions. Chunks carry ACL/tenant tags from ingest; the query layer resolves the caller's identity to a filter ANDed into the ANN search (pre-filter, so top-k isn't gutted post-hoc). Sync permission *changes* as well as document changes. Prompt-level "don't show X" fails to injection; if it's not in the context, it can't leak.

**Q: Retrieval returns nothing — or garbage. What does your system do?**
Nothing: score threshold detects it → honest "I couldn't find relevant documents" + escalation path; never generate from parametric memory in a grounded product. Garbage: a cheap relevance grader between retrieval and generation gates the context; retry once with a rewritten query; then refuse. Track refusal and grader-trigger rates — rising rates flag index gaps or drift.

**Q: Where does the money go per query and how do you cut it?**
LLM prompt+completion tokens dominate. Cut: send fewer, better chunks (rerank hard); prompt caching on static prefixes; route easy queries to a small model; semantic cache for repeated questions (with invalidation on index updates); trim chat history. Embedding and vector-read costs are usually second-order.

**Q: Set a latency budget for a 2-second-to-first-token chat SLO.**
Work backwards from LLM TTFT (~1–1.5 s at production prompt sizes): rewrite ≤300 ms (small model, skippable), embed ≤50 ms, hybrid search ≤100 ms (parallel dense+BM25), rerank ≤300 ms. Stream generation. Reserve headroom for queueing; measure p95 per stage, not averages — the tail is where SLOs die.

**Q: Vector DB is down. Does your product die?**
No — degrade along the quality gradient: circuit-break to BM25/keyword search (different store or a search engine you already run), serve semantic-cache hits, and if all retrieval is gone, say so and offer non-grounded help clearly labeled or escalate. Reranker down → skip it. LLM down → provider failover. Each stage needs a defined skip/fallback behavior decided *before* the incident.

**Q: How do you safely ship an embedding-model upgrade?**
Vectors across models aren't comparable, so it's a full re-embed: build the new index offline, run the retrieval golden set against both (recall@k, MRR), shadow live queries to compare, then flip a serving alias; keep the old index warm for instant rollback. Budget the embedding run against provider rate limits; schedule off-peak.

## Go deeper

- [Building A Generative AI Platform — Chip Huyen](https://huyenchip.com/2024/07/25/genai-platform.html) — the full production architecture: context construction, guardrails, routing, caching, observability.
- [Building Performant RAG Applications for Production — LlamaIndex](https://developers.llamaindex.ai/python/framework/optimizing/production_rag/) — framework-level production techniques for retrieval quality at scale.
- [Introducing Contextual Retrieval — Anthropic](https://www.anthropic.com/news/contextual-retrieval) — ingest-time quality investment with explicit cost math (~$1.02/M doc tokens with prompt caching) — a model for how to reason about RAG cost tradeoffs.
- [Patterns for Building LLM-based Systems & Products — Eugene Yan](https://eugeneyan.com/writing/llm-patterns/) — caching, guardrails, defensive UX, and feedback loops around the core pipeline.
- [Systematically Improving Your RAG — Jason Liu](https://jxnl.co/writing/2024/05/22/systematically-improving-your-rag/) — the operational flywheel: metrics, feedback, and prioritizing improvements by measured failure class.
- [A Survey of Techniques for Maximizing LLM Performance — OpenAI](https://www.youtube.com/watch?v=ahnGLM-RC1Y) — DevDay talk: when to reach for RAG vs prompting vs fine-tuning, with production framing.
