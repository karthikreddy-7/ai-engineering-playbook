# Rapid Fire: Agents

> Question → 3-line answer, flashcard style.

!!! info "Prerequisites"

    [Agents](../05-agents/index.md) — work through the full section first. This deck strengthens recall
    of material you already understand; it will quietly fail you on material you don't.

## How to use this deck

Cover the answer. Read only the question. **Say your answer out loud, in full sentences**, as if
explaining it to someone who hasn't read the page. Then uncover and compare — not "did I know
it?" but *did I say it as cleanly as that?*

Recognising an answer feels almost identical to being able to produce one, and the two come apart
the moment you have to actually explain something. Anything you couldn't say fluently is a signal
to reread its full page, one click away below.

## Fundamentals

**What is an agent, versus a workflow?**
An agent is an LLM that directs its own process in a loop — choosing which tools to call, in what order, until it judges the task done. A workflow is code-orchestrated: the LLM fills in steps you predefined. The distinction is who controls the control flow.

**What is the ReAct loop?**
Reason → Act → Observe, repeated: the model thinks about the next step, emits a tool call, receives the result as an observation, and reasons again until it produces a final answer. Modern tool-calling APIs implement this natively — reasoning interleaved with structured tool calls.

**Walk me through tool-calling mechanics.**
You send tool schemas (name, description, JSON Schema params) with the request; the model returns a `tool_use` block with a name and validated-shape arguments; **your code** executes the function and returns a `tool_result` keyed to the call ID; the model continues. The model never executes anything — it only emits intents.

**How do you handle a tool call for multiple tools at once?**
Models can emit parallel tool calls in one turn — execute them concurrently and return all results in a single follow-up message. Splitting results across messages degrades the model's willingness to parallelize.

**What matters most in tool design?**
Descriptions that state *when* to call the tool, not just what it does; few, focused tools over dozens of overlapping ones; typed enums over free strings; and errors returned as informative text. The tool spec is prompt engineering — the model chooses based on it.

## Reliability

**How should tool errors be handled?**
Return the error to the model as a tool result flagged `is_error` with an actionable message ("file not found — did you mean X?") so it can retry or adapt; don't crash the loop. Reserve hard failures for your code: auth errors, budget exhaustion, repeated identical failures.

**Why do agents need loop caps?**
Errors compound: at 95% per-step reliability, a 20-step task succeeds only ~36% of the time, and a confused agent can loop forever burning tokens. Cap max iterations, wall-clock time, and token/cost budget; detect repeated identical tool calls; surface partial progress on abort.

**How do you make agents safe around irreversible actions?**
Human-in-the-loop gates: classify tools by reversibility, auto-approve reads, require confirmation for writes/sends/deletes. Pair with least-privilege credentials — the agent can only do what its token allows, whatever the prompt says.

**How do you evaluate an agent?**
Two levels: outcome (did it complete the task — pass/fail against a rubric or checkable end state) and trajectory (were the tool calls sensible — right tool, no loops, no unsafe actions). Run a task suite with known answers plus LLM-judge or programmatic graders on traces.

## The harness

**What is an agent harness?**
The non-model software that turns a completion API into an agent: it assembles what the model sees, runs the loop, dispatches tool calls against a real environment, manages the context budget, enforces permissions, and owns the stop condition. Agent = model + harness — so you never evaluate a model alone, only a pairing.

**Name the components a production harness owns.**
Instruction and context assembly; the tool catalogue and its schemas; tool dispatch and result shaping (truncation, pagination, offload); context compaction; the sandbox; permission tiers; session lifecycle (stream, cancel, resume, fork); sub-agent spawning; hooks and MCP wiring; telemetry and token accounting.

**What ends an agent turn, mechanically?**
The model returning text with no tool-call blocks. Everything else is a harness-enforced stop: turn cap, token or cost budget, wall-clock timeout, or no-progress detection on repeated identical calls. The loop never terminates itself.

**What separates a 300-line agent from a production harness?**
The loop is genuinely ~300 lines. What's missing is the sandbox, the permission model, the context policy, result shaping, durable sessions, and the eval suite — which is where essentially all the production time goes.

**Your tool returns 80k tokens. What does the harness do?**
Cap and paginate at the tool boundary, and tell the model what was truncated and how to get more, so truncation is a navigable interface rather than silent data loss. For large artefacts, write to disk or a store and return a reference the model can re-read selectively.

**When do you compact, and what do you keep?**
On a budget threshold, not at the hard limit — quality degrades before the window fills. Keep decisions, constraints, unresolved problems, and the most recent turns verbatim; discard redundant tool payloads first. Clearing old tool results is cheaper and less lossy than summarising.

**Why can't permissions live in the system prompt?**
A prompt is a probabilistic request to a probabilistic system; a permission check at the tool dispatch boundary is an invariant. Anthropic measured users approving 93% of permission prompts — so gate narrowly (irreversible external effects) and auto-approve reads, or the gate becomes ceremony.

**Does the harness matter as much as the model?**
It depends on the bottleneck, and the evidence cuts both ways. Changing only the edit-tool format across 16 fixed models moved pass rate +15 points on average (one model 6.7% → 68.3%) — interface friction is real and cheap to fix. But METR found specialised coding harnesses gave no significant advantage over plain scaffolds on long-horizon autonomy. Harness wins when the bottleneck is expression, not raw capability.

**Why does harness code have a shelf life?**
Every component encodes an assumption about a current model weakness. Anthropic's context-reset logic for one model generation became "dead weight" on the next because the behaviour it compensated for was gone. Re-run harness ablations on every model upgrade; deleting scaffolding is a normal result.

**Harness vs orchestration — the one-liner?**
The harness is the runtime for one control loop's relationship with the model and the world (vertical); orchestration composes multiple units of work with durable state between them (horizontal). Harness contains non-determinism turn by turn; orchestration constrains it step by step. Caveat honestly: the terms are used inconsistently across communities.

**Which layer owns human approval? Checkpointing?**
Both, with different semantics. The harness gates a specific tool call before execution; the orchestrator interrupts between units and durably parks the run for hours. The harness persists a session so a conversation resumes; the orchestrator checkpoints between units so a crash replays from the last completed step.

**Is spawning a sub-agent orchestration?**
Usually not — it's a harness feature, context management implemented as a tool call. It becomes orchestration when units get durable identity: independently retryable, checkpointed, resumable. The test: can you resume a half-finished fan-out? If not, it's a harness trick.

**A run resumed correctly after a crash but sent two refund emails. Which layer failed?**
Both, at their seam. Orchestration created the replay risk by resuming; the harness's tool wasn't idempotent. The invariant: anything the orchestrator can replay must be safe to replay — idempotency key or upsert-by-natural-key. This is the most common cross-layer bug because each side assumes the other handled it.

## Frameworks and memory

**What is LangGraph in one breath?**
An orchestration framework modeling the app as a state graph: nodes are functions (LLM calls, tools), edges — including conditional edges — define control flow, and a shared typed state object flows through. It makes loops, branching, and human-in-the-loop explicit instead of buried in a while-loop.

**What does LangGraph checkpointing give you?**
The checkpointer persists graph state after every node, keyed by `thread_id`: resume after crashes, pause for human approval and continue later, replay/time-travel for debugging, and multi-turn memory per conversation thread. It's the difference between a demo loop and a durable agent.

**Short-term vs long-term agent memory?**
Short-term: the conversation/state within a thread — managed by trimming, summarization, or compaction as it nears the context limit. Long-term: knowledge persisted across sessions (user preferences, learned facts, episodic notes) in a store — vector DB, files, or a memory API — retrieved into context when relevant.

**How do you stop a long-running agent from drowning in its own context?**
Prune stale tool results, summarize/compact older turns (keep decisions, drop transcripts), and externalize working state to files or a scratchpad the agent re-reads on demand. Context is a budget; spend it on the current step.

## Multi-agent

**Supervisor vs handoff patterns?**
Supervisor: a central agent decomposes the task and routes subtasks to workers, merging results — control returns to the hub. Handoff (swarm-style): peers transfer control and conversation directly to the next specialist. Supervisor suits fan-out/parallel work; handoff suits sequential specialist stages.

**When is multi-agent actually justified?**
When context isolation pays: subagents doing large independent explorations (research, parallel file reads) whose intermediate noise shouldn't pollute the main thread, or tool sets too large for one prompt. Cost warning: multi-agent burns several times the tokens — don't use it for tasks a single agent handles.

**What's the biggest multi-agent failure mode?**
Coordination loss: agents duplicating work, contradicting each other, or losing context at handoffs — because they don't share conversation history by default. Fix with explicit, complete task briefs at delegation, shared artifacts (files), and a single owner for final synthesis.

## Judgment

**When should you NOT build an agent?**
When you can enumerate the steps — build a workflow (prompt chain, router, parallel fan-out): cheaper, faster, testable, predictable. Reserve agents for open-ended tasks where the path genuinely can't be scripted, the outcome justifies token cost, and errors are catchable. Simplest thing that works, always.

**What are the standard workflow patterns short of an agent?**
Prompt chaining (sequential steps with checks), routing (classify then dispatch to a specialized path), parallelization (fan out, aggregate), orchestrator-workers (dynamic decomposition), evaluator-optimizer (generate → critique → revise loop). Most "agent" products in production are these.

_Full treatment: **[Agents](../05-agents/index.md)** — the mechanisms behind every answer above._
