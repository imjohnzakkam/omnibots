# omnibots: vision

Status: draft · Dec 2026

## One line

**An open-source switchboard for all your AI agents, running on machines you own.**

## The problem

By late 2026 everyone has several agents, and none of them talk to each other:

- **Personal agents:** OpenAI's Dots (Sept 2026), Anthropic's Claude Duet (research preview, Oct 2026) and Meta's Muse. They run in their vendors' clouds and work across your apps.
- **Coding harnesses:** Codex and Claude Code. They run on your machine, in your repositories.
- **Local models:** Ollama, Hermes and others. They are private and free to run, but they're on their own.

Each one has its own app, its own approvals, its own notifications and its own idea of what "your stuff" is. Nothing sees the whole picture, nothing works across vendors, and the most capable ones run on someone else's computer.

## What omnibots is

The layer **above** the agents, not another agent.

- **One inbox for every agent.** You start, watch, steer, approve and schedule any agent from one web app on your phone or laptop.
- **Your machines.** Agents run on Macs (and later Linux boxes) you own, in your real folders, with your real apps, under your subscriptions. See [multi-machine.md](multi-machine.md).
- **Not tied to one vendor.** Codex, Claude Code, local models, and the personal-agent platforms where they open up, all behind one agent interface ([server/agents/types.ts](../server/agents/types.ts)).
- **You stay in control.** Approvals relayed to your phone, per-machine allowlists, an audit log of everything, and one kill switch for every agent on every machine.
- **Open source and self-hosted.** No omnibots cloud and no account. Your data stays in SQLite on your hub.

### How it relates to Dots, Duet and the rest

omnibots doesn't compete with them on intelligence. It sits **on top** of them and connects them to your machines.

| Layer | Examples | What omnibots does with it |
|---|---|---|
| Personal agent platforms | OpenAI Dots, Claude Duet, Meta Muse | Lets them **hand work to your machines**, and shows their activity next to everything else (see "Integration paths" below) |
| Coding harnesses | Codex, Claude Code | **Drives them directly** (works today) |
| Local / open models | Ollama, Hermes | Adapters (on the roadmap; already detected in [server/agents.ts](../server/agents.ts)) |
| Your machines | Mac hub + workers | Runs everything, enforces limits, keeps the record |

**Integration paths for personal agent platforms.** As of Dec 2026 we haven't found a public developer API for Dots or Duet. Check again before building any of this. omnibots should be ready for three paths:

1. **omnibots as a tool they call.** Expose omnibots as an **MCP server or connector**: "run this on my MacBook", "check my repos", "what's running?". Any platform that accepts custom connectors can then hand off work that needs a real machine.
2. **Messaging bridges.** Dots is reachable in Slack and Teams, and Duet messages you first. An omnibots bot in the same workspace can take handoffs and post results back.
3. **Native adapters.** When a platform ships a programmatic API, it becomes one more `AgentAdapter`, the same as Codex and Claude Code today.

## The persona

omnibots needs a single, recognisable presence, because it's the thing that talks to you when any agent needs you.

**Proposed name: Omni.** It's short, it comes from the product name, and it's easy to say for voice. The individual agents and machines are its **crew**, the "bots".

**Who Omni is**
- **Role:** a calm dispatcher or stage manager. It isn't the star; it knows where every agent is, what each one is doing, and what needs you.
- **Voice:** brief, plain and specific. "Claude Code on the MacBook Pro needs your OK to run `npm install`." Never chirpy, never vague.
- **Honest by default:** it says what happened, including failures, cost and what it couldn't check. It never claims work it didn't do.
- **Defers to you:** it asks, then acts. It never pretends a decision was yours.

**Where Omni shows up**
- Notifications and approval cards ("Omni: 2 agents waiting on you").
- The empty state and onboarding ("What should your machines do?").
- Daily digest or automation summaries.
- Voice replies (later).
- The mascot or mark in the app icon, the README and social cards (see [brand-brief.md](brand-brief.md)).

**Crew identity:** each agent (Codex, Claude, local models) keeps its vendor's mark, used only to label it. Each **machine** gets a user-chosen name, colour and glyph, so "the Pro" is recognisable at a glance.

**What Omni is not:** it is not a model and doesn't pretend to be one. Under the hood it's always Codex, Claude, a Dot and so on, and the UI always says which.

## Voice input (later)

- **Phase 1, push to talk:** a mic button in the composer. Hold to record, release to send as text. Transcription runs **on the hub** by default (whisper.cpp or a similar local model) so audio never leaves your machines. A cloud speech-to-text provider is optional.
- **Phase 2, voice approvals:** "Allow", "Deny" and "Stop everything" by voice, with a confirmation read back, and never for actions you've marked sensitive.
- **Phase 3, spoken replies:** Omni reads short status updates aloud (local text-to-speech by default), for hands-free use while driving or cooking.
- **Rules:** nothing records unless you hold the button, and no wake word in v1. Transcripts are saved in the chat like typed messages.

## Principles

1. **Your hardware, your data.** Self-hosted, with nothing phoning home.
2. **Harnesses do the agent work.** omnibots orchestrates and never re-implements the agent loop. Upgrading Codex or Claude improves omnibots for free.
3. **Approvals are sacred.** Anything that needs permission goes to a human, and only the hub decides.
4. **One kill switch.** Every agent, every machine, one tap.
5. **Plain tech.** Node + TypeScript, SQLite, no front-end build step. Easy to read, fork and run.

## Roadmap (draft)

| Stage | What |
|---|---|
| **Now** | Codex + Claude Code, approvals, automations, computer use, push, search: one Mac |
| **Next** | Git + first release prep (license, contributing, security policy, generic setup guide), the `Machine` layer, then workers ([multi-machine.md](multi-machine.md)) |
| **Then** | Omni persona in the UI + brand assets, Ollama and Hermes adapters, omnibots as an MCP server (Dots/Duet handoff path 1), agent profiles ("crew") |
| **Later** | Voice input, external chat bridges such as Slack or Telegram (path 2; the web app is the chat surface until then), native platform adapters (path 3), Linux workers, access without Tailscale |

## Before going open source

- **License:** Apache-2.0 (decided). See [LICENSE](../LICENSE) and [NOTICE](../NOTICE).
- **README:** rewrite it for strangers. A 5-minute install, screenshots, and the security model up front.
- **Policy files:** `SECURITY.md` (it runs agents with shell access, so say how to report issues), `CONTRIBUTING.md`, and a code of conduct.
- **Name check:** confirm "omnibots" is free on GitHub, npm and the domains you want.
- **Logos:** the agent logos in `web/assets/logos.js` are vendor trademarks used to label agents, which is generally fine, but keep them out of the omnibots brand itself.
- **Personal setup:** personal hosting details live in `HOSTING.local.md`, which git ignores.
