# MCP

> The Model Context Protocol — a standard socket between models and the tools they call.

!!! info "Prerequisites"

    - [Tool Calling](../05-agents/tool-calling.md) — MCP is a transport and lifecycle *around*
      tool calling, not a replacement for it.
    - [Agent Foundations](../05-agents/agent-foundations.md) — the loop MCP servers plug into.

## Why this section exists

Before MCP, every (application × tool) pair was its own integration. Five agent apps that each
need Jira, GitHub, Postgres and Slack means twenty bespoke adapters, twenty auth stories, twenty
places to fix the same bug. It's the N×M problem, and the industry has solved it the same way
several times before — LSP for editors and language servers, ODBC for apps and databases.

MCP is that solution for models and tools: **write the tool server once, and any MCP-speaking
client can use it.** N×M becomes N+M.

!!! tip "Key insight"

    MCP does not make a model more capable. It makes *integration* cheaper and more uniform.
    If an interviewer asks "why not just define your functions in the API call?" — for a single
    app with three tools, that's the right answer. MCP earns its complexity when tools must be
    shared across applications, owned by different teams, or distributed to clients you don't
    control.

For interviews, MCP is currently high-signal: it's recent enough that most candidates only know
the acronym, so being able to describe the client/host/server split, the transports, and the
security model marks you as someone who reads primary sources.

## What's in here

| Page | The question it answers |
|---|---|
| [The MCP Protocol](mcp-protocol.md) | Host/client/server architecture, transports, tools vs resources vs prompts, connection lifecycle |
| [Building MCP Servers](building-mcp-servers.md) | Writing one, the auth and security model, and MCP vs plain function calling |

## Where this connects

- [Agents](../05-agents/index.md) — MCP servers are where an agent's tools come from.
- [Security](../07-production/security.md) — a third-party tool server is untrusted code inside
  your agent's decision loop; tool-description poisoning and confused-deputy issues live here.
- [Design: LLM Gateway](../10-system-design/design-llm-gateway.md) — governed tool access is the
  same governance problem as governed model access.
