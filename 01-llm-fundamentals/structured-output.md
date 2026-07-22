# Structured Output

> JSON mode vs structured outputs vs function-calling for structure; schema validation and retry-on-parse-fail.

## The interview answer

Most production LLM calls feed software, not humans — so the output must be machine-parseable. There are three tiers of getting structure, in increasing order of guarantee:

1. **Prompt-and-pray**: instruct "respond in JSON", maybe with an example. No guarantee — you'll get markdown fences, preambles ("Here's the JSON:"), trailing commas, or drift under load. Acceptable only for prototypes.
2. **JSON mode**: a decode-time flag guaranteeing *syntactically valid JSON* — but not your schema. Keys can be missing, types wrong, enums invented. Considered legacy now that schema-constrained modes exist.
3. **Structured outputs (constrained decoding)**: you supply a JSON Schema; the runtime guarantees output *conforms to it* — every required key present, types correct, enums valid. OpenAI ships this as `response_format: json_schema` with `strict: true` (100% schema compliance in their evals vs ~86% for prompt-based approaches); Anthropic as `output_config.format` plus `strict: true` on tool definitions; open-source stacks via Outlines/XGrammar-style grammar-constrained decoding in vLLM.

The fourth pattern is **function calling as extraction**: define a "tool" whose input schema is your target structure and force the model to call it. Before native structured outputs this was the standard trick (the model emits validated arguments = your extracted object); it remains the right shape when the model genuinely dispatches actions, and strict mode now applies to tool arguments too.

Even with constrained decoding, keep **validation + retry** in the pipeline: schema conformance ≠ correctness (a valid `age: 250` is still wrong), refusals and token-limit truncation bypass the guarantee, and not every provider/model supports every schema feature. The production loop is: call → parse/validate (Pydantic/Zod) → on failure, retry with the error message fed back → after N failures, dead-letter and alert.

## How it actually works

**Constrained decoding mechanics.** The schema is compiled to a grammar (effectively a finite-state machine over tokens). At each decode step, the runtime masks logits: tokens that would violate the grammar get probability −∞, and sampling proceeds over only the legal tokens. The model literally cannot emit an invalid character at any position. Cost profile: first request with a new schema pays a compilation cost (OpenAI caches compiled schemas ~24h); afterwards overhead is minimal. This is also why arbitrary schema features aren't supported — everything must compile to that token-level automaton.

**Typical schema restrictions** (OpenAI strict mode; Anthropic similar): all objects need `additionalProperties: false`; every property effectively required (model optionality via union with `null`); no recursive schemas on some providers; no numeric bounds (`minimum`/`maximum`) or string length constraints — SDKs strip those and you re-validate client-side. `description` fields on properties still matter: the grammar constrains *form*, the descriptions steer *content*.

**SDK layer.** In practice you define a Pydantic model (Python) or Zod schema (TypeScript), and the SDK derives the JSON Schema, sends it, parses the response, and hands back a typed object (`client.messages.parse(...)` / `parsed_output`; OpenAI `client.responses.parse`). The Instructor library popularized this pattern (patching function-calling into "return this Pydantic model" with automatic re-ask on validation error) and remains useful for provider-agnostic code.

**Escape hatches that break the guarantee** — always check before parsing:

| Condition | What you get |
|---|---|
| Safety refusal | Refusal text / refusal field, not schema-conformant JSON |
| `max_tokens` hit | Truncated (invalid) JSON — check stop reason before parsing |
| Schema feature unsupported | 400 at request time, or silently unconstrained field |
| Streaming | Partial JSON deltas — accumulate then parse, or use partial-JSON parsers |

**Retry-on-parse-fail pattern** (the version worth sketching on a whiteboard):

```python
for attempt in range(3):
    raw = call_llm(messages)
    try:
        return TargetModel.model_validate_json(raw)   # schema + semantic validators
    except ValidationError as e:
        messages.append(assistant(raw))
        messages.append(user(f"Invalid: {e}. Return corrected JSON only."))
raise ExtractionFailed  # -> dead-letter queue / human review
```

Feeding the *specific* validation error back is what makes retries converge; blind re-tries at temperature 0 mostly reproduce the failure.

## Production concerns

- **Valid ≠ true.** Constrained decoding can *force* an answer shape when the honest answer is "not present" — the model fills required fields with plausible fabrications. Design schemas with explicit outs: nullable fields, an `"unknown"` enum member, or a `confidence`/`evidence` field. This is the top silent-quality bug in extraction pipelines.
- **Schema design is prompt engineering.** Field names and descriptions are read by the model. `date` vs `invoice_due_date_iso8601` changes accuracy. Order fields so reasoning-dependent fields come after the fields they depend on (generation is left-to-right); some teams add a leading free-text `reasoning` field as embedded CoT.
- **Latency/cost.** Structured output constrains decoding but doesn't shorten it; deeply nested schemas invite verbose outputs. Flat, minimal schemas decode faster. First-call schema compilation adds one-time latency — pre-warm in deploy pipelines if p99 matters.
- **Versioning.** Schema changes are API contract changes: version them, and remember the compiled-schema cache means schema churn also churns latency.
- **Cross-provider portability.** Strictness levels and supported JSON Schema subsets differ per provider and per model. Abstract behind your own typed layer (Pydantic/Zod at the boundary) so switching providers is a mapping change, and always keep client-side validation even where the provider "guarantees" conformance.
- **Metrics to watch**: parse-failure rate, retry rate, refusal rate, truncation rate, and field-level accuracy on an eval set. Parse failures ≈ 0 with structured outputs — if you're seeing them, you're hitting an escape hatch.

## Questions they ask

**"JSON mode vs structured outputs?"**
JSON mode guarantees syntax only — valid JSON, arbitrary shape. Structured outputs guarantee conformance to your supplied schema via constrained decoding. JSON mode is legacy; use schema-constrained mode wherever available.

**"How does the API guarantee schema conformance?"**
Grammar-constrained decoding: the schema compiles to a token-level automaton; at each step, logits for grammar-violating tokens are masked to −∞ before sampling. Invalid output is unrepresentable, not just discouraged.

**"When would you use function calling instead of structured outputs for extraction?"**
When the structure represents an *action to dispatch* (the model decides whether/which tool with what args), when you need the model to choose among several schemas, or on stacks where tool-argument validation (`strict: true`) is the available guarantee. For "always return this one shape", response-level structured output is simpler.

**"Structured outputs guarantee the schema — why still validate?"**
Refusals and truncation bypass the guarantee; unsupported constraints (ranges, lengths) aren't enforced server-side; and semantic validity (real dates, cross-field consistency, non-fabricated values) is out of scope for any grammar. Pydantic/Zod at the boundary catches all three.

**"Design the retry strategy for a parse/validation failure."**
Retry with the validation error appended to the conversation (self-repair), cap attempts (2–3), consider bumping temperature or escalating to a stronger model on the last attempt, then dead-letter with the raw output logged for review. Track retry rate as a health metric.

**"How do you handle 'field not present in source' without hallucinated fills?"**
Make the field nullable or add an explicit `not_found` option, instruct that absence beats guessing, and few-shot an example where the correct output uses null. Constrained decoding without an out *forces* fabrication.

**"How does streaming interact with structured output?"**
You receive incremental fragments of the JSON string; you can't fully parse until complete. Options: accumulate then parse; partial/streaming JSON parsers for progressive UI; or stream only for display while a non-streamed call feeds the pipeline.

**"Schema for classify-into-8-categories — what matters?"**
Enum-constrained field (grammar enforces membership — no invented labels), category descriptions in the schema/prompt, an `other`/`unknown` member, optionally a reasoning field before the label, and a threshold/routing plan using logprobs or a confidence field.

## Go deeper

- [OpenAI docs: Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) — schema mode, strict tool use, refusal handling, supported JSON Schema subset.
- [Introducing Structured Outputs in the API — OpenAI](https://openai.com/index/introducing-structured-outputs-in-the-api/) — the launch post with the 100%-vs-86% schema-adherence numbers and design rationale.
- [Anthropic docs: Structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs) — `output_config.format`, strict tool use, `messages.parse()` with Pydantic/Zod, schema limitations.
- [Deep Dive into LLMs like ChatGPT — Andrej Karpathy](https://www.youtube.com/watch?v=7xTGNNLPyMI) — background on why free-text generation is unreliable as an interface (sampling, hallucination), which is the case for constraining it.
