# Tokens & Context Windows

> Tokenization, context windows, token counting, pricing mechanics, long-context behavior (lost-in-the-middle).

!!! info "Prerequisites"

    - [How LLMs Work](how-llms-work.md) — generation is next-token prediction over integer IDs; this page is what those IDs are and how many fit in one request.

## The intuition

Think of the model as a postal system that only ships **numbered parcels**, never loose letters. Before anything reaches the transformer, your string is cut into parcels called **tokens** — common words often one parcel, rare words several, punctuation and spaces part of the packing rules. The model never opens a parcel to count letters inside. It only sees parcel IDs.

The **context window** is the size of the truck: every system instruction, past turn, tool schema, retrieved document, image, and the answer still being written must fit in one load. A bigger truck helps, but it is not free warehouse space. Longer loads cost more, leave later (prefill), and the driver remembers the start and the end of the manifest better than the middle — the famous lost-in-the-middle effect.

Once packing and truck size click, pricing, rate limits, agent memory, and "why still RAG with a 1M window?" stop being separate mysteries. They are all consequences of *tokens as the unit of work* and *one finite window per request*.

!!! tip "Key insight"

    Tokens are the unit of **cost, latency, and memory** for LLMs. If you cannot count them with the *target* model's tokenizer, you cannot budget a feature, design an agent loop, or explain a 10× bill. Character counts and "word counts × 1.3" are prototypes only.

## Why it exists

Without an explicit tokenization and context model, applied systems hit the same walls:

1. **Open vocabulary without a fixed input alphabet.** Characters are too long; whole words explode the vocabulary and fail on typos, code, and new names. Subword tokens (BPE and cousins) are the compromise: fixed vocab, any Unicode representable, no hard OOV crash.
2. **Finite compute per request.** Attention and KV cache grow with sequence length. Providers publish a hard max — the context window — because serving cost and memory are real.
3. **Billing needs a meter.** "Per request" ignores that a 200-token call and a 200k-token call are not the same job. Tokens are the meter for input, output, and cache discounts.
4. **Product quality depends on what is in the window.** Stuffing everything "because it fits" still fails on lost-in-the-middle, latency, and cost. Curation (RAG, summarization, pruning) exists because *relevance density* beats raw capacity.

Alternatives lose. **Character-level models** make sequences enormous. **Word-level vocabularies** break on morphologically rich languages and identifiers. **Unlimited context** is not free at serving time — memory and prefill dominate. **Ignoring tokenization** produces silent cost bugs (non-English and code tokenizing 2–4× worse) and naive "letter counting" product promises the model cannot keep.

On [the governed enterprise platform](../index.md#the-running-example), token accounting is how the gateway enforces per-team budgets, how retrieval packs chunks without blowing the window, and why temporary document uploads need TTL cleanup — every page competes for the same budget as the system prompt and tool results.

## The core idea

Models don't see characters or words — they see **tokens**, integer IDs from a fixed vocabulary produced by a tokenizer trained separately from the model. Modern tokenizers use **byte-pair encoding (BPE)**: start from raw bytes, repeatedly merge the most frequent adjacent pair into a new vocabulary entry, stop at a target vocab size (~50k for GPT-2's BPE, ~100k–200k for current models). Common words become one token; rare words split into subwords; any byte sequence is representable, so there's no out-of-vocabulary failure.

Practical rules of thumb: ~4 characters or ~0.75 words per token for English prose. Code, non-English languages, and unusual formatting tokenize less efficiently — some scripts cost 2–4x more tokens per unit of meaning, which directly multiplies cost and eats context. Token counts are **tokenizer-specific**: the same text yields different counts on different providers and even across model generations from one provider (Anthropic's newer tokenizer produces ~30% more tokens than its predecessor for identical text — never reuse counts across models).

The **context window** is the maximum tokens the model can attend over in one request — system prompt + conversation history + tool definitions + tool results + documents + the generated output, all in one budget. Frontier models in 2026 offer 200k–1M token windows with separate, smaller output caps (typically 64k–128k). But a big window isn't free real estate: cost scales linearly with input tokens, latency grows with prefill length, and retrieval quality degrades as context fills — the **lost-in-the-middle** effect (Liu et al., 2023) showed models recall facts placed at the beginning or end of a long context far better than facts in the middle. Long-context degradation in general is now called "context rot," and it's why context *curation* (RAG, summarization, pruning) still matters even when everything technically fits.

## How it actually works

From raw text to a billable request:

```mermaid
flowchart TD
    TEXT["raw text<br/>prompt · docs · tools"] --> BPE["BPE encode<br/>merge rules"]
    BPE --> IDS["token IDs"]
    IDS --> WIN{"fits in<br/>context window?"}
    WIN -->|"yes"| PACK["pack request<br/>system · history · docs · output budget"]
    WIN -->|"no"| ERR["400 / reject<br/>or truncate policy"]
    PACK --> PREFILL["prefill cost<br/>~ linear in input"]
    PACK --> BILL["usage meters<br/>input · output · cache"]
    PACK --> POS["position in window<br/>edges vs middle"]
    POS --> ROT["lost-in-the-middle<br/>context rot risk"]
    BILL --> COST["$ and TPM limits"]

    classDef primary fill:#4C5BD4,stroke:#3644B0,color:#ffffff,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px
    class BPE,PACK,PREFILL primary
    class TEXT,IDS,WIN,BILL,POS,COST support
    class ERR,ROT danger
```

**BPE training and encoding.** Training: count adjacent symbol pairs in a corpus, merge the most frequent pair into a new token, repeat for N merges. Encoding applies the learned merge rules in order. GPT-4-class tokenizers operate on bytes (so emoji and any Unicode work) with regex pre-splitting so merges don't cross word/category boundaries. `encode()` and `decode()` are exact inverses — lossless.

**Why LLMs fail at spelling and arithmetic.** "strawberry" may be 1–2 tokens; the model never observes its letters, so counting "r"s is inference from training data, not inspection. Numbers split inconsistently ("2023" one token, "2039" maybe two), which breaks digit-place reasoning. These are tokenizer artifacts, not intelligence gaps — models write code to count characters precisely because the tokenizer hides them.

!!! tip "Key insight: the model cannot see letters"

    Any product promise that depends on character indices, exact spelling bees, or digit-by-digit arithmetic on raw numerals is fighting the tokenizer. Prefer tools (code execution, calculators) or explicit digit-spaced formats when correctness matters.

**Counting tokens.**

| Need | Tool |
|---|---|
| OpenAI models, offline | [`tiktoken`](https://github.com/openai/tiktoken) — official BPE library, `encoding_for_model()` |
| Anthropic models | `POST /v1/messages/count_tokens` — free endpoint, accepts full request shape (system, tools, images, PDFs) |
| Any usage after the fact | `usage` field on every API response: `input_tokens`, `output_tokens`, cache fields |

Do not use tiktoken to estimate for non-OpenAI models — cross-tokenizer error runs 15–30%.

**Pricing mechanics.** Billed per token, input and output priced separately; output is typically ~5x input (it costs a sequential forward pass per token). Representative mid-2026 magnitudes: frontier-tier ~$3–15 per million input tokens / ~$15–75 per million output; small-tier ~$0.5–1 / $2–5. Two standing discounts change the math more than model choice: cached input at ~10% of base input price, and batch processing at 50% off everything (see [llm-apis.md](llm-apis.md)). Cost per request = `(uncached_input x in_rate) + (cached_input x 0.1 x in_rate) + (output x out_rate)` — in agent loops the re-sent conversation history dominates, which is why caching and history pruning are the top cost levers.

**Everything counts toward the window.** Tool schemas (hundreds to thousands of tokens each), images (a high-res image can be 1.5k–5k tokens), thinking/reasoning tokens, and tool results all consume budget. Exceeding the window on input returns a 400; hitting it mid-generation stops with a truncation stop reason.

!!! warning "Common misconception"

    "We have a 1M-token window, so RAG is obsolete." Capacity ≠ quality. Cost, prefill latency, lost-in-the-middle / context rot, and multi-fact reasoning all still favor sending the *right* few thousand tokens. Long windows and RAG are complements: bigger windows let you retrieve more generously ([rag-pipeline.md](../04-rag/rag-pipeline.md)).

## The flows

| Flow | Sequence | When it applies | What breaks it |
|---|---|---|---|
| **Request packing** | Assemble system + tools + history + user + docs → count tokens → reserve output headroom → send | Every API call | Under-counting (wrong tokenizer); forgetting tools/images; no headroom for output |
| **Overflow handling** | Count ≥ window → reject 400 *or* client-side truncate/summarize before send | Long chat, bulk doc paste | Silent truncation of critical instructions; dropping the user question while keeping old tool dumps |
| **Agent context curation** | Sliding window → compact/summarize → prune tool results → externalize memory and re-retrieve | Multi-turn agents and long sessions | Summaries that erase constraints; pruning the one tool result still needed; cache-busting churn in the stable prefix |
| **Cost metering** | Log `usage` per route → attribute cache hits → alert on superlinear history growth | Production billing and FinOps | Estimating from characters; ignoring output premium; not noticing cache_read = 0 |

These flows turn "context window" from a model-card number into an operational control plane.

## A worked example

On [the governed enterprise platform](../index.md#the-running-example), an employee uploads a 40-page policy PDF to a temporary session store and asks:

> *"What is the pre-approval threshold for international travel?"*

Illustrative packing (not a measured production trace):

| Component | Approx. tokens | Notes |
|---|---|---|
| System prompt + safety + tool policy | 2 500 | Stable; should cache across turns |
| Tool schemas (retrieve_docs, calc, ticket) | 1 800 | Counts fully even if unused this turn |
| Retrieved / uploaded policy chunks (top 8) | 6 400 | ~800 tokens each after chunking |
| Conversation so far (3 turns) | 1 200 | Grows every turn if unpruned |
| User question | 20 | Volatile tail — good for cache design |
| **Input subtotal** | **~11 920** | |
| Reserved for output / reasoning | 1 000 | Leave headroom under window |
| **Budget used** | **~13k** | Fine on a 200k window; still not free |

Positioning: system instructions at the start, strongest policy chunks toward the **edges** of the document block (or ranked so best evidence is not buried mid-pack), question at the end. A buried threshold sentence in the middle of 6k tokens of policy prose is exactly where Liu et al.'s U-shaped accuracy curve hurts.

Cost sketch at frontier-ish rates (~$3 / M input, ~$15 / M output), single turn, no cache: input ≈ $0.036, output 200 tokens ≈ $0.003. With a warm cache on the 2.5k system prefix at ~0.1×, savings are small this turn but dominate when thousands of users share the same gateway system prompt all day. An agent that re-sends growing history for 20 turns without pruning pays roughly for turns `1 + 2 + … + 20` of repeated prefixes — superlinear cumulative tokens.

!!! warning "What each omission looks like in production"

    - **Wrong tokenizer for estimates** → "we budgeted 4k tokens" ships as 6k on Anthropic; TPM limits and cost alerts fire in week one.
    - **No output headroom** → input fits; generation hits max and truncates mid-JSON or mid-citation.
    - **Stuff entire PDF "because 1M fits"** → multi-second TTFT, higher bill, threshold fact lost mid-context; RAG over ~5–10k curated tokens would have been cheaper and more accurate.
    - **Tool results never pruned** → after ten tool calls the window is 80% stale JSON; the model attends poorly and cost spirals ([cost.md](../07-production/cost.md)).
    - **Critical rule only in the middle of a long user paste** → model ignores it; move operator rules to the system prompt and delimit untrusted data.

## Common drill-downs

**Why do token counts differ from word counts?**
BPE splits text into subword units by corpus frequency, not linguistic words. "tokenization" might be 2–3 tokens; frequent words are 1; whitespace and casing variants tokenize differently (" hello" ≠ "hello"). English prose averages ~0.75 words/token; code and non-Latin scripts are worse.

**Why can't GPT count the letters in 'strawberry'?**
It never sees letters — the word arrives as one or two token IDs. Character-level facts must be memorized from training data rather than read off the input. Same root cause as weak digit arithmetic.

**What counts against the context window?**
Everything in the request and response: system prompt, all messages, tool definitions, tool results, images/documents, reasoning tokens, and the output being generated. Output also has its own separate max cap.

**You have a 1M-token window. Why still use RAG?**
Cost (1M input tokens per request, every request), latency (prefill scales with length), and accuracy (lost-in-the-middle / context rot — recall over huge contexts is unreliable for multi-fact tasks). Retrieval sends the relevant 5k tokens instead. Long windows and RAG are complements: bigger windows let you retrieve more generously.

**What is lost-in-the-middle?**
Liu et al. 2023: on multi-document QA, accuracy is U-shaped in the position of the relevant document — highest at the start and end of context, lowest in the middle. Practical rule: order retrieved chunks so the strongest evidence sits at the edges.

**How do you manage context in a long-running agent?**
Prune or clear old tool results first, compact/summarize old turns when approaching a threshold, keep the system prompt stable (for cache hits), and move durable state into external memory (files/DB) retrieved on demand. Measure with per-request `usage`.

**How would you estimate the monthly cost of an LLM feature?**
requests/day x (avg input tokens x input rate + avg output tokens x output rate), then apply cache hit rate to the repeated prefix (~90% discount on hits) and batch discount for offline portions. Instrument `usage` from day one; estimates from character counts are off by 25%+.

**Same prompt, two models — different token counts. Why?**
Different tokenizers: different vocabularies and merge rules. Even one provider changes tokenizers between generations. Always count with the target model's tokenizer/endpoint.

## Production concerns

- **Long context degrades before it overflows.** Needle-in-a-haystack scores near 100% are marketing; multi-fact reasoning over long contexts degrades much earlier, worst for mid-context information. Place critical instructions at the start (system prompt) and the current question at the end; put retrieved documents in between and rank the best ones toward the edges.
- **Latency scales with prompt length.** TTFT is prefill-bound. Stuffing 500k tokens "because it fits" can mean tens of seconds before the first output token. RAG over a curated subset usually beats full-context stuffing on latency, cost, and accuracy simultaneously. See [latency.md](../07-production/latency.md).
- **Context management strategies for agents/chat**, in escalation order: (1) sliding window — drop oldest turns; (2) summarization/compaction — replace old turns with a model-written summary (providers now offer this server-side); (3) pruning stale tool results — usually the bulkiest, least-referenced content; (4) externalize state — write notes to files/memory and retrieve on demand instead of carrying everything in-window. Agent-oriented framing: [agent-foundations.md](../05-agents/agent-foundations.md).
- **Token-based rate limits.** Providers enforce tokens-per-minute quotas separately from requests-per-minute; one long-context request can consume a whole minute's TPM. Count before sending in high-throughput pipelines. See [reliability.md](../07-production/reliability.md).
- **Budget monitoring.** Alert on `input_tokens` per request in agent loops — a loop that re-appends growing history shows superlinear cumulative token growth (turn N re-sends turns 1..N-1) and is the classic silent cost bug. See [cost.md](../07-production/cost.md) and [observability.md](../07-production/observability.md).

## Test yourself

??? question "Your finance dashboard estimates cost with `len(prompt)/4` for both OpenAI and Anthropic. What goes wrong, and what do you replace it with?"

    Cross-tokenizer error is large (often 15–30%+), and Anthropic's tokenizer generations have shifted counts materially (~30% more tokens than a predecessor for the same text in the documented case). Character/4 is a rough English-prose heuristic, not a billing API. Replace estimates with `tiktoken` / `encoding_for_model` for OpenAI-family models, the provider count endpoint for Anthropic (full request shape including tools and images), and always reconcile against response `usage`. Build budgets and rate limiters on those counts, not on characters.

??? question "An agent is 'only' at 40% of a 200k window but the bill grew 8× over a week of similar user traffic. Name two token-pathologies that fit."

    (1) **Superlinear history**: each turn resends all prior turns and tool payloads; cumulative tokens grow like O(n²) across a session even if a single request is "only" 80k. (2) **Cache collapse**: a timestamp, UUID, or reordered tool list in the stable prefix drops cache hit rate to zero, so every request pays full input rates on a multi-kilotoken system prompt. Secondary suspects: images left in history, verbose tool JSON never pruned, reasoning tokens enabled globally. Inspect `usage` split into input / output / cache_read before blaming the model price tier.

??? question "You must place (a) system safety rules, (b) eight retrieved chunks, (c) the user question. How do you order them for lost-in-the-middle, and why still not dump 200 chunks?"

    Put (a) at the start (high authority, cache-stable), (c) at the end (recency bias / strong attention), and (b) in between with the strongest evidence toward the edges of the document block rather than a random middle burial. Still avoid dumping 200 chunks: cost and prefill grow linearly, multi-fact reasoning degrades with context rot, and rank-blurred evidence confuses the model. Prefer retrieve → rerank → pack top few with citations.

??? question "A PM wants a feature: 'highlight the 3rd character of every customer name the model outputs.' Why is this a red flag?"

    The model operates on tokens, not characters. Names may be one or many tokens; character indices are not first-class in the forward pass. The model can only approximate from training patterns, which is unreliable. Implement highlighting in deterministic application code on the decoded string, or use a tool/code path — do not ask next-token prediction to be a string library.

??? question "Needle-in-a-haystack is ~100% on the model card. Your multi-document policy QA still fails mid-packet. Are you contradicting the card?"

    Not necessarily. Needle tests often probe single-fact recall under favorable placement. Multi-fact reasoning, conflicting clauses, and mid-context evidence are harder and degrade earlier — "context rot." Treat needle scores as a weak lower bound on long-context skill, not a license to stuff the window. Measure your actual task with position-ablated evals.

## Go deeper

- [Let's build the GPT Tokenizer — Andrej Karpathy](https://www.youtube.com/watch?v=zduSFxRajkE) — builds BPE from scratch; also a tour of every weird LLM behavior traceable to tokenization.
- [Lost in the Middle: How Language Models Use Long Contexts (Liu et al., 2023)](https://arxiv.org/abs/2307.03172) — the U-shaped position-accuracy result.
- [tiktoken (OpenAI)](https://github.com/openai/tiktoken) — reference BPE implementation; the README's educational notes are worth reading.
- [Anthropic docs: Context windows](https://platform.claude.com/docs/en/build-with-claude/context-windows) — what counts toward the window, overflow behavior, context rot, compaction.
- [Anthropic docs: Token counting](https://platform.claude.com/docs/en/build-with-claude/token-counting) — the free count endpoint and cross-tokenizer caveats.
- [Effective context engineering for AI agents — Anthropic Engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) — context as a finite resource; curation strategies for agents.

## Where this connects

- [How LLMs Work](how-llms-work.md) — why prefill cost tracks input tokens and decode cost tracks output tokens.
- [LLM APIs](llm-apis.md) — `usage` fields, prompt caching discounts, and batch pricing that make token accounting real money.
- [The RAG Pipeline](../04-rag/rag-pipeline.md) — the main production strategy for putting the *right* tokens in the window instead of all tokens.
- [Cost](../07-production/cost.md) — token accounting, caching, and history growth as the primary bill drivers.
