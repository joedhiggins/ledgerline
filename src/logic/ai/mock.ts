import type { ChatMessage } from './loop';

export const MOCK_MODEL_ID = 'mock';

function callsNamed(messages: ChatMessage[]): string[] {
  return messages.flatMap((message) => message.tool_calls?.map((call) => call.function.name) ?? []);
}

function toolCall(messages: ChatMessage[], name: string, args: unknown): ChatMessage {
  const n = messages.filter((message) => message.role === 'assistant').length + 1;
  return {
    role: 'assistant',
    content: null,
    tool_calls: [
      {
        id: `mock-${n}-${name}`,
        type: 'function',
        function: { name, arguments: JSON.stringify(args) },
      },
    ],
  };
}

/**
 * Scripted stand-in for the model. A slide request lists projects, slides the
 * first one, then stops with a short reply. Anything else reads the summary.
 */
function currentTurn(messages: ChatMessage[]): ChatMessage[] {
  let start = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === 'user') {
      start = index;
      break;
    }
  }
  return messages.slice(start);
}

export function mockAssistant(messages: ChatMessage[]): ChatMessage {
  const turn = currentTurn(messages);
  const user = [...turn].reverse().find((message) => message.role === 'user');
  const content = typeof user?.content === 'string' ? user.content : '';
  const text = content.startsWith('[Since your last turn]') ? content.slice(content.indexOf('\n\n') + 2) : content;
  if (text.startsWith('Check the draft, fix problems')) return { role: 'assistant', content: 'Draft validation is ready. Review the proposed changes before applying.' };
  const wantsSlide = /slide|shift|move/i.test(text);
  const dayMatch = text.match(/(-?\d+)\s*day/i);
  const parsedDays = dayMatch ? Number(dayMatch[1]) : 3;
  const days = Number.isFinite(parsedDays) && parsedDays !== 0 ? Math.max(-30, Math.min(30, parsedDays)) : 3;
  const names = callsNamed(turn);
  const lastTool = [...turn].reverse().find((message) => message.role === 'tool');

  if (wantsSlide) {
    if (!names.includes('list_projects')) return toolCall(messages, 'list_projects', { page: 1, pageSize: 5 });
    if (!names.includes('slide_project')) {
      let projectId = '';
      try {
        const parsed = JSON.parse(typeof lastTool?.content === 'string' ? lastTool.content : '{}') as { items?: { id?: string }[] };
        projectId = parsed.items?.[0]?.id ?? '';
      } catch {
        projectId = '';
      }
      if (!projectId) return { role: 'assistant', content: 'I could not find a project to slide. Nothing was changed.' };
      return toolCall(messages, 'slide_project', { projectId, deltaDays: days });
    }
    return {
      role: 'assistant',
      content: `I proposed a ${days}-day slide in a draft. Review it before anything is applied.`,
    };
  }

  if (!names.includes('get_plan_summary')) return toolCall(messages, 'get_plan_summary', {});
  return {
    role: 'assistant',
    content: 'I read the plan summary. Say what you want to change and I will put it in a draft for review.',
  };
}
