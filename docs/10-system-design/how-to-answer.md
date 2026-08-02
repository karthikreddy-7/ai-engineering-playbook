# How to Answer AI System Design

> A repeatable framework: requirements → data → pipeline → serving → evaluation → operations.

A shallow design names boxes ("RAG with a vector DB"). A sound design sizes them, budgets latency
and cost per stage, and says how you would know the system is working. Learn this skeleton once;
reuse it on every problem in this folder.

!!! info "Prerequisites"

    - [The governed enterprise platform](../index.md#the-running-example) — the running case study this folder designs against.
    - [RAG pipeline](../04-rag/rag-pipeline.md) — the end-to-end retrieval + generation shape most designs start from.
    - [Latency](../07-production/latency.md) and [Cost](../07-production/cost.md) — the two budgets every phase must respect.

## The intuition

Treat the design like a construction budget, not a furniture catalogue. Naming "vector DB +
reranker + GPT" is picking fixtures. Engineering asks how many people walk through the door, how
fast each room must respond, what happens when a supplier is late, and how you detect failure
before users do. In applied AI: size the load, budget latency and dollars per stage, pick
mechanisms (not product names), and close with evaluation and operations. Quality is part of the
architecture — availability and p95 alone do not prove answers are right.

!!! tip "Key insight"

    Architecture diagrams are not the design. The design is the set of *decisions with numbers*
    that the diagram summarizes. If you cannot name what you gave up at each box, you have
    vocabulary, not a design.

## Why it exists

Open-ended AI problems stall two ways: name-dropping stacks before any requirement, or saying "it
depends" forever without committing. Without a skeleton people camp on retriever → LLM and never
answer how stale the index can be, who may see which chunks, what a wrong answer costs, or how
regressions get caught. Those decisions separate a demo from a system.

## The core idea

Run every AI design through six phases. Time boxes pace a ~45-minute pass; phases matter more than
the clock.

| Phase | Time | What you produce |
|---|---|---|
| 1. Requirements & scope | 5 min | Functional + non-functional list, explicit out-of-scope |
| 2. Capacity estimates | 3–4 min | QPS, corpus size, storage, rough monthly cost |
| 3. High-level architecture | 8–10 min | Ingestion, index, serving, eval loop |
| 4. Deep dives | 12–15 min | 2–3 riskiest components at mechanism depth |
| 5. Evaluation | 5 min | Offline metrics, online metrics, feedback loop |
| 6. Operations | 5 min | Failure modes, degradation, cost controls, monitoring |

Leave a few minutes to restate the top two tradeoffs. The usual failure mode is never leaving phase
3 — eval and ops are where applied-AI design quality shows.

```mermaid
flowchart TD
  R["1 Requirements<br/>and scope"] --> C["2 Capacity<br/>estimates"]
  C --> A["3 High-level<br/>architecture"]
  A --> D["4 Deep dives<br/>mechanism depth"]
  D --> E["5 Evaluation<br/>offline + online"]
  E --> O["6 Operations<br/>failure + degradation"]
  O --> W["Restate tradeoffs<br/>and next steps"]

  classDef primary fill:#C9CFF5,stroke:#3644B0,color:#22242E,stroke-width:2px
  classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
  classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
  classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px

  class R,C,A,D primary
  class E,O support
  class W store
```

## How it actually works

**Phase 1 — Requirements.** Ask 4–6 clarifying questions, each with a design consequence: **scale**
(users, QPS, corpus → sharding; whether cost is first-order), **latency** (chat ~1–2s to first
token, search under 500ms, or batch → model size, rerank depth, streaming), **freshness** (seconds
vs a day → incremental vs batch indexing), **access control** (per-user data → ACL filtering at
retrieval is core, not an add-on), **risk** (cost of wrong answers → guardrails, human-in-the-loop, citations),
and **cost envelope** (budget → model tiering, caching). State what you are **not** building.
"How many users?" is incomplete; "How many users — because that decides whether we shard" drives a
decision.

**Phase 2 — Capacity.** Round aggressively. Four estimates: (1) **Query load** — users × DAU ×
queries/day → average QPS → ×5–10 peak. Illustrative: 50k × 10% × 5/day → **~0.3 QPS avg**, **~3
QPS peak** — quality/freshness/permissions usually beat serving throughput. (2) **Index size** —
1536-dim float32 ≈ **6 KB**/vector; 50M chunks ≈ **~300 GB raw**, often **~75 GB** after int8
(single-node vs sharded vs quantized). (3) **Token cost** — illustrative mid-2026 mid-tier
(~$3/M in, ~$15/M out): 4k+300 tokens ≈ **$0.015–0.02/query**. (4) **Indexing** — embedding
dollars are often small; re-embedding on model change is the real cost. Within 2× with a stated
assumption is enough.

**Phase 3 — Architecture.** Draw three planes: **offline/ingestion** (extract → chunk → embed →
index), **online/serving** (query → retrieve → assemble → generate → post-process), and
**evaluation/feedback** (log → label/judge → regression suite → redeploy). Narrate left to right,
then deep-dive the riskiest components. Mechanism depth lives on sibling pages:
[ingestion and chunking](../04-rag/ingestion-and-chunking.md),
[retrieval patterns](../04-rag/retrieval-patterns.md),
[hybrid search](../02-embeddings-and-search/hybrid-search.md),
[reliability](../07-production/reliability.md),
[observability](../07-production/observability.md).

**Phase 4 — Deep dives.** The bar: could you implement it tomorrow? "We'll rerank" is vocabulary;
"cross-encoder over top 50, ~60–80ms, so we cap at 50" is mechanism. Attach a number and a tradeoff
to every choice. Dominant risk selects depth — see **The flows**.

**Phase 5 — Evaluation.** Three layers, cheapest first. **Offline:** recall@k / MRR on a golden
set; judge-scored faithfulness and answer relevance on ~100–500 queries — in CI on every
prompt/model change ([RAG evaluation](../04-rag/rag-evaluation.md),
[evals and testing](../07-production/evals-and-testing.md)). **Online:** thumbs,
deflection/resolution, p95 latency, cost/query. **The loop:** mine production failures into the
golden set — the difference between a score and a process.

**Phase 6 — Operations.** Four LLM-specific modes: **provider outage** (fallback behind an
abstraction, ideally cross-provider), **cost blowout** (per-user token budgets, $/query alerts),
**quality regression** (version pin + eval gate), **prompt injection / exfiltration** (treat
retrieved content as untrusted; restrict tools — [security](../07-production/security.md)).
Degrade in order: drop rerank → shrink k → smaller model → cached answers. Design for
non-determinism: validation, grounding, version pins
([sampling and determinism](../01-llm-fundamentals/sampling-and-determinism.md),
[hallucination](../01-llm-fundamentals/hallucination.md)).

## The flows

The skeleton is fixed; phase-4 depth follows dominant risk:

| Worked design | Dominant risk | Phase-4 deep dives |
|---|---|---|
| [Enterprise RAG](design-enterprise-rag.md) | Quality, freshness, ACLs at low QPS | ACL pre-filter, hybrid retrieval, eval loop |
| [Document Q&A at scale](design-document-qa-at-scale.md) | Throughput, multi-tenancy, unit economics | Tenant isolation, cache layers, degradation ladder |
| [Semantic code search](design-semantic-code-search.md) | Structure, identifiers, incremental index | AST chunking, symbol+vector fusion, Merkle reindex |
| [Customer support agent](design-customer-support-agent.md) | Write-access safety, escalation honesty | Write gates, tool design, resolution metrics |
| [LLM gateway](design-llm-gateway.md) | Governance, cost attribution, thin hot path | Token rate limits, streaming, buy-vs-build |

What breaks the flow is uniform shallow coverage, or a full diagram with no numbers. Prefer a
shallow pass everywhere, then two deep dives on the riskiest axes.

## A worked example

On [the governed enterprise platform](../index.md#the-running-example), [enterprise
RAG](design-enterprise-rag.md) at 50k employees, ~10% DAU, ~5 queries/user/day lands at **~0.3 QPS
average** and **~3 QPS peak** (phase 2 arithmetic). Corpus at 10M docs is tens of millions of
chunks and hundreds of GB float32 before quantization. Conclusion to say out loud: **not a
serving-throughput problem** — spend complexity on ACLs, hybrid retrieval, freshness, and the eval
loop.

**Break it.** Skip phase 2 for "Pinecone + LangChain + GPT" and you over-build serving while
under-designing permission filters. Or chase low recall@10 by shopping embedding models before
segmenting failures: identifiers need BM25, mid-table splits need chunking, vocabulary mismatch
needs rewrite. Global metric moves without segmentation often help one slice and hurt another.

## Production concerns

Patterns that sink designs under review and under traffic:

1. **Jumping to architecture** — diagram first; wrong system optimized.
2. **No numbers** — components named, nothing sized.
3. **Ignoring eval and ops** — ends at "the LLM generates." Halfway point in applied AI.
4. **Framework name-dropping** — tools instead of mechanisms.
5. **Uniform depth** — shallow everywhere; pick two risky deep dives instead.
6. **LLM as deterministic** — no validation, grounding, or version pin.

**Assumption template:** "I'll assume 5 queries/user/day; if 10×, the design changes at retrieval."
Silent assumptions are fatal. **Tradeoff template:** "A is lower latency, B is better recall. Given
a sub-500ms target, pick A and recover recall with a better embedding." Tie every pick to a phase-1
requirement. When corrected, update visibly — defending a wrong branch costs more than the mistake.

## Test yourself

??? question "You have 45 minutes for an enterprise RAG design. After 20 minutes you only have a box diagram. What went wrong, and how do you recover?"

    You jumped to phase 3 and skipped sized requirements. Stop drawing. Write five requirements
    with numbers (users, QPS, freshness, latency, ACL yes/no). Run rough phase-2 arithmetic. Pick
    **two** deep dives — usually ACLs and retrieval quality — and leave ten minutes for eval + ops.
    Numbers plus a degradation story beat a complete diagram with neither.

??? question "Walk the capacity arithmetic for 20k users, 20% DAU, 8 queries/user/day. What is average and peak QPS?"

    Active = 4,000; daily queries = 32,000; average QPS ≈ 0.37; peak at 10× ≈ **~4 QPS**. Still not
    a serving-throughput problem unless corpus size forces sharding.

??? question "Why is the evaluation/feedback plane first-class rather than a post-launch add-on?"

    Offline metrics catch regressions before deploy; online metrics catch what the golden set
    missed; the loop (mine failures → grow the suite) tracks real failures. Without it you have a
    score, not a process — design it with ingestion and serving, or it never gets built.

## Go deeper

- [Building A Generative AI Platform — Chip Huyen](https://huyenchip.com/2024/07/25/genai-platform.html) — three planes for phase 3.
- [Patterns for Building LLM-based Systems & Products — Eugene Yan](https://eugeneyan.com/writing/llm-patterns/) — evals, RAG, caching, guardrails.
- [Your AI Product Needs Evals — Hamel Husain](https://hamel.dev/blog/posts/evals/) — three-level eval framework for phase 5.
- [Design ChatGPT - System Design Mock Interview — Exponent](https://www.youtube.com/watch?v=I9-PUPYZyiw) — pacing requirements → architecture → deep dives.
- [A Survey of Techniques for Maximizing LLM Performance — OpenAI](https://www.youtube.com/watch?v=ahnGLM-RC1Y) — prompt engineering vs RAG vs fine-tuning.

## Where this connects

- [Design: Enterprise RAG](design-enterprise-rag.md) — full six phases on quality and permissions at modest QPS.
- [Design: LLM Gateway](design-llm-gateway.md) — cost attribution, routing, and kill switches for every other design.
- [Production RAG](../04-rag/production-rag.md) — freshness, ACLs, cost, and degradation on the retrieval path.
- [Evals and testing](../07-production/evals-and-testing.md) — phase 5 as a regression suite, not a one-off score.
