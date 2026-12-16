import { uid } from '../format';

export const MAX_TOOL_TURNS = 20;

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

/** A chat message. Extra fields are kept so a provider can round-trip signatures. */
export interface ChatMessage {
  role: string;
  content?: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  appReview?: boolean;
  userText?: string;
  [key: string]: unknown;
}

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface LoopRequest {
  model: string;
  messages: ChatMessage[];
  tools: ToolDefinition[];
  tool_choice: 'auto';
  stream: false;
}

export interface LoopResult {
  messages: ChatMessage[];
  turns: number;
  stop: 'done' | 'cap' | 'stopped' | 'error';
  error?: string;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function normalizeAssistant(raw: unknown): ChatMessage {
  const root = record(raw);
  const choice = Array.isArray(root?.choices) ? record(root.choices[0]) : root;
  const msg = record(choice?.message) ?? choice;
  if (!msg || !('role' in msg || 'content' in msg || 'tool_calls' in msg || 'function_call' in msg)) {
    throw new Error('The model returned no message.');
  }
  const { tool_calls, function_call, content, ...extra } = msg;
  const parts = Array.isArray(content) ? content.map(record) : [];
  const text = typeof content === 'string' ? content : parts.map((part) =>
    typeof part?.text === 'string' ? part.text : '').join('');
  const answer: ChatMessage = { ...extra, role: 'assistant', content: text || null };
  if (text.trim() && (choice?.finish_reason ?? msg.finish_reason) === 'stop') return answer;

  const calls: ToolCall[] = [];
  function add(value: unknown, direct = false) {
    const item = record(value);
    const fn = record(item?.function) ?? (direct ? item : undefined);
    if (!fn || typeof fn.name !== 'string' || !fn.name.trim()) return;
    const args = fn.arguments ?? fn.input ?? fn.args ?? {};
    calls.push({
      ...item,
      type: 'function',
      id: typeof item?.id === 'string' && item.id ? item.id : uid('call'),
      function: { ...fn, name: fn.name, arguments: typeof args === 'string' ? args : JSON.stringify(args) },
    });
  }
  if (Array.isArray(tool_calls)) tool_calls.forEach((call) => add(call));
  else add(tool_calls, true);
  if (!calls.length) {
    for (const part of parts) {
      if (part?.functionCall) add(part.functionCall, true);
      else if (['tool_use', 'tool_call', 'function_call'].includes(String(part?.type))) add(part?.tool_call ?? part, true);
    }
  }
  if (!calls.length && (!text.trim() || choice?.finish_reason === 'function_call')) add(function_call ?? choice?.function_call ?? root?.function_call, true);
  if (calls.length) answer.tool_calls = calls;
  return answer;
}

function parseArgs(raw: unknown): { ok: true; value: unknown } | { ok: false; error: string } {
  if (raw == null || raw === '') return { ok: true, value: {} };
  if (typeof raw === 'object') return { ok: true, value: raw };
  if (typeof raw !== 'string') return { ok: false, error: 'Tool arguments must be a JSON object.' };
  try {
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch {
    return { ok: false, error: 'Tool arguments were not valid JSON.' };
  }
}

function clipContent(content: string): string {
  if (content.length <= 16000) return content;
  return `${content.slice(0, 16000)}...(truncated)`;
}

/**
 * One model request is a turn. Tool results go back on the next turn.
 * Normalize call formats while retaining provider metadata.
 */
export async function runToolLoop(options: {
  model: string;
  messages: ChatMessage[];
  tools: ToolDefinition[];
  complete: (request: LoopRequest) => Promise<ChatMessage>;
  execute: (name: string, args: unknown) => string;
  shouldStop?: () => boolean;
  onStatus?: (status: string) => void;
  maxTurns?: number;
  review?: () => string | undefined;
}): Promise<LoopResult> {
  const maxTurns = options.maxTurns ?? MAX_TOOL_TURNS;
  const shouldStop = options.shouldStop ?? (() => false);
  const messages = [...options.messages];

  let reviewed = false;
  for (let turn = 1; turn <= maxTurns; turn += 1) {
    if (shouldStop()) {
      options.onStatus?.('Stopped.');
      return { messages, turns: turn - 1, stop: 'stopped' };
    }
    options.onStatus?.(`Turn ${turn} of ${maxTurns}: waiting for the model.`);
    let assistant: ChatMessage;
    try {
      assistant = normalizeAssistant(await options.complete({
        model: options.model,
        messages: messages.map(({ appReview, userText, ...message }) => message),
        tools: options.tools,
        tool_choice: 'auto',
        stream: false,
      }));
    } catch (error) {
      if (shouldStop()) return { messages, turns: turn - 1, stop: 'stopped' };
      const message = error instanceof Error ? error.message : 'The model request failed.';
      options.onStatus?.(message);
      return { messages, turns: turn - 1, stop: 'error', error: message };
    }
    if (shouldStop()) return { messages, turns: turn, stop: 'stopped' };
    const calls = assistant.tool_calls ?? [];
    // Some proxies repeat the last tool call alongside the final answer.
    if (assistant.content?.trim() && calls.length && calls.every((call) =>
      messages.some((message) => message.role === 'tool' && message.tool_call_id === call.id))) {
      delete assistant.tool_calls;
    }
    messages.push(assistant);
    if (!assistant.tool_calls) {
      const review = !reviewed && options.review?.();
      if (review) {
        reviewed = true;
        messages.push({ role: 'user', content: review, appReview: true });
        continue;
      }
      options.onStatus?.('The model finished.');
      return { messages, turns: turn, stop: 'done' };
    }

    for (let index = 0; index < calls.length; index += 1) {
      if (shouldStop()) {
        options.onStatus?.('Stopped.');
        return { messages, turns: turn, stop: 'stopped' };
      }
      const call = calls[index]!;
      const name = call.function.name;
      options.onStatus?.(`Turn ${turn} of ${maxTurns}: ${name}`);
      const parsed = parseArgs(call.function.arguments);
      let content: string;
      if (!parsed.ok) content = JSON.stringify({ ok: false, error: parsed.error });
      else {
        try {
          content = options.execute(name, parsed.value);
        } catch (error) {
          const message = error instanceof Error ? error.message : 'The tool failed.';
          content = JSON.stringify({ ok: false, error: message });
        }
      }
      messages.push({
        role: 'tool',
        tool_call_id: call.id || `call-${turn}-${index}`,
        content: clipContent(content),
      });
    }
  }

  options.onStatus?.(`Stopped after ${maxTurns} tool turns.`);
  return { messages, turns: maxTurns, stop: 'cap' };
}
