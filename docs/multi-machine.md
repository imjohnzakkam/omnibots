# Design: multiple machines (hub + workers)

Status: proposal · Dec 2026

## Goal

Let one omnibots install drive agents on **several machines**. You still open one web app, see one list of chats, approve from one place and have one kill switch, but each chat runs on the machine you pick: the MacBook Air, the MacBook Pro, and later a Linux box or a cloud VM.

What stays the same:
- Codex and Claude Code stay the harnesses. Each machine runs its own CLIs with its own logins.
- One web app, one passcode, one audit log.
- Nothing is exposed to the internet. Everything travels over Tailscale.

Not in scope for v1:
- One chat moving between machines mid-conversation. An agent's session lives on the machine that started it.
- Sharing files between machines (no sync, no network mounts).
- Several users.

---

## Shape

```
          iPhone / laptop  ──HTTPS + WS──▶  HUB  (the Air today)
                                            ├─ web app, sign-in, push, search
                                            ├─ SQLite: chats, items, automations, audit log, machines
                                            ├─ approvals relay, scheduler, kill switch
                                            └─ "local" machine (in-process)
                                                 ▲            ▲
                         outbound WSS over tailnet│            │
                                                 │            │
                                     WORKER (MacBook Pro)   WORKER (Linux box, later)
                                     ├─ codex / claude CLIs + their logins
                                     ├─ project allowlist (enforced here)
                                     ├─ computer-use MCP + Swift helper
                                     └─ metrics, uploads cache, screenshots
```

- **Hub:** today's server, almost unchanged. It owns all state and the UI.
- **Worker:** the same codebase started as `omnibots worker`. It has no web UI, no database of its own (only a small cache) and **no listening port**. It dials out to the hub and keeps one WebSocket open.
- **The hub machine is also a worker.** It is reached in-process instead of over a socket, so there is one code path for every run, local or remote.

Why workers dial out: no worker needs an open port, the hub never has to know worker addresses, and a laptop that sleeps or changes networks simply reconnects.

---

## The key abstraction: `Machine`

The code is already split in the right place. `runs.ts` only talks to agents through `AgentAdapter.startTurn(opts, sink)` ([server/agents/types.ts](../server/agents/types.ts)), and everything an agent does comes back as `AgentEvent`s plus `requestApproval` calls. Multi-machine support means putting a **machine** in front of the adapters:

```ts
// server/machines/types.ts
export type MachineId = string;            // 'local' for the hub itself

export type MachineInfo = {
  id: MachineId;
  name: string;                            // "MacBook Pro"
  online: boolean;
  os: 'macos' | 'linux';
  version: string;                         // omnibots version on that machine
  maxRuns: number;
  running: number;
  agents: AgentDescriptor[];               // what's installed and logged in there
  capabilities: { computerUse: boolean; screenLocked?: boolean };
};

export interface Machine {
  readonly id: MachineId;
  info(): MachineInfo;
  adapter(agent: AgentId): AgentAdapter;   // same contract runs.ts already uses
  listProjects(): Promise<Project[]>;
  resolveProject(dir: string): Promise<string | null>;   // the allowlist check runs ON the machine
  computerStatus(): Promise<ComputerStatus>;
  metrics(): AsyncIterable<Metrics>;       // only while someone is watching
  readShot(name: string): Promise<Buffer>;
  searchFiles(q: string): Promise<FileHit[]>;
}
```

- `LocalMachine` wraps today's modules (`adapters`, `projects.ts`, `computer/`, `metrics.ts`, `search.ts`). Phase 1 is only this refactor, with no change in behaviour.
- `RemoteMachine` implements the same interface by sending messages over the worker's socket. Its `adapter(agent)` returns a **proxy adapter**. `startTurn` sends `turn.start` and turns the `turn.event`, `turn.approval` and `turn.done` messages that come back into the `TurnSink` and `RunningTurn` that `runs.ts` already expects.

That makes the change in `runs.ts` small: `adapters[conv.agent]` becomes `machines.get(conv.machine_id).adapter(conv.agent)`, and the global run limit becomes a per-machine one.

---

## Worker protocol

The protocol is JSON over one WebSocket at `wss://<hub>:8443/worker`. Every message has a `type`. Requests carry an `id`, and their replies carry `re: id`.

**Handshake**
```
worker → hub  hello   { machineId, token, name, os, version, maxRuns, agents, capabilities, resumeTurns: [...] }
hub → worker  welcome { hubVersion, settings: { computerUseAllowed, maxRuns } }   |  close 4401
```

**Turns**
```
hub → worker  turn.start      { turnId, agent, opts: TurnOptions, uploads: [{id, name, mime, sha256, size}] }
hub → worker  turn.cancel     { turnId }
hub → worker  turn.decision   { turnId, reqId, decision: ApprovalDecision }

worker → hub  turn.event      { turnId, seq, event: AgentEvent }
worker → hub  turn.approval   { turnId, seq, reqId, request: ApprovalRequest }
worker → hub  turn.approval.cancel { turnId, reqId }       // the harness aborted the request
worker → hub  turn.done       { turnId, seq, result: TurnResult }
```

**Everything else** (request/response)
```
projects.list · projects.resolve · computer.status · computer.request
metrics.watch / metrics.unwatch → worker pushes `metrics`
files.search · shot.get · upload.get (worker → hub, to fetch an attachment)
```

**Reliability**
- Events carry a per-turn `seq`. The worker keeps a bounded buffer of unacknowledged events (for example 5,000 per turn), and the hub acks with `ack { turnId, seq }` every second or so.
- **Worker drops off:** the turn **keeps running** on the worker. On reconnect, `hello.resumeTurns` lists the turns it still has, and the worker replays everything after the last acked `seq`. Pending approvals are sent again. The hub shows the chat as "MacBook Pro offline · still running" in the meantime.
- **Hub restarts:** same path. Today a hub restart marks running chats `idle` ([runs.ts:56](../server/runs.ts)). For remote chats it should wait about 2 minutes for the worker to resume them before giving up.
- **Worker restarts:** its turns are lost. The hub marks them `failed: machine restarted`, which matches what happens today when the Air restarts.
- Approvals still time out on the hub after 30 minutes. The hub is the only place they are decided.

---

## Data model changes (hub)

```sql
CREATE TABLE machines (
  id            TEXT PRIMARY KEY,         -- 'local' for the hub
  name          TEXT NOT NULL,
  token_hash    TEXT,                     -- sha256 of the worker token; NULL for 'local'
  enabled       INTEGER NOT NULL DEFAULT 1,
  max_runs      INTEGER NOT NULL DEFAULT 2,
  computer_use  INTEGER NOT NULL DEFAULT 0,   -- allowed on this machine at all
  info          TEXT,                     -- last MachineInfo JSON (agents, os, version…)
  created_at    INTEGER NOT NULL,
  last_seen     INTEGER
);

ALTER TABLE conversations ADD COLUMN machine_id TEXT NOT NULL DEFAULT 'local';
ALTER TABLE automations   ADD COLUMN machine_id TEXT NOT NULL DEFAULT 'local';
ALTER TABLE events        ADD COLUMN machine_id TEXT;   -- audit lines say where things happened
```

- A chat is **pinned** to its machine, because `agent_session_id` only means something to the CLI on that machine.
- "Continue on another machine" can come later. It would start a new chat with a summary of the old one.
- Screenshots are stored on the hub as `shots/<machineId>/<name>.jpg`, so the chat and the Screen panel keep working when a worker is offline.

---

## Pairing and security

**Adding a machine**
1. In the web app, open Machines → **Add machine**. The hub shows a one-time pairing code that is valid for 10 minutes.
2. On the new machine, run `omnibots worker pair https://<hub>.ts.net:8443 <code>`.
3. The hub returns a long random **machine token** and stores only its SHA-256 hash.
4. The worker keeps the token in the macOS Keychain (or in a `0600` file on Linux) and installs its own launchd or systemd service.

**Rules**
- **Outbound only.** Workers never listen on a port.
- **Separate sign-ins.** A token is per machine and can be revoked from the Machines page, which drops the connection immediately. Device passcode sessions and machine tokens are separate, so a stolen phone session can't impersonate a worker, and the reverse.
- **Workers enforce their own limits.** Each worker keeps its own `projects.json` allowlist and checks `resolveProject` locally. Each worker also has a local `computerUse: off` switch that the hub cannot override. A compromised hub could still ask for runs, but only in folders the worker owner allowed.
- **Optional Tailscale check.** The hub can call `tailscale whois` on the peer address and accept a worker only from expected tailnet nodes. This costs little and is worth adding.
- **Kill switch.** Stop all agents sends `turn.cancel` for every turn on every machine and also sets a hub-wide **pause** that refuses new turns until you lift it. Workers that are offline get the cancel when they reconnect.
- **Audit log.** Every audit line records which machine it came from.

---

## Attachments, computer use, search, metrics

| Feature | Today | With workers |
|---|---|---|
| Attachments | Saved in `~/.omnibots/uploads`; the path goes to the agent | The hub stores the upload. On `turn.start` the worker fetches missing files with `upload.get` (by sha256) into its cache and rewrites paths before calling the adapter, so `promptWithFiles` doesn't change. |
| Computer use | MCP server + Swift helper on the Air | The same, but running on the worker. Screenshots are pushed to the hub with `shot.put` as they're taken. Allowed only if the hub's `machines.computer_use` **and** the worker's local switch are both on. |
| Machine status | `metrics.ts` polled while watched | Per machine. The Live workspace gets a machine switcher. Polling still happens only while someone watches. |
| File search (⌘K) | Spotlight on the Air | Searches the chosen machine (default: all online machines, results tagged). Downloads go through the hub. |
| Projects | Allowlist on the Air | Per-machine list. The composer's project picker reloads when you change machine. |
| Automations | Run on the Air | Each automation has a machine. If that machine is offline at run time, it runs when the machine is back (the same "missed run" rule as today). |
| Push notifications | From the hub | Unchanged. The title says which machine: "Claude Code on MacBook Pro needs your OK". |

---

## UI changes

- **Composer:** a machine pill next to the project pill, for example `💻 MacBook Pro ▾`. It remembers the last one used. Agents not installed or not logged in on that machine are greyed out with the reason.
- **Sidebar:** a small machine badge on each chat, and an "offline" state.
- **Machines page:** add, rename, revoke, max runs, computer use allowed, and online/offline with last seen, version and the agents found.
- **Live workspace:** a machine tabs or switcher for metrics, Screen and running agents.
- **Version skew:** if a worker's version differs from the hub's, show "update available" with a one-click `scripts/deploy.sh <machine>`.

---

## Routing

- **v1, explicit choice:** you pick the machine and there's a default machine setting. This is predictable and enough for two Macs.
- **v2, "Any machine":** the hub picks among machines that are online, enabled, have the agent installed and logged in, and have the project. It prefers free run slots and the faster machine, and needs a screen that isn't locked if computer use is on.
- **Later, profiles:** named agent profiles (for example "Ops bot: Claude on the Pro, computer use on, ~/Projects/infra") route by profile, which is where this becomes the "Dots-like" agent layer.

---

## Build plan

| Phase | Work | Done when |
|---|---|---|
| **0. Groundwork** | `git init`, first commit, a smoke test that starts the server and runs a fake adapter turn end to end | Refactors have a safety net |
| **1. `Machine` refactor** | Add `server/machines/` with `LocalMachine`, add `machine_id` columns (default `'local'`), switch `runs.ts`, projects, computer, metrics and search to go through a machine | App behaves exactly as today; `npm run typecheck` is clean |
| **2. Worker + protocol** | `omnibots worker` entry point, the `/worker` WebSocket route on the hub, pairing and tokens, `RemoteMachine` + proxy adapter, seq/ack/replay | A chat started from the phone runs Claude Code on the Pro, with streaming, approvals and cancel |
| **3. UI** | Machine pill, sidebar badges, Machines page, per-machine Live workspace | Usable from the phone without touching config files |
| **4. Remote extras** | Attachments fetch, remote computer use + screenshot push, per-machine file search and metrics | Feature parity on every machine |
| **5. Automations + routing** | `machine_id` on automations, offline catch-up, "Any machine" routing | Scheduled jobs can target the Pro, and Any machine works |
| **Later** | Linux workers (no computer use at first), agent profiles, chat handoff between machines, Cloudflare Tunnel access | — |

Rough effort: Phase 1 takes about a day. Phase 2 is the bulk, about 2–3 days. Phases 3 to 5 take about 1–2 days each.

---

## Risks and open questions

- **Subscription limits:** two machines running agents use up the same ChatGPT and Claude plans about twice as fast. Show the per-machine run count prominently, and consider a hub-wide run limit as well as per-machine ones.
- **Hub as a single point of failure:** if the Air is down, nothing is reachable, even if the Pro is up. That's acceptable for v1. A later option is to let any machine take over as hub from a database backup.
- **CLI version drift:** workers may run different Codex or Claude Code versions. The adapters already handle whatever the local CLI reports, but `describe()` results should be shown per machine.
- **Secrets on workers:** a worker can run arbitrary commands by design. Pair only machines you'd also let Codex or Claude Code run on directly.
- **Open: should a worker work without the hub?** For example, a local-only UI when the hub can't be reached. Proposed answer: no for v1, keep it simple.
- **Open: should approvals be answerable on the worker's own screen?** This would be useful at the desk. It could come later as a small menu-bar app.
