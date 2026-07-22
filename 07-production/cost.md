# Cost

> Token accounting, caching, model tiering, truncation strategies, batch processing.

## The interview answer

LLM cost is `input_tokens × input_price + output_tokens × output_price`, summed over every call in the pipeline — and the two prices are asymmetric: output tokens cost roughly 4–5x input tokens on every major provider (Claude's lineup is exactly 5x: Sonnet-class $3/$15 per million, Haiku 4.5 $1/$5, Opus-class $5/$25, mid-2026). The asymmetry reflects physics: input is one parallel prefill pass; output is generated serially, one forward pass per token.

That means the cost profile depends on workload shape. RAG and agents are *input-heavy* — a 20k-token stuffed context producing a 300-token answer is dominated by input, so the levers are prompt caching, context trimming, and retrieval precision. Generation products (drafting, code) are *output-heavy*, so the levers are concise-output instructions and `max_tokens` caps.

The four structural levers, in the order I'd apply them: **prompt caching** (repeated prefix at ~10% of input price on Anthropic, automatic ≥1024 tokens on OpenAI), **model tiering** (route easy traffic to a model 5–25x cheaper), **batch APIs** (50% off both input and output for anything asynchronous), and **context discipline** (send fewer tokens: fewer/better chunks, summarized history, trimmed tool definitions). Underneath it all sits unit economics: track cost per request, per user, per feature — an LLM feature has a real marginal cost per use, so "cost per successful task vs value per task" decides whether the feature survives, not the monthly API bill in aggregate.

## How it actually works

**Where tokens hide.** Billed input includes the system prompt, tool/JSON schemas (tool definitions are re-sent every call), the entire conversation history (chat is quadratic-ish: every turn re-sends all prior turns), retrieved chunks, and tool results. Agents multiply this: a 10-step loop re-sends the growing transcript 10 times. Providers return exact usage per response (`usage.input_tokens` / `output_tokens`, plus cache read/write counts) — log them; never estimate what the API reports.

**Prompt caching economics (Anthropic, explicit `cache_control`):** cache write = 1.25x input price (5-minute TTL) or 2x (1-hour TTL); cache read = 0.1x. Break-even after a single read on the 5-minute cache, two reads for 1-hour. Reads reset the TTL, so steady traffic pays the write cost once. Worked example: 50k tokens of system prompt + tools + policy docs at $3/MTok = $0.15 per request uncached; at 90% cache-hit it's ~$0.017 — a ~9x cut on that component. Bonus: cached reads don't count toward Anthropic ITPM rate limits, so caching also raises effective throughput. **OpenAI:** caching is automatic for prompts ≥1024 tokens sharing a stable prefix; cached input bills at a discounted rate with ~30-minute retention (newer models add explicit breakpoints and 1.25x write pricing). Both schemes require *prefix stability*: static content first, variable content (user query, timestamp) last — a timestamp at the top of the system prompt silently kills every cache hit.

**Model tiering/routing.** Price gaps between tiers are 5–25x, and frontier-model price-performance keeps falling — re-benchmark quarterly; last year's "only the big model can do this" tasks routinely fit a small model today. Route by task type (classification, extraction, routing itself → small model; synthesis, reasoning → large), or cascade: small model answers, escalate on low confidence or failed validation. Sub-LLM tasks (dedup, filtering, keyword match) shouldn't hit an LLM at all.

**Batch APIs.** Both OpenAI and Anthropic run asynchronous batch endpoints at a flat 50% discount on input *and* output, with a 24-hour completion window (usually much faster) and separate, larger rate limits. Anything not user-facing belongs there: eval runs, backfills, document summarization/embedding-adjacent enrichment, nightly report generation, judge scoring of sampled traffic. Discounts stack: batch + prompt caching combine.

**Context trimming/summarization.** Retrieve fewer, better chunks (precision beats recall for cost); summarize conversation history beyond a sliding window of recent turns; strip boilerplate from documents at ingestion; prune unused tool definitions per request. Diminishing returns and real risk: over-aggressive trimming trades a cheap request for a wrong answer and a retry — evaluate quality alongside cost.

**Attribution.** Tag every call with request ID, user/tenant, feature, model, and prompt version; emit `cost = f(usage, price_table)` as a metric. That enables cost per feature (kill or fix the unprofitable one), per tenant (pricing and abuse detection), and per prompt version (a prompt change that doubles output length shows up as a cost regression the same day, not on the invoice).

## Production concerns

- **The agent multiplier.** Loops re-send growing context every iteration; a runaway agent is a cost incident. Enforce max iterations, per-request token budgets, and per-user/tenant spend caps. This is OWASP LLM10 (Unbounded Consumption) as an economics problem.
- **Cache-hit-rate regressions.** A deploy that reorders the prompt or injects a dynamic value up top drops the hit rate and can multiply input spend overnight. Alert on cache hit rate and cost-per-request, not just totals.
- **Silent output-length drift.** Prompt tweaks ("be thorough") lengthen outputs; output is the expensive token class. Track mean output tokens per request per prompt version.
- **Retries and fallbacks double-spend.** A timeout that retries after 60s of decode pays for both attempts. Prefer streaming with idle-timeouts and cap retries.
- **Pricing is a moving target.** Prices, tiers, and even tokenizers change (newer Claude tokenizers emit ~30% more tokens for the same text — a per-token price cut can be partially offset by token inflation). Keep the price table in config, dated, and re-verified — never hardcoded in five places.
- **Forecasting:** model cost as (requests/day) × (avg tokens) × price, then stress the assumptions: cache hit rate, tier mix, agent iteration count. The variance is in those three, not in the price table.

## Questions they ask

**Q: Your LLM bill doubled month-over-month with flat traffic. Diagnose.**
Check per-dimension cost metrics: cache hit rate collapse (prompt reordering), output-length drift from a prompt change, tier-mix shift (router sending more to the big model), agent iteration creep, retry storms, or a model/pricing change. With flat requests, cost per request rose — the dimensions above are the only places it can hide.

**Q: Why do output tokens cost more than input tokens?**
Input is processed in one parallel prefill pass; output is autoregressive — a full forward pass per token, memory-bandwidth-bound, consuming far more accelerator time per token. Pricing mirrors the compute asymmetry (commonly 4–5x).

**Q: When does prompt caching pay off, and when doesn't it?**
Pays off with a large stable prefix hit repeatedly within the TTL: system prompt + tools + shared documents, multi-turn chat, agent loops. Break-even is one read (5-min Anthropic cache). Doesn't pay: unique-per-request contexts, prefixes below the minimum cacheable length, traffic too sparse to hit the TTL, or prompts with dynamic content near the top breaking prefix identity.

**Q: How would you cut costs 10x without hurting quality?**
Measure first (per-feature attribution). Then stack: route the easy 70% to a small model (~5x on that traffic), prompt-cache the static prefix (~90% off cached input), move async work to batch (50%), trim context and cap outputs, semantic-cache repeated questions. Verify with evals at each step — the constraint is "without hurting quality," so every lever ships with a regression check.

**Q: What belongs on the Batch API?**
Anything tolerant of hours of delay: evals and judge scoring, backfills, enrichment, summarization pipelines, report generation, dataset labeling. 50% off input+output, separate rate limits, 24h window. Anti-pattern: putting latency-tolerant work on the synchronous API at full price because the code path already existed.

**Q: How do you think about unit economics for an LLM feature?**
Cost per successful task (including retries and failed attempts) vs value per task. Aggregate spend is meaningless without a denominator: $30k/month serving 10M requests at $0.003 each may be excellent; $30k for 20k power-user requests may demand routing, caching, or a price change. Per-user cost distributions also expose abuse and inform rate limits and pricing tiers.

**Q: Context window is 1M tokens — should you fill it?**
No. You pay per token regardless; prefill latency grows with input; retrieval quality ("lost in the middle") degrades with stuffing. Long context replaces engineering effort, not the bill — retrieve precisely and send what's relevant.

## Go deeper

- [Pricing — Anthropic docs](https://platform.claude.com/docs/en/about-claude/pricing) — full price table with cache multipliers, batch rates, tool-use token overheads, and worked examples.
- [Prompt caching — Anthropic docs](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) — TTLs, breakpoints, minimum cacheable lengths, best practices.
- [Prompt caching — OpenAI docs](https://developers.openai.com/api/docs/guides/prompt-caching) — automatic ≥1024-token caching, retention, cached-input pricing.
- [Batch API — OpenAI docs](https://developers.openai.com/api/docs/guides/batch) — JSONL format, 24-hour window, 50% discount mechanics.
