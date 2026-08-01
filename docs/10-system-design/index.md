# System Design

> Everything above, assembled on a whiteboard, in 45 minutes, out loud.

!!! info "Prerequisites"

    Effectively the whole site — this section assembles it. At minimum:

    - [The RAG Pipeline](../04-rag/rag-pipeline.md) and [Production RAG](../04-rag/production-rag.md)
    - [Agent Foundations](../05-agents/agent-foundations.md)
    - [Production](../07-production/index.md) — especially [cost](../07-production/cost.md) and
      [latency](../07-production/latency.md)

## Why this section exists

An AI system design round is not a distributed-systems round with an LLM sprinkled on top, and
it's not a knowledge quiz either. It's a test of whether you can hold five things in tension —
quality, latency, cost, freshness, and safety — while being explicit about what you'd measure.

Two failure modes dominate, and they're opposites:

- **Naming without structure.** The candidate lists Pinecone, LangGraph, and a reranker within
  ninety seconds and never states a requirement. Impressive vocabulary, no engineering.
- **Structure without commitment.** Endless "it depends" with no decision. Interviewers need to
  see you *choose*, then defend the choice and name what would change your mind.

[How to Answer](how-to-answer.md) gives the framework that avoids both: requirements → data →
pipeline → serving → evaluation → operations. Learn it well enough to run it under stress, because
the framework is what stops you from freezing at minute two.

!!! tip "The move that most improves these answers"

    Do the arithmetic out loud. 10M documents × 4 chunks × 1536 dims × 4 bytes ≈ 245 GB of raw
    vectors — so this doesn't fit one node's RAM, so we shard or quantize. Numbers convert a
    plausible-sounding architecture into a defensible one, and almost nobody does it.

## What's in here

| Page | The question it answers |
|---|---|
| [How to Answer](how-to-answer.md) | The repeatable framework — read this before any of the worked designs |
| [Design: Enterprise RAG](design-enterprise-rag.md) | RAG over 10M documents for 50k users — the canonical question |
| [Design: Document Q&A at Scale](design-document-qa-at-scale.md) | High-volume document QA with freshness and access control |
| [Design: Semantic Code Search](design-semantic-code-search.md) | Search over a large codebase — why code isn't prose, and what that changes |
| [Design: Customer Support Agent](design-customer-support-agent.md) | An agent that resolves tickets, with tools, escalation, and guardrails |
| [Design: LLM Gateway](design-llm-gateway.md) | Governed multi-model access: quotas, audit, routing — the enterprise middleware question |

## Where this connects

- [Rapid Fire](../11-rapid-fire/index.md) — the compressed recall layer; run it the night before.
- Every earlier section — when a design answer feels thin at some step, that step's page is the
  repair.
