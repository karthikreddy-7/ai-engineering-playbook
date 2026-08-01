# Open Source & Self-Hosting

> Ollama, Hugging Face, vLLM at survival depth; the self-host vs API tradeoff (cost / privacy / latency).

!!! info "Prerequisites"

    - [Choosing Models](choosing-models.md) — the six-axis requirements frame and routing; self-host is another tier in the same ladder.
    - [Cost](../07-production/cost.md) — fixed GPU hours vs marginal token pricing is the economic core of this page.
    - [Latency](../07-production/latency.md) — TTFT vs throughput tradeoffs reappear when you own the batcher.
    - [Reliability](../07-production/reliability.md) — you become the on-call and the SLA when inference runs in your VPC.

## The intuition

Calling a hosted model API is like taking a taxi: you pay per trip, someone else owns the car, and when demand spikes you wait or pay surge. Self-hosting is buying (or renting long-term) the car: you pay whether it sits in the garage or runs all day, you control who rides and which roads you take, and you are responsible when the engine fails at 2 a.m.

The taxi wins for most trips — especially short, bursty ones. The owned car wins when you drive the same route every hour of every day at high volume, when the cargo cannot leave the property, or when you need a custom vehicle the taxi company will never offer. Open-weight models are the engines you can install in either picture: via a cheap third-party API (taxi fleet running open engines) or on GPUs you operate (your garage).

!!! tip "Key insight"

    Self-hosting is a **fixed-cost-vs-marginal-cost** decision plus non-cost constraints. Against budget open-weight APIs serving the *same* weights, pure cost almost never justifies owning GPUs. Privacy, latency control, customization, and independence usually decide — and they only matter if you can staff the ops.

## Why it exists

Hosted APIs are the default for good reasons, but four hard constraints keep pushing teams toward open weights and self-hosting:

1. **Data residency and privacy.** Prompts and document chunks that must never leave a VPC or a national boundary make public APIs a non-starter unless the provider offers a region-pinned, zero-retention, contractually bounded deployment — and sometimes even that is not enough.
2. **Unit economics at sustained volume.** A GPU bills per hour whether utilized or idle; an API bills per token with zero ops. At high, steady token rates against *frontier* API prices, owned capacity can win. Against *budget* open-weight APIs, break-even often collapses.
3. **Latency and tenancy control.** Shared multi-tenant inference has queueing variance you cannot tune. Co-locating the model with the data path and owning batch size / max concurrent sequences lets you trade TTFT for throughput deliberately.
4. **Customization and independence.** Custom fine-tunes, multi-LoRA adapters, constrained decoding, exotic sampling, no provider rate limits, no forced deprecations — capabilities that require holding the weights.

The alternatives lose in specific regimes. **API-only forever** fails regulated "prompts never leave the boundary" mandates. **Self-host everything for cost** fails when traffic is bursty or when a $0.15–0.50/MTok open-weight API already undercuts your fully-loaded GPU. **Laptop Ollama in production** fails under concurrency — continuous batching and PagedAttention exist for a reason. This page exists so the decision is an explicit TCO-plus-constraints analysis, not a fashion choice about "running local AI."

## The core idea

Self-hosting is a fixed-cost-vs-marginal-cost decision plus a set of non-cost constraints. An API bills per token with zero ops; a GPU bills per hour whether you use it or not. A single H100 rents for roughly $2–4/hour (~$1.5–3K/month sustained) and serves an open-weight model at high throughput with vLLM — so break-even is purely a function of volume and which API you're comparing against. Against frontier APIs ($3–10 per million input tokens), sustained tens of millions of tokens per month starts to justify a GPU. Against budget open-weight APIs serving the *same* models (DeepSeek, Together, DeepInfra at ~$0.15–0.50/MTok), break-even runs into billions of tokens — self-hosting almost never wins on cost alone there. The honest default: APIs win for the large majority of production workloads.

So the real reasons to self-host are usually not cost: **data residency and privacy** (prompts never leave your VPC — sometimes a hard legal requirement), **latency control** (no shared-tenancy variance, model co-located with your data), **customization** (custom fine-tunes, LoRA adapters, constrained decoding, exotic sampling), and **independence** (no rate limits, no deprecations, no provider outage taking you down). The price is ops burden: GPU capacity planning, serving-stack upgrades, model updates, monitoring, and being your own on-call.

Stack in one line: Ollama for laptop/dev, vLLM for production GPU serving, Hugging Face as the model source and fine-tuning ecosystem.

## How it actually works

The decision tree and the serving stack are two layers: first *whether* to self-host, then *how* to serve if you do.

```mermaid
flowchart TD
    NEED["inference need"] --> PRIV{"hard privacy<br/>or residency?"}
    PRIV -->|"yes"| SELF["self-host or<br/>VPC-deployed offering"]
    PRIV -->|"no"| VOL{"sustained high volume<br/>vs frontier API prices?"}
    VOL -->|"no — bursty / low"| API["hosted API<br/>default"]
    VOL -->|"yes"| CUST{"custom decode,<br/>LoRA, independence?"}
    CUST -->|"no and budget OSS API exists"| OSSAPI["open-weight API<br/>same weights, no ops"]
    CUST -->|"yes"| SELF
    SELF --> DEV{"environment"}
    DEV -->|"laptop / prototype"| OLL["Ollama<br/>GGUF · simple REST"]
    DEV -->|"production GPU"| VLLM["vLLM<br/>continuous batch + PagedAttention"]
    OLL --> HF["Hugging Face Hub<br/>weights · peft · variants"]
    VLLM --> HF
    IDLE["GPU at 10% util<br/>or cold load minutes"] -.->|"cost / latency surprise"| SELF

    classDef primary fill:#C9CFF5,stroke:#3644B0,color:#22242E,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px
    class SELF,OLL,VLLM primary
    class NEED,PRIV,VOL,CUST,DEV,API,OSSAPI support
    class HF store
    class IDLE danger
```

### The serving stack

- **Ollama** (dev/local) — one-command model runner (`ollama run gemma4`) built on llama.cpp; pulls quantized GGUF weights, exposes a REST API, runs on CPU or consumer GPUs across macOS/Linux/Windows. Optimized for single-user simplicity: little concurrency, no continuous batching, minimal metrics. Use it to prototype and to sanity-check that an open model can do the task at all.
- **vLLM** (production) — high-throughput inference server (Apache-2.0, out of UC Berkeley) supporting 200+ Hugging Face architectures, tensor parallelism across GPUs, quantized inference (FP8/INT4), speculative decoding, and an OpenAI-compatible API so app code doesn't change. Its two core mechanisms:
  - **Continuous batching**: new requests are inserted into the running GPU batch the moment a token slot frees up, instead of waiting for a fixed batch to drain — keeping the GPU saturated under concurrent load.
  - **PagedAttention**: manages the KV cache like OS virtual memory — fixed-size blocks instead of contiguous per-request allocations — cutting KV-cache memory waste from 60–80% (naive allocation) to under ~4%, which directly translates into more concurrent sequences per GPU.
  - The measured consequence: at a single user, Ollama and vLLM land in the same throughput band; at ~64 concurrent users, vLLM delivers roughly 8–9x the aggregate tokens/sec. That's the whole "dev vs prod" argument in one number.
- **Hugging Face** — the distribution and tooling layer: the Hub hosts weights (hundreds of thousands of models, with quantized variants), `transformers` loads them, `peft` handles LoRA adapters, and TGI is HF's own production server (vLLM-comparable role). "Where do you get the model and its fine-tune tooling" — the answer is Hugging Face. Adapter training depth: [fine-tuning](fine-tuning.md).

!!! tip "Key insight"

    Continuous batching + PagedAttention are why "it was fine on my laptop" is not a production proof. Single-user latency can look similar between Ollama and vLLM; **aggregate throughput under concurrency** is where the production engine pulls ahead by nearly an order of magnitude.

### Quantization for inference

Quantization stores weights at lower precision to shrink memory and boost throughput, at a small quality cost.

- Rule of thumb for memory: FP16 ≈ 2 bytes/param (a 70B model needs ~140GB — multiple GPUs), INT8 ≈ 1 byte, 4-bit ≈ 0.5 bytes (~35GB — a single high-memory GPU). This is why 4-bit is the default for local inference.
- **GGUF** is the quantized single-file format used by llama.cpp/Ollama, with quality tiers (e.g. Q4_K_M, Q8_0) trading size against fidelity; designed for CPU+GPU mixed inference.
- Server-side (vLLM): FP8 and INT4/AWQ/GPTQ checkpoints for GPU-native quantized serving.
- Quality: 8-bit is near-lossless; modern 4-bit schemes typically lose a few points on hard benchmarks — acceptable for most product tasks, but eval it; degradation concentrates in math/code/long-context.

!!! warning "Common misconception"

    Quoting paper or leaderboard scores for the full-precision checkpoint while shipping a 4-bit GGUF or AWQ artifact. Always re-run **your** evals on the quantized weights you will serve. Losses cluster in math, code, and long-context — exactly where "it felt fine on chat" fails.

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

The gap to proprietary frontier has narrowed to months, not years — but "open-weight quality X" is only relevant if X clears *your* eval bar at the size you can afford to serve. This table ages as fast as the proprietary one on [choosing models](choosing-models.md) — re-verify licenses, sizes, and scores before any commit.

## The flows

| Flow | Sequence | When it applies | What breaks it |
|---|---|---|---|
| **API-default path** | Requirements check → no hard residency → volume below break-even → call hosted API | Most product traffic, prototypes, bursty load | Ignoring residency; assuming GPU is always cheaper |
| **Open-weight API path** | Same weights as self-host candidates → use DeepSeek/Together/DeepInfra-class pricing → no GPU ops | Cost-sensitive work where privacy allows third-party APIs | Treating "open weights" as requiring self-host; license/ToS surprises |
| **Dev prototype path** | Pull GGUF via Ollama → REST smoke test → eval on laptop/consumer GPU | Feasibility, demos, offline dev | Leaving Ollama as the production server under concurrency |
| **Production self-host path** | Choose size that clears evals → quantize → deploy vLLM OpenAI-compatible endpoint → metrics, max_model_len, multi-GPU if needed | Steady load, residency, custom adapters | No continuous batching; naive KV allocation; no evals after quant |
| **Hybrid route path** | Router sends high-volume/low-stakes to self-hosted small model; hard reasoning to API frontier | Common end-state for regulated platforms | Router without evals; cache invalidation when bouncing models |
| **Capacity / fail path** | Monitor GPU util, KV memory, queue depth → scale replicas or shed load → failover N+1 | Production SLAs | Autoscaling that ignores multi-minute cold model loads |

## A worked example

Consider [the governed enterprise platform](../index.md#the-running-example). Internal document Q&A and PII scrubbing cannot send raw prompts to a public multi-tenant API. Hard reasoning on already-redacted tickets might still use a region-pinned hosted frontier. Walk the economics and the stack choice for the **high-volume classification / scrubbing** route.

**Volume assumptions (illustrative, typical scale):** ~10–15k daily users; scrubbing + intent classification on the order of ~50M input-heavy tokens/month on that route alone (short prompts, tiny outputs).

**Cost comparison for that route:**

| Option | Rough monthly compute | Ops | Privacy |
|---|---|---|---|
| Frontier API at ~$3/MTok input | 50M × $3/M ≈ **$150** input alone (plus output) | Near zero | Leaves tenancy unless VPC offering |
| Budget open-weight API at ~$0.20/MTok | 50M × $0.20/M ≈ **$10** | Near zero | Third-party still sees prompts |
| One rented H100 ~$2–4/hr sustained | ~$1.5–3K/month **whether busy or idle** | High | Stays in VPC |

Against frontier pricing, 50M tokens/month is interesting but still small versus a full GPU bill once utilization and engineer time enter TCO. Against $0.20/MTok open-weight APIs, pure cost does **not** win — break-even is in the billions of tokens. The firm still self-hosts the scrubber because **prompts never leave the boundary** is a hard constraint, not a cost optimization.

**Stack choice:**

1. Shortlist open-weight models under MIT/Apache-class licenses that pass an internal eval set for classification + redaction quality (license first — Llama-class usage terms need a legal read).
2. Pick the **smallest** size that clears the bar (every extra billion parameters is permanent GPU memory).
3. Serve 4-bit or FP8 with **vLLM** behind the platform gateway (OpenAI-compatible URL so app code matches other routes).
4. Prototype the same weights on **Ollama** for offline developer laptops; never point production traffic at Ollama.
5. Cap `max_model_len`, alert on KV memory and queue depth, keep N+1 GPU capacity for failover.
6. Router ([choosing models](choosing-models.md)): scrub + classify → self-hosted small model; multi-step agent with tools → managed frontier inside the tenancy.

**Memory sketch for a 70B-class candidate:** FP16 ~140GB (multi-GPU); 4-bit ~35GB (single high-memory GPU). If evals pass at 8B–14B 4-bit, prefer that forever — throughput and cost scale with size more painfully than leaderboard ego admits.

!!! warning "What each omitted stage looks like in production"

    - **No utilization math** → GPU at 10% util costs ~10× per token vs the slide deck; finance concludes "self-host is a scam" or "API is a scam" from bad denominators.
    - **Ollama in prod** → fine for one user; collapses under concurrent load vs vLLM's continuous batching (~8–9× aggregate tokens/sec at ~64 users).
    - **Naive KV allocation** → 60–80% memory waste; OOM or tiny concurrency until PagedAttention-style paging.
    - **Ship quant without evals** → silent drop on math/code/long-context; chat demos still look fine.
    - **No cold-start plan** → autoscaler adds a node; model load takes minutes; latency SLO burns during scale-up.
    - **Self-host "everything" for cost** while a $0.14/$0.28-class API serves the same family → you pay MLOps for a negative cost delta.

## Common drill-downs

**When would you self-host instead of using an API?**
Hard privacy/residency requirements, sustained high volume against frontier-API pricing, need for custom fine-tunes or decoding control, or independence from provider limits. Not for cost at low volume — below tens of millions of tokens/month the API wins, and against budget open-weight APIs it almost always wins.

**Walk me through the break-even math.**
GPU: ~$2–4/hr rented ≈ $1.5–3K/month sustained per H100. Compare monthly token volume × API price vs GPU cost ÷ realistic utilization. Against a $3/MTok API, ~50M+ tokens/month starts to be interesting; against a $0.20/MTok open-weight API, break-even is in the billions. Then add MLOps headcount to the self-host side.

**What is continuous batching and why does it matter?**
Requests join and leave the GPU batch at token granularity instead of waiting for a fixed batch to finish — keeping the GPU saturated under concurrency. It's the main reason vLLM sustains ~8–9x Ollama's aggregate throughput at high concurrency while being no faster for a single user.

**Explain PagedAttention in one minute.**
The KV cache (per-token attention state) is the GPU-memory bottleneck in serving. Naive engines allocate contiguous max-length buffers per request, wasting 60–80% of memory. PagedAttention allocates the cache in fixed-size blocks with an indirection table — like OS virtual-memory paging — cutting waste to under ~4% and enabling cache sharing across requests (e.g. common prefixes). More resident sequences per GPU = more throughput.

**What does 4-bit quantization cost you?**
~4x memory reduction vs FP16 (70B: ~140GB → ~35GB) and higher throughput, for typically a few points of quality on hard tasks — concentrated in math, code, and long-context recall. Near-lossless at 8-bit. Always re-run your evals on the quantized artifact, not the paper numbers.

**Ollama vs vLLM — when each?**
Ollama: local dev, prototyping, single-user tools, CPU/consumer-GPU environments — simplicity wins. vLLM: production concurrency, SLAs, metrics, multi-GPU, OpenAI-compatible serving. Common pattern: prototype on Ollama, deploy on vLLM, same model weights.

**How do you pick an open-weight model?**
License first (Apache 2.0/MIT — Qwen, DeepSeek, GLM — vs restricted), then the smallest size that clears your eval bar (bigger = more GPU forever), then ecosystem maturity (GGUF/AWQ availability, vLLM support, fine-tune tooling). Shortlist from current leaderboards, decide on your own evals.

## Production concerns

- **Utilization is the whole cost story.** A GPU at 10% utilization costs 10x per token what the calculator promised. Bursty traffic favors APIs; steady sustained load favors owned capacity. Autoscaling GPU inference is hard — cold model loads take minutes. See [cost](../07-production/cost.md).
- **Total cost is more than the GPU-hour**: engineer time for the serving stack, monitoring, upgrades (vLLM releases move fast), redundancy (N+1 GPUs for failover), and eval infrastructure for every model/quantization change. A realistic TCO comparison prices your MLOps time.
- **Latency profile**: self-hosting removes provider queueing variance and network hops, and lets you tune for TTFT vs throughput (batch size, max concurrent sequences, chunked prefill). But one hot request behind a saturated batch still queues — capacity planning replaces rate limits. See [latency](../07-production/latency.md).
- **Failure modes**: OOM from KV-cache growth under long contexts (cap `max_model_len`, watch memory headroom), throughput collapse from a few very-long-context requests dominating the batch, silent quality regressions after quantization or engine upgrades (re-run evals), and GPU hardware faults (ECC errors, thermal throttling). Wire signals into [observability](../07-production/observability.md) and [reliability](../07-production/reliability.md).
- **Privacy/residency is often the deciding constraint**: healthcare/finance/government workloads where prompts can't leave the boundary make the cost math irrelevant — self-host (or a VPC-deployed provider offering) is the only option. Related: [security](../07-production/security.md).
- **Hybrid is the common end-state**: self-hosted small model for high-volume/low-stakes routes (classification, extraction, PII scrubbing), API frontier model for hard reasoning — the router (see [choosing-models.md](choosing-models.md)) spans both.

## Test yourself

??? question "Finance says self-hosting will save money because 'open source is free.' You know traffic is bursty at ~5M tokens/month. How do you respond with numbers?"

    Weights are free; GPUs and people are not. At ~$2–4/hr, one H100 is ~$1.5–3K/month before redundancy and eng time. At 5M tokens/month even a $3/MTok API is only tens of dollars of raw inference — orders of magnitude below a dedicated GPU. Against $0.15–0.50/MTok open-weight APIs the gap is larger still. Self-host only if residency, customization, or independence dominate; do not sell it as a cost win at this volume. Include utilization: idle GPUs make per-token cost worse, not better.

??? question "A demo on Ollama with one user looks as fast as a colleague's vLLM box. Leadership asks why we need vLLM. What do you show them?"

    Compare **aggregate tokens/sec under concurrency**, not single-user TTFT. At one user the engines land in a similar band; at ~64 concurrent users vLLM's continuous batching delivers roughly 8–9× aggregate throughput. Add PagedAttention: naive KV allocation wastes 60–80% of GPU memory vs under ~4% with paging, so concurrency headroom is structural. Production needs metrics, multi-GPU, and an OpenAI-compatible server — Ollama optimizes for single-user simplicity.

??? question "You deployed a 4-bit 70B model. Chat quality feels fine; agentic code tools regress. What is the likely mechanism, and what is the fix path?"

    Modern 4-bit schemes typically lose a few points on hard benchmarks, with degradation concentrated in math, code, and long-context — exactly agentic coding's diet. Chat fluency masks the loss. Fix: re-run the real eval suite on the **quantized artifact**; try 8-bit (near-lossless) or a smaller full-quality model that still clears the bar; do not trust FP16 paper numbers for a GGUF/AWQ deploy. Consider routing code-agent traffic to a stronger tier.

??? question "Break-even math looked good on a slide assuming 80% GPU utilization. Production sits at 15%. What operational realities did the slide miss?"

    Bursty traffic, over-provisioning for latency SLOs, N+1 failover capacity sitting idle, cold starts preventing aggressive scale-to-zero, and long-context requests bloating KV cache so fewer sequences fit. Per-token cost is GPU_month ÷ useful_tokens; low util multiplies unit cost ~5× vs the slide. Mitigations: hybrid route easy traffic only when the GPU would otherwise idle, batch offline work onto the same capacity, right-size model, or return bursty routes to APIs.

??? question "Legal requires prompts never leave the VPC. A vendor offers a 'private endpoint' for their frontier model. Is self-host still required?"

    Not always. A VPC-deployed or region-pinned provider offering with contractual zero-retention and residency guarantees can satisfy the constraint without you operating GPUs — evaluate the contract, data path, and auditability. Self-host remains necessary when policy forbids any third-party inference, when you need custom weights/adapters the vendor will not host, or when independence from that vendor is itself a requirement. Cost math is secondary once the legal bar is clear; document which bar you are meeting.

## Go deeper

- [vLLM — GitHub](https://github.com/vllm-project/vllm) — the production serving engine; docs cover deployment, quantization, and parallelism.
- [Ollama — GitHub](https://github.com/ollama/ollama) — local model runner; README doubles as a snapshot of which open models people actually run.
- [Efficient Memory Management for LLM Serving with PagedAttention (arXiv 2309.06180)](https://arxiv.org/abs/2309.06180) — the vLLM paper; read §1–3 for the KV-cache argument.
- [Unsloth docs](https://unsloth.ai/docs) — running and fine-tuning open models locally; practical GGUF/LoRA workflows.
- [host ALL your AI locally — NetworkChuck](https://www.youtube.com/watch?v=Wjrdr0NU4Sk) — widely-watched end-to-end local hosting walkthrough (Ollama + web UI).

## Where this connects

- [Choosing models](choosing-models.md) — self-hosted small models are another rung on the same routing ladder as cheap/fast API tiers.
- [Fine-tuning](fine-tuning.md) — LoRA/QLoRA adapters are a primary reason to hold weights; vLLM multi-LoRA serving is how many adapters share one base.
- [Cost](../07-production/cost.md) — utilization, batch, and tiering decide whether owned GPUs ever beat tokens-as-a-service.
- [Design an LLM gateway](../10-system-design/design-llm-gateway.md) — one gateway fronting both VPC-hosted engines and managed model APIs with unified audit and quotas.
