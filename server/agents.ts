import { access, constants } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { homedir } from 'node:os';
import { join, delimiter } from 'node:path';

const run = promisify(execFile);

/** Agents omnibots knows how to look for. Phase 0 only detects them; Phase 1 runs them. */
const KNOWN = [
  { id: 'codex', name: 'Codex', vendor: 'OpenAI', bin: 'codex' },
  { id: 'claude', name: 'Claude Code', vendor: 'Anthropic', bin: 'claude' },
  { id: 'hermes', name: 'Hermes', vendor: 'Nous Research', bin: 'hermes' },
  { id: 'ollama', name: 'Ollama', vendor: 'Local models', bin: 'ollama' },
] as const;

export type AgentInfo = {
  id: string;
  name: string;
  vendor: string;
  installed: boolean;
  path: string | null;
  version: string | null;
  running?: boolean;
};

/** launchd starts us with a bare PATH, so also look where these CLIs usually get installed. */
function searchDirs(): string[] {
  const home = homedir();
  const extra = [
    join(home, '.local/bin'),
    join(home, '.npm-global/bin'),
    join(home, '.bun/bin'),
    join(home, '.claude/local'),
    join(home, '.omnibots/runtime/bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/Applications/Ollama.app/Contents/Resources',
  ];
  return [...new Set([...(process.env.PATH ?? '').split(delimiter), ...extra])].filter(Boolean);
}

export async function findBin(bin: string): Promise<string | null> {
  for (const dir of searchDirs()) {
    const p = join(dir, bin);
    try {
      await access(p, constants.X_OK);
      return p;
    } catch {
      /* keep looking */
    }
  }
  return null;
}

async function versionOf(path: string): Promise<string | null> {
  try {
    const { stdout } = await run(path, ['--version'], { timeout: 4_000 });
    const m = stdout.match(/\d+\.\d+(\.\d+)?/);
    return m ? m[0] : stdout.trim().split('\n')[0].slice(0, 40) || null;
  } catch {
    return null;
  }
}

async function ollamaRunning(): Promise<boolean> {
  try {
    const res = await fetch('http://127.0.0.1:11434/api/version', { signal: AbortSignal.timeout(600) });
    return res.ok;
  } catch {
    return false;
  }
}

let cache: { at: number; agents: AgentInfo[] } | null = null;

export async function detectAgents(): Promise<AgentInfo[]> {
  if (cache && Date.now() - cache.at < 5 * 60_000) return cache.agents;
  const agents = await Promise.all(
    KNOWN.map(async (a) => {
      const path = await findBin(a.bin);
      const info: AgentInfo = {
        id: a.id,
        name: a.name,
        vendor: a.vendor,
        installed: !!path,
        path,
        version: path ? await versionOf(path) : null,
      };
      if (a.id === 'ollama' && path) info.running = await ollamaRunning();
      return info;
    }),
  );
  cache = { at: Date.now(), agents };
  return agents;
}
