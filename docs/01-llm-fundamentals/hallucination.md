# Hallucination

> Why models hallucinate, grounding, and the mitigation layers.

!!! info "Prerequisites"

    - [How LLMs Work](how-llms-work.md) — next-token prediction with no built-in truth check.
    - [Tokens & Context Windows](tokens-and-context.md) — grounding lives or dies by what you put in the window.
    - [Prompt Engineering](prompt-engineering.md) — abstention and "answer only from documents" are necessary but not sufficient.
    - [Structured Output](structured-output.md) — schemas without escape hatches *force* fabrication into required fields.

## The intuition

Ask a confident storyteller a question about a book they skimmed years ago. If the culture rewards a smooth full answer more than an honest "I'm not sure," you get a polished invention. That is hallucination in miniature.

An LLM is optimized to continue text that **looks like** good text. Where training data was dense, plausible often lines up with true. Where data was thin, contradictory, or the fact is a rare "singleton," the model still puts probability mass somewhere — and fluency does not dim when knowledge does. There is no internal library card that returns "missing." There is only the next token. Engineering does not hunt for a single switch. It builds **layers**: put the truth in the context, require citations, allow abstention, verify claims, and add humans when the blast radius is high.

!!! tip "Key insight"

    Hallucination is **structural**, not a temporary bug in one model version. You reduce and contain it with grounding and process. Any vendor claim of "zero hallucination" for open-ended generation should raise skepticism.

## Why it exists

If models only answered when certain, many products would be safer — and most benchmarks would score them worse. Several pressures push toward fluent invention:

1. **The training objective is plausibility.** Pretraining minimizes cross-entropy on next tokens — no truth oracle in that loss.
2. **Rare facts are statistically hard.** Singleton facts stay unreliable under generative sampling even with clean data (Kalai et al., 2025).
3. **Evals reward guessing.** Binary right/wrong with no credit for "I don't know" makes always-answer the optimal exam strategy.
4. **Fluency is uncalibrated.** Tone stays confident when evidence is weak, so users cannot hear uncertainty unless you design for it.
5. **Product pressure.** Empty answers feel like failure in demos; teams accidentally punish abstention in their own evals too.

Common shortcuts lose alone: "please don't hallucinate" prompts, bigger models alone, fact fine-tunes that age poorly, and unlimited context stuffing that still allows unfaithful drift.

On [the governed enterprise platform](../index.md#the-running-example), policy answers must be grounded in entitlement-filtered retrieval with citations; write actions need human approval; high-stakes intents add a verification pass. Brainstorming can stay looser — **stakes tier the stack**.

## The core idea

**Hallucination** is fluent, confident content that is false: fabricated citations, invented API methods, wrong dates, plausible-but-nonexistent facts. The model is a next-token predictor trained on statistically plausible continuations. "True" and "plausible-sounding" coincide wherever data is thin or the fact is rarer than the pattern it fits. OpenAI's 2025 analysis (*Why Language Models Hallucinate*, Kalai et al.) made the product implication sharp: **benchmarks keep rewarding lucky guesses**, so confident fabrication is the learned exam strategy. Do not wait for zero-hallucination models — reward abstention in *your* evals, ground claims in evidence, and match process to stakes.

Two distinctions keep conversations precise. **Extrinsic** hallucination contradicts world knowledge; **faithfulness** (in-context) hallucination contradicts the provided source — the failure RAG evals score as groundedness. Separately, **hallucination** invents something false; **staleness** repeats something true at training cutoff but false today. Retrieval fixes staleness; anti-hallucination prompts alone do not.

The mitigation stack, bottom to top: **grounding** (RAG/tools), **citations**, **abstention**, **verification**, **human review** gated by stakes.

## How it actually works

```mermaid
flowchart TD
    Q["user question"] --> ROUTE{"stakes / intent"}
    ROUTE -->|"needs facts"| RET["retrieve or tools<br/>put evidence in context"]
    ROUTE -->|"brainstorm"| GEN0["generate loosely"]
    RET --> GEN["generate with<br/>grounding rules"]
    GEN --> CITE["citations / quotes"]
    GEN --> ABS["abstain if unsupported"]
    CITE --> VER{"high stakes?"}
    ABS --> OUT["answer or NOT_FOUND"]
    VER -->|"yes"| CHECK["verify claims<br/>vs sources"]
    VER -->|"no"| OUT
    CHECK -->|"fail"| REPAIR["retract or escalate"]
    CHECK -->|"pass"| OUT
    REPAIR --> HITL["human review"]
    PARAM["parametric memory<br/>plausible continuation"] -.->|"no grounding"| HALL["fluent falsehood"]
    HALL -.-> GEN0

    classDef primary fill:#C9CFF5,stroke:#3644B0,color:#22242E,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px
    class RET,GEN,CITE,ABS,CHECK,OUT primary
    class Q,ROUTE,VER,GEN0,REPAIR,HITL support
    class PARAM,HALL danger
```

Pretraining learns the distribution of text. For well-attested facts, plausible ≈ true. For a fact seen once or never, "The paper was published in ___" still needs probability mass — and it lands on the most pattern-typical guess. Tone stays fluent either way, so confidence in the prose carries almost no signal about knowledge strength. Classic failure surfaces: citations (title–author–venue is high-plausibility, low-constraint), niche entities, numbers and dates, self-knowledge (post-hoc confabulation), API methods that *should* exist by naming convention, and multi-step agent chains where one invented intermediate poisons later steps.

| Layer | Mechanism | Cost | Catches |
|---|---|---|---|
| Grounding (RAG/tools) | Source text in context instead of parametric memory | Retrieval infra | Staleness + most extrinsic hallucination — *if* retrieval hits |
| Prompted grounding | "Answer only from the documents; quote first; say if absent" | ~Free | Ungrounded drift |
| Citations | Per-claim source spans | Small tokens | Makes fabrication *detectable* |
| Abstention | Permission to say "I don't know" / return `not_found` | ~Free | Forced guesses — biggest bang-for-buck prompt fix |
| Verification pass | Second call: quote-support each claim, or NLI/judge entailment | +1 call | Residual unfaithfulness |
| Consistency sampling | Sample N answers; disagreement flags low confidence (SelfCheckGPT) | N × cost | Unstable fabrications |
| Human-in-the-loop | Review gated by stakes or confidence | People | Residual risk on high-stakes output |

!!! tip "Key insight: RAG renames the problem"

    Retrieval does not "solve hallucination." It converts much of it into **retrieval quality + faithfulness**. Wrong chunk + confident answer is a new failure mode that still looks grounded. Measure both ([RAG Evaluation](../04-rag/rag-evaluation.md)).

!!! warning "Common misconception"

    "We added RAG, so anti-hallucination work is done." Without abstention when retrieval is empty or weak, without citations, and without groundedness evals, models still invent — sometimes by drifting from the text you retrieved.

## The flows

| Flow | Sequence | When it applies | What breaks it |
|---|---|---|---|
| **Grounded answer** | Retrieve → pack evidence → answer-only-from-context → cite | Policy, docs, internal Q&A | Retrieval miss; no abstention; evidence buried mid-context |
| **Abstain path** | Evidence missing → `NOT_FOUND` / hedge | Sparse corpus, "not in docs" questions | Schema requiring filled fields; UX that punishes empty answers |
| **Verify-then-show** | Draft → check claims vs sources → repair or escalate | High-stakes (legal, finance, medical-adjacent) | Weak judge; cost explosion on all traffic |
| **Agent tool-verified** | Prefer executable tools over "does this look right?" | Code, tickets, systems of record | Trusting model narration of tool results |
| **Low-stakes generative** | Light grounding; accept creativity | Brainstorm, labeled drafts | Mis-tiering this flow for compliance answers |

## A worked example

On [the governed enterprise platform](../index.md#the-running-example), an employee asks:

> *"What is our refund window for enterprise SaaS contracts signed in 2024?"*

=== "Happy grounded path"

    Retrieve MSA v3 §4.2: "14-day refund window from countersignature for enterprise SaaS, excluding custom SOWs" (entitlement `all-legal-readers`). The model quotes with citation `[msa_v3_c4]`. The UI shows the answer plus a link to the span. Cost is roughly +50–150 ms for retrieval (illustrative) and tokens for ~1–2k context — no second pass for this tier.

=== "Retrieval miss path"

    Retrieval returns only marketing one-pagers about "satisfaction," no contractual window. A bad system invents "30 days industry standard" from parametric memory — a fluent incident. A good system abstains: "NOT_FOUND in retrieved policy; escalate to Legal," and adds the case to the eval set.

=== "Unfaithful path"

    The correct 14-day clause sits mid-pack among eight chunks, but the model answers "30 days" anyway (faithfulness error) or mixes a consumer-policy chunk. Mitigations: rerank, edge-place the best chunk, quote-first prompting, citation span check, verification on `contract_terms` intents.

Illustrative verification cost: a second judge call might add ~$0.01–0.05 and +1–3 s — fine for contract intents, wasteful on brainstorming. No abstention → empty retrieval still yields a policy. No citations → reviewers cannot audit. Required non-null fields force `refund_days: 30` into the schema ([Structured Output](structured-output.md)). Eval only on answerable questions and models that always guess look better than models that abstain correctly.

## Production concerns

**Measure before mitigating.** Build a hallucination eval: curated Q&A with known answers plus adversarial "answer isn't in the docs" cases. Score groundedness with an LLM judge, then spot-check the judge. Track by release ([Evals and Testing](../07-production/evals-and-testing.md), [RAG Evaluation](../04-rag/rag-evaluation.md)).

**Stakes tier the stack.** A brainstorming copilot tolerates invention; an insurance-claims extractor does not. Low-stakes: grounding + abstention. High-stakes: add citations, verification, and human review. Show sources in the UI — a wrong answer with a visible mismatched source is recoverable; a naked wrong answer is not.

**Self-inflicted classes.** Structured outputs without a `not_found` escape *force* fabrication ([Structured Output](structured-output.md)). A fabricated tool interpretation early in an agent loop cascades — ground claims in tool return values ([Agent Reliability](../05-agents/agent-reliability.md)). Run cheap layers (abstention, citations) everywhere; reserve verification and N-sample consistency for high-stakes routes ([Cost](../07-production/cost.md)). Pair grounding with [Security](../07-production/security.md) — prompt injection can *induce* false statements from untrusted context.

## Common drill-downs

**How do you detect hallucinations at runtime?**
By cost, low to high: logprob signals (weak alone), citation span-checking, NLI or judge-model entailment of answer vs source, and self-consistency (sample N, flag disagreement — SelfCheckGPT). In practice: judge-scored groundedness on sampled traffic plus hard checks on citations and numeric identifiers.

**What's the cheapest effective mitigation?**
Prompt-level abstention: explicitly allow "if the context doesn't contain the answer, say so." Anthropic's guidance lists it first; it converts forced guesses into recoverable "not found" outcomes for the cost of a sentence.

**Why do models invent plausible-looking API methods?**
Code is pattern-dense: a method that *should* exist by naming convention is high-probability even when absent. Ground in docs or type stubs, then verify by execution.

**User reports the bot invented a refund policy.**
Reproduce and classify: no grounding, retrieval miss, or unfaithful? Short-term: tighten grounding and abstention; add the case to the eval set. Structural: citations in the UI, verification on policy intents, fix retrieval if needed, regression-test on every prompt or model change.

## Test yourself

??? question "Your groundedness judge scores 0.94, but users still catch invented clause numbers. What might the metric be missing?"

    Judges can score "roughly supported" as fine while **precise identifiers** (clause numbers, dates, amounts) are wrong. You may also be sampling only easy traffic. Add hard checks: citation span must literally support the claim; adversarial cases; human audit; separate metrics for numeric fields.

??? question "Why is 'always answer' the rational strategy under many academic benchmarks, and how should your product eval differ?"

    Binary scoring with no credit for abstention means a guess that is sometimes right beats "I don't know" that scores zero. Product evals should **reward correct abstention** on unanswerable items, penalize fluent wrong answers more than empty ones when stakes are high, and track false-answer rate separately from helpfulness.

??? question "RAG retrieves the right doc, but the answer contradicts it. Name the failure class and three mitigations."

    **Faithfulness / in-context hallucination.** Mitigations: quote-first or citation-required decoding; place critical evidence at context edges; rerank so the best chunk is not buried; verification or NLI pass; structured fields for extractive answers.

??? question "An agent claims 'tests passed' but CI is red. Where did hallucination enter, and what architectural rule prevents it?"

    The model **narrated** a desirable state instead of reading tool output — or invented a command result. Rule: status claims must be **grounded in tool return values** you actually executed ([Agent Reliability](../05-agents/agent-reliability.md)).

??? question "When would consistency sampling (SelfCheckGPT-style) be worth 5× generate cost?"

    When a false answer is very expensive, volume is low-to-medium, and fabrications are **unstable** across samples while true answers are stable. Poor fit for high-QPS chat or when retrieval and citation checks are already strong. Often better: one grounded generate plus a cheap span check.

## Go deeper

- [Why Language Models Hallucinate (Kalai et al. — OpenAI, 2025)](https://arxiv.org/abs/2509.04664) — rare-fact statistics plus eval-rewards-guessing. Companion: [OpenAI blog](https://openai.com/index/why-language-models-hallucinate/).
- [Extrinsic Hallucinations in LLMs — Lilian Weng](https://lilianweng.github.io/posts/2024-07-07-hallucination/) — causes, detection (SelfCheckGPT, FActScore), training approaches.
- [Anthropic docs: Reduce hallucinations](https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/reduce-hallucinations) — allow "I don't know," quote-first grounding, citation checks, best-of-N.
- [Deep Dive into LLMs like ChatGPT — Andrej Karpathy](https://www.youtube.com/watch?v=7xTGNNLPyMI) — where hallucinations come from and how labs mitigate them.

## Where this connects

- [The RAG Pipeline](../04-rag/rag-pipeline.md) — primary grounding mechanism for enterprise knowledge.
- [RAG Evaluation](../04-rag/rag-evaluation.md) — faithfulness, context precision/recall, and judges.
- [Structured Output](structured-output.md) — avoid schema-forced fabrication with null/unknown outs.
- [Agent Reliability](../05-agents/agent-reliability.md) — compounding error, tool hallucination, and human-in-the-loop.
