# AI Engineering Playbook

**📖 Read it as a site: <https://karthikreddy-7.github.io/ai-engineering-playbook/>**
(search, dark mode, diagrams, and the interlinked learning path — this repo is the source.)

A zero-to-100 learning path for **applied AI engineering** — the side of AI engineering where you
*consume* models to build production systems: RAG, agents, MCP, vector search, LLM APIs, and the
engineering that keeps them fast, cheap, and reliable at scale.

This is **not** a machine-learning course. There is no PyTorch here, no training loops, no
model-building — only the survival-depth minimum of model internals an application engineer
actually needs.

## Who this is for

Engineers building at the application layer who want to understand these systems properly rather
than assemble them from tutorials. It assumes you can code and have touched an LLM API, and it
optimizes for the questions that decide whether a system works:

- *How does RAG actually work — and what does productionizing it involve?*
- *How does HNSW work, and why cosine similarity?*
- *How do you evaluate retrieval quality when there's no single right answer?*
- *What does document Q&A over 10M documents for 50k users look like?*
- *When should you NOT build an agent?*
- *Where do latency, cost, and failures come from in an LLM pipeline?*

## How every file is structured

Each topic page teaches a concept before it tests you on it:

1. **Prerequisites** — what this page assumes, linked
2. **The intuition** — the idea in plain language, with one analogy, before any jargon
3. **Why it exists** — the problem that makes the concept necessary
4. **The interview answer** — the concept the way you'd say it out loud, ~2 minutes deep
5. **How it actually works** — one level down, with a diagram, for when they drill
6. **A worked example** — one concrete input traced end to end
7. **Production concerns** — scaling, failure modes, cost, latency for that topic
8. **Questions they ask** — real interview questions with crisp answer sketches
9. **Test yourself** — a few self-check questions with collapsed answers
10. **Go deeper** — curated, verified links: official docs, canonical engineering blogs,
    papers, and videos for genuine depth when revision isn't enough
11. **Where this connects** — the natural next topics

## Structure

| Section | What it covers |
|---|---|
| [01 — LLM Fundamentals](docs/01-llm-fundamentals/) | How LLMs work (survival depth), tokens & context, sampling, prompting, structured output, APIs, hallucination |
| [02 — Embeddings & Search](docs/02-embeddings-and-search/) | Embeddings, similarity metrics, ANN indexes (HNSW/IVF), hybrid search, rerankers, embeddings beyond RAG |
| [03 — Vector Databases](docs/03-vector-databases/) | Choosing a vector DB, metadata filtering, scaling & operations |
| [04 — RAG](docs/04-rag/) | The pipeline, chunking, retrieval patterns, graph & agentic RAG, **evaluation**, **productionization** |
| [05 — Agents](docs/05-agents/) | The agent loop, tool calling, orchestration & memory, multi-agent, reliability, agents vs workflows |
| [06 — MCP](docs/06-mcp/) | The Model Context Protocol, and building MCP servers |
| [07 — Production](docs/07-production/) | Latency, cost, reliability, observability, security, evals & testing |
| [08 — Model Landscape](docs/08-model-landscape/) | Choosing models, open source & self-hosting, fine-tuning vs RAG |
| [09 — Multimodal](docs/09-multimodal/) | Vision, audio, and multimodal ingestion at survival depth |
| [10 — System Design](docs/10-system-design/) | A repeatable answer framework + worked canonical questions |
| [11 — Rapid Fire](docs/11-rapid-fire/) | Flashcard-style Q→A per section, plus tradeoff one-liners |

## How to use it

- **Full revision:** read sections in order — they build on each other.
- **Night before an interview:** [11-rapid-fire](docs/11-rapid-fire/) end to end, then
  [10-system-design/how-to-answer.md](docs/10-system-design/how-to-answer.md), then the
  production files for whatever the role emphasizes.
- **Going deep on a weak spot:** every file ends with verified links for real depth.

## Status

All 56 topic files are complete. Every reference link was fetched and verified at the time
of writing (July 2026). Model names, prices, and API specifics rot fastest — cross-check
those against provider docs before quoting them in an interview.

## Contributing

Spotted an error, a stale claim, or a better canonical resource? Issues and PRs welcome —
this field moves fast and correctness beats coverage.

## License

[MIT](LICENSE)
