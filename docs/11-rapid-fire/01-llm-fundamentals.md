# Rapid Fire: LLM Fundamentals

> Question → 3-line answer, flashcard style.

!!! info "Prerequisites"

    [LLM Fundamentals](../01-llm-fundamentals/index.md) — work through the full section first. This deck strengthens recall
    of material you already understand; it will quietly fail you on material you don't.

## How to use this deck

Cover the answer. Read only the question. **Say your answer out loud, in full sentences**, as if
explaining it to someone who hasn't read the page. Then uncover and compare — not "did I know
it?" but *did I say it as cleanly as that?*

Recognising an answer feels almost identical to being able to produce one, and the two come apart
the moment you have to actually explain something. Anything you couldn't say fluently is a signal
to reread its full page, one click away below.

## Core mechanics

**How does an LLM generate text?**
Autoregressively: it computes a probability distribution over the next token given all previous tokens, samples one, appends it, and repeats until a stop token or `max_tokens`. Everything the model does — reasoning, code, JSON — emerges from that single repeated operation.

**What does attention actually do?**
Each token computes relevance scores (query·key dot products) against every other token, then takes a weighted sum of their value vectors — pulling in context from anywhere in the sequence. Multi-head attention runs this in parallel subspaces; cost grows O(n²) with sequence length.

**What is the KV cache and why does it matter?**
Keys and values for already-processed tokens are stored so each new token attends against cached tensors instead of recomputing the whole prefix. It makes per-token generation cost linear instead of quadratic, but eats GPU memory proportional to context length — the central constraint in LLM serving.

**What's the difference between prefill and decode?**
Prefill processes the entire prompt in parallel (compute-bound; determines time-to-first-token). Decode emits one token at a time (memory-bandwidth-bound; determines tokens/sec). Serving stacks optimize the two phases separately.

**Base model vs instruct/chat model?**
A base model is a raw next-token predictor — it continues text, it doesn't follow instructions. Instruct models add supervised fine-tuning plus preference training (RLHF/DPO) so they follow instructions, converse, and refuse. Every hosted chat API serves an instruct model.

## Tokens and context

**What is a token?**
A subword unit produced by BPE-style tokenization — roughly 4 characters or 0.75 English words on average. Code and non-English text tokenize less efficiently, and all pricing, context limits, and latency scale in tokens, not characters.

**Why do LLMs fail at "count the r's in strawberry"?**
The model sees token IDs, not characters — "strawberry" may be one to three tokens, so character-level structure isn't directly represented. The same root cause underlies spelling, rhyming, and digit-manipulation weaknesses.

**What is the context window, and what happens near its limit?**
The maximum tokens (input + output) the model attends over — 200K to 1M on 2026 frontier models. Effective quality degrades before the hard limit: "lost in the middle" means recall is strongest for content at the start and end of the context, weakest in the middle.

## Sampling and determinism

**What does temperature do?**
It divides the logits before softmax: T<1 sharpens the distribution toward the top token, T>1 flattens it, T=0 approximates greedy argmax. Use ~0 for extraction and classification, 0.7–1.0 for creative or varied output.

**Why is temperature 0 not fully deterministic?**
Floating-point addition is non-associative and GPU kernel scheduling varies with batch size and parallelism, so logits differ microscopically between runs; MoE models add batch-dependent expert routing. Near-tied top tokens then flip. (Some 2026 models — e.g. recent Claude Opus — removed sampling params entirely.)

**Top-p vs top-k?**
Top-k samples from the k highest-probability tokens (fixed-size pool). Top-p (nucleus) samples from the smallest set whose cumulative probability ≥ p, so the pool adapts to the model's confidence. Tune temperature or top-p, not both at once.

## Prompting and structured output

**Zero-shot vs few-shot prompting?**
Zero-shot gives instructions only; few-shot adds input→output examples in the prompt, exploiting in-context learning. Examples are the strongest lever for output format, tone, and edge-case behavior — usually beating longer instructions.

**What is chain-of-thought, and do you still need to prompt for it?**
Having the model emit intermediate reasoning before the answer, which measurably improves multi-step accuracy. Reasoning models (2025+) do this natively with internal thinking tokens, so explicit "think step by step" now mainly matters on non-reasoning models.

**System prompt vs user message — what's the real difference?**
The system prompt is the operator channel: models are trained to give it higher authority and resist user-content override. Keep it byte-stable (it heads the prompt-cache prefix) and put per-request data in user turns.

**JSON mode vs structured outputs vs function calling?**
JSON mode guarantees only syntactically valid JSON — any shape. Structured outputs constrain generation to your JSON Schema, guaranteeing the shape. Function calling has the model emit a named tool call with schema-typed arguments — use it when the model should decide to invoke your code, not just format an answer.

**How is structured output enforced under the hood?**
Constrained decoding: the schema is compiled into a grammar/finite-state machine, and at each step tokens that would violate it are masked out of the distribution. The model literally cannot sample an invalid continuation.

## APIs, streaming, caching

**How does streaming work at the protocol level?**
Server-Sent Events: one long-lived HTTP response with `Content-Type: text/event-stream`, tokens pushed as `data:` events the moment they're generated. It cuts perceived latency to time-to-first-token; total generation time is unchanged.

**What is prompt caching and its one rule?**
Providers cache the processed (KV) state of a prompt prefix; a byte-identical repeat skips prefill (Anthropic: ~0.1× price on reads, 1.25× writes; OpenAI: automatic ~50% off cached input ≥1024 tokens). It's exact prefix matching — one changed byte early (a timestamp, a reordered key) invalidates everything after it.

## Hallucination

**Why do LLMs hallucinate?**
Training optimizes for the most plausible continuation, not verified fact — there is no truth lookup, and a fluent guess scored better than abstention during training. Worst on rare entities, citations, numbers, and post-cutoff events.

**Can hallucination be eliminated?**
No — plausibility-maximizing generation can always produce unsupported claims. You reduce it: ground with RAG and require citations, run faithfulness evals, instruct explicit "I don't know" abstention, keep temperature low, and put human review on high-stakes paths.

_Full treatment: **[LLM Fundamentals](../01-llm-fundamentals/index.md)** — the mechanisms behind every answer above._
