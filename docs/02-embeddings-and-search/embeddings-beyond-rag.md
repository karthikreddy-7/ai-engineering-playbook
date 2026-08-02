# Embeddings Beyond RAG

> Classification, recommendations, anomaly detection, deduplication.

!!! info "Prerequisites"

    - [Embeddings](embeddings.md) — the shared representation these patterns consume.
    - [Similarity metrics](similarity-metrics.md) — cosine vs dot product (popularity in the norm) and why thresholds do not transfer.
    - [ANN indexes](ann-indexes.md) — scalable nearest-neighbor lookup for recs, dedupe, and anomaly scoring.

## The intuition

RAG made embeddings famous, but the underlying move is older and wider: **turn text into a point where distance means similarity, then run ordinary algorithms on the points.**

Once every ticket, article, or product is a vector, "related" means nearest neighbors, outliers sit far from everything, near-duplicates cross a similarity threshold, free text clusters into themes, and a tiny classifier can replace an LLM call per row.

Think of embeddings as a **universal semantic feature layer**. The LLM stays useful at the edges — labeling seed data, naming clusters, adjudicating borderlines — but the high-volume middle is classical ML and nearest-neighbor search.

!!! tip "Key insight"

    Knowing when a problem needs an **LLM call** versus a **nearest-neighbor lookup** (or a logistic regression on frozen vectors) is the judgment that keeps cost, latency, and consistency under control.

## Why it exists

Calling a large model for every repetitive judgment does not scale.

**Volume:** routing 100k tickets a day through an LLM is slow and expensive next to one embed plus a matrix multiply. **Consistency:** prompted classifications drift when prompts or models change; a fitted head on fixed vectors stays stable until you retrain. **Latency:** online recs and semantic cache lookups need milliseconds, not multi-second generations. **Structure:** many tasks are literally "find similar," "find far," or "group near" — geometry already is the answer.

**LLM-per-item** wins for open-ended reasoning and shifting schemas, but loses on cost and determinism. **Keyword rules** miss paraphrase. **Training a large task net from scratch** is usually unnecessary once a strong general embedding exists. Embeddings plus small models or ANN sit in the middle.

## The core idea

Embeddings are a general-purpose *semantic feature extractor*. RAG is their most famous consumer, not their only one. Once text is a vector where distance tracks similarity, classic problems become cheap: **classification** (tiny head on frozen vectors), **recommendations** (nearest neighbors), **anomaly detection** (distance to the local neighborhood), **deduplication** (pairs above a calibrated threshold), and **clustering** (k-means or density-based groups).

For high-volume, repetitive judgments, that stack beats an LLM per item by orders of magnitude on cost and latency, with more consistent outputs. Pay the embed once; inference is a matrix multiply. The LLM stays at the edges, not on every row.

## How it actually works

Each pattern is "embed, then apply a decades-old algorithm." One design decision dominates each path:

```mermaid
flowchart TD
    TXT["text items<br/>tickets · docs · products"] --> EMB["embedding model<br/>same version everywhere"]
    EMB --> V[("vector store / matrix")]
    V --> CLS["classification<br/>LR / MLP / kNN"]
    V --> REC["recommendations<br/>k-NN / MIPS"]
    V --> ANO["anomaly scores<br/>distance to k-th NN"]
    V --> DED["dedupe<br/>sim above threshold"]
    V --> CLU["clustering<br/>k-means / HDBSCAN"]
    V --> CACHE["semantic cache<br/>near query hit"]
    CLS --> EDGE["LLM at edges<br/>label · name · adjudicate"]
    CLU --> EDGE
    DED --> EDGE
    ANO --> TRI["triage<br/>not auto-action"]

    classDef primary fill:#C9CFF5,stroke:#3644B0,color:#22242E,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px
    class EMB,CLS,REC,DED,CLU primary
    class TXT,ANO,CACHE,EDGE support
    class V store
    class TRI danger
```

**Classification.** Embed the text; train logistic regression, a small MLP, or kNN on labeled examples. Hundreds of labels buy thresholdable probabilities and millisecond inference. With no labels, embed each *label description* and assign to the nearest (**zero-shot classification**). Usual path: LLM-label a seed → fit a head → serve with that head.

**Recommendations.** Embed item content; serve k-NN. That is *content-based* similarity ("about the same thing"), cold-start-proof — not collaborative filtering ("users who liked X liked Y"). Production blends both. Prefer [dot product](similarity-metrics.md) when norms carry popularity.

**Anomaly detection.** Score by distance to the k-th nearest neighbor or cluster centroid. Large distance means *semantically novel*, not *bad*. A burst far from history and close together can surface a new failure mode early — product launches look novel too.

!!! warning "Common misconception"

    "Anomaly score high ⇒ incident" is false. High score means **unlike the baseline**, including good surprises. Always triage; roll the baseline forward or yesterday's novelty is forever anomalous.

**Deduplication.** Pairs above a calibrated threshold (illustratively ~0.9–0.97; right number is corpus-specific) are candidates. All-pairs is O(N²); at scale, query ANN for neighbors above τ — [paraphrase mining](https://sbert.net/examples/sentence_transformer/applications/paraphrase-mining/README.html) — then union-find. Spot-check τ: 0.93 can be a paraphrase in one corpus and merely-related in another. Same hygiene for RAG: duplicate chunks waste context and crowd diverse evidence out of top-k.

**Clustering.** k-means or HDBSCAN over embeddings (often after UMAP); sample members; LLM names each cluster. **k-means** forces every point into exactly *k* spherical clusters. **HDBSCAN** finds a variable number and leaves noise unassigned — better for messy feedback, at the cost of tuning.

!!! tip "Key insight"

    The LLM does the **small-N language work** (names, labels, edge cases). Embeddings + classical methods do the **large-N geometry work**. Invert that split and both cost and consistency suffer.

Two more patterns reuse the same geometry. **Semantic caching** serves a stored LLM answer when a new query embeds within threshold *and* context keys match — cost wins on repetitive traffic, false-hit risk on similar-looking intents. **Semantic routing** picks model or pipeline by nearest intent exemplar.

## The flows

| Flow | Sequence | When it applies | What breaks it |
|---|---|---|---|
| **Classify offline → online** | label seed → embed → fit LR/MLP → embed new → predict + threshold | Stable taxonomies, high volume | Model swap without retrain; label drift; foreign threshold |
| **Content recs** | embed item (or user = mean of items) → ANN top-k → business filters | Related docs/products, cold start | Cosine when popularity lives in norms; missing ACL/status filter |
| **Dedupe batch** | embed all → ANN neighbors ≥ τ → union-find → human sample | Corpus hygiene, RAG prep | Uncalibrated τ; O(N²); destructive merge without review |
| **Anomaly stream** | embed → distance to k-th historical NN → rolling baseline → triage | Novel incident detection | Static baseline; auto-remediate on novelty alone |
| **Cluster + name** | embed → UMAP optional → HDBSCAN/k-means → sample → LLM names | Theme discovery on feedback | Forced k; no noise bucket; over-trusting names |
| **Semantic cache** | embed query → NN → if sim ≥ τ and keys match → stored answer | Repetitive LLM traffic | Loose τ; missing tenant/user key; no TTL |

On [the governed enterprise platform](../index.md#the-running-example), the same embedding service that powers RAG also feeds ticket routing, near-duplicate detection on session docs, and a semantic cache for frequent policy questions — each with its own thresholds and entitlement rules.

## A worked example

**Task:** categorize ~100k support tickets/month into 15 queues.

Seed 2,000 historical tickets already labeled by resolvers (LLM-assist thin classes to ~100+ each). Embed with the same production model as RAG; store model version on every row. Fit logistic regression — seconds on CPU — for 15-way probabilities.

Online: embed (~20–40 ms, illustrative) + predict (~1 ms). Route if max probability ≥ 0.55; else human triage. Embedding 100k short tickets typically costs **orders of magnitude** less than LLM-classifying them. Weekly: sample errors, refresh training data, watch prediction drift.

**Week 0:** embed each queue description, assign by nearest label vector, correct with humans, then fit LR. Keep LLM-per-ticket only when categories change daily or each item needs multi-step reasoning.

!!! warning "What each omission looks like in production"

    - **LLM labels production forever** → cost/latency explode; outputs wobble with prompt changes.
    - **No probability threshold** → low-confidence tickets auto-route wrong at scale.
    - **New embedding model, old LR weights** → features live in a new space; accuracy collapses.
    - **Dedupe τ copied from a blog (0.9)** → merges unrelated policies or misses real dups.
    - **Semantic cache without tenant/user in the key** → user A gets user B's answer; a data leak. See [security](../07-production/security.md).
    - **Anomaly auto-pages on-call** → product launches create pages; novelty ≠ severity.

## Production concerns

**Thresholds do not transfer.** Recalibrate dedupe, cache, and anomaly thresholds per model and corpus — and after any model swap, which also invalidates every stored vector. See [similarity metrics](similarity-metrics.md).

**Drift is continuous.** Classifiers drift with vocabulary and traffic mix; monitor prediction distributions and refresh training data. Anomaly baselines need rolling windows. See [observability](../07-production/observability.md).

**Cost asymmetry is the point.** Embedding on the order of a million short items costs single-digit dollars with small API models (less self-hosted). LLM classification of the same volume costs orders of magnitude more. State the ratio in designs. See [cost](../07-production/cost.md).

**Batch vs online.** Clustering and dedupe are offline; classification, recs, and caching serve online. Different infra, same vectors — reuse one store. Online paths stay in the embed + ANN budget (tens of ms), not generation. See [latency](../07-production/latency.md).

**Privacy.** Embeddings are derived data. **Embedding inversion** can recover substantial original text from vectors, so they inherit source access controls and retention. Personal and org-wide indexes both inherit IAM. See [security](../07-production/security.md).

**Semantic cache false hits are silent.** Hit rate alone is a vanity metric. "Cancel my order" and "cancel my subscription" can land near each other; the wrong answer looks like success until CSAT drops. Track false-hit rate on a labeled paraphrase-vs-confusion set, shadow-mode before cutover, keep TTL, and put tenant/product/user in the key when answers differ.

## Common drill-downs

**LLM or embeddings for 100k tickets into 15 stable categories?**
Embeddings + logistic regression: LLM-assist a seed once, train, serve with thresholds. Per-ticket LLM wins only when categories change constantly or need multi-step reasoning per item.

**Zero-shot classification without labels?**
Embed each label description, embed the item, assign to the nearest. Upgrade: replace label vectors with centroids of a few labeled examples per class.

**Near-duplicates in 10M docs without O(N²)?**
ANN + neighbors above calibrated τ + union-find. That is paraphrase mining at scale.

**Content embeddings vs collaborative filtering?**
Content captures topical similarity and cold-start; collaborative captures taste. Production blends both. Prefer [dot product](similarity-metrics.md) when popularity lives in the norm.

**What breaks when you change the embedding model?**
Everything downstream: full re-embed, recalibrate all thresholds, retrain every classifier. Different models share no geometry. Store `embedding_model_id` on every vector; refuse to score foreign spaces.

## Test yourself

??? question "Product wants 'AI categorization' of every inbound email via GPT-class models. Volume is 80k/day and labels are a stable 12-way taxonomy. How do you respond?"

    Propose embeddings + classifier: LLM-assist a seed once, fit LR/MLP, serve with thresholds and a human bucket for low confidence. Benchmark cost/latency/quality against full LLM classification on a sample. Keep LLM for the ambiguous tail. "AI" does not require a generative call per row.

??? question "Semantic cache hit rate is high but CSAT drops. Queries like 'cancel order' and 'cancel subscription' collide. What do you change?"

    Tighten τ on labeled true paraphrases vs intent confusions. Partition the cache key by product and user/tenant where answers differ. Add TTL; invalidate on policy changes. Measure false-hit rate, not only hit rate.

??? question "You cluster 20k NPS comments with k-means k=10. Leadership loves the neat slide. What did you likely hide?"

    Forced spherical clusters and no noise bucket: multi-theme comments get one label, rare severe issues vanish into "other," and k=10 may be wrong. Prefer HDBSCAN (or several k with stability checks), report unassigned noise, treat LLM names as hypotheses.

??? question "Near-duplicate detection at 0.95 cosine merges two different legal policies that share boilerplate. Fix?"

    Threshold is corpus-wrong. Label must-merge vs must-not-merge pairs; pick τ from precision/recall. Strip shared headers, or require high similarity **and** matching metadata. Human-review merge groups before destructive deletes.

??? question "After swapping the embedding model, ticket routing accuracy tanks but 'the classifier code did not change.' Explain and remediate."

    Linear weights live in the **old** vector space. Re-embed training data, retrain, recalibrate thresholds, dual-run, then cut over. Store `embedding_model_id` on every vector; refuse foreign spaces.

## Go deeper

- [OpenAI Embeddings guide](https://developers.openai.com/api/docs/guides/embeddings) — official walk-through of search, classification, clustering, recommendations, anomaly detection, and zero-shot label matching.
- [Sentence Transformers — Paraphrase Mining](https://sbert.net/examples/sentence_transformer/applications/paraphrase-mining/README.html) — the scalable near-duplicate pattern (chunked search over all-pairs).
- [Sentence Transformers — Clustering](https://sbert.net/examples/sentence_transformer/applications/clustering/README.html) — k-means, agglomerative, and fast community clustering on embeddings.
- [The Illustrated Word2vec — Jay Alammar](https://jalammar.github.io/illustrated-word2vec/) — foundational geometry intuition, including the recommendation analogy.
- [There and Back Again: An Embedding Attack Journey — IronCore Labs](https://ironcorelabs.com/blog/2024/text-embedding-privacy-risks/) — why embeddings must inherit source access controls (inversion recovers meaning from vectors).

## Where this connects

- [Embeddings](embeddings.md) — the shared model, versioning, and re-embed economics every pattern inherits.
- [ANN indexes](ann-indexes.md) — the lookup engine behind recs, dedupe, anomaly k-NN, and semantic cache.
- [The RAG pipeline](../04-rag/rag-pipeline.md) — still the primary consumer; these patterns reuse the same embed+index investment.
- [Cost](../07-production/cost.md) — where the gap between embed-once and LLM-per-item shows up in real budgets.
