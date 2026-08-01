# Evals & Testing

> Testing nondeterministic systems, prompt regression suites, CI for prompts, canary rollouts.

!!! info "Prerequisites"

    - [Sampling & Determinism](../01-llm-fundamentals/sampling-and-determinism.md) — why exact-match asserts fail even at temperature 0.
    - [Observability](observability.md) — production traces are the primary source of golden cases and online signals.
    - [Structured Output](../01-llm-fundamentals/structured-output.md) — schema assertions are the cheapest regression layer.
    - [RAG Evaluation](../04-rag/rag-evaluation.md) — component metrics when the system under test is retrieval-augmented.

## The intuition

Traditional unit tests are a metal stamp: the part either matches the die or it does not. LLM outputs are closer to restaurant dishes from a skilled but non-deterministic chef — many plates can be "correct," the same order twice will not be byte-identical, and the kitchen sometimes changes the recipe overnight without telling you.

You cannot stamp `output == expected` and call it quality. You need a **tasting panel**: cheap mechanical checks every plate must pass (hot, on the right dish, no allergens), a curated set of reference orders with rubrics, and occasional expert judges for properties no checklist captures. Then you treat menu changes (prompts, models, retrieval config) like code changes: run the panel before merge, ship to a few tables first, and only then to the whole dining room.

The eval suite is the executable product spec. Products that improve after launch are almost always the ones whose failure modes keep turning into new test cases.

!!! tip "Key insight"

    Offline evals buy iteration speed; online canaries and A/B tests buy truth. A model that wins the suite can still lose with real users on latency, style, or distribution shift. Both layers exist because neither is sufficient alone.

## Why it exists

LLMs break the assumptions classical testing rests on. The hard constraints:

1. **Nondeterminism is structural.** Sampling, provider-side model updates, floating-point/batching effects, and prompt sensitivity mean the same input does not yield one stable string.
2. **Most tasks have no single correct output.** Summaries, drafts, and answers admit thousands of acceptable forms. Exact match fails both ways: false reds on good answers, false greens on lucky phrasings.
3. **Prompt and model changes are production changes.** A one-line system-prompt edit can regress faithfulness, length, cost, and tool behavior simultaneously.
4. **Offline datasets rot.** Live traffic drifts; a frozen suite that never absorbs production failures becomes a false sense of safety.
5. **Judges have biases.** LLM-as-judge is powerful and wrong in systematic ways unless calibrated and constrained.

The alternatives lose. **Manual vibe checks** do not scale and do not catch regressions. **Exact-match only** thrash on valid variance. **Synthetic-only datasets** miss the failure modes users actually hit. **Ship and watch support** is how quality plateaus after launch.

Evals exist so changes are measured, merges are gated, rollouts are reversible, and every production failure can strengthen the suite — eval-driven development rather than prompt folklore.

## The core idea

Traditional unit tests assert `output == expected`. LLMs break both sides of that: outputs are nondeterministic (sampling, provider-side model updates, even temperature-0 isn't bit-stable), and most tasks have no single correct output — "summarize this ticket" has thousands of acceptable answers. What replaces exact-match is a stack of three eval layers. **Property-based assertions**: cheap, deterministic checks on properties every valid output must have — parses as JSON, matches the schema, cites a retrieved source, under N words, contains no PII, doesn't mention competitors. **Golden datasets**: curated input→reference examples (from real production failures, not synthetic guesses) scored by task-appropriate metrics. **LLM-as-judge**: a model grading outputs against a rubric for the properties code can't check — faithfulness, relevance, tone — used with open eyes about its biases and calibrated against human labels before you trust it.

The operational half is what makes it engineering rather than vibes: **prompt changes are code changes**, so every prompt/model/retrieval edit runs the eval suite in CI and gates the merge like any regression suite; risky changes ship as **canaries** (small traffic slice, compare online metrics, promote or roll back); and model swaps get **A/B tests** on real traffic because offline evals never fully predict online behavior. The workflow that ties it together is eval-driven development: look at real traces, do error analysis, turn each failure mode into an eval case, fix, and re-run — the eval suite *is* the spec, and it compounds; it's also the single strongest predictor of whether an LLM product improves after launch or plateaus.

## How it actually works

**Why nondeterminism breaks asserts, precisely:** sampling randomness; no seed guarantees on hosted APIs; silent model updates behind aliases; floating-point/batching nondeterminism even at temperature 0; and prompt sensitivity (a one-word edit shifts distributions). Consequences: run evals multiple times or across enough cases that pass *rates* are stable; assert thresholds ("≥90% of cases pass"), never single-run exact outputs; and treat a flaky eval as signal about output variance, not test noise to retry away. Background: [sampling and determinism](../01-llm-fundamentals/sampling-and-determinism.md).

```mermaid
flowchart TD
    CHANGE["prompt / model /<br/>retrieval change"] --> CI["CI eval suite"]
    CI --> ASSERT["assertions<br/>schema · length · citations"]
    CI --> GOLD["golden set<br/>metrics / judge subset"]
    ASSERT --> GATE{"pass rates<br/>above threshold?"}
    GOLD --> GATE
    GATE -->|"no"| BLOCK["block merge<br/>inspect per-case diffs"]
    GATE -->|"yes"| CANARY["canary 1–5%<br/>sticky by user"]
    CANARY --> ONLINE["online metrics<br/>errors · latency · cost<br/>judge sample · feedback"]
    ONLINE --> DEC{"promote<br/>or rollback?"}
    DEC -->|"promote"| FULL["full traffic"]
    DEC -->|"rollback"| PREV["previous prompt<br/>version"]
    PROD["worst prod traces"] --> ANALYSIS["error analysis"]
    ANALYSIS --> GOLD

    classDef primary fill:#4C5BD4,stroke:#3644B0,color:#ffffff,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px
    class CI,CANARY,ONLINE primary
    class CHANGE,ASSERT,GATE,DEC,ANALYSIS support
    class GOLD,FULL store
    class BLOCK,PREV danger
```

**Assertion layer** (runs on every output, prod and CI): schema/format validation, regex/containment checks, length bounds, allowlist/blocklist, "all cited doc-IDs exist in retrieved set," executable checks for code (does it run? do its tests pass?). Fast, free, objective — catch a surprising share of regressions and double as production guardrails (see [reliability](reliability.md)'s semantic retry).

**Golden datasets:** 50–200 well-chosen cases beat 5,000 unlabeled ones. Source them from production traces — especially judge-flagged and user-flagged failures ([observability](observability.md)) — plus deliberately hard cases and edge inputs. Each case: input, context (frozen retrieved chunks, so you can eval generation independent of retrieval), reference or rubric, and labels by failure mode. Version the dataset; grow it every time error analysis finds a new failure mode. For RAG, keep separate suites: retrieval metrics (recall@k, MRR against labeled relevant chunks) and generation metrics (faithfulness, completeness given fixed context) — so a regression localizes ([RAG evaluation](../04-rag/rag-evaluation.md)).

**LLM-as-judge, with its biases:** documented failure modes — *position bias* (favors first answer in pairwise comparison), *verbosity bias* (longer looks better), *self-enhancement* (favors its own model family's style), leniency drift, and rubric sensitivity. Mitigations that work: **binary pass/fail per narrow criterion** instead of 1–10 scales (Hamel Husain's core recommendation — humans can't consistently define a "7" either, and binary judgments are auditable); one criterion per judge call ("is every claim supported by the context: yes/no") rather than one omnibus "quality" score; swap positions and average for pairwise; require the judge to quote evidence before deciding; use a judge model different from (or stronger than) the generator; and **calibrate**: measure judge-vs-human agreement on a labeled slice, report judge scores only while agreement stays high, re-calibrate when the rubric or model changes.

!!! tip "Key insight"

    Binary pass/fail on one narrow criterion beats a 1–10 "quality" score. Narrow judgments are auditable, less sensitive to scale drift, and map cleanly to gates ("faithfulness must not drop below 92% pass rate"). Omnibus scores hide which property moved.

**Prompt regression suites in CI:** prompts live in version control (or a prompt-management store with versions); a PR touching prompt, model, temperature, or retrieval config triggers the eval run; the report shows aggregate pass-rate deltas *and* per-case diffs (aggregates hide "fixed 5, broke 3 different ones" — the swap matters). Gate: hard-fail below threshold on assertions and judge criteria; humans review the diff for borderline calls. Cost control: run assertions on the full suite but judge-scoring on a representative subset per PR, full judge suite nightly via batch API at 50% price ([cost](cost.md)).

**Canary rollouts and A/B tests:** offline evals gate the merge; online metrics gate the rollout. Canary a prompt/model change to 1–5% of traffic (sticky by user), compare guardrail metrics (error/refusal/schema-failure rates, latency, cost) and quality signals (judge sample, feedback) against control, then promote or roll back — prompt versions make rollback instant. Model swaps get a proper A/B: fixed allocation, pre-registered success metric (task completion, acceptance rate of generations), enough runtime for significance. Offline-online gaps are routine — a model that wins the eval suite can lose online because of latency, style, or distribution shift, which is why both layers exist. Pairs with [latency](latency.md) and [reliability](reliability.md) fallbacks when a canary goes bad.

**Offline vs online in one line each:** offline = frozen dataset, reproducible, pre-deploy, cheap to iterate; online = real traffic, real users, post-deploy, the ground truth. Offline for iteration speed, online for verdicts.

!!! warning "Common misconception"

    Buying an eval tool and auto-generating thousands of synthetic cases is not eval-driven development. The non-negotiable loop is human looks at traces → failure taxonomy → eval cases per failure mode. Tools automate measurement; they do not replace noticing.

## The flows

| Flow | Sequence | When it applies | What breaks it |
|---|---|---|---|
| **Assertion-only gate** | Output → schema/length/citation checks → pass/fail | Every CI run and often production | Asserting exact full-text equality; no threshold on suite pass rate |
| **Golden + judge CI** | PR → full assertions + judge subset → aggregate + per-case report → merge gate | Prompt/model/retrieval changes | Aggregates without per-case diffs; uncalibrated judges |
| **Nightly full sweep** | Full golden set × full judge criteria on batch API | Deep regression monitoring | Running the expensive sweep on every PR serially |
| **Canary rollout** | Merge → 1–5% sticky traffic → compare online metrics → promote/rollback | Risky prompt or model changes | No sticky assignment; no instant rollback path |
| **A/B model swap** | Offline suite on new model → canary → fixed A/B with pre-registered metric → promote | Provider or tier changes | Skipping offline re-tune; prompts that do not port ([reliability](reliability.md)) |
| **Eval-driven loop** | Prod traces → error analysis → new cases → fix → re-run → canary | Continuous improvement | Synthetic-only datasets; never retiring rotten cases |

## A worked example

The policy-QA feature on [the governed enterprise platform](../index.md#the-running-example) is changing its system prompt to require citations on every claim.

**Golden set (illustrative 80 cases):**

| Slice | Count | Source |
|---|---|---|
| Core FAQs with labeled answers | 30 | Curated from help center |
| Prior faithfulness failures | 25 | Judge-flagged prod traces |
| Adversarial / edge | 15 | Multi-hop, "policy doesn't exist," ACL boundary |
| Structured citation format | 10 | Must include `[chunk_id]` markers |

**Frozen context per case:** retrieval is pinned so this run measures *generation* under the new instruction, not index churn.

**CI report after the prompt PR:**

| Layer | Before (v41) | After (v42) |
|---|---|---|
| Schema / citation-marker assertion pass rate | 71% | 96% |
| Faithfulness judge (binary) | 91% | 93% |
| Completeness judge (binary) | 88% | 84% |
| Mean output tokens | 280 | 360 |
| Per-case diffs | — | 8 newly fixed citation misses; 5 cases now omit a secondary clause |

Gate policy: block if faithfulness < 90% or assertions < 95%. v42 passes gates but completeness dipped and cost/latency will rise with longer outputs ([cost](cost.md), [latency](latency.md)). Human review accepts the tradeoff for citation compliance, with a follow-up task to recover completeness.

**Canary (3% sticky):**

| Online metric | Control v41 | Canary v42 |
|---|---|---|
| Schema-failure rate | 2.1% | 0.4% |
| Thumbs-down rate | 3.0% | 2.7% |
| p95 TTFT | 1.1 s | 1.2 s |
| Cost / request | $0.014 | $0.017 |
| Async faithfulness sample | 0.90 | 0.92 |

Promote after 48 h; keep v41 warm for instant rollback. Add the 5 completeness regressions as new golden cases with rubrics — the suite compounds.

!!! warning "What each omitted stage looks like in production"

    - **No assertion layer** → citation format regressions ship until a human notices.
    - **No frozen retrieval context** → generation evals thrash whenever the index moves; you cannot tell which stage regressed.
    - **Aggregates only** → "net +3%" hides fixed-5/broke-3 swaps that matter to real users.
    - **No canary** → offline win, online style/latency loss hits 100% of traffic.
    - **Synthetic-only set** → never captures the weird ticket phrasing that dominates support.
    - **Uncalibrated 1–10 judge** → scores drift; teams argue about a 0.3-point move that means nothing.

## Common drill-downs

**How do you test something nondeterministic?**
Stop asserting exact outputs; assert properties (schema, citations, constraints) deterministically, score semantics against golden datasets with task metrics or an LLM judge, and evaluate at the suite level with pass-rate thresholds across runs rather than single-case certainty.

**Design a regression suite for a prompt change.**
Prompts versioned in git; PR triggers evals: assertion layer on the full golden set, judge layer (binary criteria) on a representative subset; report aggregate deltas plus per-case diffs; threshold gates merge; nightly full judge sweep on batch API. Post-merge, canary to 1–5% with online guardrail metrics before full rollout.

**What are LLM-as-judge's failure modes and your mitigations?**
Position bias (swap and average), verbosity bias (length-controlled rubrics, binary criteria), self-enhancement (different/stronger judge model), scale incoherence (binary pass/fail per criterion, not 1–10), drift (periodic human calibration; track judge-human agreement and only trust the judge while it holds).

**Where does your golden dataset come from?**
Production traces — judge-flagged and user-flagged failures, plus edge cases from error analysis; not synthetic-only generation. Each case labeled by failure mode; dataset versioned and refreshed as traffic drifts; frozen retrieval context per case so generation evals are isolated from retrieval evals.

**Offline evals passed but users hate the new model. Why?**
Offline-online gap: dataset no longer matches live distribution; judge rubric misses what users value (style, latency, verbosity); Goodharted prompts overfit the suite; or online factors (TTFT, formatting in the real UI) dominate. This is why rollouts are gated by canary/A-B metrics, not offline scores alone.

**How do you evaluate a RAG system specifically?**
Decompose: retrieval quality (recall@k/MRR against labeled relevant chunks) separately from generation quality (faithfulness-to-context, answer relevance, completeness — judge-scored with fixed retrieved context). End-to-end score alone can't tell you which stage regressed; component evals localize the fix.

**How do you roll out a model swap safely?**
Offline: run the full eval suite on the new model, re-tune prompts if needed (prompts don't port — see [reliability](reliability.md)). Online: canary small sticky slice → guardrail metrics + judge sample vs control → scale to an A/B with a pre-registered success metric → promote. Keep the old path warm for instant rollback.

**What is eval-driven development?**
The loop: examine real traces → error analysis into a failure taxonomy → encode each failure mode as eval cases → change prompt/retrieval/model → re-run evals → ship behind a canary → new production failures feed back into the dataset. Evals are the executable spec; every iteration makes the suite — and the product — stronger.

## Production concerns

- **Evals cost real money at scale:** judge calls are LLM calls. Tier them — assertions everywhere, judges on samples/subsets, full sweeps nightly on the batch API. Track eval spend like feature spend ([cost](cost.md)).
- **Dataset rot:** golden sets drift from the live input distribution (see [observability](observability.md) drift). Refresh from production monthly; retire cases that no longer represent traffic; keep a stable core so longitudinal comparisons stay meaningful.
- **Goodhart risk:** optimizing to a fixed judge rubric overfits it — outputs get longer, more hedged, more rubric-shaped. Rotate/refresh rubrics, keep human spot-checks in the loop, and watch online metrics for divergence from offline scores.
- **Provider model updates invalidate baselines:** pin model snapshots where offered; when a pinned model deprecates, re-baseline the whole suite before comparing anything.
- **CI latency:** a 500-case judge suite serially is an hour. Parallelize aggressively (evals are embarrassingly parallel), cache unchanged-case results keyed by (prompt version, case ID, model), and keep the PR-blocking subset small.
- **The organizational failure mode is skipping error analysis:** teams buy an eval tool, auto-generate synthetic test cases, and measure nothing real. The non-negotiable loop is human-looks-at-traces → failure taxonomy → eval cases per failure mode. Tools automate the measurement, not the noticing.

## Test yourself

??? question "A PR raises overall pass rate from 88% to 91%, but three previously passing safety cases now fail. Do you merge? Why?"

    Not on the aggregate alone. Per-case diffs exist precisely to catch fixed-N/broke-M swaps. Safety cases often hard-gate regardless of average. Inspect the three failures: if they are real regressions, block or fix before merge; if they are flaky variance, re-run and check pass *rates* over multiple seeds/runs. Aggregates without case-level review are how silent regressions ship.

??? question "Why freeze retrieved chunks when evaluating generation quality for RAG?"

    So a change in the generator (prompt/model) is not confounded by index churn, embedding updates, or retrieval bugs. Component evals localize: retrieval suite owns recall@k/MRR; generation suite owns faithfulness given fixed context. End-to-end-only scores cannot tell you which stage to fix.

??? question "Your judge prefers longer answers and the team 'improved' scores by adding 'be thorough' to the prompt. What went wrong?"

    Verbosity bias plus Goodhart: the system optimized the judge, not the user. Mitigate with binary criteria, length-aware rubrics, human calibration, and online metrics (task success, edits, abandonment) that the offline rubric may miss. Rising judge scores with rising thumbs-down is a classic divergence signal.

??? question "Temperature is 0 and the eval still flakes on 5% of cases. Is the test broken?"

    Not necessarily. Hosted APIs often lack bit-stable determinism even at temperature 0 (batching, backend updates, floating point). Treat suite-level pass rates and multi-run stability as the unit of truth. Persistent flakes on the same cases can also signal genuine output variance worth tightening with constraints or structured output — not something to "retry away" until green.

??? question "Design the smallest eval stack that would have caught a prompt change that doubled mean output length and dropped citation precision."

    (1) Assertion: max length / token bound and required citation markers. (2) Mean output tokens tracked per prompt version in CI and prod. (3) Binary citation-precision judge or deterministic check that cited IDs ⊆ retrieved IDs. (4) Per-version cost metric. Any one might catch it; together they catch it offline before canary, and again online if someone bypasses CI.

## Go deeper

- [Your AI Product Needs Evals — Hamel Husain](https://hamel.dev/blog/posts/evals/) — the canonical case that eval systems, not prompt cleverness, separate products that improve from ones that stall.
- [Using LLM-as-a-Judge For Evaluation: A Complete Guide — Hamel Husain](https://hamel.dev/blog/posts/llm-judge/) — critique shadowing: domain experts, binary judgments, building a judge you can trust.
- [Evaluating the Effectiveness of LLM-Evaluators — Eugene Yan](https://eugeneyan.com/writing/llm-evaluators/) — survey of judge biases (position, verbosity, self-enhancement) and alignment techniques, grounded in the literature.
- [Why AI evals are the hottest new skill for product builders — Lenny's Podcast](https://www.youtube.com/watch?v=BsWxPI9UM4c) — Hamel Husain & Shreya Shankar on the error-analysis-first workflow.
- [A Survey of Techniques for Maximizing LLM Performance — OpenAI](https://www.youtube.com/watch?v=ahnGLM-RC1Y) — the DevDay talk behind eval-first optimization: measure, then choose prompting vs RAG vs fine-tuning.

## Where this connects

- [Observability](observability.md) — traces and feedback are how golden sets grow and how canaries are judged online.
- [Reliability](reliability.md) — fallback models and semantic retries need the same suites before an outage exercises them.
- [Cost](cost.md) — judge sampling, batch sweeps, and output-length gates are cost controls as much as quality controls.
- [RAG evaluation](../04-rag/rag-evaluation.md) — deeper component metrics when the system under test is retrieval-augmented.
