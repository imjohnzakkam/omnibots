/**
 * Folders agents may work in (directory allowlisting). By default: every folder directly
 * inside ~/Projects and ~/Development, plus a scratch workspace for non-coding tasks.
 * Override the roots in ~/.omnibots/config/projects.json: { "roots": ["~/Code", "~/Work"] }
 */
import { readdir, stat, realpath } from 'node:fs/promises';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { HOME, paths } from './config.ts';

export const WORKSPACE = join(HOME, 'workspace');

export type Project = { path: string; name: string; root: string; modifiedAt: number };

function roots(): string[] {
  const file = join(paths.config, 'projects.json');
  let list = ['~/Projects', '~/Development'];
  if (existsSync(file)) {
    try {
      const cfg = JSON.parse(readFileSync(file, 'utf8'));
      if (Array.isArray(cfg.roots)) list = cfg.roots;
    } catch { /* keep defaults */ }
  }
  return list.map((r) => r.replace(/^~(?=\/|$)/, homedir()));
}

export async function listProjects(): Promise<Project[]> {
  mkdirSync(WORKSPACE, { recursive: true });
  const found: Project[] = [];
  for (const root of roots()) {
    let entries;
    try { entries = await readdir(root, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue;
      const p = join(root, e.name);
      const s = await stat(p).catch(() => null);
      if (s) found.push({ path: p, name: e.name, root: root.replace(homedir(), '~'), modifiedAt: s.mtimeMs });
    }
  }
  found.sort((a, b) => b.modifiedAt - a.modifiedAt);
  return [{ path: WORKSPACE, name: 'Scratch workspace', root: '~/.omnibots', modifiedAt: Date.now() }, ...found];
}

/** Returns the real path if `dir` is an allowed project folder, else null. */
export async function resolveProject(dir: string): Promise<string | null> {
  let real: string;
  try { real = await realpath(dir); } catch { return null; }
  mkdirSync(WORKSPACE, { recursive: true });
  if (real === (await realpath(WORKSPACE))) return real;
  for (const root of roots()) {
    const realRoot = await realpath(root).catch(() => null);
    if (realRoot && dirname(real) === realRoot && !basename(real).startsWith('.')) return real;
  }
  return null;
}
