# Design: LLM Gateway

> Governed multi-model access — quotas, audit, routing — the enterprise middleware question.

## The question

Phrasings: "Design the internal platform through which every team at the company calls LLMs." /
"We have 40 teams calling OpenAI/Anthropic/Gemini directly with shared API keys — fix it." What
they're testing: platform-engineering judgment applied to LLM traffic — multi-tenancy, cost
attribution, governance vs. developer velocity, and the specific ways LLM traffic differs from
normal API traffic (streaming, token-based cost, non-deterministic latency, provider volatility).
This is the question where infra-leaning candidates shine; the trap is designing a generic API
gateway and ignoring everything token-shaped.

## Clarifying questions to ask

1. **How many teams/apps, and what's the traffic profile?** (200 devs and 5 apps is a LiteLLM
   deployment; 5k devs and 200 apps at 500 QPS is a real distributed system with HA requirements.)
2. **Which providers/models, and any self-hosted?** (Multi-provider is the point of a gateway;
   self-hosted models add a serving stack behind the same facade.)
3. **What must be governed — cost, data, or both?** (Cost-only means metering and budgets; data
   governance adds PII redaction, payload-logging policy, region routing, and audit — a much bigger system.)
4. **Latency sensitivity of the workloads?** (Interactive products can't afford a gateway adding
   50 ms; batch pipelines don't care. Decides how thin the hot path must be.)
5. **Is prompt/response content loggable at all?** (Legal/privacy stance decides the observability
   design — some orgs forbid payload retention entirely, which changes debugging strategy.)
6. **Buy vs. build appetite?** (Strong answer acknowledges LiteLLM/Cloudflare AI Gateway exist and
   designs what you'd build around or instead of them, with reasons.)

## The design

### Requirements (assumed)

5k developers, ~150 registered apps, 3 external providers + 1 self-hosted open-weight model.
Peak 500 QPS, ~2B tokens/day. Non-functional: gateway adds ≤15 ms p50 overhead; 99.95% availability
(the gateway must be more available than any provider); per-team cost attribution accurate to the
token; complete audit trail of who called what model when; central kill switch per model/provider.

### Capacity estimates

| Quantity | Estimate | Derivation |
|---|---|---|
| Request load | 500 QPS peak, ~15M req/day | mixed interactive + batch |
| Token volume | ~2B tokens/day | avg ~4k in / 400 out per request |
| Daily provider spend | ~$8–10k/day | blended: frontier ~$3–5/M in, $15–25/M out; small models ~$0.3/M in — mix dominated by mid-tier |
| Gateway compute | ~6–8 pods | stateless proxy, ~80 QPS/pod comfortably; CPU-bound on TLS + JSON |
| Log volume (metadata only) | ~15 GB/day | ~1 KB/request metadata record; payloads 100x that if retained |
| Rate-limit state | trivial | Redis: 150 apps × few counters each; single-digit GB |

Cost framing to say aloud: the gateway's own infra (~$2–3k/month) is noise against ~$250k/month
provider spend — its job is making that spend visible, attributable, and reducible (caching + routing
can realistically cut 20–30%).

### Architecture

```mermaid
flowchart LR
  A["App / team SDK"] --> GW["Gateway (stateless, OpenAI-compatible API)"]
  GW --> AU["AuthN: OIDC svc tokens / virtual keys"]
  AU --> AZ["AuthZ: team → model allowlist"]
  AZ --> RL["Rate limit + budget check (Redis)"]
  RL --> CA["Cache: exact + optional semantic"]
  CA -- miss --> RT["Router: alias → provider, failover, load-balance"]
  RT --> P1["Provider A"]
  RT --> P2["Provider B"]
  RT --> P3["Self-hosted vLLM"]
  GW --> LOG["Async: metering, audit, trace export"]
  LOG --> BI["Cost attribution + dashboards"]
```

**API surface.** One OpenAI-compatible endpoint — it's the de facto wire format every SDK speaks, so
teams migrate by changing base URL + key. Requests name **model aliases** (`chat-large`, `chat-fast`,
`embed-default`), never raw provider models: aliases let the platform swap `chat-large` from one
provider's flagship to another's — or run a canary — without any team changing code. Version pinning
available per app for teams whose evals are sensitive.

**AuthN/Z.** No provider keys ever reach teams — the gateway holds them in a secrets manager and is
the only egress (enforced at the network layer: direct provider domains blocked from prod).
Apps authenticate with short-lived OIDC service tokens or issued virtual keys, each mapped to
{team, app, environment}. Authorization = per-team model allowlist plus data-class rules (e.g., apps
tagged `pii` may only use providers with zero-retention agreements, or the self-hosted model).

**Quotas and rate limits.** Two distinct mechanisms, both per {team, app}: **rate limits** (RPM and
TPM — token-per-minute is the one that matters; LLM cost and provider limits are token-shaped, and an
app sending 10 huge-context requests can starve everyone at a request-based limit) enforced in Redis
with sliding windows on the hot path (<2 ms); **budgets** (monthly $ per team) enforced softly —
alert at 80%, throttle to a cheap model at 100%, hard-block only batch traffic, because silently
breaking a customer-facing product over an internal budget is the wrong failure. Priority tiers:
interactive traffic preempts batch when a provider rate-limits us.

**Routing and resilience.** Health-checked provider pool per alias; on 429/5xx/timeout: retry once
with jitter → failover to the alias's secondary provider → shed batch traffic first. Track live TTFT
and error rate per provider; route on p95 TTFT when both are healthy. Streaming passthrough with no
buffering (overhead only on headers). Circuit breaker per provider trips at 25% error rate over 30s.
Per-model kill switch is the governance win: one flag removes a deprecated or incident-struck model
org-wide.

**Logging vs. privacy — the deliberate tradeoff.** Always logged (1-year retention): request
metadata — who, which alias→model, token counts, latency, cost, cache/failover flags, and a
**prompt hash** so incidents can be correlated without content. Payloads (prompt/response bodies):
off by default, opt-in per app for debugging with 30-day retention and PII redaction on write; apps
tagged `pii` cannot opt in. Audit events (key issuance, allowlist changes, kill-switch flips) go to
an append-only store. This answers "can we see everything?" with "we can account for everything,
and see content only where a team consented" — say it as a policy choice, not an accident.

**Cost attribution.** Meter usage-reported tokens (not client estimates) per request, priced from a
versioned model-price table, aggregated to {team, app, model, day}. Monthly showback per team;
anomaly alert on any app whose $/day jumps >3x baseline (usually a retry loop or a runaway agent —
this alert pays for the gateway by itself).

**Caching.** Exact-match response cache (hash of model + full request, tenant-scoped) — high hit
rates only for idempotent internal workloads, but nearly free. Semantic caching offered per-app
opt-in only: cross-user semantic hits risk leaking one user's answer to another, and false-positive
hits are a correctness bug — default off, and saying why is the senior move. Provider-side prompt
caching (cache-control on stable prefixes) is passed through and encouraged; it cuts input cost up to
~90% on repeated prefixes and is where most real savings live.

### Serving path — gateway overhead budget

| Stage | p50 | p95 |
|---|---|---|
| TLS + parse | 2 ms | 5 ms |
| AuthN (token cache hit) | 1 ms | 3 ms |
| AuthZ + rate limit (Redis) | 2 ms | 5 ms |
| Cache lookup | 1 ms | 3 ms |
| Route + forward | 2 ms | 5 ms |
| **Gateway-added overhead** | **~8 ms** | **~20 ms** |
| Provider TTFT (for scale) | 300–800 ms | 1,500 ms+ |

Metering/audit is written async (local buffer → queue) — never on the hot path; a logging outage
degrades attribution freshness, not traffic.

### Evaluation and operations

The gateway is judged on SLOs, not model quality: added-latency p95, availability, failover
correctness (chaos-test by black-holing a provider in staging monthly), attribution accuracy
(reconcile metered spend vs. provider invoices — target <2% drift). Dashboards per team: spend,
tokens, error rate, cache hit rate, model mix. Rollouts: alias re-pointing is done as a canary
(5% → 50% → 100%) with the owning teams' eval suites as the gate — the gateway gives platform teams
the *mechanism* for model migration; the *decision* stays with app teams' evals.

## Deep-dive traps

1. **"Your gateway is now a single point of failure. Defend it."** Stateless horizontal pods behind
   a load balancer across 3 AZs; Redis is the only stateful hot-path dependency — on Redis loss,
   fail open on rate limits (log and reconcile later) rather than dropping traffic: losing quota
   enforcement for minutes is cheaper than an org-wide LLM outage. Config (allowlists, aliases) is
   cached in-pod with background refresh, so the control plane can die without touching the data plane.
2. **"How do you rate-limit a streaming response? You don't know output tokens upfront."** Admit the
   mechanism: TPM limits on input are enforced pre-flight; output tokens are debited as usage frames
   arrive at stream end — so enforcement is retrospective by up to one request. Bound the damage with
   max_tokens caps per app tier and concurrent-stream limits. Anyone who claims exact pre-flight
   output limiting hasn't built one.
3. **"A team says the gateway added 200 ms to their p99. Investigate."** Per-stage spans exist
   because every hop is traced: usually it's (a) missing streaming — the app buffered the full
   response through an SDK default, (b) cross-region hop to the gateway, or (c) retry-on-429 hidden
   inside the gateway counted as gateway time. Show the debugging story, not defensiveness — and note
   the gateway's own overhead SLO chart proves innocence or guilt in one look.
4. **"Why not let teams call providers directly with their own keys?"** Enumerate what's lost:
   cost attribution (finance), kill switch and audit (security/compliance), failover (reliability),
   alias-based migration leverage (platform), zero-retention enforcement for PII apps (legal). Then
   concede the real cost — the gateway team becomes on-call for everyone's LLM traffic — and staff it.
5. **"Buy or build?"** Strong answer: start from open-source (LiteLLM proxy is the de facto
   standard) or a managed edge gateway (Cloudflare AI Gateway) for the proxy/metering core; you'll
   still own the org-specific 30% — identity integration, data-classification policy, showback
   pipelines, and the migration playbook. Building the proxy itself from scratch is justified mainly
   at very high QPS or unusual compliance surface.

## Go deeper

- [LiteLLM AI Gateway docs](https://docs.litellm.ai/docs/simple_proxy) — the reference open-source
  implementation: virtual keys, budgets, routing, spend tracking — read it to steal vocabulary and defaults.
- [Cloudflare AI Gateway docs](https://developers.cloudflare.com/ai-gateway/) — the managed-edge
  version of the same ideas: caching, rate limits, fallbacks, analytics.
- [Prompt caching — Claude Docs](https://platform.claude.com/docs/en/docs/build-with-claude/prompt-caching) —
  the provider-side caching mechanics (TTLs, prefix rules) a gateway should exploit rather than reinvent.
- [Building A Generative AI Platform — Chip Huyen](https://huyenchip.com/2024/07/25/genai-platform.html) —
  situates the gateway among guardrails, caches, and observability in a full platform.
