# Harness vs Orchestration

> Two layers that both claim the phrase "agent runtime" — where the boundary really is, and where it's just vocabulary.

!!! info "Prerequisites"

    - [The Agent Harness](agent-harness.md) — the vertical layer: one loop, its tools, its context,
      its sandbox.
    - [Orchestration & Memory](orchestration.md) — the horizontal layer, as LangGraph implements it:
      nodes, edges, checkpointing, interrupts.
    - [Agents vs Workflows](agents-vs-workflows.md) — the prior question of who owns control flow at
      all.

## The intuition

Ask two experienced engineers what runs an agent and you get two confident, incompatible answers.

The one who lives in LangGraph says: *orchestration is the runtime — nodes, edges, typed state,
checkpoints. The loop is just a cycle in my graph.* The one who lives in Claude Code says: *the
harness is the runtime — the loop, the tools, the sandbox, the permission gates. Orchestration is
what you reach for when one agent isn't enough.*

Both are describing something real, and neither is describing the whole thing. The useful mental
model is two axes rather than two camps. The harness is **vertical**: everything between the model
and the world on a single turn — what it sees, what it can touch, what it's allowed to do. The
orchestrator is **horizontal**: everything between one unit of work and the next — what runs after
this, what state survives, who approves, what happens when the process dies at step seven.

!!! tip "Key insight"

    **The harness contains non-determinism turn by turn; the orchestrator constrains it step by
    step.** A harness makes one model turn safe and well-informed. An orchestrator makes a sequence
    of turns survivable, resumable, and composable. Neither substitutes for the other, and most
    production failures come from investing in one when the problem was in the other.

## Why it exists

This looks like a vocabulary argument. It costs real money, in both directions.

1. **Orchestration bought for a harness problem.** A team ships a supervisor graph with four
   specialist agents for "code quality." Each agent has an unnamespaced tool catalogue, no result
   truncation, no sandbox, and an instruction file nobody has read in two months. The graph is
   beautiful. The agents flail. Topology multiplied a per-turn failure by four and added a merge
   problem on top.
2. **Harness bought for an orchestration problem.** A team hand-rolls an excellent loop — good tools,
   tight compaction, real permission tiers — and points it at a five-hour invoice-approval process
   with a human sign-off in the middle. There is no durable identity for "step 7 of this approval,"
   so a deploy mid-run loses the work, and a retry re-sends the payment.
3. **The words hide the boundary.** Vendors market their whole stack under whichever word they own.
   LangGraph calls itself "an agent runtime and low-level orchestration framework" — both layers, one
   product. Anthropic's engineering writing calls a planner/generator/evaluator arrangement *harness
   design*, which is orchestration-shaped work under the other word. Neither is wrong; both make the
   boundary invisible if you only read one.

The reason to hold the distinction is not taxonomy. It's that **the two layers fail differently, are
tested differently, and are fixed by different people.** Knowing which layer you're in tells you
where to look.

## The core idea

**A harness is the runtime for one control loop's relationship with the model and the world**: instruction and context assembly, tool schemas and dispatch, result shaping, the context budget, the sandbox, permission tiers, and the stop condition. **Orchestration is the composition of multiple units of work over time**: what runs next, what durable state carries between units, how branches fan out and merge, how a step retries or compensates, where a human interrupts, and how a run resumes after a crash. The unit of concern is the difference — a harness reasons about *a turn*, an orchestrator reasons about *a sequence*.

The sharpest test: **if it changes what the model can see or do this turn, it's harness; if it changes what happens after this unit of work finishes, it's orchestration.** That test is good enough to argue from and honest enough to admit its own failures, which is more than most taxonomies manage.

Now the part most write-ups skip. **The split is partly real engineering and partly dialect.** The coding-agent community built its vocabulary around one long-lived loop, so *harness* grew to mean everything: LangChain's widely-cited framing is "Agent = Model + Harness," and it lists "orchestration logic (subagent spawning, handoffs, model routing)" as a *harness component*. The framework community built its vocabulary around composing steps, so *orchestration* grew to mean everything, including the per-turn tool loop that sits inside every node. Hugging Face's agent glossary exists because practitioners at ICLR could not converge on definitions, and says so explicitly. Martin Fowler's write-up calls the broad definition "a very wide definition, and therefore worth narrowing down." A candidate who says "these are two clean, universally agreed categories" is overselling; a candidate who says "these are two concerns, and here's which layer owns which, and here's where real systems blur them" is describing the field as it actually is.

So use the words for **concerns, not for product categories**. Ask "is this component doing harness work or orchestration work?" — that question always has an answer, even when "is this product a harness or an orchestrator?" doesn't.

## How it actually works

```mermaid
flowchart TD
    subgraph L3["orchestration — horizontal"]
        direction LR
        O1["what runs next<br/>branch, fan-out, join"]
        O2["durable state<br/>checkpoint, replay, resume"]
        O3["step retry<br/>compensation, idempotency"]
        O4["interrupts<br/>approval between units"]
        O5["versioning<br/>runs in flight"]
    end
    subgraph L2["harness — vertical"]
        direction LR
        H1["context assembly<br/>prompt, files, history"]
        H2["tool schemas<br/>dispatch, result shaping"]
        H3["context budget<br/>compaction, offload"]
        H4["permissions<br/>tiers at the tool boundary"]
        H5["stop condition<br/>caps, budgets, no-progress"]
    end
    L1["model API<br/>tokens, tool protocol, caching"]
    L0["environment<br/>filesystem, shell, APIs, MCP servers"]

    L3 -->|"invokes a unit of work"| L2
    L2 -->|"one turn"| L1
    L2 -->|"side effects"| L0
    L2 -.->|"outcome + state update"| L3

    classDef primary fill:#C9CFF5,stroke:#3644B0,color:#22242E,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    class O1,O2,O3,O4,O5 support
    class H1,H2,H3,H4,H5 primary
    class L1,L0 store
```

### Who owns which concern

The interesting column is the third one. Several concerns legitimately exist at both layers with
different semantics, and conflating them is exactly how teams end up with two half-implementations.

| Concern | Primary layer | Also at the other layer? |
|---|---|---|
| System prompt assembly | Harness — built fresh every turn | Orchestrator picks *which* role/brief a unit runs with |
| Tool schemas | Harness — the interface the model sees | Orchestrator decides which tool set a given unit gets |
| Tool execution | Harness — always | No |
| Retry on tool error | Harness — return the error as an observation, let the model adapt | Orchestrator retries the *whole unit* when the unit itself failed |
| Context compaction | Harness — the window is a per-loop resource | Orchestrator can force a fresh unit with a handoff artefact instead |
| Checkpointing | Both, differently | Harness persists a session so it can resume; orchestrator checkpoints *between* units so it can replay |
| Human approval | Both, differently | Harness gates a specific tool call before execution; orchestrator interrupts between units |
| Branching | Orchestrator — an inspectable, testable edge | Harness has micro-branches (which tool to offer) but they aren't control flow |
| Fan-out / map-reduce | Orchestrator — parallel units with merge semantics | Harness does parallel *tool calls* in one turn, which is not the same thing |
| Multi-agent handoff | Orchestrator — control transfer between units | Harness spawns sub-agents as a context-isolation trick |
| Idempotency | Orchestrator's requirement, harness's implementation | Keys live on the tool; the need arises from replay |
| Observability spans | Both — and they must nest | Turn and tool spans inside unit spans inside a run |

### The awkward cases

Any boundary test is only as good as the cases that embarrass it. These are the ones worth having an
answer for.

**A LangGraph prebuilt ReAct agent.** Tool schemas, a tool node, a state object, a cycle back to the
model. That is a harness, expressed in an orchestration framework's vocabulary. The `while` loop *is*
the graph. It is doing harness work with orchestration primitives, which is why LangGraph honestly
describes itself as both a runtime and an orchestration framework.

**Claude Code's sub-agents.** Spawning a child with its own window and collecting a distilled result
looks like orchestration. Mechanically it's a harness feature: a context-management technique
implemented as a tool. The tell is that the parent doesn't checkpoint between children and can't
resume a half-finished fan-out — there's no durable step identity, which is the thing orchestration
actually provides.

**OpenAI Agents SDK handoffs.** The SDK defines orchestration as "the flow of agents in your app —
which agents run, in what order, and how do they decide what happens next," and splits it into
LLM-decided (handoffs, agents-as-tools) and code-decided flow. Handoffs are horizontal control
transfer, so: orchestration. But the runner that executes each agent's turns is a harness, and it
ships in the same package.

**A Temporal-durable agent loop.** Unambiguously orchestration: event-sourced history, deterministic
replay, activities as the non-deterministic boundary, durable timers for human waits. What Temporal
does *not* give you is prompt assembly, tool ergonomics, or a context policy — those you still build.
This is the cleanest case in the list precisely because the layers don't overlap.

**An MCP client.** Neither. MCP is the tool-and-context interface — plumbing *into* the harness's tool
catalogue. Deciding which server a given unit of work gets is a configuration decision that can be
made at either layer.

## The flows

| Flow | Shape | When it's right | What breaks it |
|---|---|---|---|
| **Bare loop** | `while` + tools, in-process | Single request, seconds to a minute, reversible actions | Anything that must survive a deploy or wait on a human |
| **Harness, no orchestrator** | Rich single loop: compaction, sandbox, permission tiers, session resume | Interactive coding/assistant work; one long conversation | Multi-hour processes with irreversible steps and no durable step identity |
| **Orchestrator, thin harness** | Durable workflow whose steps are simple LLM calls | Enumerable pipelines where the LLM fills in stages | Open-ended work — you'll fight the graph to express "the model decides" |
| **Both** | Durable workflow whose units each run a full harness | Long-horizon agentic work with approvals and real side effects | Cost and complexity — earn it with failure modes, don't assume it |

## A worked example

The same requirement, sitting on the boundary. On [the governed enterprise
platform](../index.md#the-running-example), finance wants: *"every month-end, reconcile supplier
invoices against POs, flag mismatches over £1k, and post corrections after a controller signs off."*

Three things about this shape decide the architecture: it runs for hours, a human sign-off sits in the
middle, and the last step moves money.

| Requirement | Layer | Why |
|---|---|---|
| Read 4,000 invoices without flooding the window | **Harness** | Result caps, pagination, offload-and-reference. A graph node with an unbounded tool result fails identically. |
| Model decides how to investigate each mismatch | **Harness** | This is the agent loop. The path per invoice isn't enumerable. |
| "Reconcile invoice X" as a retryable unit of work | **Orchestration** | Needs a durable identity so failure at invoice 2,847 doesn't restart at 1. |
| Controller signs off, possibly next morning | **Orchestration** | A durable interrupt. Holding a process open for 14 hours is not an architecture. |
| `post_correction` never double-posts | **Both** | Orchestration creates the replay risk; the harness implements the idempotency key on the tool. |
| Deploy a prompt fix while 400 runs are in flight | **Orchestration** | Versioning in-flight runs. No harness feature addresses this. |

The failure mode of getting this wrong is specific in each direction. Build it as one heroic loop and
the first mid-run deploy loses six hours of reconciliation and, worse, a retry re-posts corrections
that already landed. Build it as a pure orchestration graph without harness investment and every
node blows its context window on invoice line items, the model picks the wrong lookup tool because
three of them overlap, and you conclude — incorrectly — that the graph was the problem.

!!! warning "Common misconception"

    "We added LangGraph, so context and tools are handled." A graph gives you durable state, branching,
    and interrupts. It does not give you tool schemas the model can use, truncation that doesn't lose
    the answer, a compaction policy, or a sandbox. Every node still contains a loop that needs all of
    those. Frameworks move harness decisions into configuration; they never remove them.

## Common drill-downs

**Give me the one-line distinction.**
The harness is the runtime for one control loop's relationship with the model and the world; orchestration is the composition of multiple units of work with durable state between them. Harness contains non-determinism turn by turn, orchestration constrains it step by step. Then add the honest caveat: the terms are used inconsistently across communities, so in practice you reason about concerns rather than categories.

**Where does human-in-the-loop live?**
Both, with different semantics, and you usually need both. The harness gates a *specific tool call* before it executes — the granular, synchronous check. The orchestrator interrupts *between units* and durably parks the run — the one that survives a three-hour wait without holding compute. A team that only has the first can't handle long approvals; a team that only has the second can't stop a dangerous call inside a turn.

**Where does checkpointing live?**
Both. The harness persists a session transcript so a conversation can resume where it left off. The orchestrator checkpoints between units so a crashed run replays from the last completed step without re-executing side effects. They're different granularities solving different problems, and LangGraph's checkpointer happens to serve both, which is why people conflate them.

**Is a sub-agent orchestration?**
Usually not — it's a harness feature. Spawning a child with a fresh window and getting back a summary is context management implemented as a tool call. It becomes orchestration when the units get durable identity: independently retryable, independently checkpointed, resumable after the parent dies. Ask "can I resume a half-finished fan-out?" If no, it's a harness trick.

**What earns an orchestration framework?**
Concrete forcing functions, at least two: runs that outlive a request, human waits measured in hours, side effects that must not replay, branching complex enough that a readable loop can't express it, or fleets of runs you must version and trace. Absent those, Anthropic's advice stands — start with direct API calls and simple composable patterns, because frameworks "create extra layers of abstraction that can obscure the underlying prompts and responses."

**What earns harness investment instead?**
Symptoms that repeat *within* a turn: the model picking the wrong tool from an overlapping catalogue, results that blow the window, quality decaying over a long session, unactionable tool errors, or actions you can't safely allow. These don't improve with a better graph, because the graph never sees them. The tell is that your failures cluster inside single steps rather than between them.

**Why is durable execution suddenly an agent topic?**
Because agents made the old workflow-engine problems acute. Temporal defines durable execution as "crash-proof execution": work resumes transparently in a new process with state intact. That's decades-old workflow-engine thinking. Agents stress it harder because the non-deterministic step now costs real money, branches unpredictably, and takes minutes instead of milliseconds — so replaying a decision rather than re-making it is both cheaper and more correct.

**A team says their multi-agent system is slower and worse than the single agent it replaced. Where do you look?**
Usually not the topology. Check whether the sub-agents share enough context to avoid making conflicting implicit decisions, whether the extra tokens bought parallel *reads* (which works) or parallel *writes* (which doesn't merge), and whether each agent's own harness — tools, truncation, compaction — was ever tuned. Adding agents multiplies per-turn weaknesses. See [multi-agent systems](multi-agent.md).

## Production concerns

- **Instrument both layers or you'll misdiagnose every incident.** Spans must nest: run → unit → turn → tool call. With only orchestration spans, "the model didn't find the obvious answer" is indistinguishable from a truncated tool result. With only harness spans, you can't see that unit 12 replayed twice. Anthropic's stated bar is that without full production tracing, user reports of an agent missing obvious information are simply undiagnosable. See [observability](../07-production/observability.md).
- **Cost attribution needs the same nesting.** Token spend accrues in the harness; the *decision* to spend it is usually made by the orchestrator, when it fans out or retries a unit. A dashboard that shows tokens by model but not by unit tells you what you spent, not why. See [cost](../07-production/cost.md).
- **Idempotency is where the layers must agree.** Orchestration creates the replay risk; the harness owns the tool that must tolerate it. This coordination is routinely missed because each team assumes the other handled it — the classic symptom is a duplicate write after a resume that everyone believed was safe.
- **Deploys are an orchestration concern that breaks harnesses.** Change a tool schema or a prompt while runs are in flight and mid-run agents see a world that doesn't match their transcript. Anthropic runs staged deployments for exactly this reason. Version the harness, and let in-flight runs finish on the version they started with.
- **Neither layer is a security boundary on its own.** The harness enforces per-tool permissions; the orchestrator enforces which unit gets which capability. An agent with private data access, untrusted input, and an outbound channel is exploitable regardless of how well either layer is built. See [security](../07-production/security.md).
- **Watch the framework-boundary trap.** Adopting a framework for orchestration and inheriting its harness defaults — its tool wrappers, its truncation, its prompt assembly — is how teams end up unable to explain their own agent's behaviour. Anthropic's guidance applies at both layers: if you use a framework, understand the code underneath it.

## Test yourself

??? question "Your agent is failing because it keeps calling the wrong one of three similar lookup tools. Your teammate proposes a supervisor agent that routes to specialists. What do you say?"

    That the proposal treats a harness problem with orchestration. Tool selection failure is caused by
    an overlapping catalogue with weak descriptions — the fix is fewer, namespaced, workflow-shaped
    tools with descriptions that say *when* to call them. A supervisor adds a routing LLM call, a
    handoff boundary, and a token multiplier, and the specialists still see the same ambiguous
    schemas. Establish per-turn competence first; multiply agents only once a single one is good and
    the remaining problem is genuinely about composition.

??? question "A run crashed at step 7 of 10 and resumed correctly — but the customer got two refund emails. Which layer failed?"

    Both, at their seam. Orchestration did its job (it resumed rather than restarting) and in doing so
    created the replay risk; the harness's `send_refund` tool failed to be idempotent, so re-entry
    re-fired the side effect. The missing invariant is that any tool the orchestrator can replay must
    be safe to replay — an idempotency key derived from stable business data, or upsert-by-natural-key.
    This is the single most common cross-layer bug, because each layer's owner assumes the other
    handled it.

??? question "You need an agent that reads a 900-page contract, extracts obligations, and waits for legal to approve each high-risk one. Split the requirements across the two layers."

    Harness: chunked reading with result caps and offload-to-reference so the window survives; a
    compaction policy that keeps extracted obligations and discards raw page text; tool tiers marking
    the approval-submission tool as gated. Orchestration: each obligation as a durably identified unit
    so a crash at obligation 340 doesn't restart at 1; a durable interrupt per high-risk obligation so
    legal can take two days without holding compute; fan-out with defined merge semantics for the
    final report. Note that "wait for legal" appears in both — the gate is a harness concern, the
    durable park is an orchestration one.

??? question "Someone argues 'a harness IS orchestration — my LangGraph ReAct agent has nodes, edges, and state, and that's all a harness is.' Steelman it, then answer it."

    The steelman is strong: a graph with a cycle through model↔tools genuinely implements the agent
    loop, LangGraph describes itself as both an agent runtime and an orchestration framework, and
    LangChain's own harness write-up lists orchestration logic as a harness component. The words
    overlap because the systems do. The answer is to move from categories to concerns: their graph
    still has to decide tool schemas, result truncation, a compaction policy, and a sandbox boundary,
    and none of those are nodes, edges, or state. Those decisions are harness work whatever the file
    they live in — which is the point of keeping the distinction.

??? question "Under a hard latency budget, you must cut one: durable checkpointing between steps, or context compaction. Which goes, and what did you just accept?"

    Depends entirely on run shape, and saying so is the answer. For a sub-minute interactive run,
    drop checkpointing: you accept that a crash loses the run, which is survivable when runs are cheap
    and short, and you keep compaction because context degradation is guaranteed on any long
    conversation. For a multi-hour run with side effects, drop inline compaction instead — move it
    off the hot path or push it into a handoff between units — because losing six hours of work to a
    process death is unrecoverable while a slightly bloated window is merely expensive. The general
    rule: cut the layer whose failure you can absorb, not the one that's cheaper to remove.

## Go deeper

- [Building effective agents — Anthropic](https://www.anthropic.com/engineering/building-effective-agents) — the workflow-vs-agent split and the case for starting with direct API calls before adopting any framework.
- [Agent orchestration — OpenAI Agents SDK](https://openai.github.io/openai-agents-python/multi_agent/) — orchestration defined as "which agents run, in what order," split into LLM-decided and code-decided flow.
- [LangGraph — LangChain](https://www.langchain.com/langgraph) — a product that calls itself "an agent runtime and low-level orchestration framework," which is the ambiguity in one phrase.
- [Harness design for long-running application development — Anthropic](https://www.anthropic.com/engineering/harness-design-long-running-apps) — a planner/generator/evaluator architecture presented as *harness* design; the clearest example of the vocabulary overlapping.
- [Effective harnesses for long-running agents — Anthropic](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents) — multi-session handoffs via progress files and git history: orchestration-shaped work, done inside a harness.
- [What is durable execution? — Temporal](https://temporal.io/blog/what-is-durable-execution) — "crash-proof execution": state survives process death and work resumes as if the failure never happened.
- [How coding agents work — Simon Willison](https://simonwillison.net/guides/agentic-engineering-patterns/how-coding-agents-work/) — the harness-first view: a coding agent as a harness that extends an LLM with invisible prompts and callable tools.
- [The Coming Loop — Armin Ronacher](https://lucumr.pocoo.org/2026/6/23/the-coming-loop/) — the two-loop framing: the agent loop inside, and the harness-level loop outside that decides whether the work was actually done.
- [Harness engineering for coding agent users — Birgitta Böckeler](https://martinfowler.com/articles/exploring-gen-ai/harness-engineering.html) — why "harness" is "a very wide definition," and the builder's harness vs the user's outer harness.
- [Don't Build Multi-Agents — Cognition](https://cognition.com/blog/dont-build-multi-agents) — the strongest argument that composition breaks when units can't see each other's implicit decisions.

## Where this connects

- [The agent harness](agent-harness.md) — the vertical layer in full: components, how to build one,
  and how to tell whether a change helped.
- [Orchestration & memory](orchestration.md) — the horizontal layer as LangGraph implements it:
  state, checkpoints, interrupts, and the two kinds of memory.
- [Multi-agent systems](multi-agent.md) — what orchestration looks like when the units of work are
  themselves agents, and the token bill for it.
- [Agents vs workflows](agents-vs-workflows.md) — the prior decision: whether the model should own
  control flow at all.
- [Reliability](../07-production/reliability.md) — idempotency, replay, and staged deploys, which are
  where the two layers have to agree.
