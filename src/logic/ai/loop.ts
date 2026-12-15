export const MAX_TOOL_TURNS = 8;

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

function toolCallsOf(message: ChatMessage): ToolCall[] {
  const raw = message.tool_calls;
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : [raw as ToolCall];
  return list.filter((item) => item && typeof item.function?.name === 'string');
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
 * The assistant message is stored as the provider returned it.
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
}): Promise<LoopResult> {
  const maxTurns = options.maxTurns ?? MAX_TOOL_TURNS;
  const shouldStop = options.shouldStop ?? (() => false);
  const messages = [...options.messages];

  for (let turn = 1; turn <= maxTurns; turn += 1) {
    if (shouldStop()) {
      options.onStatus?.('Stopped.');
      return { messages, turns: turn - 1, stop: 'stopped' };
    }
    options.onStatus?.(`Turn ${turn} of ${maxTurns}: waiting for the model.`);
    let assistant: ChatMessage;
    try {
      assistant = await options.complete({
        model: options.model,
        messages,
        tools: options.tools,
        tool_choice: 'auto',
        stream: false,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The model request failed.';
      options.onStatus?.(message);
      return { messages, turns: turn - 1, stop: 'error', error: message };
    }
    if (!assistant || typeof assistant !== 'object') {
      const message = 'The model returned no message.';
      options.onStatus?.(message);
      return { messages, turns: turn, stop: 'error', error: message };
    }
    const calls = toolCallsOf(assistant);
    if (Array.isArray(assistant.tool_calls) || calls.length === 0) messages.push(assistant);
    else messages.push({ ...assistant, tool_calls: calls });

    if (calls.length === 0) {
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
