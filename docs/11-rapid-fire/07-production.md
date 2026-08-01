# Rapid Fire: Production

> Question → 3-line answer, flashcard style.

!!! info "Prerequisites"

    [Production](../07-production/index.md) — work through the full section first. This deck strengthens recall
    of material you already understand; it will quietly fail you on material you don't.

## How to use this deck

Cover the answer. Read only the question. **Say your answer out loud, in full sentences**, as if
explaining it to someone who hasn't read the page. Then uncover and compare — not "did I know
it?" but *did I say it as cleanly as that?*

Recognising an answer feels almost identical to being able to produce one, and the two come apart
the moment you have to actually explain something. Anything you couldn't say fluently is a signal
to reread its full page, one click away below.

## Latency and cost

**TTFT vs total latency — what drives each?**
Time-to-first-token = queueing + prefill, so it scales with *input* size (and any thinking phase); total latency adds decode, which scales with *output* tokens. Fix TTFT with shorter/cached prompts and faster tiers; fix totals by capping output length.

**Why stream, and what doesn't streaming fix?**
Streaming collapses perceived latency to TTFT — users see progress immediately, and long generations stop timing out HTTP clients. It does not reduce total generation time or cost, and it complicates parsing structured output mid-stream.

**How does semantic caching work, and what's the risk?**
Embed the incoming query, search cached query→response pairs, serve the cached answer above a similarity threshold (~0.95). Risks: near-miss queries with different intent ("cancel my order" vs "cancel my subscription"), stale answers, and cross-user leakage — scope the cache per-user/tenant and version it with prompt changes.

**What is model routing?**
Send each request to the cheapest model that can handle it: a classifier or heuristic (length, task type, user tier) routes easy traffic to a small model and escalates hard cases to the frontier one. Common outcome: majority of traffic at ~10–20× lower cost, with an escalate-on-failure fallback.

**Why does the input/output token price split matter?**
Output typically costs 3–6× input (e.g. Claude Opus 4.8 $5/$25, GPT-5.6-sol $5/$30 per 1M). RAG and long-context workloads are input-heavy — attack with prompt caching and context pruning; generation-heavy workloads need output caps and terse-format instructions.

**When do you use batch APIs?**
Anything not latency-sensitive: evals, backfills, bulk classification/enrichment, embedding generation. Both major providers give ~50% off with results within 24h — the cheapest tokens you can buy.

## Reliability

**Which errors do you retry, and how?**
Retry 429, 500/502/503, provider-overloaded (Anthropic 529), and timeouts — with exponential backoff plus full jitter, honoring `Retry-After`. Never retry 400/401/403/404 (deterministic failures) — fix the request instead. Bound attempts and total wall-clock.

**Why jitter in backoff?**
Without it, all clients that failed together retry together — synchronized waves (thundering herd) that keep the recovering service down. Randomizing each delay across the backoff window decorrelates the retries.

**How do you design provider fallback?**
On persistent failure, fail over to a second model/provider behind a common abstraction — but prompts are not portable: maintain tested prompt variants and accept degraded quality over downtime. Decide explicitly which failures fail over (outages) versus surface (content refusals).

**What is a circuit breaker, and why with LLM APIs?**
A state machine — closed (normal) → open after an error-rate threshold (fail fast, no calls) → half-open (probe requests) → closed on success. During a provider outage it stops every request from burning its full retry-and-timeout budget, and instantly redirects traffic to fallback.

**What belongs in an LLM trace?**
A span per pipeline step — retrieval, each LLM call, each tool call — carrying prompt/completion (or references), model + parameters, token counts, cost, latency, and cache hit/miss, linked by trace ID to the user request. Tools: LangSmith, Langfuse, OTel GenAI semantic conventions.

**What does "drift" mean for an LLM product?**
Behavior shifting without you shipping code: provider model updates or deprecations, input-distribution changes, and prompt edits interacting badly. Defenses: pin model versions, run your eval suite on a schedule and on every model/prompt change, monitor output metrics (length, refusal rate, format-failure rate).

## Testing and rollout

**What do prompt regression tests in CI look like?**
A golden dataset of inputs with expected properties, run automatically on any prompt/model/parameter diff; grade with cheap programmatic assertions (format, required fields, banned strings) plus LLM-judge for quality, and block merge on regression against baseline. Treat prompts exactly like code.

**How do you do canary rollouts for prompts and models?**
Ship the new variant to a small traffic slice (1–5%), compare online metrics — error/refusal rate, latency, cost, thumbs-down, task success — against control, then ramp or auto-roll back. Log which variant served every request so incidents are attributable.

## Security

**Direct vs indirect prompt injection?**
Direct: the user themselves crafts input to override instructions ("ignore previous instructions..."). Indirect: the attack rides in content the system ingests — a web page, email, or retrieved document — and triggers when the model processes it. Indirect is worse: the victim never sees the payload.

**How do you mitigate prompt injection in an agent?**
Defense in depth, not a fix: least-privilege tools and credentials, human approval on destructive actions, treat retrieved/tool content as data (delimit it, instruct the model it's untrusted), input/output classifiers, and egress limits on where data can be sent. Assume the model can be steered; bound the blast radius.

**What is RAG ACL leakage and its fix?**
A user retrieves chunks they lack permission to see, and the answer leaks them. Fix at the retriever: permission metadata on every chunk, entitlements applied as a mandatory server-side filter at query time — never "instruct the LLM not to reveal it," never post-filter after generation.

**What else leaks in LLM systems?**
Secrets and PII in logged prompts (redact before logging), verbose error messages echoing system prompts, semantic caches shared across users, and models echoing training/context data. Log with redaction, scope caches, and pen-test the prompt surface.

**How do you cap runaway costs?**
Per-user and per-feature token budgets with hard cutoffs, `max_tokens` on every call, loop caps on agents, anomaly alerts on spend, and dashboards of cost per request/feature/model. Cost is a production metric, not a monthly invoice surprise.

_Full treatment: **[Production](../07-production/index.md)** — the mechanisms behind every answer above._
