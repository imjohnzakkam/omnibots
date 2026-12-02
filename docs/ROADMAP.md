# Roadmap

Status: plan · Dec 2026 · see also [VISION.md](VISION.md), [multi-machine.md](multi-machine.md), [brand-brief.md](brand-brief.md)

This is the build plan for omnibots, from the current single-Mac app to an open-source switchboard for agents across machines. It is split into **milestones** that each end in a tagged release. Every work item is sized to be one GitHub issue / one pull request.

## Where we are (v0.0, Dec 2026)

- One Mac hub runs Codex and Claude Code, with approvals, automations, computer use, push notifications, search and an audit log.
- About 3,000 lines of server TypeScript and a plain HTML/CSS/JS front end with no build step.
- **Tests and CI:** done. `npm test` (26 tests with a fake agent, plus an HTTP smoke test) and GitHub Actions on macOS (first run green).
- **Gaps:**
  - **Platform:** it is macOS-only (launchd, `mdfind`, `caffeinate`, a Swift input helper).
  - **Setup:** `omnibots setup` and `omnibots doctor` exist; the README still assumes the author's own machines.
  - **Machines:** it supports only one machine.
  - **Brand:** there are no brand assets.

## Milestones at a glance

| Release | Theme | Outcome | Rough size |
|---|---|---|---|
| **v0.1** | Public-ready | A stranger can install it on their Mac in 10 minutes and trust it | ~1 week |
| **v0.2** | Many machines | One hub, several Macs; pick where each chat runs | ~2 weeks |
| **v0.3** | Omni & crew | The persona, brand and named agent profiles | ~1–2 weeks (after assets exist) |
| **v0.4** | Open ecosystem | Local models, omnibots as an MCP server | ~2 weeks |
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

**The pitch for v0.1:** start Codex or Claude Code on your Mac, close the browser, and approve or steer the run from your phone. One reliable Mac is enough to show why omnibots is worth installing; multi-machine support can wait for v0.2.

### Done: fixes from the first external review (Dec 2026)
| Fix | Regression test |
|---|---|
| **Stop and Stop all report what really happened.** Adapters say whether the harness accepted the stop; omnibots waits for the run to end before saying "stopped". The kill switch force-stops an agent (it shuts Codex down) when its harness refuses or ignores the stop, and reports `stopped / finished / failed / stillRunning` | `test/runs.test.ts` |
| **Restart recovery:** approvals still pending when omnibots restarts are marked cancelled, and interrupted chats get a notice | `test/restart.test.ts` |
| **Automations:** only an automation's latest run can set its status, so an older overlapping run finishing last can't overwrite it | `test/automations.test.ts` |
| A failed metrics sample no longer crashes the server (unhandled `'error'` event) | — |
| An adapter that throws on start no longer leaks a run slot; a failure while recording a run's end can't leave the chat stuck "running" | `test/runs.test.ts` |
| Host and client IP come from Fastify's trusted-proxy handling, not raw `X-Forwarded-*` headers | — |
| Deleting a chat deletes its uploaded files; unsent uploads expire after a day; the audit log keeps at most a year / 100,000 entries | `test/safety.test.ts` |
| The deploy script builds the helper for the Mac's own CPU; `npm run build:helper` for local development | CI builds it |
| Leftover names from an earlier codename: `req.kz` became `req.auth`, and the `kz-*` browser keys are migrated to `omnibots-*` | — |

### A. Safety net
| # | Item | Done when |
|---|---|---|
| A1 | ~~**Test harness:** `node:test` with a `FakeAdapter`~~ | Done |
| A2 | ~~**Core tests:** run lifecycle, stop, concurrency, restart, allowlist, auth lockout~~ | Done |
| A3 | ~~**HTTP smoke test**~~ (sign-in, API, stop-all, origin checks). Still to add: a chat over the WebSocket with the fake adapter | Partly done |
| A4 | ~~**CI:** GitHub Actions on macOS: typecheck, tests, helper build~~ | Done; first run green |
| A5 | **Adapter tests against real protocol traffic:** recorded Codex app-server and Claude SDK message logs replayed through `codex.ts` and `claude.ts`, including Codex refusing `turn/interrupt` | The adapters are covered, not only `runs.ts` |

### B. Install and docs for strangers
| # | Item | Done when |
|---|---|---|
| B1 | ~~**README rewrite:** what it is, a 5-minute quick start, the security model, and links to docs. Deep internals moved to `docs/architecture.md`~~ | Done; a screenshot and the demo still to add |
| B2 | ~~**`omnibots setup` command:** checks Node, finds the codex and claude CLIs and their logins, sets the passcode, installs launchd, publishes on the tailnet, and points to the Screen Recording and Accessibility grants. `omnibots doctor` runs the checks alone~~ | Done |
| B3 | **Prebuilt helper:** release the Swift `omnibots-input` binary on GitHub Releases, or build it during setup, so Xcode isn't required for people who don't need computer use | Computer use is optional at install |
| B4 | ~~**Config docs:** every `OMNIBOTS_*` variable and `projects.json`~~ (in `docs/architecture.md`; `omnibots start` now saves `OMNIBOTS_*` settings into the service) | Done |
| B5 | **Troubleshooting page:** permissions, a locked screen, iOS push only working from the Home Screen app, subscription vs API-key billing | — |
| B6 | **30-second demo** at the top of the README: start a run on the Mac, approve from the phone's lock-screen notification, watch it finish | The README sells the core workflow in one glance |
| B7 | **QR code for phone setup:** ~~`omnibots setup` shows a QR code of the tailnet address~~ (done). Still to add: the same QR in the Mac's own browser view | No typing `…ts.net:8443` on a phone |

### C. Project hygiene
| # | Item | Done when |
|---|---|---|
| C1 | ~~`SECURITY.md`: how to report privately (GitHub private advisories) and the threat model (an agent with shell access, a tailnet-only hub)~~ | Done; private vulnerability reporting must be switched on in the repo settings |
| C2 | ~~`CONTRIBUTING.md` (dev setup, tests, PR style, the "harness does the agent loop" rule), plus a code of conduct~~ | Done |
| C3 | ~~Issue and PR templates; labels (`area: …`, `agent: …`, `security`, `needs-triage`, `good first issue`)~~ | Done |
| C4 | `CHANGELOG.md`, semver, and tagged GitHub Releases | `v0.1.0` tag |
| C5 | Dependabot for npm and Actions | — |

### D. Close known gaps from today
| # | Item | Done when |
|---|---|---|
| D1 | Relay Claude's multiple-choice questions as approval cards with options (the `question` kind already exists in `ApprovalRequest`) | No more "ask in text" workaround |
| D2 | Relay Codex's extra-permission requests instead of refusing them | — |
| D3 | Make the hostname-based UI text ("Sign in to …") configurable as a display name | — |
| D4 | ~~Replace the leftover "k" app icon with a neutral placeholder until v0.3 assets land~~ (`o.` mark, generated by `npm run icons`) | Done |
| D5 | **Pause after Stop all:** refuse new runs until the user lifts it (planned for v0.2 M11, but useful on one Mac too) | — |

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
| E5 | **Chat bridges (deferred):** the omnibots web app is the chat surface for now. Slack, Telegram and other external bridges are revisited after v0.5 | **Integration path 2**, later |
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
- **App Store companion app:** native pairing with your Mac and an approvals inbox. Apple's review guidelines expect more than a wrapped website, so this has to be a real native app, not the PWA in a shell.

## Out of scope (on purpose)

- Re-implementing an agent loop. The harnesses do that.
- A hosted omnibots cloud service.
- Multi-user and teams. These may come after v1.0; the data model stays single-owner until then.

## Working agreements

- **One work item = one issue = one PR.** Each PR has tests where logic changes, and CI is green before merge.
- **Interface first.** New capability lands behind `AgentAdapter` or `Machine` so UI and runs code stay agent- and machine-agnostic.
- **Security review** for anything touching auth, approvals, the worker protocol, the MCP server or computer use.
- **Docs ship with features.** Update the README and `docs/` in the same PR.

## Decisions still open

| Question | Needed by |
|---|---|
| Final name check ("omnibots" on GitHub, npm and domains) | v0.1 |
| Logomark | v0.3 |
| Local speech-to-text model and size, given 8 GB hubs | v0.5 |

## Decisions made

| Decision | When | What it means |
|---|---|---|
| **No signature accent colour.** The look stays monochrome: the accent is the ink colour (`#111111` light, `#f2f2f0` dark) | Dec 2026 | Brand work keeps the current clean, quiet style; colour is reserved for status (ok, warn, danger, attention) |
| **Chat happens in the omnibots web app.** No Slack or Telegram bridge for now | Dec 2026 | E5 is deferred; v0.4 focuses on local models and the MCP server |
