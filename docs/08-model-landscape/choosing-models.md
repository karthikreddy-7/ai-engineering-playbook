# Choosing Models

> The proprietary landscape (Claude / GPT / Gemini), capability vs cost vs latency, reasoning models, model routing.

!!! info "Prerequisites"

    - [Tokens & Context Windows](../01-llm-fundamentals/tokens-and-context.md) — pricing and context limits are token mechanics first.
    - [LLM APIs](../01-llm-fundamentals/llm-apis.md) — caching, batch, and usage fields change the real cost of a model choice.
    - [Evals and Testing](../07-production/evals-and-testing.md) — model selection is an eval problem, not a leaderboard problem.
    - [Cost](../07-production/cost.md) — routing and tiering are the largest structural cost levers after caching.

## The intuition

Picking a model is less like buying the "best" laptop and more like staffing a help desk. You would not put your most expensive senior engineer on every password-reset ticket — and you would not put a junior alone on a multi-system incident that needs judgment under ambiguity. You staff by **difficulty of the work**, not by prestige of the title.

Frontier models are the seniors: they clear the hardest tasks, but they cost more, take longer, and are wasted on easy traffic. Mid-tier and cheap/fast models are the rest of the desk: they handle the bulk of volume once you know the task is in bounds. The durable skill is not memorizing this month's product names — it is building a small eval set, proving the task is solvable, then walking *down* the price ladder until quality drops below your bar, and routing each request to the cheapest model that still clears it.

!!! tip "Key insight"

    Model choice is a requirements problem, not a leaderboard problem. Benchmarks shortlist candidates; **your own eval set decides**. The ranking that matters is "cheapest model that passes *our* quality bar on *our* traffic" — and that ranking shifts every release cycle.

## Why it exists

Without a decision framework, teams default to one of three bad equilibria:

1. **Always use the frontier model.** Quality feels safe, but easy traffic pays a 2–10× premium and often worse latency. Unit economics break as volume grows.
2. **Always use the cheapest model.** Classification and FAQ look fine until multi-step tool use, hard extraction, or agent loops quietly fail — and failures look fluent.
3. **Chase the leaderboard.** Public scores measure memorization and chat style more than your JSON schema adherence, RAG faithfulness, or tool-loop reliability. You ship on a number that does not predict production.

The constraints that force a real process:

1. **Capability is task-specific.** A model that leads coding agents may not lead scientific reasoning or terse structured extraction. "Best model" without a task is meaningless.
2. **Price and latency are multi-dimensional.** Input vs output pricing diverges; reasoning modes bill thinking tokens at output rates; long-context surcharges kick in above ~200K on some providers; cache and batch change the bill by ~10× and ~2×.
3. **The landscape rots weekly.** Names, prices, and context windows in any static table age in weeks. What must survive is the *process*: eval set → walk down the ladder → route by difficulty → re-run on every version bump.
4. **Constraints can veto capability.** Data residency, retention policy, rate limits, and provider SLA can eliminate a model that wins every benchmark.

The alternatives lose. **Picking once and forgetting** fails at the next deprecation. **A/B without a rubric** optimizes for vibe. **Routing without validation** sends hard tickets to a model that cannot finish them. Choosing models exists as engineering so cost, latency, and quality are deliberate per route — not accidental side effects of whoever set the default string last quarter.

## The core idea

Model choice is a requirements problem, not a leaderboard problem. Evaluate along six axes: **capability** (can it do the task at all — verified on your own eval set, not benchmarks), **cost** (input/output per million tokens, which diverge 100x between the cheapest and priciest mainstream models), **latency** (time-to-first-token and tokens/sec — reasoning models add seconds-to-minutes of thinking before output), **context length** (do you need 1M tokens, or is 200K plenty), **modality** (vision, audio, PDF ingestion), and **constraints** (data residency, retention policy, rate limits, provider SLA).

The practical process: start with a frontier model to prove the task is solvable, build a small eval set from real traffic, then walk *down* the price ladder until quality degrades below the bar. Most production traffic ends up on mid-tier models (Claude Sonnet, GPT mid-tier, Gemini Flash) because the frontier premium — 2–10x on price, plus latency — only pays for the hardest 10–20% of requests. That insight leads directly to **routing**: classify requests by difficulty and send each to the cheapest model that clears the quality bar.

Two more points that matter in practice: benchmarks mislead (contamination, task mismatch — trust your own evals), and reasoning/extended-thinking modes are a dial, not a model family — you pay thinking tokens at output rates and add latency, so you enable them per-request only where multi-step correctness matters.

## How it actually works

The durable shape of every provider lineup is a **three-tier ladder** — frontier, workhorse, cheap/fast — plus optional open-weight APIs that undercut proprietary tiers on price. Names and dollars change; the ladder and the selection process do not.

```mermaid
flowchart TD
    REQ["incoming request"] --> FEAS{"task proven<br/>solvable?"}
    FEAS -->|"no — first time"| FRONT["frontier model<br/>prove feasibility"]
    FEAS -->|"yes — production path"| ROUTE{"route by<br/>difficulty"}
    FRONT --> EVAL["build / run<br/>eval set"]
    EVAL --> WALK["walk down<br/>price ladder"]
    WALK --> ROUTE
    ROUTE -->|"easy FAQ · classify"| CHEAP["cheap / fast tier"]
    ROUTE -->|"typical RAG · chat"| WORK["workhorse tier"]
    ROUTE -->|"agent · hard multi-step"| HARD["frontier tier<br/>+ optional thinking"]
    CHEAP --> VAL{"schema / judge<br/>/ confidence OK?"}
    WORK --> VAL
    HARD --> VAL
    VAL -->|"yes"| OUT["return answer<br/>log route + usage"]
    VAL -->|"no — cascade"| HARD
    FAIL["leaderboard-only pick<br/>or auto-updating alias"] -.->|"silent quality drift"| OUT

    classDef primary fill:#4C5BD4,stroke:#3644B0,color:#ffffff,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px
    class FRONT,WALK,CHEAP,WORK,HARD,VAL primary
    class REQ,FEAS,ROUTE support
    class EVAL,OUT store
    class FAIL danger
```

### The landscape as of July 2026

Each major provider ships a three-tier ladder: a frontier model, a balanced workhorse, and a cheap/fast model. Prices are per million tokens (input/output), from provider docs as of July 2026 — always re-check, this table ages in weeks:

| Provider | Frontier | Workhorse | Cheap/fast |
|---|---|---|---|
| Anthropic | Claude Fable 5 — $10/$50, 1M ctx, thinking always on | Claude Opus 4.8 — $5/$25; Claude Sonnet 5 — $3/$15 (intro $2/$10 through Aug 2026), both 1M ctx | Claude Haiku 4.5 — $1/$5, 200K ctx |
| OpenAI | GPT-5.6 Sol — $5/$30; GPT-5.5 Pro — $30/$180 (deep-reasoning tier) | GPT-5.6 Terra — $2.50/$15 | GPT-5.6 Luna — $1/$6; all ~1M ctx |
| Google | Gemini 3.1 Pro — $2/$12 ($4/$18 above 200K input) | Gemini 3.5 Flash — $1.50/$9, 1M ctx | Gemini Flash-Lite tiers — several times cheaper than Flash |
| Open-weight via API | DeepSeek V4 ~$0.14/$0.28 — an order of magnitude below any proprietary tier | | |

Mechanics that matter beyond the sticker price:

- **Output tokens cost 3–6x input tokens** — a summarization task (big input, small output) and a generation task (small input, big output) have very different cost profiles on the same model. See [cost](../07-production/cost.md).
- **Cached input is ~10x cheaper** (all three providers offer prompt/context caching); batch APIs give a flat ~50% discount for async workloads. Mechanics in [LLM APIs](../01-llm-fundamentals/llm-apis.md).
- **Long-context surcharges exist**: Gemini 3.1 Pro doubles input price above 200K tokens; OpenAI applies a multiplier above ~272K. A "1M context window" is not flat-priced.
- **Rough capability picture** (July 2026, per cross-benchmark aggregators): Claude leads frontier coding/agentic work (Fable 5 ~95% SWE-bench Verified), Gemini leads scientific/abstract reasoning benchmarks, GPT leads computer use, DeepSeek leads price-performance. This shifts every release cycle — the *framework* is what you defend, not the ranking.

!!! warning "Common misconception"

    Treating the July 2026 table above as durable truth. Product names, intro discounts, and even which tier is "workhorse" move monthly. Pin the process (eval → walk down → route → re-eval on version bumps). Re-fetch prices from provider docs before any capacity or budget decision.

### Reasoning / extended-thinking models

Reasoning models spend tokens "thinking" before answering. Mechanism: the model generates a (usually hidden or summarized) chain of thought, billed at **output-token rates**, then produces the visible answer. Three consequences: cost is dominated by thinking tokens you never see, latency grows from hundreds of ms to seconds or minutes, and quality improves specifically on multi-step tasks (math, debugging, planning, agentic tool loops) — not on lookups or classification.

Modern APIs expose this as a dial rather than a separate model: Anthropic's adaptive thinking with an `effort` parameter (low → max), OpenAI's reasoning-effort settings, Gemini's thinking budgets. Worth it when: agentic coding, complex extraction, plan-then-execute loops. Not worth it when: classification, simple RAG answers, latency-sensitive chat — there you pay 2–10x for no measurable gain. Decide with an A/B on your eval set, per route. Latency interaction: [latency](../07-production/latency.md).

!!! tip "Key insight"

    Reasoning is a **per-request dial**, not a permanent model upgrade. Enable high effort only on routes where multi-step correctness moves your eval metrics enough to pay for thinking tokens at output rates. Default-on thinking for FAQ traffic is a pure cost and latency tax.

### Why leaderboards mislead, and what to do instead

- **Contamination**: benchmark questions leak into training data (they're on the public internet), so scores measure memorization, not generalization. Vendors also tune for headline benchmarks.
- **Task mismatch**: MMLU-style multiple choice predicts nothing about your JSON-extraction accuracy or agent-loop reliability. SWE-bench predicts coding-agent skill, not summarization tone.
- **Arena-style rankings** (crowd pairwise votes) measure *pleasing single-turn chat answers* — style, length, formatting — not correctness on your domain.
- **What to do**: build a 50–200 example eval set from real production traffic, with graded rubrics (exact-match where possible, LLM-as-judge where not). Re-run it on every candidate model and every provider version bump. This is a few hours of work that replaces every leaderboard argument. Use leaderboards only for shortlisting candidates. Full practice: [evals and testing](../07-production/evals-and-testing.md).

### Model routing in practice

- **Static routing** (most common): route by request type — classification → cheap model, agent loop → frontier model. Configured in code; zero added latency.
- **Dynamic routing**: a small classifier (or the cheap LLM itself) scores request difficulty, escalates hard ones. Adds one cheap call (~100ms) but captures long-tail difficulty.
- **Cascade / fallback**: try the cheap model, validate the output (schema check, judge, confidence heuristic), retry on a stronger model on failure. Works when validation is cheap and failure is detectable.
- Keep provider abstraction thin (a gateway or your own adapter layer) so a routing table change doesn't mean a code change. Note routing interacts with prompt caching: caches are per-model, so a request bouncing between models never gets warm-cache pricing. Gateway-scale design: [design an LLM gateway](../10-system-design/design-llm-gateway.md). Self-hosted tiers in the same router: [open source & self-hosting](open-source-self-hosting.md).

## The flows

| Flow | Sequence | When it applies | What breaks it |
|---|---|---|---|
| **Feasibility first** | Frontier model on real examples → prove the task is solvable → only then optimize cost | New feature, new domain, unknown ceiling | Jumping straight to a cheap model and concluding "LLMs can't do this" |
| **Walk-down selection** | Eval set of 50–200 real cases → score frontier → step to workhorse → step to cheap → stop at last tier above quality bar | Choosing default model per route | No held-out set; optimizing on the same examples you tuned prompts against |
| **Static route table** | Map request type / feature flag → model ID → call | Stable, classifiable traffic (FAQ vs agent vs extraction) | Mis-labeled types; one "default" model for the whole app |
| **Dynamic difficulty route** | Cheap classifier or heuristic scores hardness → pick tier → optional escalate | Mixed traffic with a long hard tail | Classifier bias toward frontier; ~100ms tax on every request without gain |
| **Cascade / validate-up** | Cheap model → schema/judge/confidence check → on fail, workhorse or frontier | Failure is detectable cheaply (JSON schema, policy flags) | Undetectable failures (fluent wrong answers); infinite cascade loops |
| **Thinking dial path** | Route already chosen → set effort/budget high only if multi-step eval demands it | Agentic coding, hard extraction, planning | Default-max thinking on classification/RAG chat |
| **Version / deprecation migrate** | Deprecation notice → re-run same eval suite on successor → canary → cut over | Provider retires pinned IDs every ~6–18 months | Pointing prod at auto-updating aliases with no canary |

## A worked example

Consider [the governed enterprise platform](../index.md#the-running-example): employees ask internal policy questions, some escalate into multi-step tool use (ticket create, access request), and a fraction need agentic actions with human approval on writes. Typical scale: ~10–15k daily users, mixed difficulty.

**Step 1 — Prove solvability.** Take 80 real tickets from last month. Run the frontier workhorse-or-above tier with full tools. Suppose 92% pass a graded rubric (correct citation, correct action proposal, no policy invention). The task is solvable; now optimize.

**Step 2 — Build the eval set.** Hold out 120 examples: 70 FAQ-style, 30 multi-doc synthesis, 20 tool-use / write-path. Rubrics: exact match on structured fields where possible; LLM-as-judge on grounded prose. Split never used for prompt tuning.

**Step 3 — Walk down the ladder** (illustrative mid-2026 workhorse vs cheap numbers from the table above — re-check before budgeting):

| Route class | Share of traffic | Candidate | Pass rate on held-out | Approx $/request shape | Decision |
|---|---|---|---|---|---|
| FAQ / single-policy lookup | ~70% | Cheap/fast tier (~$1/$5 class) | 94% | Input-heavy RAG, small output | Ship on cheap |
| Multi-doc synthesis | ~20% | Workhorse (~$3/$15 class) | 91% | Larger context, medium output | Ship on workhorse |
| Tool-use / agent write path | ~10% | Frontier + thinking dial | 88% at medium effort; 93% at high | Thinking tokens dominate | Frontier + effort high only here |

**Step 4 — Router design.** Static map by intent first (FAQ tag → cheap; "needs tools" → frontier). Optional cascade: if cheap path fails JSON schema or citation-presence check, retry once on workhorse. Log `route`, `model_id`, `tokens`, `cascade_hit` for offline eval.

**Step 5 — Numbers that change the bill.** At 10k requests/day, if *all* traffic sat on a $3/$15 workhorse with ~8k input + 400 output tokens: rough order ~$0.03/request → ~$300/day. After routing ~70% to a $1/$5 class model and enabling thinking only on ~10%: blended cost often drops well below half, with FAQ latency improved (no thinking wait) — provided evals stay above bar.

!!! warning "What each omitted stage looks like in production"

    - **No feasibility pass on frontier** → team concludes the product is impossible when a mid-tier prompt was the real problem — or the reverse: ships on cheap and blames "hallucination" for under-capability.
    - **No own eval set** → every model swap becomes an argument about Artificial Analysis or Arena screenshots; regressions ship as "the new model feels better."
    - **Single model for the whole app** → either the invoice is frontier-everywhere or quality collapses on the hard 10–20%.
    - **Cascade without a stop condition** → retries multiply cost and latency; a broken validator sends everything to frontier.
    - **Thinking always on** → FAQ TTFT jumps from sub-second to multi-second; bill tracks invisible thinking tokens.
    - **Auto-updating model alias** → a silent provider bump changes verbosity and tool-call rate overnight; see [reliability](../07-production/reliability.md) and [observability](../07-production/observability.md).

## Common drill-downs

**How would you choose a model for a new feature?**
Prove feasibility on a frontier model, build an eval set from real examples, then step down the price ladder until quality drops below the bar. Choose per-route, not per-app — and re-evaluate on a schedule because the landscape shifts monthly.

**When is a reasoning/extended-thinking model worth it?**
When the task is multi-step and correctness-sensitive: agentic coding, planning, hard extraction. Thinking tokens bill at output rates and add seconds of latency, so an A/B on your evals must show a gain that justifies 2–10x cost. Never for classification or simple RAG.

**Why not just pick the top model on the leaderboard?**
Contamination and task mismatch: public benchmarks leak into training data, and MMLU/arena scores don't predict your task. Leaderboards shortlist candidates; your own evals decide.

**How do you cut LLM costs without hurting quality?**
In order of leverage: route easy traffic to cheaper models, cache stable prompt prefixes (~90% input discount), trim prompts (history windowing, tighter RAG top-k), batch async work (50% off), and only then consider fine-tuning a small model on the distilled task.

**What breaks when you swap model A for model B?**
Tone/verbosity, tool-calling eagerness, JSON escaping quirks, refusal boundaries, token counts (tokenizers differ — same text, different bill), and prompt-cache invalidation. Treat a model swap as a deploy: eval run + canary.

**Design a router for a support chatbot.**
Cheap model handles the ~80% FAQ tier; a lightweight intent/difficulty classifier escalates multi-step or high-stakes tickets to the workhorse tier; agentic actions (refunds, account changes) go to the frontier tier with tool use. Validate outputs and cascade upward on schema/judge failure; log route decisions for offline eval.

**What does "1M context window" actually buy you?**
The ability, not the advisability: long-context recall degrades in the middle, input cost scales linearly (with surcharges past ~200K on some providers), and latency grows. RAG over a curated subset usually beats stuffing the window; use long context for genuinely holistic tasks (whole-repo reasoning, long transcripts).

## Production concerns

- **Model deprecations are your problem**: providers retire models on ~6–18 month cycles (pinned snapshots → deprecation notice → 404). Pin exact model IDs, subscribe to deprecation notices, and keep the eval set ready so a forced migration is a re-run, not a research project.
- **Version drift**: even a same-name model update can shift behavior (verbosity, tool-call rate, refusals). Re-run evals on every model change; never point production at an auto-updating alias without a canary. Wire into [evals and testing](../07-production/evals-and-testing.md).
- **Cost observability**: log input/output/cached token counts per request and per route. The most common cost bug is a bloated prompt (unbounded history, duplicated context) discovered only on the invoice. Full treatment: [cost](../07-production/cost.md), [observability](../07-production/observability.md).
- **Rate limits and quotas** are per-model and per-tier. Routing to a cheaper model also moves you to a different quota pool — useful as an overflow valve during traffic spikes or provider incidents. See [reliability](../07-production/reliability.md).
- **Multi-provider fallback**: for uptime-critical paths, keep a second provider integrated and eval-verified. Prompts don't transfer perfectly — budget for prompt re-tuning, not just an SDK swap.
- **Data residency/retention**: some frontier models require minimum data-retention terms; regulated workloads may need region-pinned inference or zero-retention agreements — this can eliminate a model regardless of capability. Related: [security](../07-production/security.md), [open source & self-hosting](open-source-self-hosting.md).

## Test yourself

??? question "A product lead says 'just use the top model on the Arena leaderboard for everything.' What three concrete failures does that create, and what do you propose instead?"

    Arena scores reward pleasing single-turn chat — style, length, formatting — not JSON schema adherence, tool-loop reliability, or grounded RAG on internal docs. Always-frontier burns 2–10× on easy traffic and often worse latency. Contamination and task mismatch mean the rank may not transfer to your domain at all. Propose: shortlist two or three candidates from leaderboards, score them on a 50–200 example set from real traffic, walk down the price ladder per route, and re-run on every version bump. Defend the process, not a snapshot ranking.

??? question "Your FAQ route costs 4× what the model price table predicted. Thinking is enabled at max effort, and average output usage is huge while visible answers are short. What is going on?"

    Reasoning modes generate hidden or summarized chain-of-thought billed at **output-token rates**. Cost and latency are dominated by thinking tokens the user never sees. FAQ and classification almost never benefit; you are paying 2–10× for no measurable quality gain. Fix: turn thinking off or to minimum on that route; reserve high effort for multi-step agentic or hard extraction paths where A/B on your eval set shows a real lift. Log thinking vs visible output tokens separately if the API exposes them.

??? question "You cascade cheap → workhorse → frontier on any low judge score. Latency p95 exploded and cost rose. Diagnose the design flaw."

    Cascade only works when failure is **cheap to detect** and rare. If the judge is noisy, biased toward "needs more model," or applied to fluent-but-wrong answers the judge cannot see, almost every request escalates. You pay for three models plus judge tokens and serialize latency. Tighten validation (schema, citation presence, confidence heuristics that actually correlate), cap escalations at one retry, log cascade rate, and alert when cascade_hit exceeds a budget. Undetectable failures need better retrieval or prompts, not infinite escalation.

??? question "A '1M context' model is available. An engineer wants to drop RAG and stuff the policy corpus into the window. What do you push back with?"

    Ability is not advisability. Long-context recall degrades mid-window; input cost scales linearly and some providers surcharge past ~200K; latency grows with prefill. A full corpus still will not fit at enterprise scale, ACLs are harder, and freshness becomes "re-send everything." RAG over a curated, entitlement-filtered subset usually wins; reserve long context for genuinely holistic tasks (whole-repo reasoning, long transcripts). Revisit [the RAG pipeline](../04-rag/rag-pipeline.md).

??? question "Provider deprecates your pinned workhorse in 90 days. What is the migration checklist that does not become a research project?"

    Keep the eval set versioned and ready. Shortlist successor IDs from the same ladder tier (and one fallback provider if uptime-critical). Re-run the full suite; watch tone, tool-call rate, refusal boundaries, token counts (tokenizer shift changes the bill), and cache behavior. Canary the new ID with route logging; pin the new snapshot, never an auto-updating alias. Budget prompt re-tuning time — prompts do not transfer perfectly across providers. Subscribe to deprecation notices so 90 days is not a surprise.

## Go deeper

- [Anthropic — Models overview](https://platform.claude.com/docs/en/about-claude/models/overview) — current Claude tiers, pricing, context/output limits.
- [OpenAI — Models](https://developers.openai.com/api/docs/models) — current GPT tiers and pricing.
- [Google — Gemini API models](https://ai.google.dev/gemini-api/docs/models) — current Gemini stable/preview lineup.
- [Artificial Analysis — Models](https://artificialanalysis.ai/models) — independent cross-model comparison of intelligence, price, speed, latency, and context.
- [Arena (formerly LMArena)](https://arena.ai/) — crowdsourced pairwise model rankings; useful for shortlisting, read with the caveats above.
- [[1hr Talk] Intro to Large Language Models — Andrej Karpathy](https://www.youtube.com/watch?v=zjkBMFhNj_g) — the canonical mental model for what these systems are and where they're headed.

## Where this connects

- [Open source & self-hosting](open-source-self-hosting.md) — when the "model" is a GPU you operate; the same routing table can span API tiers and self-hosted small models.
- [Fine-tuning](fine-tuning.md) — after routing and caching, distillation into a small model is the next cost/latency lever for narrow high-volume routes.
- [Cost](../07-production/cost.md) — tiering, caching, and batch are the structural levers that make model choice show up on the bill.
- [Design an LLM gateway](../10-system-design/design-llm-gateway.md) — multi-model access, quotas, audit, and routing as a platform concern.
