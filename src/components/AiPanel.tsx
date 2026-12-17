import { useEffect, useRef, useState } from 'react';
import { readSnapshot, reviewPrompt, saveSnapshot, sessionFromFile, sinceLastTurn } from '../logic/ai/context';
import { logDiagnostic } from '../diagnostics';
import { completeWithProxy, loadModels, preferredModel, previewAssistantNote, usesModelProxy, DEFAULT_MODEL } from '../logic/ai/client';
import { MAX_TOOL_TURNS, runToolLoop, type ChatMessage } from '../logic/ai/loop';
import { compactToolResults, modelHistory } from '../logic/ai/history';
import { MOCK_MODEL_ID, mockAssistant } from '../logic/ai/mock';
import { systemPrompt } from '../logic/ai/prompt';
import { executeTool, sessionWorking, TOOLS, type AiSession } from '../logic/ai/tools';
import { useStore } from '../store';

const historyKey = (planId: string) => 'ledgerline.ai.messages.v2.' + planId;

function preference(key: string, fallback: number) {
  try {
    return Number(localStorage.getItem('ledgerline.ai.' + key)) || fallback;
  } catch {
    return fallback;
  }
}

function loadHistory(planId?: string): ChatMessage[] {
  try {
    if (!planId) return [];
    const raw = localStorage.getItem(historyKey(planId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item === 'object' && typeof (item as ChatMessage).role === 'string') as ChatMessage[];
  } catch {
    return [];
  }
}

function saveHistory(planId: string, messages: ChatMessage[]): void {
  const clipped = modelHistory(messages, 200).map((message) => {
    if (message.role === 'tool' && typeof message.content === 'string' && message.content.length > 4000) {
      return { ...message, content: `${message.content.slice(0, 4000)}...` };
    }
    return message;
  });
  try {
    localStorage.setItem(historyKey(planId), JSON.stringify(clipped));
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

export function AiPanel({ onClose, visible }: { visible: boolean; onClose: () => void }) {
  const store = useStore();
  const storeRef = useRef(store);
  storeRef.current = store;
  const [messages, setMessages] = useState<ChatMessage[]>(() => loadHistory(store.planFile?.planId));
  const [prompt, setPrompt] = useState('Slide the first project by 3 days');
  const [model, setModel] = useState(MOCK_MODEL_ID);
  const [models, setModels] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const [statusLine, setStatusLine] = useState('');
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const [activity, setActivity] = useState<string[]>([]);
  const [width, setWidth] = useState(() => preference('width', 360));
  const [limit, setLimit] = useState(() => String(preference('turns', MAX_TOOL_TURNS)));
  const maxTurns = Math.min(60, Math.max(1, Math.round(Number(limit) || 1)));
  const [capped, setCapped] = useState(false);
  const batch = useRef({ maxTurns, model, changed: false, reviewed: false });
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--assistant-width', width + 'px');
    try {
      localStorage.setItem('ledgerline.ai.width', String(width));
      localStorage.setItem('ledgerline.ai.turns', String(maxTurns));
    } catch {
      // Preferences are optional.
    }
    return () => { root.style.removeProperty('--assistant-width'); };
  }, [width, maxTurns]);
  const active = useRef<{ controller: AbortController; revision: number } | null>(null);
  useEffect(() => () => {
    active.current?.controller.abort();
    active.current = null;
  }, []);
  useEffect(() => {
    const run = active.current;
    if (run && !store.isCurrentRevision(run.revision)) run.controller.abort();
  }, [store]);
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
  }, [messages, activity, statusLine, visible]);

  async function send(resume = false) {
    const text = prompt.trim();
    const file = store.planFile;
    if ((!resume && !text) || running || active.current) return;
    if (!file?.planId) {
      setError('Load a plan before asking the assistant.');
      return;
    }
    if (!resume) batch.current = { maxTurns, model, changed: false, reviewed: false };
    const requestState = batch.current;
    setCapped(false);
    sessionRef.current = sessionFromFile(file);
    const run = { controller: new AbortController(), revision: store.revision };
    active.current = run;
    const stale = () => !store.isCurrentRevision(run.revision);
    setError('');
    setActivity([]);
    const history = messages.filter((message) => message.role !== 'system');
    const changes = sinceLastTurn(readSnapshot(file.planId), file);
    const conversation = resume ? history : [...history, { role: 'user', userText: text, content: changes + text }];
    setMessages(conversation);
    if (!resume) setPrompt('');
    setRunning(true);
    const result = await runToolLoop({
      model: requestState.model,
      maxTurns: requestState.maxTurns,
      review: () => {
        if (!requestState.changed || requestState.reviewed || !sessionRef.current) return;
        requestState.reviewed = true;
        return reviewPrompt(sessionRef.current);
      },
      messages: [
        { role: 'system', content: systemPrompt(sessionWorking(sessionRef.current)) + (resume && changes ? `\n${changes}` : '') },
        ...compactToolResults(modelHistory(conversation)),
      ],
      tools: TOOLS,
      shouldStop: () => run.controller.signal.aborted || stale(),
      onStatus: setStatusLine,
      complete: (request) => (request.model === MOCK_MODEL_ID ? Promise.resolve(mockAssistant(request.messages)) : completeWithProxy(request, run.controller.signal)),
      execute: (name, args) => {
        const current = sessionRef.current;
        if (!current) return JSON.stringify({ ok: false, error: 'No plan is open.' });
        const outcome = executeTool(current, name, args);
        if (outcome.changed && outcome.draft) {
          const revision = store.saveAiDraft(outcome.draft, run.revision);
          if (revision === null) throw new Error('Plan changed during request.');
          run.revision = revision;
        }
        sessionRef.current = { committed: current.committed, draft: outcome.draft };
        if (outcome.changed) requestState.changed = true;
        const hint = argHint(args);
        setActivity((items) => [...items, `${name}${hint ? ` · ${hint}` : ''} · ${toolBrief(outcome.content)}`].slice(-12));
        return outcome.content;
      },
    });
    if (active.current !== run) return;
    active.current = null;
    setRunning(false);
    if (stale()) {
      setStatusLine('The plan changed during this request. I stopped to preserve your edits. Send again to continue.');
      return;
    }
    const next = result.messages.filter((message) => message.role !== 'system');
    setMessages(next);
    saveHistory(file.planId, next);
    saveSnapshot(file.planId, sessionRef.current);
    setCapped(result.stop === 'cap');
    if (result.stop === 'error') {
      const message = result.error ?? 'The assistant stopped on an error.';
      setError(message);
      setStatusLine(message);
    } else if (result.stop === 'cap') {
      const message = `Stopped after ${requestState.maxTurns} turns.`;
      setStatusLine(message);
      logDiagnostic(message, 'info');
    } else if (result.stop === 'stopped') {
      setStatusLine('Stopped. Review any draft the assistant already proposed.');
    }
    const draftNow = sessionRef.current?.draft;
    if (result.stop !== 'cap' && draftNow && draftNow.edits.length > 0) storeRef.current.reviewDraft(draftNow.id);
  }

  if (!visible) return null;
  return (
    <aside id="ai-panel" className="ai-panel" data-testid="ai-panel" aria-label="Planning assistant">
      <div className="ai-resize" title="Resize assistant"
        onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            setWidth(Math.round(Math.max(280, Math.min(window.innerWidth * 0.6, window.innerWidth - event.clientX))));
          }
        }}
      />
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
      <label>Max turns <input type="number" min={1} max={60} value={limit}
        onChange={(event) => setLimit(event.target.value)} onBlur={() => setLimit(String(maxTurns))} /></label>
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
        {capped && <button type="button" onClick={() => void send(true)}>Continue</button>}
        <button type="button" className="primary" data-testid="ai-send" disabled={running || !prompt.trim()} onClick={() => void send()}>
          Send
        </button>
        <button type="button" data-testid="ai-stop" disabled={!running} onClick={() => { active.current?.controller.abort(); setStatusLine('Stopping…'); }}>
          Stop
        </button>
        <button
          type="button"
          disabled={running}
          data-testid="ai-clear"
          onClick={() => {
            setMessages([]);
            setActivity([]);
            setCapped(false);
            if (store.planFile?.planId) {
              saveSnapshot(store.planFile.planId, null);
              saveHistory(store.planFile.planId, []);
            }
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
  if (message.role === 'user') {
    const content = message.content ?? '';
    if (message.appReview || (!message.userText && content.startsWith('Check the draft, fix problems with tools if needed, then summarize for user approval.\nvalidate_plan:'))) {
      return <small className="muted">App: asked the assistant to check the draft</small>;
    }
    const text = message.userText ?? content.replace(/^\[Since your last turn\]\n[\s\S]*?\n\n/, '');
    return <p className="ai-msg user">{text}</p>;
  }
  if (message.role !== 'assistant') return null;
  return <p className={`ai-msg ${message.role}`}>{typeof message.content === 'string' ? message.content : ''}</p>;
}
