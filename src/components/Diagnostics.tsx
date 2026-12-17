import { useRef, useState, useSyncExternalStore } from 'react';
import { formatDiagnostics, getDiagnosticsSnapshot, subscribeDiagnostics } from '../diagnostics';

async function copyText(text: string, area: HTMLTextAreaElement | null): Promise<string> {
  try {
    if (navigator.clipboard?.writeText) {
      const write = navigator.clipboard.writeText(text);
      const timeout = new Promise<never>((_resolve, reject) => {
        window.setTimeout(() => reject(new Error('clipboard timeout')), 700);
      });
      await Promise.race([write, timeout]);
      return 'Copied.';
    }
  } catch {
    // A locked-down browser often rejects or never answers the clipboard API. The log stays selected.
  }
  if (!area) return 'Clipboard is blocked. Select the log and copy it manually.';
  area.focus();
  area.select();
  try {
    if (document.execCommand('copy')) return 'Copied.';
  } catch {
    // The selection is in place for a manual copy.
  }
  return 'Clipboard is blocked. The log is selected so you can copy it manually.';
}

export function DiagnosticsPanel({ onClose }: { onClose?: () => void }) {
  const snapshot = useSyncExternalStore(subscribeDiagnostics, getDiagnosticsSnapshot, getDiagnosticsSnapshot);
  const [open, setOpen] = useState(false);
  const [copyNote, setCopyNote] = useState('');
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const report = formatDiagnostics(snapshot);
  const savedLine = report.split('\n').find((line) => line.startsWith('Last save:')) ?? 'Last save: none';
  const storageLine = report.split('\n').find((line) => line.startsWith('Storage available:')) ?? 'Storage available: no';
  const versionLine = report.split('\n').find((line) => line.startsWith('Version:')) ?? '';
  const commitLine = report.split('\n').find((line) => line.startsWith('Commit:')) ?? '';
  const bundleLine = report.split('\n').find((line) => line.startsWith('Bundle:')) ?? '';

  async function copy() {
    setCopyNote(await copyText(report, areaRef.current));
  }

  return (
    <>
      {!onClose && <button
        type="button"
        className="ghost"
        aria-expanded={open}
        aria-controls="diagnostics-panel"
        data-testid="diagnostics-toggle"
        onClick={() => {
          setCopyNote('');
          setOpen((current) => !current);
        }}
      >
        Diagnostics{snapshot.errorCount > 0 ? ` (${snapshot.errorCount})` : ''}
      </button>}
      {(onClose || open) && (
        <section id="diagnostics-panel" className="diag-panel" role="region" aria-label="Diagnostics" data-testid="diagnostics-panel">
          <header>
            <strong>Diagnostics</strong>
            <button type="button" onClick={onClose ?? (() => setOpen(false))}>Close</button>
          </header>
          <p>{versionLine}. {commitLine}. {bundleLine}.</p>
          <p>{storageLine}. {savedLine}. Errors: {snapshot.errorCount}.</p>
          <p className="muted">This log stays in this tab. It is not uploaded.</p>
          <textarea
            ref={areaRef}
            readOnly
            spellCheck={false}
            aria-label="Diagnostics log"
            data-testid="diagnostics-log"
            value={report}
          />
          <div className="diag-actions">
            <button type="button" data-testid="diagnostics-copy" onClick={() => void copy()}>Copy</button>
            {copyNote && <span role="status">{copyNote}</span>}
          </div>
        </section>
      )}
    </>
  );
}
