# Rapid Fire: RAG

> Question → 3-line answer, flashcard style.

!!! info "Prerequisites"

    [RAG](../04-rag/index.md) — work through the full section first. This deck strengthens recall
    of material you already understand; it will quietly fail you on material you don't.

## How to use this deck

Cover the answer. Read only the question. **Say your answer out loud, in full sentences**, as if
explaining it to someone who hasn't read the page. Then uncover and compare — not "did I know
it?" but *did I say it as cleanly as that?*

Recognising an answer feels almost identical to being able to produce one, and the two come apart
the moment you have to actually explain something. Anything you couldn't say fluently is a signal
to reread its full page, one click away below.

## Pipeline and chunking

**Walk me through a RAG pipeline.**
Ingestion: load → parse → chunk → embed → index (vector + often BM25). Query: rewrite/expand the query → retrieve top-k (hybrid) → rerank → assemble context with citations → generate grounded answer → evaluate. Production adds freshness sync, ACL filtering, caching, and monitoring.

**Why RAG instead of stuffing everything in context or fine-tuning?**
RAG gives updatable knowledge (re-index, no retraining), per-user access control, citations, and cost proportional to the retrieved slice, not the corpus. Long context can't hold millions of documents and reprocesses everything per query; fine-tuning bakes knowledge in statically and hallucinates facts.

**What are the main chunking strategies?**
Fixed-size token windows with overlap (baseline), recursive/structure-aware splitting on headings, paragraphs, and code blocks (default choice), semantic chunking on embedding-similarity breakpoints (costlier, sometimes better), and layout-aware chunking for tables/PDFs. Respecting document structure beats any clever size.

**What's the chunk-size tradeoff?**
Small chunks (~128–256 tokens) embed precisely and retrieve accurately but lack context to answer from; large chunks (1000+) carry context but average multiple topics into one blurry vector and drag noise into the prompt. Typical sweet spot: 256–1024 tokens with 10–20% overlap — tune against your retrieval evals.

**What is parent-child (small-to-big) chunking?**
Embed and search small child chunks for retrieval precision, but hand the LLM the larger parent chunk (or surrounding window) they belong to. Decouples "what's findable" from "what's readable" — one of the highest-value RAG upgrades.

## Retrieval patterns

**Why rewrite queries before retrieval?**
Raw user input is conversational, underspecified, and pronoun-laden ("does it work there?") — poor as a search query. An LLM pass condenses chat history into a standalone query, expands acronyms, and can decompose multi-part questions; it's the cheapest fix for conversational RAG.

**What is HyDE?**
Hypothetical Document Embeddings: have the LLM write a fake answer to the query, embed that, and search with it — a hypothetical answer sits closer to real answer-documents than the short question does. Helps zero-shot/short queries; adds an LLM call and can mislead when the model guesses in the wrong domain.

**What is multi-query retrieval?**
Generate 3–5 paraphrases/sub-questions of the user query, retrieve for each in parallel, and fuse results (typically RRF). Covers vocabulary mismatch and multi-faceted questions at the cost of extra retrieval calls.

**What is contextual retrieval?**
Before embedding, prepend an LLM-generated snippet situating each chunk in its document ("This chunk is from ACME's 2024 10-K, discussing Q3 revenue..."). Anthropic measured ~49% fewer top-20 retrieval failures combined with contextual BM25, ~67% with reranking added; prompt caching makes the preprocessing affordable.

**When does graph RAG beat vector RAG?**
When answers require connecting entities across documents — "how is X related to Y", org structures, dependency chains, whole-corpus summarization ("what are the main themes"). It builds an entity-relation graph (LLM-extracted) and retrieves subgraphs/community summaries; costs heavy preprocessing, so use it only when multi-hop questions dominate.

## Evaluation

**Name the core RAGAS metrics.**
Faithfulness: are the answer's claims supported by retrieved context (anti-hallucination). Answer relevancy: does the answer address the question. Context precision: is what you retrieved actually relevant / ranked well. Context recall: did retrieval find everything needed. The first two grade generation, the last two grade retrieval.

**Why split retrieval metrics from generation metrics?**
Because the fixes differ: low context recall means fix chunking/embeddings/hybrid search; low faithfulness with good context means fix the prompt or model. A single end-to-end score can't tell you which half of the pipeline is broken.

**What biases does LLM-as-judge have?**
Position bias (favors the first answer shown — swap order and average), verbosity bias (longer looks better), self-preference (favors its own model family), and score-scale inconsistency. Mitigate with pairwise swapped comparisons, rubrics with anchored criteria, a pinned judge model version, and periodic calibration against human labels.

**What is a golden dataset and how do you build one?**
A versioned set of query → expected-relevant-chunks (and ideally reference answers) used for regression testing retrieval and generation. Seed it from real user queries plus synthetic LLM-generated Q&A over your corpus, human-verify a sample, and grow it from every production failure you triage.

## Production

**How do you keep a RAG index fresh?**
Event-driven incremental sync: CDC/webhooks from source systems into an embedding pipeline that upserts/deletes by document ID, with periodic full reconciliation to catch drift. Track per-document indexed-at timestamps; staleness is a metric, not a surprise.

**How do you enforce document ACLs in RAG?**
Filter at retrieval time: store permission metadata (groups, roles) on every chunk and apply the user's entitlements as a mandatory server-side filter inside the vector/BM25 query. Never retrieve-then-hope — anything that enters the prompt can leak into the answer.

**How should RAG degrade when retrieval finds nothing good?**
Set a relevance threshold; below it, say "I don't have information on this" (optionally routing to fallback search or a human) instead of letting the LLM freestyle. An honest miss is a better product than a confident hallucination.

**Why require citations in RAG output?**
Citations let users verify claims, let you compute faithfulness automatically (map claims → chunks), and discipline the model toward grounded generation. Implement by numbering retrieved chunks and instructing per-claim source markers.

**What is agentic RAG?**
The LLM controls retrieval as a tool in a loop: it decides when to search, reformulates queries after inspecting results, and iterates until it can answer. Better on hard multi-hop questions than single-shot pipelines; costs multiple LLM calls and needs loop caps.

_Full treatment: **[RAG](../04-rag/index.md)** — the mechanisms behind every answer above._
