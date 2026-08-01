# Reliability

> Retries with backoff, timeouts, provider fallback, circuit breakers, idempotency, rate limits, graceful degradation.

!!! info "Prerequisites"

    - [LLM APIs](../01-llm-fundamentals/llm-apis.md) — status codes, streaming, and the surface you retry against.
    - [Latency](latency.md) — timeouts and tail latency are inseparable from TTFT and decode.
    - [Cost](cost.md) — every retry and hedged request is billed; reliability has a price.
    - [Tool calling](../05-agents/tool-calling.md) — side-effecting tools make naive retries dangerous.

## The intuition

Calling a hosted LLM is like ordering from a kitchen you do not own, during dinner rush, with a menu that sometimes changes without notice. The dish usually arrives. Sometimes the ticket is rejected (your fault — bad order). Sometimes the kitchen is overloaded (their fault — try again later). Sometimes the waiter never returns with the first course (timeout mid-stream). And sometimes a second kitchen across town can cook a similar dish — but only if you already translated the recipe and tested it cold.

Reliability engineering for LLMs is the set of rules that decide: retry or not, how long to wait, when to switch kitchens, and what to serve if every kitchen fails. Classical distributed-systems patterns apply; the twists are expensive tokens, streaming timeouts, semantic failures that return HTTP 200, and agent actions that must not run twice.

!!! tip "Key insight"

    Retries fix *transient, isolated* failures. Circuit breakers fix *sustained* dependency failure. Using only retries during a real outage multiplies load and latency; using only a breaker without retries turns brief blips into user-visible errors. You need both, with a degradation ladder underneath.

## Why it exists

An LLM API call is a slow, expensive, rate-limited call to a dependency you do not control. That creates hard constraints:

1. **Transient failures are normal.** 429 rate limits, 5xx, provider overload (e.g. Anthropic 529), and network resets happen at scale. Without disciplined retries, availability collapses on noise.
2. **Blind retries are dangerous.** Deterministic 4xx failures waste full cost on identical failures. Side-effecting tool calls double-execute. Layered retry loops (SDK × wrapper × caller) become self-inflicted DDoS.
3. **A single global timeout is the wrong shape.** Embedding needs seconds; generation needs tens of seconds; streaming needs TTFT and inter-token idle timeouts, not only a total cap.
4. **Quality degrades before availability does.** The model can return 200 with bad JSON, a refusal, or a wrong answer. Transport success is not task success.
5. **Fallback without rehearsal is a second outage.** Cross-provider prompts do not port cleanly; an unevaluated fallback path swaps an availability incident for a silent quality incident.

The alternatives lose. **No retries** fails open on blips. **Infinite retries** burns money and worsens overload. **One provider, no breaker** means every request waits out full timeout × attempts during an incident. **Hard 500s with no degradation** throw away the fact that a partial answer or human handoff is often better than nothing.

Reliability exists so user-facing systems stay available and safe when the model tier, the network, or the agent tool plane misbehaves — by design, not by hope.

## The core idea

An LLM API call is a slow, expensive, rate-limited call to a dependency you don't control — so every classical distributed-systems pattern applies, with LLM-specific twists. **Retries**: only for transient errors — 429 (rate limit), 5xx, and Anthropic's 529 (overloaded), plus network timeouts — with exponential backoff and jitter, honoring the `retry-after` header. Never retry 4xx like 400/401/413: the request is deterministically bad and will fail identically at full cost. **Timeouts** per pipeline stage, not one global one — an embedding call gets seconds, a generation gets tens of seconds, and with streaming you time-out on time-to-first-token and inter-token gaps rather than total duration. **Fallback chains**: same provider smaller model, then a second provider — with the caveat that prompts don't port cleanly across models, so a fallback path you've never evaluated is a silent quality incident waiting for an outage to trigger it. **Circuit breakers** stop hammering a provider mid-incident and make fallback automatic. **Idempotency** matters the moment agents take actions: retrying a *generation* is safe; retrying an *executed tool call* ("send email", "issue refund") is not, so side-effecting tools need idempotency keys. And because LLM quality degrades gracefully by nature, design **graceful degradation** deliberately: RAG falls back to a no-context answer with a disclaimer, an agent falls back to a human handoff — a degraded answer beats a 500.

## How it actually works

**Retry classification:**

| Error | Retry? | Notes |
|---|---|---|
| 429 rate limit | Yes | Honor `retry-after`; back off, don't tight-loop |
| 500 / 502 / 503, Anthropic 529 | Yes | Transient provider-side |
| Network timeout / connection reset | Yes | But see idempotency for side effects |
| 400 invalid request / 413 too large | No | Deterministic; fix the request (e.g. trim context) |
| 401 / 403 | No | Auth/config problem; page a human |
| Valid response, wrong content (bad JSON, refusal) | Different loop | *Semantic* retry: re-prompt with the error, cap at 1–2 attempts |

That last row is LLM-specific: a schema-invalid output or an unwarranted refusal is a 200 at the HTTP layer. Handle it above transport retries — feed the validation error back ("your output failed schema X, correct it"), and count these separately in metrics. Pairs with [structured output](../01-llm-fundamentals/structured-output.md).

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

**Backoff:** exponential with *full jitter* (`sleep = random(0, min(cap, base × 2^attempt))`). Jitter is not optional garnish — synchronized clients retrying on the same schedule create waves that re-overload a recovering service (Marc Brooker's AWS analysis shows jitter dramatically cuts both total work and time-to-recovery). Cap attempts (2–3 for interactive traffic; more for batch), and set a retry *budget* — if 20% of traffic is retrying, retries are now the problem.

**Timeouts per stage:** embedding 2–5s, vector search 1–2s, rerank ~5s, generation 30–120s depending on expected output. For streaming: TTFT timeout (~10s) catches a hung request early, and an inter-token idle timeout catches mid-stream stalls — far better than waiting out a 120s total timeout. Every timeout maps to a defined action: retry, fall back, or degrade — never a bare exception to the user. See [latency](latency.md).

**Provider fallback and the portability caveat.** Chain: primary model → cheaper same-provider model → second provider. Same-provider fallback is easy (shared API shape, shared prompt conventions). Cross-provider fallback needs: prompt translation (system-prompt conventions, tool-calling formats differ), separate keys/quota you actually pay to keep warm, and — critically — its own eval run. A prompt tuned for model A can drop 20 quality points on model B; run your eval suite against the fallback path *before* the outage, and monitor fallback traffic quality separately ([evals and testing](evals-and-testing.md), [choosing models](../08-model-landscape/choosing-models.md)).

**Circuit breaker:** per provider+model, classic three states. Closed: traffic flows, failures counted in a sliding window. Open (failure rate over threshold, e.g. >50% in 30s): fail fast to fallback without paying the timeout each time. Half-open: probe requests test recovery. Without a breaker, a provider incident means every request burns its full timeout + retries before failing — latency amplification across your whole service. The breaker turns a provider outage into an instant, automatic reroute.

**Idempotency for agent actions.** The LLM call itself is stateless — safe to retry. Tool executions with side effects are not. Mechanics: generate an idempotency key per intended action (derived from request ID + step), pass it to downstream APIs that support it (payments APIs do), and dedupe in the tool layer for those that don't. The dangerous window: timeout *after* the action executed but *before* the response arrived — a naive retry double-executes. Rule: consequential actions (spend money, send messages, mutate records) are idempotent, confirmed by a human, or at minimum logged for reconciliation. See [tool calling](../05-agents/tool-calling.md) and [agent reliability](../05-agents/agent-reliability.md).

**Rate-limit management (client side).** Providers enforce RPM plus token-per-minute limits (Anthropic: RPM/ITPM/OTPM via token bucket, with `anthropic-ratelimit-*` response headers; OpenAI: RPM/TPM with `x-ratelimit-*` headers). Don't discover limits via 429s: throttle client-side with your own token bucket set below the provider limit, queue excess with backpressure, and prioritize — interactive traffic preempts background jobs; batch workloads go to the Batch API, which has separate limits entirely. On Anthropic, cache reads don't count toward ITPM, so prompt caching directly raises effective throughput ([cost](cost.md)). Watch the remaining-capacity headers and shed load *before* the 429.

!!! warning "Common misconception"

    "We retry three times, so we are reliable" is incomplete. Without classification (what is safe to retry), jitter, a retry budget, a circuit breaker, and a degradation ladder, retries amplify outages and bills while still returning 500s when the dependency is truly down.

## The flows

| Flow | Sequence | When it applies | What breaks it |
|---|---|---|---|
| **Transient retry path** | Detect 429/5xx/529/timeout → full-jitter backoff → honor `retry-after` → capped attempts | Blips and overload | Retrying 400/401; layered SDK retries; no global retry budget |
| **Semantic retry path** | 200 with invalid schema/refusal → feed error into next prompt → 1–2 attempts | Structured output and constrained formats | Infinite re-prompt loops; counting as transport retries in metrics |
| **Circuit-open failover** | Failure rate crosses threshold → open breaker → fail fast to fallback chain | Sustained provider/model failure | No half-open probe; fallback never evaluated |
| **Fallback chain** | Primary → same-provider cheaper model → cross-provider | Outages and severe degradation | Cold keys; untranslated prompts; no separate quality monitoring |
| **Idempotent tool path** | LLM decides action → idempotency key → execute once → ack | Agents with side effects | Retrying the tool after timeout-without-ack; missing dedupe |
| **Degradation ladder** | Full pipeline → skip optional stages → cache/disclaimer/human handoff | When models or retrieval are unavailable | Undefined product behavior at 3am; hard 500 only |
| **Client-side throttle** | Token bucket below provider limit → priority queue → shed low-priority first | High QPS multi-tenant systems | Discovering limits only via 429 storms |

## A worked example

Trace a grounded answer request on [the governed enterprise platform](../index.md#the-running-example) when the primary model provider starts failing.

**Happy path (steady state):**

| Stage | Timeout | Action on timeout |
|---|---|---|
| Embed query | 3 s | Retry once, then fail request |
| Hybrid retrieve | 2 s | Retry once |
| Rerank | 5 s | Skip rerank; use raw top-5 (degrade) |
| LLM stream TTFT | 10 s | Retry generation once, then fallback model |
| Inter-token idle | 8 s | Cancel stream; retry or fallback |
| Total generation cap | 90 s | Cancel; degrade |

**Incident path — primary model 503 rate hits 60% over 30 s:**

1. Per-request retries (max 2, full jitter, honor `retry-after`) absorb the first blips.
2. Failure rate in the sliding window crosses 50% → circuit **opens** for `providerA/model-large`.
3. New traffic fails fast (milliseconds) to **same-provider smaller model** with a pre-translated prompt and its own eval baseline.
4. If the small model also trips, chain continues to **provider B** equivalent — only because keys are warm and the fallback suite already ran offline.
5. If all model paths fail, RAG degradation ladder: semantic-cache answer if present → model-only answer with "I couldn't access the primary model; treating this as general guidance…" → static help + human ticket link.
6. Half-open probes every N seconds send a tiny fraction back to primary; success closes the breaker.

**Agent side-effect path:** the model emits `send_email` with idempotency key `req_9f3a:step_4`. The mail API accepts the key. A timeout occurs after send but before the tool result returns. The orchestrator retries the *LLM observation* path with the recorded success, not a second bare `send_email`. Without the key, the customer receives two emails — the classic reliability bug that looks like "the model went wrong" but is really retry semantics.

!!! warning "What each omitted stage looks like in production"

    - **No error classification** → 400s retried at full token cost; auth failures spam the provider.
    - **No jitter** → synchronized retry waves re-crush a recovering API.
    - **No circuit breaker** → every user waits timeout × attempts during an outage; p99 explodes; retries become the DDoS.
    - **Fallback never evaluated** → outage "fixed" by a model that fails schema and tone checks; silent quality incident.
    - **No idempotency on tools** → double refunds, double emails, double tickets after timeouts.
    - **No degradation ladder** → hard 500 when a partial answer or human handoff would have been acceptable.
    - **Layered retries** → SDK × middleware × caller = 27 attempts; the incident is self-inflicted.

## Common drill-downs

**Which HTTP errors do you retry on an LLM API, and how?**
429/5xx/529 and timeouts: exponential backoff, full jitter, respect `retry-after`, cap 2–3 attempts with a global retry budget. 400/401/403/413: never — deterministic failures. Invalid-but-200 outputs (bad JSON): semantic retry with the validation error fed back, capped separately.

**Why jitter?**
Without it, clients that failed together retry together — synchronized waves that keep re-overloading a recovering service. Full jitter (uniform random up to the exponential cap) desynchronizes retries, reducing both aggregate load and time-to-recovery.

**Design fallback for a provider outage.**
Circuit breaker per provider+model detects the incident and fails fast. Chain: primary → same-provider cheaper model → cross-provider equivalent. Cross-provider requires translated prompts/tool schemas, warm credentials, and a pre-run eval suite — otherwise you've swapped an availability incident for a quality incident. Tag and monitor fallback traffic separately.

**Your agent sent a customer email twice. What went wrong and how do you prevent it?**
A retry re-executed a side-effecting tool call — likely a timeout after execution but before acknowledgment. Fix: idempotency keys on every consequential action, deduplication in the tool layer, and retries only around the LLM call, never blindly around executed actions. For high-stakes actions, add human confirmation.

**How do you handle provider rate limits at scale?**
Client-side throttling below the published limit (token bucket on both requests and tokens), priority queueing with backpressure, prompt caching to shrink counted tokens (Anthropic excludes cache reads from ITPM), Batch API for async work (separate limits), and monitoring the rate-limit response headers to shed load pre-429. 429s should be the backstop, not the mechanism.

**Timeouts for a streaming LLM response?**
Three: connection/TTFT timeout (~10s — catches hung requests), inter-token idle timeout (catches mid-stream stalls), and a generous total cap. This fails fast on genuine hangs without killing legitimately long generations.

**When is a circuit breaker better than retries?**
Retries handle *transient, isolated* failures; breakers handle *sustained* dependency failure. During a real outage retries only add load and latency (every request waits out timeout × attempts). The breaker converts that to instant failover, then probes for recovery. Use both: retries inside, breaker around.

## Production concerns

- **Retry storms are self-inflicted DDoS.** Layered retries (SDK × your wrapper × upstream caller) multiply: 3×3×3 = 27 attempts per user action. Own retries at exactly one layer; disable the SDK's or yours.
- **Cost of reliability.** Every retry and every hedged request is billed. A 120s generation that times out and retries costs double. Prefer streaming + idle timeouts (fail fast mid-stream) over long total timeouts ([cost](cost.md), [latency](latency.md)).
- **Degradation ladder, designed in advance.** Example for RAG: full pipeline → skip reranker → cached/semantic-cache answer → model-only answer with "I couldn't access the knowledge base; based on general knowledge…" disclaimer → static help response. For agents: bounded iterations → summarize progress and hand off to human. Each rung is a product decision — make it explicitly, not at 3am. See [production RAG](../04-rag/production-rag.md) and [agent reliability](../05-agents/agent-reliability.md).
- **Queueing beats dropping** for spiky traffic, but queues need depth limits and staleness cutoffs — a chat answer delivered 4 minutes late is a failure that also cost money. Shed low-priority load first (Google SRE: criticality-based load shedding).
- **Fallback drills.** An unexercised fallback path is broken by default: expired keys, drifted prompt versions, missing evals. Chaos-test it — force the breaker open in staging (or a small prod slice) monthly.
- **Multi-tenant fairness:** one heavy tenant can exhaust org-level provider quota for everyone. Per-tenant client-side quotas mirror the provider's global ones ([cost](cost.md) attribution helps detect this).

## Test yourself

??? question "During a provider outage, p99 latency goes from 2 s to 45 s even though most requests eventually fail. What is missing?"

    Likely retries without a circuit breaker. Each request waits out timeout × attempts against a dead dependency before failing, so the failure mode is slow. A breaker opens after a failure-rate threshold and fails fast to fallback, turning a long outage into an instant reroute. Retries still help blips; they must not be the only response to sustained failure.

??? question "Why is a 200 response with invalid JSON not handled by the same retry policy as a 503?"

    A 503 is a transport/provider transient: the same request may succeed later unchanged. Invalid JSON is usually a *semantic* failure: the model returned content that fails your contract. Retrying the identical call may help slightly with sampling variance, but the useful pattern is a separate semantic retry that feeds the validation error back, with a tight cap (1–2). Mixing them pollutes metrics and can loop forever on a prompt that systematically violates the schema.

??? question "You add a second provider for 'reliability' but never ran evals on the translated prompt. What incident are you setting up?"

    An availability incident that "recovers" onto a quality cliff: the fallback answers, so dashboards look green, while faithfulness, tool-calling format, or tone collapse. Cross-provider fallback needs prompt/tool translation, warm credentials, a pre-run eval suite, and separate monitoring for fallback traffic. Untested fallback is a latent incident, not a safety net.

??? question "An agent tool times out after 30 s. How do you decide whether it is safe to retry the tool?"

    Only if the tool is idempotent or you can prove the side effect did not commit. The dangerous window is execute-succeeded / ack-lost. Prefer idempotency keys derived from request + step, server-side dedupe, and retries around the LLM state machine rather than blind re-execution. For irreversible actions, require human confirmation or a two-phase commit pattern. "The HTTP client timed out" is not proof the email was not sent.

??? question "Interactive traffic and nightly eval jobs share one API key. What goes wrong at peak, and how do you design around it?"

    Batch/eval bursts exhaust RPM/TPM; interactive users see 429s and retries. Fix: client-side token buckets with priority (interactive preempts background), separate keys or projects where possible, move offline work to the Batch API with its own limits, and shed low-criticality load first using rate-limit response headers before you hard-hit 429. Multi-tenant systems need per-tenant quotas so one heavy tenant cannot starve the rest.

## Go deeper

- [Exponential Backoff and Jitter — Marc Brooker, AWS Architecture Blog](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/) — the canonical simulation-backed analysis; full jitter wins.
- [Handling Overload — Google SRE Book](https://sre.google/sre-book/handling-overload/) — client-side adaptive throttling, criticality, load shedding.
- [Rate limits — Anthropic docs](https://platform.claude.com/docs/en/api/rate-limits) — RPM/ITPM/OTPM token-bucket limits, `retry-after`, cache-aware ITPM, response headers.
- [Rate limits — OpenAI docs](https://developers.openai.com/api/docs/guides/rate-limits) — RPM/TPM, headers, backoff implementations (tenacity/backoff), Batch API as pressure relief.

## Where this connects

- [Latency](latency.md) — stage timeouts and streaming idle timeouts are how you enforce latency SLOs under failure.
- [Cost](cost.md) — retries, hedges, and fallbacks spend money; budgets and caps are reliability controls too.
- [Observability](observability.md) — error, timeout, and fallback rates are the signals that trip breakers and pages.
- [Evals & testing](evals-and-testing.md) — fallback paths and model swaps need offline suites before an outage exercises them.
