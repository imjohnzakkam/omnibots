import { readFileSync, statSync } from 'node:fs';

/**
 * The common agent interface. Every agent (Codex, Claude Code, later others) is driven
 * through this contract, so the rest of omnibots never needs to know which one is running.
 */

export type AgentId = 'codex' | 'claude';

/** How much the agent may do without asking. */
export type AccessLevel =
  | 'ask'    // ask before running commands or editing files
  | 'auto';  // the harness's own risk reviewer approves safe actions; only risky ones ask

export type ModelOption = {
  id: string;
  label: string;
  description?: string;
  efforts: string[];
  defaultEffort?: string;
};

export type AgentDescriptor = {
  id: AgentId;
  name: string;
  vendor: string;
  available: boolean;
  unavailableReason?: string;
  models: ModelOption[];
  defaultModel: string;
  /** Thinking level new chats start with (when the chosen model supports it). */
  defaultEffort?: string;
};

export type TurnOptions = {
  prompt: string;
  cwd: string;
  model?: string;
  effort?: string;
  access: AccessLevel;
  /** The agent's own session/thread id from a previous turn, to continue the conversation. */
  resumeId?: string | null;
  /** Files sent with this message. Images are shown to the model; other files are given by path. */
  attachments?: { path: string; name: string; mime: string; image: boolean }[];
  /** When set, the agent gets omnibots's computer-use MCP server and these extra instructions. */
  computer?: { name: string; command: string; args: string[]; env: Record<string, string>; instructions: string } | null;
};

/** Timeline title for a omnibots_computer tool call. */
export function computerTitle(tool: string, a: Record<string, any> = {}): string {
  switch (tool) {
    case 'screenshot': return 'Look at the screen';
    case 'click': return `${a.clicks === 2 ? 'Double-click' : a.button === 'right' ? 'Right-click' : 'Click'} at ${a.x}, ${a.y}`;
    case 'move': return `Point at ${a.x}, ${a.y}`;
    case 'drag': return `Drag ${a.from_x}, ${a.from_y} → ${a.to_x}, ${a.to_y}`;
    case 'scroll': return `Scroll ${Number(a.dy ?? 0) >= 0 ? 'down' : 'up'} at ${a.x}, ${a.y}`;
    case 'type': return `Type “${oneLine(String(a.text ?? ''), 60)}”`;
    case 'key': return `Press ${a.combo}`;
    case 'open_app': return `Open ${a.name}`;
    case 'wait': return `Wait ${a.seconds}s`;
    default: return tool;
  }
}

export type ToolStatus = 'running' | 'done' | 'failed' | 'declined';

/** Normalized stream of things an agent does during a turn. */
export type AgentEvent =
  | { type: 'session'; sessionId: string }
  | { type: 'text_delta'; itemId: string; delta: string }
  | { type: 'text'; itemId: string; text: string }
  | {
      type: 'tool';
      itemId: string;
      tool: string;           // e.g. "command", "edit", "read", "search", "web", "mcp"
      title: string;          // one-line summary shown in the timeline
      status: ToolStatus;
      detail?: string;        // longer input, e.g. a diff
      output?: string;        // trimmed output
    }
  | { type: 'notice'; message: string };

export type ApprovalRequest = {
  kind: 'command' | 'edit' | 'tool' | 'question' | 'elicitation';
  title: string;
  detail?: string;
  reason?: string;
  /** For questions: the choices to offer. */
  options?: { id: string; label: string; description?: string }[];
  /** Whether "allow for this session" makes sense for this request. */
  allowSession?: boolean;
};

export type ApprovalDecision =
  | { decision: 'allow' }
  | { decision: 'allow_session' }
  | { decision: 'deny' }
  | { decision: 'answer'; optionId: string };

export type TurnSink = {
  event(e: AgentEvent): void;
  requestApproval(req: ApprovalRequest, signal: AbortSignal): Promise<ApprovalDecision>;
};

export type TurnResult = {
  status: 'completed' | 'interrupted' | 'failed';
  error?: string;
  costUsd?: number;
  /** True when costUsd is the session's running total rather than this turn's cost. */
  costIsCumulative?: boolean;
  durationMs?: number;
};

/** What the harness said when asked to stop. `accepted` is not "stopped": wait for `done` for the real outcome. */
export type CancelOutcome = { accepted: boolean; error?: string };

export type RunningTurn = {
  done: Promise<TurnResult>;
  cancel(): Promise<CancelOutcome>;
};

export interface AgentAdapter {
  readonly id: AgentId;
  describe(): Promise<AgentDescriptor>;
  startTurn(opts: TurnOptions, sink: TurnSink): RunningTurn;
  /**
   * Last resort for the kill switch: end every turn this adapter is running, even if the
   * harness ignored or refused a normal stop request. Turns end as 'interrupted'.
   */
  forceStopAll?(): Promise<void>;
}

// ---------- small shared helpers ----------

const INLINE_TEXT_LIMIT = 200 * 1024;

/** Small text files are put straight into the message, so the agent needs no tool call (or approval) to read them. */
function inlineText(path: string): string | null {
  try {
    if (statSync(path).size > INLINE_TEXT_LIMIT) return null;
    const buf = readFileSync(path);
    if (buf.includes(0)) return null; // binary
    const text = buf.toString('utf8');
    return text.includes('\uFFFD') ? null : text;
  } catch {
    return null;
  }
}

/** The prompt plus the attached files: small text files inline, everything else by path. */
export function promptWithFiles(opts: TurnOptions): string {
  const files = opts.attachments ?? [];
  if (!files.length) return opts.prompt;
  const parts = files.map((f) => {
    if (f.image) return `- ${f.name} (image, attached above; saved at ${f.path})`;
    const text = inlineText(f.path);
    if (text != null) return `- ${f.name} (saved at ${f.path}):\n<file name="${f.name}">\n${text}\n</file>`;
    return `- ${f.name}: ${f.path}`;
  });
  return `${opts.prompt}\n\nAttached files (saved on this Mac):\n${parts.join('\n')}`;
}

export function clip(text: string | null | undefined, max = 4000): string | undefined {
  if (text == null) return undefined;
  const t = String(text);
  return t.length <= max ? t : `${t.slice(0, max / 2)}\n… (${t.length - max} characters omitted) …\n${t.slice(-max / 2)}`;
}

export function oneLine(text: string, max = 140): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : t.slice(0, max - 1) + '…';
}
