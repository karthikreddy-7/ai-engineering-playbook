# RAG Evaluation

> Faithfulness, context precision/recall, RAGAS, golden datasets, LLM-as-judge and its failure modes.

## The interview answer

The framing that separates candidates: RAG is two systems glued together, so **evaluate the retriever and the generator separately** — an end-to-end "answer looks good" score can't tell you whether to fix chunking or the prompt.

**Retrieval metrics** (deterministic, need labeled query→relevant-chunk pairs):
- **Hit rate / recall@k** — fraction of queries where a relevant chunk appears in the top k. The first number to fix: if the evidence never arrives, nothing downstream matters.
- **MRR** — mean of 1/rank of the first relevant chunk; rewards putting the answer near the top, where the generator attends most.
- **nDCG@k** — rank-weighted gain over all relevant chunks with graded relevance; the finest-grained, standard in search teams.

**Generation metrics** (the RAGAS quartet — each isolates one failure):
- **Faithfulness** — is every claim in the answer supported by the retrieved context? Low = hallucination *despite* the evidence.
- **Answer relevancy** — does the answer actually address the question? (Can be faithful yet off-topic.)
- **Context precision** — of what was retrieved, how much was relevant, and was the relevant material ranked high? Low = noisy context diluting the prompt.
- **Context recall** — did retrieval fetch *everything* needed for the reference answer? Low = missing evidence → incomplete answers.

Precision/recall diagnose the retriever; faithfulness/relevancy diagnose the generator. A 2×2 you can draw in the interview: low context recall → fix retrieval (chunking, hybrid search, k); high recall but low faithfulness → fix generation (grounding prompt, model, context packing).

Since judging "is this claim supported?" needs language understanding, these are scored by **LLM-as-judge**, which is scalable but has known biases you must name (position, verbosity, self-preference) and must itself be validated against human labels. Everything runs against a **golden dataset** offline before ship, plus cheaper **online** signals (thumbs, deflection, refusal rate) in production.

## How it actually works

**How RAGAS computes each score** (know the mechanism, not just the name):

| Metric | Computation | Needs ground truth? |
|---|---|---|
| Faithfulness | LLM decomposes the answer into atomic claims → LLM checks each claim against retrieved context → supported claims / total claims | No |
| Answer relevancy | LLM generates several questions *from the answer* → embed them → mean cosine similarity to the original question (an off-topic or padded answer yields questions unlike the user's) | No |
| Context precision | For each retrieved chunk at rank i, LLM judges relevance → rank-weighted mean of precision@i at the relevant positions, so relevant-chunks-ranked-high scores best | Reference (or answer) |
| Context recall | Decompose the reference answer into claims → fraction of claims attributable to the retrieved context | Yes — reference answer |

Note the design: every metric is a *ratio of verifiable sub-judgments* (claim-level checks), not one holistic 1–10 vibe score — decomposition makes LLM judging far more reliable and auditable.

**Retrieval metrics at survival depth.** For query set Q with labeled relevant chunks: hit rate@k = |{q : top-k contains a relevant chunk}| / |Q|. MRR = mean(1/rank_first_relevant), 0 if absent. nDCG@k = DCG@k / ideal-DCG@k where DCG = Σ rel_i / log2(i+1) — graded relevance, all positions count. Use hit rate to size k, MRR when one chunk suffices, nDCG when multiple chunks with degrees of relevance matter. These are cheap and deterministic — run them on every chunking/embedding/reranker change.

**Golden datasets — how you actually build one:**
1. Seed with **real user queries** from logs (or stakeholder interviews pre-launch) — synthetic-only sets miss how users actually phrase things.
2. **Synthesize** to scale: LLM generates questions *from* corpus chunks (RAGAS test-set generation does this, evolving simple questions into multi-hop/reasoning variants); the source chunk is automatically the retrieval label.
3. **Human-review** a stratified sample; discard unanswerable or trivial generations.
4. Cover the hard classes deliberately: multi-hop, no-answer-exists (tests refusal), ambiguous, time-sensitive.
5. **Version it and grow it from production failures** — every escalated bad answer becomes a regression test. 50–200 curated examples beat 5,000 noisy ones; this is your CI gate for prompt/model/index changes.

**LLM-as-judge failure modes** (they will ask; from Zheng et al.'s "Judging LLM-as-a-Judge", MT-Bench):
- **Position bias** — in pairwise A/B comparison, judges favor the first-presented answer. Mitigation: judge both orders, count only consistent verdicts.
- **Verbosity bias** — longer answers score higher independent of quality. Mitigation: instruct against it, control length, or score decomposed claims instead of whole answers.
- **Self-preference / self-enhancement** — judges favor outputs in their own model family's style. Mitigation: judge from a different family than the generator.
- **Limited reasoning** — judges miss subtle factual/math errors; they're weakest exactly where generators are weakest. Mitigation: reference-guided judging (give the judge the ground truth), decomposition into atomic checks.
- Plus: score non-determinism (pin temperature 0, use rubrics + few-shot anchors) and drift when the judge model version changes (version-pin judges; re-baseline on upgrade).
The meta-rule: **calibrate the judge** — label 50–100 examples by hand, measure judge-human agreement, and only trust the judge where agreement is high.

## Production concerns

- **Offline vs online split:** offline = golden set + full metric suite on every change (CI for your RAG stack); online = sampled continuous scoring, because you have no ground truth in production. Online proxies: faithfulness spot-checks on a sample (judges cost money — 1–5% sampling), thumbs up/down, answer/refusal rates, retrieval-score distributions, escalation-to-human rate, citation-click-through.
- **Cost of judging:** every judged answer is 1–3 extra LLM calls (claim extraction + verification). At scale: sample, use a cheaper judge for triage and a strong judge for the flagged tail, and cache judgments for identical (query, context) pairs.
- **Metric gaming:** optimize faithfulness alone and the system learns to answer "I don't know" constantly (perfectly faithful, useless). Always report faithfulness *with* answer relevancy and refusal rate as a balancing set.
- **Regression discipline:** embedding-model upgrades, chunking changes, and prompt edits all silently shift retrieval; gate merges on golden-set thresholds (e.g., recall@5 must not drop >2 pts) exactly like unit tests.
- **Drift:** corpus changes and user-query mix changes decay both the system and the *relevance of your golden set* — refresh the eval set quarterly from live traffic, and monitor retrieval-score distributions for shift.
- **The judge is a model in production too:** it has versions, drift, and failure modes; track judge-human agreement over time, not just system scores.

## Questions they ask

**Q: How do you evaluate a RAG system?**
Split the pipeline. Retriever: golden (query → relevant chunk) pairs, measure recall@k / MRR / nDCG — deterministic and cheap. Generator: faithfulness (claims supported by context) and answer relevancy, scored by a calibrated LLM judge. Context precision/recall bridge the two. Offline on a versioned golden set for every change; online via sampled judging plus behavioral signals (feedback, refusals, escalations).

**Q: Define faithfulness vs answer relevancy — why do you need both?**
Faithfulness: fraction of answer claims supported by retrieved context (anti-hallucination). Relevancy: does the answer address the asked question. They're orthogonal — "Paris is in France" may be perfectly faithful to context yet irrelevant to "What's the capital of Germany?"; and a relevant answer can be fabricated. Optimizing either alone is gameable (empty answers are vacuously faithful).

**Q: Context precision vs context recall?**
Both grade the retriever. Recall: is everything needed present in the retrieved set (computed against a reference answer's claims)? Precision: is what was retrieved relevant and ranked high (rank-weighted)? Low recall → cast wider (higher k, hybrid search, better chunking). Low precision → tighten (reranker, filters, smaller k). They trade off through k, which is why you report both.

**Q: How does RAGAS compute faithfulness without ground truth?**
Two LLM steps: decompose the generated answer into atomic claims; verify each claim for support against the retrieved context; score = supported/total. No reference answer needed — the retrieved context *is* the ground truth being checked against, which is what makes faithfulness runnable online.

**Q: What are the failure modes of LLM-as-judge?**
Position bias (favors first answer in pairwise — swap orders and require consistency), verbosity bias (longer scores higher — decompose or control length), self-preference (judge favors its own family — use a different family), and weak reasoning on subtle errors (give references, decompose to atomic checks). Plus non-determinism and judge-version drift. Root mitigation: measure judge-human agreement on a labeled sample before trusting any number.

**Q: How would you build the golden dataset with no users yet?**
Synthesize from the corpus: LLM generates questions per chunk (chunk = retrieval label), evolve some into multi-hop and ambiguous variants, add no-answer cases, then human-review a sample for answerability and realism. Post-launch, continuously swap in real logged queries and every production failure as a regression case. Keep it versioned; keep it small and curated.

**Q: Hit rate vs MRR vs nDCG — when does each matter?**
Hit rate@k: binary "did the evidence arrive" — sizes k and gates everything. MRR: position of the *first* relevant chunk — right metric when one chunk answers and prompt order matters. nDCG: multiple relevant chunks with graded relevance — the search-quality workhorse. Report hit rate for go/no-go, nDCG for ranking tuning.

**Q: Your offline scores are great but users complain. Why?**
Golden set doesn't match real traffic (query mix drift, phrasings, topics); corpus staleness (eval ran on an old index snapshot); judge miscalibration inflating scores; or the complaints target latency/format/tone — dimensions your metrics never measured. Fix: mine complaint logs into the eval set, re-calibrate the judge against fresh human labels, and add the missing dimensions (latency SLO, format checks) to the suite.

**Q: How do you evaluate in production where there's no ground truth?**
Reference-free metrics on samples (faithfulness, relevancy — both computable from query+context+answer alone), implicit signals (thumbs, regenerations, escalations, citation clicks, session abandonment), and distribution monitoring (retrieval similarity scores, refusal rate, answer length). Route flagged low-faithfulness samples to human review; feed confirmed failures back into the golden set.

## Go deeper

- [Ragas documentation — available metrics](https://docs.ragas.io/en/stable/concepts/metrics/available_metrics/) — precise definitions and prompts behind faithfulness, relevancy, precision, recall, plus test-set generation.
- [Ragas on GitHub](https://github.com/vibrantlabsai/ragas) — the reference implementation; reading the metric prompts is the fastest way to really understand the scores.
- [Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena — Zheng et al., 2023](https://arxiv.org/abs/2306.05685) — the canonical judge-bias paper: position, verbosity, self-enhancement biases and mitigations.
- [Your AI Product Needs Evals — Hamel Husain](https://hamel.dev/blog/posts/evals/) — the practitioner's case for eval infrastructure as the core of LLM product iteration.
- [Systematically Improving Your RAG — Jason Liu](https://jxnl.co/writing/2024/05/22/systematically-improving-your-rag/) — synthetic-data baselines, leading vs lagging metrics, feedback loops.
- [AI Agent Evaluation with RAGAS — James Briggs](https://www.youtube.com/watch?v=-_52DIIOsCE) — hands-on RAGAS walkthrough over a real LangChain pipeline.
