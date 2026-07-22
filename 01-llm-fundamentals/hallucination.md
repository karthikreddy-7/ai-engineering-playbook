# Hallucination

> Why models hallucinate, grounding, and the mitigation layers.

## The interview answer

Hallucination is the model producing fluent, confident content that is false — fabricated citations, invented API methods, wrong dates, plausible-but-nonexistent facts. The key interview move is explaining **why it's structural, not a bug**: the model is a next-token predictor trained to produce *statistically plausible* continuations. There is no internal fact database and no truth check — "true" and "plausible-sounding" are the same thing to the training objective wherever the training data is thin, contradictory, or the fact is rarer than the pattern it fits.

OpenAI's 2025 analysis ("Why Language Models Hallucinate") sharpened this: even with perfect data, the statistics of generation make some errors inevitable (rare "singleton" facts can't be reliably learned), and — crucially — **post-training and benchmarks reward guessing**. Most evals score binary right/wrong with no credit for "I don't know," so a model that always guesses outperforms a calibrated one that abstains. Models are optimized to be good test-takers; confident fabrication is the learned optimal strategy under that grading. Hallucination is therefore *reducible* (better grounding, calibration, abstention rewards) but not *eliminable* — which is why applied engineering treats it as a risk to be layered against, not a bug to be fixed once.

Two useful distinctions to name: **extrinsic** hallucination (contradicts world knowledge — fabricated facts) vs **faithfulness/in-context** hallucination (contradicts the provided source — the one RAG evals measure as "groundedness"); and hallucination vs *staleness* (a fact true at training cutoff, false today — mitigated by retrieval, not by anti-hallucination prompting).

The mitigation stack, bottom to top: **grounding** (RAG/tools — put the truth in the context; models are far more faithful to context than to parametric memory), **citations** (make every claim auditable against a source), **abstention** ("say 'I don't know' when unsure" — cheap and measurably effective), **verification** (a second model/pass checks claims against sources), and **human review** gated by stakes.

## How it actually works

**Why the objective produces confident errors.** Pretraining minimizes cross-entropy on next tokens: the model learns the *distribution* of text. For well-attested facts, plausible ≈ true. For a fact seen once (or never), the learned distribution around "The paper was published in ___" still has to put mass somewhere — and it lands on the most pattern-typical continuation. Calibration makes it worse-looking: the model's fluency is uniform whether the underlying knowledge is solid or vapor, so confidence in tone carries no signal.

**Why RLHF/benchmarks amplify it.** Human raters and automated benchmarks prefer complete, confident answers; abstentions score zero. Kalai et al. frame it as an exam under negative-marking-free grading: the optimal strategy is to always answer. Fixing this at the training level means scoring schemes that reward calibrated uncertainty — an active 2025–26 shift in how labs eval (and why newer models refuse/hedge more appropriately than 2023-era ones).

**Classic failure surfaces** to name in interviews: citations/references (title-author-venue is a high-plausibility, low-constraint pattern), niche entities and long-tail facts, numbers and dates, self-knowledge ("why did you say that?" — post-hoc confabulation), API/library details (invented methods that *should* exist), and compounding errors in multi-step agent chains (one hallucinated intermediate poisons everything downstream).

**How each mitigation layer works:**

| Layer | Mechanism | Cost | Catches |
|---|---|---|---|
| Grounding (RAG/tools) | Relevant source text in context; model conditions on it instead of parametric memory | Retrieval infra | Staleness + most extrinsic hallucination — *if* retrieval finds the right text |
| Prompted grounding rules | "Answer only from the documents; quote first; say if absent" | ~Free | Ungrounded drift; forces the model off parametric memory |
| Citations | Per-claim source spans (native citation modes or prompted quote-extraction) | Small tokens | Makes fabrication *detectable*; enables programmatic span-checking |
| Abstention | Explicit permission + instruction to say "I don't know" / return `not_found` | ~Free | Forced guesses on absent info (biggest bang-for-buck prompt fix) |
| Verification pass | Second call: "for each claim, find a supporting quote; retract if none" — or NLI/judge model scoring entailment | +1 call latency/cost | Residual unfaithfulness; used in high-stakes pipelines |
| Consistency sampling | Sample N answers; disagreement flags low confidence (SelfCheckGPT-style) | N x cost | Unstable fabrications (hallucinations vary across samples; facts don't) |
| Human-in-the-loop | Review gated by stakes/confidence routing | People | Everything else; mandatory for medical/legal/financial output |

**Note what's downstream:** RAG converts the hallucination problem into a retrieval-quality + faithfulness problem — retrieval misses cause a distinct failure ("confident answer from the wrong chunk"), and faithfulness must itself be measured (groundedness metrics; section 04 covers RAG evaluation).

## Production concerns

- **Measure before mitigating.** Build a hallucination eval: curated Q&A with known answers + adversarial "answer isn't in the docs" cases; score groundedness (claims supported by retrieved context) with an LLM judge and spot-check the judge. Track by release — model upgrades and prompt changes both move it.
- **Stakes-tiered design.** A brainstorming copilot tolerates hallucination; an insurance-claims extractor doesn't. Match layer count to blast radius: low-stakes = grounding + abstention; high-stakes = + citations + verification + human review. Engineering answer interviewers want: "how much depends on cost of error."
- **UX is a mitigation layer.** Show sources, link citations, badge confidence, phrase uncertainty honestly. Users who can verify catch what pipelines miss; a wrong answer with a visible (mismatched) source is recoverable, a naked wrong answer is not.
- **Schema-forced fabrication.** Structured outputs without a `not_found`/nullable escape *force* the model to fill fields it doesn't know (see [structured-output.md](structured-output.md)) — a self-inflicted hallucination class.
- **Agent loops compound it.** A fabricated tool result interpretation or invented file path early in a loop cascades. Mitigate with verifiable tools (run the code, don't ask if it would work), grounding claims in tool outputs, and progress claims audited against actual results.
- **Cost realism.** Verification passes and N-sample consistency multiply spend; reserve them for the high-stakes routes and let cheap layers (abstention prompts, citations) run everywhere.

## Questions they ask

**"Why do LLMs hallucinate?"**
The training objective optimizes plausibility, not truth — there's no fact store or truth check. Rare facts can't be reliably learned even from clean data, and post-training/benchmarks reward confident guessing over abstention (binary grading gives "I don't know" zero credit). So fabrication is the learned optimal strategy, structural rather than incidental.

**"Can you eliminate hallucination?"**
No — it's inherent to the objective and the statistics of rare facts. You reduce and contain it: grounding, citations, abstention, verification, human review, matched to stakes. Any claim of "zero hallucination" should trigger skepticism.

**"How does RAG reduce hallucination — and what new failure does it introduce?"**
Puts the relevant truth in context, where models are much more faithful than to parametric memory, and fixes staleness. New failure: retrieval misses or wrong chunks → confidently grounded-*looking* answers from wrong sources, plus residual unfaithfulness to the provided text. So you must eval retrieval quality and groundedness separately.

**"How do you detect hallucinations at runtime?"**
Options by cost: logprob/confidence signals (weak), citation span-checking (does the quoted source actually contain the claim?), NLI/judge model scoring answer-vs-source entailment, and self-consistency (sample N, flag disagreement). In practice: judge-scored groundedness on sampled traffic + hard checks on citations.

**"What's the cheapest effective mitigation?"**
Prompt-level abstention: explicitly allow and instruct "if the context doesn't contain the answer, say so." Anthropic's own guidance lists it first; it converts forced guesses into recoverable "not found" outcomes for the cost of a sentence.

**"Extrinsic vs faithfulness hallucination?"**
Extrinsic: contradicts world knowledge (fabricated fact/citation). Faithfulness: contradicts the provided source — the model had the truth in context and drifted anyway. RAG evals measure the second as groundedness; both need separate tracking.

**"User reports the bot invented a refund policy. Walk through your response."**
Reproduce and classify (no grounding? retrieval miss? unfaithful to retrieved policy?). Short-term: tighten grounding rules + abstention, add the case to the eval set. Structural: citations in the UI, verification on policy-type intents, retrieval fix if it was a miss, and regression-test the eval on every prompt/model change.

**"Why do models invent plausible-looking API methods?"**
Code is pattern-dense: a method that *should* exist by naming convention is high-probability under the objective even if absent from the real library. Mitigation is grounding in the actual docs/type stubs (retrieval or context stuffing) plus verification by execution — compile/run beats asking the model to double-check.

## Go deeper

- [Why Language Models Hallucinate (Kalai, Nachum, Vempala, Zhang — OpenAI, 2025)](https://arxiv.org/abs/2509.04664) — the statistical inevitability argument plus the eval-rewards-guessing thesis; the current canonical citation.
- [Extrinsic Hallucinations in LLMs — Lilian Weng](https://lilianweng.github.io/posts/2024-07-07-hallucination/) — deep survey: causes, detection methods (SelfCheckGPT, FactScore), and anti-hallucination training approaches.
- [Anthropic docs: Reduce hallucinations](https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/reduce-hallucinations) — the practical playbook: allow "I don't know," quote-first grounding, citation-verified claims, best-of-N checks.
- [Deep Dive into LLMs like ChatGPT — Andrej Karpathy](https://www.youtube.com/watch?v=7xTGNNLPyMI) — includes the clearest lay explanation of where hallucinations come from and how labs mitigate them in post-training.
