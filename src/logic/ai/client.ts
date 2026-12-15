import { buildInfo } from '../../build-info';
import { logDiagnostic } from '../../diagnostics';
import type { ChatMessage, LoopRequest } from './loop';
import { MOCK_MODEL_ID } from './mock';

export const DEFAULT_MODEL = 'gemini-4-neon-withtools';

/** The public site has no proxy. Only the offline server exposes /api. */
export function usesModelProxy(): boolean {
  return buildInfo.offline === true;
}

export function previewAssistantNote(): string {
  return 'The model connection is only available in the local served build. Mock mode runs a scripted tool loop on this page so you can review a draft.';
}

export function readableApiError(status: number, body: string): string {
  const text = body.replace(/\s+/g, ' ').trim();
  if (!text) return `The model request failed (${status}).`;
  try {
    const parsed = JSON.parse(body) as { error?: unknown };
    const error = parsed.error;
    if (typeof error === 'string' && error.trim()) return error.trim();
    if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
      return error.message.trim() || text.slice(0, 500);
    }
  } catch {
    // The body is already the message.
  }
  return text.length > 500 ? `${text.slice(0, 500)}...` : text;
}

export interface ModelList {
  state: 'ready' | 'not-configured' | 'error';
  models: string[];
  message: string;
}

function modelIds(payload: unknown): string[] {
  const list = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as { data?: unknown }).data)
      ? (payload as { data: unknown[] }).data
      : payload && typeof payload === 'object' && Array.isArray((payload as { models?: unknown }).models)
        ? (payload as { models: unknown[] }).models
        : [];
  const ids: string[] = [];
  for (const item of list) {
    if (typeof item === 'string' && item.trim()) ids.push(item.trim());
    else if (item && typeof item === 'object') {
      const record = item as { id?: unknown; name?: unknown };
      const id = typeof record.id === 'string' ? record.id : typeof record.name === 'string' ? record.name : '';
      if (id.trim()) ids.push(id.trim());
    }
  }
  return [...new Set(ids)];
}

export async function loadModels(): Promise<ModelList> {
  if (!usesModelProxy()) {
    return { state: 'ready', models: [], message: previewAssistantNote() };
  }
  try {
    const response = await fetch('/api/models', { headers: { Accept: 'application/json' } });
    const body = await response.text();
    if (response.status === 503) {
      const message = readableApiError(response.status, body);
      logDiagnostic(message === 'AI not configured' ? 'AI not configured.' : message, 'info');
      return { state: 'not-configured', models: [], message: 'AI not configured' };
    }
    if (!response.ok) {
      const message = readableApiError(response.status, body);
      logDiagnostic(`Model list failed. ${message}`, 'error');
      return { state: 'error', models: [], message };
    }
    const models = modelIds(JSON.parse(body) as unknown);
    return { state: 'ready', models, message: '' };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not reach the model list.';
    logDiagnostic(`Model list failed. ${message}`, 'error');
    return { state: 'error', models: [], message };
  }
}

export function preferredModel(models: string[], current: string, userPicked: boolean): string {
  if (userPicked) return current;
  if (models.includes(DEFAULT_MODEL)) return DEFAULT_MODEL;
  return models[0] ?? MOCK_MODEL_ID;
}

export async function completeWithProxy(request: LoopRequest): Promise<ChatMessage> {
  const response = await fetch('/api/chat', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  const body = await response.text();
  if (!response.ok) {
    const message = readableApiError(response.status, body);
    logDiagnostic(`Assistant request failed. ${message}`, 'error');
    throw new Error(message);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body) as unknown;
  } catch {
    logDiagnostic('Assistant request failed. The server did not return JSON.', 'error');
    throw new Error('The server did not return JSON.');
  }
  const message = parsed && typeof parsed === 'object'
    ? (parsed as { choices?: { message?: ChatMessage }[] }).choices?.[0]?.message
    : undefined;
  if (!message || typeof message !== 'object') {
    logDiagnostic('Assistant request failed. The model returned no message.', 'error');
    throw new Error('The model returned no message.');
  }
  return message;
}
