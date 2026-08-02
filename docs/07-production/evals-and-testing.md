# Evals & Testing

> Testing nondeterministic systems, prompt regression suites, CI for prompts, canary rollouts.

!!! info "Prerequisites"

    - [Sampling & Determinism](../01-llm-fundamentals/sampling-and-determinism.md) — why exact-match asserts fail even at temperature 0.
    - [Observability](observability.md) — production traces are the primary source of golden cases and online signals.
    - [Structured Output](../01-llm-fundamentals/structured-output.md) — schema assertions are the cheapest regression layer.
    - [RAG Evaluation](../04-rag/rag-evaluation.md) — component metrics when the system under test is retrieval-augmented.

## The intuition

Traditional unit tests are a metal stamp: the part matches the die or it does not. LLM outputs are more like dishes from a skilled but non-deterministic chef — many plates can be "correct," the same order twice will not be byte-identical, and the kitchen sometimes changes the recipe overnight.

You cannot stamp `output == expected` and call it quality. You need a **tasting panel**: cheap mechanical checks, curated reference cases with rubrics, and expert judges for properties no checklist captures. Treat menu changes (prompts, models, retrieval) like code: run the panel before merge, canary a few tables, then the whole room. Products that improve after launch almost always turn production failures into new cases.

!!! tip "Key insight"

    Offline evals buy iteration speed; online canaries and A/B tests buy truth. A model that wins the suite can still lose with real users on latency, style, or distribution shift. Neither layer is enough alone.

## Why it exists

LLMs break classical testing. Sampling, silent provider updates, and batching nondeterminism mean the same input does not yield one stable string. Most tasks have no single correct output, so exact match fails both ways — false reds on good answers, false greens on lucky phrasings. A one-line prompt edit can regress faithfulness, length, cost, and tools at once. Frozen datasets rot as traffic drifts. Judges are systematically biased unless calibrated.

Alternatives lose: vibe checks do not scale, exact-match thrash on valid variance, synthetic-only sets miss real failures, and ship-then-watch-support is how quality plateaus. Evals exist so changes are measured, merges gated, rollouts reversible, and every production failure can strengthen the suite.

## The core idea

What replaces exact-match is three layers plus an operational loop.

**Property-based assertions** are cheap deterministic checks every valid output must pass: schema, length, citation IDs in the retrieved set, no PII. **Golden datasets** are curated input→reference cases — ideally from production failures — scored with task metrics. **LLM-as-judge** grades properties code cannot check (faithfulness, relevance, tone), only after you measure agreement with humans.

Operationally, prompt/model/retrieval edits are production changes: CI gates the merge; risky changes ship as **canaries** (1–5% sticky traffic, compare online metrics, promote or roll back); model swaps get **A/B tests** because offline never fully predicts online. The compounding loop: traces → error analysis → cases per failure mode → fix → re-run → canary. The suite *is* the spec.

## How it actually works

**Nondeterminism consequences.** Sampling, missing seed guarantees, silent alias updates, batching even at temperature 0, and prompt sensitivity all apply. Assert suite pass-rate thresholds ("≥90% of cases pass"), not single-run exact outputs. A flaky case is variance signal — not noise to retry away. See [sampling and determinism](../01-llm-fundamentals/sampling-and-determinism.md).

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

    classDef primary fill:#C9CFF5,stroke:#3644B0,color:#22242E,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px
    class CI,CANARY,ONLINE primary
    class CHANGE,ASSERT,GATE,DEC,ANALYSIS support
    class GOLD,FULL store
    class BLOCK,PREV danger
```

**Assertions** run on every output in CI and often in prod: schema/format, regex/containment, length bounds, allow/block lists, "cited IDs ⊆ retrieved set," executable checks for code. Fast, free, objective — and they double as guardrails ([reliability](reliability.md)'s semantic retry).

**Golden datasets and error analysis.** Fifty to two hundred well-chosen cases beat thousands of unlabeled ones. Source from production traces — judge- and user-flagged failures ([observability](observability.md)) — plus hard edges. Each case needs input, **frozen context** (pinned retrieved chunks so generation scores independent of retrieval), a reference or rubric, and a failure-mode label. Version the set; grow it when analysis finds a new mode.

The non-negotiable loop is **error analysis**, not bulk synthetic generation. Practitioners (Hamel Husain, Shreya Shankar) use **open coding** — a domain expert notes free-form failures on traces — then **axial coding** — group notes into a failure taxonomy and count frequency. Encode the most common and costly modes as assertions or judges. For RAG, separate retrieval and generation suites so regressions localize ([RAG evaluation](../04-rag/rag-evaluation.md)).

**LLM-as-judge biases and mitigations.** Known modes: **position bias** (favors first answer in pairwise), **verbosity bias** (longer looks better), **self-enhancement** (favors its own model family), leniency drift, rubric sensitivity. Mitigations: **binary pass/fail per narrow criterion** instead of 1–10 scales; one criterion per call; swap positions and average for pairwise; require evidence quotes; prefer a different or stronger judge when self-enhancement shows up; **calibrate** with true positive and true negative rates on a human-labeled slice (raw agreement misleads when classes are imbalanced). Re-calibrate when rubric or model changes.

!!! tip "Key insight"

    Binary pass/fail on one narrow criterion beats a 1–10 "quality" score. Narrow judgments are auditable, resist scale drift, and map to gates ("faithfulness ≥ 92% pass rate"). Omnibus scores hide which property moved.

**CI for prompts.** Version prompts in git or a prompt store. A PR touching prompt, model, temperature, or retrieval runs the suite. Report aggregate deltas *and* per-case diffs — aggregates hide fixed-5/broke-3 swaps. Hard-fail below thresholds; humans review borderline diffs. Cost control: full assertions every PR, judge subset on PRs, full judge sweep nightly on batch API ([cost](cost.md)).

**Canaries and A/B.** Offline gates the merge; online gates the rollout. Canary 1–5% sticky by user; compare errors, latency, cost, judge sample, and feedback to control; promote or roll back. Model swaps need a proper A/B: fixed allocation, pre-registered success metric, enough runtime for significance. Offline-online gaps are routine — that is why both layers exist ([latency](latency.md), [reliability](reliability.md)).

!!! warning "Common misconception"

    Buying an eval tool and auto-generating thousands of synthetic cases is not a substitute for error analysis. The loop is: human looks at traces → failure taxonomy → cases per failure mode. Tools measure; they do not notice.

## The flows

| Flow | Sequence | When it applies | What breaks it |
|---|---|---|---|
| **Assertion-only gate** | Output → schema/length/citation checks → pass/fail | Every CI run; often production | Exact full-text equality; no suite pass-rate threshold |
| **Golden + judge CI** | PR → assertions + judge subset → aggregate + per-case report → gate | Prompt/model/retrieval changes | Aggregates without per-case diffs; uncalibrated judges |
| **Nightly full sweep** | Full golden set × full judge criteria on batch API | Deep regression monitoring | Expensive sweep on every PR serially |
| **Canary rollout** | Merge → 1–5% sticky traffic → online compare → promote/rollback | Risky prompt or model changes | No sticky assignment; no instant rollback |
| **A/B model swap** | Offline suite → canary → fixed A/B with pre-registered metric → promote | Provider or tier changes | Skipping offline re-tune; prompts that do not port ([reliability](reliability.md)) |
| **Error-analysis loop** | Prod traces → open/axial coding → new cases → fix → re-run → canary | Continuous improvement | Synthetic-only sets; never retiring rotten cases |

## A worked example

The policy-QA feature on [the governed enterprise platform](../index.md#the-running-example) changes its system prompt to require citations on every claim.

**Golden set (illustrative 80 cases):** 30 core FAQs, 25 prior faithfulness failures from judge-flagged traces, 15 adversarial/edge (multi-hop, missing policy, ACL boundary), 10 citation-format cases. Retrieval is pinned so the run measures generation, not index churn.

| Layer | Before (v41) | After (v42) |
|---|---|---|
| Schema / citation-marker assertion pass rate | 71% | 96% |
| Faithfulness judge (binary) | 91% | 93% |
| Completeness judge (binary) | 88% | 84% |
| Mean output tokens | 280 | 360 |
| Per-case diffs | — | 8 fixed citation misses; 5 omit a secondary clause |

Gates: block if faithfulness < 90% or assertions < 95%. v42 passes but completeness dipped and cost/latency will rise ([cost](cost.md), [latency](latency.md)). Review accepts the citation tradeoff with a completeness follow-up.

**Canary (3% sticky, illustrative):** schema-failure 2.1% → 0.4%; thumbs-down 3.0% → 2.7%; p95 TTFT 1.1 s → 1.2 s; cost/request $0.014 → $0.017; async faithfulness 0.90 → 0.92. Promote after 48 h; keep v41 warm. Add the five completeness regressions as new golden cases — the suite compounds.

!!! warning "What each omitted stage looks like in production"

    - **No assertion layer** → citation format regressions ship until a human notices.
    - **No frozen retrieval context** → generation evals thrash with the index; you cannot tell which stage regressed.
    - **Aggregates only** → "net +3%" hides fixed-5/broke-3 swaps.
    - **No canary** → offline win, online style/latency loss hits 100% of traffic.
    - **Synthetic-only set** → never captures the ticket phrasing that dominates support.
    - **Uncalibrated 1–10 judge** → scores drift; teams argue about meaningless 0.3-point moves.

## Production concerns

Judge calls are LLM calls — tier assertions everywhere, judges on samples/PR subsets, full sweeps nightly on batch API, and track eval spend like feature spend ([cost](cost.md)). Golden sets **rot** as distributions drift ([observability](observability.md)): refresh from production, retire stale cases, keep a stable core for longitudinal comparison.

**Goodhart risk:** optimizing a fixed rubric overfits it — longer, hedged, rubric-shaped outputs. Refresh rubrics, keep human spot-checks, and watch online metrics diverge from offline scores. Rising judge scores with rising thumbs-down is the classic signal. Pin model snapshots where offered; re-baseline when a pin deprecates. Parallelize CI, cache by `(prompt version, case ID, model)`, and keep the PR-blocking subset small. The organizational failure mode is skipping error analysis — tools measure, they do not notice.

## Common drill-downs

**Offline passed, users hate the new model. Why?**
Dataset no longer matches live traffic; rubric misses style/latency/verbosity; prompts Goodharted the suite; or online factors (TTFT, UI formatting) dominate. Gate rollouts on canary/A-B, not offline alone.

**How do you roll out a model swap safely?**
Full offline suite + prompt re-tune if needed (prompts do not port — [reliability](reliability.md)). Sticky canary → guardrails and judge sample vs control → A/B with a pre-registered metric → promote. Keep the old path warm.

## Test yourself

??? question "A PR raises overall pass rate from 88% to 91%, but three previously passing safety cases now fail. Do you merge? Why?"

    Not on the aggregate alone. Per-case diffs catch fixed-N/broke-M swaps. Safety cases often hard-gate regardless of average. Real regressions block or fix; flaky variance needs multi-run pass rates. Aggregates without case-level review ship silent regressions.

??? question "Why freeze retrieved chunks when evaluating generation quality for RAG?"

    So a generator change is not confounded by index churn or retrieval bugs. Retrieval suite owns recall@k/MRR; generation suite owns faithfulness given fixed context. End-to-end-only scores cannot tell you which stage to fix.

??? question "Your judge prefers longer answers and the team 'improved' scores by adding 'be thorough' to the prompt. What went wrong?"

    Verbosity bias plus Goodhart: the system optimized the judge, not the user. Use binary criteria, length-aware rubrics, human calibration (TPR/TNR), and online metrics (task success, edits, abandonment). Rising judge scores with rising thumbs-down is the divergence signal.

??? question "Temperature is 0 and the eval still flakes on 5% of cases. Is the test broken?"

    Not necessarily. Hosted APIs often lack bit-stable determinism at temperature 0 (batching, backend updates, floating point). Suite pass rates over multiple runs are the unit of truth. Persistent same-case flakes can mean real variance worth tightening with constraints — not something to retry away until green.

??? question "Design the smallest eval stack that would catch a prompt change that doubled mean output length and dropped citation precision."

    (1) Max-length assertion and required citation markers. (2) Mean output tokens per prompt version. (3) Check that cited IDs ⊆ retrieved IDs. (4) Per-version cost metric. Together they catch it offline before canary — and again online if someone bypasses CI.

## Go deeper

- [Your AI Product Needs Evals — Hamel Husain](https://hamel.dev/blog/posts/evals/) — eval systems separate products that improve from ones that stall.
- [Using LLM-as-a-Judge For Evaluation — Hamel Husain](https://hamel.dev/blog/posts/llm-judge/) — critique shadowing: domain experts, binary judgments, judges you can trust.
- [LLM Evals FAQ — Hamel Husain & Shreya Shankar](https://hamel.dev/blog/posts/evals-faq/) — open/axial coding, binary pass/fail, calibration with TPR/TNR.
- [Evaluating the Effectiveness of LLM-Evaluators — Eugene Yan](https://eugeneyan.com/writing/llm-evaluators/) — position, verbosity, and self-enhancement biases in the literature.
- [Evaluation best practices — OpenAI](https://developers.openai.com/api/docs/guides/evaluation-best-practices) — continuous evaluation across single-turn, workflow, and agent architectures.
- [Why AI evals are the hottest new skill — Lenny's Podcast](https://www.youtube.com/watch?v=BsWxPI9UM4c) — Hamel Husain & Shreya Shankar on error-analysis-first workflow.

## Where this connects

- [Observability](observability.md) — traces and feedback grow golden sets and judge canaries online.
- [Reliability](reliability.md) — fallback models and semantic retries need the same suites before an outage exercises them.
- [Cost](cost.md) — judge sampling, batch sweeps, and output-length gates are cost controls as much as quality controls.
- [RAG evaluation](../04-rag/rag-evaluation.md) — component metrics when the system under test is retrieval-augmented.
