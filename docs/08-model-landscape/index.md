# Model Landscape

> Buy, host, or adapt — and how to defend the choice.

!!! info "Prerequisites"

    - [How LLMs Work](../01-llm-fundamentals/how-llms-work.md) — enough internals to talk about
      what fine-tuning actually changes.
    - [Cost](../07-production/cost.md) and [Latency](../07-production/latency.md) — the two axes
      most model decisions are really made on.

## Why this section exists

"Which model would you use?" is not a trivia question about leaderboards. It's a question about
whether you can reason under constraints that conflict: capability, cost, latency, data
residency, licensing, and the fact that whatever you name will be superseded in a quarter.

The durable answer has a shape, not a brand:

1. **State the constraint that dominates.** Regulated data that can't leave the tenancy? That
   decides more than any benchmark. Sub-second interactive latency? Also decisive.
2. **Pick a tier, not a model.** Frontier for hard reasoning, mid-tier for most production
   traffic, small/fast for classification and routing. Then name a current example, flagged as
   current-as-of.
3. **Route rather than commit.** Most mature systems use two or three models behind one interface
   and send each request to the cheapest one that clears the quality bar.
4. **Say how you'd know you were wrong.** An eval set and a measured comparison beats any opinion.

!!! warning "This is the fastest-rotting section in the playbook"

    Model names, context limits, and prices change monthly. Learn the *decision framework* here and
    treat every specific figure as an example that needs re-checking against provider docs before
    you say it in an interview.

The other question in this section is the one candidates most often get backwards: **fine-tuning
vs RAG.** The short version — RAG for knowledge, fine-tuning for behaviour. Fine-tuning is a poor
place to store facts: expensive to refresh, no citations, no per-user permissions.

## What's in here

| Page | The question it answers |
|---|---|
| [Choosing Models](choosing-models.md) | The proprietary landscape, capability vs cost vs latency, reasoning models, routing |
| [Open Source & Self-Hosting](open-source-self-hosting.md) | Ollama, vLLM, and the real self-host vs API tradeoff: cost, privacy, latency, ops burden |
| [Fine-Tuning](fine-tuning.md) | When fine-tuning genuinely wins, LoRA at survival depth, and why it's not a knowledge store |

## Where this connects

- [Production](../07-production/index.md) — model choice is the biggest single lever on both the
  latency budget and the bill.
- [RAG](../04-rag/index.md) — the alternative to fine-tuning for knowledge, and usually the right one.
- [Design: LLM Gateway](../10-system-design/design-llm-gateway.md) — routing across models as an
  architecture, not a config flag.
