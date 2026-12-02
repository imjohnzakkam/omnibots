# Contributing to omnibots

Thanks for wanting to help. omnibots is small and young, so the best contributions right now are bug reports from real setups, fixes, and docs that make the install easier.

## Before you start

- **Bugs:** open an issue with the bug template. Run `omnibots doctor` and paste its output.
- **Features:** open an issue first so we can agree on the shape before you write code. Check [docs/ROADMAP.md](docs/ROADMAP.md): it may already be planned.
- **Security problems:** don't open an issue. See [SECURITY.md](SECURITY.md).

## Setting up

You need macOS, Node 22.18 or newer, and (for the computer-use helper) the Xcode command line tools. Codex and Claude Code are **not** needed to run the tests.

```bash
git clone https://github.com/imjohnzakkam/omnibots.git
cd omnibots
npm ci
npm run dev          # http://127.0.0.1:4317, data in ~/.omnibots unless OMNIBOTS_HOME is set
```

Use a throwaway data folder so you don't touch a real install:

```bash
OMNIBOTS_HOME=/tmp/omnibots-dev OMNIBOTS_PORT=4400 npm run dev
```

## Making a change

1. **One change per pull request.** Smaller is easier to review.
2. **Tests:** if you change logic in `server/`, add or update a test in `test/`. The tests use a fake agent, so they run in seconds.
3. **Check before you push:**
   ```bash
   npm run typecheck
   npm test
   ```
4. **Docs:** update the README or `docs/` in the same pull request when behaviour changes.

## How the code is organised

- `server/agents/types.ts` is the common agent interface. New agents are new adapters next to `codex.ts` and `claude.ts`; the rest of the server stays agent-agnostic.
- `server/runs.ts` owns runs, approvals and stopping. Changes here need tests: the kill switch and approval flow are safety features.
- `web/` is plain HTML, CSS and JavaScript with no build step. Keep it that way.
- The look is deliberately monochrome and quiet. Please don't add colours, fonts or icon sets without discussing it first.

## Style

- TypeScript runs directly through Node's type stripping, so only use erasable syntax (no `enum`, no parameter properties).
- Prefer Node built-ins to new dependencies. If you need a dependency, say why in the pull request.
- Comments explain *why*, not *what*.
- Write user-facing text in plain, short sentences.

## Security-sensitive areas

Pull requests touching sign-in (`server/auth.ts`), approvals and stopping (`server/runs.ts`), the agent adapters, computer use (`server/computer/`, `computer/`) or anything that changes what is reachable over the network get an extra security review. Please call that out in the pull request description.

## License

By contributing, you agree that your contributions are licensed under the [Apache License 2.0](LICENSE).
