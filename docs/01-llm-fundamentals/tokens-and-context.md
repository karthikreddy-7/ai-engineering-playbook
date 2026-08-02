# Tokens & Context Windows

> Tokenization, context windows, token counting, pricing mechanics, long-context behavior (lost-in-the-middle).

!!! info "Prerequisites"

    - [How LLMs Work](how-llms-work.md) — generation is next-token prediction over integer IDs; this page is what those IDs are and how many fit in one request.

## The intuition

Think of the model as a postal system that only ships **numbered parcels**, never loose letters. Before anything reaches the transformer, your string is cut into parcels called **tokens** — common words often one parcel, rare words several. The model never opens a parcel to count letters inside. It only sees parcel IDs.

The **context window** is the size of the truck: system instructions, past turns, tool schemas, retrieved documents, images, and the answer still being written must fit in one load. A bigger truck helps, but longer loads cost more, leave later (prefill), and the driver remembers the start and end of the manifest better than the middle — **lost-in-the-middle**.

Once packing and truck size click, pricing, rate limits, agent memory, and "why still RAG with a 1M window?" stop being separate mysteries — all consequences of *tokens as the unit of work* and *one finite window per request*.

!!! tip "Key insight"

    Tokens are the unit of **cost, latency, and memory**. If you cannot count them with the *target* model's tokenizer, you cannot budget a feature or explain a 10× bill. Character counts are prototypes only.

## Why it exists

Models need an open vocabulary without a fixed character alphabet. Whole-word lists explode and break on typos, code, and new names; character sequences are far too long. Subword tokens (BPE and cousins) are the compromise: fixed vocab, any Unicode representable, no hard OOV crash.

Serving needs a hard cap: attention and the KV cache grow with sequence length, so providers publish a **context window**. Billing needs a meter — a 200-token call and a 200k-token call are not the same job. Quality depends on *what* is in the window, not only whether it fits: stuffing everything still fails on lost-in-the-middle, prefill latency, and cost. Curation (RAG, summarization, pruning) exists because **relevance density** beats raw capacity. Ignoring tokenization produces silent cost bugs — non-English and code often tokenize 2–4× worse than English prose.

On [the governed enterprise platform](../index.md#the-running-example), token accounting is how the gateway enforces per-team budgets and how retrieval packs chunks without blowing the window — every page competes for the same budget as the system prompt and tool results.

## The core idea

Models do not see characters or words. They see **tokens**: integer IDs from a fixed vocabulary produced by a **tokenizer** trained separately from the model. Modern tokenizers use **byte-pair encoding (BPE)** — start from raw bytes, repeatedly merge the most frequent adjacent pair, stop at a target vocab size (~50k–200k). Common words become one token; rare words split into subwords; any byte sequence is representable.

Rough English-prose guide: ~4 characters or ~0.75 words per token. Code, non-English text, and odd formatting are worse — some scripts cost 2–4× more tokens per unit of meaning. Counts are **tokenizer-specific**: the same text differs across providers and even across generations from one provider (Anthropic's newer tokenizer yields roughly ~30% more tokens than its predecessor). Never reuse counts across models.

The **context window** is the maximum tokens the model can attend over in one request — system prompt, history, tools, tool results, documents, and the generated output, all in one budget. Frontier models offer large windows (hundreds of thousands to ~1M tokens) with a separate, smaller output cap. Capacity is not free: cost scales with input, latency grows with prefill, and quality degrades as the window fills.

**Lost-in-the-middle** (Liu et al., 2023): on multi-document QA, accuracy is U-shaped in the position of the relevant document — highest at the start and end, lowest in the middle. Broader degradation as input grows is **context rot** (Chroma, 2025): even when needle-in-a-haystack scores look fine, multi-fact and semantic recall get less reliable. That is why **context engineering** — the smallest high-signal token set for the next step — still matters when everything technically fits.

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

    classDef primary fill:#C9CFF5,stroke:#3644B0,color:#22242E,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px
    class BPE,PACK,PREFILL primary
    class TEXT,IDS,WIN,BILL,POS,COST support
    class ERR,ROT danger
```

**Encoding details.** GPT-class BPE works on bytes (any Unicode, including emoji) with regex pre-splitting so merges do not cross word boundaries. `encode()` / `decode()` are lossless inverses. "strawberry" may be one or two tokens — the model never sees its letters, so counting "r"s is memorized pattern, not inspection. Numbers split inconsistently ("2023" one token, "2039" maybe two), which breaks digit-place reasoning.

!!! tip "Key insight: the model cannot see letters"

    Product promises that depend on character indices, spelling bees, or digit-by-digit arithmetic fight the tokenizer. Handle those in application code or a code-execution tool.

**Counting.** Always use the *target* model's tools:

| Need | Tool |
|---|---|
| OpenAI models, offline | [`tiktoken`](https://github.com/openai/tiktoken) — `encoding_for_model()` |
| Anthropic models | `POST /v1/messages/count_tokens` — free; full request shape (system, tools, images, PDFs) |
| After the fact | `usage` on the response: input, output, cache fields |

Do not estimate non-OpenAI models with tiktoken — cross-tokenizer error often runs 15–30%.

**Pricing and window occupancy.** Input and output are priced separately; output usually costs several times input (each output token is a sequential forward pass). Cached input and batch APIs dominate real savings ([LLM APIs](llm-apis.md)). In agent loops, re-sent history is the main cost driver. Tool schemas, images (often thousands of tokens), thinking/reasoning tokens where kept, and tool results all share the window. Overlong input → 400-class reject. Hitting the limit mid-generation → truncation stop reason (recent Anthropic: often `model_context_window_exceeded`). Rates rot monthly — treat dollar figures as illustrative.

!!! warning "Common misconception"

    "We have a 1M-token window, so RAG is obsolete." Capacity ≠ quality. Cost, prefill latency, and context rot still favor the *right* few thousand tokens. Long windows and RAG are complements ([The RAG Pipeline](../04-rag/rag-pipeline.md)).

## The flows

| Flow | Sequence | When it applies | What breaks it |
|---|---|---|---|
| **Request packing** | Assemble system + tools + history + user + docs → count → reserve output headroom → send | Every API call | Wrong tokenizer; forgetting tools/images; no output headroom |
| **Overflow handling** | Count ≥ window → reject *or* truncate/summarize client-side | Long chat, bulk paste | Silent drop of instructions; keeping stale tool dumps |
| **Agent context curation** | Sliding window → compact → prune tool results → externalize memory | Multi-turn agents | Summaries that erase constraints; cache-busting the stable prefix |
| **Cost metering** | Log `usage` per route → attribute cache hits → alert on history growth | FinOps | Character estimates; cache_read stuck at 0 |

## A worked example

On [the governed enterprise platform](../index.md#the-running-example), an employee uploads a 40-page policy PDF and asks: *"What is the pre-approval threshold for international travel?"*

Illustrative packing (not a measured production trace):

| Component | Approx. tokens | Notes |
|---|---|---|
| System prompt + safety + tool policy | 2 500 | Stable; should cache |
| Tool schemas (3 tools) | 1 800 | Counts even if unused this turn |
| Retrieved policy chunks (top 8) | 6 400 | ~800 each after chunking |
| Conversation so far (3 turns) | 1 200 | Grows if unpruned |
| User question | 20 | Volatile tail |
| **Input subtotal** | **~11 920** | |
| Reserved for output / reasoning | 1 000 | Headroom under window |
| **Budget used** | **~13k** | Fine on 200k; still not free |

Order: system at the start, strongest evidence toward the **edges** of the document block, question at the end. A threshold buried mid-6k tokens is where the U-shaped curve hurts.

Cost sketch at illustrative rates (~$3 / M input, ~$15 / M output), single turn, no cache: input ≈ $0.036, output 200 tokens ≈ $0.003. An agent that re-sends growing history for 20 turns pays roughly for turns `1 + 2 + … + 20` of repeated prefixes — superlinear cumulative tokens.

!!! warning "What each omission looks like in production"

    - **Wrong tokenizer** → "budgeted 4k" ships as 6k; TPM and cost alerts fire in week one.
    - **No output headroom** → generation truncates mid-JSON or mid-citation.
    - **Stuff entire PDF "because 1M fits"** → multi-second TTFT, higher bill, fact lost mid-context.
    - **Tool results never pruned** → window fills with stale JSON; cost spirals ([cost.md](../07-production/cost.md)).
    - **Critical rule only mid-paste** → model ignores it; put operator rules in the system prompt.

## Production concerns

Long context degrades before it overflows. Needle-in-a-haystack near 100% is a weak lower bound; multi-fact reasoning and mid-context evidence fail earlier. Put critical instructions first, the current question last, and rank retrieved chunks so the best evidence sits at the edges of the document block. Measure your real task with position-ablated evals.

**TTFT** is prefill-bound — stuffing hundreds of thousands of tokens can mean multi-second waits before the first token. Curated retrieval usually beats full-context stuffing on latency, cost, and accuracy together ([latency.md](../07-production/latency.md)). For agents, escalate: sliding window → summarization/compaction (often server-side) → prune stale tool results → externalize state and re-retrieve. Keep system prompt and tool list **byte-stable** for cache hits ([agent-foundations.md](../05-agents/agent-foundations.md)). Providers enforce **tokens-per-minute (TPM)** separately from RPM; one long request can burn a full minute's quota. Alert on `input_tokens` in agent loops — re-appending history yields superlinear cumulative growth ([cost.md](../07-production/cost.md), [observability.md](../07-production/observability.md)).

## Common drill-downs

**Why do token counts differ from word counts?**
BPE splits by corpus frequency, not linguistic words. Frequent words are one token; rare words and odd casing split further (" hello" ≠ "hello"). English averages ~0.75 words/token; code and non-Latin scripts are worse.

**Lost-in-the-middle vs context rot?**
Lost-in-the-middle is the U-shaped *position* bias. Context rot is broader: reliability falls as *length* grows, even on simple tasks once distractors and semantic matching enter. Edge-ordering helps the first; shorter, denser context helps both.

**Same prompt, two models — different counts?**
Different tokenizers (vocab + merge rules). Recount with the target model every time.

## Test yourself

??? question "Your finance dashboard estimates cost with `len(prompt)/4` for both OpenAI and Anthropic. What goes wrong, and what do you replace it with?"

    Cross-tokenizer error is large (often 15–30%+); Anthropic tokenizer generations have shifted counts (~30% more tokens than a predecessor). Character/4 is a rough English heuristic, not a billing API. Use `tiktoken` for OpenAI-family models, the provider count endpoint for Anthropic, and reconcile against response `usage`.

??? question "An agent is 'only' at 40% of a 200k window but the bill grew 8× over a week of similar traffic. Name two token-pathologies that fit."

    (1) **Superlinear history**: each turn resends prior turns and tool payloads; cumulative tokens grow like O(n²). (2) **Cache collapse**: a timestamp, UUID, or reordered tool list in the stable prefix zeros cache hits, so every request pays full input rates. Inspect `usage` (input / output / cache_read) before blaming the price tier.

??? question "You must place (a) system safety rules, (b) eight retrieved chunks, (c) the user question. How do you order them, and why still not dump 200 chunks?"

    Put (a) at the start, (c) at the end, and (b) in between with strongest evidence toward the edges of the document block. Avoid 200 chunks: cost and prefill grow linearly, multi-fact reasoning degrades with context rot. Prefer retrieve → rerank → pack top few.

??? question "A PM wants: 'highlight the 3rd character of every customer name the model outputs.' Why is this a red flag?"

    The model operates on tokens, not characters. Character indices are not first-class in the forward pass. Implement highlighting in deterministic application code on the decoded string.

??? question "Needle-in-a-haystack is ~100% on the model card. Your multi-document policy QA still fails mid-packet. Are you contradicting the card?"

    Not necessarily. Needle tests often probe single-fact recall under favorable placement. Multi-fact and mid-context evidence degrade earlier — context rot. Treat needle scores as a weak lower bound, not a license to stuff the window.

## Go deeper

- [Let's build the GPT Tokenizer — Andrej Karpathy](https://www.youtube.com/watch?v=zduSFxRajkE) — BPE from scratch; tokenizer-rooted LLM quirks.
- [Lost in the Middle (Liu et al., 2023)](https://arxiv.org/abs/2307.03172) — U-shaped position-accuracy result.
- [Context Rot (Chroma, 2025)](https://www.trychroma.com/research/context-rot) — performance degrades with input length.
- [tiktoken (OpenAI)](https://github.com/openai/tiktoken) — reference BPE library.
- [Anthropic: Context windows](https://platform.claude.com/docs/en/build-with-claude/context-windows) — what counts, overflow, compaction.
- [Anthropic: Token counting](https://platform.claude.com/docs/en/build-with-claude/token-counting) — free count endpoint; tokenizer-generation caveats.
- [Effective context engineering for AI agents — Anthropic](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) — context as a finite attention budget.

## Where this connects

- [How LLMs Work](how-llms-work.md) — why prefill tracks input tokens and decode tracks output tokens.
- [LLM APIs](llm-apis.md) — `usage`, prompt caching, and batch pricing that turn token counts into money.
- [The RAG Pipeline](../04-rag/rag-pipeline.md) — putting the *right* tokens in the window instead of all of them.
- [Cost](../07-production/cost.md) — token accounting, caching, and history growth as primary bill drivers.
