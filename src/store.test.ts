import { createSnapshot } from './logic/snapshots';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StoreProvider, type useStore } from './store';
import { loadSnapshots, loadStoredProgram, saveSnapshots, saveStoredProgram } from './storage';
import { executeTool } from './logic/ai/tools';
import { allTasks } from './logic/tree';
import { draftReviewTier, editsFromPlans } from './logic/draft';

// Retain hook state between provider renders without mounting a browser DOM.
const slots: unknown[] = [];
let cursor = 0;
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useEffect: () => {},
  useCallback: (fn: unknown) => fn,
  useMemo: (fn: () => unknown) => fn(),
  useRef: (current: unknown) => slots[cursor++] ??= { current },
  useState: (initial: unknown) => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = initial;
    return [slots[index], (value: unknown) => {
      slots[index] = typeof value === 'function' ? value(slots[index]) : value;
    }];
  },
}));

function store(): ReturnType<typeof useStore> {
  cursor = 0;
  return StoreProvider({ children: null }).props.value;
}

const move = { kind: 'task', id: 'task-fr-exec', delta: 3 } as const;

beforeEach(() => {
  slots.length = 0;
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  });
  vi.stubGlobal('window', { confirm: vi.fn(() => true) });
  store().loadSample();
});
afterEach(() => { vi.unstubAllGlobals(); });

it('keeps committed moves pending until explicit confirmation', () => {
  const original = store().planFile;
  store().stageMove(move);
  store().setView('people');
  expect(store().planFile).toBe(original);
  expect(store().pendingMove).toMatchObject(move);
  store().confirmMove();
  expect(store().planFile).not.toEqual(original);
});

it('cancels a preview or keeps the entire gesture as one undoable step on review', () => {
  store().createDraft();
  const original = store().planFile;
  store().stageMove(move);
  store().cancelMove();
  store().setView('people');
  expect(store().planFile).toBe(original);
  store().stageMove(move);
  store().stageMove({ ...move, delta: 5 }, true);
  store().reviewDraft(store().activeDraft!.id);
  expect(store().pendingMove).toBeNull();
  expect(store().activeDraft!.edits.length).toBeGreaterThan(0);
  expect(store().planFile!.taskOrders).toEqual(original!.taskOrders);
  store().undo();
  expect(store().planFile).toEqual(original);
});

it('keeps moves across draft switches and storage reload, then confirms discard', () => {
  store().createDraft();
  const first = store().activeDraft!.id;
  store().createDraft();
  const second = store().activeDraft!.id;
  store().stageMove(move);
  store().switchDraft(first);
  expect(store().activeDraft!.edits).toHaveLength(0);
  store().switchDraft(second);
  expect(store().activeDraft!.edits.length).toBeGreaterThan(0);
  saveStoredProgram(store().planFile);
  expect(loadStoredProgram()).toEqual(store().planFile);
  const committed = store().planFile!.taskOrders;
  store().discardDraft(second);
  expect(window.confirm).toHaveBeenCalled();
  expect(store().planFile!.taskOrders).toEqual(committed);
});

it('opens large drafts in Review and applies in a single step', () => {
  store().createDraft();
  const draft = store().activeDraft!;
  const changed = structuredClone(draft.base);
  allTasks(changed).forEach(task => task.name += ' revised');
  store().setDraftEdits(draft.id, editsFromPlans(draft.base, changed));
  expect(draftReviewTier(store().activeDraft!)).toBe('large');
  store().reviewDraft(draft.id);
  expect(store().reviewDraftId).toBe(draft.id);
  const reviewed = store().planFile;
  store().applyActiveDraft({ confirmed: true });
  expect(store().planFile!.taskOrders).toEqual(changed.taskOrders);
  store().undo();
  expect(store().planFile).toEqual(reviewed);
});

it('reviews and applies a small Assistant proposal through the same store actions', () => {
  const committed = store().planFile!;
  const { draft } = executeTool({ committed, draft: null }, 'set_task_fields', {
    taskId: move.id, notes: 'Fictional note',
  });
  expect(draftReviewTier(draft!)).toBe('small');
  store().saveAiDraft(draft!, store().revision);
  store().reviewDraft(draft!.id);
  expect(store().reviewDraftId).toBe(store().activeDraft!.id);
  expect(store().planFile!.taskOrders).toEqual(committed.taskOrders);
  store().applyActiveDraft({ confirmed: true });
  expect(store().activeDraft).toBeNull();
  expect(allTasks(store().planFile!).find(task => task.id === move.id)?.notes).toBe('Fictional note');
});

it('keeps consecutive drags separate and undoes the pending one first', () => {
  store().createDraft();
  store().stageMove(move);
  store().stageMove({ ...move, delta: 2 });
  const first = store().program;
  expect(store().activeDraft!.edits.length).toBeGreaterThan(0);
  store().undo();
  expect(store().program).toEqual(first);
  store().redo();
  expect(store().program).not.toEqual(first);
});

it('keeps a pending move before an independent field edit', () => {
  store().createDraft();
  store().stageMove(move);
  const before = store().program!;
  store().apply({
    program: { ...before, name: 'Fictional revision' },
    action: 'Rename', directIds: new Set(), requestedStarts: new Map(), stable: true, cycles: [],
  });
  expect(store().program!.name).toBe('Fictional revision');
  expect(store().program!.taskOrders).not.toEqual(before.taskOrders);
  store().undo();
  expect(store().program!.name).toBe(before.name);
  expect(store().program!.taskOrders).not.toEqual(before.taskOrders);
});

it('commits draft drags immediately with an Undo readout and no prompts', () => {
  store().createDraft();
  const base = store().program!;
  const confirm = window.confirm as unknown as ReturnType<typeof vi.fn>;
  confirm.mockClear();
  // Drag A: gesture frames stage the preview, pointer-up commits it into the draft.
  store().stageMove({ ...move, delta: 1 }, true);
  store().stageMove(move, true);
  store().confirmMove();
  expect(store().pendingMove).toBeNull();
  expect(store().impact).not.toBeNull();
  const afterA = store().program!;
  expect(afterA.taskOrders).not.toEqual(base.taskOrders);
  // Drag B right away, with Details open on another task.
  store().setSelection({ kind: 'task', id: 'task-fr-report' });
  store().stageMove({ kind: 'task', id: 'task-fr-report', delta: 2 }, true);
  store().confirmMove();
  expect(store().pendingMove).toBeNull();
  expect(store().program!.taskOrders).not.toEqual(afterA.taskOrders);
  expect(confirm).not.toHaveBeenCalled();
  // Undo reverts only drag B; Dismiss closes the readout.
  store().undo();
  expect(store().program).toEqual(afterA);
  store().dismissImpact();
  expect(store().impact).toBeNull();
  // The committed plan in the draft file is untouched throughout.
  expect(store().planFile!.taskOrders).toEqual(base.taskOrders);
});

it('compares read-only and restores in one undo step while retaining drafts and identity', () => {
  store().createDraft();
  const original = store().planFile!;
  const item = createSnapshot({ ...original, name: 'Harrow' }, 'Baseline');
  expect(item.plan.drafts).toBeUndefined();
  store().compareSnapshots(item);
  expect(store().compareView?.right.name).toBe(original.name);
  store().compareSnapshots(item, createSnapshot(original, 'Second'));
  expect(store().compareView?.rightLabel).toBe('Second');
  expect(store().planFile).toBe(original);
  store().restoreSnapshot(item);
  expect(store().planFile).toMatchObject({ name: 'Harrow', planId: original.planId, drafts: original.drafts });
  expect(store().planFile?.activeDraftId).toBeFalsy();
  store().undo();
  expect(store().planFile).toEqual(original);
});

it('persists separate histories by file identity', () => {
  const item = createSnapshot(store().planFile!, 'Harrow');
  saveSnapshots('a', [item]);
  expect(loadSnapshots('a')[0].id).toBe(item.id);
  expect(loadSnapshots('b')).toEqual([]);
});
