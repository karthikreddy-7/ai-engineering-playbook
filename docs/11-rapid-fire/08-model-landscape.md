# Rapid Fire: Model Landscape

> Question → 3-line answer, flashcard style.

!!! info "Prerequisites"

    [Model Landscape](../08-model-landscape/index.md) — work through the full section first. This deck strengthens recall
    of material you already understand; it will quietly fail you on material you don't.

## How to use this deck

Cover the answer. Read only the question. **Say your answer out loud, in full sentences**, as if
explaining it to someone who hasn't read the page. Then uncover and compare — not "did I know
it?" but *did I say it as cleanly as that?*

Recognising an answer feels almost identical to being able to produce one, and the two come apart
the moment you have to actually explain something. Anything you couldn't say fluently is a signal
to reread its full page, one click away below.

## Choosing a model

**How do you choose a model for a feature?**
Define the task and build a small eval set first, then pick the cheapest/fastest model that passes it — checking capability, price, latency tier, context length, modality, and hosting constraints in that order. Start with a frontier model to prove the feature works, then route down.

**Sketch the mid-2026 hosted landscape.**
Three tiers per provider: frontier (Claude Opus 4.8 ~$5/$25 per 1M in/out, GPT-5.6-sol $5/$30, Gemini 3.1 Pro ~$2/$12), mid (Claude Sonnet ~$3/$15, GPT-5.6-terra $2.50/$15, Gemini 3.5 Flash $1.50/$9), small/fast (Claude Haiku 4.5 $1/$5, GPT-5.6-luna $1/$6, Flash-Lite ~$0.13/$0.75). Frontier context is now ~1M tokens standard.

**What is a reasoning model, and what does it cost you?**
A model that spends extra "thinking" tokens at inference before answering — large gains on math, code, planning, multi-step agents. The thinking is billed as output tokens and adds seconds-to-minutes of latency; 2026 APIs expose it as adaptive thinking with an effort dial rather than fixed budgets.

**When is reasoning-mode worth paying for?**
Multi-step problems where wrong answers are expensive: complex code changes, planning, analysis, agent orchestration. Skip it for extraction, classification, formatting, and simple chat — a small non-thinking model is faster, cheaper, and just as accurate there.

**Why do leaderboards mislead?**
Benchmark contamination (test data in training sets), arena-vote bias toward confident, verbose, well-formatted answers, and saturated benchmarks that no longer discriminate. None measures *your* task — a private eval on your own data is the only ranking that matters.

## Self-hosting

**When does self-hosting beat the API?**
Only with sustained high utilization (a rented GPU idles at the same price), hard data-residency/privacy constraints, latency control needs, or heavy fine-tune deployment. Break-even math: steady token volume × API price vs GPU-hours + ops engineering; spiky or low traffic almost always favors the API.

**Ollama vs vLLM?**
Ollama: llama.cpp-based, GGUF quantized models, one command, CPU/consumer-GPU friendly — for local dev and single-user use. vLLM: a production inference server (continuous batching, PagedAttention, OpenAI-compatible endpoint) for high-throughput multi-user GPU serving. Prototype on Ollama, serve on vLLM.

**What is continuous batching?**
Requests join and leave the GPU batch at token granularity instead of waiting for the whole batch to finish — no head-of-line blocking behind the longest generation. It's the single biggest throughput win in modern serving.

**What is PagedAttention?**
vLLM's virtual-memory trick for the KV cache: store it in fixed-size pages allocated on demand rather than contiguous max-length buffers, cutting fragmentation to near zero. More concurrent sequences fit per GPU — the vLLM paper reported up to ~24× throughput over naive HF serving.

**What does quantization buy at inference?**
Weights compressed to 8- or 4-bit (AWQ/GPTQ/FP8/GGUF Q4): ~2–4× less VRAM and faster memory-bound decode, with small quality loss at 8-bit and modest, task-dependent loss at 4-bit. It's how a 70B model fits a single 48GB GPU; always eval the quantized model, not the paper claims.

**Who leads open-weights in mid-2026?**
Qwen3.x (widest family, Apache-2.0, strong coder variants), DeepSeek V4/R-series (price-performance floor), GLM-5.x (top open coding/agentic benchmarks), Kimi K2 (agentic), Llama 4 (long context, biggest Western ecosystem, but a restrictive custom license). Check licenses before commercial use.

## Adapting models

**RAG vs fine-tuning — the one-line rule?**
RAG injects *knowledge* (updatable, citable, access-controlled facts); fine-tuning teaches *behavior* (format, style, domain vocabulary, tool patterns). They compose — but for "make the model know our docs," the answer is RAG.

**Why is fine-tuning the wrong tool for facts?**
Baked-in knowledge goes stale the day sources change (retraining to update), can't be filtered per user, can't cite, and the model still hallucinates confidently in fine-tuned style. Weight updates store tendencies far more reliably than retrievable facts.

**What is LoRA?**
Parameter-efficient fine-tuning: freeze the base model, train small low-rank adapter matrices (typically <1% of parameters) added into attention layers. Fine-tunes on a fraction of the compute, produces megabyte-scale artifacts, and lets one base serve many swappable per-task/per-tenant adapters.

**What is QLoRA?**
LoRA on top of a 4-bit-quantized (NF4) frozen base: the memory-heavy weights sit in 4-bit while adapters train in higher precision. It brought fine-tuning of 33–70B models onto a single 24–48GB GPU at near full-fine-tune quality.

**When is fine-tuning actually justified?**
When prompting plateaus on a *behavioral* target: rigid output formats at scale, brand voice, narrow classification where a fine-tuned small model beats a prompted large one on cost/latency, or distilling a frontier model's outputs into a cheap model you host. Requires eval data first; it's never step one.

**What is distillation?**
Training a small model on a large model's outputs (and sometimes logits) for your task distribution — capturing much of the quality at a fraction of serving cost. The standard route to a cheap specialized production model; check provider ToS on using outputs for training competitors.

_Full treatment: **[Model Landscape](../08-model-landscape/index.md)** — the mechanisms behind every answer above._
