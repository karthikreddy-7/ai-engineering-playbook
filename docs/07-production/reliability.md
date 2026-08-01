# Reliability

> Retries with backoff, timeouts, provider fallback, circuit breakers, idempotency, rate limits, graceful degradation.

## The interview answer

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

That last row is LLM-specific: a schema-invalid output or an unwarranted refusal is a 200 at the HTTP layer. Handle it above transport retries — feed the validation error back ("your output failed schema X, correct it"), and count these separately in metrics.

**Backoff:** exponential with *full jitter* (`sleep = random(0, min(cap, base × 2^attempt))`). Jitter is not optional garnish — synchronized clients retrying on the same schedule create waves that re-overload a recovering service (Marc Brooker's AWS analysis shows jitter dramatically cuts both total work and time-to-recovery). Cap attempts (2–3 for interactive traffic; more for batch), and set a retry *budget* — if 20% of traffic is retrying, retries are now the problem.

**Timeouts per stage:** embedding 2–5s, vector search 1–2s, rerank ~5s, generation 30–120s depending on expected output. For streaming: TTFT timeout (~10s) catches a hung request early, and an inter-token idle timeout catches mid-stream stalls — far better than waiting out a 120s total timeout. Every timeout maps to a defined action: retry, fall back, or degrade — never a bare exception to the user.

**Provider fallback and the portability caveat.** Chain: primary model → cheaper same-provider model → second provider. Same-provider fallback is easy (shared API shape, shared prompt conventions). Cross-provider fallback needs: prompt translation (system-prompt conventions, tool-calling formats differ), separate keys/quota you actually pay to keep warm, and — critically — its own eval run. A prompt tuned for model A can drop 20 quality points on model B; run your eval suite against the fallback path *before* the outage, and monitor fallback traffic quality separately.

**Circuit breaker:** per provider+model, classic three states. Closed: traffic flows, failures counted in a sliding window. Open (failure rate over threshold, e.g. >50% in 30s): fail fast to fallback without paying the timeout each time. Half-open: probe requests test recovery. Without a breaker, a provider incident means every request burns its full timeout + retries before failing — latency amplification across your whole service. The breaker turns a provider outage into an instant, automatic reroute.

**Idempotency for agent actions.** The LLM call itself is stateless — safe to retry. Tool executions with side effects are not. Mechanics: generate an idempotency key per intended action (derived from request ID + step), pass it to downstream APIs that support it (payments APIs do), and dedupe in the tool layer for those that don't. The dangerous window: timeout *after* the action executed but *before* the response arrived — a naive retry double-executes. Rule: consequential actions (spend money, send messages, mutate records) are idempotent, confirmed by a human, or at minimum logged for reconciliation.

**Rate-limit management (client side).** Providers enforce RPM plus token-per-minute limits (Anthropic: RPM/ITPM/OTPM via token bucket, with `anthropic-ratelimit-*` response headers; OpenAI: RPM/TPM with `x-ratelimit-*` headers). Don't discover limits via 429s: throttle client-side with your own token bucket set below the provider limit, queue excess with backpressure, and prioritize — interactive traffic preempts background jobs; batch workloads go to the Batch API, which has separate limits entirely. On Anthropic, cache reads don't count toward ITPM, so prompt caching directly raises effective throughput. Watch the remaining-capacity headers and shed load *before* the 429.

## Production concerns

- **Retry storms are self-inflicted DDoS.** Layered retries (SDK × your wrapper × upstream caller) multiply: 3×3×3 = 27 attempts per user action. Own retries at exactly one layer; disable the SDK's or yours.
- **Cost of reliability.** Every retry and every hedged request is billed. A 120s generation that times out and retries costs double. Prefer streaming + idle timeouts (fail fast mid-stream) over long total timeouts.
- **Degradation ladder, designed in advance.** Example for RAG: full pipeline → skip reranker → cached/semantic-cache answer → model-only answer with "I couldn't access the knowledge base; based on general knowledge…" disclaimer → static help response. For agents: bounded iterations → summarize progress and hand off to human. Each rung is a product decision — make it explicitly, not at 3am.
- **Queueing beats dropping** for spiky traffic, but queues need depth limits and staleness cutoffs — a chat answer delivered 4 minutes late is a failure that also cost money. Shed low-priority load first (Google SRE: criticality-based load shedding).
- **Fallback drills.** An unexercised fallback path is broken by default: expired keys, drifted prompt versions, missing evals. Chaos-test it — force the breaker open in staging (or a small prod slice) monthly.
- **Multi-tenant fairness:** one heavy tenant can exhaust org-level provider quota for everyone. Per-tenant client-side quotas mirror the provider's global ones.

## Questions they ask

**Q: Which HTTP errors do you retry on an LLM API, and how?**
429/5xx/529 and timeouts: exponential backoff, full jitter, respect `retry-after`, cap 2–3 attempts with a global retry budget. 400/401/403/413: never — deterministic failures. Invalid-but-200 outputs (bad JSON): semantic retry with the validation error fed back, capped separately.

**Q: Why jitter?**
Without it, clients that failed together retry together — synchronized waves that keep re-overloading a recovering service. Full jitter (uniform random up to the exponential cap) desynchronizes retries, reducing both aggregate load and time-to-recovery.

**Q: Design fallback for a provider outage.**
Circuit breaker per provider+model detects the incident and fails fast. Chain: primary → same-provider cheaper model → cross-provider equivalent. Cross-provider requires translated prompts/tool schemas, warm credentials, and a pre-run eval suite — otherwise you've swapped an availability incident for a quality incident. Tag and monitor fallback traffic separately.

**Q: Your agent sent a customer email twice. What went wrong and how do you prevent it?**
A retry re-executed a side-effecting tool call — likely a timeout after execution but before acknowledgment. Fix: idempotency keys on every consequential action, deduplication in the tool layer, and retries only around the LLM call, never blindly around executed actions. For high-stakes actions, add human confirmation.

**Q: How do you handle provider rate limits at scale?**
Client-side throttling below the published limit (token bucket on both requests and tokens), priority queueing with backpressure, prompt caching to shrink counted tokens (Anthropic excludes cache reads from ITPM), Batch API for async work (separate limits), and monitoring the rate-limit response headers to shed load pre-429. 429s should be the backstop, not the mechanism.

**Q: Timeouts for a streaming LLM response?**
Three: connection/TTFT timeout (~10s — catches hung requests), inter-token idle timeout (catches mid-stream stalls), and a generous total cap. This fails fast on genuine hangs without killing legitimately long generations.

**Q: When is a circuit breaker better than retries?**
Retries handle *transient, isolated* failures; breakers handle *sustained* dependency failure. During a real outage retries only add load and latency (every request waits out timeout × attempts). The breaker converts that to instant failover, then probes for recovery. Use both: retries inside, breaker around.

## Go deeper

- [Exponential Backoff and Jitter — Marc Brooker, AWS Architecture Blog](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/) — the canonical simulation-backed analysis; full jitter wins.
- [Handling Overload — Google SRE Book](https://sre.google/sre-book/handling-overload/) — client-side adaptive throttling, criticality, load shedding.
- [Rate limits — Anthropic docs](https://platform.claude.com/docs/en/api/rate-limits) — RPM/ITPM/OTPM token-bucket limits, `retry-after`, cache-aware ITPM, response headers.
- [Rate limits — OpenAI docs](https://developers.openai.com/api/docs/guides/rate-limits) — RPM/TPM, headers, backoff implementations (tenacity/backoff), Batch API as pressure relief.
