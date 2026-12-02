/**
 * Claude Code adapter, built on the Claude Agent SDK (@anthropic-ai/claude-agent-sdk).
 * Uses the Claude Code CLI installed on the host, so it shares that login, settings and plugins.
 * Tool permission prompts arrive through `canUseTool` and are relayed to omnibots's approval cards.
 */
import { query, type CanUseTool, type EffortLevel, type PermissionResult, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { readFileSync } from 'node:fs';
import { UPLOADS_DIR } from '../uploads.ts';
import { findBin } from '../agents.ts';
import {
  clip, oneLine, computerTitle, promptWithFiles,
  type AgentAdapter, type AgentDescriptor, type AgentEvent, type CancelOutcome, type RunningTurn, type TurnOptions, type TurnResult, type TurnSink,
} from './types.ts';

const EFFORTS: EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max'];

// Exact model IDs, so a chat keeps the model you picked even when Claude Code's aliases move on.
const MODELS = [
  { id: 'claude-opus-5-5', label: 'Opus 5.5', description: 'Most capable for complex work' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', description: 'Fast and capable for everyday tasks' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5', description: 'Fastest and cheapest' },
  { id: 'default', label: 'Claude Code default', description: 'Whatever Claude Code on the Mac is set to use' },
].map((m) => ({ ...m, efforts: EFFORTS, defaultEffort: 'medium' }));

/** One-line summary of a Claude Code tool call. */
function describeTool(name: string, input: Record<string, any>): { tool: string; title: string; detail?: string } {
  const file = (p?: string) => (p ? p.replace(/^.*\/(?=[^/]+\/[^/]+$)/, '…/') : '');
  switch (name) {
    case 'Bash':
      return { tool: 'command', title: oneLine(input.command ?? 'command'), detail: input.description };
    case 'Read':
      return { tool: 'read', title: `Read ${file(input.file_path)}` };
    case 'Write':
      return { tool: 'edit', title: `Write ${file(input.file_path)}`, detail: clip(input.content, 4000) };
    case 'Edit':
    case 'MultiEdit':
      return {
        tool: 'edit', title: `Edit ${file(input.file_path)}`,
        detail: input.old_string != null ? clip(`- ${input.old_string}\n+ ${input.new_string}`, 4000) : undefined,
      };
    case 'NotebookEdit':
      return { tool: 'edit', title: `Edit notebook ${file(input.notebook_path)}` };
    case 'Glob':
      return { tool: 'search', title: `Find files ${input.pattern ?? ''}` };
    case 'Grep':
      return { tool: 'search', title: `Search for ${oneLine(String(input.pattern ?? ''), 80)}` };
    case 'WebFetch':
      return { tool: 'web', title: `Fetch ${input.url ?? ''}` };
    case 'WebSearch':
      return { tool: 'web', title: `Search the web: ${oneLine(String(input.query ?? ''), 90)}` };
    case 'Task':
    case 'Agent':
      return { tool: 'agent', title: `Subagent: ${oneLine(String(input.description ?? input.prompt ?? ''), 90)}` };
    case 'TodoWrite':
      return { tool: 'plan', title: 'Update the plan' };
    case 'ToolSearch':
      return { tool: 'tool', title: 'Load tools' };
    default:
      if (name.startsWith('mcp__omnibots_computer__')) return { tool: 'computer', title: computerTitle(name.slice('mcp__omnibots_computer__'.length), input) };
      return { tool: name.startsWith('mcp__') ? 'mcp' : 'tool', title: name.replace(/^mcp__/, '').replace(/__/g, ' · '), detail: clip(JSON.stringify(input), 1500) };
  }
}

function resultText(content: unknown): string {
  const text = typeof content === 'string' ? content
    : Array.isArray(content) ? content.map((c: any) => (c?.type === 'text' ? c.text : '')).filter(Boolean).join('\n')
    : '';
  // Claude Code adds "[Image: source: /path]" notes for images; omnibots shows the image itself.
  return text.replace(/\[Image: source: [^\]]*\]/g, '').replace(/\[image\]/g, '').trim();
}

export class ClaudeAdapter implements AgentAdapter {
  readonly id = 'claude' as const;

  async describe(): Promise<AgentDescriptor> {
    const bin = await findBin('claude');
    return {
      id: this.id,
      name: 'Claude Code',
      vendor: 'Anthropic',
      available: !!bin,
      unavailableReason: bin ? undefined : 'Claude Code is not installed on this Mac',
      models: MODELS,
      defaultModel: process.env.OMNIBOTS_CLAUDE_MODEL ?? 'claude-opus-5-5',
      defaultEffort: process.env.OMNIBOTS_CLAUDE_EFFORT ?? 'medium',
    };
  }

  startTurn(opts: TurnOptions, sink: TurnSink): RunningTurn {
    const abort = new AbortController();
    let cancelled = false;
    let q: ReturnType<typeof query> | null = null;

    const canUseTool: CanUseTool = async (toolName, input, ctx): Promise<PermissionResult> => {
      // Computer use was switched on for this chat by the user: its actions don't need one-by-one approval.
      if (opts.computer && toolName.startsWith(`mcp__${opts.computer.name}__`)) return { behavior: 'allow', updatedInput: input };
      if (toolName === 'AskUserQuestion') {
        return { behavior: 'deny', message: 'The user is on a remote dashboard that cannot show this dialog. Ask your question in plain text in your reply instead.' };
      }
      const d = describeTool(toolName, input as Record<string, any>);
      const decision = await sink.requestApproval(
        {
          kind: d.tool === 'command' ? 'command' : d.tool === 'edit' ? 'edit' : 'tool',
          title: d.tool === 'command' ? 'Run a command' : ctx.title ?? d.title,
          detail: d.tool === 'command' ? String((input as any).command ?? '') : d.detail ?? (ctx.title ? d.title : undefined),
          reason: ctx.decisionReason,
          allowSession: !!ctx.suggestions?.length,
        },
        ctx.signal,
      );
      if (decision.decision === 'allow') return { behavior: 'allow', updatedInput: input };
      if (decision.decision === 'allow_session') return { behavior: 'allow', updatedInput: input, updatedPermissions: ctx.suggestions };
      return { behavior: 'deny', message: 'The user declined this action from omnibots.' };
    };

    const done = (async (): Promise<TurnResult> => {
      const claudePath = await findBin('claude');
      if (!claudePath) throw new Error('Claude Code is not installed on this Mac');

      // With images attached, send one user message with image blocks; otherwise plain text.
      const text = promptWithFiles(opts);
      const images = (opts.attachments ?? []).filter((a) => a.image);
      const prompt: string | AsyncIterable<SDKUserMessage> = images.length
        ? (async function* () {
            yield {
              type: 'user',
              parent_tool_use_id: null,
              message: {
                role: 'user',
                content: [
                  ...images.map((a) => ({
                    type: 'image' as const,
                    source: { type: 'base64' as const, media_type: a.mime as 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp', data: readFileSync(a.path).toString('base64') },
                  })),
                  { type: 'text' as const, text },
                ],
              },
            } as SDKUserMessage;
          })()
        : text;

      q = query({
        prompt,
        options: {
          cwd: opts.cwd,
          model: opts.model && opts.model !== 'default' ? opts.model : undefined,
          effort: EFFORTS.includes(opts.effort as EffortLevel) ? (opts.effort as EffortLevel) : undefined,
          resume: opts.resumeId ?? undefined,
          // Auto: Claude Code's classifier approves safe actions itself and only asks (via canUseTool) when it can't decide.
          permissionMode: opts.access === 'auto' ? 'auto' : 'default',
          canUseTool,
          includePartialMessages: true,
          abortController: abort,
          pathToClaudeCodeExecutable: claudePath,
          additionalDirectories: opts.attachments?.length ? [UPLOADS_DIR] : undefined,
          ...(opts.computer
            ? {
                mcpServers: { [opts.computer.name]: { type: 'stdio' as const, command: opts.computer.command, args: opts.computer.args, env: opts.computer.env } },
                allowedTools: [`mcp__${opts.computer.name}`],
                systemPrompt: { type: 'preset' as const, preset: 'claude_code' as const, append: opts.computer.instructions },
              }
            : {}),
        },
      });

      // Streamed text arrives as deltas keyed by (message id, block index); the finished
      // assistant message then carries the full text. Match them up in order.
      let currentMsg = '';
      const openText = new Map<string, string[]>();
      let result: TurnResult | null = null;

      for await (const m of q as AsyncIterable<SDKMessage>) {
        const msg = m as any;
        switch (msg.type) {
          case 'system':
            if (msg.subtype === 'init') sink.event({ type: 'session', sessionId: msg.session_id });
            break;

          case 'stream_event': {
            if (msg.parent_tool_use_id) break;
            const ev = msg.event;
            if (ev.type === 'message_start') currentMsg = ev.message.id;
            else if (ev.type === 'content_block_start' && ev.content_block?.type === 'text') {
              const itemId = `${currentMsg}:${ev.index}`;
              openText.set(currentMsg, [...(openText.get(currentMsg) ?? []), itemId]);
            } else if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
              sink.event({ type: 'text_delta', itemId: `${currentMsg}:${ev.index}`, delta: ev.delta.text });
            }
            break;
          }

          case 'assistant': {
            const msgId: string = msg.message.id;
            for (const block of msg.message.content ?? []) {
              if (block.type === 'text' && !msg.parent_tool_use_id) {
                const queue = openText.get(msgId) ?? [];
                const itemId = queue.shift() ?? `${msgId}:${Math.random().toString(36).slice(2, 8)}`;
                openText.set(msgId, queue);
                sink.event({ type: 'text', itemId, text: block.text });
              } else if (block.type === 'tool_use') {
                const d = describeTool(block.name, block.input ?? {});
                sink.event({ type: 'tool', itemId: block.id, tool: d.tool, title: d.title, detail: d.detail, status: 'running' });
              }
            }
            break;
          }

          case 'user': {
            const content = msg.message?.content;
            if (!Array.isArray(content)) break;
            for (const block of content) {
              if (block?.type !== 'tool_result') continue;
              const text = resultText(block.content);
              const declined = block.is_error && /declined this action from omnibots|user doesn't want/i.test(text);
              const ev: AgentEvent = {
                type: 'tool', itemId: block.tool_use_id, tool: '', title: '',
                status: declined ? 'declined' : block.is_error ? 'failed' : 'done',
                output: clip(text, 4000),
              };
              sink.event(ev);
            }
            break;
          }

          case 'result':
            result = {
              status: msg.subtype === 'success' && !msg.is_error ? 'completed' : cancelled ? 'interrupted' : 'failed',
              error: msg.subtype === 'success' ? (msg.is_error ? String(msg.result ?? 'Claude Code reported an error') : undefined) : msg.subtype.replace(/_/g, ' '),
              costUsd: msg.total_cost_usd,
              costIsCumulative: true, // the SDK reports the session's running total
              durationMs: msg.duration_ms,
            };
            break;
        }
      }
      return result ?? { status: cancelled ? 'interrupted' : 'failed', error: cancelled ? undefined : 'Claude Code ended without a result' };
    })();

    return {
      done: done.catch((err: Error): TurnResult => (cancelled ? { status: 'interrupted' } : { status: 'failed', error: err.message })),
      // The graceful interrupt gets 4 s; then the abort ends the Claude Code process, so the stop always lands.
      cancel: async (): Promise<CancelOutcome> => {
        cancelled = true;
        const graceful = q ? Promise.resolve(q.interrupt()).catch(() => {}) : Promise.resolve();
        await Promise.race([graceful, new Promise((r) => setTimeout(r, 4000))]);
        abort.abort();
        return { accepted: true };
      },
    };
  }
}
