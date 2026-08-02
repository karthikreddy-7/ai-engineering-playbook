# Fine-Tuning

> RAG vs fine-tuning done properly; when fine-tuning actually wins; LoRA at survival depth.

!!! info "Prerequisites"

    - [Choosing Models](choosing-models.md) — exhaust routing and prompting on the right tier before training anything.
    - [The RAG Pipeline](../04-rag/rag-pipeline.md) — fine-tuning does not replace retrieval for facts; they compose.
    - [Prompt Engineering](../01-llm-fundamentals/prompt-engineering.md) — the cheapest iteration loop; fine-tune only after it fails to hold behavior.
    - [Open Source & Self-Hosting](open-source-self-hosting.md) — adapters ship on a base you serve (vLLM multi-LoRA) or via a hosted tuning API where one still exists.

## The intuition

Think of a generalist contractor who already knows how to build houses. **Fine-tuning** is teaching them your firm's house style — where the light switches go, how you write change orders, the tone of a client email. After enough supervised examples, they stop needing a five-page checklist every morning. **RAG** is handing them today's blueprints and the building code for *this* job — facts that change, must be citable, and should never be drilled into muscle memory.

You do not teach the municipal code by repetition. You also do not staple a style guide to every message if you can train the habit once. Production usually needs **both**: retrieval for living knowledge, fine-tuning (or distillation) when behavior must hold cheaply at high volume.

!!! tip "Key insight"

    **Fine-tuning changes behavior; RAG changes knowledge.** They are not competitors. Climb only as far as you must: prompt → RAG → fine-tune → distill.

## Why it exists

Prompting and RAG cover most applied work, but four constraints still open a fine-tuning-shaped hole.

**Behavior that will not stick.** Strict JSON, house tone, domain jargon, or multi-step rules drift across millions of calls — especially when context is full of retrieved docs. More prompting alone loses when the behavior must be automatic and short.

**Cost and latency on a narrow high-volume route.** A frontier model already solves triage, but paying frontier prices on every call is wasteful. Distilling into a small model is often roughly a 10× cost win and a 2–5× latency win on that route.

**Facts vs weights.** Teams try to "teach the model our docs" with gradients and still lack citations, ACLs, and cheap refreshes. That failure belongs to RAG, not weights.

**Full fine-tunes are operationally obsolete for most teams.** Updating all N billion weights needs optimizer state roughly 2–4× model size and a full copy per task. LoRA and QLoRA keep adapters small, swappable, and trainable on one GPU.

Training without baselines also loses: "it feels better" is not a ship gate. Fine-tuning is a deliberate stage, not the default first move when an answer disappoints.

## The core idea

**Fine-tuning** adjusts weights so the model reliably produces a style, format, or skill. It is a poor knowledge store: limited capacity, no attribution, stale the day training ends. **RAG** injects facts from an updatable index; it does not change how the model behaves. They compose — often a fine-tuned small model on top of retrieval.

Climb only as far as the failure requires: **prompt → RAG → fine-tune → distill.** Fine-tuning wins on format and tone at scale, narrow repeated tasks, domain vocabulary, and distillation for cost and latency. It loses on fresh facts, auditability, tiny datasets (under a few hundred good examples), and broad open-ended work where base generality is the point.

Almost nobody full-fine-tunes for applied task adaptation. **LoRA** trains tiny low-rank adapters on a frozen base; **QLoRA** does the same over a 4-bit base. The work is still about 80% data and evals, 20% training.

## How it actually works

```mermaid
flowchart TD
    FAIL["observed failure"] --> KIND{"what is broken?"}
    KIND -->|"missing / stale facts"| RAG["RAG / index update<br/>citable · fresh"]
    KIND -->|"format · tone · skill drift"| PROMPT["prompt + few-shot<br/>cheapest loop"]
    PROMPT --> HOLD{"holds at scale?"}
    HOLD -->|"yes"| DONE["ship prompt path"]
    HOLD -->|"no"| FT["fine-tune LoRA/QLoRA<br/>on curated pairs"]
    KIND -->|"frontier works but<br/>too slow / expensive"| DIST["distill: teacher pairs<br/>→ small student"]
    FT --> BASE["baseline eval<br/>before train"]
    DIST --> BASE
    BASE --> TRAIN["train few epochs<br/>watch memorization"]
    TRAIN --> AFTER["same eval + off-task check"]
    AFTER --> SERVE["merge or multi-LoRA serve<br/>version adapter + data hash"]
    BAD["fine-tune the wiki<br/>as knowledge"] -.->|"stale · no citations"| FAIL

    classDef primary fill:#C9CFF5,stroke:#3644B0,color:#22242E,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px
    class PROMPT,FT,DIST,TRAIN,AFTER primary
    class FAIL,KIND,HOLD,RAG,DONE support
    class BASE,SERVE store
    class BAD danger
```

### When to reach for what

| Signal | Reach for |
|---|---|
| Facts missing or stale | RAG — updatable, citable |
| Format or tone drifts despite a tuned prompt | Fine-tune |
| Narrow task, huge volume, frontier too expensive | Distill: teacher → small student |
| Domain jargon misread | Fine-tune (style) + RAG (documents) |
| Need to explain *why* the model said X | RAG — sources are inspectable |
| Fewer than a few hundred quality examples | Prompt, few-shot, collect data |

A few thousand gradient steps can shift response *distributions*, but they do not store retrievable facts the way an index does. Deeper retrieval: [the RAG pipeline](../04-rag/rag-pipeline.md). For long repeated prompts, try [prompt caching](../01-llm-fundamentals/llm-apis.md) before training; see also [cost](../07-production/cost.md).

### LoRA at survival depth

Full fine-tuning updates all N billion weights — multi-GPU memory and a full copy per task.

**LoRA (Low-Rank Adaptation)** freezes base weights `W` and learns `ΔW = BA`, where `A` and `B` are small matrices of rank `r` (typically 8–64) injected into attention and MLP layers. Task adaptations are intrinsically low-rank, so a tiny `Δ W` captures them. Libraries also expose **`lora_alpha`**: the update is scaled by `α / r`. Rank is capacity; alpha is strength. Common starts: `α = r` or `2r`; then let holdout metrics decide.

Trainable parameters drop to roughly 0.1–1% of the model; the artifact is tens to hundreds of MB. **Merge** `BA` into `W` for zero inference overhead, or keep adapters separate for hot-swap — vLLM serves multiple LoRAs on one base.

**QLoRA** quantizes the frozen base to 4-bit (**NF4** — NormalFloat4), keeps adapters in higher precision, and backpropagates through the quantized weights. A 65–70B-class fine-tune fits a single ~48GB GPU with near full-precision PEFT quality. Default self-serve recipe: 4-bit base + rank ~16.

The family name is **PEFT** (parameter-efficient fine-tuning). Hugging Face `peft` is the library surface most stacks wrap (TRL, Axolotl, Unsloth).

!!! tip "Key insight"

    The trainable object is a **small adapter**, not a new model. Version the adapter plus dataset hash — not a mystery checkpoint folder.

### The practical pipeline

**Data prep dominates.** About 500–2,000 curated pairs typically beat 50K scraped ones. Prefer production traffic, teacher outputs, and hand-written gold. Deduplicate; hold out a test split *before* training.

**Baseline first.** Score base and prompted frontier on that holdout. Without it, "the fine-tune helped" is vibes ([evals and testing](../07-production/evals-and-testing.md)).

**Train.** QLoRA via `peft`/TRL, Unsloth, Axolotl, or a hosted fine-tuning API when you trade control for zero training infra. Hosted surfaces change — as of 2026 some major APIs are winding fine-tuning platforms down. Few epochs; if train loss collapses while holdout stalls, you are memorizing.

**Eval after on the same set.** Target metrics up, off-task not collapsed. **Catastrophic forgetting** is degraded general behavior after a task-specific train — only measurement proves it. Version the adapter with its dataset hash; retrain when base or data changes.

### Distillation

**Distillation** means generating pairs with a large teacher and fine-tuning a small student on them. Strongest commercial case: roughly 10× cheaper and 2–5× faster on a narrow route the frontier already handles. Check provider terms — some ban training on outputs.

!!! warning "Common misconception"

    "We fine-tuned on our wiki, so we don't need RAG." Weights lack citations, per-doc ACLs, and cheap refreshes. Fine-tune for how answers should look; retrieve for what is true today.

## The flows

| Flow | When | What breaks it |
|---|---|---|
| **Prompt-only** — prompt + few-shot → eval → ship | Behavior holds | Training before exhausting prompts |
| **RAG-for-knowledge** — index → retrieve → cite | Missing/stale/private facts | Stuffing docs into weights |
| **Behavior fine-tune** — curated pairs → baseline → LoRA → same eval + off-task → version | Format/tone/skill will not stick | Too little data; no holdout |
| **Distillation** — teacher pairs → small student | Narrow high-volume route | Open-ended tasks; ToS bans |
| **Compose** — fine-tuned behavior + RAG + prompt | Jargon *and* living docs | Eval model alone; pipeline regresses |
| **Lifecycle retrain** — drift → retrain → canary | Rules moved, weights frozen | One-off notebook; base deprecated |

## A worked example

On [the governed enterprise platform](../index.md#the-running-example), two failures appear together.

**Failure A — knowledge.** Policy thresholds change quarterly. Without retrieval the model invents plausible numbers. **Fix: RAG.** Upsert new PDF chunks; old numbers leave the index; citations appear for auditors.

**Failure B — behavior at volume.** Ticket triage must emit `{priority, queue, pii_flags[], summary}` with house rules. Frontier does this with a long prompt, but volume is high (illustrative: tens of thousands of tickets/day). A small prompted model drifts on edges.

**Distillation + LoRA path** (illustrative numbers):

1. Teacher + rubric on 2,000 tickets → ~96% schema-valid, ~91% priority agreement with humans.
2. Generate pairs on 3,000 sanitized tickets; drop bad JSON; **hold out 400** before training.
3. Untuned 8B + long prompt on the 400 → ~70% schema-valid, ~62% priority.
4. QLoRA rank ~16, few epochs; stop before loss → 0. Often under an hour on one GPU-class machine.
5. Same 400 + off-task suite: aim ≥90% schema-valid, ≥85% priority, off-task not collapsed.
6. Serve merged for one route, or multi-LoRA via vLLM. Gateway `triage` → student; policy Q&A stays RAG + workhorse.

If frontier triage is roughly $0.01–0.03/ticket and the student is ~10× cheaper, at 20k tickets/day route savings dominate training (often tens of dollars of GPU time). **Ongoing** cost is data, evals, and retrain. If triage also attaches retrieved notes, eval the **composed** system — a terse-JSON fine-tune can worsen long-context RAG.

!!! warning "What each omitted stage looks like in production"

    - **Fine-tune policies instead of RAG** → wrong thresholds after the next revision; no auditor citation.
    - **No baseline / train on eval** → coin-flip retrains and leaderboard self-deception.
    - **50K scraped pairs** → loses to 500 curated ones.
    - **Skip off-task check** → triage perfect; shared general route degraded.
    - **One-off notebook** → unreproducible when the base is deprecated.
    - **Ignore teacher ToS** → legal blocks distillation.

## Production concerns

You own a **model lifecycle**. A fine-tune pins a base snapshot; when it is deprecated, re-run a reproducible pipeline (data, config, eval set), not a notebook ([choosing models](choosing-models.md)). Every retrain widens the regression surface — gate on evals and canary live traffic ([evals](../07-production/evals-and-testing.md), [reliability](../07-production/reliability.md)).

**Serving is a product choice.** Merged adapters: zero overhead, one artifact. Multi-LoRA (vLLM): one base in memory, adapter per request — right for many tenants or tasks ([open source & self-hosting](open-source-self-hosting.md)).

**Cost is inverted.** Training is often tens of dollars with QLoRA; recurring cost is curation, evals, and retrains ([cost](../07-production/cost.md)). Behavior freezes while the domain moves — schedule refresh + retrain ([observability](../07-production/observability.md)). Always eval the composed system: structured-output fine-tunes can harm long RAG context.

## Common drill-downs

**Rank vs alpha — which first?**
Rank sets capacity; alpha scales the update (`α / r`). Barely moving → raise alpha or train longer before jumping rank. Overfit or off-task drop → lower rank/alpha, fewer epochs, more diverse data. Start `r ∈ {8,16,32}`, `α ≈ r` or `2r`.

**Merge or multi-LoRA?**
Merge for one stable route that owns the GPU. Multi-LoRA when many tones or tenants share a base. Merging early means multiple full models or reload thrashing the moment a second adapter appears.

**When is full fine-tuning justified?**
Rarely. Only if PEFT plateaus on a skill that needs high-rank updates across most layers and you accept a full checkpoint per task. Try higher rank and more target modules first.

**How do you catch catastrophic forgetting cheaply?**
Keep a fixed off-task pack (general instructions, unrelated tasks, shared routes). Run before and after every train. A large drop blocks ship even if the target task looks perfect.

**Hosted API vs self-serve LoRA?**
Hosted: zero GPU ops, less control, provider deprecation calendar. Self-serve open weights + PEFT: portable adapters and multi-LoRA, you own ops. The decision is lock-in, not science.

## Test yourself

??? question "A stakeholder says 'fine-tune on our Confluence export so it knows our product.' What do you recommend, and why mechanically?"

    RAG: chunk, embed, retrieve, cite. Fine-tuning shifts response distributions; it does not store retrievable facts, gives no attribution, and goes stale immediately — each refresh is a retrain, not an index upsert. Fine-tune later only if tone or format still fail with good retrieved context.

??? question "Your LoRA model hits 99% on train after many epochs and 71% on holdout. What happened, and what knobs do you turn?"

    Overfitting. Fewer epochs, lower rank or alpha, more diverse curated data (not duplicates), early stop on holdout. Prefer 500–2,000 high-quality pairs over 50K scraped near-duplicates. Re-check off-task metrics.

??? question "Distillation matches schema validity but product says it misses the big model's nuance. How do you diagnose?"

    Student may match format while under-fitting rare edges missing from teacher pairs. Compare teacher vs student confusion on the holdout; upsample hard cases; try a larger student; or cascade low-confidence to frontier. Audit teacher labels too — a biased teacher freezes the bias.

??? question "Why is QLoRA the default self-serve recipe for a 70B-class base?"

    Full FT needs optimizer state ~2–4× model size and a full copy per task. QLoRA freezes a 4-bit NF4 base, trains small high-precision LoRA adapters (~0.1–1% params), and fits 65–70B-class work on one ~48GB GPU with near-parity PEFT quality. Artifact stays a small swappable adapter.

??? question "You merged a LoRA and shipped. Two teams now need different tones on the same base. What serving shape should you have used?"

    Multi-LoRA: one base in memory, adapter per request (vLLM). Merge forks weights per tone — multiple full models or reloads. Keep base + adapters versioned; route by tenant or task.

## Go deeper

- [LoRA (arXiv 2106.09685)](https://arxiv.org/abs/2106.09685) — low-rank updates and merge-at-inference.
- [QLoRA (arXiv 2305.14314)](https://arxiv.org/abs/2305.14314) — NF4, double quantization, paged optimizers; 65B on one 48GB GPU.
- [Hugging Face PEFT](https://huggingface.co/docs/peft) — standard LoRA/QLoRA library surface.
- [vLLM LoRA adapters](https://docs.vllm.ai/en/latest/features/lora/) — multi-adapter serving and per-request selection.
- [Unsloth docs](https://unsloth.ai/docs) — practical local QLoRA (claims ~2× faster / ~70% less VRAM; re-measure on your hardware).
- [LoRA & QLoRA Explained — Entry Point AI](https://www.youtube.com/watch?v=t1caDsMzWBk) — rank/alpha intuition without the papers first.

## Where this connects

- [Choosing models](choosing-models.md) — distillation targets a cheaper rung; route the student only where evals clear.
- [Open source & self-hosting](open-source-self-hosting.md) — adapters need a serving stack; multi-LoRA on vLLM is the multi-task pattern.
- [The RAG pipeline](../04-rag/rag-pipeline.md) — knowledge stays in the index; fine-tunes supply behavior on top.
- [Evals and testing](../07-production/evals-and-testing.md) — baseline → post-train → canary is the only honest proof.
