# Local HTTP API

## Conventions

The default base URL is:

```text
http://127.0.0.1:3210
```

JSON requests use `Content-Type: application/json`. JSON responses are not cached. Errors use:

```json
{
  "error": "Human-readable message",
  "requestId": "req_..."
}
```

When `GROKBOT_ACCESS_TOKEN` is configured:

```http
Authorization: Bearer <token>
```

The maximum JSON body is 1 MiB. Message content is separately capped at 200,000 characters.

## Health and summary

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Process, public configuration, browser status, and state timestamp. |
| `GET` | `/api/summary` | UI bootstrap projection: Bots, groups, skills, routines, pending approvals, active/recent runs, tasks, and counts. |
| `GET` | `/api/events` | Server-sent event stream. |
| `GET` | `/api/audit?limit=200` | Most recent audit records; maximum 2,000. |

## Browser computer

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/computer/status?botId=<id>` | Browser process status and the selected Bot page metadata. |
| `GET` | `/api/computer/screenshot?botId=<id>&full_page=false` | PNG screenshot of one Bot page. Starts the browser/page lazily. |

## Bots

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/bots` | List Bots. |
| `POST` | `/api/bots` | Create a Bot. |
| `GET` | `/api/bots/:botId` | Get one Bot. |
| `PATCH` | `/api/bots/:botId` | Update profile fields. |
| `DELETE` | `/api/bots/:botId` | Delete profile and routines; workspace files are retained. |
| `GET` | `/api/bots/:botId/messages?limit=500` | Read the Bot transcript; maximum 2,000. |
| `POST` | `/api/bots/:botId/messages` | Queue one user turn; returns HTTP 202. |

Create example:

```json
{
  "name": "Analyst",
  "title": "Evidence review",
  "description": "Checks primary sources and writes concise findings.",
  "systemPrompt": "Never publish or send externally without approval."
}
```

Message example:

```json
{
  "content": "Research the issue, save a source-backed memo in shared/memo.md, and verify the file."
}
```

## Groups

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/groups` | List groups. |
| `POST` | `/api/groups` | Create a group with existing Bot IDs. |
| `PATCH` | `/api/groups/:groupId` | Rename or replace membership. |
| `DELETE` | `/api/groups/:groupId` | Delete the group, preserving Bot conversations. |
| `GET` | `/api/groups/:groupId/messages?limit=500` | Read group transcript. |
| `POST` | `/api/groups/:groupId/messages` | Route to all members or only mentioned Bots. |

Create example:

```json
{
  "name": "Launch team",
  "botIds": ["bot_...", "bot_..."]
}
```

A message containing `@Researcher` is routed only to the matching group member. Without mentions, every group member receives a turn.

## Skills

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/skills` | List skills. |
| `POST` | `/api/skills` | Create or upsert by case-insensitive name. |
| `DELETE` | `/api/skills/:skillId` | Delete one skill. |

Skill example:

```json
{
  "name": "Evidence-backed technical review",
  "description": "Review a technical claim using primary sources.",
  "instructions": "Identify each load-bearing claim, verify it, record uncertainty, and save the report.",
  "approvalPolicy": "Never change production or send external messages."
}
```

## Routines

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/routines` | List routines and projected next runs. |
| `POST` | `/api/routines` | Create a routine. |
| `PATCH` | `/api/routines/:routineId` | Update name, schedule, time zone, instructions, or enabled state. |
| `DELETE` | `/api/routines/:routineId` | Delete a routine. |
| `POST` | `/api/routines/:routineId/run` | Run immediately. |

Routine example:

```json
{
  "botId": "bot_...",
  "name": "Weekday research brief",
  "schedule": "0 8 * * 1-5",
  "timeZone": "Asia/Dhaka",
  "instructions": "Prepare the current brief and save it to shared/daily-brief.md. Do not send externally.",
  "enabled": true
}
```

## Approvals

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/approvals?status=pending` | List approvals, optionally filtered by status. |
| `POST` | `/api/approvals/:approvalId/decision` | Resolve once with `approve` or `deny`. |

Decision example:

```json
{
  "decision": "approve"
}
```

A second decision on the same record returns HTTP 409.

## Runs

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/runs?status=running` | List up to 500 runs, newest first. |
| `GET` | `/api/runs/:runId` | Read one public run projection. |

Pending replay payloads and raw tool results are removed from public run projections. Usage fields include input, output, cached, and total tokens plus cost ticks and converted USD when returned by the provider.

## Event types

The SSE stream can emit:

```text
bot.created
bot.updated
bot.deleted
group.created
group.updated
group.deleted
message.created
run.queued
run.started
run.step
run.completed
run.failed
run.waiting_approval
tool.completed
approval.requested
approval.resolved
routine.created
routine.updated
routine.deleted
routine.run.queued
routine.run.failed
skill.saved
skill.deleted
task.delegated
memory.updated
```

Each event has a JSON `data` payload and a monotonically increasing in-process event ID. Event delivery is best effort; clients must refresh authoritative state after reconnecting.
