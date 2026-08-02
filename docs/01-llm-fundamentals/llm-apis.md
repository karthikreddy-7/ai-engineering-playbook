# LLM APIs

> Chat-completion anatomy, streaming (SSE), multimodal inputs, prompt caching, batch APIs.

!!! info "Prerequisites"

    - [How LLMs Work](how-llms-work.md) — prefill, decode, and the KV cache are what caching and streaming expose over HTTP.
    - [Tokens & Context Windows](tokens-and-context.md) — every field you send is metered in tokens; `usage` is how you see it.

## The intuition

An LLM API is a **stateless function over the network**. You send a model id, role-tagged messages, and optional tools. You get assistant text (or tool calls) plus a receipt (`usage`). Unless you opt into a special stateful product, the server forgets you between calls — so **you re-send the full conversation every turn**. That fact alone drives growing bills, prompt caching, and history pruning as a product feature. Streaming delivers tokens as they generate; prompt caching reuses work on a repeated *prefix*; batch runs bulk jobs overnight at half price.

!!! tip "Key insight"

    Design every chat or agent system as **your state, their compute**. Context growth, caching layout, cost alerts, and gateway design all fall out of that sentence.

## Why it exists

Hosted APIs productize the generation loop so teams do not own GPU fleets for every experiment: elasticity, a portable contract (messages, tools, stream, usage), economic levers (caching, batch, model tiers), and documented HTTP for rate limits and multimodal uploads. Enterprises put a gateway in front for IAM, audit, and routing — see [design-llm-gateway.md](../10-system-design/design-llm-gateway.md).

Alternatives lose for many products. **Self-host** wins on data control and unit economics at huge steady load, but loses on ops and model freshness for most teams. **SDK calls scattered through the app** block failover. **No streaming** dies on proxy timeouts. **No caching** donates margin on every repeated system prompt.

On [the governed enterprise platform](../index.md#the-running-example), apps never call the public model API with user keys. They call an internal gateway that attaches IAM, enforces quotas, injects the stable system policy (cached), picks a model tier, and logs `usage` for chargeback.

## The core idea

Every major LLM API is the same shape: a **stateless HTTPS endpoint** that takes a model ID, role-tagged messages, generation parameters, and optional tools, and returns assistant content plus metadata.

**Request concepts:** `model`; system instructions (top-level `system` at Anthropic, a system-role message at OpenAI); `messages` with typed content blocks (text, image, document, tool_use, tool_result); output cap (`max_tokens`); sampling params; `tools` + `tool_choice`; `stream`. **Response:** content blocks; a **stop reason** (`end_turn`, `max_tokens`, `tool_use`, `stop_sequence`, refusal-type reasons); a **usage** object with input, output, and cached token counts — the field you bill and alert on.

Three features to know cold: **streaming** (SSE tokens as they generate), **prompt caching** (exact-prefix KV reuse for cheaper/faster prefill), and **batch APIs** (async bulk at **50% off**, 24-hour window). Plus table stakes: keys server-side only; exponential backoff with jitter on 429/5xx/529; honor `retry-after`; rate limits in both RPM and TPM.

## How it actually works

```mermaid
flowchart TD
    APP["your app / gateway"] --> REQ["HTTPS request<br/>model · messages · tools"]
    REQ --> CACHE{"exact prefix<br/>KV cache hit?"}
    CACHE -->|"yes"| HIT["restore KV<br/>cheap input rate"]
    CACHE -->|"no"| PRE["full prefill<br/>standard input rate"]
    HIT --> GEN["decode tokens"]
    PRE --> GEN
    GEN --> STR{"stream?"}
    STR -->|"yes"| SSE["SSE events<br/>deltas · stop · usage"]
    STR -->|"no"| JSON["one JSON body"]
    SSE --> CLIENT["client accumulate"]
    JSON --> CLIENT
    ERR["429 / 529 / mid-stream error"] -.->|"backoff · fallback"| APP
    CLIENT --> USAGE["log usage<br/>bill · alert"]

    classDef primary fill:#C9CFF5,stroke:#3644B0,color:#22242E,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px
    class REQ,GEN,SSE,CLIENT primary
    class APP,STR,JSON,USAGE,PRE,HIT,CACHE support
    class ERR danger
```

**Streaming (SSE).** With `stream: true` the response is `text/event-stream`. Anthropic's flow is typical: `message_start` → per content block `content_block_start` / N× `content_block_delta` / `content_block_stop` → `message_delta` (stop reason + cumulative usage) → `message_stop`, plus `ping` keep-alives. Deltas include `text_delta`, `input_json_delta` for tool args (partial JSON strings — accumulate until block stop), and `thinking_delta` when extended thinking is on. A 529-style overload can arrive as an **in-stream `error` event** after HTTP 200 already opened. SDKs offer "stream internally, return the final message" so large `max_tokens` does not hit client timeouts.

**Multimodal inputs.** Images and documents are content-block types: base64, URL, or `file_id` from a Files API. Images tokenize by size (illustrative: ~1.5k–5k tokens for a detailed image) and count fully toward context and cost. Image/audio *generation* is usually a separate endpoint family.

**Prompt caching.** The cache key is the *exact* rendered prefix (typically tools → system → messages). A hit restores stored KV instead of re-running prefill — cheaper input and lower TTFT. Any byte change invalidates from that point: timestamps in the system prompt, shuffled JSON keys, reordered tools, model switches. Structure prompts **stable-first, volatile-last**.

Anthropic: automatic top-level `cache_control` and/or up to four explicit breakpoints; 5-minute TTL default (1-hour at 2× write); reads ~0.1×, 5-minute writes ~1.25×; minimum length model-dependent (~1k–4k tokens often). OpenAI: automatic on prefixes ≥~1024 tokens; cached input commonly ~50% of base (check pricing); newer families add explicit breakpoints and optional write fees. Verify with `cache_read_input_tokens` / `cached_tokens`. A one-shot write is a net loss.

**Batch.** Submit many requests each with a `custom_id`; poll or webhook; results arrive **in any order** — key by id, never array index. Caps are large (Anthropic ~100k / 256 MB; OpenAI ~50k / 200 MB — confirm in docs). Use for evals, backfills, bulk jobs. Caching stacks with batch.

!!! tip "Key insight: the receipt is part of the product"

    If you do not log `usage` with route tags on day one, you will debug cost with folklore. Cached vs uncached and batch vs live are architecture choices, not model-card footnotes.

!!! warning "Common misconception"

    "Streaming is only for chat UIs." It is also a **reliability** control: long non-streamed generations hit client and proxy timeouts. Stream (or stream-internally in the SDK) whenever expected output is large.

## The flows

| Flow | Sequence | When it applies | What breaks it |
|---|---|---|---|
| **Sync completion** | POST → wait → parse content + usage + stop reason | Short answers, internal tools | Timeouts on long output |
| **Streaming** | POST stream → accumulate SSE deltas → final usage | Chat, long generations | Mid-stream errors; early partial-JSON parse |
| **Cached multi-turn** | Stable tools+system (+history) → volatile user tail | Shared policy chat/agents | Timestamps/UUIDs in prefix; nondeterministic JSON |
| **Tool round-trip** | tool_use → run tool → tool_result → continue | Agents ([tool-calling.md](../05-agents/tool-calling.md)) | Dropping history; ignoring `stop_reason=tool_use` |
| **Batch offline** | Upload with `custom_id` → poll → map by id | Evals, backfills, nightly jobs | Assuming result order; needing sub-second latency |
| **Error / backoff** | 429/5xx/529 → retry-after → exp backoff + jitter | All production traffic | Retrying 400/401; retry storms without TPM accounting |

## A worked example

Employee chat on [the governed enterprise platform](../index.md#the-running-example), turn 4 (token counts illustrative):

| Piece | Tokens | Cache role |
|---|---|---|
| Tool definitions | 1 200 | Stable prefix |
| Gateway system policy | 2 000 | Stable prefix |
| Turns 1–3 + prior tool results | 3 500 | Often stable within session if untouched |
| New user message + new chunks | 800 | Volatile tail |
| **Input total** | **7 500** | |
| Output answer | 250 | Billed at output rates |

=== "Cold request (no cache)"

    At illustrative rates of $3/M input and $15/M output: input $0.0225 + output $0.00375 ≈ **$0.026**. Prefill does the full 7.5k.

=== "Warm cache on 6.7k prefix"

    Anthropic-style: write once at 1.25× on 6.7k, later reads at 0.1×. Steady-state input ≈ `6700×0.1 + 800×1` token-equivalents vs 7500 full-price. TTFT drops because prefill of the prefix is skipped. At fleet scale this is the dominant input cost lever.

=== "What breaks it"

    Someone adds `request_id` and `iso_timestamp` to the system policy for "traceability." Cache reads go to zero; every turn pays cold-path input. Traces belong in **your** logs and headers, not in cached prompt bytes. The stream still looks fine (`text_delta` → `end_turn`) — only `cache_read` is always 0.

## Production concerns

**Timeouts and streaming.** Long generations can run minutes; default HTTP timeouts kill them. Stream for large expected output; set timeouts deliberately; retries multiply wall-clock. See [latency.md](../07-production/latency.md) and [reliability.md](../07-production/reliability.md).

**Errors and rate limits.** Do not retry 400 (malformed / context overflow), 401/403, or 404. Do backoff on 429 (honor `retry-after`) and 500/529 (jittered retry; consider fallback). Many production failures are capacity limits, not bad prompts. Limits are multi-dimensional — RPM *and* input/output TPM — so one large request can burn a minute of budget. High-throughput systems need client-side token accounting and load-shedding. Know what your SDK auto-retries before stacking another layer, or you create retry storms during outages.

**Abstraction and cost.** Field names, streaming shapes, tool formats, and cache semantics differ. Wrap providers behind your own interface (or a gateway) so fallback is a config change. Log `usage` with route tags; alert on tokens-per-request drift and cache hit-rate drops. Cached-vs-uncached and batch-vs-live move the bill more than swapping mid-tier models. See [cost.md](../07-production/cost.md) and [observability.md](../07-production/observability.md). Pin model snapshot IDs; re-run evals before adopting a new alias. See [choosing-models.md](../08-model-landscape/choosing-models.md).

## Common drill-downs

**Why resend the whole conversation every turn?**
The default API is stateless. The model conditions only on tokens in this request's window, so per-turn cost grows with history unless you cache prefixes and compact history.

**How does streaming matter beyond chat UX?**
Perceived latency (first tokens in under a second), reliability (long generations exceed HTTP timeouts unless streamed), and pipelining (TTS or progressive UI can start early). Mid-stream errors still need explicit handling.

**How do you design cost controls for a chat product?**
Cache the system prompt and stable history; compact history past a threshold; cap `max_tokens` per route; route cheap intents to small models; batch offline jobs; per-user token budgets; usage logging with anomaly alerts.

## Test yourself

??? question "Cache read tokens are zero for hours even though the system prompt string 'looks the same' in logs. List three silent invalidators."

    (1) Dynamic values in the prefix — timestamps, request ids, user ids. (2) **Non-deterministic serialization** — JSON key order, floating tool list order. (3) Tool schema or model id changes. Also: under minimum prefix length; TTL expiry. Diff the *exact bytes* on the wire.

??? question "Why can a 529 appear as an SSE event with HTTP 200 at the start of the stream?"

    Streaming opens a long-lived 200 while generating. Mid-stream overload is delivered as an **in-stream error event**, not a failed status at open. Clients that only check the initial status hang or mishandle partial text.

??? question "You need to classify 2 million tickets by Monday; interactive latency does not matter. Sync API or batch? What else do you decide?"

    **Batch** for 50% off and higher throughput: `custom_id` mapping, completion monitoring, per-item retries. Cache shared instruction prefixes; cap `max_tokens`; store raw results for audit. Keep a small sync path for priority tickets if needed.

??? question "Mobile client calls OpenAI directly with a shipped API key 'for speed.' What do you force instead, and why is 'speed' a false trade?"

    Force a **backend/gateway**: keys, quotas, audit, and prompt policy server-side. The mobile hop is rarely the bottleneck versus TTFT; leaked keys are existential. Perceived speed comes from streaming and caching, not secrets in the app.

??? question "Turn 1 costs $0.01; turn 15 costs $0.12 for similar answers. No images. Diagnose."

    Classic **history growth**: each turn resends prior messages and tool payloads. Plot input tokens vs turn index. Fix with compaction, tool-result pruning, max history tokens, and stable cached prefixes.

## Go deeper

- [Anthropic: Streaming Messages](https://platform.claude.com/docs/en/build-with-claude/streaming) — SSE event taxonomy, tool-use and in-stream errors.
- [Anthropic: Prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) — automatic/explicit breakpoints, TTLs, multipliers, invalidation.
- [OpenAI: Prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching) — automatic caching, minimums, retention, explicit breakpoints.
- [OpenAI: Batch API](https://developers.openai.com/api/docs/guides/batch) — 50% discount, 24h window, `custom_id` mapping.
- [Anthropic: Batch processing](https://platform.claude.com/docs/en/build-with-claude/batch-processing) — Message Batches limits and result ordering.
- [Intro to LLMs — Andrej Karpathy](https://www.youtube.com/watch?v=zjkBMFhNj_g) — mental model for API design choices.

## Where this connects

- [Cost](../07-production/cost.md) — token accounting, caching, batch, and routing as bill design.
- [Latency](../07-production/latency.md) — TTFT, streaming UX, and prefill vs decode.
- [Reliability](../07-production/reliability.md) — retries, timeouts, fallbacks, circuit breakers around these endpoints.
- [Design an LLM Gateway](../10-system-design/design-llm-gateway.md) — governed multi-model access, quotas, and audit on top of the same API shape.
