# Public-source audit and clean-room rationale

Audit date: 2026-08-28

## Question examined

The audit asked three separate questions:

1. Is `ehzawad/grok-bot-0.18-reconstructed` original Grok Bot source code?
2. Is there a verifiable public leak of the original proprietary source?
3. Which public projects implement similar product ideas without depending on that source?

## Method

The review used public GitHub repository metadata and files, public SpaceXAI/xAI product and API documentation, and public project READMEs. It did not use private repositories, stolen credentials, unauthorized archives, malware, or data obtained by bypassing access controls.

A repository was not classified as an original-source leak merely because it recreated names, APIs, UI strings, or behavior. A credible leak determination would require provenance tying files to the original private development repository, not just reverse engineering of a shipped binary.

## Finding 1: the supplied repository is an unofficial reconstruction

The user's repository is a fork of:

```text
https://github.com/b-nnett/grok-bot-0.18-reconstructed
```

At the inspected revision, the fork and its parent pointed to the same commit:

```text
a9f633e09d49a85829b8236331b9e21f7e612634
```

The project README describes it as an unofficial, source-oriented reconstruction and explicitly says it is not the original monorepo. It reconstructs runtime boundaries in readable TypeScript, but its packaged application remains hybrid: it uses the public 0.18.0 application as a checksum-pinned build input and retains the shipped minified renderer as the UI baseline.

Its `PROVENANCE.md` further says that no upstream source-code license is implied, that the authored frontend source and source maps were absent, and that an independent rights review is necessary before redistribution.

Conclusion: it is substantial reverse-engineering/reconstruction work, but it is not verified original source and it is not a clean-room replacement for every component.

## Finding 2: no verifiable original-source leak was found

The public search found forks, mirrors, commentary, and reconstructions, but no repository with a persuasive provenance chain establishing that it contains the original private SpaceXAI/Anysphere Grok Bot source tree.

This is deliberately a limited conclusion: “not found and not verified” is not proof that no unauthorized copy exists anywhere. It means there was no public artifact I could responsibly label as genuine original source after checking the available evidence.

The supplied reconstruction should therefore not be described as “leaked source.” Its own documentation rejects that description.

## Finding 3: close open-source implementations exist

### Rakazo

```text
https://github.com/elie222/rakazo
```

Rakazo explicitly describes itself as an open-source Grok Bot alternative. Each Bot has a thread, computer, memory, routines, and history; Bots can create peer Bots or short-lived subagents. It supports web, desktop, and mobile clients, Docker or E2B sandboxes, Postgres, a worker queue, and external integrations. It is the closest public feature-level analogue found in this audit.

### Korgo Bot

```text
https://github.com/nickvasilescu/korgo-bot
```

Korgo provides persistent Bots, group chats, shared cloud computer use, memory, skills, routines, provider choice, and connected applications. Its cloud path uses Orgo and Tailscale, so it is not a one-key self-contained deployment.

### Memoh

```text
https://github.com/memohai/Memoh
```

Memoh is a broader self-hosted multi-agent platform. It gives agents isolated computers/desktops/networks, memory, browser and computer use, MCP, plugins, scheduled tasks, and multiple messaging channels. Its isolation model is per agent rather than Grok Bot's shared user computer.

### Guaca

```text
https://github.com/madebywelch/guaca
```

Guaca implements persistent agent groups, per-agent notes, routines, usage accounting, and local storage. It is useful as a compact reference for durable agent state and scheduling.

### Agent-bus and AgentBus

```text
https://github.com/MustaphaSteph/agent-bus
https://github.com/jahwag/agentbus
```

These projects are not full Grok Bot alternatives. They are useful components for durable agent-to-agent communication, MCP integration, message acknowledgment, and restart-safe delivery.

## Why Constellation is separate

There were two viable engineering paths:

1. Continue modifying the hybrid reconstruction, inheriting its pinned proprietary renderer/build-input boundary and macOS-specific packaging.
2. Build a separate product from public behavior and public API contracts.

Constellation uses the second path. It avoids copying the shipped renderer, installer, original assets, reverse-engineered source files, and private protocol names. The UI, state model, API, agent loop, scheduler, browser controller, and security controls were written independently.

## Product behavior used as requirements

The public Grok Bot documentation describes these product-level behaviors:

- persistent named Bots;
- a persistent computer with browser, filesystem, and terminal;
- durable memory and preferences;
- several Bots working in parallel;
- Bot-to-Bot handoff and group chats;
- shared files and browser sessions;
- skills and scheduled routines;
- human approval for consequential actions.

Those behaviors are ideas and requirements, not copied code. Constellation implements them with a different codebase and narrower local-first architecture.

## Deliberate non-parity

Constellation does not claim to reproduce:

- the official proprietary renderer or visual design;
- Cursor/SpaceXAI authentication or account infrastructure;
- the managed cloud VM service;
- internal RPC, telemetry, deployment, or updater protocols;
- mobile synchronization and push notifications;
- the exact connector system or teach-by-demonstration implementation.

## Redistribution note

The clean-room code in this package is Apache-2.0 licensed. That license does not grant rights to third-party names, trademarks, APIs, data, websites, or accounts. The separate reconstructed repository has its own provenance and rights questions; keeping the two trees separate makes that boundary auditable.
