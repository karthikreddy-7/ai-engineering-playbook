# Observability

> Tracing (Langfuse / LangSmith), token and quality metrics, drift detection, feedback loops.

!!! info "Prerequisites"

    - [Latency](latency.md) — TTFT and per-stage latency are first-class metrics in the ledger.
    - [Cost](cost.md) — token usage and cost-per-request attribution come from the same spans.
    - [Reliability](reliability.md) — error, timeout, and fallback rates feed breakers and pages.
    - [The RAG Pipeline](../04-rag/rag-pipeline.md) — multi-stage traces only make sense if you know the stages.

## The intuition

Classical APM is a security camera at the front door: it tells you someone entered, how long they stayed, and whether the door jammed. It does not tell you whether the conversation inside was useful.

LLM observability needs a camera *inside the room*. A request that returns HTTP 200 with a fluent paragraph can still be wrong, ungrounded, or off-policy. You need the full transcript of what the model saw (the *rendered* prompt), what it said, which chunks retrieval returned, which tools ran, how many tokens each step burned, and whether a user later hit "regenerate."

Two layers fall out of that need: **tracing** (what happened, in order, with payloads) and **quality monitoring** (was it any good, over samples and trends). Without both, you debug by folklore and discover quality cliffs only when support volume spikes.

!!! tip "Key insight"

    The debugging killer is the *rendered* prompt — what the model actually saw after templates, retrieval, and tool results were filled in. Logging only the template name or the final answer leaves you guessing among retrieval failure, prompt bugs, and model hallucination.

## Why it exists

LLM products fail in ways that do not throw exceptions. The hard constraints:

1. **Success ≠ quality.** A 200 with a confabulated answer is a silent product failure. Classical error rates stay green.
2. **Pipelines are multi-stage.** Embed, retrieve, rerank, generate, tools — each can be the culprit. Flat logs of "the LLM call took 6 s" do not disambiguate.
3. **You cannot human-label everything.** Quality must come from cheap proxies on 100% of traffic, judges on a sample, and user signals joined to traces.
4. **The world moves when your code does not.** Input mix shifts, corpora go stale, providers repoint model aliases — behavior drifts with zero deploys.
5. **Cost and latency regressions hide in aggregates.** Without per-feature, per-model, per-prompt-version metrics, you learn from the invoice and from angry users.

The alternatives lose. **Generic APM only** sees an opaque HTTPS call. **Logs without structure** cannot reconstruct an agent tree. **Judging every request inline** adds latency and cost and still needs calibration. **No feedback join** collects thumbs that cannot teach the system anything.

Observability exists so a bad answer becomes a diagnosable trace in minutes, quality trends page humans before Twitter does, and the worst traces flow back into eval datasets ([evals and testing](evals-and-testing.md)).

## The core idea

Classical observability tells you a request was slow or failed. LLM observability has to answer a harder question: the request *succeeded* — was the answer any good? So it's two layers. Layer one is **tracing**: every request becomes a trace with a span per stage — query embedding, retrieval, rerank, each LLM generation, each tool call — and LLM spans carry payloads normal APM never stores: the exact rendered prompt, the completion, model and parameters, token counts, cost, and TTFT. Tools like Langfuse and LangSmith exist because that payload capture, plus cost accounting and prompt-version linkage, is what generic APM lacks. When a user reports a bad answer, the trace tells you in minutes whether retrieval fetched the wrong chunks, the prompt was rendered wrong, or the model hallucinated over correct context — three different fixes.

Layer two is **quality monitoring**, because nothing throws an exception when the model confabulates. You can't judge every response, so you sample: run an LLM-as-judge over 1–10% of production traces scoring faithfulness, relevance, tone; collect explicit user feedback (thumbs, ratings) and — more reliable — implicit signals (regenerations, edits to generated text, abandonment, escalation to human). Trend those scores by prompt version and model; alert on drops. Add **drift detection** — input distributions and retrieval quality shift under you even when your code doesn't change — and you have the full loop: trace everything, score a sample, alert on trends, and feed the worst traces back into your eval datasets.

## How it actually works

**The data model** (Langfuse terms; LangSmith is analogous): a *trace* is one end-to-end request, holding user ID, session ID, metadata, and tags. Inside it, *observations*: **spans** (any timed unit — retrieval, rerank, tool execution), **generations** (a span specialized for LLM calls: model, parameters, prompt, completion, usage, cost), and events. Instrumentation is decorator- or callback-based (`@observe`, OpenTelemetry-backed SDKs); both platforms ingest OTel, and OTel's GenAI semantic conventions are standardizing span attributes so instrumentation isn't vendor-locked. Nesting matters for agents: a 15-step loop is a tree of generations and tool spans — a graph/tree view of it is how you debug "why did the agent loop forever," which is unreadable in flat logs. See [agent foundations](../05-agents/agent-foundations.md) and [orchestration](../05-agents/orchestration.md).

```mermaid
flowchart TD
    REQ["user request"] --> TR["trace<br/>session · user · tags"]
    TR --> EMB["span: embed"]
    TR --> RET["span: retrieve"]
    TR --> GEN["generation<br/>rendered prompt · completion<br/>tokens · cost · TTFT"]
    TR --> TOOL["span: tool call"]
    GEN --> SCORE["scores<br/>judge · user feedback"]
    RET --> SCORE
    SCORE --> DASH["dashboards<br/>trends by version"]
    SCORE --> EVAL["worst traces<br/>to eval dataset"]
    DRIFT["input / retrieval /<br/>behavior drift"] -.->|"silent quality<br/>regression"| DASH
    PII["raw PII in<br/>prompt payload"] -.->|"storage<br/>liability"| GEN

    classDef primary fill:#C9CFF5,stroke:#3644B0,color:#22242E,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px
    class TR,GEN,SCORE primary
    class REQ,EMB,RET,TOOL,DASH support
    class EVAL store
    class DRIFT,PII danger
```

**Metrics derived from traces** — the dashboard that matters:

| Metric | Why |
|---|---|
| Tokens & cost per request (p50/p95, by feature/model/prompt-version) | Cost regressions surface same-day, attributable |
| TTFT and total latency per stage | Locates the bottleneck (see [latency](latency.md)'s ledger) |
| Error + timeout + fallback rates per provider/model | Feeds circuit-breaker and incident response ([reliability](reliability.md)) |
| Cache hit rates (prompt cache, semantic cache) | A silent hit-rate drop is a cost incident ([cost](cost.md)) |
| Refusal rate, schema-validation failure rate | Quality proxies computable without a judge |
| Judge scores & user feedback, trended by version | The actual quality signal |

**Sampled LLM-as-judge in production:** async, off the request path (often via batch API at 50% cost). Judge sees input, retrieved context, and output; scores narrow binary criteria — "is the answer supported by the context?" — not a vague 1–10 "quality." Sample smartly: random baseline percent, plus oversample the interesting: negative feedback, long latencies, retries, low retrieval similarity. Judge scores attach to traces as *scores*, so you can slice: "faithfulness by prompt version over the last two weeks." Calibrate the judge against human labels before trusting its trend (see [evals and testing](evals-and-testing.md) for judge biases). RAG-specific metrics: [RAG evaluation](../04-rag/rag-evaluation.md).

!!! tip "Key insight"

    Alert on aggregates and trends, not single bad outputs. Individual hallucinations are noise; a 10-point weekly drop in judge faithfulness, a refusal-rate spike after a model update, or cost-per-request doubling are signals worth a page.

**Feedback signals**, in increasing reliability: thumbs up/down (sparse, biased toward anger); regeneration and retry rates; user edits to generated output (an edit diff is a free label of what was wrong); task abandonment mid-flow; escalation to human support. Wire them to the trace ID at capture time — feedback you can't join to the trace that produced it is nearly worthless.

**Drift detection.** Three kinds. *Input drift*: the query distribution shifts (new user segment, new product surface, seasonality) — detect via embedding-distribution monitoring (centroid distance, cluster shifts) or topic classification over time; your prompts and eval sets were tuned for the old distribution. *Retrieval drift*: mean top-k similarity scores decline, retrieved-chunk age skews stale, or coverage drops — the index no longer matches the questions (stale corpus, embedding-model change, chunking regression). *Behavior drift*: the provider updates the model (aliases like `-latest` repoint; even pinned snapshots get infra changes) — output length, refusal rate, format-failure rate, and judge scores move with zero deploys on your side. Baseline all three so "nothing changed but everything changed" is diagnosable.

!!! warning "Common misconception"

    "We log the final answer and the latency — we have observability" is usually false for LLM apps. Without the rendered prompt, retrieval payloads, model/prompt versions, and a quality signal, you cannot tell retrieval failures from generation failures, and you cannot attribute a regression to a deploy.

## The flows

| Flow | Sequence | When it applies | What breaks it |
|---|---|---|---|
| **Request tracing** | Open trace → spans for embed/retrieve/tools → generation with full payload → close with usage/cost | Every production request | Sync trace writes on the request path; missing rendered prompt |
| **Async quality scoring** | Sample traces → batch/async judge → attach scores → trend by version | Continuous quality monitoring | Inline judges on the hot path; vague 1–10 rubrics; no calibration |
| **Feedback join** | Capture thumb/edit/abandon/escalate → attach to trace ID → slice quality | Product surfaces with users | Feedback without trace IDs; thumbs-only signal |
| **Drift watch** | Baseline embeddings / retrieval scores / behavior metrics → detect shifts → investigate | Long-lived products | Only watching deploy-correlated changes; ignoring provider updates |
| **Trace → eval loop** | Flag worst traces → human error analysis → add golden cases → gate next deploy | Eval-driven improvement | Collecting traces that never enter the dataset ([evals and testing](evals-and-testing.md)) |
| **Incident debug** | User report → pull trace by user/session → walk spans in order → assign failure class | Support and on-call | Incomplete instrumentation; no version tags on the trace |

## A worked example

An employee on [the governed enterprise platform](../index.md#the-running-example) reports: *"It told me the travel pre-approval threshold is $1,000; our policy says $2,500."*

**Debug with a complete trace (minutes):**

| Span | What you inspect | Finding |
|---|---|---|
| Trace metadata | `prompt_version=v42`, `model=…-latest`, `feature=policy-qa`, `user`, `session` | Versions known |
| Embed | Query text after rewrite | Rewrite OK: "expense policy international travel pre-approval threshold" |
| Retrieve | Top-k chunk IDs, scores, metadata | Chunk from **2024 draft** ranked #1 (score 0.84); 2026 effective policy ranked #4 |
| Rerank | Order after cross-encoder | Draft still #1 — title similarity dominated |
| Generation | *Rendered* prompt + completion | Model correctly quoted the draft chunk it was given; faithfulness-to-context is high |
| Scores | Offline judge later: faithfulness 1, answer relevance 1 vs *retrieved* context | Judge green; user red — the bug is retrieval freshness/ACL, not hallucination |

**Root cause class:** retrieval / corpus hygiene (stale draft still indexed and visible), not model confabulation. Fix owners: ingestion filters and entitlement metadata ([filtering and metadata](../03-vector-databases/filtering-and-metadata.md), [production RAG](../04-rag/production-rag.md)) — not a prompt tweak.

**Same user report without tracing:** days of arguing about temperature, system-prompt wording, and "the model is dumb," while the draft document remains in the index.

**Quality monitoring around the incident:**

| Signal | Value |
|---|---|
| Random 5% judge sample | Faithfulness stable (answers match whatever was retrieved) |
| Retrieval mean top-1 similarity | Down 8% week-over-week on policy intents |
| User thumbs-down rate | Up on `feature=policy-qa` only |
| Cost / request | Flat |
| Action | Page on retrieval-score drift + thumbs by feature; open corpus freshness incident |

!!! warning "What each omitted stage looks like in production"

    - **No per-stage spans** → "the answer was wrong" cannot be assigned to retrieval vs generation.
    - **No rendered prompt** → you cannot see that the draft chunk was actually in context.
    - **No version tags** → a quality drop cannot be attributed to prompt v42 vs a provider model move.
    - **Judge on 100% inline** → latency and cost blow up; users wait on scoring that should be async.
    - **Feedback without trace IDs** → a pile of thumbs with no way to learn from them.
    - **Payloads stored raw forever** → PII/residency incident; the observability stack becomes the liability ([security](security.md)).

## Common drill-downs

**A user reports a wrong answer from your RAG system. Walk me through debugging.**
Pull the trace by user/session. Check spans in order: was the query embedded/rewritten sensibly; what chunks did retrieval return and with what scores (wrong chunks → retrieval problem: chunking, index freshness, query mismatch); was the rendered prompt correct (template bug); did the model answer against the supplied context or hallucinate (faithfulness problem → prompt constraints, model choice)? Three different failure classes, three different owners — the trace disambiguates in minutes.

**What do Langfuse/LangSmith give you over Datadog?**
LLM-native capture: full prompt/completion payloads, token usage and per-call cost, model parameters, prompt-version linkage, nested agent/tool trees, plus quality tooling — attach judge scores and human annotations to traces, build eval datasets from production traces, prompt management. Generic APM sees an opaque 6-second HTTPS call; it has no notion of "this span cost $0.04 and scored 0.6 on faithfulness."

**How do you monitor quality without labeling everything?**
Cheap computed proxies on 100% (schema failures, refusal rate, output length, retrieval similarity); LLM-as-judge on a sample (random % + oversampled suspicious traces), async and batched; user feedback joined to traces; all trended by prompt/model version with alerts on trend breaks — not on single outputs.

**What is drift for an LLM app that never redeploys?**
Input drift (query distribution shifts away from what prompts/evals were tuned on), retrieval drift (corpus staleness or falling similarity degrades grounding), and provider behavior drift (model updates change refusal rates, formats, style). Detect via embedding-distribution stats, retrieval-score trends, and behavioral metrics against a baseline.

**Which alerts would you actually page on?**
Hard failures: error/timeout/fallback rate, p95 TTFT. Money: cost per request, cache hit rate. Quality: judge-score trend break, refusal or schema-failure spike. Everything else — individual bad generations, single thumbs-down — goes to dashboards and weekly review, not pages.

**How do you attribute a quality drop to a cause?**
Only via versioned traces: every trace carries prompt version, model snapshot, retrieval config. Slice judge scores by those dimensions — drop isolated to prompt v42 → rollback; drop across all versions on one model date → provider update; drop only on queries with low retrieval scores → corpus/index issue.

**What's the privacy story for storing prompts?**
Prompts/completions are user data: redact PII pre-persistence, encrypt, retention-limit, restrict UI access, scope by tenant; self-host the tracing stack when data can't leave your infra. Sampling payloads (full metadata, partial payload capture) is a middle ground.

## Production concerns

- **Alert on aggregates and trends, not single bad outputs.** Individual hallucinations are noise; a 10-point weekly drop in judge faithfulness, a refusal-rate spike after a model update, or cost-per-request doubling are signals. Page on: error/timeout rate, p95 latency, cost per request, cache hit rate collapse, judge-score trend breaks, schema-failure spikes.
- **Payload storage is a liability.** Prompts and completions contain user data — PII redaction before persistence, retention limits, access controls on the tracing UI, and tenant scoping. Self-hosting (Langfuse is open source) is often the answer to data-residency objections. See [security](security.md).
- **Overhead:** capture must be async/batched; never put trace writes on the request path. Cost of judge sampling scales with rate — 1–5% random plus targeted oversampling is a common operating point ([cost](cost.md)).
- **Trace completeness beats trace volume.** One fully-instrumented pipeline (every prompt render, every tool result, linked feedback) is worth more than 100% capture of only the final LLM call. The debugging killer is the *rendered* prompt — log what the model actually saw, not the template.
- **Version everything into the trace**: prompt version, model snapshot, retrieval config, feature flags. Quality regressions are only attributable if the trace says which combination produced the output.
- **Close the loop:** the worst production traces (judge-flagged, user-flagged) should flow into curated eval datasets weekly — observability feeds evaluation, evaluation gates the next deploy ([evals and testing](evals-and-testing.md)).

## Test yourself

??? question "Judge faithfulness is stable but user complaints rise. Name two failure modes that fit, and how traces distinguish them."

    (1) Retrieval is serving the wrong-but-internally-consistent context (stale or unauthorized docs) — faithfulness-to-retrieved-context stays high while factual correctness vs the real world falls. (2) The product fails on latency, tone, or UI formatting that the faithfulness judge ignores. Traces distinguish them: inspect retrieved chunk identities and ages for (1); check TTFT, output length, and feedback reasons for (2). A single end-to-end "quality" score would blur both.

??? question "Why is logging the prompt template name insufficient for debugging a bad RAG answer?"

    The template is not what the model saw. Retrieved chunks, tool results, chat history, and variable fills determine the actual context. Two requests with the same template can differ by thousands of tokens of grounding text. Without the rendered prompt (and retrieval spans), you cannot tell a template bug from bad chunks from model invention.

??? question "You see a step-change drop in judge scores at 14:00 UTC with no deploy. What do you check?"

    Provider behavior drift: model alias repoints, provider incidents, or tokenizer/price-side changes. Slice scores by model snapshot and region; compare refusal rate, schema-failure rate, and output-length distributions before/after. Check whether a retrieval index rebuild or corpus sync landed outside the app deploy pipeline. "No deploy" does not mean "no change" in LLM systems.

??? question "Where should LLM-as-judge run relative to the user request path, and why?"

    Async and off the request path — often via a queue into the batch API. Inline judging adds latency and couples user experience to judge availability and cost. Sampling (random baseline + oversample of suspicious traces) keeps spend bounded while still producing trendable scores attached back to traces.

??? question "Design the minimum viable observability for a new agent feature in week one."

    Trace every request with nested spans for each model call and tool; log rendered prompts, tool args/results, model id, prompt version, tokens, cost, TTFT; compute schema/refusal proxies on 100%; sample 5% for a binary faithfulness/relevance judge async; join thumbs and escalations to trace IDs; dashboard cost, errors, p95 TTFT, and judge trends by version; page on error rate, cost-per-request spikes, and judge trend breaks. Expand drift detection once traffic is stable enough to baseline.

## Go deeper

- [LLM Observability & Application Tracing — Langfuse docs](https://langfuse.com/docs/observability/overview) — traces, observations, generations, scores; OTel-based SDKs.
- [Observability — LangSmith docs](https://docs.langchain.com/langsmith/observability) — tracing, dashboards, alerts, production monitoring workflow.
- [Your AI Product Needs Evals — Hamel Husain](https://hamel.dev/blog/posts/evals/) — the loop connecting production traces, error analysis, and eval datasets.
- [Langfuse Intro — Observability & Tracing Deep Dive — Langfuse](https://www.youtube.com/watch?v=pTneXS_m1rk) — official walkthrough of the tracing data model in practice.

## Where this connects

- [Evals & testing](evals-and-testing.md) — production traces become golden cases; online metrics gate canaries that offline suites cannot fully predict.
- [Latency](latency.md) and [Cost](cost.md) — the metrics dashboards are fed by the same spans that debug quality.
- [Reliability](reliability.md) — timeout, error, and fallback rates are operational signals, not only quality ones.
- [RAG evaluation](../04-rag/rag-evaluation.md) — component metrics for retrieval vs generation when the product is grounded Q&A.
