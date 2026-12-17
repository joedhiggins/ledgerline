import { useState } from 'react';
import { useStore } from '../store';
import { ledgerlineBytes, loadSnapshots, saveSnapshots } from '../storage';
import { createSnapshot, mergeSnapshots, pruneSnapshots, serializeHistory, type Snapshot } from '../logic/snapshots';
import { downloadText } from '../logic/download';

export const storageError = 'Could not access saved versions. Browser storage may be blocked or full. Export history or prune older versions to free space.';

export function SavedVersions() {
  const store = useStore();
  const file = store.planFile!;
  const id = file.planId!;
  const [history, setHistory] = useState(() => {
    try {
      return { items: loadSnapshots(id), bytes: ledgerlineBytes() };
    } catch {
      return null;
    }
  });
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [restore, setRestore] = useState<Snapshot>();
  const [backup, setBackup] = useState(true);
  const [keep, setKeep] = useState('5');
  if (!history) return <p role="alert">{storageError}</p>;
  const { items, bytes } = history;
  const count = Number(keep);

  function persist(next: Snapshot[]) {
    try {
      saveSnapshots(id, next);
      setHistory({ items: next, bytes: ledgerlineBytes() });
      setError('');
      return true;
    } catch {
      setError(storageError);
      return false;
    }
  }

  function save(title: string, description?: string) {
    return persist(mergeSnapshots(items, [createSnapshot(file, title, description)]));
  }

  if (restore) return <>
    <p>Restore “{restore.name}” over the committed plan? Drafts will be kept and any open draft will close. You can undo the restore.</p>
    <label><input type="checkbox" data-testid="snapshot-save-first" checked={backup} onChange={event => setBackup(event.target.checked)} /> Save current plan as a snapshot first</label>
    {error && <p role="alert">{error}</p>}
    <div className="dialog-actions">
      <button onClick={() => setRestore(undefined)}>Cancel</button>
      <button className="primary" data-testid="snapshot-restore-confirm" onClick={() => {
        if (!backup || save(`Before restoring ${restore.name}`)) store.restoreSnapshot(restore);
      }}>Restore</button>
    </div>
  </>;

  return <section className="versions">
    <form onSubmit={event => {
      event.preventDefault();
      if (name.trim() && save(name, note)) {
        setName('');
        setNote('');
      }
    }}>
      <label>Name<input data-testid="snapshot-name" required value={name} onChange={event => setName(event.target.value)} /></label>
      <label>Note (optional)<textarea data-testid="snapshot-note" value={note} onChange={event => setNote(event.target.value)} /></label>
      <button className="primary" data-testid="snapshot-save" disabled={!name.trim()}>Save snapshot</button> of the committed plan
    </form>
    <div data-testid="storage-meter">
      Ledgerline storage · {bytes < 1048576 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(2)} MB`} of ~5 MB
      <meter max={5242880} value={bytes} aria-label="Ledgerline storage" />
      {bytes >= 4194304 && <strong role="alert">Storage is nearly full. Export history before pruning.</strong>}
    </div>
    <div className="version-actions">
      <button data-testid="export-history" disabled={!items.length} onClick={() => downloadText('ledgerline-history.json', serializeHistory(items), 'application/json')}>Export history</button>
      <label>Keep newest <input type="number" min="1" value={keep} onChange={event => setKeep(event.target.value)} /></label>
      <button data-testid="prune-snapshots" disabled={!Number.isInteger(count) || count < 1 || count >= items.length} onClick={() => {
        if (window.confirm(`Delete the oldest ${items.length - count} saved versions? This cannot be undone.`)) persist(pruneSnapshots(items, count));
      }}>Prune old versions</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {!items.length && <p>No saved versions yet.</p>}
    {items.map(item => <article key={item.id} data-testid="snapshot-item">
      <strong>{item.name}</strong> · {new Date(item.timestamp).toLocaleString()}
      {item.note && <p>{item.note}</p>}
      <div className="version-actions">
        <button data-testid="snapshot-compare-current" onClick={() => store.compareSnapshots(item)}>Compare with current plan</button>
        <select data-testid="snapshot-compare-other" aria-label="Compare with another snapshot" disabled={items.length < 2} value="" onChange={event => store.compareSnapshots(item, items.find(other => other.id === event.target.value))}>
          <option value="" disabled>Compare with another…</option>
          {items.filter(other => other !== item).map(other => <option key={other.id} value={other.id}>{other.name} · {new Date(other.timestamp).toLocaleString()}</option>)}
        </select>
        <button data-testid="snapshot-restore" onClick={() => { setBackup(true); setRestore(item); }}>Restore</button>
        <button className="danger" data-testid="snapshot-delete" onClick={() => {
          if (window.confirm(`Delete “${item.name}”? This cannot be undone.`)) persist(items.filter(other => other !== item));
        }}>Delete</button>
      </div>
    </article>)}
    <button onClick={store.closeDialog}>Close</button>
  </section>;
}
