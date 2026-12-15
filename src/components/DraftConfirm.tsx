import { draftConfirmReasons } from '../logic/ai/confirm';
import type { PlanDraft } from '../logic/draft';

export function draftApplyBlocked(draft: PlanDraft | null, confirmed: boolean): boolean {
  if (!draft) return false;
  return draftConfirmReasons(draft).length > 0 && !confirmed;
}

export function DraftConfirmControl({
  draft,
  confirmed,
  onConfirmed,
}: {
  draft: PlanDraft | null;
  confirmed: boolean;
  onConfirmed: (value: boolean) => void;
}) {
  if (!draft) return null;
  const reasons = draftConfirmReasons(draft);
  if (reasons.length === 0) return null;
  return (
    <div className="confirm-destructive" data-testid="confirm-destructive">
      {reasons.map((reason) => (
        <p key={reason} className="conflict">{reason}</p>
      ))}
      <label>
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(event) => onConfirmed(event.target.checked)}
        />
        I confirm these changes. They are applied only when I accept them.
      </label>
    </div>
  );
}
