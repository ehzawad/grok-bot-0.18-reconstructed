# Security model

## Intended deployment

Constellation is intended for one trusted user on a loopback-only machine or in the included Docker container with the host port bound to `127.0.0.1`. It is not a hardened multi-tenant SaaS control plane.

The safest default is:

```text
Browser -> 127.0.0.1:3210 -> Constellation container
```

Do not expose the service directly to the public internet.

## Secrets

`XAI_API_KEY` is read by the server process from `.env` or the environment. It is never included in public configuration responses or browser JavaScript. Logger redaction removes configured secret values, common token forms, bearer tokens, and fields whose names indicate credentials.

Protect the local file:

```zsh
chmod 600 .env
```

For a server deployment, use the platform's secret manager rather than baking `.env` into an image. Rotate a key immediately if it is committed, logged, pasted into chat, or exposed to a browser.

The persistent Chromium profile contains cookies, local storage, and possibly authenticated sessions. Treat `.grokbot/browser-profile/` as secret material.

## HTTP exposure

The default bind is `127.0.0.1`. A non-loopback bind is rejected unless one of these is true:

- `GROKBOT_ACCESS_TOKEN` is configured; or
- `GROKBOT_TRUST_LOCAL_PORT_FORWARD=true` is explicitly set for a container published only to host loopback.

With an access token, API calls require `Authorization: Bearer <token>`. The web UI can read a token from its query string and retain it in local storage so EventSource can reconnect. Query-string credentials may appear in local browser history; prefer a reverse proxy that injects authorization or use the service only on loopback.

Static responses set a restrictive content security policy, deny framing, suppress referrers, and disable MIME sniffing.

## Human approval boundary

The default policy pauses:

- all shell commands;
- all browser clicks;
- browser typing with form submission;
- routine writes to the shared workspace.

Approvals are one-shot records bound to one run, one tool call ID, and one argument object. Resolving an approval twice returns a conflict. A denial becomes a tool result, allowing the model to report the boundary rather than silently retrying around it.

An approval is not a sandbox. Read the full command or browser action before approving it.

## File boundary

File tools reject:

- absolute paths;
- NUL bytes;
- `..` traversal outside the workspace;
- existing symlinks whose real target escapes the workspace;
- creation beneath an ancestor symlink that escapes the workspace.

There is still a local time-of-check/time-of-use class of risk if another process can mutate workspace symlinks concurrently. Use a dedicated OS account or container for untrusted workloads.

## Shell boundary

The shell tool:

- requires approval by default;
- starts in a validated Bot or shared workspace;
- receives an environment stripped of likely keys, tokens, passwords, cookies, credentials, authentication, and session variables;
- has a configurable timeout capped at five minutes;
- has a bounded combined stdout/stderr capture.

Native shell execution is not confined to the workspace. An approved command can use absolute paths, access the network, and exercise every permission of the Constellation OS account. Docker is strongly recommended when model-generated commands will be used.

The included image runs as the unprivileged `node` user, allowing Chromium's normal sandbox to remain enabled. The container is still only one layer: for stronger production isolation, drop unnecessary Linux capabilities, use a read-only root filesystem where practical, apply seccomp/AppArmor, and isolate outbound networking.

## Network and SSRF controls

`fetch_url` accepts only HTTP and HTTPS, rejects embedded URL credentials, resolves DNS, and blocks loopback, private, carrier-grade NAT, link-local, documentation, benchmarking, multicast, and reserved ranges. Redirect targets are validated again.

Chromium HTTP(S) requests are intercepted before dispatch and passed through the same public-address validator. This covers top-level navigations, redirects, and ordinary HTTP(S) subresources seen by the CDP Fetch domain.

Residual risks remain:

- DNS can change between validation and the browser's own connection.
- Protocols or browser behavior not represented as intercepted HTTP(S) requests may need separate controls.
- A public page can proxy access to private data available to that public service.
- Browser extensions are disabled, but a malicious website can still exploit browser vulnerabilities.

For sensitive networks, put the browser in a network-isolated container or VM with explicit egress policy and no route to internal subnets.

## Shared-computer boundary

Bots have separate transcripts, memory records, workspaces, and pages, but the browser profile is shared. A login performed for one Bot is available to every Bot. The shared file directory is also visible to every Bot.

Do not create a second Bot and assume it is a security boundary. Use a separate Constellation data directory or separate container for a separate trust domain.

## Model and prompt-injection boundary

Web pages, files, and tool output are untrusted input. A page can contain instructions designed to manipulate the model. Constellation's system instructions tell Bots to protect secrets and respect approval boundaries, but prompt text is not a security control.

The reliable controls are least privilege, isolated credentials, approval gates, container/network isolation, and post-action verification. Do not place high-value credentials in the shared browser profile unless the use case justifies that risk.

## Provider data handling

`GROKBOT_STORE_RESPONSES=true` uses the provider's stateful Responses API. `false` keeps the model/tool chain locally and requests encrypted reasoning output, but it is not equivalent to an account-level Zero Data Retention agreement. Review current xAI API retention and security settings for the team owning the key.

## Audit records

`audit.jsonl` records operations, actors, Bot IDs, run IDs, tool names, parsed tool arguments, durations, and failures. That is useful for accountability, but tool arguments can themselves contain confidential content. Protect the audit file, define a retention period, and redact or rotate it when required.

## Production hardening checklist

1. Run one trust domain per container or VM.
2. Bind only to loopback or place the service behind authenticated TLS.
3. Use a secrets manager and rotate API keys.
4. Keep all approval defaults enabled.
5. Use a non-root container and deny unnecessary Linux capabilities.
6. Restrict outbound network access and block internal CIDRs at the network layer.
7. Back up and encrypt the data volume.
8. Set an audit-retention policy.
9. Patch Node.js and Chromium promptly.
10. Do not treat model instructions as authorization logic.
