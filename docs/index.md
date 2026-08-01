# Start Here

> **A zero → 100 path through applied AI engineering interviews.**
> Not a machine-learning course. This is the *consumer* side of AI: you take models you did not
> train and build systems that are correct, fast, cheap, and safe enough to put in front of users.

Most preparation material for these interviews is a pile of definitions. Definitions get you
through the first two minutes of an answer. What gets you through the next twenty is knowing
**why each piece exists** — what breaks without it, what it costs, and what you would reach for
instead. That is what this site is built to teach.

Every page follows the same shape, so you always know where you are:

<div class="grid cards" markdown>

-   :material-lightbulb-on: **The intuition**

    ---

    The idea in plain language, with one analogy, before any jargon.

-   :material-help-circle: **Why it exists**

    ---

    The specific pain that makes this concept necessary. Concepts are answers — you should
    know the question first.

-   :material-microphone: **The interview answer**

    ---

    The ~2-minute spoken version. This is the part you rehearse.

-   :material-cog: **How it actually works**

    ---

    One level down, with a diagram, for when they drill.

-   :material-flask: **A worked example**

    ---

    One concrete input traced end to end through the mechanism, with real-ish numbers.

-   :material-factory: **Production concerns**

    ---

    Scale, cost, latency, failure modes. Where senior candidates separate themselves.

-   :material-comment-question: **Questions they ask**

    ---

    Real interview questions with crisp answer sketches.

-   :material-check-decagram: **Test yourself**

    ---

    A few self-check questions. If you can't answer them, reread — don't move on.

</div>

Every page also opens with its **prerequisites** and closes with **where this connects**, so the
site is a web you can walk, not a list you have to read front to back.

---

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
    Q["<b>11 · Rapid Fire</b><br/>flashcards + tradeoff one-liners"]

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

    classDef core fill:#5b6ee1,stroke:#3f4fa8,color:#ffffff,stroke-width:2px
    classDef support fill:#e8eaf6,stroke:#5b6ee1,color:#1a1a2e,stroke-width:1px
    class F,E,R,A core
    class V,M,P,L,X,D,Q support
```

Read the four dark nodes as the spine: **fundamentals → embeddings → RAG → agents**. Everything
else hangs off that spine. If you only have one evening, walk the spine.

---

## Three reading orders

=== "Full revision"

    Read in nav order, top to bottom. Each section assumes the ones above it, and pages inside a
    section are ordered so nothing is used before it's introduced. Budget 8–12 hours for a first
    pass, then re-walk the spine.

    1. [LLM Fundamentals](01-llm-fundamentals/index.md) — what the model is and isn't
    2. [Embeddings & Search](02-embeddings-and-search/index.md) — how meaning becomes geometry
    3. [Vector Databases](03-vector-databases/index.md) — where that geometry lives
    4. [RAG](04-rag/index.md) — the single most-asked system in these interviews
    5. [Agents](05-agents/index.md) — when the model chooses the control flow
    6. [MCP](06-mcp/index.md) — the standard socket for tools
    7. [Production](07-production/index.md) — the questions that separate seniors from juniors
    8. [Model Landscape](08-model-landscape/index.md) — buy, host, or fine-tune
    9. [Multimodal](09-multimodal/index.md) — when the input isn't text
    10. [System Design](10-system-design/index.md) — assembling all of it under time pressure
    11. [Rapid Fire](11-rapid-fire/index.md) — compress it back down

=== "Night before"

    You are not learning anything new tonight. You are making retrieval fast.

    1. [Rapid Fire](11-rapid-fire/index.md) — all nine decks, end to end. Cover the answer, say it
       out loud, uncover.
    2. [Tradeoff one-liners](11-rapid-fire/tradeoff-one-liners.md) — the "it depends, and here's
       the axis" sentences.
    3. [How to answer AI system design](10-system-design/how-to-answer.md) — the framework, so you
       don't freeze on the open-ended question.
    4. One worked design closest to the role, e.g.
       [Enterprise RAG](10-system-design/design-enterprise-rag.md) or
       [Customer Support Agent](10-system-design/design-customer-support-agent.md).
    5. The production page for whatever the job description emphasized —
       [latency](07-production/latency.md), [cost](07-production/cost.md), or
       [security](07-production/security.md).

=== "Weak spot"

    Start at the page you're shaky on, then walk its **Prerequisites** links *upward* until you hit
    something you already know solidly. Then come back down. Common repair routes:

    | If this feels shaky | Walk up to |
    |---|---|
    | [Rerankers](02-embeddings-and-search/rerankers.md) | [Embeddings](02-embeddings-and-search/embeddings.md) → [Similarity metrics](02-embeddings-and-search/similarity-metrics.md) |
    | [Advanced RAG](04-rag/advanced-rag.md) | [The RAG pipeline](04-rag/rag-pipeline.md) → [Retrieval patterns](04-rag/retrieval-patterns.md) |
    | [Multi-agent systems](05-agents/multi-agent.md) | [Agent foundations](05-agents/agent-foundations.md) → [Orchestration](05-agents/orchestration.md) |
    | [Scaling vector DBs](03-vector-databases/scaling-and-operations.md) | [ANN indexes](02-embeddings-and-search/ann-indexes.md) |
    | [Agent reliability](05-agents/agent-reliability.md) | [Tool calling](05-agents/tool-calling.md) → [Structured output](01-llm-fundamentals/structured-output.md) |
    | Any [system design](10-system-design/index.md) answer | [How to answer](10-system-design/how-to-answer.md) first, always |

---

## The running example

Abstract concepts need something concrete to land on. Across this site, one system recurs:

!!! abstract "The governed enterprise LLM platform"

    Consider a large firm in a regulated industry. Employees want to use LLMs on internal
    material, but internal data cannot be sent to public model APIs. So the firm builds a platform:
    a **model gateway** fronting a managed cloud model service (data stays inside the tenancy,
    access via IAM), and on top of it — retrieval over internal documents, personal and shared
    knowledge bases, temporary document upload, grounded web search, an agent mode that calls
    internal tools, and a guardrails-and-observability layer around all of it.

    It is deliberately generic: an architecture pattern many organizations converge on, not any
    one company's system. Numbers used with it are illustrative typical scale, not measured
    figures. It reappears throughout — in [RAG](04-rag/index.md), [vector
    databases](03-vector-databases/index.md), [agents](05-agents/index.md),
    [MCP](06-mcp/index.md), and [production](07-production/index.md) — so that by the end you have
    seen one system from ten angles instead of ten systems from one angle each.

---

## What this site is not

- **Not an ML course.** No PyTorch, no training loops, no backprop. Model internals appear only at
  *survival depth* — enough to answer a boundary question without bluffing.
- **Not a substitute for building something.** These pages make your knowledge legible in an
  interview. Shipping a system is what makes it real.
- **Not evergreen in its specifics.** Model names, prices, and API details rot within months.
  Mechanisms and tradeoffs don't. Cross-check any specific number against provider docs before you
  quote it out loud.

!!! tip "How to actually use this"

    Read a page, then close it and explain the concept out loud to an empty room in two minutes.
    The gap between what you *recognized* and what you can *say* is your real study list. The
    **Test yourself** block at the end of each page exists to find that gap for you.
