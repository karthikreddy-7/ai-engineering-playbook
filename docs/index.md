---
hide:
  - navigation
  - toc
---

# AI Engineering Playbook

<div class="aip-landing" markdown>

<div class="aip-hero" markdown>

<img class="aip-hero__mark" src="assets/logo.svg" alt="" width="60" height="60">

<p class="aip-hero__title">AI Engineering Playbook</p>
<p class="aip-hero__tagline">Applied AI, from zero to production depth.</p>
<p class="aip-hero__lead">
The consumer side of AI engineering — you take models you did not train and build systems
that are correct, fast, cheap, and safe enough to put in front of real users. RAG, embeddings,
vector search, agents, MCP, and the production engineering that holds it together.
</p>

<p class="aip-hero__actions" markdown>
[Start with the path](#the-learning-path){ .md-button .md-button--primary }
[Browse the sections](01-llm-fundamentals/index.md){ .md-button .aip-button--ghost }
</p>

<div class="aip-stats">
  <div class="aip-stat">
    <span class="aip-stat__num">11</span>
    <span class="aip-stat__label">sections</span>
  </div>
  <div class="aip-stat">
    <span class="aip-stat__num">56</span>
    <span class="aip-stat__label">topic pages</span>
  </div>
  <div class="aip-stat">
    <span class="aip-stat__num">5</span>
    <span class="aip-stat__label">worked designs</span>
  </div>
  <div class="aip-stat">
    <span class="aip-stat__num">10</span>
    <span class="aip-stat__label">recall decks</span>
  </div>
</div>

</div>

Most material on this subject is a pile of definitions. Definitions tell you *what* something is
called. They don't tell you what breaks without it, what it costs, or what you'd reach for
instead — and those are the things you actually need when you're the one building it.

So every page here is built to answer three questions in order: **why does this exist**, **how
does it actually work**, and **what goes wrong in production**.

## What makes this different

<div class="aip-why" markdown>

<div class="aip-why__item" markdown>
<p class="aip-why__label">Intuition before jargon</p>
<p class="aip-why__text">Every page opens with a plain-language analogy that makes the mechanism obvious later. The technical depth is unchanged — you just arrive at it already oriented.</p>
</div>

<div class="aip-why__item" markdown>
<p class="aip-why__label">Traced, not asserted</p>
<p class="aip-why__text">Each topic follows one concrete input end to end with real numbers — token counts, dimensions, milliseconds, ranks — then breaks it on purpose to show what each stage was protecting you from.</p>
</div>

<div class="aip-why__item" markdown>
<p class="aip-why__label">Applied, not academic</p>
<p class="aip-why__text">No PyTorch, no training loops, no backprop. Model internals appear only at survival depth — enough to reason about a boundary question without bluffing.</p>
</div>

</div>

## How every page is built

<div class="aip-features" markdown>

<div class="aip-feature" markdown>
<p class="aip-feature__title">The intuition</p>
<p class="aip-feature__body">The idea in plain language, with one load-bearing analogy, before any terminology.</p>
</div>

<div class="aip-feature" markdown>
<p class="aip-feature__title">Why it exists</p>
<p class="aip-feature__body">The specific pain that makes the concept necessary, and why the obvious alternatives lose.</p>
</div>

<div class="aip-feature" markdown>
<p class="aip-feature__title">The core idea</p>
<p class="aip-feature__body">The concept stated properly and densely — the version you'd want to be able to explain out loud.</p>
</div>

<div class="aip-feature" markdown>
<p class="aip-feature__title">How it actually works</p>
<p class="aip-feature__body">One level down, with a diagram: the mechanism, the parameters, and the maths that matter.</p>
</div>

<div class="aip-feature" markdown>
<p class="aip-feature__title">The flows</p>
<p class="aip-feature__body">The distinct end-to-end paths through the system, each with the condition that selects it and the thing that breaks it.</p>
</div>

<div class="aip-feature" markdown>
<p class="aip-feature__title">A worked example</p>
<p class="aip-feature__body">One concrete input traced through the whole mechanism with real-ish values — then deliberately broken.</p>
</div>

<div class="aip-feature" markdown>
<p class="aip-feature__title">Production concerns</p>
<p class="aip-feature__body">Scale, cost, latency, failure modes, and the operational details that only show up with real traffic.</p>
</div>

<div class="aip-feature" markdown>
<p class="aip-feature__title">Test yourself</p>
<p class="aip-feature__body">Scenario questions with collapsed answers. If you can't reason through them, reread — don't move on.</p>
</div>

</div>

Every page also opens with its **prerequisites** and closes with **where this connects**, so the
site is a web you can walk rather than a list you have to read front to back.

## The dependency map

Arrows mean *"this builds on that"*. Follow them and nothing will use an idea you haven't met yet.

```mermaid
flowchart TD
    F["<b>01 · LLM Fundamentals</b><br/>tokens, sampling, prompting,<br/>structured output, hallucination"]
    E["<b>02 · Embeddings & Search</b><br/>embeddings, similarity, ANN,<br/>hybrid search, rerankers"]
    V["<b>03 · Vector Databases</b><br/>landscape, filtering, scaling"]
    R["<b>04 · RAG</b><br/>pipeline, chunking, retrieval,<br/>evaluation, production"]
    A["<b>05 · Agents</b><br/>the loop, tool calling,<br/>orchestration, reliability"]
    M["<b>06 · MCP</b><br/>protocol, building servers"]
    P["<b>07 · Production</b><br/>latency, cost, reliability,<br/>observability, evals, security"]
    L["<b>08 · Model Landscape</b><br/>choosing, self-hosting,<br/>fine-tuning"]
    X["<b>09 · Multimodal</b><br/>vision, audio, ingestion"]
    D["<b>10 · System Design</b><br/>the framework + 5 worked designs"]
    Q["<b>11 · Rapid Fire</b><br/>recall decks + tradeoff one-liners"]

    F --> E
    F --> A
    F --> L
    F --> X
    E --> V
    E --> R
    V --> R
    R --> A
    R --> X
    A --> M
    F --> P
    R --> P
    A --> P
    L --> P
    P --> D
    R --> D
    A --> D
    M --> D
    D --> Q

    classDef primary fill:#C9CFF5,stroke:#3644B0,color:#22242E,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    class F,E,R,A primary
    class V,M,P,L,X,D,Q support
```

Read the four highlighted nodes as the spine: **fundamentals → embeddings → RAG → agents**. Everything
else hangs off that spine. If you only have one evening, walk the spine.

## The learning path

=== "Full path"

    Read in nav order, top to bottom. Each section assumes the ones above it, and pages inside a
    section are ordered so nothing is used before it's introduced.

    <ol class="aip-path" markdown>
    <li markdown>[LLM Fundamentals](01-llm-fundamentals/index.md) — what the model is, and what it isn't</li>
    <li markdown>[Embeddings & Search](02-embeddings-and-search/index.md) — how meaning becomes geometry</li>
    <li markdown>[Vector Databases](03-vector-databases/index.md) — where that geometry lives</li>
    <li markdown>[RAG](04-rag/index.md) — grounding answers in documents the model never saw</li>
    <li markdown>[Agents](05-agents/index.md) — when the model chooses the control flow</li>
    <li markdown>[MCP](06-mcp/index.md) — the standard socket between models and tools</li>
    <li markdown>[Production](07-production/index.md) — latency, cost, reliability, observability, security</li>
    <li markdown>[Model Landscape](08-model-landscape/index.md) — buy, host, or adapt</li>
    <li markdown>[Multimodal](09-multimodal/index.md) — when the input isn't text</li>
    <li markdown>[System Design](10-system-design/index.md) — assembling all of it under constraints</li>
    <li markdown>[Rapid Fire](11-rapid-fire/index.md) — compress it back down</li>
    </ol>

=== "Fast recall"

    For when you already understand the material and need it accessible rather than learned.

    1. [Rapid Fire](11-rapid-fire/index.md) — all nine decks. Cover the answer, say it out loud,
       uncover, compare.
    2. [Tradeoff one-liners](11-rapid-fire/tradeoff-one-liners.md) — the "it depends, and here's
       the axis" sentences.
    3. [How to reason about AI system design](10-system-design/how-to-answer.md) — the framework,
       so an open-ended problem has a starting move.
    4. One worked design — e.g. [Enterprise RAG](10-system-design/design-enterprise-rag.md) or
       [Customer Support Agent](10-system-design/design-customer-support-agent.md).
    5. The production page for whatever you're closest to shipping:
       [latency](07-production/latency.md), [cost](07-production/cost.md), or
       [security](07-production/security.md).

=== "Repair a weak spot"

    Start at the page you're shaky on, then walk its **Prerequisites** links *upward* until you
    hit something solid. Then come back down. Common repair routes:

    | If this feels shaky | Walk up to |
    |---|---|
    | [Rerankers](02-embeddings-and-search/rerankers.md) | [Embeddings](02-embeddings-and-search/embeddings.md) → [Similarity metrics](02-embeddings-and-search/similarity-metrics.md) |
    | [Advanced RAG](04-rag/advanced-rag.md) | [The RAG pipeline](04-rag/rag-pipeline.md) → [Retrieval patterns](04-rag/retrieval-patterns.md) |
    | [Multi-agent systems](05-agents/multi-agent.md) | [Agent foundations](05-agents/agent-foundations.md) → [Orchestration](05-agents/orchestration.md) |
    | [Scaling vector DBs](03-vector-databases/scaling-and-operations.md) | [ANN indexes](02-embeddings-and-search/ann-indexes.md) |
    | [Agent reliability](05-agents/agent-reliability.md) | [Tool calling](05-agents/tool-calling.md) → [Structured output](01-llm-fundamentals/structured-output.md) |
    | Any [system design](10-system-design/index.md) page | [How to reason about it](10-system-design/how-to-answer.md) first, always |

## The running example

Abstract concepts need something concrete to land on. Across this site, one system recurs:

!!! abstract "The governed enterprise LLM platform"

    Consider a large firm in a regulated industry. Employees want to use LLMs on internal
    material, but internal data cannot be sent to public model APIs. So the firm builds a
    platform: a **model gateway** fronting a managed cloud model service — data stays inside the
    tenancy, access goes through IAM — and on top of it, retrieval over internal documents,
    personal and org-wide vector stores with entitlement-filtered retrieval, temporary
    per-session document upload with TTL cleanup, grounded web search, an agent mode calling
    internal tools over MCP with human approval on writes, and a guardrails, observability and
    cost layer wrapping all of it.

    It's deliberately generic — an architecture pattern many organizations converge on, not any
    one company's system. Numbers used with it are illustrative typical scale, not measured
    figures. It reappears throughout — in [RAG](04-rag/index.md),
    [vector databases](03-vector-databases/index.md), [agents](05-agents/index.md),
    [MCP](06-mcp/index.md), and [production](07-production/index.md) — so that by the end you've
    seen one system from ten angles instead of ten systems from one angle each.

## What this is not

- **Not a machine-learning course.** No PyTorch, no training loops, no backprop. Model internals
  appear only at *survival depth*.
- **Not a substitute for building something.** These pages make knowledge legible and structured.
  Shipping a system is what makes it real.
- **Not evergreen in its specifics.** Model names, prices, and API details rot within months.
  Mechanisms and tradeoffs don't. Cross-check any specific figure against provider docs before
  relying on it.

!!! tip "How to actually use this"

    Read a page, then close it and explain the concept out loud to an empty room in two minutes.
    The gap between what you *recognized* and what you can *say* is your real study list. The
    **Test yourself** block at the end of each page exists to find that gap for you.

</div>
