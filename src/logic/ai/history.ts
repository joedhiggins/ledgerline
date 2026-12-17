import type { ChatMessage } from './loop';

// Keep a suffix of user turns. A single active turn can exceed the soft limit.
// Discard incomplete tool groups so a stopped request cannot poison the next one.
export function modelHistory(messages: ChatMessage[], limit = 40): ChatMessage[] {
  const turns: ChatMessage[][] = [];
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i]!;
    if (message.role === 'user' && !message.appReview) turns.push([]);
    const turn = turns.at(-1);
    if (!turn || !['user', 'assistant'].includes(message.role)) continue;
    const calls = message.tool_calls;
    if (!calls?.length) {
      turn.push(message);
      continue;
    }
    const pending = new Set(calls.map(call => call.id));
    if (pending.size !== calls.length) continue;
    const replies = messages.slice(i + 1, i + 1 + calls.length);
    if (replies.length !== calls.length || !replies.every(reply =>
      reply.role === 'tool' && reply.tool_call_id && pending.delete(reply.tool_call_id))) continue;
    turn.push(message, ...replies);
    i += replies.length;
  }
  let start = turns.length;
  let size = 0;
  while (start > 0) {
    size += turns[start - 1]!.length;
    if (size > limit && start < turns.length) break;
    start--;
  }
  return turns.slice(start).flat();
}

export function compactToolResults(messages: ChatMessage[], keepTurns = 2, maxChars = 400): ChatMessage[] {
  let cutoff = messages.length;
  while (cutoff > 0 && keepTurns > 0) {
    const message = messages[--cutoff]!;
    if (message.role === 'user' && !message.appReview) keepTurns--;
  }
  return messages.map((message, index) =>
    index < cutoff && message.role === 'tool' && message.content && message.content.length > maxChars
      ? { ...message, content: message.content.slice(0, maxChars) + ' [older tool result trimmed]' }
      : message);
}
