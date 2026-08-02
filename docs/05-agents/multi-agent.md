# Multi-Agent Systems

> Supervisor and handoff patterns, and when multi-agent is actually justified.

!!! info "Prerequisites"

    - [Agent Foundations](agent-foundations.md) — single-agent loop first; multi-agent multiplies it.
    - [Agents vs Workflows](agents-vs-workflows.md) — same escalation discipline: complexity only
      when a measured bottleneck demands it.
    - [Orchestration](orchestration.md) — supervisors, handoffs, and fan-out are graph patterns
      (Send, Command, workers).

## The intuition

One expert with one desk can only hold so many open binders. Multi-agent systems hire **specialists
with separate desks**: each gets a clean workspace, a focused job, and a thin report back to a lead
— or control of the whole conversation is **handed** to the next specialist at the counter.

That buys three real things: more desk space (context isolation), several people researching at once
(parallelism), and specialists who only carry the tools for their craft (specialization). It also
buys coordination meetings, conflicting decisions when two people decorate the same room without
talking, and a bill that can jump to ~15× a simple chat.

!!! tip "Key insight"

    Multi-agent is not "more intelligence." It is a **resource and isolation strategy**. Default to
    one agent; split only when context pressure, wall-clock parallelism, or specialization is a
    real bottleneck — and prefer **parallelize reads, serialize writes**.

## Why it exists

A single agent hits hard limits that more prompt engineering cannot always fix.

1. **Context windows fill.** Deep research or multi-repo exploration can burn 100k tokens of tool
   output. Subagents explore in a clean window and return a 1–2k summary so the lead stays sharp.
2. **Wall-clock breadth.** Independent investigations in sequence are slow. Parallel workers trade
   tokens for latency on breadth-first work.
3. **Tool and prompt interference.** One mega-prompt with 80 tools selects poorly. Focused agents
   with small toolsets raise reliability in distinct domains.
4. **But coordination is a new failure class.** Isolated agents make conflicting implicit decisions;
   token cost multiplies (~15× chat per Anthropic's multi-agent measurement); debugging spans N
   transcripts.

The alternative is almost always better until proven otherwise: **one agent**, compaction, and better
tools. Cognition's restraint argument and Anthropic's research system are the two poles — both are
right for different task shapes.

## The core idea

A multi-agent system splits work across several LLM agents, each with its own context window, prompt, and toolset. Three architectures cover practice: **supervisor / orchestrator-workers** — a lead agent decomposes the task, spawns worker agents (often in parallel), and synthesizes their results; workers report to the supervisor, never to each other. **Handoffs** — peer agents transfer control of the *whole conversation* (triage agent hands a billing question to the billing agent); one agent is active at a time, so this is really dynamic routing, not parallelism. **Swarm / peer networks** — agents messaging each other without a central coordinator; elegant on slides, rarely shipped, because coordination failures multiply with every edge.

The honest engineering framing: multi-agent buys exactly three things — **context isolation** (each agent gets a clean window; a research subagent can burn 100k tokens exploring and return a 1–2k summary, so the lead's context stays clean), **parallelism** (independent subtasks run concurrently — Anthropic's research system runs 3–5 subagents at once and beat a single-agent baseline by 90.2% on their research eval), and **specialization** (focused prompt + small toolset per domain beats one prompt juggling everything). The costs are equally concrete: Anthropic measured multi-agent at **~15x the tokens of a chat interaction** (single agents ~4x), latency governed by the slowest worker plus synthesis, and a new failure class — coordination — where isolated agents make conflicting implicit decisions. Cognition's "Don't Build Multi-Agents" is the canonical counterargument: subagents that can't see each other's work produce incoherent output. Default answer: start with a single agent; go multi only when a specific bottleneck (context, parallelism, or specialization) demands it.

## How it actually works

```mermaid
flowchart TD
    USER["user task"] --> SUP["supervisor<br/>decompose + brief"]
    SUP --> W1["worker A<br/>clean context"]
    SUP --> W2["worker B<br/>clean context"]
    SUP --> W3["worker C<br/>clean context"]
    W1 --> SUM1["summary 1–2k"]
    W2 --> SUM2["summary 1–2k"]
    W3 --> SUM3["summary 1–2k"]
    SUM1 --> SYN["supervisor<br/>synthesize"]
    SUM2 --> SYN
    SUM3 --> SYN
    SYN --> OUT["final answer<br/>single writer"]
    USER2["support user"] --> TRI["triage agent"]
    TRI -->|"handoff"| BILL["billing agent<br/>one active context"]

    classDef primary fill:#C9CFF5,stroke:#3644B0,color:#22242E,stroke-width:2px
    classDef support fill:#E8EAF8,stroke:#4C5BD4,color:#22242E,stroke-width:1px
    classDef store   fill:#FFF4E6,stroke:#D08A2C,color:#22242E,stroke-width:1px
    classDef danger  fill:#FDECEC,stroke:#C0453F,color:#22242E,stroke-width:1px
    class SUP,SYN,OUT primary
    class USER,USER2,W1,W2,W3,SUM1,SUM2,SUM3,TRI,BILL support
```

**Supervisor mechanics:** the supervisor is an agent whose "tools" are its workers — spawning a worker is a tool call whose arguments are the task brief. The brief is the whole game: Anthropic found workers need explicit objectives, output format, tool guidance, and task *boundaries*, or two workers silently duplicate or gap. Workers return condensed findings (not transcripts) as tool results; the supervisor synthesizes. Anthropic's research system adds an economics detail: Opus lead + Sonnet workers — spend on the coordinator, save on the fan-out. Token usage alone explained ~80% of performance variance on their eval — multi-agent largely wins by *spending more compute in parallel*, which is precisely why it's expensive.

**Handoff mechanics:** a handoff is a tool call (`transfer_to_billing`) that swaps the active agent's system prompt and toolset, keeping (all or a filtered view of) the conversation history. In LangGraph this is a node returning `Command(goto="billing_agent", update={...})`. One context, sequential control — cheap, no parallel coordination risk.

!!! warning "Common misconception"

    "Planner / coder / reviewer agents" that mirror a human org chart often *maximize* information
    loss: those roles share almost all context. Split by **context needs** ("these three
    investigations don't need each other's findings"), not by job title.

**The context tradeoff (the deep part):** parallel workers don't see each other's actions, and actions carry implicit decisions. Cognition's example: two subagents building one game produce a bird and a background with clashing visual styles — each locally correct, jointly incoherent. Mitigations: share full traces rather than summaries (costly), decompose so subtasks are truly independent, or keep all *write* work in one agent. Harrison Chase's read/write rule operationalizes it: **parallelize reads, serialize writes.** Research (reading) decomposes cleanly — conflicting reads waste tokens but don't corrupt anything; writing (code, a report) accumulates interdependent decisions, so conflicts produce incompatible artifacts. Anthropic's system obeys this: parallel subagents *search*; one agent writes the final report.

**Decomposition rule:** split by *context needs*, not by job title. Right: "these three investigations don't need each other's findings → three workers." Wrong: "a planner agent, a coder agent, a reviewer agent" mimicking a human org chart — those roles share almost all context, so splitting them maximizes information loss at each boundary.

On [the governed enterprise platform](../index.md#the-running-example), multi-agent shows up sparingly: e.g. parallel retrieval workers over entitlements-filtered corpora for deep research, with a single synthesis agent writing the answer — not a swarm of writers editing policies concurrently.

## The flows

| Flow | Sequence | When it applies | What breaks it |
|---|---|---|---|
| **Supervisor fan-out** | Lead briefs N workers → parallel run → summaries up → synthesize | Breadth-first research/analysis | Vague briefs; overlapping scopes; no summary contract |
| **Handoff chain** | Agent A → transfer tool → Agent B owns conversation | Sequential specialization (support triage) | Lost history filters; ping-pong loops between agents |
| **Read-parallel / write-serial** | Parallel research workers → single writer agent | Coding + research hybrids | Parallel writers on one artifact |
| **Partial degrade** | Worker timeout → lead synthesizes with available results | Slow tails under wall-clock SLAs | Blocking forever on slowest worker; no partial policy |
| **Single-agent fallback** | Same task, one loop, compaction | Default until bottleneck proven | Premature multi-agent on write-heavy work |

## A worked example

Deep research on internal docs for [the governed enterprise platform](../index.md#the-running-example):

> *"Summarize how change-management policy interacts with emergency production access across the last two years of runbooks and incidents."*

**Single-agent baseline:** one loop, sequential search, context fills with raw chunks, compaction
fights tool dumps. Illustrative: ~4× chat tokens, long wall-clock.

**Supervisor design (illustrative):**

| Role | Model tier | Job | Output contract |
|---|---|---|---|
| Lead | Strongest | Decompose, brief, synthesize | Final report with citations |
| Worker A | Cheaper | Search change-management runbooks | ≤2k summary + doc ids |
| Worker B | Cheaper | Search emergency-access incidents | ≤2k summary + doc ids |
| Worker C | Cheaper | Search exception approvals | ≤2k summary + doc ids |

| Phase | What happens | Tokens / time sketch |
|---|---|---|
| Brief | Lead emits 3 worker tool calls with objectives, formats, "do not write final prose" | ~1 lead turn |
| Parallel | 3 workers search in clean windows | 3–5× single-agent tool volume, wall-clock ≈ slowest worker |
| Up | Summaries only as tool results to lead | ~6k total up, not 100k raw |
| Write | Lead alone writes the report | Serialized write — no style clash |

Anthropic-style economics: token usage drives coverage; multi-agent can approach **~15× chat** cost
and still win on research evals when breadth is the bottleneck (their reported **90.2%** gain vs
single-agent baseline, with token usage explaining ~**80%** of variance).

!!! warning "What omitted stages look like in production"

    - **Org-chart split** — planner/coder/reviewer all need the same context; handoffs drop decisions.
    - **No brief boundaries** — two workers both "cover access," third covers nothing.
    - **Raw transcripts upward** — lead context explodes; isolation benefit dies.
    - **Parallel report writers** — section tone and claims conflict; merge is manual archaeology.
    - **No distributed trace id** — cannot tell which brief produced a confident wrong claim.

## Common drill-downs

Questions that matter once you are past "we should use multi-agent because it sounds advanced."

**When do multiple agents beat one agent?**
When one of three bottlenecks is real: context — the task's working set exceeds one window and subtasks decompose cleanly (research across many sources); parallelism — independent subtasks with wall-clock pressure; specialization — domains distinct enough that focused prompts/toolsets measurably raise reliability. Absent one of these, a single agent with good tools wins on cost, latency, and coherence.

**Supervisor vs handoff — pick for a support bot.**
Handoff. Support is sequential — the user talks to one specialist at a time — so triage-then-transfer keeps one coherent conversation with no parallel coordination cost. Supervisor fits breadth-first work (research, analysis fan-out) where subtasks run concurrently and get synthesized.

**Steelman "Don't build multi-agents."**
Actions carry implicit decisions; parallel agents can't see each other's decisions; conflicting decisions compound into incoherent output. So share full context in a single-threaded agent, and use compaction — not fragmentation — when context runs out. It's strongest for write-heavy generative tasks; it bends for read-heavy parallel research, which is exactly the case Anthropic ships.

**Why did Anthropic's multi-agent researcher outperform a single agent by 90%?**
Mostly compute: token usage explained ~80% of variance — parallel subagents let the system spend 15x tokens exploring more sources within one wall-clock budget, each in a clean context. The lesson is not "multi-agent is smarter"; it's that for breadth-first search, parallel token spend converts to coverage — at 15x cost.

**How do agents pass information without blowing up tokens?**
Contract at the boundary: task brief down (objective, output schema, tools, scope limits), condensed summary up (1–2k tokens), artifacts (files, DB rows) referenced by id instead of inlined. Never forward raw transcripts by default; escalate to full-trace sharing only when conflicts prove the summaries lose too much.

**One coding agent or several in parallel?**
One, for the writing. Code accrues interdependent decisions (naming, structure, style), so parallel writers produce merge-conflict soup — Cognition's core case. Parallelize the *reads* around it: codebase exploration, doc lookup, test-log analysis as subagents feeding one implementer.

**A worker returns confidently wrong findings. What guards the system?**
Boundary validation: structured output schemas, require citations/evidence with claims, spot-check verifiable facts (a checker step or tool), and a supervisor prompted to weigh confidence rather than paste. Plus tracing so post-hoc you can find which brief and context produced the error.

**Same model everywhere, or mixed?**
Mixed, by role: strongest model for the supervisor (decomposition quality caps the whole run) and for final synthesis/writing; cheaper-faster models for high-volume workers. Anthropic's Opus-lead/Sonnet-workers split is the reference pattern — it attacks the 15x cost directly.

## Production concerns

- **Token multiplication:** ~15x chat cost means multi-agent only pays on high-value tasks. Cheaper models for workers, prompt caching on shared prefixes, and strict summarization contracts at boundaries are the standard mitigations. See [cost](../07-production/cost.md).
- **Latency:** parallel workers cut wall-clock for breadth-first work, but the supervisor waits for the slowest worker; a sequential multi-agent pipeline is strictly slower than one agent doing the same steps. Set per-worker timeouts and degrade gracefully on partial results. See [latency](../07-production/latency.md).
- **Coordination failure modes:** duplicated work (overlapping briefs), gaps (each worker assumed the other covered it), conflicting implicit decisions, and stale context (worker acts on state another worker changed mid-flight). All trace back to information boundaries — log every brief and every summary so you can see what each agent knew.
- **Error propagation across boundaries:** a worker's subtly wrong summary becomes ground truth in the supervisor's context, laundering the error past inspection. Validate worker outputs (schemas, citation checks, spot verification) before synthesis. See [agent reliability](agent-reliability.md).
- **Debugging is genuinely harder:** one task now spans N transcripts. Distributed tracing with a run id spanning supervisor and workers is non-negotiable; without it you cannot reconstruct which brief produced which mistake. See [observability](../07-production/observability.md).
- **Reliability engineering:** durable execution matters more — a 5-minute multi-agent run that dies at 90% is expensive to lose; checkpoint supervisor state so completed workers aren't re-run. Anthropic also runs async ("fire-and-forget with a mailbox") rather than blocking the lead on every worker. See [orchestration](orchestration.md) and [reliability](../07-production/reliability.md).

## Test yourself

??? question "Product asks for five agents named after org roles: Researcher, Analyst, Writer, Critic, Manager. What do you challenge first?"

    Whether the split matches *context boundaries* or an org chart. Writer/Critic/Manager usually
    need nearly the same artifacts; splitting them maximizes lossy handoffs. Prefer: parallel
    research workers with explicit non-overlapping briefs, one writer, optional single critic pass
    in-process. Ask which of context, parallelism, or specialization is the measured bottleneck —
    if none, keep one agent.

??? question "A multi-agent run costs 15× chat but only slightly beats a single agent on eval. What does that suggest?"

    You may be buying parallel token spend without a breadth bottleneck — or the single agent was
    under-tooled/under-budgeted. Anthropic found token usage explained ~80% of variance: multi-agent
    often wins by spending more compute. Try giving the single agent more tokens/tools/time before
    paying coordination overhead. Multi-agent should clear a high bar on high-value tasks.

??? question "Why is handoff usually better than supervisor for tier-1 employee support?"

    Support is sequential conversation with one user. Handoff keeps one coherent thread and swaps
    prompt/tools (triage → payroll). Supervisor fan-out invents parallel workers the user cannot
    talk to simultaneously and adds synthesis cost for little gain. Use supervisor when the *work*
    is breadth-first behind the scenes, not when the *UX* is a single dialogue.

??? question "Two code-writing subagents finish without errors but the PR is incoherent. Diagnose using the read/write rule."

    Writes were parallelized. Each agent made implicit decisions (types, naming, structure) invisible
    to the other. Fix: one implementer owns all writes; parallelize only reads (search, logs, docs).
    If you must split writes, force a shared architecture brief and continuous full-trace sharing —
    expensive, and still weaker than single-threaded writing.

??? question "How should information move across a supervisor boundary to avoid both token blowups and silent gaps?"

    Down: tight brief — objective, output schema, tools, explicit scope limits and non-goals. Up:
    condensed summary with citations/ids, not raw transcripts. Artifacts by reference. Log briefs
    and summaries for audit. Escalate to fuller traces only when conflict metrics show summaries
    lose decisions. Validate structured worker output before the lead treats it as fact.

## Go deeper

- [How we built our multi-agent research system — Anthropic](https://www.anthropic.com/engineering/built-multi-agent-research-system) — the canonical production writeup: 90.2% gain, 15x tokens, prompt-engineering the orchestrator.
- [Don't Build Multi-Agents — Cognition](https://cognition.com/blog/dont-build-multi-agents) — the counterargument: share full traces; actions carry implicit decisions.
- [How and when to build multi-agent systems — LangChain](https://www.langchain.com/blog/how-and-when-to-build-multi-agent-systems) — reconciles the two: parallelize reads, serialize writes; context engineering as the real problem.
- [When to use multi-agent systems — Claude blog](https://claude.com/blog/building-multi-agent-systems-when-and-how-to-use-them) — the three criteria (context, parallelism, specialization) and context-centric decomposition.
- [Building more effective AI agents — Anthropic](https://www.youtube.com/watch?v=uhJJgc-0iTQ) — Erik Schluntz (multi-agent research co-lead) on multi-agent patterns and what changed since the essay.

## Where this connects

- [Agents vs workflows](agents-vs-workflows.md) — apply the same "simplest thing that works" test
  before multiplying agents.
- [Orchestration](orchestration.md) — graph primitives (Send, Command, checkpoints) that implement
  supervisors and handoffs.
- [Harness vs orchestration](harness-vs-orchestration.md) — why adding agents multiplies per-turn
  weaknesses, and how to tell a sub-agent trick from real composition.
- [Agent reliability](agent-reliability.md) — coordination failures and error laundering across
  agent boundaries.
- [Tokens and context](../01-llm-fundamentals/tokens-and-context.md) — why clean windows, summaries,
  and compaction are the real multi-agent design problem.
