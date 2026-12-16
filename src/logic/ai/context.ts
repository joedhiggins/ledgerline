import type { Program } from '../../types';
import { diffPlans } from '../compare';
import { rejectDraftChanges, stripPlanEnvelope } from '../draft';
import { executeTool, sessionWorking, type AiSession } from './tools';

const key = (planId: string) => 'ledgerline.ai.context.v2.' + planId;
interface Snapshot extends AiSession {
  decision?: 'accepted' | 'discarded' | 'rejected' | 'partly accepted' | 'partly rejected';
}

export function sessionFromFile(file: Program): AiSession {
  return {
    committed: stripPlanEnvelope(file),
    draft: file.drafts?.find((draft) => draft.id === file.activeDraftId) ?? null,
  };
}

export function readSnapshot(planId: string): Snapshot | null {
  try {
    return JSON.parse(localStorage.getItem(key(planId)) ?? 'null');
  } catch {
    return null;
  }
}

export function saveSnapshot(planId: string, snapshot: Snapshot | null) {
  try {
    localStorage.setItem(key(planId), JSON.stringify(snapshot));
  } catch {
    // Chat remains usable without browser storage.
  }
}

export function recordDecision(planId: string, id: string, decision: 'accepted' | 'discarded' | 'rejected', ids?: string[]) {
  const saved = readSnapshot(planId);
  if (!saved?.draft || saved.draft.id !== id) return;
  if (ids && decision === 'rejected') saved.draft = rejectDraftChanges(saved.draft, ids);
  if (ids && decision === 'accepted') saved.decision = 'partly accepted';
  else if (ids && decision === 'rejected') saved.decision = 'partly rejected';
  else saved.decision = decision;
  saveSnapshot(planId, saved);
}

export function compactChanges(before: Program, after: Program): string {
  const { changes } = diffPlans(before, after);
  const lines = changes.slice(0, 8).map((c) =>
    [c.status, c.entity, c.name.slice(0, 50), c.field, c.field && (c.before?.slice(0, 40) + ' → ' + c.after?.slice(0, 40))]
      .filter(Boolean).join(' '));
  if (changes.length > 8) lines.push('+' + (changes.length - 8) + ' more');
  return lines.join('\n');
}

export function sinceLastTurn(saved: Snapshot | null, file: Program): string {
  if (!saved || saved.committed?.id !== file.id) return '';
  const pending = saved.draft && file.drafts?.find((d) => d.id === saved.draft?.id);
  const lines: string[] = [];
  let before = saved.committed;
  let after = file;
  if (saved.draft) {
    const decision = saved.decision;
    const proposed = sessionWorking(saved);
    if (pending?.edits.length) {
      lines.push('Draft still pending' + (decision ? ' (' + decision + ')' : '') + '.');
      before = proposed;
      after = sessionWorking({ committed: file, draft: pending });
    } else {
      const accepted = decision === 'accepted' || decision === 'partly accepted'
        || (!decision && !compactChanges(proposed, file));
      lines.push('Draft ' + (accepted ? decision ?? 'accepted' : 'rejected/discarded') + '.');
      if (accepted) before = proposed;
    }
  }
  const changes = compactChanges(before, after);
  if (changes) lines.push('Manual edits:\n' + changes);
  return lines.length ? '[Since your last turn]\n' + lines.join('\n') + '\n\n' : '';
}

export function reviewPrompt(session: AiSession): string | undefined {
  if (!session.draft?.edits.length) return;
  const validation = JSON.parse(executeTool(session, 'validate_plan', {}).content);
  const warnings: string[] = validation.warnings ?? [];
  if (validation.warningCount > warnings.length) warnings.push('+' + (validation.warningCount - warnings.length) + ' more');
  const changes = compactChanges(session.draft.base, sessionWorking(session));
  return [
    'Check the draft, fix problems with tools if needed, then summarize for user approval.',
    'validate_plan: ' + (validation.valid ? 'ok' : 'error: ' + validation.error),
    ...warnings.map((warning) => 'Warning: ' + warning),
    'Changes from base:', changes,
  ].join('\n');
}
