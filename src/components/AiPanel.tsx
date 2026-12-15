import { useEffect, useRef, useState } from 'react';
import { logDiagnostic } from '../diagnostics';
import { completeWithProxy, loadModels, preferredModel, previewAssistantNote, usesModelProxy, DEFAULT_MODEL } from '../logic/ai/client';
import { MAX_TOOL_TURNS, runToolLoop, type ChatMessage } from '../logic/ai/loop';
import { MOCK_MODEL_ID, mockAssistant } from '../logic/ai/mock';
import { systemPrompt } from '../logic/ai/prompt';
import { executeTool, sessionWorking, TOOLS, type AiSession } from '../logic/ai/tools';
import { stripPlanEnvelope } from '../logic/draft';
import { useStore } from '../store';

const STORAGE_KEY = 'ledgerline.ai.messages.v1';

function loadHistory(): ChatMessage[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item === 'object' && typeof (item as ChatMessage).role === 'string') as ChatMessage[];
  } catch {
    return [];
  }
}

function saveHistory(messages: ChatMessage[]): void {
  const clipped = messages.slice(-40).map((message) => {
    if (message.role === 'tool' && typeof message.content === 'string' && message.content.length > 4000) {
      return { ...message, content: `${message.content.slice(0, 4000)}...` };
    }
    return message;
  });
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(clipped));
  } catch {
    logDiagnostic('Could not store the assistant conversation in this browser.', 'error');
  }
}

function toolBrief(content: string): string {
  try {
    const parsed = JSON.parse(content) as { ok?: boolean; error?: string; summary?: string; changed?: boolean };
    if (parsed.ok === false) return parsed.error ?? 'failed';
    if (parsed.summary) return parsed.summary;
    return parsed.changed ? 'draft updated' : 'ok';
  } catch {
    return 'done';
  }
}

function argHint(args: unknown): string {
  if (!args || typeof args !== 'object') return '';
  return Object.entries(args as Record<string, unknown>)
    .filter(([, value]) => typeof value === 'string' || typeof value === 'number')
    .slice(0, 2)
    .map(([key, value]) => `${key} ${String(value)}`)
    .join(', ');
}

export function AiPanel({ onClose }: { onClose: () => void }) {
  const store = useStore();
  const storeRef = useRef(store);
  storeRef.current = store;
  const [messages, setMessages] = useState<ChatMessage[]>(() => loadHistory());
  const [prompt, setPrompt] = useState('Slide the first project by 3 days');
  const [model, setModel] = useState(MOCK_MODEL_ID);
  const [models, setModels] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const [statusLine, setStatusLine] = useState('');
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const [activity, setActivity] = useState<string[]>([]);
  const stopRef = useRef(false);
  const userPicked = useRef(false);
  const sessionRef = useRef<AiSession | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    if (!usesModelProxy()) {
      setNotice(previewAssistantNote());
      return;
    }
    void loadModels().then((list) => {
      if (cancelled) return;
      setModels(list.models);
      if (list.state === 'not-configured') setNotice('AI not configured');
      else if (list.state === 'error') setNotice(list.message);
      else setNotice('');
      setModel((current) => preferredModel(list.models, current, userPicked.current));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [messages, activity, statusLine]);

  async function send() {
    const text = prompt.trim();
    const file = store.planFile;
    if (!text || running) return;
    if (!file) {
      setError('Load a plan before asking the assistant.');
      return;
    }
    const committed = stripPlanEnvelope(file);
    const active = file.activeDraftId ? file.drafts?.find((item) => item.id === file.activeDraftId) ?? null : null;
    sessionRef.current = { committed, draft: active };
    stopRef.current = false;
    setError('');
    setActivity([]);
    const history = messages.filter((message) => message.role !== 'system');
    const visible = [...history, { role: 'user', content: text }];
    setMessages(visible);
    setPrompt('');
    setRunning(true);
    const result = await runToolLoop({
      model,
      messages: [
        { role: 'system', content: systemPrompt(sessionWorking(sessionRef.current)) },
        ...history,
        { role: 'user', content: text },
      ],
      tools: TOOLS,
      shouldStop: () => stopRef.current,
      onStatus: setStatusLine,
      complete: (request) => (model === MOCK_MODEL_ID ? Promise.resolve(mockAssistant(request.messages)) : completeWithProxy(request)),
      execute: (name, args) => {
        const current = sessionRef.current;
        if (!current) return JSON.stringify({ ok: false, error: 'No plan is open.' });
        const outcome = executeTool(current, name, args);
        sessionRef.current = { committed: current.committed, draft: outcome.draft };
        if (outcome.changed && outcome.draft) storeRef.current.saveAiDraft(outcome.draft);
        const hint = argHint(args);
        setActivity((items) => [...items, `${name}${hint ? ` · ${hint}` : ''} · ${toolBrief(outcome.content)}`].slice(-12));
        return outcome.content;
      },
    });
    const next = result.messages.filter((message) => message.role !== 'system');
    setMessages(next);
    saveHistory(next);
    setRunning(false);
    if (result.stop === 'error') {
      const message = result.error ?? 'The assistant stopped on an error.';
      setError(message);
      setStatusLine(message);
    } else if (result.stop === 'cap') {
      const message = `Stopped after ${MAX_TOOL_TURNS} tool turns. Review the draft.`;
      setStatusLine(message);
      logDiagnostic(message, 'info');
    } else if (result.stop === 'stopped') {
      setStatusLine('Stopped. Review any draft the assistant already proposed.');
    }
    const draftNow = sessionRef.current?.draft;
    if (draftNow && draftNow.edits.length > 0) storeRef.current.reviewDraft(draftNow.id);
  }

  return (
    <aside className="ai-panel" data-testid="ai-panel" aria-label="Planning assistant">
      <header>
        <strong>Assistant</strong>
        <button type="button" onClick={onClose}>Hide</button>
      </header>
      <p className="muted">Proposes a draft. Nothing is applied until you accept it in the review.</p>
      {notice && <p className="ai-notice" data-testid="ai-notice">{notice}</p>}
      <label className="field">
        Model
        <select
          data-testid="ai-model"
          value={model}
          onChange={(event) => {
            userPicked.current = true;
            setModel(event.target.value);
          }}
        >
          <option value={MOCK_MODEL_ID}>Mock (scripted)</option>
          {models.map((id) => (
            <option key={id} value={id}>{id === DEFAULT_MODEL ? `${id} (default)` : id}</option>
          ))}
        </select>
      </label>
      <div className="ai-log" ref={scroller} data-testid="ai-messages">
        {messages.length === 0 && <p className="muted">Ask for a summary or a date slide. The reply stays in this browser.</p>}
        {messages.map((message, index) => (
          <MessageView key={`${message.role}-${index}`} message={message} />
        ))}
        {activity.map((line) => (
          <p key={line} className="ai-tool" data-testid="ai-tool">{line}</p>
        ))}
      </div>
      <p className="ai-status" role="status" data-testid="ai-status">{statusLine}</p>
      {error && <p className="conflict" data-testid="ai-error">{error}</p>}
      <textarea
        data-testid="ai-prompt"
        value={prompt}
        rows={3}
        aria-label="Message to the assistant"
        disabled={running}
        onChange={(event) => setPrompt(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            void send();
          }
        }}
      />
      <div className="row-actions">
        <button type="button" className="primary" data-testid="ai-send" disabled={running || !prompt.trim()} onClick={() => void send()}>
          Send
        </button>
        <button type="button" data-testid="ai-stop" disabled={!running} onClick={() => { stopRef.current = true; setStatusLine('Stopping…'); }}>
          Stop
        </button>
        <button
          type="button"
          data-testid="ai-clear"
          onClick={() => {
            setMessages([]);
            setActivity([]);
            saveHistory([]);
          }}
        >
          Clear chat
        </button>
      </div>
    </aside>
  );
}

function MessageView({ message }: { message: ChatMessage }) {
  if (message.role === 'tool') {
    return <p className="ai-tool">{toolBrief(typeof message.content === 'string' ? message.content : '')}</p>;
  }
  if (message.role === 'assistant' && message.tool_calls && message.tool_calls.length > 0) {
    return (
      <div className="ai-msg assistant">
        {message.tool_calls.map((call) => (
          <p key={call.id} className="ai-tool" data-testid="ai-tool-call">{call.function.name}</p>
        ))}
        {message.content ? <p>{message.content}</p> : null}
      </div>
    );
  }
  if (message.role !== 'user' && message.role !== 'assistant') return null;
  return <p className={`ai-msg ${message.role}`}>{typeof message.content === 'string' ? message.content : ''}</p>;
}
