import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Where omnibots keeps its data. Override with OMNIBOTS_HOME (used for local testing). */
export const HOME = process.env.OMNIBOTS_HOME ?? join(homedir(), '.omnibots');

/**
 * omnibots only listens on localhost. Remote devices reach it through `tailscale serve`,
 * which terminates HTTPS on the tailnet and proxies to this port.
 */
export const BIND = process.env.OMNIBOTS_BIND ?? '127.0.0.1';
export const PORT = Number(process.env.OMNIBOTS_PORT ?? 4317);

/** Keep the Mac and its display awake while the server runs, so the screen never auto-locks (OMNIBOTS_KEEP_AWAKE=0 disables). */
export const KEEP_AWAKE = process.env.OMNIBOTS_KEEP_AWAKE !== '0';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const WEB_DIR = join(ROOT, 'web');

export const paths = {
  config: join(HOME, 'config'),
  database: join(HOME, 'database'),
  logs: join(HOME, 'logs'),
};

export function ensureDirs(): void {
  for (const dir of [HOME, ...Object.values(paths)]) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
}

export const SESSION_COOKIE = 'omnibots_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days, sliding
