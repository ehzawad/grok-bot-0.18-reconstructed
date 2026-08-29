# Architecture

## System objective

Constellation turns a model with function calling into a durable local team of named agents. The design separates five concerns: conversational identity, orchestration, tool execution, durable state, and human authorization.

## Component map

```text
public/
  index.html, app.js, styles.css
          |
          | HTTP JSON and EventSource
          v
src/server.mjs
  routing, auth, static UI, lifecycle
          |
          +------------------------+
          |                        |
          v                        v
src/runtime.mjs              src/store.mjs
  Bot queue                    atomic state.json
  agent loop                   append-only audit.jsonl
  approvals                    workspaces
  delegation
  routines
          |
          +------------------------+
          |                        |
          v                        v
src/xai-client.mjs           src/tools.mjs
  Responses API               files, shell, fetch
  retries                     browser, memory
  stateful/stateless          delegation, skills
                                   |
                                   v
                             src/browser.mjs
                               shared profile
                               per-Bot CDP page
                               request guard
```

## Bot model

A Bot is a durable record containing:

- stable identity and role instructions;
- status and unread count;
- a provider continuation ID when stateful responses are enabled;
- long-term key-value memory;
- timestamps and last error.

The transcript is stored separately as conversation records. Bot conversations are independent. Group conversations are also independent and mirror only the group-visible user and assistant messages.

## Concurrency model

`KeyedQueue` serializes runs by Bot ID. This prevents two turns from racing on one Bot's transcript, previous response ID, memory, or browser page. Different Bot IDs have independent queues and can run concurrently.

The JSON store has one transaction tail. Every transaction receives a structured clone, validates the resulting state, atomically replaces `state.json`, updates the in-memory snapshot, and then appends an audit record. This is deliberately simple and suitable for one Node process. It is not a distributed database protocol.

## Agent run state machine

```text
queued
  |
  v
running ------------------------------+
  |                                    |
  | no function calls                  | error
  v                                    v
completed                            failed

running
  |
  | one or more tool calls
  v
execute unguarded calls
  |
  +-- no approvals --> function_call_output --> running
  |
  +-- approval needed
          |
          v
    waiting_approval
          |
          +-- each call approved or denied exactly once
          v
      queued_resume
          |
          v
        running
```

The persisted pending batch contains provider response identity, local replay items, call IDs, parsed arguments, approval IDs, and completed results. Public API projections remove raw replay data and tool results from pending batches.

## Responses API loop

### Stateful mode

With `store=true`:

1. The first request contains the user message, instructions, tools, and a stable `prompt_cache_key`.
2. The model may emit zero or more `function_call` output items.
3. Constellation executes or pauses those calls.
4. It sends `function_call_output` items with `previous_response_id` equal to the prior response ID.
5. The loop ends when the model emits no function calls.

The Bot stores the latest response ID. If the provider reports that the continuation is unavailable, the runtime retries with bounded local transcript recovery.

### Local replay mode

With `store=false`:

1. The request asks the provider to include encrypted reasoning output.
2. Constellation keeps the complete response output items locally.
3. Function outputs are appended to that local sequence.
4. Every subsequent step sends the accumulated local sequence without a previous response ID.

This mode is restart-safe because state needed for a paused approval batch is persisted, but larger conversations produce larger requests.

## Tool boundary

The tool registry exports JSON Schema function definitions directly to the model. Local tool names are stable contracts.

File tools resolve against either:

```text
computer/bots/<bot-id>/
computer/shared/
```

The shell tool starts in a validated workspace directory, receives a credential-stripped environment, and is bounded by timeout and output caps. It is approval-gated by default but is not a kernel sandbox.

The browser manager owns one Chromium process and persistent profile. Every Bot ID maps to one CDP target. `browser_snapshot` annotates visible controls with stable selectors for later click and type calls. HTTP(S) requests are paused through the CDP Fetch domain and allowed only after public-address validation.

## Routine scheduler

A routine contains owner Bot ID, five-field cron expression, IANA time zone, instructions, enabled state, the last claimed minute key, and projected next runs.

The scheduler checks every fifteen seconds. Before starting work it atomically claims the `(routine, local-minute)` key. This prevents duplicate execution when multiple ticks observe the same matching minute. The implementation assumes one Constellation process; multiple replicas would require a shared transactional database and distributed lease.

## Persistence layout

```text
.grokbot/
  state.json
  audit.jsonl
  computer/
    shared/
    bots/<bot-id>/
  browser-profile/
```

`state.json` contains application records, not the xAI API key. `.env` remains outside the data directory by default. Browser cookies and local storage live in `browser-profile/` and must be treated as credentials.

## Failure behavior

- Provider 408, 409, 429, and 5xx errors are retried with bounded exponential backoff and jitter.
- Model requests have a configurable timeout.
- Tool failures are returned to the model as structured failed outputs rather than crashing the server.
- A run is bounded by `GROKBOT_MAX_AGENT_STEPS`.
- Invalid cron expressions fail closed.
- Static and API request bodies are size bounded.
- Server shutdown stops the scheduler, event clients, browser, and HTTP listener.

## Scaling boundary

The current implementation is a single-user, single-process control plane. For multi-user or horizontally scaled deployment, replace the JSON store with a transactional database, move runs to a durable queue, lease routines, isolate each user or Bot in a container/VM, use a secrets manager, and add object storage for artifacts. Those are architectural changes, not configuration toggles.
