// Host checks used by `omnibots setup` and `omnibots doctor`. Reads the machine; changes nothing.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { HOME, ROOT, PORT } from '../config.ts';

export const MIN_NODE = '22.18.0';
export const TAILNET_HTTPS_PORT = 8443;

export type CheckStatus = 'ok' | 'warn' | 'fail';
export type Check = { name: string; status: CheckStatus; detail: string; fix?: string };

// ---------- Pure helpers (unit-tested) ----------

/** True when version `have` (e.g. "v22.20.1") is at least `min` (e.g. "22.18.0"). */
export function versionAtLeast(have: string, min: string): boolean {
  const parse = (v: string) => v.replace(/^v/, '').split(/[.-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0);
  const a = parse(have);
  const b = parse(min);
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return true;
}

/** The tailnet address the phone opens, from Tailscale's DNS name ("mac.tail1234.ts.net."). */
export function tailnetUrl(dnsName: string, port = TAILNET_HTTPS_PORT): string {
  return `https://${dnsName.replace(/\.$/, '')}:${port}`;
}

/** The command that publishes omnibots on the tailnet. */
export function serveCommand(port = PORT, httpsPort = TAILNET_HTTPS_PORT): string {
  return `tailscale serve --bg --https=${httpsPort} ${port}`;
}

/** Whether `tailscale serve status` output already proxies the tailnet port to omnibots. */
export function serveIsConfigured(statusText: string, port = PORT, httpsPort = TAILNET_HTTPS_PORT): boolean {
  const lines = statusText.split('\n');
  const start = lines.findIndex((l) => l.includes(`:${httpsPort}`));
  if (start < 0) return false;
  // The proxy target follows the address line, e.g. "|-- / proxy http://127.0.0.1:4317".
  return lines.slice(start, start + 4).some((l) => new RegExp(`(127\\.0\\.0\\.1|localhost):${port}\\b`).test(l));
}

/** Reads `claude auth status` JSON. */
export function parseClaudeAuth(json: string): { loggedIn: boolean; method: string } {
  try {
    const d = JSON.parse(json) as { loggedIn?: boolean; authMethod?: string };
    return { loggedIn: d.loggedIn === true, method: d.authMethod ?? 'unknown' };
  } catch {
    return { loggedIn: false, method: 'unknown' };
  }
}

// ---------- Probes ----------

type Run = { ok: boolean; stdout: string; stderr: string };

export function run(cmd: string, args: string[], timeoutMs = 15_000): Promise<Run> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, env: process.env }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

/** Finds a command on PATH or in the usual install folders. */
export async function which(name: string, extra: string[] = []): Promise<string | null> {
  for (const p of extra) if (existsSync(p)) return p;
  const r = await run('/usr/bin/which', [name], 3_000);
  return r.ok ? r.stdout.trim() || null : null;
}

export async function findTailscale(): Promise<string | null> {
  return which('tailscale', ['/Applications/Tailscale.app/Contents/MacOS/Tailscale']);
}

/** The Mac's Tailscale DNS name if Tailscale is up, else null. */
export async function tailscaleDnsName(ts: string): Promise<string | null> {
  const r = await run(ts, ['status', '--json'], 5_000);
  if (!r.ok) return null;
  try {
    const d = JSON.parse(r.stdout) as { BackendState?: string; Self?: { DNSName?: string } };
    return d.BackendState === 'Running' && d.Self?.DNSName ? d.Self.DNSName : null;
  } catch {
    return null;
  }
}

export async function serverResponds(): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/healthz`, { signal: AbortSignal.timeout(2_000) });
    return res.ok;
  } catch {
    return false;
  }
}

const HOME_DIR = process.env.HOME ?? '';
const CLI_DIRS = [join(HOME_DIR, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin'];

async function checkCodex(): Promise<Check> {
  const bin = await which('codex', CLI_DIRS.map((d) => join(d, 'codex')));
  if (!bin) {
    return { name: 'Codex CLI', status: 'warn', detail: 'not installed', fix: 'npm install -g @openai/codex, then: codex login' };
  }
  const version = (await run(bin, ['--version'])).stdout.trim();
  const login = await run(bin, ['login', 'status']);
  const text = `${login.stdout}${login.stderr}`.trim();
  if (!login.ok || /not logged in/i.test(text)) {
    return { name: 'Codex CLI', status: 'warn', detail: `${version}, not signed in`, fix: 'codex login' };
  }
  if (/api key/i.test(text)) {
    return { name: 'Codex CLI', status: 'warn', detail: `${version}, signed in with an API key (usage is billed to the key)`, fix: 'codex logout && codex login  (choose ChatGPT)' };
  }
  return { name: 'Codex CLI', status: 'ok', detail: `${version}, ${text.split('\n')[0]}` };
}

async function checkClaude(): Promise<Check> {
  const bin = await which('claude', CLI_DIRS.map((d) => join(d, 'claude')));
  if (!bin) {
    return { name: 'Claude Code CLI', status: 'warn', detail: 'not installed', fix: 'curl -fsSL https://claude.ai/install.sh | bash, then: claude' };
  }
  const version = (await run(bin, ['--version'])).stdout.trim();
  const auth = parseClaudeAuth((await run(bin, ['auth', 'status'])).stdout);
  if (!auth.loggedIn) {
    return { name: 'Claude Code CLI', status: 'warn', detail: `${version}, not signed in`, fix: 'claude  (then /login)' };
  }
  return { name: 'Claude Code CLI', status: 'ok', detail: `${version}, signed in (${auth.method})` };
}

/** Every check, in the order setup prints them. */
export async function runChecks(): Promise<Check[]> {
  const checks: Check[] = [];

  checks.push(process.platform === 'darwin'
    ? { name: 'macOS', status: 'ok', detail: 'yes' }
    : { name: 'macOS', status: 'fail', detail: `this is ${process.platform}`, fix: 'omnibots hosts run on macOS for now' });

  checks.push(versionAtLeast(process.version, MIN_NODE)
    ? { name: 'Node.js', status: 'ok', detail: process.version }
    : { name: 'Node.js', status: 'fail', detail: `${process.version}, needs ${MIN_NODE} or newer`, fix: 'install a current Node 22 or 24 (nodejs.org or brew install node)' });

  checks.push(existsSync(join(ROOT, 'node_modules', 'fastify'))
    ? { name: 'Dependencies', status: 'ok', detail: 'installed' }
    : { name: 'Dependencies', status: 'fail', detail: 'not installed', fix: `cd ${ROOT} && npm ci` });

  const [codex, claude] = await Promise.all([checkCodex(), checkClaude()]);
  checks.push(codex, claude);
  if (codex.status !== 'ok' && claude.status !== 'ok') {
    checks.push({ name: 'Agents', status: 'fail', detail: 'no signed-in agent CLI', fix: 'install and sign in to Codex or Claude Code (above)' });
  }

  const keys = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY'].filter((k) => process.env[k]);
  if (keys.length) {
    checks.push({ name: 'API keys', status: 'warn', detail: `${keys.join(', ')} set in this shell; the CLIs would bill the key instead of your subscription`, fix: 'unset it if you mean to use your subscription' });
  }

  const helper = [process.env.OMNIBOTS_INPUT, join(HOME, 'runtime/bin/omnibots-input'), join(ROOT, 'build/omnibots-input')]
    .find((p) => p && existsSync(p));
  checks.push(helper
    ? { name: 'Computer-use helper', status: 'ok', detail: helper }
    : { name: 'Computer-use helper', status: 'warn', detail: 'not built (computer use stays off; everything else works)', fix: 'npm run build:helper  (needs Xcode command line tools)' });

  const ts = await findTailscale();
  if (!ts) {
    checks.push({ name: 'Tailscale', status: 'warn', detail: 'not installed; omnibots is only reachable on this Mac', fix: 'install Tailscale from tailscale.com/download and sign in' });
  } else {
    const dns = await tailscaleDnsName(ts);
    if (!dns) {
      checks.push({ name: 'Tailscale', status: 'warn', detail: 'installed but not connected', fix: 'open Tailscale and sign in' });
    } else {
      const serving = serveIsConfigured((await run(ts, ['serve', 'status'], 5_000)).stdout);
      checks.push(serving
        ? { name: 'Tailscale', status: 'ok', detail: `serving ${tailnetUrl(dns)}` }
        : { name: 'Tailscale', status: 'warn', detail: `connected as ${dns.replace(/\.$/, '')}, omnibots not published yet`, fix: serveCommand() });
    }
  }

  checks.push(await serverResponds()
    ? { name: 'Service', status: 'ok', detail: `running on 127.0.0.1:${PORT}` }
    : { name: 'Service', status: 'warn', detail: 'not running', fix: 'omnibots start' });

  return checks;
}

export function formatCheck(c: Check): string {
  const mark = c.status === 'ok' ? '✓' : c.status === 'warn' ? '!' : '✗';
  const line = `  ${mark} ${c.name.padEnd(20)} ${c.detail}`;
  return c.fix && c.status !== 'ok' ? `${line}\n    ${' '.repeat(20)} → ${c.fix}` : line;
}
