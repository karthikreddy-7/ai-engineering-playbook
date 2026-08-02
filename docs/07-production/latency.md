# Latency

> TTFT vs total time, streaming UX, parallel retrieval, semantic caching, model routing.

!!! info "Prerequisites"

    - [LLM APIs](../01-llm-fundamentals/llm-apis.md) — streaming, caching headers, and the request shape that TTFT measures.
    - [Tokens & Context Windows](../01-llm-fundamentals/tokens-and-context.md) — prefill cost scales with prompt length; output length dominates decode.
    - [The RAG Pipeline](../04-rag/rag-pipeline.md) — a typical multi-stage request path whose latency ledger you will measure.
    - [Cost](cost.md) — most latency levers also change spend; the two are coupled.

## The intuition

Waiting for an LLM feels like waiting for a courier who must *read* your entire letter before writing a single word of the reply. That reading phase is **prefill**: the model processes every input token before it can emit anything. The writing phase is **decode**: one token at a time until the answer finishes.

If the courier starts speaking as soon as the first sentence is ready, the conversation feels underway even while the full reply continues. That is streaming. If they wait until the whole letter is done, you stare at a blank screen and leave. Two numbers therefore matter, not one: **time to first token (TTFT)** — when speech starts — and **total generation time** — when it ends.

!!! tip "Key insight"

    For a streaming chat product, perceived latency ≈ TTFT. Total time still matters for cost and for machine-consumed pipelines, but users who read as tokens arrive judge the system by when the first useful token appears.

## Why it exists

LLM products break the user's patience budget in ways classical APIs do not. Decode is serial: one token per forward pass, so a 500-token answer at 100 tok/s is five seconds of wall clock no matter how fast the rest of the stack is. Prefill grows with everything you stuff in the prompt. A RAG or agent request is a *pipeline*, not a single call, and sequential awaits add up before the model even starts. Users abandon blank UIs; progressive tokens feel alive even when total time is long.

The alternatives lose. Ignoring latency until launch produces a product people try once. Optimizing only total time with no streaming still feels slow. Throwing a frontier model at everything costs many times more than routing easy work to a small model. Serializing every retrieval and tool call is the multi-second tax teams invent for themselves. Latency engineering exists so you measure the ledger, fix the dominant stage, and make waiting feel shorter.

## The core idea

LLM serving has three operational metrics. **TTFT** is time from request until the first output token — network, queueing, and prefill. **Time per output token (TPOT)** (also called **inter-token latency, ITL**) is the gap between successive tokens during decode; inverse TPOT is the tokens-per-second the user feels after speech starts. **Total latency** is roughly `TTFT + TPOT × output_tokens`. Conflating TTFT with total time is the junior mistake: a 500-token answer at ~100 tok/s still costs about five seconds of decode even if prefill was instant. For end-to-end wall clock, **output length usually dominates**; input length mainly moves TTFT.

Streaming does not change actual total latency — only *perceived* latency. The SLO for a streaming product should be on TTFT (and time-to-first-*useful*-token). For machine-consumed JSON into a pipeline, only total time matters.

For a RAG or agent request the LLM call is only one line in a **latency ledger**. The big four levers: **parallelize** independent I/O, **cache** (prompt caching for repeated prefixes, semantic caching for repeated questions), **route** easy queries to a smaller model, and **generate fewer tokens**. Cutting half the output tokens often cuts roughly half the generation latency.

## How it actually works

Prefill and decode have different physics. Prefill processes input tokens in parallel and is **compute-bound** — TTFT grows with prompt length. Decode is autoregressive, one forward pass per token, and is **memory-bandwidth-bound**: each step reloads model weights and the **KV cache** from GPU memory. Hosted APIs typically deliver tens to a couple of hundred tokens per second — measure your own. Serving stacks like vLLM (PagedAttention, continuous batching) target decode throughput; providers price output higher than input for the same reason.

```mermaid
flowchart TD
    Q["user query"] --> EMB["embed query"]
    EMB --> RET["retrieve<br/>dense + keyword in parallel"]
    RET --> RR["optional rerank"]
    RR --> PRE["LLM prefill<br/>TTFT ends at first token"]
    PRE --> FIRST["first token<br/>stream begins"]
    FIRST --> DEC["decode<br/>TPOT per token"]
    DEC --> DONE["full completion"]
    CACHE["prompt / semantic<br/>cache hit"] -.->|"skip or shrink<br/>prefill / LLM"| FIRST
    SLOW["sequential awaits<br/>or huge prompt"] -.->|"TTFT and total<br/>both balloon"| PRE

    classDef primary fill:#C9CFF5,stroke:#3644B0,color:#22242E,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px
    class PRE,FIRST,DEC primary
    class Q,EMB,RET,RR support
    class CACHE store
    class SLOW,DONE danger
```

**A typical RAG ledger** (illustrative ranges — build yours from traces):

| Stage | Typical latency | Optimization |
|---|---|---|
| Query embedding | 20–100 ms | Cache repeated query embeddings |
| Vector search | 10–50 ms | ANN tuning; rarely the bottleneck |
| Reranking (cross-encoder) | 100–500 ms | Fewer candidates; smaller reranker |
| LLM prefill (→ TTFT) | 200 ms–2 s | Prompt cache; shorter context; smaller model |
| LLM decode | 2–15 s | Fewer output tokens; faster model; stream |

Decode is often 60–90% of wall clock. See [the RAG pipeline](../04-rag/rag-pipeline.md) for stage composition and [cost](cost.md) for spend coupling.

!!! tip "Key insight"

    Measure before you optimize: instrument per-stage spans, build the ledger, spend time on the stage that owns most of wall clock.

**Parallel retrieval.** Fan out concurrent work: dense + keyword, multiple collections, query-expansion variants — then merge. Agents should do the same for independent tool calls; sequential `await` in a loop is the common self-inflicted tax. Mechanics: [hybrid search](../02-embeddings-and-search/hybrid-search.md), [tool calling](../05-agents/tool-calling.md).

**Prompt caching** (provider-side) reuses the computed KV cache for a repeated prompt *prefix*. Prefill shrinks, so TTFT drops and cached input bills cheaper (Anthropic cache reads about 0.1× base input; OpenAI caches stable prefixes automatically above a minimum length). Static content first, variable content last — a timestamp at the top of the system prompt kills every hit. See [cost](cost.md) and [LLM APIs](../01-llm-fundamentals/llm-apis.md).

**Semantic caching** (application-side) stores final *responses*, keyed by query embedding. On a hit above a similarity threshold you return the stored answer with zero LLM calls. The threshold is a precision/recall knob: too loose and "cancel my order" matches "track my order." Start conservative (often ~0.92–0.95 cosine for FAQ traffic), sample-audit near-threshold hits, bypass personalized or time-sensitive queries, scope keys by tenant, and tie TTLs to source freshness.

**Model routing.** A small model answers easy queries at lower cost and usually lower TTFT; escalate hard work via a classifier or a cascade. See [choosing models](../08-model-landscape/choosing-models.md). **Speculative decoding** (consumer-level): a draft model proposes tokens; the large model verifies them in one parallel pass — providers ship this as "fast modes."

!!! warning "Common misconception"

    "We optimized retrieval from 80 ms to 40 ms" is not a latency win if decode is still 6 seconds. Streaming, shorter outputs, prompt caching, and routing move the number users feel.

## The flows

| Flow | Sequence | What breaks it |
|---|---|---|
| **Streaming chat** | Prefill → stream tokens → client renders | Buffering proxies; SLO only on total time |
| **Full RAG ledger** | Embed → parallel retrieve → rerank → prefill → decode | Sequential hybrid search; oversized rerank; too many chunks |
| **Prompt-cache hit** | Stable prefix in provider KV → cheap prefill → decode | Dynamic content at prompt top; prefix reordering on deploy |
| **Semantic-cache hit** | Embed → similarity search → return if above threshold | Threshold too loose; no bypass for personalized queries; stale TTLs |
| **Model routing / cascade** | Classify or try small → escalate if needed | Everything routed to frontier; no budget for second hop |
| **Parallel multi-index / tools** | Fan out independent I/O → merge | `await` in a loop over independent calls |

## A worked example

Trace one request through [the governed enterprise platform](../index.md#the-running-example). An employee asks: *"What is the approval threshold for international travel under the current expense policy?"*

**Naive serial path** (illustrative): embed 40 ms → dense 35 ms → BM25 30 ms (sequential) → rerank top-50 200 ms → prefill ~8k tokens 900 ms TTFT → decode ~400 tokens at ~100 tok/s 4 000 ms. **Total ~5.2 s**, first token ~1.2 s, blank UI until complete.

**With levers:** concurrent dense+BM25 (35 ms) → rerank top-20 keep 5 (90 ms) → prompt-cache hit (TTFT ≈ 350 ms) → concise instruction + `max_tokens` 200, ~180 tokens (~1 500 ms) → stream. **Total ~2.0 s**, perceived start ≈ 350–500 ms. A semantic-cache hit at 0.96 (threshold 0.93) collapses to embed + return under 100 ms.

!!! warning "What each omitted stage looks like in production"

    - **No streaming** → a correct 2 s answer still feels hung; abandonment spikes even when p50 total looks fine.
    - **No parallel retrieval** → hybrid search serializes; three tools wait for the sum instead of the max.
    - **No prompt caching** → every request re-prefills the same multi-k-token policy prefix ([cost](cost.md)).
    - **Semantic threshold too loose** → "cancel" hits "track"; wrong answer in 50 ms is a correctness incident.
    - **No `max_tokens` / buffering gateway** → verbose decode, or SSE that never reaches the browser.

## Production concerns

**Tail latency, not averages.** Report p95/p99 for TTFT and total time — LLM APIs have fat tails from queueing, long generations, and provider load. Cap the tail with per-stage timeouts and a hard `max_tokens` ceiling. Streaming needs TTFT and inter-token idle timeouts. Pair with [reliability](reliability.md).

**Streaming infrastructure is a path property.** SSE must flow through every hop. A buffering proxy, CDN, or serverless gateway that waits for the full body silently destroys the TTFT win. Structured JSON cannot paint token-by-token like prose — stream field-by-field with partial parsing, or show progress states. See [structured output](../01-llm-fundamentals/structured-output.md) and [LLM APIs](../01-llm-fundamentals/llm-apis.md).

**Semantic cache failure mode is correctness.** A false-positive hit returns the wrong answer with full confidence. Log hits with similarity scores, sample-audit near the threshold, and start conservative. Similarity matching fails on close-but-distinct intents ("credit card" vs "debit card"). Join hits to traces in [observability](observability.md). Track TTFT and tok/s per model and fall back when a provider degrades ([reliability](reliability.md)). Most latency levers also cut spend; hedged requests buy tail latency with money ([cost](cost.md)).

## Common drill-downs

**Your RAG endpoint takes 8 seconds. Walk me through diagnosing it.**
Instrument per-stage spans and build the ledger. If decode dominates: cap or condense output, stream, consider a faster model. If TTFT dominates: prompt-cache the static prefix, trim retrieved context. If retrieval dominates: sequential calls that should be parallel, or an oversized rerank set.

**How does semantic caching differ from prompt caching?**
Prompt caching is provider-side KV reuse of an identical prompt *prefix* — the model still generates; you save prefill time and input cost. Semantic caching is app-side reuse of a full *response* for a similar query — it skips the LLM entirely; wrong-answer hits need threshold, TTL, and bypass rules.

**How would you cut latency without changing the frontier model for hard queries?**
Stream interactive paths; parallelize independent I/O; prompt-cache static prefix with variables last; trim context after rerank; concise output and hard `max_tokens`; route or cascade easy traffic; semantic-cache the FAQ head conservatively; move judges and logging off the request path.

## Test yourself

??? question "p50 latency is 1.2 s and users still complain the app feels slow. What are you probably measuring wrong?"

    Likely you are reporting total completion time while the UI does not stream. For chat, perceived latency tracks TTFT. A p50 total of 1.2 s with a 900 ms blank wait feels worse than a 3 s total that starts painting at 300 ms. Instrument TTFT and p95/p99; verify no hop buffers the stream.

??? question "Your team wants a sprint tuning HNSW because vector search is 45 ms. Decode is 5 s. How do you respond?"

    Vector search is under 1% of the request. Halving it buys ~20 ms — invisible next to five seconds of decode. Stream, shorten outputs, prompt-cache, route easy traffic, parallelize retrieval. Optimize the dominant term first.

??? question "Semantic cache hit rate is 40% after launch, then quality complaints spike. Diagnose without looking at the model."

    Pull cache hits with similarity scores near the threshold. A threshold set too low merges distinct intents ("cancel" vs "track"). Check personalized or time-sensitive queries without tenant scoping, and TTLs against source freshness. False-positive hits are worse than misses — raise the threshold before chasing hit rate.

??? question "Why does prompt caching improve TTFT, not only cost?"

    Prefill recomputes the KV cache for the entire prompt. When a long stable prefix is already cached, that work is skipped or heavily reduced, so the first output token arrives sooner. A timestamp or user id at the top of the system prompt destroys both wins.

## Go deeper

- [Latency optimization — OpenAI docs](https://developers.openai.com/api/docs/guides/latency-optimization) — seven principles from fewer tokens through parallelize and perceived wait.
- [Prompt caching — Anthropic docs](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) — mechanics, minimum lengths, TTLs, pre-warming with `max_tokens: 0`.
- [Redis LangCache docs](https://redis.io/docs/latest/develop/ai/context-engine/langcache/) — managed semantic caching: thresholds, TTLs, hit-rate monitoring.
- [LLM Inference Performance Engineering — Databricks](https://www.databricks.com/blog/llm-inference-performance-engineering-best-practices) — TTFT/TPOT, continuous batching, memory-bandwidth-bound decode.
- [Fast LLM Serving with vLLM and PagedAttention — Anyscale](https://www.youtube.com/watch?v=5ZlavKF_98U) — PagedAttention and continuous batching by vLLM's authors.

## Where this connects

- [Cost](cost.md) — the same levers (caching, routing, shorter outputs) usually cut spend.
- [Reliability](reliability.md) — timeouts, retries, and fallbacks cap the latency tail when a provider stalls.
- [Observability](observability.md) — per-stage spans and TTFT metrics make the ledger visible in production.
- [Choosing models](../08-model-landscape/choosing-models.md) — routing and cascade need a fast enough model for each tier.
