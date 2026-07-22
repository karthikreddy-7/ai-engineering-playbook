# Fine-Tuning

> RAG vs fine-tuning done properly; when fine-tuning actually wins; LoRA at survival depth.

## The interview answer

The clean framing: **fine-tuning changes behavior, RAG changes knowledge.** Fine-tuning adjusts the model's weights so it reliably produces a particular style, format, or skill — it is terrible at injecting facts (limited capacity, no source attribution, stale the day training ends). RAG injects facts at inference time from an updatable index — it is terrible at changing how the model behaves. They are not competitors; they compose: a common production system is a fine-tuned small model (behavior) sitting on top of a retrieval pipeline (knowledge).

The decision sequence is: **prompt → RAG → fine-tune → distill.** Exhaust prompting first (cheapest iteration loop), add RAG when the failure is missing/stale knowledge, and reach for fine-tuning only when prompting demonstrably can't hold the behavior — or when you want to compress a big model's behavior on a narrow task into a small, cheap, fast model. Fine-tuning wins on: consistent output format/tone at scale, narrow repeated tasks, domain vocabulary/jargon, and cost/latency reduction via distillation. It loses on: fresh or changing facts, anything needing auditability/citations, small datasets (under a few hundred good examples you'll overfit), and broad open-ended tasks where the base model's generality is the point.

Mechanically, almost nobody full-fine-tunes anymore: **LoRA** trains tiny low-rank adapter matrices (~0.1–1% of parameters) on a frozen base model, and **QLoRA** does the same over a 4-bit-quantized base — which is how a 70B-class fine-tune fits on a single GPU. The work is 80% data curation and evals, 20% training.

## How it actually works

### The decision table

| Signal | Reach for |
|---|---|
| Answers wrong because facts are missing/stale | RAG — updatable, citable, no training |
| Output format/tone drifts despite a tuned prompt | Fine-tune — bakes the behavior in |
| Narrow task, huge volume, frontier model too slow/expensive | Distill: generate outputs with the big model, fine-tune a small one on them |
| Domain jargon misread (medical, legal, internal codenames) | Fine-tune (vocabulary/style) + RAG (the actual documents) |
| Need to explain *why* the model said X | RAG — retrieved sources are inspectable; weights are not |
| < a few hundred quality examples | Don't fine-tune yet — prompt + few-shot, collect data |
| Long system prompt repeated on every call | First try prompt caching (~90% input discount); fine-tuning to shorten prompts is the fallback |

Why fine-tuning fails at knowledge, mechanically: gradient updates on a few thousand examples can shift response *distributions* but can't reliably store retrievable facts the way a search index does; new facts also start going stale immediately, and each refresh is a training run instead of an index upsert.

### LoRA at survival depth

Full fine-tuning updates all N billion weights — needs optimizer state ~2–4x model size in GPU memory, produces a full model copy per task. **LoRA (Low-Rank Adaptation)** instead freezes the base weights W and learns an additive update ΔW = B·A, where A and B are two small matrices of rank r (typically 8–64) injected into attention/MLP layers. The insight from the paper: task adaptations are intrinsically low-rank, so a tiny ΔW captures them.

Why it's cheap, concretely:
- Trainable parameters drop to ~0.1–1% of the model → optimizer memory shrinks proportionally; training runs on one GPU instead of a cluster.
- The artifact is an adapter of tens–hundreds of MB, not a multi-GB model copy — you can store one per task/customer and hot-swap them on a shared base (vLLM serves multiple LoRA adapters concurrently).
- At inference you can merge B·A into W — zero added latency — or keep adapters separate for swapping.

**QLoRA** adds: quantize the frozen base to 4-bit (NF4), keep the LoRA adapters in higher precision, backpropagate through the quantized weights. Memory for a 65–70B fine-tune drops to a single ~48GB GPU with near-parity quality. This is the default recipe in 2026: 4-bit base + LoRA rank ~16.

### The practical pipeline

1. **Data prep — this dominates.** 500–2,000 curated prompt→response examples in chat format typically beat 50K scraped ones. Sources: real production traffic (best), frontier-model outputs on your prompts (distillation), hand-written gold examples. Deduplicate, filter failures, hold out a test split *before* looking at anything.
2. **Baseline evals first.** Score the base model (and the prompted frontier model) on your eval set — otherwise "the fine-tune helped" is vibes.
3. **Train.** QLoRA via HF `peft`/TRL, Unsloth, Axolotl, or a provider's hosted fine-tuning API (OpenAI, Gemini offer hosted tuning; you trade control for zero infra). Typical run: under an hour on one GPU for a small model. Few epochs; watch for the loss going to zero (memorization).
4. **Eval after — same set.** Check the target behavior improved *and* general capability didn't regress (catastrophic forgetting shows up as degraded off-task performance; low LoRA rank and few epochs mitigate).
5. **Ship + monitor.** Version the adapter with its dataset hash; re-run evals when the base model or data changes. Retraining cadence is your "knowledge staleness" analog.

### Distillation (mention level)

Distillation = transferring a large model's behavior on a task into a small model, in practice by generating training pairs with the teacher and fine-tuning the student on them. It's the strongest commercial case for fine-tuning in 2026: cut inference cost by ~10x and latency by ~2–5x on a narrow route the frontier model already handles — e.g. frontier-quality ticket triage served by a fine-tuned 8B model. Check provider ToS: some restrict using outputs to train competing models.

## Production concerns

- **You own the model lifecycle now**: a fine-tune pins you to a base-model snapshot. When the provider deprecates it (or the open-weight base is superseded), you re-run the pipeline — so the pipeline must be reproducible (versioned data, config, eval set), not a one-off notebook.
- **Regression surface widens**: every retrain can silently regress an untested behavior. Gate deploys on the eval suite; canary the new adapter against live traffic.
- **Serving**: merged adapters = zero latency overhead, one artifact per task; unmerged multi-LoRA serving (vLLM) = one base model in memory, per-request adapter choice — the economical path for many tenants/tasks.
- **Cost shape**: training is cheap (often tens of dollars of GPU time with QLoRA); the recurring costs are data curation, eval maintenance, and retrains. Hosted fine-tuning APIs also add a per-token inference premium over the base model.
- **Drift**: the fine-tuned behavior is frozen while your domain moves. Monitor output-quality metrics in prod; schedule data refresh + retrain rather than waiting for user complaints.
- **Composition gotcha**: a model fine-tuned for terse structured output may get *worse* at consuming long RAG context or verbose reasoning. Eval the composed system (fine-tune + retrieval + prompt), not the model in isolation.

## Questions they ask

**Q: RAG or fine-tuning?**
Wrong question as posed — they solve different failures. Missing/stale facts → RAG (updatable, citable). Unreliable style/format/skill → fine-tune (weights hold behavior). Production systems compose both. Sequence: prompt → RAG → fine-tune → distill.

**Q: Why can't fine-tuning teach the model our product docs?**
A few thousand gradient steps shift behavior distributions but don't reliably store retrievable facts; there's no attribution, updates require retraining, and hallucination risk stays. An index handles facts; that's RAG's job.

**Q: Explain LoRA to me.**
Freeze the base weights; learn a low-rank additive update ΔW = B·A (rank ~8–64) on attention/MLP layers — about 0.1–1% of parameters. Near-full-fine-tune quality at a fraction of memory/compute; artifact is a small swappable adapter that can be merged for zero inference overhead.

**Q: What does QLoRA add?**
Quantizes the frozen base to 4-bit (NF4) and trains LoRA adapters on top, backpropagating through the quantized weights. Cuts memory ~4x further — a 65–70B fine-tune fits one 48GB GPU with near-parity quality. The default recipe today.

**Q: When does fine-tuning actually beat prompting?**
When the behavior must hold across millions of calls where prompts drift (strict format/tone), when the task is narrow and repeated (classification with house rules, domain extraction), and when distilling a frontier model into a small one for 10x cost/latency wins. Only after prompting has been genuinely exhausted — prompt iteration is minutes, a fine-tune cycle is days.

**Q: How much data do you need?**
Quality over quantity: ~500–2,000 curated, deduplicated examples for style/format tasks; more for skill acquisition. Below a few hundred, few-shot prompting usually wins. Always split a held-out test set before training.

**Q: How do you know the fine-tune worked?**
Same eval set before and after: target-task metrics up, off-task/general metrics not down (catastrophic forgetting check), plus a live canary. No baseline, no claim.

**Q: What's distillation and when do you use it?**
Generate training pairs with a big teacher model, fine-tune a small student on them. Use when a narrow, high-volume route is proven on the frontier model and you want ~10x cheaper, faster serving at equivalent on-task quality. Mind provider terms on training from outputs.

## Go deeper

- [LoRA: Low-Rank Adaptation of Large Language Models (arXiv 2106.09685)](https://arxiv.org/abs/2106.09685) — the original paper; §4 has the method in two equations.
- [QLoRA: Efficient Finetuning of Quantized LLMs (arXiv 2305.14314)](https://arxiv.org/abs/2305.14314) — 4-bit NF4 + paged optimizers; why 65B fits on one GPU.
- [Hugging Face PEFT documentation](https://huggingface.co/docs/peft) — the standard library for LoRA/QLoRA adapters in practice.
- [Unsloth docs](https://unsloth.ai/docs) — fastest practical path to a local QLoRA fine-tune (~2x faster, ~70% less VRAM).
- [LoRA & QLoRA Fine-tuning Explained In-Depth — Entry Point AI](https://www.youtube.com/watch?v=t1caDsMzWBk) — the go-to conceptual explainer, including rank/alpha intuition.
- [LoRA: Low-Rank Adaptation of Large Language Models — Explained visually + PyTorch code from scratch — Umar Jamil](https://www.youtube.com/watch?v=PXWYUTMt-AU) — the math and a from-scratch implementation.
