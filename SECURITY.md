# Security policy

omnibots lets you start AI agents that run shell commands, edit files and (if you turn it on) control the screen of your Mac. Security bugs here can matter a lot, so please report them privately.

## Reporting a vulnerability

**Please don't open a public issue for a security problem.**

Use GitHub's private reporting: go to the repository's **Security** tab → **Report a vulnerability**. Include:

- what an attacker can do, and from where (on the tailnet, signed in, signed out, from an agent's output…)
- steps to reproduce, and the omnibots version or commit
- any logs or screenshots, with personal details removed

You should hear back within 7 days. Once a fix is out, the advisory is published with credit to you unless you'd rather stay anonymous.

## Supported versions

omnibots is pre-1.0. Only the latest release and `main` get security fixes.

## The security model, in short

What omnibots relies on, so you can judge whether something is a vulnerability:

| Layer | What it does |
|---|---|
| **Network** | The server listens on `127.0.0.1` only. Other devices reach it through `tailscale serve`, so only devices on your own tailnet can connect. omnibots is not meant to be exposed to the internet. |
| **Passcode** | A second lock. Stored as an scrypt hash; sessions are random tokens stored as SHA-256 hashes, last 30 days, and can be signed out from any device. Failed sign-ins lock out for longer after 5 failures. |
| **Agents** | Codex and Claude Code run with **your user account's permissions**. Their own permission systems and sandboxes decide what needs approval; omnibots relays those requests to you and never answers on your behalf, except in a chat where you chose *Auto-approve*, where the harness's own reviewer decides. Requests nobody answers are denied after 30 minutes. |
| **Projects** | Agents only start in folders under the configured project roots, or the scratch workspace. |
| **Computer use** | Off unless you turn it on per chat. Refuses to act on a locked screen. Agents are instructed not to enter passwords, payment details or codes, buy anything, or change security settings. These are instructions, not a sandbox. |
| **Audit** | Sign-ins, agent runs, approvals, stops, and turning auto-approve or computer use on or off are logged on the host (`~/.omnibots/database`). |

**In scope:** anything that lets someone who isn't signed in read or control omnibots; that bypasses an approval; that lets content an agent reads (a web page, a file, a tool result) act through omnibots beyond what that agent could already do; that leaks the passcode, sessions or files outside `~/.omnibots` and your project roots; or that escapes the project roots.

**Out of scope:** what an agent does with permissions you approved; a signed-in device you control; anyone who already has your Mac's user account; issues in Codex, Claude Code or Tailscale themselves (report those to OpenAI, Anthropic or Tailscale).
