# omnibots

**Run Codex and Claude Code on your Mac, and steer them from your phone.**

omnibots is a small, private web app for an always-on Mac. Start an agent on a project, close the page, and get a notification when it needs you. Approve, steer or stop it from anywhere on your own Tailscale network. It runs on your existing ChatGPT and Claude subscriptions, with no API keys and no cloud service.

<!-- 30-second demo goes here: start a run on the Mac, approve from the phone, watch it finish. -->

---

## What you can do

- **Chat with Codex or Claude Code** about any project on the Mac. Runs keep going after you close the page.
- **Approve from anywhere.** Commands and edits that need permission arrive as Allow / Deny cards and as push notifications.
- **Stop anything.** Stop one run, or **Stop all agents** with one tap.
- **Pick the model and thinking level** per chat, and switch mid-chat.
- **Schedule agent tasks** ("weekdays at 8:00, summarise …").
- **Send photos and files** from your phone to the agent.
- **Let an agent use the Mac's screen** (optional, per chat).
- **Search** chats, history and files on the Mac (⌘K), and watch the Mac's CPU, memory, battery and screen.

omnibots doesn't replace Codex or Claude Code. They do the actual agent work; omnibots starts them, relays their permission requests to you, and keeps the record. Upgrading either CLI improves omnibots for free. More in [docs/architecture.md](docs/architecture.md).

---

## Quick start (about 5 minutes)

**You need:**
- A Mac that stays on (macOS 13 or newer; an 8 GB M1 MacBook Air is enough)
- [Node.js](https://nodejs.org) 22.18 or newer
- At least one agent, installed and signed in on that Mac:
  - [Codex CLI](https://github.com/openai/codex), signed in with ChatGPT (`codex login`)
  - [Claude Code](https://claude.com/claude-code), signed in with your Claude account (`claude`, then `/login`)
- [Tailscale](https://tailscale.com/download) on the Mac and your phone, to reach it from outside the Mac

**Install:**

```bash
git clone https://github.com/imjohnzakkam/omnibots.git ~/omnibots
```

```bash
cd ~/omnibots && npm ci
```

```bash
~/omnibots/bin/omnibots setup
```

`setup` checks the Mac and tells you how to fix anything missing. Then it asks before each step: it sets your passcode, installs omnibots as a background service that starts at login, publishes it to your tailnet, and shows a QR code for your phone. It's safe to run again at any time.

Optional: add `alias omnibots=~/omnibots/bin/omnibots` to `~/.zshrc` so you can type `omnibots …` anywhere.

### Put it on your phone

1. Connect Tailscale on the phone to the same tailnet.
2. Scan the QR code from `omnibots setup`, or open the `https://….ts.net:8443` address it printed.
3. **iPhone:** in Safari, Share → **Add to Home Screen**, then open omnibots from the new icon. **Android:** in Chrome, ⋮ → **Install app**.
4. Sign in with your passcode and turn on **Notifications** under "This device". (On iPhone, notifications only work from the Home Screen app.)

To check it works, start a run, leave the app, and tap the notification when it arrives. It should open that chat.

### Computer use (optional)

To let agents see and control the Mac's screen:
1. Build the helper: `npm run build:helper` (needs the Xcode command line tools: `xcode-select --install`).
2. In System Settings → Privacy & Security, allow the Node binary omnibots runs with (`omnibots setup` prints its path) under **Screen Recording** and **Accessibility**, then run `omnibots restart`.
3. Turn on computer use in a chat. It's off by default, and it refuses to act while the screen is locked.

---

## Everyday commands

Run these on the Mac (or over `ssh -t <mac> ~/omnibots/bin/omnibots <command>`):

| Command | What it does |
|---|---|
| `omnibots setup` | Guided setup; safe to run again |
| `omnibots doctor` | Check the setup; changes nothing |
| `omnibots status` | Is it running, and what is Tailscale serving? |
| `omnibots restart` / `stop` / `start` | Control the background service |
| `omnibots passcode` | Change the passcode (signs out every device) |
| `omnibots logs` | Follow the server log |

**Updating:** `cd ~/omnibots && git pull && npm ci && omnibots restart`. Open pages show a small ↻ when a new version is live.

---

## Security model

omnibots lets agents run commands on your Mac, so it's built to be private by default:

- **Private by network.** It only listens on `127.0.0.1`. Your other devices reach it through `tailscale serve`, so only devices on your tailnet can connect. It is not meant to be exposed to the internet.
- **Passcode as a second lock.** Signed-in devices are listed in the app and can be signed out remotely.
- **You approve what the agent's own rules say needs approval.** omnibots relays Codex's and Claude Code's permission requests and never answers for you. You can choose *Auto-approve* per chat, which hands the decision to the agent's own risk reviewer. Unanswered requests are denied after 30 minutes.
- **Agents start only in your project folders** (`~/Projects`, `~/Development`, or a scratch workspace), and run with your user account's permissions.
- **An activity log** on the Mac records sign-ins, agent runs, approvals, stops, and turning auto-approve or computer use on or off.

Details and how to report a problem: [SECURITY.md](SECURITY.md).

### Subscriptions, not API keys

Codex uses your **ChatGPT** sign-in and Claude Code uses your **Claude** sign-in, so usage comes from your plans. The $ figure under Claude turns is the SDK's estimate of what the turn would cost on the API, not a charge. If `ANTHROPIC_API_KEY` is set, or Codex is signed in with an API key, the CLIs bill that key *instead*. `omnibots doctor` warns about both.

---

## Limits

- One Mac per install for now, with two runs at once by default (several Macs is the next milestone).
- macOS only. Computer use needs the Mac awake and unlocked, and only uses the main display.
- Some agent requests aren't relayed yet: Claude's multiple-choice questions (it's told to ask in text instead) and Codex's requests for extra permissions (refused).

## Learn more

- [docs/architecture.md](docs/architecture.md): how it works, configuration, data, development
- [docs/ROADMAP.md](docs/ROADMAP.md): what's next (several machines, the Omni persona, local models, voice)
- [docs/VISION.md](docs/VISION.md) and [docs/multi-machine.md](docs/multi-machine.md): where it's going
- [CONTRIBUTING.md](CONTRIBUTING.md): how to help

## License

omnibots is licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for attributions. The omnibots name and logo are not covered by the license; forks should use their own name.
