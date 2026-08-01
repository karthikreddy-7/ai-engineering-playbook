# How LLMs Work

> Transformer and attention at survival depth; next-token prediction — enough to understand what the model is and isn't when you build on top of it.

!!! info "Prerequisites"

    - None — this is a starting point. If you already know tokens, still read [Tokens & Context Windows](tokens-and-context.md) next: the model never sees characters, and that fact explains several failure modes that look like "intelligence gaps."

## The intuition

Imagine a very skilled autocomplete that has read a large fraction of the public internet. You type a few words; it proposes the single most likely next word; you accept it; it proposes the next; and so on. That loop — predict, sample, append, repeat — is *all* generation is. Chat, tool calling, and multi-step reasoning are not separate engines. They are sequences shaped so that "what comes next" is the answer, the tool call, or the intermediate step you wanted.

The surprising part is what the autocomplete is made of. Every token becomes a vector. Those vectors pass through dozens to over a hundred identical layers. In each layer, every token can look at every earlier token and *selectively pull* information from them — that is attention — then each token is transformed alone by a small network that holds much of the stored knowledge. After the last layer, the model scores every word in its vocabulary and picks one. No database lookup. No search. No internal "I know this fact" flag. Just a probability distribution over the next token, over and over.

Once you hold that picture, later pages stop feeling like magic. Hallucination is plausible next tokens when truth is thin. Sampling is how you pick from the distribution. Structured output is how you constrain which tokens are even legal. Caching is how you avoid redoing the expensive first pass over a repeated prefix.

!!! tip "Key insight"

    An LLM has no separate "reasoner" and no separate "memory." It is one next-token loop. Everything that looks like planning, tool use, or knowledge is either (a) patterns compressed into the weights during training or (b) text you put in the context window for this request. That is why context engineering and retrieval matter as much as model choice.

## Why it exists

Before transformers, the practical options for sequence models were worse for the scale modern systems need:

1. **RNNs and LSTMs** processed tokens one by one. Training could not fully parallelize across the sequence, so wall-clock training on web-scale data was brutal. Long-range dependencies had to squeeze through a fixed-size hidden state — easy to lose.
2. **Hand-built NLP pipelines** (parsers, entity extractors, rules) were interpretable but brittle. Every new domain meant new features and new failure modes. They could not absorb "write a coherent paragraph in the style of a support agent" as a single learned skill.
3. **Retrieval-only systems** answer from documents but do not compose, paraphrase, plan tool use, or follow open-ended instructions. You still need a generative front end for product UX.
4. **Fine-tuned task models per use case** work for narrow classification, but a firm cannot train a separate model for every internal workflow. One general next-token model, steered by prompts and tools, is operationally cheaper.

The transformer won because attention gives every position direct access to every earlier position *and* trains in parallel across the sequence. Pretraining on next-token prediction over trillions of tokens compresses language and world statistics into weights. Post-training turns a document-completer into something that follows roles, tools, and safety norms. The applied engineer does not re-derive this from scratch — but without this picture, API knobs (max tokens, caching, temperature) and product failures (hallucination, cutoff, slow decode) stay mysterious.

In [the governed enterprise platform](../index.md#the-running-example), this architecture is why a single managed model service can power chat, retrieval-augmented answers, and tool-using agents: one generation loop, many shapes of context.

## The core idea

An LLM is a next-token predictor. It takes a sequence of tokens and outputs a probability distribution over its vocabulary (~50k–200k tokens) for what comes next. One token is sampled, appended, and the process repeats — that loop is all "generation" is. Everything else (chat, tool calling, reasoning) is built by shaping what sequences the model has learned to continue.

The architecture is the transformer. Input tokens are mapped to embedding vectors, then flow through a stack of identical layers (dozens to over a hundred in frontier models). Each layer has two parts: a **self-attention** block, where every token's representation is updated by selectively pulling in information from previous tokens, and an **MLP (feed-forward)** block, where each token is transformed independently — roughly where stored "knowledge" lives. Attention is the piece that made transformers win: unlike RNNs, every token can look at every other token directly, in parallel, so training scales across GPUs.

Training has two phases. **Pretraining**: predict the next token across trillions of tokens of internet-scale text — this builds a compressed model of language and world knowledge. **Post-training**: supervised fine-tuning on instruction/response examples, then preference optimization (RLHF/DPO-family) and increasingly RL on verifiable tasks — this turns a document-completer into an assistant. The base model after pretraining doesn't answer questions; it continues text. Post-training is what makes "Answer:" come next.

At inference there are two phases with very different costs: **prefill** (the whole prompt is processed in one parallel pass) and **decode** (tokens generated one at a time, each requiring a full forward pass). Decode is sequential because token *N+1* depends on token *N* — that's the autoregressive constraint, and it's why output tokens dominate latency and price.

## How it actually works

Generation is a loop. The diagram below is the mechanism, not a product architecture:

```mermaid
flowchart TD
    PROMPT["prompt text"] --> TOK["tokenize<br/>IDs from vocabulary"]
    TOK --> EMB["token embeddings<br/>+ position"]
    EMB --> PREFILL["prefill<br/>one parallel pass"]
    PREFILL --> KV[("KV cache<br/>per layer")]
    PREFILL --> LOGITS["logits over<br/>vocabulary"]
    LOGITS --> SAMPLE["sample or argmax<br/>one token"]
    SAMPLE --> APPEND["append token<br/>to sequence"]
    APPEND --> DECODE["decode step<br/>Q for new token only"]
    DECODE --> KV
    DECODE --> LOGITS
    APPEND --> STOP{"stop token<br/>or max length?"}
    STOP -->|"no"| DECODE
    STOP -->|"yes"| OUT["final text"]
    FAIL["no truth check<br/>always a next token"] -.->|"plausible ≠ true"| SAMPLE

    classDef primary fill:#C9CFF5,stroke:#3644B0,color:#22242E,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px
    class PREFILL,DECODE,SAMPLE,APPEND primary
    class PROMPT,TOK,EMB,LOGITS,STOP,OUT support
    class KV store
    class FAIL danger
```

**Attention mechanics (QKV).** For each token, the layer computes three vectors via learned projections: a **query** ("what am I looking for?"), a **key** ("what do I contain?"), and a **value** ("what do I pass along if attended to?"). The attention score between token *i* and earlier token *j* is the dot product `q_i · k_j`, scaled by `1/√d_k`, then softmaxed over all *j ≤ i* into weights that sum to 1. The output for token *i* is the weighted sum of the values. Causal masking zeroes out future positions so the model can't cheat during training. **Multi-head** attention runs this 16–128 times in parallel with smaller projections; different heads specialize (syntax, coreference, induction — copying patterns seen earlier in context).

**The rest of the layer.** Attention output feeds an MLP that expands each token's vector ~4x and projects back. Residual connections add each block's output to its input (the "residual stream"), and layer norms keep activations stable — both are what make 100+ layer stacks trainable. Position information comes from positional encodings; modern models use RoPE (rotary embeddings), which rotate Q/K vectors by position and extrapolate better to long contexts.

**From vectors to tokens.** The final layer's output is multiplied by an unembedding matrix producing one **logit** per vocabulary entry; softmax converts logits to probabilities; a decoding strategy (greedy, temperature, top-p — see [sampling-and-determinism.md](sampling-and-determinism.md)) picks the token.

!!! tip "Key insight: prefill vs decode is the latency story"

    Prefill is one big parallel pass over the prompt — compute-bound. Decode is one full forward pass *per output token* — memory-bandwidth-bound, sequential, and usually what users feel as "slow." A 100k-token prompt with a 200-token answer is TTFT-dominated; a short prompt with a 2k-token essay is decode-dominated. Different problems, different fixes ([latency.md](../07-production/latency.md)).

**KV cache.** Naively, generating token 1000 would recompute attention for all 999 prior tokens. Instead, each token's K and V vectors are computed once and cached per layer per head. Each decode step then computes Q only for the new token and attends against cached K/V. Consequences:

- Decode cost per token is roughly constant, but KV cache memory grows linearly with context length — for large models it can run to gigabytes per long-context request, which is why context length is expensive to serve.
- Prefill is compute-bound (big parallel matmuls); decode is memory-bandwidth-bound (streaming weights + KV cache for one token of work). This asymmetry drives all serving economics.
- Provider "prompt caching" is persisting the KV cache for a shared prefix across requests — that's why cached input is ~10x cheaper (see [llm-apis.md](llm-apis.md)).

**Why sequential decoding can't just be parallelized.** Token *N+1*'s distribution is conditioned on the sampled token *N* — you cannot compute step *N+1* before *N* resolves. Speculative decoding works around this: a small draft model proposes several tokens, the large model verifies them in one parallel pass, keeping the accepted prefix. That accelerates decode without changing output distribution.

!!! warning "Common misconception"

    "The model looks up facts in a knowledge base inside the weights." There is no database and no lookup. Parametric knowledge is statistical regularities compressed into matrices — frozen at the training cutoff. That is why [RAG](../04-rag/rag-pipeline.md) and tools exist, and why [hallucination](hallucination.md) is structural rather than a glitch.

**Cross-links on first contact with neighboring topics.** Tokenization and context budgets live in [tokens-and-context.md](tokens-and-context.md). How one token is chosen from logits lives in [sampling-and-determinism.md](sampling-and-determinism.md). The HTTPS request shape that wraps this loop is [llm-apis.md](llm-apis.md).

## The flows

| Flow | Sequence | When it applies | What breaks it |
|---|---|---|---|
| **Prefill-then-decode (standard generation)** | Tokenize → embed → prefill all prompt tokens → write KV cache → sample token 1 → decode steps until stop | Every chat completion and agent step | Context overflow on input (400); mid-generation stop on max tokens; empty/ill-formed prompts |
| **Cached-prefix generation** | Identical stable prefix hits stored KV → skip most prefill → decode only the new suffix | Multi-turn chat, agent loops, shared system prompts | Any byte change in the prefix (timestamp, reordered tools) → full prefill again; see [llm-apis.md](llm-apis.md) |
| **Speculative decode** | Draft model proposes k tokens → large model verifies in one pass → accept longest matching prefix → continue | High-throughput serving where decode is the bottleneck | Draft quality too low (many rejections); setup only available on stacks that implement it |
| **Base vs instruct path (training, not request-time)** | Pretrain next-token → SFT on instructions → preference/RL post-training → serve chat model | Explains product behavior (follows roles, tools, refusals) | Expecting a base model to follow chat format; expecting post-training to refresh world knowledge past cutoff |

For product work, the first two flows dominate day-to-day design. The last flow is the reason a "chat model" is not the same object as a raw pretrained checkpoint.

## A worked example

Trace one request through [the governed enterprise platform](../index.md#the-running-example). An employee types into the internal assistant:

> *"Summarize our Q3 travel policy in three bullets."*

Assume a ~2 000-token system prompt (role, safety, tool policy), a short user message (~20 tokens), and no retrieval for this turn — pure parametric + prompt behavior. Illustrative scale only.

| Stage | What happens | Illustrative numbers |
|---|---|---|
| 1. Tokenize | Text → integer IDs with the model's BPE tokenizer | ~2 020 input tokens total |
| 2. Embed | Each ID → dense vector; RoPE encodes position | Hidden size thousands of dims; not exposed by the API |
| 3. Prefill | One parallel pass through all layers; build K/V for every prompt token | Dominates **time-to-first-token**; scales with prompt length |
| 4. First logits | Unembedding → ~100k–200k raw scores; softmax → distribution | Model may put mass on "Here", "Sure", "1.", policy jargon, etc. |
| 5. Sample | Serving stack applies temperature/top-p (or reasoning model defaults) → one token | Token 1 appends; KV cache already holds the prompt |
| 6. Decode loop | For each next token: compute Q for new position, attend to cached K/V, sample | ~80–150 output tokens for three bullets → that many sequential passes |
| 7. Stop | End-of-turn / stop token or max_tokens | Client streams deltas as they arrive ([llm-apis.md](llm-apis.md)) |

Wall-clock intuition: TTFT might be a few hundred milliseconds to a couple of seconds depending on load and prompt size; the rest of the latency is decode at whatever tokens-per-second the host provides. Output tokens are billed ~5× input and cost sequential compute — so "answer in three bullets" is both a UX choice and a cost control.

Now break stages on purpose — this is what production incidents look like:

!!! warning "What each omission or misunderstanding looks like in production"

    - **No understanding of prefill vs decode** → team buys a "faster model" for a 200k-token stuffed prompt and wonders why first token still takes tens of seconds. The bottleneck was prefill length, not decode TPS.
    - **No KV-cache / caching design** → every agent turn re-prefills a 10k-token system prompt + tools; cost and TTFT climb linearly with traffic that could have been ~90% cache hits.
    - **Treating the model as a database** → answer invents a policy clause that was never in training data or the prompt. Without retrieval, the objective still emits *a* fluent summary ([hallucination.md](hallucination.md)).
    - **Ignoring autoregression** → product assumes "generate the whole answer in parallel." Speculative decoding can help, but you cannot free-run future tokens without conditioning on past samples.
    - **Using a base model in chat** → completions continue the user's sentence instead of answering; post-training never taught the role hierarchy.

## Common drill-downs

These are the questions a careful engineer asks one level down — the same depth you need when a design review challenges the basics.

**Explain how an LLM generates text.**
Tokenize the prompt, run one forward pass through the transformer to get a probability distribution over the vocabulary, sample one token, append, repeat until a stop token or max length. Prefill processes the prompt in parallel; decode is one token per pass.

**What problem does attention solve?**
Direct access between any two positions in the sequence. RNNs squeezed history through a fixed-size hidden state, losing long-range information and forcing sequential training. Attention gives content-based lookup over the whole context and is fully parallelizable in training.

**What are Q, K, and V?**
Learned per-token projections. Query = what this token is looking for; key = what each token advertises; value = what gets passed along. Score = scaled dot product of query with each key, softmaxed into weights; output = weighted sum of values. Multi-head runs many of these in parallel.

**What is the KV cache and why does it matter?**
Cached key/value vectors for every processed token, per layer. It makes decode O(context) per token instead of O(context²) total recomputation, but its memory grows linearly with context — it's the binding constraint on long-context serving and the mechanism behind prompt caching discounts.

**Why is generation slow relative to reading the prompt?**
Prefill is one parallel pass over all prompt tokens (compute-bound). Decode requires a full sequential forward pass per output token (memory-bandwidth-bound). 1000 output tokens = 1000 dependent passes.

**Base model vs instruct/chat model?**
Base model = pretrained next-token predictor; completes documents, won't reliably follow instructions. Instruct model = same weights further trained on instruction data + preference optimization; follows the chat format. The chat "roles" are just special tokens the post-trained model learned to respect.

**Where does the model's knowledge live?**
Distributed across the weights, mostly in MLP layers — pretraining compresses statistical regularities of the corpus. There's no database and no lookup; that's why parametric knowledge is frozen at the training cutoff and why RAG exists.

**Do application engineers need to know backprop?**
Application engineers consume models; you should know training happens by gradient descent on next-token cross-entropy loss, and the pretraining/post-training split, because it explains behavior (hallucination, cutoff, instruction-following). Implementing training is the model provider's job.

## Production concerns

- **Latency splits into TTFT and TPS.** Time-to-first-token ≈ prefill time, scales with prompt length; tokens-per-second ≈ decode throughput, roughly constant per model. A 100k-token prompt with a 200-token answer is TTFT-dominated; mitigate with prompt caching and shorter contexts, not a faster model. Full treatment: [latency.md](../07-production/latency.md).
- **Output tokens are the expensive axis.** Priced ~5x input across providers, and each one costs a sequential forward pass. Constraining output length (schemas, "answer in one line") is a real latency/cost lever. Full treatment: [cost.md](../07-production/cost.md).
- **Batching.** Servers batch many requests per forward pass to amortize weight-loading; continuous batching (requests join/leave mid-flight) is standard in vLLM-class servers. Batch composition varies per request — one root cause of nondeterminism at temperature 0 (see [sampling-and-determinism.md](sampling-and-determinism.md)).
- **Memory math for self-hosting.** Weights: params x bytes (a 70B model at FP16 = ~140 GB; ~35 GB at 4-bit). Plus KV cache per concurrent request. Quantization (INT8/FP8/4-bit) trades small quality loss for large memory/throughput gains. Full treatment: [open-source-self-hosting.md](../08-model-landscape/open-source-self-hosting.md).
- **Failure modes downstream of the objective.** The model always emits a plausible next token — it has no built-in "I don't know" state (see [hallucination.md](hallucination.md)), and it can't count characters or do reliable arithmetic on digits because it sees tokens, not characters (see [tokens-and-context.md](tokens-and-context.md)).
- **Reliability under load.** Retries, timeouts, and fallbacks sit at the API layer, but their correct settings depend on prefill/decode economics — a timeout that works for short answers fails for long generations without streaming ([reliability.md](../07-production/reliability.md)).

## Test yourself

??? question "A feature has a 50k-token system prompt and usually returns 30 tokens. Users complain that the UI 'spins' for a long time with no text, then the answer appears almost at once. Prefill or decode — and what would you change first?"

    The empty-wait then quick finish pattern is classic **TTFT / prefill** dominance: the model is chewing through 50k tokens before the first output token, then 30 decode steps finish quickly. Raising "model speed" alone may not help if the host is already decode-fast. First levers: shrink or modularize the system prompt, enable **prompt caching** so the stable prefix is not fully prefilled every time, stream so the UI can show the first tokens immediately, and move rarely used instructions out of the hot path. Measure TTFT vs total latency separately before optimizing the wrong phase.

??? question "Why can the same model answer a factual question correctly on Monday and invent a confident wrong answer on Tuesday when nothing in your prompt changed?"

    The objective always produces *a* distribution over next tokens; it does not consult a truth table. Sampling (even at low temperature), batch-dependent numerics, and slight backend variance can change which fluent path is taken when several continuations are near-tied. More importantly, if the fact is not strongly determined by context, the model is free to emit a high-plausibility fabrication. Ground the fact in retrieved text, require citations, or allow abstention — do not expect weight-internal consistency across days. See [hallucination.md](hallucination.md) and [sampling-and-determinism.md](sampling-and-determinism.md).

??? question "Self-hosting a 70B model at FP16: roughly how much memory for weights alone, and what else grows with concurrent long-context users?"

    Weights alone: 70B × 2 bytes ≈ **140 GB** at FP16 (about **35 GB** at 4-bit). Concurrent users add **KV cache** that grows linearly with context length × layers × heads × concurrent sequences. A handful of 100k-context sessions can dominate memory beyond the weights. That is why long context is expensive to serve and why quantization and careful max-context caps are operational decisions, not just model-card footnotes.

??? question "A product manager asks: 'Can we parallelize generation so the answer finishes in one forward pass like prefill?' What do you say?"

    Not for standard autoregressive decoding: token *N+1* is conditioned on the *sampled* token *N*, so steps are sequential by definition. Prefill can be parallel because the entire prompt is known up front. Workarounds include speculative decoding (draft then verify in parallel) and non-autoregressive research models, but hosted chat APIs you build on are overwhelmingly autoregressive. Design UX and timeouts around streaming sequential tokens, not one-shot full answers.

??? question "Where would you look first if 'the model isn't following instructions' after switching from a chat model to a base model endpoint?"

    Base models complete text; they were not post-trained to obey system/user roles. Instruction-following is largely a **post-training** property (SFT + preference optimization), not something you recover with a clever user message alone. Switch back to an instruct/chat checkpoint, or accept that you need fine-tuning/post-training for that behavior. Separately, if you stayed on a chat model, check prompt structure, tool schemas, and whether a newer model version made old "CRITICAL: you MUST…" scaffolding harmful.

## Go deeper

- [Intro to Large Language Models — Andrej Karpathy](https://www.youtube.com/watch?v=zjkBMFhNj_g) — the canonical 1-hour survival-depth overview: training, finetuning, LLM-as-OS, security.
- [But what is a GPT? Visual intro to transformers — 3Blue1Brown](https://www.youtube.com/watch?v=yMQPQuz5WpA) — best visual intuition for embeddings and the transformer stack.
- [Attention in transformers, step-by-step — 3Blue1Brown](https://www.youtube.com/watch?v=eMlx5fFNoYc) — the clearest QKV walkthrough available.
- [Let's build GPT: from scratch, in code, spelled out — Andrej Karpathy](https://www.youtube.com/watch?v=kCc8FmEb1nY) — 2 hours implementing a working transformer (nanoGPT); one level deeper than interviews need, permanently clarifying.
- [The Illustrated Transformer — Jay Alammar](https://jalammar.github.io/illustrated-transformer/) — the classic diagram-driven written explanation; cited in Stanford/MIT courses.
- [Attention Is All You Need (Vaswani et al., 2017)](https://arxiv.org/abs/1706.03762) — the original transformer paper; skim for the architecture diagram and scaled dot-product attention.

## Where this connects

- [Tokens & Context Windows](tokens-and-context.md) — the model only ever sees token IDs; context is a hard budget that includes tools, images, and output.
- [Sampling & Determinism](sampling-and-determinism.md) — how one token is chosen from logits, and why temperature 0 is still not a correctness guarantee.
- [Hallucination](hallucination.md) — structural consequence of next-token prediction without a truth check; mitigation is layered engineering, not a single prompt line.
- [LLM APIs](llm-apis.md) — the stateless request/response envelope around prefill, decode, streaming, and KV-cache-backed prompt caching.
