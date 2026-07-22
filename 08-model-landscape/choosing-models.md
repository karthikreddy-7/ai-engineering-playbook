# Choosing Models

> The proprietary landscape (Claude / GPT / Gemini), capability vs cost vs latency, reasoning models, model routing.

## The interview answer

Model choice is a requirements problem, not a leaderboard problem. I evaluate along six axes: **capability** (can it do the task at all — verified on my own eval set, not benchmarks), **cost** (input/output per million tokens, which diverge 100x between the cheapest and priciest mainstream models), **latency** (time-to-first-token and tokens/sec — reasoning models add seconds-to-minutes of thinking before output), **context length** (do I need 1M tokens, or is 200K plenty), **modality** (vision, audio, PDF ingestion), and **constraints** (data residency, retention policy, rate limits, provider SLA).

The practical process: start with a frontier model to prove the task is solvable, build a small eval set from real traffic, then walk *down* the price ladder until quality degrades below the bar. Most production traffic ends up on mid-tier models (Claude Sonnet, GPT mid-tier, Gemini Flash) because the frontier premium — 2–10x on price, plus latency — only pays for the hardest 10–20% of requests. That insight leads directly to **routing**: classify requests by difficulty and send each to the cheapest model that clears the quality bar.

Two more points interviewers want to hear: benchmarks mislead (contamination, task mismatch — trust your own evals), and reasoning/extended-thinking modes are a dial, not a model family — you pay thinking tokens at output rates and add latency, so you enable them per-request only where multi-step correctness matters.

## How it actually works

### The landscape as of July 2026

Each major provider ships a three-tier ladder: a frontier model, a balanced workhorse, and a cheap/fast model. Prices are per million tokens (input/output), from provider docs as of July 2026 — always re-check, this table ages in weeks:

| Provider | Frontier | Workhorse | Cheap/fast |
|---|---|---|---|
| Anthropic | Claude Fable 5 — $10/$50, 1M ctx, thinking always on | Claude Opus 4.8 — $5/$25; Claude Sonnet 5 — $3/$15 (intro $2/$10 through Aug 2026), both 1M ctx | Claude Haiku 4.5 — $1/$5, 200K ctx |
| OpenAI | GPT-5.6 Sol — $5/$30; GPT-5.5 Pro — $30/$180 (deep-reasoning tier) | GPT-5.6 Terra — $2.50/$15 | GPT-5.6 Luna — $1/$6; all ~1M ctx |
| Google | Gemini 3.1 Pro — $2/$12 ($4/$18 above 200K input) | Gemini 3.5 Flash — $1.50/$9, 1M ctx | Gemini Flash-Lite tiers — several times cheaper than Flash |
| Open-weight via API | DeepSeek V4 ~$0.14/$0.28 — an order of magnitude below any proprietary tier | | |

Mechanics that matter beyond the sticker price:

- **Output tokens cost 3–6x input tokens** — a summarization task (big input, small output) and a generation task (small input, big output) have very different cost profiles on the same model.
- **Cached input is ~10x cheaper** (all three providers offer prompt/context caching); batch APIs give a flat ~50% discount for async workloads.
- **Long-context surcharges exist**: Gemini 3.1 Pro doubles input price above 200K tokens; OpenAI applies a multiplier above ~272K. A "1M context window" is not flat-priced.
- **Rough capability picture** (July 2026, per cross-benchmark aggregators): Claude leads frontier coding/agentic work (Fable 5 ~95% SWE-bench Verified), Gemini leads scientific/abstract reasoning benchmarks, GPT leads computer use, DeepSeek leads price-performance. This shifts every release cycle — the *framework* is what you defend in an interview, not the ranking.

### Reasoning / extended-thinking models

Reasoning models spend tokens "thinking" before answering. Mechanism: the model generates a (usually hidden or summarized) chain of thought, billed at **output-token rates**, then produces the visible answer. Three consequences: cost is dominated by thinking tokens you never see, latency grows from hundreds of ms to seconds or minutes, and quality improves specifically on multi-step tasks (math, debugging, planning, agentic tool loops) — not on lookups or classification.

Modern APIs expose this as a dial rather than a separate model: Anthropic's adaptive thinking with an `effort` parameter (low → max), OpenAI's reasoning-effort settings, Gemini's thinking budgets. Worth it when: agentic coding, complex extraction, plan-then-execute loops. Not worth it when: classification, simple RAG answers, latency-sensitive chat — there you pay 2–10x for no measurable gain. Decide with an A/B on your eval set, per route.

### Why leaderboards mislead, and what to do instead

- **Contamination**: benchmark questions leak into training data (they're on the public internet), so scores measure memorization, not generalization. Vendors also tune for headline benchmarks.
- **Task mismatch**: MMLU-style multiple choice predicts nothing about your JSON-extraction accuracy or agent-loop reliability. SWE-bench predicts coding-agent skill, not summarization tone.
- **Arena-style rankings** (crowd pairwise votes) measure *pleasing single-turn chat answers* — style, length, formatting — not correctness on your domain.
- **What to do**: build a 50–200 example eval set from real production traffic, with graded rubrics (exact-match where possible, LLM-as-judge where not). Re-run it on every candidate model and every provider version bump. This is a few hours of work that replaces every leaderboard argument. Use leaderboards only for shortlisting candidates.

### Model routing in practice

- **Static routing** (most common): route by request type — classification → cheap model, agent loop → frontier model. Configured in code; zero added latency.
- **Dynamic routing**: a small classifier (or the cheap LLM itself) scores request difficulty, escalates hard ones. Adds one cheap call (~100ms) but captures long-tail difficulty.
- **Cascade / fallback**: try the cheap model, validate the output (schema check, judge, confidence heuristic), retry on a stronger model on failure. Works when validation is cheap and failure is detectable.
- Keep provider abstraction thin (a gateway or your own adapter layer) so a routing table change doesn't mean a code change. Note routing interacts with prompt caching: caches are per-model, so a request bouncing between models never gets warm-cache pricing.

## Production concerns

- **Model deprecations are your problem**: providers retire models on ~6–18 month cycles (pinned snapshots → deprecation notice → 404). Pin exact model IDs, subscribe to deprecation notices, and keep the eval set ready so a forced migration is a re-run, not a research project.
- **Version drift**: even a same-name model update can shift behavior (verbosity, tool-call rate, refusals). Re-run evals on every model change; never point production at an auto-updating alias without a canary.
- **Cost observability**: log input/output/cached token counts per request and per route. The most common cost bug is a bloated prompt (unbounded history, duplicated context) discovered only on the invoice.
- **Rate limits and quotas** are per-model and per-tier. Routing to a cheaper model also moves you to a different quota pool — useful as an overflow valve during traffic spikes or provider incidents.
- **Multi-provider fallback**: for uptime-critical paths, keep a second provider integrated and eval-verified. Prompts don't transfer perfectly — budget for prompt re-tuning, not just an SDK swap.
- **Data residency/retention**: some frontier models require minimum data-retention terms; regulated workloads may need region-pinned inference or zero-retention agreements — this can eliminate a model regardless of capability.

## Questions they ask

**Q: How would you choose a model for a new feature?**
Prove feasibility on a frontier model, build an eval set from real examples, then step down the price ladder until quality drops below the bar. Choose per-route, not per-app — and re-evaluate on a schedule because the landscape shifts monthly.

**Q: When is a reasoning/extended-thinking model worth it?**
When the task is multi-step and correctness-sensitive: agentic coding, planning, hard extraction. Thinking tokens bill at output rates and add seconds of latency, so an A/B on your evals must show a gain that justifies 2–10x cost. Never for classification or simple RAG.

**Q: Why not just pick the top model on the leaderboard?**
Contamination and task mismatch: public benchmarks leak into training data, and MMLU/arena scores don't predict your task. Leaderboards shortlist candidates; your own evals decide.

**Q: How do you cut LLM costs without hurting quality?**
In order of leverage: route easy traffic to cheaper models, cache stable prompt prefixes (~90% input discount), trim prompts (history windowing, tighter RAG top-k), batch async work (50% off), and only then consider fine-tuning a small model on the distilled task.

**Q: What breaks when you swap model A for model B?**
Tone/verbosity, tool-calling eagerness, JSON escaping quirks, refusal boundaries, token counts (tokenizers differ — same text, different bill), and prompt-cache invalidation. Treat a model swap as a deploy: eval run + canary.

**Q: Design a router for a support chatbot.**
Cheap model handles the ~80% FAQ tier; a lightweight intent/difficulty classifier escalates multi-step or high-stakes tickets to the workhorse tier; agentic actions (refunds, account changes) go to the frontier tier with tool use. Validate outputs and cascade upward on schema/judge failure; log route decisions for offline eval.

**Q: What does "1M context window" actually buy you?**
The ability, not the advisability: long-context recall degrades in the middle, input cost scales linearly (with surcharges past ~200K on some providers), and latency grows. RAG over a curated subset usually beats stuffing the window; use long context for genuinely holistic tasks (whole-repo reasoning, long transcripts).

## Go deeper

- [Anthropic — Models overview](https://platform.claude.com/docs/en/about-claude/models/overview) — current Claude tiers, pricing, context/output limits.
- [OpenAI — Models](https://developers.openai.com/api/docs/models) — current GPT tiers and pricing.
- [Google — Gemini API models](https://ai.google.dev/gemini-api/docs/models) — current Gemini stable/preview lineup.
- [Artificial Analysis — Models](https://artificialanalysis.ai/models) — independent cross-model comparison of intelligence, price, speed, latency, and context.
- [Arena (formerly LMArena)](https://arena.ai/) — crowdsourced pairwise model rankings; useful for shortlisting, read with the caveats above.
- [[1hr Talk] Intro to Large Language Models — Andrej Karpathy](https://www.youtube.com/watch?v=zjkBMFhNj_g) — the canonical mental model for what these systems are and where they're headed.
