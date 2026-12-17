import { diffDays } from '../dates';
import { materializeDraft, type PlanDraft } from '../draft';
import { findTask } from '../tree';

/** A single task moving farther than this needs an extra confirm in the review. */
export const BULK_SLIDE_DAYS = 14;

/** More tasks than this moving together needs an extra confirm in the review. */
export const BULK_SLIDE_TASKS = 12;

/**
 * Destructive removes and large date slides stay in the draft.
 * The review asks for one extra confirm before Apply or Accept.
 */
export function draftConfirmReasons(draft: PlanDraft): string[] {
  const reasons: string[] = [];
  if (draft.edits.some((edit) => edit.op === 'remove-project')) {
    reasons.push('This draft removes a project.');
  }
  if (draft.edits.some((edit) => edit.op === 'remove-task-order')) {
    reasons.push('This draft removes a task order.');
  }
  const applied = materializeDraft(draft);
  if (!applied.ok) return reasons;
  let moved = 0;
  let reassigned = 0;
  let far = false;
  for (const taskOrder of draft.base.taskOrders) {
    for (const project of taskOrder.projects) {
      for (const task of project.tasks) {
        const next = findTask(applied.program, task.id);
        if (!next) continue;
        if (JSON.stringify(task.assignments) !== JSON.stringify(next.task.assignments)) reassigned++;
        const delta = Math.abs(diffDays(task.start, next.task.start));
        if (delta === 0) continue;
        moved += 1;
        if (delta > BULK_SLIDE_DAYS) far = true;
      }
    }
  }
  if (reassigned > BULK_SLIDE_TASKS) reasons.push(`Assignments change on more than ${BULK_SLIDE_TASKS} tasks.`);
  if (far) reasons.push(`A task moves more than ${BULK_SLIDE_DAYS} days.`);
  if (moved > BULK_SLIDE_TASKS) reasons.push(`More than ${BULK_SLIDE_TASKS} tasks move.`);
  return reasons;
}
