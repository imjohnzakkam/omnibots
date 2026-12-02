# Roadmap

Status: plan · Dec 2026 · see also [VISION.md](VISION.md), [multi-machine.md](multi-machine.md), [brand-brief.md](brand-brief.md)

This is the build plan for omnibots, from the current single-Mac app to an open-source switchboard for agents across machines. It is split into **milestones** that each end in a tagged release. Every work item is sized to be one GitHub issue / one pull request.

## Where we are (v0.0, Dec 2026)

- One Mac hub runs Codex and Claude Code, with approvals, automations, computer use, push notifications, search and an audit log.
- About 3,000 lines of server TypeScript and a plain HTML/CSS/JS front end with no build step.
- **Gaps:**
  - **Tests and CI:** there are no tests and no CI.
  - **Platform:** it is macOS-only (launchd, `mdfind`, `caffeinate`, a Swift input helper).
  - **Setup:** the setup docs assume the author's own machines.
  - **Machines:** it supports only one machine.
  - **Brand:** there are no brand assets.

## Milestones at a glance

| Release | Theme | Outcome | Rough size |
|---|---|---|---|
| **v0.1** | Public-ready | A stranger can install it on their Mac in 10 minutes and trust it | ~1 week |
| **v0.2** | Many machines | One hub, several Macs; pick where each chat runs | ~2 weeks |
| **v0.3** | Omni & crew | The persona, brand and named agent profiles | ~1–2 weeks (after assets exist) |
| **v0.4** | Open ecosystem | Local models, omnibots as an MCP server, chat bridges | ~2 weeks |
| **v0.5** | Voice | Push-to-talk, voice approvals, spoken replies | ~1–2 weeks |
| **later** | Reach | Linux workers, access without Tailscale, Dots/Duet native adapters | — |

The critical path is **v0.1 → v0.2 Phase 1 (`Machine` layer)**. Most later work builds on the `Machine` and `AgentAdapter` interfaces. v0.3 brand work can start in parallel once assets arrive. v0.5 voice only needs v0.1.

```
v0.1 public-ready ──▶ v0.2 machines ──▶ v0.4 ecosystem ──▶ later
        │                    └─────────▶ v0.3 Omni & crew (needs assets)
        └──────────────────────────────▶ v0.5 voice
```

---

## v0.1: Public-ready

**Goal:** someone who has never seen omnibots can install it, sign in, run an agent, and understand the security model.

### A. Safety net
| # | Item | Done when |
|---|---|---|
| A1 | **Test harness.** Use `node:test` (built in, no new dependency) with a `FakeAdapter` that emits scripted `AgentEvent`s and approval requests | `npm test` runs locally |
| A2 | **Core tests:** a run lifecycle (start → stream → approval → done), cancel, the concurrency limit, a restart leaving nothing "running", the project allowlist (`resolveProject` rejects `..`, symlinks, hidden folders), and auth lockout | Covers `runs.ts`, `projects.ts`, `auth.ts` |
| A3 | **HTTP smoke test.** Boot the server with a temp `OMNIBOTS_HOME`, sign in, create a chat with the fake adapter, and read it over the WebSocket | Catches route and wiring breaks |
| A4 | **CI:** GitHub Actions on macOS for typecheck + tests on every PR, plus `swiftc` building the helper | A red or green check on each PR |

### B. Install and docs for strangers
| # | Item | Done when |
|---|---|---|
| B1 | **README rewrite:** what it is, a screenshot, a 5-minute quick start, the security model, and links to docs. Move the deep internals to `docs/architecture.md` | A first-time reader can install it from the README alone |
| B2 | **`omnibots setup` command:** checks Node, finds the codex and claude CLIs and their logins, sets the passcode, installs launchd, prints the Tailscale serve command, and walks through the Screen Recording and Accessibility grants | One command from clone to running |
| B3 | **Prebuilt helper:** release the Swift `omnibots-input` binary on GitHub Releases, or build it during setup, so Xcode isn't required for people who don't need computer use | Computer use is optional at install |
| B4 | **Config docs:** every `OMNIBOTS_*` variable and `projects.json`, in `docs/configuration.md` | — |
| B5 | **Troubleshooting page:** permissions, a locked screen, iOS push only working from the Home Screen app, subscription vs API-key billing | — |

### C. Project hygiene
| # | Item | Done when |
|---|---|---|
| C1 | `SECURITY.md`: how to report privately (GitHub private advisories) and the threat model (an agent with shell access, a tailnet-only hub) | — |
| C2 | `CONTRIBUTING.md` (dev setup, tests, PR style, the "harness does the agent loop" rule), plus a code of conduct | — |
| C3 | Issue and PR templates; labels (`agent-adapter`, `machines`, `ui`, `security`, `good first issue`) | — |
| C4 | `CHANGELOG.md`, semver, and tagged GitHub Releases | `v0.1.0` tag |
| C5 | Dependabot for npm and Actions | — |

### D. Close known gaps from today
| # | Item | Done when |
|---|---|---|
| D1 | Relay Claude's multiple-choice questions as approval cards with options (the `question` kind already exists in `ApprovalRequest`) | No more "ask in text" workaround |
| D2 | Relay Codex's extra-permission requests instead of refusing them | — |
| D3 | Make the hostname-based UI text ("Sign in to …") configurable as a display name | — |
| D4 | Replace the leftover "k" app icon with a neutral placeholder until v0.3 assets land | — |

**Release check for v0.1:** CI is green, a fresh Mac install works by following the README, and the security docs are reviewed.

---

## v0.2: Many machines

**Goal:** one hub and several worker Macs, implementing [multi-machine.md](multi-machine.md).

| # | Item | Done when |
|---|---|---|
| M1 | **`Machine` interface + `LocalMachine`**: route `runs.ts`, projects, computer, metrics and search through it. Add `machine_id` columns (default `'local'`) | No behaviour change; all v0.1 tests still pass |
| M2 | **Per-machine run limits** in place of the global `MAX_CONCURRENT_RUNS` | — |
| M3 | **Worker protocol types + `/worker` WebSocket route** on the hub, with hello/welcome and heartbeat | — |
| M4 | **`omnibots worker` entry point:** dials the hub, reports agents, projects and capabilities, and runs turns through its own adapters | — |
| M5 | **`RemoteMachine` + proxy adapter:** `turn.start/event/approval/decision/done/cancel` | A chat runs on a second Mac, streams, approves and cancels |
| M6 | **Pairing:** a one-time code, a per-machine token (hash stored on the hub, Keychain on the worker), and revoke | Pair and revoke from the UI |
| M7 | **Reliability:** per-turn `seq`, acks, a replay buffer, and resume after a worker or hub reconnects | Pulling the network mid-run loses nothing |
| M8 | **Remote extras:** fetch attachments, screenshot push, per-machine metrics and file search | Same features on every machine |
| M9 | **UI:** machine pill in the composer, chat badges, a Machines page, a switcher in the Live workspace | Usable from the phone |
| M10 | **Automations per machine**, with offline catch-up | — |
| M11 | **Kill switch across machines** + a hub-wide pause | One tap stops everything everywhere |
| M12 | **Tests:** a fake worker in tests (in-process socket) covering the protocol, replay, revoke and the kill switch | — |

M1 and M2 come first. M3 to M7 are the core. M8 to M11 can proceed in parallel once M5 works.

---

## v0.3: Omni & crew

**Goal:** omnibots gets its identity, and agents become named, reusable crew members.

| # | Item | Done when |
|---|---|---|
| O1 | **Brand assets wired in** (from [brand-brief.md](brand-brief.md)): icons in every size, a maskable icon, colour values, the wordmark, the social card | Lighthouse PWA icon checks pass |
| O2 | **Omni states in the UI:** idle, working, needs you, done, problem, stopped | — |
| O3 | **Copy pass:** all notifications, empty states and errors in Omni's voice (the brief's tone table) | — |
| O4 | **Agent profiles ("crew"):** name, glyph, agent + model + effort, default machine and project, instructions, computer use, and access level. Start a chat from a profile | "Ops bot" in one tap |
| O5 | **Machine identity:** a user-chosen name, colour and glyph per machine | — |
| O6 | **Daily digest automation template:** Omni summarises what all agents did | — |

---

## v0.4: Open ecosystem

**Goal:** omnibots works with more than Codex and Claude, and other agents can call into it.

| # | Item | Done when |
|---|---|---|
| E1 | **Ollama adapter:** a local model chat with tool use through the MCP tools omnibots provides | Runs fully offline |
| E2 | **Hermes adapter** (or another open harness) | — |
| E3 | **Adapter guide** (`docs/writing-an-adapter.md`) + adapter conformance tests every adapter must pass | A community adapter can be written without reading `runs.ts` |
| E4 | **omnibots as an MCP server:** tools such as `list_machines`, `start_run(machine, project, agent, prompt)`, `run_status`, `stop_all`, with a scoped token and every call audited and going through the normal approval flow | Claude, Codex or any MCP client can delegate to your machines. This is **integration path 1** for Dots/Duet-style platforms |
| E5 | **Chat bridges:** Slack first, then Telegram. Start runs, get approval cards with buttons, receive results | **Integration path 2** |
| E6 | **API-key fallback:** when a subscription limit is hit, optionally continue on an API key (stored in Keychain), subscription first | — |
| E7 | **Personal-agent platform adapters** (OpenAI Dots, Claude Duet, others): **blocked** until a public API exists. Track and re-check each release | **Integration path 3** |

---

## v0.5: Voice

**Goal:** talk to omnibots, privately by default.

| # | Item | Done when |
|---|---|---|
| V1 | **Push-to-talk** in the composer (MediaRecorder), with audio uploaded to the hub | Hold, speak, release, and it's sent as text |
| V2 | **Local transcription on the hub** (whisper.cpp or similar), with model download in setup and an optional cloud speech-to-text | Audio never leaves your machines by default |
| V3 | **Voice approvals:** "allow", "deny", "stop everything", with the decision read back for confirmation and never for actions marked sensitive | — |
| V4 | **Spoken replies:** short status read aloud (local text-to-speech by default), with the earcons from the brand brief | — |
| V5 | Privacy docs: no wake word, nothing recorded unless held, transcripts stored like typed messages | — |

---

## Later

- **Linux workers:** a systemd service, no computer use at first, file search via `locate`/`fd` instead of Spotlight.
- **Access without Tailscale:** Cloudflare Tunnel + Access, documented as an alternative.
- **Passkeys** instead of, or alongside, the passcode.
- **File explorer and terminal panes** per machine.
- **Chat handoff between machines:** start a new chat on another machine with a summary of the old one.
- **Hub failover:** restore the hub from a backup onto another machine.

## Out of scope (on purpose)

- Re-implementing an agent loop. The harnesses do that.
- A hosted omnibots cloud service.
- Multi-user and teams. These may come after v1.0; the data model stays single-owner until then.

## Working agreements

- **One work item = one issue = one PR.** Each PR has tests where logic changes, and CI is green before merge.
- **Interface first.** New capability lands behind `AgentAdapter` or `Machine` so UI and runs code stay agent- and machine-agnostic.
- **Security review** for anything touching auth, approvals, the worker protocol, the MCP server, bridges or computer use.
- **Docs ship with features.** Update the README and `docs/` in the same PR.

## Decisions still open

| Question | Needed by |
|---|---|
| Final name check ("omnibots" on GitHub, npm and domains) | v0.1 |
| Signature accent colour and logomark | v0.3 |
| Which chat bridge first: Slack or Telegram | v0.4 |
| Local speech-to-text model and size, given 8 GB hubs | v0.5 |
