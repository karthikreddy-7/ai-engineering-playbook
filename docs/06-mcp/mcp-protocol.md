# The MCP Protocol

> Client/host/server architecture, transports, tools vs resources vs prompts, lifecycle.

## The interview answer

The Model Context Protocol (MCP) is an open standard, released by Anthropic in November 2024, that
standardizes how LLM applications connect to external tools and data. The problem it solves is the
integration matrix: N AI applications each needing custom connectors to M tools means N×M bespoke
integrations. With a shared protocol, each app implements MCP once and each tool exposes MCP once —
N+M implementations, and any client can talk to any server. It's the same move USB-C or the Language
Server Protocol made for their domains.

Architecturally there are three roles, and the host/client distinction is the one candidates get
wrong. The **host** is the LLM application itself (Claude Desktop, an IDE, your agent product): it
owns the conversation, the model, consent UI, and security policy. The host spawns one **client**
per server connection — a protocol adapter object living inside the host process that maintains a
1:1 stateful session with one **server**. The server is a separate process (local or remote) that
exposes capabilities. So a host with three integrations runs three clients talking to three servers.
This isolation is deliberate: servers never see the whole conversation and can't see into each
other; the host aggregates context and enforces boundaries.

Servers expose three primitives, distinguished by who controls invocation: **tools** are
model-controlled (the LLM decides to call them — executable actions with JSON Schema inputs),
**resources** are application-controlled (the host decides which documents/data to inject as
context), and **prompts** are user-controlled (templates a user explicitly picks, like slash
commands). Clients expose primitives back to servers too — **sampling** (server asks the host's LLM
to complete something, so servers don't need their own API keys), **roots** (filesystem scope), and
**elicitation** (server requests structured input from the user mid-operation).

Messages are JSON-RPC 2.0 over one of two standard transports: **stdio** for local subprocess
servers, and **Streamable HTTP** for remote ones. A session starts with an `initialize` handshake
that negotiates protocol version and capabilities, so both sides know exactly which optional
features are on the table.

## How it actually works

**Wire format.** Everything is JSON-RPC 2.0, UTF-8: requests (have `id`, expect a response),
responses (`result` or `error` with matching `id`), and notifications (no `id`, no reply). Methods
are namespaced: `initialize`, `tools/list`, `tools/call`, `resources/read`, `prompts/get`,
`notifications/initialized`, `notifications/tools/list_changed`. A tool call:

```json
{"jsonrpc": "2.0", "id": 2, "method": "tools/call",
 "params": {"name": "get_weather", "arguments": {"city": "Hyderabad"}}}
```

The result carries a `content` array (text/image/resource blocks), optional `structuredContent`
matching the tool's declared `outputSchema`, and `isError` — tool execution failures are in-band
results (so the model can read the error and self-correct), while protocol failures (unknown method,
invalid params) are JSON-RPC errors with codes like `-32601`/`-32602`.

**Lifecycle.** Three phases. (1) *Initialization*: client sends `initialize` with
`protocolVersion` (a date string, e.g. `"2025-11-25"`), its `capabilities`, and `clientInfo`; server
replies with the agreed version, its own capabilities, `serverInfo`, and optional `instructions`;
client then fires the `notifications/initialized` notification. Version negotiation: client sends
its latest supported version; if the server supports it, it echoes it back, otherwise it proposes
its own latest, and the client disconnects if incompatible. (2) *Operation*: both sides may only use
negotiated capabilities — e.g. a server that didn't declare `tools.listChanged` must not emit that
notification; a server can only request sampling if the client declared it. (3) *Shutdown*: no
protocol message — stdio closes stdin then escalates SIGTERM→SIGKILL; HTTP just closes connections.

**Capability negotiation** is what lets the protocol evolve without breaking: servers declare
`tools`, `resources` (with `subscribe`, `listChanged` sub-flags), `prompts`, `logging`,
`completions`; clients declare `sampling`, `roots`, `elicitation`. Features are additive and opt-in.

**stdio transport.** Client launches the server as a subprocess. Newline-delimited JSON-RPC on
stdin/stdout — messages must not contain embedded newlines, and the server must write *nothing*
non-protocol to stdout (a stray `print()` corrupts the stream — the classic first bug). Logging
goes to stderr.

**Streamable HTTP transport.** One endpoint (e.g. `/mcp`) handling POST and GET. Every
client→server message is a POST; the server answers with either a single `application/json` response
or upgrades to a `text/event-stream` SSE stream, on which it can push progress notifications and
server→client requests before the final response. A client may also GET to open a standing SSE
stream for unsolicited server messages. Sessions are optional: the server may return an
`MCP-Session-Id` header at initialize, which the client echoes on every request; the client must
also send `MCP-Protocol-Version` on every request post-negotiation. Streams are resumable — SSE
event IDs act as per-stream cursors, and a client reconnects with `Last-Event-ID` to get missed
messages replayed.

**Transport history (interviewers probe this).** 2024-11-05 shipped "HTTP+SSE": two endpoints, a
mandatory long-lived SSE connection, no resumability — painful behind load balancers and
serverless. 2025-03-26 replaced it with Streamable HTTP: one endpoint, plain request/response when
streaming isn't needed, optional sessions, resumable streams. HTTP+SSE is deprecated but detectable
for backwards compatibility (new clients POST `initialize` first; on 4xx they fall back to GET
expecting the old `endpoint` event). Spec revisions since: 2025-06-18 (OAuth resource-server model,
structured tool output, elicitation), 2025-11-25 (current stable: OpenID Connect discovery, URL
elicitation, experimental tasks for durable long-running requests). A 2026-07-28 release is landing
now whose headline is a **stateless core**: the initialize handshake and session header move into
per-request `_meta`, so any server instance behind a round-robin load balancer can serve any request
— fixing the sticky-session scaling pain of stateful Streamable HTTP.

## Production concerns

- **Stateful sessions don't horizontally scale by default.** `Mcp-Session-Id` pins logical state to
  a server instance; behind a load balancer you need sticky routing or a shared session store
  (Redis) — this operational pain is exactly what the 2026 stateless revision removes. Until then:
  keep remote servers stateless where possible and treat sessions as optional.
- **Session security.** Session IDs must be cryptographically random and are *not* authentication —
  the spec forbids using sessions for auth. Predictable IDs enable hijacking: an attacker who
  guesses one can inject events that reach the victim's client via resumable streams.
- **DNS rebinding.** HTTP servers must validate `Origin` (403 on mismatch) and bind localhost
  servers to 127.0.0.1, not 0.0.0.0 — otherwise a malicious webpage can drive a local MCP server.
- **Context-window cost.** Every connected server's tool definitions are serialized into the model
  prompt. Tens of servers × dozens of tools bloats tokens and measurably degrades tool-selection
  accuracy; production hosts filter, namespace, or dynamically load toolsets rather than mounting
  everything.
- **Latency.** stdio is in-machine and effectively free; remote HTTP adds a network round trip per
  tool call inside an agent loop that already pays model latency per step. Long operations should
  stream progress notifications (which can reset client timeouts) — clients must enforce a hard
  timeout ceiling regardless and cancel via `notifications/cancelled`.
- **Version skew.** Clients and servers in the wild span 2024-11-05 through 2025-11-25.
  Date-based versioning plus capability flags make this survivable, but you must handle a server
  that negotiates down, and HTTP servers assume `2025-03-26` when no version header arrives.
- **Trust boundary.** Every server you mount is code with real permissions. Tool descriptions enter
  the prompt, so a malicious server can attempt prompt injection through them; hosts mitigate with
  consent-per-tool-call UI, allowlists, and sandboxing local servers (full treatment in
  [building-mcp-servers.md](building-mcp-servers.md)).

## Questions they ask

**Q: What problem does MCP solve that function calling doesn't?**
Function calling defines how a model *requests* a call within one API; the app author still writes
every integration. MCP standardizes the boundary between app and tool provider: N×M custom
integrations become N+M protocol implementations, tools are discoverable at runtime
(`tools/list`), and one server works across Claude Desktop, IDEs, and your own agent unchanged.

**Q: Host vs client vs server?**
Host = the LLM application; owns the model, conversation, consent, and policy. Client = a
per-connection protocol object inside the host, 1:1 with one server. Server = the external process
exposing tools/resources/prompts. One host, many clients, each to one server; servers are isolated
from each other and from the conversation.

**Q: Tools vs resources vs prompts — why three primitives?**
Different invocation authority. Tools: model-controlled, executable, side-effecting. Resources:
application-controlled context data addressed by URI, read not executed. Prompts: user-controlled
templates explicitly invoked. Collapsing them into "just tools" loses the consent model — a host
can auto-inject resources but require human approval for tool calls.

**Q: What is sampling and why does it exist?**
A server→client request (`sampling/createMessage`) asking the host's LLM to generate a completion.
The server gets intelligence without embedding an API key or model dependency; the host keeps
control (model choice, human-in-the-loop review, billing). Inverts the usual direction — proof that
MCP is bidirectional, not client-server RPC.

**Q: Walk me through what happens on the wire when a session starts.**
`initialize` request (protocolVersion, capabilities, clientInfo) → server response (negotiated
version, its capabilities, serverInfo) → `notifications/initialized` from client. Only pings are
allowed before the response; then normal operation typically opens with `tools/list`. On HTTP the
initialize response may also set `MCP-Session-Id`, echoed on all later requests along with
`MCP-Protocol-Version`.

**Q: Why did Streamable HTTP replace HTTP+SSE?**
Old transport forced a permanently open SSE connection on a second endpoint: no resumability, poor
fit for serverless and load-balanced deployments, connection overhead even for simple
request/response servers. Streamable HTTP uses one endpoint, streams only when needed, adds
optional sessions and `Last-Event-ID` resumption. The 2026 revision goes further — fully stateless
requests so plain round-robin scaling works.

**Q: A request is a JSON-RPC notification vs request — what's the difference and where does it matter?**
Requests carry an `id` and demand a response; notifications don't and can't be replied to.
`initialized`, `cancelled`, progress, and `list_changed` are notifications. Over Streamable HTTP the
distinction is visible: notifications POST → 202 Accepted, requests POST → JSON body or SSE stream.

**Q: How does a client learn a server's tools changed at runtime?**
Server declares `tools.listChanged` capability, emits `notifications/tools/list_changed`, client
re-fetches `tools/list`. Same pattern for prompts and resources; resources additionally support
per-URI `subscribe`/`notifications/resources/updated`.

**Q: How do MCP errors reach the model?**
Two layers. Protocol errors (JSON-RPC `error`: bad method/params) target the client — the model
never sees them. Tool *execution* errors return a normal result with `isError: true` and the error
text in `content`, deliberately, so the model can read the failure and retry with corrected
arguments.

## Go deeper

- [MCP Specification (2025-11-25)](https://modelcontextprotocol.io/specification/2025-11-25) — the authoritative spec; start with
  [Architecture](https://modelcontextprotocol.io/specification/2025-11-25/architecture),
  [Lifecycle](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle), and
  [Transports](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)
- [Spec changelog](https://modelcontextprotocol.io/specification/2025-11-25/changelog) — what changed per revision; useful for the version-history question
- [The 2026-07-28 release candidate](https://blog.modelcontextprotocol.io/posts/2026-07-28-release-candidate/) — the stateless-core redesign, extensions framework, tasks
- [Anthropic's MCP announcement](https://www.anthropic.com/news/model-context-protocol) — the original framing of the N×M problem (Nov 2024)
- [MCP Python SDK](https://github.com/modelcontextprotocol/python-sdk) — official SDK; reading its transport code is the fastest way to internalize the wire protocol
- [Building Agents with Model Context Protocol — Full Workshop with Mahesh Murag of Anthropic — AI Engineer](https://www.youtube.com/watch?v=kQmXtrmQ5Zg) — the canonical deep walkthrough by MCP's co-creator team
- [Model Context Protocol (MCP), clearly explained (why it matters) — Greg Isenberg](https://www.youtube.com/watch?v=7j_NE6Pjv-E) — widely-shared conceptual explainer of the why
