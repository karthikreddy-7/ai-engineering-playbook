# Open Source & Self-Hosting

> Ollama, Hugging Face, vLLM at survival depth; the self-host vs API tradeoff (cost / privacy / latency).

!!! info "Prerequisites"

    - [Choosing Models](choosing-models.md) — the six-axis requirements frame and routing; self-host is another tier in the same ladder.
    - [Cost](../07-production/cost.md) — fixed GPU hours vs marginal token pricing is the economic core of this page.
    - [Latency](../07-production/latency.md) — TTFT vs throughput tradeoffs reappear when you own the batcher.
    - [Reliability](../07-production/reliability.md) — you become the on-call and the SLA when inference runs in your VPC.

## The intuition

Calling a hosted model API is like taking a taxi: you pay per trip, someone else owns the car, and when demand spikes you wait or pay surge. Self-hosting is buying (or renting long-term) the car: you pay whether it sits idle or runs all day, you control who rides, and you own the 2 a.m. failure.

The taxi wins for most trips — especially short, bursty ones. The owned car wins at high steady volume, when the cargo cannot leave the property, or when you need a custom vehicle no taxi offers. **Open-weight** models — weights you can download and run yourself — fit either picture: a third-party API can serve them, or you load them on GPUs you operate.

!!! tip "Key insight"

    Self-hosting is a **fixed-cost-vs-marginal-cost** decision plus non-cost constraints. Against budget open-weight APIs serving the *same* weights, pure cost almost never justifies owning GPUs. Privacy, latency control, customization, and independence usually decide — and only if you can staff the ops.

## Why it exists

Hosted APIs are the default. Four constraints still force open weights into the design: **residency** (prompts that must never leave a VPC or national boundary), **volume economics** (steady load against frontier API prices can favor owned GPUs; against budget open-weight APIs, break-even often lands in the billions of tokens), **latency control** (own the batcher so you can trade TTFT for throughput without multi-tenant queue variance), and **customization** (multi-LoRA, constrained decoding, no provider deprecations — all need the weights).

The alternatives fail narrowly. **API-only forever** fails hard residency. **Self-host everything for cost** fails on bursty traffic or when a cheap open-weight API undercuts your fully-loaded GPU. **Laptop Ollama in production** fails under concurrency. This page is the TCO-plus-constraints analysis that stops "local AI" from being a fashion choice.

## The core idea

An API bills per token with zero ops; a GPU bills per hour whether you use it or not. A single H100 rents roughly $2–4/hour sustained (illustrative mid-2026 cloud range — re-check), about $1.5–3K/month, and serves open weights at high throughput with vLLM. Break-even depends on volume, **utilization**, and *which* API you compare against. Against frontier prices, sustained tens of millions of tokens/month can look interesting. Against budget open-weight APIs (often well under $1/MTok), pure cost almost never wins. **APIs win for most production workloads.**

Teams that self-host anyway usually need residency, latency control, custom adapters, or independence — not "open source is free." The price is ops: capacity planning, upgrades, monitoring, and being your own on-call. Stack in one line: **Ollama** for laptop/dev, **vLLM** for production GPU serving, **Hugging Face** as the model source and fine-tune ecosystem.

## How it actually works

First decide *whether* to self-host; then choose *how* to serve if you do.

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

**Ollama** is a one-command local runner on llama.cpp. It pulls quantized **GGUF** weights (a single-file format for CPU and consumer-GPU inference), exposes a REST API, and optimizes for single-user simplicity. Use it to prototype. Do not put concurrent production traffic on it.

**vLLM** is a high-throughput inference server (Apache-2.0, originated at UC Berkeley) with multi-GPU tensor parallelism, quantized serving (FP8/INT4 and related schemes), multi-LoRA, and an OpenAI-compatible API. Two mechanisms explain the production gap:

**Continuous batching** (iteration-level scheduling) inserts new requests into the running GPU batch as soon as a token slot frees, instead of waiting for a fixed batch to drain. At one user, Ollama and vLLM often look similar; under dozens of concurrent users, published benchmarks commonly show vLLM several times — sometimes an order of magnitude — higher aggregate tokens/sec, while Ollama plateaus and queues grow.

**PagedAttention** manages the **KV cache** — the per-token key/value attention state that dominates GPU memory in serving — like OS virtual memory. Naive engines pre-allocate contiguous max-length buffers per request and waste most of that space when outputs are short. PagedAttention uses fixed-size blocks and an indirection table. The original paper reports cutting KV waste from the 60–80% range to near-zero, so more sequences fit per GPU. Prefix caching reuses blocks for shared prompt prefixes.

**Hugging Face** is the distribution layer: Hub weights, `transformers`, `peft` for LoRA, TGI as HF's production server. Adapter training: [fine-tuning](fine-tuning.md).

!!! tip "Key insight"

    Continuous batching + PagedAttention are why "it was fine on my laptop" is not a production proof. Compare **aggregate throughput under concurrency**, not single-user TTFT.

### Quantization for inference

**Quantization** stores weights at lower precision to shrink memory and raise throughput. Rule of thumb: FP16 ≈ 2 bytes/param (70B ≈ 140GB — multi-GPU), 4-bit ≈ 0.5 bytes (~35GB — often one high-memory GPU). That is why 4-bit is the local default.

GGUF is the llama.cpp/Ollama format (tiers like Q4_K_M, Q8_0). On vLLM you typically serve FP8 or INT4 checkpoints from **AWQ** or **GPTQ**. Eight-bit is near-lossless; modern 4-bit usually costs a few benchmark points, concentrated in math, code, and long-context. Always re-run *your* evals on the artifact you ship.

!!! warning "Common misconception"

    Quoting full-precision paper scores while shipping 4-bit GGUF or AWQ. Re-eval the quantized weights. Losses hit math, code, and long-context first — chat demos still look fine.

### Open-weight landscape (mid-2026 — verify before quoting)

Names age in weeks. Process does not: license first, smallest size that clears *your* evals, then ecosystem maturity (GGUF/AWQ, vLLM, fine-tune tooling).

| Model family | Org / license | Niche |
|---|---|---|
| GLM-5.x | Zhipu (often MIT-class) | Strong overall / coding agents |
| DeepSeek V4 | DeepSeek (MIT) | Reasoning; among cheapest capable APIs |
| Kimi K2.x / K3 | Moonshot | Long-horizon coding agents |
| Qwen 3.x | Alibaba (Apache 2.0) | Broad local family — sizes, multilingual |
| Llama 4 | Meta (Llama license) | General chat; **read usage terms** |
| gpt-oss | OpenAI | OpenAI's open-weight line |
| Gemma 4 | Google | Laptop / edge tier |

Only models that clear your eval bar at a size you can serve matter. Re-check before any commit; same rot clock as [choosing models](choosing-models.md).

## The flows

| Flow | Sequence | When | Breaks when |
|---|---|---|---|
| **API-default** | No hard residency → volume below break-even → hosted API | Most traffic, bursty load | Ignoring residency; assuming GPU is cheaper |
| **Open-weight API** | Same weights as self-host candidates → budget OSS API | Cost-sensitive; privacy allows third parties | Treating "open weights" as must self-host |
| **Dev prototype** | Ollama + GGUF → smoke test → laptop eval | Feasibility, offline dev | Ollama under production concurrency |
| **Production self-host** | Smallest clearing evals → quantize → vLLM → metrics + `max_model_len` | Steady load, residency, custom adapters | No batching; naive KV; no post-quant evals |
| **Hybrid route** | Easy high-volume → self-hosted small; hard → API frontier | Common regulated end-state | Router without evals; cache thrash across models |
| **Capacity / fail** | Watch util, KV, queue → scale or shed → N+1 | Production SLAs | Autoscaling that ignores multi-minute cold loads |

## A worked example

On [the governed enterprise platform](../index.md#the-running-example), PII scrubbing cannot send raw prompts to a public multi-tenant API. Hard reasoning on already-redacted tickets can still use a region-pinned frontier. Consider the **high-volume scrub/classify** route.

**Volume (illustrative):** ~10–15k daily users; ~50M input-heavy tokens/month on that route.

| Option | Rough monthly compute | Ops | Privacy |
|---|---|---|---|
| Frontier API ~$3/MTok input | 50M × $3 ≈ **$150** input (plus output) | Near zero | Leaves tenancy unless VPC offering |
| Budget open-weight API ~$0.20/MTok | 50M × $0.20 ≈ **$10** | Near zero | Third party still sees prompts |
| One rented H100 ~$2–4/hr | ~$1.5–3K/month **busy or idle** | High | Stays in VPC |

Against frontier pricing, 50M tokens/month is small once utilization and eng time enter TCO. Against $0.20/MTok open-weight APIs, pure cost does not win. The firm self-hosts because **prompts never leave the boundary**.

**Stack.** License first (MIT/Apache-class; Llama terms need legal). Smallest model that clears an internal classification/redaction eval. Serve 4-bit or FP8 on vLLM behind the gateway (OpenAI-compatible URL). Prototype on Ollama for laptops — never production. Cap `max_model_len`, alert on KV memory and queue depth, keep N+1 GPUs. Router ([choosing models](choosing-models.md)): scrub/classify → self-hosted small model; tool agents → managed frontier inside the tenancy. If 8B–14B 4-bit clears evals, stay there (70B FP16 ≈ 140GB; 4-bit ≈ 35GB).

!!! warning "What each omitted stage looks like in production"

    - **No utilization math** → 10% util costs ~10× per token vs the slide.
    - **Ollama in prod** → fine for one user; collapses under concurrent load.
    - **Naive KV allocation** → 60–80% waste; OOM or tiny concurrency.
    - **Ship quant without evals** → silent drop on math/code/long-context.
    - **No cold-start plan** → model load takes minutes; scale-up burns the SLO.
    - **Self-host "for cost"** against a budget open-weight API → MLOps for a negative delta.

## Production concerns

**Utilization is the cost story.** At 10% util a GPU costs 10× per token vs the slide. Bursty traffic favors APIs; steady load favors owned capacity. Cold model loads take minutes, so aggressive scale-to-zero burns SLOs on the way up. Fold eng time, N+1, and eval infrastructure into TCO. See [cost](../07-production/cost.md).

**Latency changes shape.** You drop provider queue variance and can tune TTFT vs throughput (batch size, max concurrent sequences, chunked prefill). You still queue when the batch is full — capacity planning replaces rate limits. A few long-context requests can starve the rest of the batch. See [latency](../07-production/latency.md).

**Failure modes under traffic.** OOM from KV growth (cap `max_model_len`). Silent quality drops after quant or engine upgrades (re-eval the exact artifact). GPU faults (ECC, thermal). Serving-stack churn — pin vLLM and canary. Wire into [observability](../07-production/observability.md) and [reliability](../07-production/reliability.md). When prompts cannot leave the boundary, cost is secondary — self-host or a VPC-deployed offering ([security](../07-production/security.md)). Hybrid is the usual end-state: small self-hosted model for high-volume low-stakes routes; API frontier for hard reasoning ([choosing models](choosing-models.md)).

## Common drill-downs

**When does break-even favor a GPU?**
Against *frontier* prices, with steady traffic, high real utilization, and eng time counted. Against budget open-weight APIs on the same family, almost never — residency or customization must carry the case.

**What do you show when Ollama "feels as fast" as vLLM?**
Aggregate tokens/sec and success rate at *your* concurrency, plus p99. Single-user TTFT misleads; Ollama often plateaus while vLLM scales until the GPU saturates.

**How do you pick an open-weight model to serve?**
License → smallest size that clears your evals → ecosystem (GGUF/AWQ, vLLM, fine-tune tooling). Leaderboards shortlist only.

**VPC private endpoint vs self-host — still hold weights?**
Not always. A region-pinned, contractually zero-retention endpoint can meet residency without your GPUs. Self-host when policy forbids third-party inference, you need custom adapters the vendor will not host, or independence is the requirement.

## Test yourself

??? question "Finance says self-hosting will save money because 'open source is free.' Traffic is bursty at ~5M tokens/month. How do you respond with numbers?"

    Weights are free; GPUs and people are not. One H100 at ~$2–4/hr is ~$1.5–3K/month before redundancy and eng time. At 5M tokens/month even a $3/MTok API is only tens of dollars. Against $0.15–0.50/MTok open-weight APIs the gap is larger. Self-host for residency, customization, or independence — not as a cost win here. Idle GPUs make per-token cost worse.

??? question "A one-user Ollama demo matches a colleague's vLLM box. Leadership asks why we need vLLM. What do you show them?"

    Aggregate tokens/sec under concurrency, not single-user TTFT. Continuous batching is why production engines scale while Ollama plateaus. PagedAttention cuts the 60–80% KV waste of naive allocation. Production also needs metrics, multi-GPU, and an OpenAI-compatible server.

??? question "You shipped a 4-bit 70B. Chat feels fine; agentic code tools regress. Mechanism and fix?"

    4-bit losses concentrate in math, code, and long-context — agentic coding's diet. Chat fluency masks it. Re-run evals on the **quantized artifact**; try 8-bit or a smaller higher-quality model; do not trust FP16 paper numbers for a GGUF/AWQ deploy.

??? question "Break-even assumed 80% GPU utilization. Production sits at 15%. What did the slide miss?"

    Bursty traffic, latency headroom, idle N+1, cold starts blocking scale-to-zero, and long-context KV bloat. Unit cost is GPU_month ÷ useful_tokens. Mitigate with hybrid routing, offline batch on the same GPUs, right-size the model, or return bursty routes to APIs.

??? question "Legal requires prompts never leave the VPC. A vendor offers a 'private endpoint.' Is self-host still required?"

    Not always. Evaluate contract, data path, and auditability of a VPC or region-pinned zero-retention offering. Self-host when policy forbids any third-party inference, you need custom weights/adapters, or independence is required. Document which legal bar you are meeting.

## Go deeper

- [vLLM — GitHub](https://github.com/vllm-project/vllm) — production serving; deployment, quantization, parallelism.
- [Ollama — GitHub](https://github.com/ollama/ollama) — local runner; which open models people actually run.
- [PagedAttention paper (arXiv 2309.06180)](https://arxiv.org/abs/2309.06180) — KV-cache argument; start §1–3.
- [Anatomy of a High-Throughput LLM Inference System](https://vllm.ai/blog/2025-09-05-anatomy-of-vllm) — continuous batching, PagedAttention, prefix caching, serving stack.
- [Unsloth docs](https://unsloth.ai/docs) — local run/fine-tune; practical GGUF/LoRA workflows.

## Where this connects

- [Choosing models](choosing-models.md) — self-hosted small models as another rung on the routing ladder.
- [Fine-tuning](fine-tuning.md) — LoRA/QLoRA is a primary reason to hold weights; vLLM multi-LoRA serves many adapters on one base.
- [Cost](../07-production/cost.md) — utilization and tiering decide whether owned GPUs beat tokens-as-a-service.
- [Design an LLM gateway](../10-system-design/design-llm-gateway.md) — one gateway for VPC engines and managed APIs with unified audit and quotas.
