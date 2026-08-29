# Constellation

Constellation is an independent, clean-room implementation of a persistent multi-agent computer: named AI teammates with durable conversations and memory, separate workspaces, a shared browser profile, group chats, delegation, approval-gated tools, reusable skills, and scheduled routines.

It is deliberately not named or packaged as Grok Bot. It contains no proprietary renderer, installer, compiled bundle, reverse-engineered source file, or copied private protocol. The implementation uses public product behavior as a requirements source and the public xAI Responses API as its model interface.

The default deployment needs one secret only:

```text
XAI_API_KEY
```

There are no runtime npm dependencies. A native installation needs Node.js 22 or newer and Chrome, Chromium, or Edge. The Docker deployment includes Node.js and Chromium, so after Docker itself is installed the API key is the only project-specific input.

## What is implemented

- Persistent named Bots with independent profiles, transcripts, long-term memory, run state, and per-Bot browser screens.
- Group chats with `@Bot Name` routing, visible multi-Bot handoffs, and direct Bot-to-Bot delegation.
- A user-scoped computer directory containing private Bot workspaces and a `shared/` handoff directory.
- One persistent Chromium profile shared by all Bots, with one DevTools-controlled page per Bot.
- File read, write, list, and literal search tools with traversal and symlink-escape checks.
- Approval-gated shell execution, bounded runtime, bounded output, and a subprocess environment stripped of credentials.
- SSRF-guarded public URL fetching and browser HTTP(S) request interception.
- Browser open, snapshot, click, type, back, and screenshot tools.
- xAI built-in web search by default and optional X search.
- Reusable skills and cron-compatible routines with IANA time zones, restart-safe schedule state, and duplicate-run suppression.
- Durable JSON state, append-only JSONL audit records, atomic writes, server-sent events, local usage accounting, and provider cost ticks.
- Stateful xAI Responses API continuation with `previous_response_id` and `prompt_cache_key`.
- A `store=false` path that keeps tool-loop state locally and replays encrypted reasoning output items instead of relying on server-side conversation storage.
- A dark three-pane web UI for Bots, groups, chat, computer preview, routines, skills, approvals, and runs.
- A deterministic mock provider and an automated test suite that does not consume model tokens.

## Five-minute Docker start

```zsh
unzip Constellation-cleanroom-1.0.0.zip
cd grokbot-cleanroom
cp .env.example .env
chmod 600 .env
${EDITOR:-vi} .env

docker compose up --build
```

Open:

```text
http://127.0.0.1:3210
```

The Compose port is bound to host loopback only. Data persists in the `constellation-data` Docker volume. Stop the service with:

```zsh
docker compose down
```

Remove the persistent volume only when you intentionally want to delete local state:

```zsh
docker compose down --volumes
```

## Native start

```zsh
cd grokbot-cleanroom
cp .env.example .env
chmod 600 .env
${EDITOR:-vi} .env

npm run doctor
npm run check
npm start
```

No `npm install` step is required. The project uses only Node.js built-ins at runtime and in tests.

For a credential-free readiness check and test-only run:

```zsh
npm run doctor -- --mock
GROKBOT_PROVIDER=mock GROKBOT_DATA_DIR=/tmp/constellation-demo npm start
```

## Architecture

```text
Browser UI
   |
   | HTTP JSON + server-sent events
   v
Local control plane
   |
   +-- Bot profiles, transcripts, memory, groups
   +-- approval queue and durable run state
   +-- skills and cron scheduler
   +-- JSON state + JSONL audit log
   |
   +---------------------> xAI Responses API
   |                         |
   |                         +-- grok-4.6
   |                         +-- function calling
   |                         +-- web search / X search
   |
   +-- tool registry
        |
        +-- per-Bot files
        +-- shared files
        +-- approval-gated shell
        +-- SSRF-guarded fetch
        +-- persistent shared Chromium profile
        +-- memory, delegation, skill creation
```

The runtime serializes turns per Bot while allowing different Bots to run concurrently. The provider may emit several function calls in one response; Constellation processes that batch deterministically and persists it before any human-approval pause. Approval or denial produces one corresponding `function_call_output`, and the run resumes once; repeated decisions are rejected.

See `docs/ARCHITECTURE.md` for the state machine, storage model, and component boundaries. The executed verification record is in `docs/VERIFICATION.md`.

## Default Bots

A new data directory starts with:

- Coordinator: owns decomposition, handoffs, and final verification.
- Researcher: finds and synthesizes evidence.
- Engineer: implements, tests, and verifies technical work.
- Delivery team: a group containing all three Bots.

They are ordinary records in `state.json`. Rename, edit, add, or delete them from the UI.

## Workspaces

Each Bot receives:

```text
.grokbot/computer/bots/<bot-id>/
```

Files intended for handoff live in:

```text
.grokbot/computer/shared/
```

Inside a tool call, `notes.md` addresses the active Bot's private workspace and `shared/brief.md` addresses the shared workspace.

The file tools reject absolute paths, lexical traversal, and symlink escapes. Native shell commands are not an OS sandbox: after approval, the process has the permissions of the account running Constellation. Use Docker for a stronger boundary.

## Browser computer

Constellation starts Chrome, Chromium, or Edge lazily. It maintains one persistent browser profile for the account and one page per Bot. Browser login state is therefore shared across Bots by design; separate Bots are not credential-isolation boundaries.

The browser tool chain is:

```text
browser_open
browser_snapshot
browser_click
browser_type
browser_back
browser_screenshot
```

`browser_snapshot` returns visible page text and stable selectors such as `[data-constellation-id="12"]`. Browser clicks and form submissions require approval by default. Every intercepted HTTP(S) request is checked against the public-address policy before Chromium is allowed to continue it.

The browser layer is DOM/CDP automation, not unrestricted visual control of an entire desktop. Sites may block automation, require CAPTCHA or passkey completion, or expose controls that do not behave like standard DOM elements.

## Skills and routines

A skill is reusable written procedure. A routine assigns instructions to one Bot and a five-field cron expression:

```text
minute hour day-of-month month day-of-week
```

Example, weekdays at 08:00 in Dhaka:

```text
0 8 * * 1-5
```

Set the routine time zone to:

```text
Asia/Dhaka
```

Routines execute only while the Node process or Docker container is running. Docker with `restart: unless-stopped` is the simplest always-on local deployment.

## Approval model

The safe defaults require approval for:

- every shell command;
- every browser click;
- browser typing that submits a form;
- unattended routine writes to `shared/`.

The approval card shows the tool name and proposed arguments. An approval is one-shot; there is no broad “always allow everything” rule in this implementation.

These defaults can be changed through environment variables, but disabling them widens the trust boundary considerably. See `docs/SECURITY.md` first.

## xAI Responses behavior

The default configuration is:

```text
GROKBOT_MODEL=grok-4.6
GROKBOT_STORE_RESPONSES=true
GROKBOT_REASONING_EFFORT=high
GROKBOT_ENABLE_WEB_SEARCH=true
```

With server storage enabled, Constellation sends only the new input/tool outputs and continues with `previous_response_id`. If provider continuation state is unavailable, it falls back to a bounded replay of the local transcript.

With `GROKBOT_STORE_RESPONSES=false`, Constellation does not use a persisted previous response ID. It requests encrypted reasoning content and replays the local response items and tool outputs on every step. This reduces reliance on stateful response storage but increases request size and does not by itself opt an account into xAI Zero Data Retention.

Usage is accumulated per run. If the API returns `cost_in_usd_ticks`, Constellation converts it using:

```text
1 USD = 10,000,000,000 ticks
```

## Configuration

Only `XAI_API_KEY` is required for a normal xAI run.

| Variable | Default | Meaning |
| --- | --- | --- |
| `XAI_API_KEY` | empty | Server-side xAI API credential. |
| `GROKBOT_PROVIDER` | `xai` | `xai` or deterministic `mock`. |
| `GROKBOT_MODEL` | `grok-4.6` | xAI model identifier. |
| `GROKBOT_BASE_URL` | `https://api.x.ai/v1` | Responses API base URL. |
| `GROKBOT_HOST` | `127.0.0.1` | HTTP bind address. |
| `GROKBOT_PORT` | `3210` | HTTP port; `0` selects an ephemeral port. |
| `GROKBOT_ACCESS_TOKEN` | empty | Required bearer token for a non-loopback bind. |
| `GROKBOT_DATA_DIR` | `.grokbot` | State, audit, workspaces, and browser profile. |
| `GROKBOT_TIME_ZONE` | system zone | Default IANA routine time zone. |
| `GROKBOT_STORE_RESPONSES` | `true` | Use xAI server-side response continuation. |
| `GROKBOT_REASONING_EFFORT` | `high` | Model reasoning effort. |
| `GROKBOT_MAX_AGENT_STEPS` | `24` | Maximum model calls in one run. |
| `GROKBOT_REQUEST_TIMEOUT_MS` | `360000` | Per-provider-request timeout. |
| `GROKBOT_REQUIRE_SHELL_APPROVAL` | `true` | Approval before shell execution. |
| `GROKBOT_ALLOW_NETWORK_FETCH` | `true` | Enable the guarded `fetch_url` tool. |
| `GROKBOT_ENABLE_WEB_SEARCH` | `true` | Add xAI's built-in web-search tool. |
| `GROKBOT_ENABLE_X_SEARCH` | `false` | Add xAI's built-in X-search tool. |
| `GROKBOT_BROWSER_ENABLED` | `true` | Enable browser tools. |
| `GROKBOT_BROWSER_PATH` | auto-detect | Explicit Chrome, Chromium, or Edge executable. |
| `GROKBOT_BROWSER_HEADLESS` | `true` | Run the browser without a visible window. |
| `GROKBOT_REQUIRE_BROWSER_CLICK_APPROVAL` | `true` | Approval before browser clicks. |
| `GROKBOT_REQUIRE_BROWSER_SUBMIT_APPROVAL` | `true` | Approval before form submission. |
| `GROKBOT_MAX_TOOL_OUTPUT_BYTES` | `200000` | Maximum retained tool output. |

`GROKBOT_TRUST_LOCAL_PORT_FORWARD=true` is reserved for the included container image, whose service binds `0.0.0.0` inside the container but is published only to `127.0.0.1` on the host. Do not use it for an ordinary public bind.

## HTTP API

The UI is a client of the same local API available to scripts. Examples:

```zsh
curl -s http://127.0.0.1:3210/api/health | jq
curl -s http://127.0.0.1:3210/api/bots | jq
curl -s -X POST http://127.0.0.1:3210/api/bots \
  -H 'content-type: application/json' \
  -d '{"name":"Analyst","title":"Evidence review"}' | jq
```

For a protected bind, add:

```zsh
-H "authorization: Bearer $GROKBOT_ACCESS_TOKEN"
```

The complete route contract is in `docs/API.md`.

## Verification

Run the full deterministic gate:

```zsh
npm run check
```

It syntax-checks every JavaScript module and runs all tests. The suite covers:

- actual Chromium startup, Bot page creation, DOM snapshot, and PNG capture;
- cron parsing, time zones, and next-run calculation;
- function-calling loops and `store=false` local replay;
- approval pause/resume idempotency;
- group routing;
- path traversal and symlink escape rejection;
- private-address rejection and subprocess secret stripping;
- HTTP API integration;
- atomic persistence and serialized concurrent transactions.

Run the bounded end-to-end mock smoke test with:

```zsh
GROKBOT_PROVIDER=mock GROKBOT_DATA_DIR="$(mktemp -d)" npm run smoke
```

## What this does not claim

Constellation is a functional clean-room product, not exact Grok Bot parity.

It does not reproduce the official proprietary UI, service control plane, account system, managed cloud VM, mobile synchronization, push notifications, teach-by-demonstration recorder, connector marketplace, or exact internal protocols. It does not contain the original source code. It currently has no general MCP server-management UI, no OAuth connector vault, no multi-user authorization model, and no arbitrary whole-desktop vision/mouse controller.

A local process also cannot keep working after the host is powered off. To run routines while a laptop is closed, place the Docker deployment on an always-on server or VM.

## Integrating with `ehzawad/grok-bot-0.18-reconstructed`

The cleanest integration is additive rather than mixing provenance boundaries:

```zsh
git clone https://github.com/ehzawad/grok-bot-0.18-reconstructed.git
cd grok-bot-0.18-reconstructed
mkdir -p cleanroom
unzip ../Constellation-cleanroom-1.0.0.zip -d cleanroom
```

The release also includes `grokbot-cleanroom.patch`, which adds the project under `cleanroom/grokbot-cleanroom/` without modifying the reconstruction's existing source or retained renderer.

## Provenance and licensing

Constellation is Apache-2.0 licensed. Its clean-room boundary and the public-source audit are documented in:

- `NOTICE.md`
- `docs/RESEARCH-AUDIT.md`
- `docs/SECURITY.md`

The repository `grok-bot-0.18-reconstructed` is useful evidence and engineering work, but its own documentation states that it is unofficial, that it is not the original monorepo, and that packaged output retains a checksum-pinned shipped renderer. This project therefore does not copy or build on those retained proprietary artifacts.
