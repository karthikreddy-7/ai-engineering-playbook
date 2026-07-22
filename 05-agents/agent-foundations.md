# Agent Foundations

> What an agent is, ReAct, and the anatomy of the agent loop.

## The interview answer

An agent is an **LLM running in a loop with tools, where the model decides its own control flow**. You give it a goal, a set of tools, and an environment that returns feedback; the model chooses which tool to call next, observes the result, and keeps going until it decides the task is done or a stop condition fires. Anthropic's definition is the cleanest: workflows orchestrate LLMs through *predefined code paths*, while agents *dynamically direct their own processes and tool usage*. The distinguishing feature is not tools — a workflow can call tools — it's that the sequence of steps is chosen by the model at runtime, not by your code at design time.

The intellectual origin is **ReAct** (Yao et al., 2022): interleave *reasoning traces* with *actions* instead of doing either alone. Chain-of-thought reasoning alone hallucinates because it never touches ground truth; acting alone is myopic because the model never plans. Alternating thought → action → observation lets each ground the other. Modern tool-calling APIs internalized this pattern — you no longer prompt for `Thought:`/`Action:` text and parse it with regex; the model emits structured tool calls natively, and extended thinking covers the reasoning half.

Three things separate an agent from a chatbot: a chatbot's loop is human-driven (it acts only when the user sends a message), it typically has no tools or side effects, and it makes no autonomous decisions about next steps. And versus a workflow: a workflow's graph is fixed — same input class, same path — while an agent's trajectory varies per run, which is exactly what makes agents both powerful on open-ended tasks and harder to test.

## How it actually works

One iteration of the loop, at the API level:

1. **Request** — send: system prompt (role, constraints, stop criteria), tool definitions (name + description + JSON Schema per tool), and the message history so far.
2. **Model turn** — the model either emits plain text (task done, or it needs user input) or one or more `tool_use` blocks: `{id, name, input}` with `stop_reason: "tool_use"`.
3. **Execute** — *your runtime*, not the model, runs the named function with the parsed arguments. The model only ever produces a structured request; all side effects happen in your code.
4. **Observe** — append the output as a `tool_result` block (keyed by the tool call `id`) in a user-role message, and call the API again with the grown transcript.
5. **Terminate** — loop exits when the model responds with text only, or your harness stops it: max-iteration cap, token/cost budget, timeout, or an explicit "done" tool.

Mechanistically the agent is **stateless between iterations** — the model has no memory beyond what you resend. The transcript *is* the state. This has two consequences: context grows every iteration (cost per step rises roughly linearly, so long runs need compaction), and you can checkpoint/replay an agent by persisting the message list.

ReAct specifics worth knowing for the drill-down: the paper (ICLR 2023) evaluated on HotpotQA and FEVER (knowledge tasks, Wikipedia API as the tool) and ALFWorld/WebShop (decision-making), showing ReAct beat both chain-of-thought-only (fewer hallucinations, because claims get checked against retrieved facts) and act-only baselines (better planning). Its failure mode was error propagation: a wrong early observation derails subsequent reasoning — the same compounding-error problem production agents still fight.

What makes a *good* agent beyond the loop: an environment with **verifiable feedback** (compiler errors, test results, API responses — signals the model can react to), tools designed for the model (clear descriptions, unambiguous parameters), and a prompt that states when to stop. Anthropic's guidance: agents earn their cost only when the task is open-ended enough that you can't hardcode the path, and there's a feedback signal to steer by.

## Production concerns

- **Cost scales with iterations, superlinearly.** Each turn resends the whole transcript, so an n-step run costs O(n²) in input tokens without caching. Prompt caching on the stable prefix (system prompt + tools + early history) is the single biggest lever — cached input is typically ~10x cheaper. Agents average ~4x the tokens of a chat interaction (Anthropic's measured figure).
- **Latency is a sum of model turns.** A 10-step agent at 2–5 s per model turn plus tool execution is 30–60 s end to end. Mitigations: smaller/faster models for simple steps, parallel tool calls, streaming intermediate progress to the user so it *feels* alive.
- **Non-determinism breaks classical testing.** Same input, different trajectory. You test agents with evals over many runs (task success rate, steps-to-completion, cost per task) rather than assertions on a single path.
- **Compounding errors.** 95% per-step reliability over 20 steps is ~36% end-to-end. Design for recovery (errors returned to the model as observations) rather than assuming step correctness — full catalog in [agent-reliability.md](agent-reliability.md).
- **Guardrails are mandatory:** max iterations, cost ceilings, tool permission tiers, sandboxing for anything that executes code. An agent with a shell tool is remote code execution by design.
- **Observability:** log every iteration (prompt, tool call, result, tokens, latency) with a trace per run — debugging an agent without per-step traces is guesswork.

## Questions they ask

**Q: What's the difference between an agent and a workflow?**
Who owns control flow. Workflow: code decides the path at design time (LLM calls chained/routed by your logic). Agent: the model decides the next step at runtime based on observations. Anthropic's essay draws exactly this line, and most production "agentic" systems are actually workflows — deliberately, for predictability.

**Q: Explain ReAct in one minute.**
Yao et al., 2022: interleave reasoning and acting. Loop of thought ("I need X, so I'll search Y") → action (tool call) → observation (result), repeated until an answer. Reasoning grounds actions in a plan; observations ground reasoning in reality, cutting hallucination versus pure chain-of-thought. Modern tool-calling APIs are ReAct baked into the API contract.

**Q: Where does state live in an agent?**
In the message transcript — the model itself is stateless per call. You resend everything each iteration. That's why context management (compaction, summarization) and prompt caching matter, and why persisting the transcript gives you checkpointing for free.

**Q: Does the LLM execute the tools?**
No. The model emits a structured request (name + JSON args); your runtime executes it and returns the result as a message. All side effects, auth, and validation live in your code — which is also where you enforce permissions.

**Q: How do you stop an agent that won't finish?**
Layered stop conditions: model-initiated (final text answer or an explicit `task_complete` tool), and harness-enforced (max iterations, token/cost budget, wall-clock timeout, no-progress detection like identical repeated tool calls). Never rely on the model alone to terminate.

**Q: Why did agents only become practical around 2023–2024?**
Three capability jumps: native structured tool calling (no fragile text parsing), models actually trained on agentic/tool-use trajectories (following multi-step plans without derailing), and larger context windows (a 50-step transcript needs 100k+ tokens). Cost per token falling ~10x made looped inference economical.

**Q: How would you evaluate an agent?**
Outcome-based evals, not path-based: define tasks with verifiable success criteria, run each N times, report success rate, cost, latency, and step count. Add trajectory checks for specific behaviors (did it ask before deleting?). Single-run unit tests are meaningless under non-determinism.

## Go deeper

- [Building effective agents — Anthropic](https://www.anthropic.com/engineering/building-effective-agents) — the canonical essay: definitions, workflow patterns, when agents are worth it.
- [ReAct: Synergizing Reasoning and Acting in Language Models — Yao et al.](https://arxiv.org/abs/2210.03629) — the paper behind the loop.
- [Tool use overview — Claude docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview) — the loop as an API contract: `tool_use` → execute → `tool_result`.
- [Effective context engineering for AI agents — Anthropic](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) — managing the transcript-as-state over long runs: compaction, note-taking, sub-agents.
- [How We Build Effective Agents: Barry Zhang, Anthropic — AI Engineer](https://www.youtube.com/watch?v=D7_ipDqhtwk) — the essay's author on when (not) to build agents.
- [What's next for AI agentic workflows ft. Andrew Ng of AI Fund — Sequoia Capital](https://www.youtube.com/watch?v=sal78ACtGTc) — the talk that popularized agentic design patterns (reflection, tool use, planning, multi-agent).
