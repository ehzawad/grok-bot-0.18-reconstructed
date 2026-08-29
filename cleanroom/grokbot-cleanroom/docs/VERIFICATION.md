# Verification record

Verification date: 2026-08-28

## Environment

- Operating system: Linux container runtime used by ChatGPT
- Node.js: v22.16.0
- Browser: Chromium at `/usr/bin/chromium`
- Docker engine: not installed in the verification runtime
- Live xAI credential: intentionally not supplied

## Commands executed

```zsh
npm run doctor -- --mock
npm run check
npm run smoke
```

## Results

`npm run doctor -- --mock` passed all six checks:

- Node.js version
- configuration parsing and bind policy
- deterministic mock-provider configuration
- persistent data-directory write access
- Chromium discovery
- loopback-only HTTP exposure

`npm run check` performed syntax checking across 24 JavaScript files and executed 7 test files containing 18 tests. Final result:

```text
tests 18
pass 18
fail 0
```

The suite includes a real Chromium DevTools Protocol test that starts Chromium, creates a Bot page, captures a DOM snapshot, captures a PNG screenshot, closes the browser process tree, and removes the temporary profile.

`npm run smoke` executed a complete deterministic agent turn:

1. accepted a user request;
2. received a provider function call;
3. invoked `write_file` inside the Bot workspace;
4. returned a `function_call_output`;
5. received the final assistant message; and
6. verified the resulting `hello.txt` file.

## Tested behavior

- persistent state initialization and atomic writes;
- transaction serialization under concurrent mutation;
- xAI-style function-call loop semantics;
- local replay when `store=false`;
- exact-once pause/resume around approval-gated shell work;
- group-message fan-out without duplicate storage;
- routine cron parsing, time-zone matching, standard day-of-month/day-of-week semantics, and next-run calculation;
- lexical traversal and symlink-escape rejection;
- private IPv4/IPv6 rejection;
- secret removal from child-process environments;
- approval policy for shell and browser actions;
- HTTP API health, Bot creation, messages, and run status;
- shared Chromium startup, page allocation, snapshotting, and screenshot capture.

## Verification boundary

The Dockerfile and Compose configuration were statically reviewed, but the image was not built because this verification runtime does not contain a Docker engine. Native execution, the mock provider, the HTTP control plane, the agent loop, persistent storage, and real Chromium automation were executed directly.

A live xAI request was not sent because no user API key was provided. The provider client is tested through deterministic contract-compatible responses; final live-provider verification occurs after the operator adds `XAI_API_KEY` to `.env` and runs a normal Bot turn.
