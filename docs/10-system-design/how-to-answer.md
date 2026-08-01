# How to Answer AI System Design

> A repeatable framework: requirements → data → pipeline → serving → evaluation → operations.

AI system design rounds decide leveling. A mid-level answer names components ("we'll use RAG with
a vector DB"); a senior answer sizes them, budgets latency per stage, states what it costs, and
explains how you'd know it's working. This file is the method the worked designs in this folder
follow — internalize the skeleton once, then reuse it on every question.

## The six-phase skeleton

Run every AI design question through the same six phases. For a 45-minute round:

| Phase | Time | What you produce |
|---|---|---|
| 1. Requirements & scope | 5 min | Functional + non-functional list, explicit out-of-scope |
| 2. Capacity estimates | 3–4 min | QPS, corpus size, storage, rough monthly cost |
| 3. High-level architecture | 8–10 min | Boxes-and-arrows: ingestion, index, serving, eval loop |
| 4. Deep dives | 12–15 min | 2–3 components at mechanism depth (interviewer picks, you offer) |
| 5. Evaluation | 5 min | Offline metrics, online metrics, the feedback loop |
| 6. Operations | 5 min | Failure modes, degradation, cost controls, monitoring |

Leave 2–3 minutes for wrap-up: restate the top 2 tradeoffs you made and what you'd do with more time.
The single most common leveling mistake is spending 30 minutes in phase 3 and never reaching 5 and 6 —
evaluation and operations are where applied-AI seniority actually shows, because anyone can draw
retriever → LLM.

### Phase 1: Requirements — ask before you draw

Ask 4–6 clarifying questions, each tied to a design consequence. The generic set for LLM systems:

- **Scale**: users, QPS, corpus size. (Decides sharding, index choice, whether cost is a first-order concern.)
- **Latency target**: interactive chat (~1–2s to first token), search (<500ms), or batch (minutes)? (Decides model size, rerank depth, streaming.)
- **Freshness**: how stale can the index be — seconds, minutes, a day? (Decides incremental vs batch indexing.)
- **Access control**: do different users see different data? (If yes, ACL filtering at retrieval is a core component, not an add-on.)
- **Accuracy/risk tolerance**: what happens when the system is wrong? (Decides guardrails, human-in-the-loop, citation requirements.)
- **Cost envelope**: is there a budget per query or per month? (Decides model tiering and caching aggressiveness.)

Then say out loud what you are NOT building ("I'll assume auth infrastructure exists; I won't design
the ingestion connectors in detail"). Scoping is a senior signal.

### Phase 2: Capacity estimates — the numbers that anchor everything

Do this on the board, rounding aggressively. The four estimates that matter for LLM systems:

1. **Query load**: users × active fraction × queries/day → average QPS → ×5–10 for peak.
   50k users, 10% daily active, 5 queries/day = 25k queries/day ≈ 0.3 QPS average, ~3 QPS peak.
2. **Corpus/index size**: docs × tokens/doc → chunks (÷ ~500 tokens/chunk) → vectors × bytes/vector.
   A 1536-dim float32 vector is ~6 KB; 50M chunks ≈ 300 GB raw, ~75 GB with int8 quantization.
3. **Token throughput**: queries × (prompt + completion tokens). A RAG query with 4k prompt tokens
   and 300 completion tokens at ~$3/M input, ~$15/M output (mid-tier 2026 pricing) ≈ $0.015–0.02/query.
4. **Indexing throughput**: corpus churn/day → docs/sec through the embedding pipeline. Embedding at
   ~$0.02/M tokens means a 25B-token corpus costs ~$500 to embed once — cheap; re-embedding on every
   model change is the real cost (pipeline time, not dollars).

State prices as orders of magnitude with a hedge ("roughly, at mid-2026 pricing"). Being within 2x
with a stated assumption beats refusing to estimate.

### Phase 3: Architecture — always two planes

Every LLM application has an **offline/ingestion plane** (extract → chunk → embed → index) and an
**online/serving plane** (query → retrieve → assemble context → generate → post-process). Draw both,
plus the third loop juniors forget: the **evaluation/feedback plane** (log traces → label/judge →
regression suite → redeploy). Narrate data flow left to right, then say which components you want to
deep-dive and let the interviewer pick.

### Phase 4: Deep dives — mechanism, not vocabulary

In a deep dive, the bar is: could you implement it tomorrow? "We'll rerank" is vocabulary;
"cross-encoder over the top 50 candidates, ~60–80ms, which is why we cap candidates at 50" is
mechanism. Always attach a number (latency, size, cost) and a tradeoff (what you gave up) to every
choice. When you don't know a number, derive it or bound it aloud.

### Phase 5: Evaluation — the applied-AI differentiator

Cover three layers, in order of increasing cost:

- **Component metrics, offline**: retrieval recall@k / MRR against a golden set; judge-scored
  faithfulness and answer relevance on ~100–500 curated queries. Runs in CI on every prompt/model change.
- **System metrics, online**: thumbs up/down rate, deflection/resolution rate, latency p95, cost/query.
- **The loop**: production failures get mined from logs → added to the golden set → the eval suite
  grows to cover the actual failure distribution. Say this explicitly; it's the difference between
  "we have evals" and "we have an eval process."

### Phase 6: Operations — LLM-specific failure modes

Generic reliability plus the four LLM-specific ones: **provider outage/degradation** (fallback model
behind an abstraction, ideally cross-provider), **cost blowout** (per-user token budgets, alerts on
$/query drift), **quality regression** (model version pinning + eval gate before upgrades), and
**prompt injection / data exfiltration** (treat retrieved content as untrusted input, restrict tool
scopes). Name graceful degradation modes: drop reranking, shrink k, fall back to a smaller model,
serve cached answers — in that order.

## Stating assumptions and tradeoffs aloud

- Assumption template: "I'll assume X — say, 5 queries per user per day; if it's 10x that, the design
  changes at the retrieval layer, and I'll flag where." Assumptions are free; silent assumptions are fatal.
- Tradeoff template: "Two options: A gives lower latency, B gives better recall. Given the stated
  <500ms target, I'd pick A and recover recall with a better embedding model." Always tie the pick
  back to a requirement from phase 1 — that's what makes it a decision instead of a preference.
- When corrected, update visibly: "Good point — at that scale the semantic cache hit rate won't pay
  for its complexity; I'd cut it." Defending a wrong branch costs more than the mistake did.

## Failure patterns that sink candidates

1. **Jumping to architecture** — drawing the RAG diagram in minute 2 with no requirements. The
   interviewer now believes you'd build the wrong thing fast.
2. **No numbers** — every component named, nothing sized. Reads as blog-post knowledge, levels you mid.
3. **Ignoring eval and ops** — the answer ends at "then the LLM generates the answer." In applied AI
   that's the halfway point.
4. **Framework name-dropping** — "we'll use LangChain and Pinecone" as a substitute for describing
   what the code does. Name mechanisms; mention tools only as implementations of them.
5. **Uniform depth** — 45 minutes of shallow coverage. Better: explicit shallow passes plus 2–3
   deliberate deep dives.
6. **Treating the LLM as deterministic** — no retry/validation story for malformed output, no
   hallucination mitigation, no version pinning. The interviewer will probe this; pre-empt it.

## Go deeper

- [Building A Generative AI Platform — Chip Huyen](https://huyenchip.com/2024/07/25/genai-platform.html) —
  the canonical component-by-component architecture of an LLM application platform; the mental model behind phase 3.
- [Patterns for Building LLM-based Systems & Products — Eugene Yan](https://eugeneyan.com/writing/llm-patterns/) —
  evals, RAG, caching, guardrails, feedback: the pattern vocabulary interviewers expect.
- [Your AI Product Needs Evals — Hamel Husain](https://hamel.dev/blog/posts/evals/) — the three-level
  eval framework worth reciting in phase 5.
- [Design ChatGPT - System Design Mock Interview (with eBay EM) — Exponent](https://www.youtube.com/watch?v=I9-PUPYZyiw) —
  watch how a real candidate paces requirements → architecture → deep dives on an AI question.
- [A Survey of Techniques for Maximizing LLM Performance — OpenAI](https://www.youtube.com/watch?v=ahnGLM-RC1Y) —
  the prompt-engineering vs RAG vs fine-tuning decision framework, straight from the provider.
