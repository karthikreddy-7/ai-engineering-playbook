# Open Source & Self-Hosting

> Ollama, Hugging Face, vLLM at survival depth; the self-host vs API tradeoff (cost / privacy / latency).

## The interview answer

Self-hosting is a fixed-cost-vs-marginal-cost decision plus a set of non-cost constraints. An API bills per token with zero ops; a GPU bills per hour whether you use it or not. A single H100 rents for roughly $2–4/hour (~$1.5–3K/month sustained) and serves an open-weight model at high throughput with vLLM — so break-even is purely a function of volume and which API you're comparing against. Against frontier APIs ($3–10 per million input tokens), sustained tens of millions of tokens per month starts to justify a GPU. Against budget open-weight APIs serving the *same* models (DeepSeek, Together, DeepInfra at ~$0.15–0.50/MTok), break-even runs into billions of tokens — self-hosting almost never wins on cost alone there. The honest default: APIs win for the large majority of production workloads.

So the real reasons to self-host are usually not cost: **data residency and privacy** (prompts never leave your VPC — sometimes a hard legal requirement), **latency control** (no shared-tenancy variance, model co-located with your data), **customization** (custom fine-tunes, LoRA adapters, constrained decoding, exotic sampling), and **independence** (no rate limits, no deprecations, no provider outage taking you down). The price is ops burden: GPU capacity planning, serving-stack upgrades, model updates, monitoring, and being your own on-call.

Stack in one line: Ollama for laptop/dev, vLLM for production GPU serving, Hugging Face as the model source and fine-tuning ecosystem.

## How it actually works

### The serving stack

- **Ollama** (dev/local) — one-command model runner (`ollama run gemma4`) built on llama.cpp; pulls quantized GGUF weights, exposes a REST API, runs on CPU or consumer GPUs across macOS/Linux/Windows. Optimized for single-user simplicity: little concurrency, no continuous batching, minimal metrics. Use it to prototype and to sanity-check that an open model can do the task at all.
- **vLLM** (production) — high-throughput inference server (Apache-2.0, out of UC Berkeley) supporting 200+ Hugging Face architectures, tensor parallelism across GPUs, quantized inference (FP8/INT4), speculative decoding, and an OpenAI-compatible API so app code doesn't change. Its two core mechanisms:
  - **Continuous batching**: new requests are inserted into the running GPU batch the moment a token slot frees up, instead of waiting for a fixed batch to drain — keeping the GPU saturated under concurrent load.
  - **PagedAttention**: manages the KV cache like OS virtual memory — fixed-size blocks instead of contiguous per-request allocations — cutting KV-cache memory waste from 60–80% (naive allocation) to under ~4%, which directly translates into more concurrent sequences per GPU.
  - The measured consequence: at a single user, Ollama and vLLM land in the same throughput band; at ~64 concurrent users, vLLM delivers roughly 8–9x the aggregate tokens/sec. That's the whole "dev vs prod" argument in one number.
- **Hugging Face** — the distribution and tooling layer: the Hub hosts weights (hundreds of thousands of models, with quantized variants), `transformers` loads them, `peft` handles LoRA adapters, and TGI is HF's own production server (vLLM-comparable role). "Where do you get the model and its fine-tune tooling" — the answer is Hugging Face.

### Quantization for inference

Quantization stores weights at lower precision to shrink memory and boost throughput, at a small quality cost.

- Rule of thumb for memory: FP16 ≈ 2 bytes/param (a 70B model needs ~140GB — multiple GPUs), INT8 ≈ 1 byte, 4-bit ≈ 0.5 bytes (~35GB — a single high-memory GPU). This is why 4-bit is the default for local inference.
- **GGUF** is the quantized single-file format used by llama.cpp/Ollama, with quality tiers (e.g. Q4_K_M, Q8_0) trading size against fidelity; designed for CPU+GPU mixed inference.
- Server-side (vLLM): FP8 and INT4/AWQ/GPTQ checkpoints for GPU-native quantized serving.
- Quality: 8-bit is near-lossless; modern 4-bit schemes typically lose a few points on hard benchmarks — acceptable for most product tasks, but eval it; degradation concentrates in math/code/long-context.

### Open-weight landscape (July 2026 — verify before quoting)

The open-weight frontier is now dominated by MoE (mixture-of-experts) models from Chinese labs, most under genuinely permissive licenses:

| Model family | Org / license | Niche |
|---|---|---|
| GLM-5.2 | Zhipu (MIT) | Strongest overall open model (~62% SWE-bench Pro class) |
| DeepSeek V4 | DeepSeek (MIT) | Reasoning; cheapest capable API (~$0.14/$0.28 per MTok) |
| Kimi K2.6 / K3 | Moonshot | Coding agents |
| Qwen 3.5 / 3.6 | Alibaba (Apache 2.0) | Best all-round local family — full size range, multilingual |
| Llama 4 (Maverick) | Meta (Llama license) | General chat; license has usage terms — read it |
| gpt-oss | OpenAI | OpenAI's open-weight line |
| Gemma 4 | Google | Laptop/edge tier |

The gap to proprietary frontier has narrowed to months, not years — but "open-weight quality X" is only relevant if X clears *your* eval bar at the size you can afford to serve.

## Production concerns

- **Utilization is the whole cost story.** A GPU at 10% utilization costs 10x per token what the calculator promised. Bursty traffic favors APIs; steady sustained load favors owned capacity. Autoscaling GPU inference is hard — cold model loads take minutes.
- **Total cost is more than the GPU-hour**: engineer time for the serving stack, monitoring, upgrades (vLLM releases move fast), redundancy (N+1 GPUs for failover), and eval infrastructure for every model/quantization change. A realistic TCO comparison prices your MLOps time.
- **Latency profile**: self-hosting removes provider queueing variance and network hops, and lets you tune for TTFT vs throughput (batch size, max concurrent sequences, chunked prefill). But one hot request behind a saturated batch still queues — capacity planning replaces rate limits.
- **Failure modes**: OOM from KV-cache growth under long contexts (cap `max_model_len`, watch memory headroom), throughput collapse from a few very-long-context requests dominating the batch, silent quality regressions after quantization or engine upgrades (re-run evals), and GPU hardware faults (ECC errors, thermal throttling).
- **Privacy/residency is often the deciding constraint**: healthcare/finance/government workloads where prompts can't leave the boundary make the cost math irrelevant — self-host (or a VPC-deployed provider offering) is the only option.
- **Hybrid is the common end-state**: self-hosted small model for high-volume/low-stakes routes (classification, extraction, PII scrubbing), API frontier model for hard reasoning — the router (see choosing-models.md) spans both.

## Questions they ask

**Q: When would you self-host instead of using an API?**
Hard privacy/residency requirements, sustained high volume against frontier-API pricing, need for custom fine-tunes or decoding control, or independence from provider limits. Not for cost at low volume — below tens of millions of tokens/month the API wins, and against budget open-weight APIs it almost always wins.

**Q: Walk me through the break-even math.**
GPU: ~$2–4/hr rented ≈ $1.5–3K/month sustained per H100. Compare monthly token volume × API price vs GPU cost ÷ realistic utilization. Against a $3/MTok API, ~50M+ tokens/month starts to be interesting; against a $0.20/MTok open-weight API, break-even is in the billions. Then add MLOps headcount to the self-host side.

**Q: What is continuous batching and why does it matter?**
Requests join and leave the GPU batch at token granularity instead of waiting for a fixed batch to finish — keeping the GPU saturated under concurrency. It's the main reason vLLM sustains ~8–9x Ollama's aggregate throughput at high concurrency while being no faster for a single user.

**Q: Explain PagedAttention in one minute.**
The KV cache (per-token attention state) is the GPU-memory bottleneck in serving. Naive engines allocate contiguous max-length buffers per request, wasting 60–80% of memory. PagedAttention allocates the cache in fixed-size blocks with an indirection table — like OS virtual-memory paging — cutting waste to under ~4% and enabling cache sharing across requests (e.g. common prefixes). More resident sequences per GPU = more throughput.

**Q: What does 4-bit quantization cost you?**
~4x memory reduction vs FP16 (70B: ~140GB → ~35GB) and higher throughput, for typically a few points of quality on hard tasks — concentrated in math, code, and long-context recall. Near-lossless at 8-bit. Always re-run your evals on the quantized artifact, not the paper numbers.

**Q: Ollama vs vLLM — when each?**
Ollama: local dev, prototyping, single-user tools, CPU/consumer-GPU environments — simplicity wins. vLLM: production concurrency, SLAs, metrics, multi-GPU, OpenAI-compatible serving. Common pattern: prototype on Ollama, deploy on vLLM, same model weights.

**Q: How do you pick an open-weight model?**
License first (Apache 2.0/MIT — Qwen, DeepSeek, GLM — vs restricted), then the smallest size that clears your eval bar (bigger = more GPU forever), then ecosystem maturity (GGUF/AWQ availability, vLLM support, fine-tune tooling). Shortlist from current leaderboards, decide on your own evals.

## Go deeper

- [vLLM — GitHub](https://github.com/vllm-project/vllm) — the production serving engine; docs cover deployment, quantization, and parallelism.
- [Ollama — GitHub](https://github.com/ollama/ollama) — local model runner; README doubles as a snapshot of which open models people actually run.
- [Efficient Memory Management for LLM Serving with PagedAttention (arXiv 2309.06180)](https://arxiv.org/abs/2309.06180) — the vLLM paper; read §1–3 for the KV-cache argument.
- [Unsloth docs](https://unsloth.ai/docs) — running and fine-tuning open models locally; practical GGUF/LoRA workflows.
- [host ALL your AI locally — NetworkChuck](https://www.youtube.com/watch?v=Wjrdr0NU4Sk) — widely-watched end-to-end local hosting walkthrough (Ollama + web UI).
