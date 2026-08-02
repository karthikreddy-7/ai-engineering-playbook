# Reliability

> Retries with backoff, timeouts, provider fallback, circuit breakers, idempotency, rate limits, graceful degradation.

!!! info "Prerequisites"

    - [LLM APIs](../01-llm-fundamentals/llm-apis.md) — status codes, streaming, and the surface you retry against.
    - [Latency](latency.md) — timeouts and tail latency are inseparable from TTFT and decode.
    - [Cost](cost.md) — every retry and hedged request is billed; reliability has a price.
    - [Tool calling](../05-agents/tool-calling.md) — side-effecting tools make naive retries dangerous.

## The intuition

Calling a hosted LLM is like ordering from a kitchen you do not own during dinner rush. The dish usually arrives. Sometimes the ticket is rejected (your fault — fix the order). Sometimes the kitchen is overloaded (their fault — wait and try again). Sometimes the waiter never returns with the first course (timeout mid-stream). Sometimes a second kitchen can cook something close — but only if you already translated the recipe and tested it cold.

Reliability engineering is that rulebook: retry or not, how long to wait, when to switch providers, and what to serve if every kitchen fails. Classical patterns still apply; the twists are expensive tokens, streaming timeouts, semantic failures that return HTTP 200, and agent actions that must not run twice.

!!! tip "Key insight"

    Retries fix *transient, isolated* failures. Circuit breakers fix *sustained* dependency failure. Retries alone during an outage multiply load and latency; a breaker without retries turns blips into user-visible errors. You need both, with a degradation ladder underneath.

## Why it exists

An LLM API call is a slow, expensive, rate-limited dependency you do not control. Transient failures are normal at scale — 429s, 5xx, Anthropic's 529, network resets — and without retries availability collapses on noise. Blind retries are worse: deterministic 4xx burn full cost on identical failures, side-effecting tools double-execute, and layered loops (SDK × wrapper × caller) become self-inflicted DDoS.

A single global timeout is the wrong shape. Embedding needs seconds; generation needs tens of seconds; streaming needs a **time-to-first-token (TTFT)** budget and an inter-token idle timeout, not only a total cap. Quality degrades before availability does — HTTP 200 with bad JSON or a wrong answer is still a product failure. Fallback without rehearsal is a second outage: an unevaluated cross-provider path swaps availability pain for a silent quality incident.

The alternatives lose. No retries fails open on blips. Infinite retries burns money and worsens overload. No breaker means every request waits out timeout × attempts during an incident. Hard 500s throw away partial answers and human handoff. Reliability exists so systems stay available and safe when the model, network, or tool plane misbehaves — by design, not hope.

## The core idea

LLM reliability is a **layered policy stack**. Each layer answers a different question; stacking them keeps a blip from becoming an outage and an outage from becoming a cascade.

**Classify first.** Transient errors (429, 5xx, 529, network timeouts) may retry. Deterministic client errors (400, 401, 403, 413) must not. Valid HTTP with invalid content is a third class: a **semantic retry** that feeds the validation error back into the next prompt, counted and capped separately from transport retries.

**Then bound the damage.** Retries use exponential backoff with full jitter, honor `retry-after`, and live under a **retry budget**. Timeouts are per stage, with separate TTFT and inter-token idle limits for streams. When failure *rate* stays high, a **circuit breaker** per provider+model fails fast into an evaluated **fallback chain** (same-provider smaller model, then cross-provider). If every model path fails, a **degradation ladder** still returns something useful. When agents take actions, **idempotency** separates "safe to re-call the model" from "safe to re-execute the tool."

## How it actually works

**Retry classification** is the first gate:

| Error | Retry? | Notes |
|---|---|---|
| 429 rate limit | Yes | Honor `retry-after`; never tight-loop |
| 500 / 502 / 503, Anthropic 529 | Yes | Transient provider-side |
| Network timeout / connection reset | Yes | But see idempotency for side effects |
| 400 / 413 | No | Deterministic; fix the request |
| 401 / 403 | No | Auth/config; page a human |
| 200 with bad content (schema, refusal) | Semantic loop | Re-prompt with the error; cap 1–2 |

The last row is LLM-specific — still HTTP 200. Handle it above transport retries; prefer constrained decoding so you need this loop less often ([structured output](../01-llm-fundamentals/structured-output.md)).

```mermaid
flowchart TD
    CALL["LLM or stage call"] --> RES{"result"}
    RES -->|"2xx valid"| OK["success"]
    RES -->|"429 / 5xx / 529<br/>timeout"| RETRY["backoff + jitter<br/>honor retry-after"]
    RETRY --> BUDGET{"attempts<br/>and budget OK?"}
    BUDGET -->|"yes"| CALL
    BUDGET -->|"no"| BRK["circuit breaker<br/>count failure"]
    RES -->|"400 / 401 / 413"| NO["do not retry<br/>fix request"]
    RES -->|"200 bad schema"| SEM["semantic retry<br/>feed validation error"]
    SEM --> CALL
    BRK --> OPEN{"breaker<br/>open?"}
    OPEN -->|"yes"| FB["fallback model<br/>or provider"]
    OPEN -->|"no"| DEG["degrade or<br/>error to user"]
    FB --> DEG2["fallback success<br/>or degrade ladder"]

    classDef primary fill:#C9CFF5,stroke:#3644B0,color:#22242E,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px
    class CALL,RETRY,FB primary
    class RES,BUDGET,SEM,OPEN,OK support
    class DEG2 store
    class NO,DEG,BRK danger
```

**Backoff and budget.** Full jitter: `sleep = random(0, min(cap, base × 2^attempt))`. Without jitter, clients that failed together retry together and re-crush a recovering service (Marc Brooker / AWS). Cap 2–3 attempts for interactive traffic. Own a **retry budget**: if ~10–20% of traffic is already retrying, stop and fail fast or fall back. Own retries at exactly one layer — OpenAI's official SDKs already retry rate limits and honor `Retry-After`; wrapping them multiplies attempts.

**Timeouts per stage.** Illustrative: embedding 2–5 s, vector search 1–2 s, rerank ~5 s, generation 30–120 s. Streaming needs a TTFT timeout (~10 s) and an inter-token idle timeout — better than a long total cap alone. Every timeout maps to retry, fallback, or degrade ([latency](latency.md)).

**Circuit breaker** (per provider+model). *Closed*: traffic flows, failures counted in a sliding window. *Open* (e.g. >50% failures in 30 s): fail fast to fallback. *Half-open*: probe a tiny fraction for recovery. Without a breaker, every request burns full timeout + retries during an incident.

**Fallback and portability.** Chain: primary → same-provider cheaper model → second provider. Cross-provider needs prompt and tool-schema translation, warm keys/quota, and its own eval suite run *before* the outage. Monitor fallback traffic quality separately ([evals and testing](evals-and-testing.md), [choosing models](../08-model-landscape/choosing-models.md)).

**Idempotency for agent actions.** The LLM call is stateless — safe to retry. Tool side effects are not. Generate an **idempotency key** per intended action (request ID + step), pass it to APIs that support it, and dedupe otherwise. The dangerous window is timeout after commit but before ack. Consequential actions are idempotent, human-confirmed, or logged for reconciliation ([tool calling](../05-agents/tool-calling.md), [agent reliability](../05-agents/agent-reliability.md)).

**Client-side rate limits.** Anthropic: RPM + **ITPM** / **OTPM** via token bucket (`anthropic-ratelimit-*`, `retry-after` on 429). For most Claude models, **cache-read tokens do not count toward ITPM**, so prompt caching raises effective throughput. OpenAI: RPM/TPM (often RPD/TPD) with `x-ratelimit-*` and `Retry-After`. Throttle client-side below the published limit, prioritize interactive over batch, move offline work to the Batch API, and shed from remaining-capacity headers *before* you hit 429 ([cost](cost.md)).

!!! warning "Common misconception"

    "We retry three times, so we are reliable" is incomplete. Without classification, jitter, a retry budget, a circuit breaker, and a degradation ladder, retries amplify outages and bills while still returning 500s when the dependency is truly down.

## The flows

| Flow | Sequence | When | What breaks it |
|---|---|---|---|
| **Transient retry** | 429/5xx/529/timeout → full-jitter backoff → honor `retry-after` | Blips, overload | Retrying 4xx; layered SDK retries; no budget |
| **Semantic retry** | 200 bad schema/refusal → feed error → 1–2 attempts | Structured output | Infinite re-prompt; mixed metrics |
| **Circuit-open failover** | Failure rate trips → open → fail fast to fallback | Sustained failure | No half-open probe; unevaluated fallback |
| **Fallback chain** | Primary → same-provider cheap → cross-provider | Outages | Cold keys; untranslated prompts |
| **Idempotent tool** | Decision → key → execute once → ack | Agents with side effects | Retry after timeout-without-ack |
| **Degradation ladder** | Full pipeline → skip stages → cache / disclaimer / human | Model or retrieval down | Hard 500 only |
| **Client-side throttle** | Token bucket → priority queue → shed low-priority | High QPS multi-tenant | Limits discovered only via 429s |

## A worked example

Trace a grounded answer on [the governed enterprise platform](../index.md#the-running-example) when the primary model starts failing.

**Happy path (illustrative stage budgets):** embed 3 s (retry once), retrieve 2 s (retry once), rerank 5 s (skip on timeout — use raw top-5), stream TTFT 10 s (retry once then fallback), inter-token idle 8 s (cancel; retry or fallback), total generation cap 90 s (cancel; degrade).

**Incident — primary 503 rate hits 60% over 30 s.** Per-request retries (max 2, full jitter) absorb the first blips. When the sliding window crosses 50%, the circuit **opens** for `providerA/model-large`. New traffic fails fast to a same-provider smaller model with a pre-evaluated prompt. If that trips too, continue to provider B — only because keys are warm and the fallback suite already ran offline. If every model path fails: semantic-cache answer → model-only with an explicit "couldn't access the primary model" disclaimer → static help + human ticket. Half-open probes close the breaker on recovery.

**Agent side effect.** The model emits `send_email` with key `req_9f3a:step_4`. A timeout hits after send but before the tool result. The orchestrator retries the *LLM observation* with the recorded success, not a second bare send. Without the key, the customer gets two emails.

## Production concerns

**Retry storms are self-inflicted DDoS.** SDK × wrapper × caller = 3×3×3 = 27 attempts. Own retries at one layer and enforce a global retry budget so a partial outage cannot convert most traffic into retries.

**Reliability has a bill.** Every retry and every **hedged request** (delayed backup; take first success) is billed. Hedging can cut p99 when stragglers dominate, but multiplies spend — a deliberate cost trade. Prefer streaming + idle timeouts over long total caps that burn most of a generation before retrying ([cost](cost.md), [latency](latency.md)).

**Degradation is a product decision.** Design the ladder in advance: full pipeline → skip reranker → cache → model-only with disclaimer → static help; for agents, bound iterations then hand off to a human ([production RAG](../04-rag/production-rag.md), [agent reliability](../05-agents/agent-reliability.md)).

**Queues need limits.** Queueing beats dropping for spikes, but depth limits and staleness cutoffs matter — a chat answer four minutes late is a failure that also cost money. Shed low-criticality load first (Google SRE practice).

**Drill fallbacks.** An unexercised path is broken by default: expired keys, drifted prompts, missing evals. Force the breaker open in staging (or a small prod slice) on a schedule.

**Multi-tenant fairness.** One heavy tenant can exhaust org-level provider quota. Per-tenant client-side quotas; cost attribution detects the abuser before the 429 storm.

## Common drill-downs

**Why full jitter?** Clients that failed together otherwise retry together and re-overload recovery. Full jitter desynchronizes them.

**When is a breaker better than retries?** Retries handle blips; breakers handle sustained failure. During an outage, retries only add load and latency. Use both: retries inside, breaker around.

**Cross-provider fallback without a quality incident?** Translated prompts and tool schemas, warm credentials, a pre-run eval suite, and separate monitoring. Untested fallback is a latent incident.

**Double email from an agent?** Timeout after tool commit, before ack, then a blind retry. Idempotency keys, tool-layer dedupe, retries around the LLM state machine — not around executed actions.

## Test yourself

??? question "During a provider outage, p99 goes from 2 s to 45 s even though most requests eventually fail. What is missing?"

    Retries without a circuit breaker. Each request waits out timeout × attempts against a dead dependency, so failures are slow. A breaker opens on failure rate and fails fast to fallback. Retries still help blips; they must not be the only response to sustained failure.

??? question "Why is a 200 with invalid JSON not handled like a 503?"

    A 503 is transport-transient: the same request may succeed later. Invalid JSON is usually semantic — feed the validation error back in a separate loop with a tight cap (1–2). Mixing the two pollutes metrics and can loop forever on a systematically bad prompt.

??? question "You add a second provider for reliability but never evaluated the translated prompt. What incident are you setting up?"

    An availability incident that "recovers" onto a quality cliff: dashboards green while faithfulness, tool format, or tone collapse. Needs translation, warm credentials, offline evals, and separate fallback monitoring.

??? question "An agent tool times out after 30 s. When is it safe to retry the tool?"

    Only if the tool is idempotent or you can prove the side effect did not commit. Prefer keys from request + step, server-side dedupe, and retries around the LLM state machine. "HTTP timed out" is not proof the email was not sent.

??? question "Interactive traffic and nightly evals share one API key. What goes wrong, and the fix?"

    Batch bursts exhaust RPM/TPM (or ITPM/OTPM); users see 429s. Fix: priority token buckets, separate keys/projects, Batch API for offline work, shed low-criticality load from rate-limit headers pre-429, per-tenant quotas.

## Go deeper

- [Exponential Backoff and Jitter — Marc Brooker, AWS Architecture Blog](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/) — the canonical simulation-backed analysis; full jitter wins.
- [Handling Overload — Google SRE Book](https://sre.google/sre-book/handling-overload/) — client-side adaptive throttling, criticality, load shedding.
- [Rate limits — Anthropic docs](https://platform.claude.com/docs/en/api/rate-limits) — RPM/ITPM/OTPM token-bucket limits, cache-aware ITPM, `retry-after`, response headers.
- [Rate limits — OpenAI docs](https://developers.openai.com/api/docs/guides/rate-limits) — RPM/TPM, headers, SDK retries that honor `Retry-After`, Batch API as pressure relief.

## Where this connects

- [Latency](latency.md) — stage and streaming idle timeouts enforce latency SLOs under failure.
- [Cost](cost.md) — retries, hedges, and fallbacks spend money; budgets are reliability controls too.
- [Observability](observability.md) — error, timeout, and fallback rates trip breakers and pages.
- [Evals & testing](evals-and-testing.md) — fallback paths need offline suites before an outage exercises them.
