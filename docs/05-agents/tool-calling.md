# Tool Calling

> Function-calling mechanics, tool schemas, parallel calls, tool-error handling.

## The interview answer

Tool calling (function calling — same feature, two names) is the mechanism that lets an LLM interact with the world: instead of answering in prose, the model emits a **structured request to invoke a function you defined**, your runtime executes it, and the result goes back into the conversation so the model can continue. The full round trip: (1) you send tool definitions — name, description, JSON Schema for parameters — alongside the messages; (2) the model decides a tool is needed and returns a structured call with the tool name and JSON arguments instead of (or alongside) text; (3) your code validates the arguments, runs the actual function, and appends the output as a tool-result message; (4) you call the API again and the model either answers using the result or calls another tool.

Two points interviewers listen for. First: **the model never executes anything** — it produces intent; execution, auth, validation, and side effects are entirely your runtime's job. That boundary is where all the security and reliability engineering lives. Second: **tool definitions are prompts**. The model chooses tools by reading names and descriptions, so schema design is prompt engineering — a vague description produces wrong tool choices and hallucinated arguments just like a vague prompt produces bad answers. Both major APIs now also offer strict schema enforcement (constrained decoding), which guarantees the emitted arguments parse against your schema — eliminating malformed-call bugs entirely.

## How it actually works

**Wire format (Claude API):** a response that wants a tool has `stop_reason: "tool_use"` and one or more `tool_use` content blocks: `{id, name, input}`. You reply with a user message containing a `tool_result` block referencing that `id`. OpenAI's shape is equivalent (`tool_calls` on the assistant message, results as `role: "tool"` messages keyed by `tool_call_id`). Ordering is strict on Claude: `tool_result` blocks must come first in the next user message and immediately follow their `tool_use` — violating this is a 400 error.

**How the model "chooses":** tool definitions are injected into the context (they cost input tokens — a few hundred for the tool-use system prompt plus your schemas), and the model is trained to emit call tokens when a request maps to a tool's described capability. `tool_choice` overrides this: `auto` (model decides), `any`/`required` (must call some tool), a specific tool name (must call that one), `none`.

**Schema design rules that actually move accuracy:**

| Rule | Why |
|---|---|
| Descriptions written like docs for a new hire | The description is the model's only knowledge of semantics — state what it does, when to use it, what it returns, edge cases |
| Unambiguous parameter names + per-parameter descriptions | `location: "City and state, e.g. San Francisco, CA"` beats `loc: string` — the example steers the format |
| `enum` for closed sets, formats/constraints in the schema | Constrains generation instead of hoping; with strict mode, guarantees it |
| Namespace related tools (`jira_search`, `jira_create`) | Helps selection when tool count grows; keeps similar tools distinct |
| Few, distinct, high-level tools | Overlapping tools cause wrong picks; one `search_orders(filters)` beats five near-duplicates |
| Return errors with guidance, paginate/truncate outputs | Tool *outputs* are context too — a 50 KB JSON dump per call burns the window |

**Strict mode:** OpenAI `strict: true` (requires `additionalProperties: false`, all fields listed in `required`) and Claude's strict tool use both use constrained decoding so arguments *cannot* deviate from the schema. This removes malformed JSON and missing-parameter failures — but not semantic errors (syntactically valid, wrong values).

**Parallel tool calls:** by default the model may emit several `tool_use` blocks in one turn (fetch weather for three cities at once). You execute them concurrently and return all results in the next message. Disable via `disable_parallel_tool_use: true` (Claude) / `parallel_tool_calls: false` (OpenAI) when tools have ordering dependencies or side effects that must be sequential. Parallel calls cut wall-clock latency and round trips, but only for independent operations.

**Error handling — the key design decision:** when a tool fails, *return the error as the tool result* (Claude: `is_error: true` with a message) instead of crashing the loop. The model reads it and recovers — retries with corrected arguments, tries another tool, or tells the user. Claude will retry an invalid call 2–3 times with corrections before giving up. Write instructive errors: `"Rate limit exceeded. Retry after 60 seconds."` is actionable; `"failed"` forces guessing. Reserve hard loop failure for your own infrastructure errors, not tool-level ones.

**Scaling the tool count:** every tool definition consumes context and dilutes selection accuracy. Beyond a few dozen tools, use dynamic discovery (Anthropic's tool search tool loads definitions on demand) or route to sub-agents with small toolsets. Anthropic's 2026 advanced tool use additions go further: programmatic tool calling lets the model orchestrate tools from code instead of one API round trip per call.

## Production concerns

- **Latency:** each tool round trip is a full model call. An answer needing 4 sequential tools ≈ 5 model turns. Levers: parallel calls, faster models for tool-heavy steps, prompt caching (tool definitions are a stable prefix — cache them), programmatic/code-based tool orchestration to collapse round trips.
- **Cost:** tool schemas + the tool-use system prompt (roughly 300–700 tokens depending on model) are billed on *every* request, and every call/result pair grows the transcript. Trim tool outputs aggressively; prefer `concise`/`detailed` response-format parameters on chatty tools.
- **Security:** treat every argument as untrusted input — validate types, ranges, and authorization *server-side* even with strict mode (schema-valid ≠ safe). Tool results carrying external content (web pages, emails) are the prompt-injection vector: keep them inside `tool_result` blocks and treat any instructions in them as data, not commands.
- **Failure modes to design for:** hallucinated tool names or arguments (strict schemas + validation + error-as-result), model calling tools when it shouldn't (tighten descriptions, adjust `tool_choice`), model *not* calling tools when it should (system-prompt nudge: "use tools to investigate before answering"), infinite retry of a failing tool (cap retries in the harness, not just the model).
- **Idempotency:** the model may repeat a call after an ambiguous result or timeout. Make mutating tools idempotent (idempotency keys) or gate them behind confirmation.
- **Observability:** log every call — name, arguments, result size, latency, error rate per tool. Per-tool error rate is your best signal for which description or schema needs fixing.

## Questions they ask

**Q: Walk me through one tool call end to end.**
Request carries tool schemas + messages → model returns `stop_reason: "tool_use"` with `{id, name, input}` → runtime validates args and executes the function → result appended as `tool_result` keyed by the call id → second API call → model answers with the data or calls the next tool. Two model invocations minimum per tool used.

**Q: The model calls the wrong tool or invents parameters. Fix it?**
In order: enable strict mode (kills schema violations mechanically); rewrite descriptions — state when to use each tool and disambiguate overlapping ones; add enums/examples to parameters; reduce or merge overlapping tools; add few-shot examples of correct calls. Measure per-tool error rate before and after.

**Q: How do you handle a tool that throws?**
Catch it, return the error text as the tool result with `is_error: true`, and let the model decide: retry corrected, use an alternative, or surface to the user. Failing the whole loop on a recoverable error throws away the agent's ability to self-correct. Cap retries in the harness to stop pathological loops.

**Q: When would you disable parallel tool calls?**
Order-dependent operations (read-then-write on the same resource), non-idempotent side effects, rate-limited backends, or when call B's arguments depend on call A's result. Otherwise leave parallel on — it saves a round trip per batch of independent calls.

**Q: Does strict mode make validation unnecessary?**
No. It guarantees syntax (parseable, schema-conformant), not semantics or safety. `delete_user(id=42)` is schema-perfect; whether the caller may delete user 42 is authorization — always enforced in your runtime.

**Q: You have 200 tools. What breaks and what do you do?**
Context bloat (200 schemas per request) and selection accuracy collapse (similar tools confuse ranking). Fixes: dynamic tool discovery/search so only relevant definitions load, namespacing, consolidating variants into parameterized tools, or splitting into sub-agents with focused toolsets.

**Q: Tool calling vs MCP — relationship?**
Tool calling is the *model capability* (emit structured calls). MCP is a *protocol* standardizing how runtimes discover and invoke tools from external servers — MCP servers expose tools that your runtime presents to the model through the same tool-calling mechanism. MCP replaces per-integration glue code, not the calling mechanics.

**Q: How do tool definitions affect cost?**
They're input tokens on every request — schemas plus a tool-use system prompt (~300–700 tokens by model/mode). With prompt caching, definitions sit in the cached prefix so you pay full price once and the cached rate thereafter. Uncached, 30 verbose tools can add thousands of tokens per call.

## Go deeper

- [Tool use overview — Claude docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview) — full mechanics, strict tool use, server vs client tools, pricing.
- [Handle tool calls — Claude docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls) — `tool_result` formatting rules, `is_error`, retry behavior, injection warning.
- [Function calling — OpenAI docs](https://developers.openai.com/api/docs/guides/function-calling) — the OpenAI-side equivalent: `tools`, `strict`, `parallel_tool_calls`.
- [Writing effective tools for agents — Anthropic](https://www.anthropic.com/engineering/writing-tools-for-agents) — schema and description design measured against real agent evals: namespacing, token-efficient outputs, response formats.
- [What is Tool Calling? Connecting LLMs to Your Data — IBM Technology](https://www.youtube.com/watch?v=h8gMhXYAv1k) — short canonical explainer of the mechanism.
