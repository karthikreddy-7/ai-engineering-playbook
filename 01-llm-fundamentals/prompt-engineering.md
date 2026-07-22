# Prompt Engineering

> System prompts, few-shot, chain-of-thought, templating, and the anti-patterns.

## The interview answer

Prompt engineering is designing the model's input to reliably produce the output you need — and in 2026 it's an engineering discipline, not incantation-hunting: prompts are versioned artifacts, tested against evals, and treated as the cheapest optimization layer (try prompting before fine-tuning, always).

The core techniques, in the order they earn their keep:

1. **Be explicit and specific.** The single highest-leverage technique. State the task, the audience, the output format, the constraints, and what to do in edge cases ("if the answer isn't in the document, say so"). Modern models follow instructions literally — vague prompts get confident guesses.
2. **System vs user separation.** The system prompt carries stable, operator-authority content: role, rules, output contract, tool guidance. User messages carry the per-request task and data. This split matters for security (instructions vs untrusted input), for caching (stable prefix = cache hits), and because models are trained to weight system instructions above user content.
3. **Few-shot examples.** 1–5 input→output pairs demonstrating the exact format and judgment you want — usually worth more than paragraphs of description, especially for format, tone, and label boundaries. Cover edge cases in the examples; models imitate everything, including your examples' mistakes.
4. **Structure with delimiters.** Wrap data, instructions, and examples in clearly marked sections (XML-style tags like `<document>...</document>` are the convention Anthropic trains for; Markdown headers work too). Prevents instruction/data bleed and makes long prompts parseable.
5. **Chain-of-thought.** Asking the model to reason step-by-step before answering measurably improves math/logic/multi-step tasks (Wei et al., 2022). In 2026 this is partially absorbed into reasoning models that think natively — the folklore magic phrase matters less; *giving reasoning room before the final answer* (and not forcing "answer first, justify after") still matters.

What actually still matters vs folklore: clarity, examples, structure, edge-case policy, and evals are durable. "You are the world's greatest expert," threat/tip bribes, and prompt-magic phrasings are mostly noise on current models. Role prompting still earns a place for *tone and domain framing* ("you are a code reviewer for a Java shop"), not as a capability unlock.

## How it actually works

**Why the system prompt is different.** Chat models are post-trained on transcripts where system-role content sets persistent behavior — the model learns a role hierarchy (system > user > assistant/tool content). It's a trained convention, not a hard security boundary: prompt injection works precisely because the hierarchy is soft (see the security file in section 07).

**Why few-shot works.** In-context learning: pretraining on documents full of repeated patterns taught models to infer and continue a pattern from the prompt alone — no weight updates. Format is learned faster than task semantics, which is why 2 examples fix formatting and 50 examples don't fix a task the model fundamentally can't do.

**Why CoT works.** Each generated token is one fixed-depth forward pass; there's no internal scratchpad across steps. Emitting intermediate reasoning gives the model serial compute — later tokens condition on written-out partial results. Corollary: forcing an immediate answer ("reply with only the label") caps reasoning; put the answer *after* the reasoning, or use a reasoning-mode model and extract the final field.

**Templating in production.** Prompts are code: store them as versioned templates (Jinja-style or your framework's format) with typed variables, not f-strings scattered through the codebase. Rules that pay off:

- Stable content first (role, rules, tools, examples), volatile content last (user query, retrieved chunks) — this is also exactly what prompt caching requires (prefix match; see [llm-apis.md](llm-apis.md)).
- Never interpolate timestamps/UUIDs into the stable prefix (silent cache killer).
- Escape/delimit untrusted user content so it can't masquerade as instructions.
- Version prompts and run a regression eval on every change; a one-word edit can move task accuracy double digits.

**Model-specificity.** Prompts are tuned per model family and per *version*. Aggressive scaffolding written for older models ("CRITICAL: you MUST use the search tool") over-triggers on newer, more literal models; migration guides now explicitly tell you to *remove* prompt hacks. Re-run evals on every model upgrade.

## Production concerns

- **Prompt drift and regression.** The failure mode of prompt-tweaking culture: a fix for case A silently breaks case B. Antidote: an eval set (even 30 curated cases) run in CI on every prompt or model change.
- **Token cost of prompts.** A 3k-token system prompt on 1M requests/day is 3B input tokens/day. Caching makes the stable prefix ~90% cheaper, but bloat still costs latency (prefill) and attention dilution. Prune instructions that evals show are dead weight.
- **Anti-patterns checklist:**

| Anti-pattern | Why it fails |
|---|---|
| Wall-of-text mega-prompt for everything | Conflicting instructions; instruction-following degrades; unmaintainable — split by task or route |
| Negative-only instructions ("don't be verbose") | Weaker than positive spec + example of desired output |
| Examples contradicting instructions | Model follows the examples |
| Prompting against a capability gap | If the model can't do the task, no phrasing fixes it — decompose the task, add tools/retrieval, or change model |
| "It worked on my 5 test prompts" | Sampling variance; run evals with N>1 per case |
| Fixing hallucination with "do not hallucinate" | Marginal; grounding/citations/abstention work (see [hallucination.md](hallucination.md)) |
| Untested prompt copied across model versions | Behavior shifts per version; re-eval on migration |

- **Prompt chaining beats mega-prompts.** For multi-stage work (extract → transform → verify), separate calls with narrow prompts outperform one giant prompt and are individually testable — the boundary between prompt engineering and workflow design.
- **Context engineering is the successor frame.** For agents, the question shifts from "what wording" to "what information is in the window at each step" — retrieved docs, tool outputs, memory, compaction. Prompt engineering is the subset of that concerned with the instruction text.

## Questions they ask

**"What goes in the system prompt vs the user message?"**
System: stable role, rules, output contract, tool usage policy, edge-case handling — operator-controlled, cache-friendly, higher instruction authority. User: the per-request task and any untrusted data, delimited. Don't put per-request data in the system prompt (kills caching) or app rules in user turns (weaker authority, spoofable).

**"When do few-shot examples help, and how many?"**
Format fidelity, tone, label boundary decisions, and unusual output shapes — typically 1–5 well-chosen examples including edge cases. They don't add capability, they add specification. Diminishing returns fast; each example costs tokens on every request.

**"Explain chain-of-thought and when you'd use it."**
Elicit intermediate reasoning before the final answer; improves multi-step reasoning because generated tokens act as external working memory (per-token compute is fixed). Use for math/logic/multi-hop; skip for trivial extraction (latency cost). With native reasoning models, prefer their thinking mode over manual "think step by step".

**"How do you stop retrieved documents from being treated as instructions?"**
Delimit data in tags, instruct the model that tag contents are data to analyze, not commands to follow, and put the trusted instruction in the system prompt. Reduces but doesn't eliminate injection — layer with output validation and least-privilege tools.

**"How do you know a prompt change is an improvement?"**
Eval set with graded outcomes; run before/after with multiple samples per case; look at aggregate pass rate and per-case regressions. Never ship on vibes from a handful of manual tries.

**"Is prompt engineering dead now that models are better?"**
The folklore layer is dying; the engineering layer isn't. Better models need less coaxing but follow instructions more literally, so specification quality matters *more*. And the discipline has widened into context engineering — deciding what's in the window, not just how it's phrased.

**"Prompting vs fine-tuning — how do you choose?"**
Prompting first: zero training cost, instant iteration, works across providers. Fine-tune when you need format/tone at scale with fewer tokens, latency-critical narrow tasks, or behavior prompting can't reach — and only with an eval proving the gap. (Full tradeoff in section 08.)

## Go deeper

- [Anthropic docs: Prompt engineering overview](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/overview) — entry point to the maintained best-practices reference (clarity, examples, XML structure, role prompting, chaining).
- [AI prompt engineering: A deep dive — Anthropic](https://www.youtube.com/watch?v=T9aRN5JkmL8) — roundtable with Amanda Askell, Alex Albert, David Hershey, Zack Witten; the best discussion of how practitioners actually iterate on prompts.
- [Chain-of-Thought Prompting Elicits Reasoning in Large Language Models (Wei et al., 2022)](https://arxiv.org/abs/2201.11903) — the original CoT paper.
- [Effective context engineering for AI agents — Anthropic Engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) — where the discipline moved: curating everything in the window, not just the instruction text.
- [Anthropic's Interactive Prompt Engineering Tutorial (GitHub)](https://github.com/anthropics/prompt-eng-interactive-tutorial) — hands-on exercises covering the docs' techniques.
