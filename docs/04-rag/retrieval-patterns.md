# Retrieval Patterns

> Query rewriting, HyDE, multi-query, parent-child retrieval, contextual retrieval.

!!! info "Prerequisites"

    - [The RAG Pipeline](rag-pipeline.md) — these patterns slot into the retrieve stage.
    - [Ingestion & Chunking](ingestion-and-chunking.md) — half of them are ingest-time fixes to
      problems chunking created.
    - [Embeddings](../02-embeddings-and-search/embeddings.md) — specifically that queries and
      documents are embedded by the same model but are not the same *kind* of text.

## The intuition

Naive retrieval assumes the user's question already looks like the answer. It usually doesn't.

Picture a library where books are shelved by their *full text* and you have to find one by walking
to the shelf whose contents most resemble what you said. You walk up and mumble *"pto carryover?"*.
That phrase doesn't resemble any book — it's four words, and books are prose. You end up somewhere
vaguely near the HR section, holding nothing.

Two fixes exist, and every pattern on this page is one of them:

- **Fix the question before you walk.** Say more, say it differently, say it in the shape of an
  answer. ("Unused annual leave carries forward as follows…") Now you're walking towards prose that
  resembles prose. This is the **query side**.
- **Fix the shelving.** Label every page with the chapter it came from, and let the librarian hand
  you the whole chapter once one page matches. This is the **index side**.

!!! tip "Key insight"

    Query-side patterns bill **per request, forever**. Index-side patterns bill **once, at ingest**.
    That's not a detail — it's the whole selection criterion. High-QPS systems push work to ingest;
    a huge corpus you can't afford to re-process pushes work to query time. That cost asymmetry is
    how you choose, before any pattern name enters the discussion.

## Why it exists

There are two structural mismatches in naive RAG, and they're worth separating because they have
different cures.

**Mismatch 1 — queries don't look like documents.** Embedding models place text by its overall
shape and vocabulary. A five-word interrogative fragment and a 400-token declarative passage land
in genuinely different regions of the space even when they're *about* the same thing. You are
asking for nearest-neighbour matching between two different distributions.

**Mismatch 2 — what you match on isn't what you want to read.** A small chunk makes a clean,
specific vector (good for matching) and a starved, contextless paragraph (bad for answering). A
large chunk is the reverse. Naive RAG forces one object to play both roles, so it's always wrong
in one direction.

Everything below is a targeted response to one of those two.

## The core idea

Naive RAG embeds the user's raw query and hopes it lands near the right chunks. It often doesn't, for two structural reasons: **queries don't look like documents** (short, interrogative, underspecified vs long, declarative, detailed — so their embeddings live in different regions), and **the chunk you match on isn't always the context you want to generate from**.

The advanced patterns attack one side or the other:

**Query-side (transform the query before retrieval):**
- **Query rewriting** — an LLM cleans up the query: strips chat fluff, resolves pronouns from conversation history ("what about its pricing?" → "what is Product X's pricing?"), expands acronyms. Non-negotiable for multi-turn chat.
- **Multi-query** — LLM generates 3–5 paraphrases/perspectives of the question, retrieve for each in parallel, merge with Reciprocal Rank Fusion. Hedges against a single unlucky embedding.
- **Decomposition** — split a compound question into sub-questions, retrieve per sub-question, answer over the union. For "compare X and Y" questions no single chunk answers.
- **HyDE** — LLM writes a *hypothetical answer document*, and you embed that instead of the query. A fake answer looks like a real answer, so doc-to-doc similarity beats query-to-doc similarity. Fixes the query/document mismatch directly.

**Index-side (change what gets matched vs what gets returned):**
- **Parent-child / small-to-big** — match on small chunks (precise vectors), return the parent section (rich context). Decouples retrieval granularity from generation granularity.
- **Sentence-window** — the extreme version: match on single sentences, return the sentence ± a window of neighbors.
- **Contextual retrieval (Anthropic)** — at ingest, an LLM prepends a 50–100-token blurb situating each chunk in its document before embedding and BM25 indexing, repairing the context that chunking amputated.

The distinction that matters in practice: each pattern buys recall or precision at a cost — extra LLM calls and latency (query-side) or extra ingest compute and storage (index-side). Start with hybrid search + reranking, measure, then add patterns where the eval says retrieval fails.

## How it actually works

```mermaid
flowchart LR
    Q["raw user query<br/>+ chat history"]

    subgraph QS["QUERY SIDE — costs latency, every request"]
        RW["rewrite<br/>resolve pronouns, expand acronyms"]
        MQ["multi-query<br/>3–5 paraphrases"]
        DC["decompose<br/>into sub-questions"]
        HY["HyDE<br/>write a fake answer, embed that"]
    end

    subgraph IS["INDEX SIDE — costs ingest compute, once"]
        PC["parent-child<br/>match small, return big"]
        SW["sentence-window<br/>match sentence, return neighbours"]
        CR["contextual retrieval<br/>LLM blurb prepended at ingest"]
    end

    Q --> QS --> RET["retrieve<br/>hybrid dense + BM25"]
    IS -.->|"shapes what is<br/>indexed and returned"| RET
    RET --> FUSE["fuse + dedupe<br/>RRF, dedupe by parent"]
    FUSE --> RR["rerank"] --> OUT["final context"]

    classDef q fill:#C9CFF5,stroke:#3644B0,color:#22242E
    classDef i fill:#E8EAF8,stroke:#4C5BD4,color:#22242E
    classDef o fill:#FFF4E6,stroke:#D08A2C,color:#22242E
    class RW,MQ,DC,HY q
    class PC,SW,CR i
    class Q,RET,FUSE,RR,OUT o
```

**Why HyDE works.** A bi-encoder maps queries and documents into one space, but short interrogative text and long declarative text cluster differently. HyDE ("Hypothetical Document Embeddings", Gao et al. 2022) asks an LLM to hallucinate a plausible answer passage — factual errors are fine — because what's embedded is the *shape and vocabulary* of an answer, which lands near real answer passages. Mechanism: `query → LLM → fake doc → embed → k-NN → real docs`. The hallucination never reaches the user; it dies after retrieval. Weakness: if the LLM's fake answer is about the wrong topic (out-of-domain query), retrieval follows it off a cliff — and it adds a generation call to every query.

!!! note "Why this matters"

    HyDE is the cleanest demonstration that embedding spaces are *geometry*, not magic.
    The counterintuitive part — that deliberately generating a factually wrong document improves
    retrieval — only makes sense once you've internalized that the embedding encodes shape and
    vocabulary, not truth. Engineers who've only used RAG through a framework tend to find HyDE
    absurd; engineers who understand the geometry find it obvious.

**Why multi-query + RRF works.** Each paraphrase probes a different neighborhood of embedding space; the true answer chunk tends to rank decently for *several* phrasings while noise ranks high for only one. RRF scores each doc `Σ 1/(rank_i + 60)` across lists — rank-based, so no score calibration between runs — and consistent-but-not-top docs beat one-list flukes. Retrievals run in parallel, so latency ≈ one retrieval + one cheap LLM call; cost is k× the vector-DB reads.

**Parent-child mechanics.** Index child chunks (e.g., ~200 tokens) each storing a `parent_id` to its section (e.g., ~1000–2000 tokens). Retrieve children, dedupe by parent, return parents to the prompt. If three children of one parent all match, that's one strong parent, not three prompt slots. Sentence-window is the same idea at sentence granularity — matching text ≠ returned text is the invariant. Watch that returned parents still fit the context budget.

**Contextual retrieval mechanics.** For each chunk, prompt an LLM with (whole document, chunk) → emit 50–100 situating tokens ("This chunk is from ACME's Q2-2023 10-Q, discussing revenue growth over Q1…"), prepend to the chunk, then embed and BM25-index the combined text. Prompt caching makes it affordable (~$1.02/M document tokens, since the document prefix is cached across its chunks). Anthropic's numbers: contextual embeddings −35% retrieval failures; + contextual BM25 −49%; + reranking −67%. It's an *ingest-time* cost, so query latency is untouched — the opposite tradeoff from HyDE.

**When each pattern pays:**

| Pattern | Fixes | Extra cost | Reach for it when |
|---|---|---|---|
| Rewriting | Conversational/underspecified queries | 1 cheap LLM call | Multi-turn chat, always |
| Multi-query | Phrasing sensitivity, low recall | 1 LLM call + k retrievals (parallel) | Recall@k is low, phrasings vary |
| Decomposition | Multi-part questions | LLM call + n retrievals | Comparison/aggregation queries fail |
| HyDE | Query↔doc embedding mismatch | 1 LLM generation per query (latency!) | Zero-shot domains, terse queries, no tuned embeddings |
| Parent-child | Precision vs context tension | Index complexity, 2-level storage | Chunks too small to answer from, too big to match |
| Sentence-window | Same, finer | Many more vectors | Dense factual docs, pinpoint claims |
| Contextual retrieval | Chunks ambiguous out of context | One-time LLM pass at ingest | Corpus of self-similar docs (filings, contracts, versioned manuals) |

## The flows

Three end-to-end paths, chosen by *where* you spend compute and *why* retrieval is failing.

| Flow | Sequence | When it applies | What breaks it |
|---|---|---|---|
| **Query-side transform** | raw query (+ history) → rewrite and/or multi-query / decompose / HyDE → hybrid retrieve → fuse (RRF) → dedupe → rerank → context | Multi-turn chat, phrasing-sensitive recall, query↔doc embedding mismatch | Latency stacking (chained LLM calls before retrieval); bad rewrite silently corrupts everything; HyDE topical error; no logging of transformed query |
| **Index-side enrich** | at ingest: parent-child links *or* sentence windows *or* contextual blurbs → embed/index enriched units → at query: match small / return parent (or use self-describing chunks) | High QPS on a stable corpus; chunk size dilemma; self-similar docs | Re-ingest cost; parent overflow of context budget; no parent dedupe (same section three times in the prompt) |
| **Diagnose-then-apply** | golden-set eval → classify failure (phrasing / multi-part / context starvation / ambiguity) → apply *one* matching pattern → re-measure | Deciding what to add next | Stacking every pattern by default — cost and latency up, quality flat |

The operational model: query-side bills forever per request; index-side bills once. High-QPS systems push work to ingest; corpora you cannot re-process push work to query time.

## A worked example

Third turn of a conversation on the [governed enterprise platform](../index.md#the-running-example).
Earlier turns discussed the 2026 travel policy. The user now types:

> *"and what about contractors?"*

**Naive retrieval.** Embed those four words. The nearest chunks are about *contractor onboarding*,
*contractor invoicing*, and a vendor-management SOP. Travel appears nowhere. The model answers
fluently about contractor onboarding. The user assumes it answered the question they meant.

Now each pattern, applied to the same input:

=== "Rewriting"

    A cheap model sees the last few turns plus the new message and emits:

    ```text
    Does the 2026 travel and expense policy apply to contractors?
    ```

    One small LLM call, ~250 ms. Retrieval now lands on the *Eligibility* section of the travel
    policy. **This is the single highest-value pattern for any chat product**, and the most
    commonly missing one.

=== "Multi-query + RRF"

    From the rewritten query, generate paraphrases and retrieve for each in parallel:

    ```text
    1. Does the 2026 travel and expense policy apply to contractors?
    2. Travel expense eligibility for non-employees and contingent workers
    3. Are contractors reimbursed for business travel?
    ```

    Query 2 is the one that matters — the policy says *"contingent workers"*, never
    *"contractors"*. Naive retrieval would have missed it entirely on vocabulary. RRF fuses the
    three ranked lists: the eligibility chunk appears at ranks 4, 1, and 6 across them, scoring
    `1/64 + 1/61 + 1/66 ≈ 0.047` — far above a chunk that ranked 2nd in one list and nowhere else
    (`1/62 ≈ 0.016`).
    **Consistency across phrasings beats a single lucky hit.**

=== "HyDE"

    Ask the model to write the answer it *imagines*, then embed that:

    ```text
    Contingent workers and independent contractors engaged under a
    statement of work are eligible for reimbursement of business travel
    expenses, subject to prior written approval from the engaging
    manager. Per-diem rates match those applicable to employees...
    ```

    Some of that is invented — and it doesn't matter. It's now 40 tokens of *policy prose* rather
    than 4 tokens of chat, so it sits in the same region of the space as real policy chunks. Note
    that it independently produced "contingent workers," solving the same vocabulary problem
    multi-query solved. The fake document is discarded after retrieval; the user never sees it.

=== "Parent-child"

    Retrieval matches a 180-token child chunk:

    ```text
    child #4412: "...eligibility extends to contingent workers engaged
    under an active statement of work."
    ```

    True, but unusable alone — eligible for *what*, under what conditions? The system returns
    `parent_id: sec-3-eligibility`, a 1 400-token section containing the definition, the approval
    threshold, and the exclusions. **Matched on the precise sentence, generated from the complete
    section.** If children #4412 and #4415 both match, they dedupe to one parent — one context
    slot, not two.

=== "Contextual retrieval"

    Nothing happens at query time at all. At ingest, each chunk was rewritten before embedding:

    ```text
    "This chunk is from the 2026 Travel & Expense Policy, section 3
    (Eligibility), defining which worker categories may claim travel
    expenses. — ...eligibility extends to contingent workers engaged
    under an active statement of work."
    ```

    The chunk is now self-describing, so even the naive four-word query has a better chance, and
    every other query improves too. Query latency: unchanged. Cost: one LLM pass over the corpus,
    paid once.

!!! warning "Common misconception"

    "More patterns is better retrieval." Stacking rewriting + HyDE + multi-query naively can add
    a second or more *before retrieval even starts*, and they substantially overlap — all three
    above independently fixed the same vocabulary gap. Each pattern is a **hypothesis about why
    your retrieval fails.** Diagnose with an eval set first, apply the one that matches, re-measure.
    Adding all of them by default is how you get a slow, expensive pipeline that isn't measurably
    better.

## Production concerns

- **Latency stacking:** every query-side LLM call adds 200–1000 ms *before* retrieval even starts. Rewriting+HyDE+multi-query naively chained can double time-to-first-token. Use a small/fast model for query transforms; run what you can in parallel; consider skipping transforms when the raw query already retrieves confidently (score threshold). (See [latency.md](../07-production/latency.md).)
- **Cost asymmetry:** query-side patterns bill on every request forever; index-side patterns bill once per ingest. High-QPS systems push work to ingest (contextual retrieval, better chunking); low-QPS/huge-corpus systems prefer query-side.
- **Failure amplification:** HyDE and rewriting insert an LLM *upstream* of retrieval — a bad rewrite silently corrupts everything downstream and is invisible unless you log the transformed query alongside the original. Log both; eval retrieval on both. (See [observability.md](../07-production/observability.md).)
- **Merging needs discipline:** multi-query/decomposition return overlapping chunk sets — dedupe by chunk ID, fuse by RRF, cap the final context; otherwise you blow the token budget with near-duplicates.
- **Measure before adopting:** each pattern is a hypothesis about *why* retrieval fails. Run a golden-set eval (recall@k, MRR — see [rag-evaluation.md](rag-evaluation.md)), find the failure class, apply the matching pattern, re-measure. Stacking all patterns by default is a cost/latency anti-pattern.

## Common drill-downs

**Explain HyDE and why it beats embedding the raw query.**
Queries and documents are different text distributions; bi-encoders embed them into imperfectly aligned regions. HyDE has an LLM generate a hypothetical answer passage and embeds *that*, converting query-to-doc matching into doc-to-doc matching. The fake document's factual errors don't matter — only its answer-like shape and vocabulary do; it's discarded after retrieval. Costs one LLM call of latency per query; risky when the LLM guesses the wrong topic entirely.

**Multi-query retrieval — mechanism and when it's worth k× the retrieval cost.**
LLM writes 3–5 reformulations, retrieve for each in parallel, merge with RRF (rank-based fusion, no score calibration needed). Correct chunks rank moderately across many lists and get boosted; flukes don't. Worth it when eval shows recall failures from phrasing sensitivity; vector reads are cheap, so the real cost is the LLM call and merge complexity.

**What problem does parent-child retrieval solve?**
The chunk-size dilemma: small chunks embed precisely but starve the generator; large chunks embed mushily. Split the roles — index small children for matching, return their parent section for generation. Dedupe children by parent so one strong section doesn't fill three context slots.

**How does Anthropic's contextual retrieval work and what did it measure?**
At ingest, an LLM sees the full document plus each chunk and writes 50–100 tokens of situating context, prepended before both embedding and BM25 indexing — restoring referents ("the company", "this quarter") that chunking severed. Prompt caching keeps it ~$1 per million document tokens. Measured: −35% retrieval failures from contextual embeddings, −49% adding contextual BM25, −67% adding reranking.

**HyDE vs contextual retrieval — how do you choose?**
Same disease (embedding mismatch/ambiguity), opposite ledgers: HyDE pays per query at query time, no ingest changes — good for low QPS or corpora you can't re-index. Contextual retrieval pays once at ingest, zero query latency — good for high QPS on a stable corpus. High-QPS systems generally prefer ingest-time fixes.

**User asks "how does it compare to the previous version?" mid-conversation. What must happen before retrieval?**
Query rewriting with conversation context: resolve "it" and "previous version" into explicit entities ("compare FooLib 3.0 to FooLib 2.x performance") using the chat history, then retrieve on the rewritten query. Embedding the raw utterance retrieves noise — this is the most common production retrieval bug in chat products.

**When is sentence-window better than plain small chunks?**
When answers hinge on pinpoint claims inside dense text (legal clauses, API notes): match on the single most precise sentence, then return it with ±2–3 neighbors so the generator sees the qualifying context. Same precision as sentence-level chunks without their context starvation; cost is many more vectors in the index.

**You've added HyDE + multi-query + rewriting and latency doubled. Fix it?**
Audit against eval data — keep only transforms that move recall. Use a small fast model for transforms, parallelize (HyDE generation alongside BM25 on the raw query), gate transforms behind a confidence threshold on cheap first-pass retrieval, and consider moving the fix to ingest (contextual retrieval) to unload the query path.

## Test yourself

??? question "HyDE deliberately generates a document that may be factually wrong. Why doesn't that corrupt the answer?"

    Because the generated document is never shown to anyone and never enters the final prompt — it
    exists only to produce an embedding. What that embedding encodes is the *register and
    vocabulary* of an answer to this question, which is what makes it land near real answer
    passages. The fake document is deleted the moment retrieval returns. The genuine risk isn't
    factual error; it's **topical** error — if the model guesses the wrong subject entirely, the
    embedding points at the wrong region and retrieval follows it there.

??? question "Your chat RAG works fine on the first question of every conversation and poorly from the second onward. Diagnose it."

    You're missing query rewriting. Follow-up turns are full of pronouns and ellipsis — "what about
    contractors?", "and the older version?" — which carry almost no standalone semantic content.
    Embedded raw, they retrieve on whatever few words are present rather than on what the user
    means. The fix is a cheap LLM pass that condenses recent history plus the new message into one
    self-contained query before retrieval. Log both the raw and rewritten query, because a bad
    rewrite is otherwise invisible.

??? question "RRF sums 1/(rank + 60). Why the constant 60, and what would happen at 0?"

    The constant damps the influence of top ranks. At k=0, rank 1 scores 1.0 and rank 2 scores 0.5
    — a single first place would dominate everything else, so one list's fluke wins outright. At
    k=60, rank 1 scores ~0.0164 and rank 2 ~0.0161: nearly equal, so the signal that actually
    accumulates is *appearing in many lists* rather than *topping one*. That's exactly the property
    you want from fusion. 60 is an empirical default from the original RRF work, not a magic number
    — but the direction of the tradeoff is the thing to understand.

??? question "You run 50 QPS over a stable 200k-document corpus and retrieval quality is your bottleneck. Rank HyDE and contextual retrieval, with reasoning."

    Contextual retrieval, clearly. It's an ingest-time cost paid once over a corpus that isn't
    churning, and it adds zero query latency at 50 QPS. HyDE would add an LLM generation to every
    one of those 50 requests per second — permanently, both in latency and in bill — to solve a
    substantially overlapping problem. The general rule: **when the corpus is stable and QPS is
    high, move work to ingest.** HyDE earns its place when you can't re-index (third-party or
    read-only corpus) or when traffic is low enough that per-query cost is irrelevant.

??? question "Parent-child retrieval returns three matching children from the same parent. What must the implementation do, and why?"

    Dedupe by `parent_id` before assembling context. Otherwise the same parent section is pasted
    into the prompt three times — burning three context slots on identical text, crowding out other
    relevant sections, and wasting tokens. Correctly handled, three matching children are *evidence
    that this parent is strongly relevant*, which is a ranking signal, not a reason to include it
    repeatedly.

## Go deeper

- [Precise Zero-Shot Dense Retrieval without Relevance Labels — Gao et al., 2022](https://arxiv.org/abs/2212.10496) — the HyDE paper; short and readable.
- [Introducing Contextual Retrieval — Anthropic](https://www.anthropic.com/news/contextual-retrieval) — mechanism, cost math, and the benchmark numbers cited above.
- [Building Performant RAG Applications for Production — LlamaIndex](https://developers.llamaindex.ai/python/framework/optimizing/production_rag/) — decoupling retrieval chunks from synthesis chunks, structured and recursive retrieval.
- [RAG from scratch: Part 5 (Query Translation — Multi Query) — LangChain](https://www.youtube.com/watch?v=JChPi0CRnDY) — short, code-first walkthrough of multi-query with RRF.
- [RAG from scratch: Part 9 (Query Translation — HyDE) — LangChain](https://www.youtube.com/watch?v=SaDzIVkYqyY) — HyDE mechanism and implementation in the same series.

## Where this connects

- [Hybrid Search](../02-embeddings-and-search/hybrid-search.md) — RRF in full, and why rank fusion
  beats score normalization.
- [Rerankers](../02-embeddings-and-search/rerankers.md) — the precision stage these patterns feed;
  hybrid + rerank first, then reach for these.
- [RAG Evaluation](rag-evaluation.md) — the only honest way to decide which of these patterns your
  system actually needs.
- [Advanced RAG](advanced-rag.md) — when even a well-tuned fixed pipeline isn't enough, the model
  itself starts driving retrieval.
