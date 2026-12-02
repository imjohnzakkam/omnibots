# omnibots

**A personal agent control plane.** An always-on Mac runs AI coding agents (Codex, Claude Code), and omnibots is the private web app you use from your phone or laptop to start, watch, steer, approve and schedule them. It can also let them use the Mac's screen.

Reach it at `https://<your-host>.<your-tailnet>.ts.net:8443`, which only your Tailscale devices can open.

---

## What omnibots is, and isn't

omnibots is **not an agent harness.** A harness is the agent loop itself: it sends the model a prompt, runs the tools the model asks for, feeds the results back, manages context, and enforces a sandbox. **Codex and Claude Code are the harnesses.** omnibots doesn't reimplement them; it drives them through their official interfaces and builds the operating layer around them.

```
   You ── iPhone / laptop (web app, PWA)
           │  HTTPS over your tailnet · WebSocket for live updates · Web Push
           ▼
 ┌─────────────────────────── omnibots (control plane, on your always-on Mac) ───────────────────────┐
 │  sign-in & devices · chats & history · approvals relay · scheduler · notifications · search      │
 │  attachments · project allowlist · audit log · kill switch · machine status · computer-use tool  │
 │                     one common agent interface  ─  server/agents/types.ts                        │
 └───────────────┬─────────────────────────────────────────────────────────┬────────────────────────┘
                 ▼                                                         ▼
     Codex  (codex app-server, JSON-RPC)                     Claude Code  (Claude Agent SDK)
     ── harness: agent loop, tools, sandbox, context ──      ── harness: agent loop, tools, permissions ──
                 ▼                                                         ▼
     OpenAI models (GPT-6.2-Sol, GPT-6.1-Terra…)             Anthropic models (Opus 5.5, Sonnet 5.5, Haiku 5.5)
     via your ChatGPT subscription                           via your Claude subscription
```

### Who owns what

| Concern | Model | Harness (Codex / Claude Code) | omnibots |
|---|---|---|---|
| Reasoning, writing code | ✓ | | |
| The agent loop, built-in tools (shell, edit, read, search), context, sandbox | | ✓ | |
| Choosing the agent, model and thinking level per chat | | | ✓ |
| Running on a machine you own, and continuing after you close the page | | | ✓ |
| Approvals: shows the harness's permission requests on your phone and sends back your answer | | asks | ✓ relays |
| Extra tools the harnesses don't have here: **computer use** (screen, mouse, keyboard) | | runs it | ✓ provides it (MCP) |
| Attachments, scheduled runs, push notifications, search, history | | | ✓ |
| Access control: passcode, devices, project folders, audit log, kill switch | | | ✓ |

In places omnibots acts as a **thin outer harness**: it adds a tool (computer use), adds instructions (computer-use safety rules), and sets the permission policy and working folder for each run. The loop itself always stays inside Codex or Claude Code. That's why upgrading either CLI improves omnibots without code changes, and why each agent keeps its own strengths.

---

## What you can do

- **Chat with Codex or Claude Code** about any project in `~/Projects` or `~/Development`, or a scratch workspace. Runs keep going when you close the page, and follow-ups continue the agent's own session.
- **Pick the model and thinking level** with the effort pill and its slider. New chats start on **Codex · GPT-6.2-Sol · High** or **Claude Code · Opus 5.5 · Medium**. You can switch models mid-chat, and the change applies from your next message.
- **Approve from anywhere.** Commands and edits that need permission arrive as Allow / Allow for session / Deny cards, and as a push notification if you aren't looking. Unanswered requests are denied after 30 minutes.
- **Computer use:** switch it on per chat, and the agent can see and control the Mac's screen.
- **Attachments:** photos, screenshots and files from your phone or laptop (+ menu, paste or drop).
- **Automations:** agent tasks on a schedule, such as "weekdays at 8:00, summarise …". Each run is a normal chat marked ⏱.
- **Notifications:** Web Push when an agent needs you or finishes, but only on devices that don't have omnibots open.
- **Search (⌘K):** chats, message history, automations, and files on the Mac (through Spotlight). It also has quick actions.
- **Watch the Mac:** CPU, memory, battery, storage, network, top processes, the screen's lock state, the latest screenshot, and an audit log.
- **Stay in control:** Stop for one run, **Stop all agents** as a kill switch, signed-in devices with remote sign-out, and a full activity log.

---

## How the pieces work

### Agents ([server/agents/](server/agents/))
- [`types.ts`](server/agents/types.ts) is the **common agent interface**: `startTurn(options, sink)` streams normalized events (`text`, `tool`, `session`, `notice`) and calls `requestApproval` when the harness needs permission. Adding another agent (Hermes, Ollama…) means writing one more adapter.
- [`codex.ts`](server/agents/codex.ts) talks JSON-RPC over stdio to `codex app-server`, the protocol the Codex IDE extension and desktop app use. It supports threads, resuming, interrupting, and approval requests for commands, file edits, questions and MCP prompts.
- [`claude.ts`](server/agents/claude.ts) uses the Claude Agent SDK with the Claude Code CLI installed on the host, so it shares your login, settings, plugins and `~/.claude` permission rules. Approvals come through `canUseTool`.
- **Permission levels:** *Ask first* is Codex `untrusted` + workspace-write sandbox, or Claude `default`. *Auto-approve* hands the judgement to each harness's own risk reviewer: Claude Code's `auto` permission mode (a classifier approves safe actions and sends only the ones it can't clear to you as approval cards), or Codex `on-request` + workspace-write with `approvalsReviewer: auto_review` (a reviewer agent approves or blocks each escalation; blocks show up in the chat as a notice). Either can be switched on or off mid-chat and applies from the next message.

### Runs and data ([server/runs.ts](server/runs.ts))
Each chat is a timeline of items (user, assistant, tool, approval, notice, turn) in SQLite. Text streams live over the WebSocket, and at most **2 runs** go at once (8 GB RAM; change with `OMNIBOTS_MAX_RUNS`).

### Computer use ([server/computer/](server/computer/), [computer/omnibots-input.swift](computer/omnibots-input.swift))
- [`mcp.ts`](server/computer/mcp.ts) is an MCP server that both agents launch when a chat has computer use on. Its tools are `screenshot`, `click`, `move`, `drag`, `scroll`, `type`, `key`, `open_app` and `wait`. Screenshots are scaled to 1280 px, and coordinates are mapped back to the screen.
- `omnibots-input` is a small Swift helper that posts mouse and keyboard events and reports permissions and the screen's lock state.
- **Behavior:**
  - Every screenshot is saved and shown in the chat and the Screen panel.
  - In a chat where you turned it on, actions don't ask one by one.
  - Agents are told never to type passwords, payment details or codes, never to buy anything, and never to change security settings.
  - On a locked screen the tools refuse straight away.
- While omnibots runs, it keeps the display awake (`caffeinate -d`), which stops the screen saver from locking the screen.
- Codex's own computer-use helper only works inside the Codex desktop app, which is why omnibots brings its own.

### Everything else
| Feature | Code | Notes |
|---|---|---|
| Push notifications | [server/push.ts](server/push.ts), [web/sw.js](web/sw.js) | Web Push (VAPID keys in `~/.omnibots/config/vapid.json`). On iPhone it only works from the Home Screen app. omnibots allows 2 s to open each connection, because some home connections to Apple are slower than Node's default. |
| Attachments | [server/uploads.ts](server/uploads.ts) | Up to 10 files of 20 MB each in `~/.omnibots/uploads`. Images go to the model as images, text files under 200 KB go inline, and other files by path. Non-images are only ever served as downloads. |
| Automations | [server/automations.ts](server/automations.ts) | Every day, weekdays, weekly, or every N hours, in the Mac's time zone. A missed run happens once when the Mac is back. |
| Search | [server/search.ts](server/search.ts) | SQLite for chats and messages, Spotlight (`mdfind`) for files in your home folder, skipping `node_modules`, `Library`, hidden folders, build output and package caches. Downloads refuse hidden folders, `~/Library` and anything outside home. |
| Projects | [server/projects.ts](server/projects.ts) | Folders directly inside `~/Projects` and `~/Development`, plus a scratch workspace. Override the roots in `~/.omnibots/config/projects.json`. |
| Machine status | [server/metrics.ts](server/metrics.ts), [server/agents.ts](server/agents.ts) | Polled only while someone is watching. |
| Sign-in | [server/auth.ts](server/auth.ts) | scrypt passcode, 30-day sessions stored as SHA-256 hashes, and a lockout that doubles after 5 failures. |
| Web app | [web/](web/) | Plain HTML/CSS/JS, no build step. Phone layout, swipe for the sidebar, a small ↻ when a new version is deployed. |

---

## Running it

### Where it runs
- **Host:** any always-on Mac (an M1 MacBook Air with 8 GB is enough), as launchd agent `dev.omnibots.server` on `127.0.0.1:4317`.
- **Access:** `tailscale serve --bg --https=8443 4317`, so only your tailnet devices can reach it. The passcode is a second lock.
- **Subscriptions:** Codex uses your **ChatGPT** subscription login, and Claude Code uses your **Claude** subscription login. No API keys are set anywhere omnibots runs, so all usage comes from your plans. The $ figure under Claude turns is the SDK's estimate of what it would cost on the API, not a charge. (If `ANTHROPIC_API_KEY` or an OpenAI key login were added, the CLIs would bill the key *instead of* the subscription. A subscription-first fallback is on the roadmap.)

### Everyday commands (on the host)
```bash
~/omnibots/bin/omnibots setup      # guided first-time setup: checks, passcode, service, Tailscale, phone QR code
~/omnibots/bin/omnibots doctor     # check the setup; changes nothing
~/omnibots/bin/omnibots passcode   # set or change the passcode (signs out all devices)
~/omnibots/bin/omnibots status
~/omnibots/bin/omnibots restart
~/omnibots/bin/omnibots logs
```
From another Mac: `ssh -t <host> ~/omnibots/bin/omnibots <command>`. To unlock the host's screen remotely, use Screen Sharing (`vnc://<host>`).

### One-time host setup
1. In System Settings → Privacy & Security, turn on omnibots's Node (`~/.omnibots/runtime/bin/node`) under **Screen Recording** and **Accessibility**, then run `omnibots restart`. This is only needed for computer use.
2. Publish it on your tailnet: `tailscale serve --bg --https=8443 4317`. `tailscale serve status` shows the `https://…ts.net:8443` address.

### Put it on your phone
- **iPhone:** connect Tailscale to the same tailnet, open the `https://…ts.net:8443` address in Safari, then Share → **Add to Home Screen**. Open omnibots from the new icon, sign in, and turn on **Notifications** under "This device". On iPhone, push notifications only work from the Home Screen app.
- **Android:** open the same address in Chrome while connected to Tailscale, then ⋮ → **Install app**.
- **Check it works:** start a run, leave the app, and confirm the notification opens the right chat.

### Developing
```bash
npm install
npm run dev          # http://127.0.0.1:4317 (uses ~/.omnibots unless OMNIBOTS_HOME is set)
npm run typecheck
npm test             # unit + smoke tests with a fake agent; no Codex or Claude needed
npm run build:helper # build the Swift computer-use helper into build/
OMNIBOTS_DEPLOY_HOST=<host> scripts/deploy.sh   # copy code + Node binary + Swift helper to the host and restart the service
```
Requires Node 22.18 or newer (TypeScript runs directly, with built-in `node:sqlite`) and Xcode command line tools (`swiftc`) for the helper. Settings are environment variables: `OMNIBOTS_PORT`, `OMNIBOTS_HOME`, `OMNIBOTS_MAX_RUNS`, `OMNIBOTS_CODEX_MODEL`/`_EFFORT`, `OMNIBOTS_CLAUDE_MODEL`/`_EFFORT`, `OMNIBOTS_KEEP_AWAKE`.

### Data (all on the host, in `~/.omnibots/`)
`config/` (passcode hash, push keys, project roots) · `database/omnibots.db` (sessions, chats, automations, push subscriptions, audit log) · `uploads/` · `artifacts/shots/` (last 400 screenshots) · `workspace/` · `logs/server.log` · `runtime/` (Node and the Swift helper).

---

## Limits and roadmap

The full plan is in [docs/ROADMAP.md](docs/ROADMAP.md). Background: [vision](docs/VISION.md), [multi-machine design](docs/multi-machine.md), [brand brief](docs/brand-brief.md).

- **Limits today:** one host, two concurrent runs, and the main display only. Computer use needs the host awake and unlocked. Some harness requests aren't relayed yet: Claude's multiple-choice questions (it's told to ask in text) and Codex's requests for extra permissions (refused).
- **Next:** see [docs/ROADMAP.md](docs/ROADMAP.md): first a public v0.1 (clean install guide, demo), then several machines, the Omni persona, more adapters, and voice.

---

## License

omnibots is licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for attributions. The omnibots name and logo are not covered by the license; forks should use their own name.
