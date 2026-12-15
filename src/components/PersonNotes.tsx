export function PersonNotesMark({ personId, notes, compact = false }: { personId: string; notes?: string; compact?: boolean }) {
  const text = notes?.trim();
  if (!text) return null;
  if (compact) {
    return <i className="notes-dot" data-testid={`person-notes-${personId}`} title={text} aria-label={`Notes: ${text}`} />;
  }
  return (
    <span className="notes-mark" data-testid={`person-notes-${personId}`} title={text}>
      Notes
    </span>
  );
}
