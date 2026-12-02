/**
 * Host side of computer use: permission status, the MCP server launch spec agents use,
 * and where screenshots live.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { HOME, ROOT } from '../config.ts';

const run = promisify(execFile);

export const SHOTS_DIR = join(HOME, 'artifacts/shots');
mkdirSync(SHOTS_DIR, { recursive: true, mode: 0o700 });

/** The native input helper: installed copy on the host, or the local build while developing. */
export function inputHelper(): string | null {
  for (const p of [process.env.OMNIBOTS_INPUT, join(HOME, 'runtime/bin/omnibots-input'), join(ROOT, 'build/omnibots-input')]) {
    if (p && existsSync(p)) return p;
  }
  return null;
}

export type ComputerStatus = {
  available: boolean;           // helper installed
  locked: boolean;              // the screen is locked (login window)
  accessibility: boolean;       // may post mouse/keyboard events
  screenRecording: boolean;     // may capture the screen
  width?: number;
  height?: number;
  grantTo: string;              // the program to add in System Settings
};

export async function computerStatus(): Promise<ComputerStatus> {
  const helper = inputHelper();
  const base = { grantTo: process.execPath };
  if (!helper) return { ...base, available: false, locked: false, accessibility: false, screenRecording: false };
  try {
    const { stdout } = await run(helper, ['status'], { timeout: 5_000 });
    const s = JSON.parse(stdout);
    return { ...base, available: true, locked: !!s.locked, accessibility: !!s.accessibility, screenRecording: !!s.screenRecording, width: s.width, height: s.height };
  } catch {
    return { ...base, available: false, locked: false, accessibility: false, screenRecording: false };
  }
}

/** Asks macOS to show its permission prompts (and list omnibots in System Settings). */
export async function requestComputerAccess(): Promise<void> {
  const helper = inputHelper();
  if (helper) await run(helper, ['request'], { timeout: 10_000 }).catch(() => {});
}

export type McpLaunch = { name: string; command: string; args: string[]; env: Record<string, string> };

export function computerMcp(conversationId: string): McpLaunch {
  return {
    name: 'omnibots_computer',
    command: process.execPath,
    args: ['--disable-warning=ExperimentalWarning', join(ROOT, 'server/computer/mcp.ts')],
    env: {
      OMNIBOTS_HOME: HOME,
      OMNIBOTS_INPUT: inputHelper() ?? '',
      OMNIBOTS_CONVERSATION: conversationId,
      PATH: process.env.PATH ?? '/usr/bin:/bin:/usr/sbin:/sbin',
    },
  };
}

export const COMPUTER_INSTRUCTIONS = `You can see and control this Mac's screen with the omnibots_computer tools (screenshot, click, move, drag, scroll, type, key, open_app, wait).
- Start with a screenshot. Work in small steps and check each step on the screenshot the action returns.
- Coordinates are pixels in the latest screenshot.
- Prefer shell and file tools when a task does not need the graphical interface.
- Never type passwords, payment details, one-time codes or other secrets, never accept terms or make purchases, and never change security settings. Stop and ask the user instead.
- The user is watching from another device, so describe briefly what you see and do.`;
