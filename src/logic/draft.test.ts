import { describe, expect, it } from 'vitest';
import { sampleProgram } from '../sample';
import {
  SMALL_DRAFT_MAX_CHANGES,
  acceptDraftChanges,
  applyDraftEdits,
  collapsedChangeCount,
  createPlanDraft,
  draftIsStale,
  draftReviewRows,
  draftReviewTier,
  editsFromPlans,
  materializeDraft,
  parseDraftEdit,
  rejectDraftChanges,
  stripPlanEnvelope,
  withDraftEdits,
} from './draft';
import { shiftProject, shiftTasks, updateTask } from './mutate';
import { validateProgram } from './validate';

const base = stripPlanEnvelope(sampleProgram);

describe('draft change sets', () => {
  it('round-trips a date slide as structured edits', () => {
    const shifted = shiftTasks(base, ['task-fr-exec'], 14).program;
    expect(validateProgram(JSON.parse(JSON.stringify(shifted)))).toEqual(shifted);
    const edits = editsFromPlans(base, shifted);
    expect(edits.length).toBeGreaterThan(1);
    expect(edits.every((edit) => edit.op === 'set-task-fields' || edit.op === 'set-deliverable-fields')).toBe(true);
    const applied = applyDraftEdits(base, edits);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.program).toEqual(shifted);
    const draft = createPlanDraft(base, 'Slide Falcon', edits, '2026-12-15T00:00:00.000Z');
    expect(draft.ok).toBe(true);
    if (!draft.ok) return;
    expect(draftReviewTier(draft.draft)).toBe('small');
    expect(collapsedChangeCount(draft.draft)).toBe(1);
    expect(collapsedChangeCount(draft.draft)).toBeLessThanOrEqual(SMALL_DRAFT_MAX_CHANGES);
  });

  it('keeps a whole-project drag in the compact review', () => {
    const shifted = shiftProject(base, 'project-falcon-ridge', 7).program;
    const created = createPlanDraft(base, 'Drag Falcon Ridge', editsFromPlans(base, shifted));
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(draftReviewTier(created.draft)).toBe('small');
    const materialized = materializeDraft(created.draft);
    expect(materialized.ok).toBe(true);
    if (!materialized.ok) return;
    expect(materialized.program).toEqual(shifted);
  });

  it('treats many independent field edits as a large draft', () => {
    let working = base;
    const ids = ['task-fr-plan', 'task-fr-trr', 'task-fr-exec', 'task-fr-data', 'task-fr-report', 'task-kb-plan', 'task-kb-trr', 'task-kb-exec', 'task-kb-data'];
    ids.forEach((id, index) => {
      working = updateTask(working, id, { name: `Fictional step ${index + 1}` }).program;
    });
    const created = createPlanDraft(base, 'Rewrite hours');
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const next = withDraftEdits(created.draft, editsFromPlans(base, working));
    expect(next.ok).toBe(true);
    if (!next.ok) return;
    expect(draftReviewTier(next.draft)).toBe('large');
    expect(collapsedChangeCount(next.draft)).toBeGreaterThan(SMALL_DRAFT_MAX_CHANGES);
  });

  it('rejects one change and accepts another onto the committed plan', () => {
    const shifted = shiftTasks(base, ['task-fr-exec'], 3).program;
    const created = createPlanDraft(base, 'Nudge', editsFromPlans(base, shifted), '2026-12-15T00:00:00.000Z');
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const rows = draftReviewRows(created.draft);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.ids.length).toBeGreaterThan(1);
    const rejected = rejectDraftChanges(created.draft, rows[0]!.ids, '2026-12-15T01:00:00.000Z');
    const rejectedPlan = materializeDraft(rejected);
    expect(rejectedPlan.ok).toBe(true);
    if (!rejectedPlan.ok) return;
    expect(rejected.edits).toEqual([]);
    expect(rejectedPlan.program).toEqual(base);
    const accepted = acceptDraftChanges(base, created.draft, rows[0]!.ids, '2026-12-15T02:00:00.000Z');
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    expect(draftIsStale(accepted.draft, accepted.committed)).toBe(false);
    expect(accepted.draft.edits).toEqual([]);
    expect(accepted.committed).toEqual(shifted);
  });

  it('reports a stale base and refuses a single accept', () => {
    const created = createPlanDraft(base, 'Notes', [], '2026-12-15T00:00:00.000Z');
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const edited = withDraftEdits(created.draft, [
      { id: 'set-task-fields:task-fr-plan:name', op: 'set-task-fields', taskId: 'task-fr-plan', fields: { name: 'FR planning pass' } },
    ]);
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    const drifted = { ...base, name: 'Program Sentinel Mesa — copy' };
    expect(draftIsStale(edited.draft, drifted)).toBe(true);
    const accepted = acceptDraftChanges(drifted, edited.draft, [edited.draft.edits[0]!.id]);
    expect(accepted.ok).toBe(false);
    const replay = applyDraftEdits(drifted, edited.draft.edits);
    expect(replay.ok).toBe(true);
    if (!replay.ok) return;
    const task = replay.program.taskOrders.flatMap((order) => order.projects.flatMap((project) => project.tasks)).find((item) => item.id === 'task-fr-plan');
    expect(task?.name).toBe('FR planning pass');
    expect(replay.program.name).toBe('Program Sentinel Mesa — copy');
  });

  it('rejects an edit that does not apply', () => {
    const parsed = parseDraftEdit(
      { op: 'set-task-fields', taskId: 'task-missing', fields: { start: '2026-11-02' } },
      'edits[0]',
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const applied = applyDraftEdits(base, [parsed.edit]);
    expect(applied.ok).toBe(false);
    const badShape = parseDraftEdit({ op: 'not-an-edit' }, 'edits[1]');
    expect(badShape.ok).toBe(false);
  });

  it('stores drafts on a version 2 file and migrates version 1', () => {
    const created = createPlanDraft(base, 'Kept', [
      { id: 'set-project-fields:project-harbor-line:summary', op: 'set-project-fields', projectId: 'project-harbor-line', fields: { summary: 'Fictional harbor note.' } },
    ]);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const file = { ...base, schemaVersion: 2 as const, drafts: [created.draft], activeDraftId: created.draft.id };
    const loaded = validateProgram(JSON.parse(JSON.stringify(file)));
    expect(loaded.schemaVersion).toBe(2);
    expect(loaded.activeDraftId).toBe(created.draft.id);
    expect(loaded.drafts?.[0]?.name).toBe('Kept');
    expect(loaded.drafts?.[0]?.edits).toEqual(created.draft.edits);
    const legacy = validateProgram({ ...base, schemaVersion: 1 });
    expect(legacy.schemaVersion).toBe(2);
    expect(legacy.drafts).toBeUndefined();
    expect(legacy.rules).toEqual(base.rules);
    expect(legacy.taskOrders.length).toBe(base.taskOrders.length);
    const { rules: _rules, ...withoutRules } = base;
    const bare = validateProgram({ ...withoutRules, schemaVersion: 1 });
    expect(bare.schemaVersion).toBe(2);
    expect(bare.rules).toEqual([]);
    expect(bare.drafts).toBeUndefined();
    expect(() => validateProgram({ ...withoutRules, schemaVersion: 1, drafts: [] })).toThrow(/schemaVersion 2/);
  });

  it('stores person notes and plan rules on the snapshot and as edits', () => {
    const working = structuredClone(base);
    const person = working.people.find((item) => item.id === 'person-rivera');
    expect(person).toBeTruthy();
    person!.notes = 'Fictional note: no travel during the Falcon Ridge window.';
    const rule = working.rules.find((item) => item.id === 'rule-load-85');
    expect(rule).toBeTruthy();
    rule!.text = 'Keep weekly load under 80 percent.';
    rule!.enabled = false;
    working.rules.push({
      id: 'rule-fictional-buffer',
      text: 'Leave a fictional week of slack before the data package.',
      enabled: true,
    });
    const snapshot = stripPlanEnvelope({ ...working, drafts: [], activeDraftId: 'draft-open' });
    expect(snapshot.drafts).toBeUndefined();
    expect(snapshot.activeDraftId).toBeUndefined();
    expect(snapshot.rules.map((item) => item.id)).toContain('rule-fictional-buffer');
    expect(snapshot.people.find((item) => item.id === 'person-rivera')?.notes).toContain('no travel');
    const edits = editsFromPlans(base, working);
    expect(edits.some((edit) => edit.op === 'set-person-fields' && 'personId' in edit && edit.personId === 'person-rivera' && edit.fields.notes?.includes('no travel'))).toBe(true);
    expect(edits.some((edit) => edit.op === 'set-rule-fields' && edit.ruleId === 'rule-load-85' && edit.fields.text?.includes('80'))).toBe(true);
    expect(edits.some((edit) => edit.op === 'set-rule-fields' && edit.ruleId === 'rule-load-85' && edit.fields.enabled === false)).toBe(true);
    expect(edits.some((edit) => edit.op === 'upsert-rule' && edit.rule.id === 'rule-fictional-buffer')).toBe(true);
    const applied = applyDraftEdits(base, edits);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(applied.program.people.find((item) => item.id === 'person-rivera')?.notes).toBe(person!.notes);
    expect(applied.program.rules.find((item) => item.id === 'rule-load-85')).toMatchObject({ text: rule!.text, enabled: false });
    expect(applied.program.rules.find((item) => item.id === 'rule-fictional-buffer')?.text).toContain('slack');
    const created = createPlanDraft(base, 'Notes and rules', edits);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.draft.base.rules).toEqual(base.rules);
    expect(parseDraftEdit(edits.find((edit) => edit.op === 'upsert-rule'), 'edits[0]').ok).toBe(true);
  });
});
