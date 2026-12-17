import type { Snapshot } from './logic/snapshots';
import { uid } from './logic/format';
import { recordDecision } from './logic/ai/context';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { draftConfirmReasons } from './logic/ai/confirm';
import { logDiagnostic } from './diagnostics';
import {
  acceptDraftChanges,
  applyDraftEdits,
  createPlanDraft,
  draftIsStale,
  editsFromPlans,
  materializeDraft,
  planFile,
  rejectDraftChanges,
  stripPlanEnvelope,
  viewProgram,
  withDraftEdits,
  type DraftEdit,
  type PlanDraft,
} from './logic/draft';
import { analyzeImpact, type ImpactReport } from './logic/impact';
import { applyMove, type MoveMode, type MoveSpec } from './logic/move';
import { shiftDeliverable as shiftDeliverableMutation, shiftProject as shiftProjectMutation, shiftTasks as shiftTasksMutation, type Mutation } from './logic/mutate';
import { validateProgram } from './logic/validate';
import { sampleProgram } from './sample';
import { clearStoredProgram, loadStoredProgram, markStoredSave, saveStoredProgram } from './storage';
import type { Program } from './types';

export type ViewId = 'gantt' | 'people' | 'hours' | 'funds' | 'plan';

export type Selection =
  | { kind: 'task-order'; id: string }
  | { kind: 'project'; id: string }
  | { kind: 'task'; id: string }
  | { kind: 'deliverable'; id: string }
  | { kind: 'person'; id: string }
  | { kind: 'template'; id: string };

export type DialogState =
  | { type: 'confirm-new-plan' | 'shortcuts' | 'storage' | 'diagnostics' }
  | { type: 'versions' }
  | { type: 'export-plan' }
  | { type: 'none' }
  | { type: 'add-project'; taskOrderId?: string }
  | { type: 'add-task-order' }
  | { type: 'add-person' }
  | { type: 'add-task'; projectId: string }
  | { type: 'save-preset'; projectId: string }
  | { type: 'project-from-preset' }
  | { type: 'rename-preset'; presetId: string }
  | { type: 'import-people' }
  | { type: 'confirm-clear' }
  | { type: 'confirm-load-sample' }
  | { type: 'confirm-delete' }
  | { type: 'confirm-import'; program: Program; filename: string; snapshots?: Snapshot[]; historyOnly?: boolean }
  | { type: 'message'; title: string; message: string };

/** Full plan compare. `pendingApply` asks before writing a stale draft onto the committed plan. */
export interface PlanCompareView {
  title: string;
  leftLabel: string;
  rightLabel: string;
  left: Program;
  right: Program;
  draftId?: string;
  pendingApply: boolean;
  note?: string;
  driftLeft?: Program;
  driftRight?: Program;
}

interface StoreValue {
  ready: boolean;
  /** Plan currently drawn: the open draft, or the committed plan when no draft is open. */
  program: Program | null;
  /** Saved document: committed plan plus drafts. Export writes this. */
  planFile: Program | null;
  drafts: PlanDraft[];
  activeDraft: PlanDraft | null;
  draftStale: boolean;
  reviewDraftId: string | null;
  compareView: PlanCompareView | null;
  revision: number;
  view: ViewId;
  setView: (view: ViewId) => void;
  detailsDirty: { current: boolean };
  selection: Selection | null;
  setSelection: (selection: Selection | null) => boolean;
  impact: ImpactReport | null;
  dismissImpact: () => void;
  showPrevious: boolean;
  setShowPrevious: (value: boolean) => void;
  saved: boolean;
  setStatus: (message: string) => void;
  status: string | null;
  clearStatus: () => void;
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  loadSample: () => void;
  replaceProgram: (program: Program, status: string) => void;
  clearLocal: () => void;
  apply: (mutation: Mutation, fromDetails?: boolean) => void;
  shiftTasks: (ids: string[], delta: number) => void;
  shiftProject: (projectId: string, delta: number) => void;
  shiftDeliverable: (deliverableId: string, delta: number) => void;
  pendingMove: MoveSpec | null;
  stageMove: (move: Pick<MoveSpec, 'kind' | 'id' | 'delta'> & Partial<Pick<MoveSpec, 'taskPatch' | 'deliverablePatch'>>, continuing?: boolean) => void;
  setMoveMode: (mode: MoveMode) => void;
  setIncludeOtherProjects: (include: boolean) => void;
  confirmMove: () => void;
  cancelMove: () => void;
  dialog: DialogState;
  openDialog: (dialog: DialogState) => void;
  closeDialog: () => void;
  createDraft: () => void;
  renameDraft: (id: string, name: string) => void;
  switchDraft: (id: string | null) => void;
  discardDraft: (id: string) => void;
  reviewDraft: (id: string) => void;
  closeReview: () => void;
  applyActiveDraft: (options?: { confirmed?: boolean }) => void;
  confirmApplyDraft: (options?: { confirmed?: boolean }) => void;
  acceptDraftEdit: (draftId: string, editIds: string[], options?: { confirmed?: boolean }) => void;
  rejectDraftEdit: (draftId: string, editIds: string[]) => void;
  restoreSnapshot: (item: Snapshot) => void;
  compareSnapshots: (item: Snapshot, other?: Snapshot) => void;
  openDraftCompare: (id: string) => void;
  compareWithProgram: (program: Program, label: string) => void;
  closeCompare: () => void;
  /** Replace a draft's edits with a validated change set. For a programmatic caller. */
  setDraftEdits: (draftId: string, edits: DraftEdit[]) => void;
  /** Store an assistant draft. Does not change the committed plan. */
  isCurrentRevision: (expected: number) => boolean;
  saveAiDraft: (draft: PlanDraft, expected: number) => number | null;
}

const StoreContext = createContext<StoreValue | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [file, setFile] = useState<Program | null>(null);
  const revisionRef = useRef(0);
  const [revision, setRevision] = useState(0);
  const [ready, setReady] = useState(false);
  const [past, setPast] = useState<Program[]>([]);
  const [future, setFuture] = useState<Program[]>([]);
  const [impact, setImpact] = useState<ImpactReport | null>(null);
  const [showPrevious, setShowPrevious] = useState(true);
  const [view, setView] = useState<ViewId>('gantt');
  const detailsDirty = useRef(false);
  function canLeaveDetails() {
    return !detailsDirty.current || window.confirm('Discard unsaved Details edits?');
  }
  const [selection, setSelection] = useState<Selection | null>(null);
  const [saved, setSaved] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState>({ type: 'none' });
  const [pendingMove, setPendingMove] = useState<MoveSpec | null>(null);
  const [reviewDraftId, setReviewDraftId] = useState<string | null>(null);
  const [compareView, setCompareView] = useState<PlanCompareView | null>(null);
  const fileRef = useRef<Program | null>(null);
  const workingRef = useRef<Program | null>(null);
  const pendingRef = useRef<MoveSpec | null>(null);
  const pastRef = useRef<Program[]>([]);
  const futureRef = useRef<Program[]>([]);
  const program = useMemo(() => (file ? viewProgram(file) : null), [file]);
  pendingRef.current = pendingMove;

  const rememberHistory = useCallback((nextPast: Program[], nextFuture: Program[]) => {
    pastRef.current = nextPast;
    futureRef.current = nextFuture;
    setPast(nextPast);
    setFuture(nextFuture);
  }, []);

  const publish = useCallback((next: Program | null) => {
    // Draft materialization returns bare programs. Keep identity on the outer file.
    if (next && !next.planId) next = { ...next, planId: fileRef.current?.planId ?? uid('plan') };
    fileRef.current = next;
    workingRef.current = next ? viewProgram(next) : null;
    setFile(next);
    setRevision(++revisionRef.current);
  }, []);

  const checkpoint = useCallback(() => {
    const current = fileRef.current;
    if (!current) return;
    rememberHistory([...pastRef.current, current].slice(-50), []);
  }, [rememberHistory]);

  useEffect(() => {
    const stored = loadStoredProgram();
    if (stored) {
      publish(stored);
      logDiagnostic('Loaded the plan stored in this browser.', 'info');
    } else {
      logDiagnostic('No plan is stored in this browser.', 'info');
    }
    setReady(true);
  }, [publish]);

  useEffect(() => {
    if (!ready) return;
    try {
      saveStoredProgram(file);
      setSaved(!!file);
      if (!file) return;
      const stamp = new Date().toISOString();
      markStoredSave(stamp);
      logDiagnostic(`Saved the plan in this browser at ${stamp}.`, 'info');
    } catch {
      setSaved(false);
      setStatus('Could not save in this browser. The plan is still open in this tab.');
    }
  }, [file, ready]);

  const writeFile = useCallback((next: Program, note: string | null) => {
    checkpoint();
    setCompareView(null);
    publish(next);
    setPendingMove(null);
    if (note) setStatus(note);
  }, [checkpoint, publish]);

  const apply = useCallback(
    (mutation: Mutation, fromDetails = false) => {
      if (!fromDetails && !canLeaveDetails()) return;
      const currentFile = fileRef.current;
      const currentWorking = workingRef.current;
      if (!currentFile || !currentWorking || !mutation.action) return;
      let nextWorking: Program;
      try {
        nextWorking = validateProgram(stripPlanEnvelope(mutation.program));
      } catch (error) {
        const message = error instanceof Error ? error.message : 'That edit is not a valid plan.';
        setDialog({ type: 'message', title: 'Could not keep that edit', message });
        return;
      }
      const report = analyzeImpact(
        currentWorking,
        nextWorking,
        mutation.action,
        mutation.directIds,
        mutation.requestedStarts,
        mutation.stable,
        mutation.cycles,
      );
      const active = currentFile.drafts?.find((draft) => draft.id === currentFile.activeDraftId);
      const nextFile = active
        ? planFile(
            stripPlanEnvelope(currentFile),
            currentFile.drafts!.map((draft) =>
              draft.id === active.id
                ? { ...draft, edits: editsFromPlans(active.base, nextWorking), updatedAt: new Date().toISOString() }
                : draft,
            ),
            active.id,
          )
        : planFile(nextWorking, currentFile.drafts ?? [], currentFile.activeDraftId);
      checkpoint();
      publish(nextFile);
      const meaningful =
        report.moves.length > 0 ||
        report.deliverableMoves.length > 0 ||
        report.warnings.length > 0 ||
        report.resolved.length > 0 ||
        report.funds.length > 0;
      setImpact(meaningful ? report : null);
      setShowPrevious(true);
      setCompareView(null);
      setStatus(meaningful ? null : `${mutation.action}. No schedule conflicts.`);
    },
    [checkpoint, publish],
  );

  const confirmMove = useCallback(() => {
    const current = workingRef.current;
    const pending = pendingRef.current;
    if (!current || !pending) return;
    pendingRef.current = null;
    setPendingMove(null);
    if (pending.delta) apply(applyMove(current, pending), Boolean(pending.taskPatch || pending.deliverablePatch));
  }, [apply]);

  const commitPendingMoveIfDraft = useCallback(() => {
    if (fileRef.current?.activeDraftId) confirmMove();
  }, [confirmMove]);

  // Local UI actions (tabs, export, Assistant and the next gesture) must see
  // the updated plan before their handlers read it. Pointer moves during the
  // same drag and controls that refine the preview are deliberately excluded.
  useEffect(() => {
    if (!pendingMove || !file?.activeDraftId) return;
    function beforeAction(event: Event) {
      if (event.target instanceof Element && event.target.closest('.impact')) return;
      if (event instanceof WheelEvent && !event.ctrlKey) return;
      if (event instanceof KeyboardEvent && ['Tab', 'Control', 'Meta', 'Alt', 'Shift'].includes(event.key)) return;
      commitPendingMoveIfDraft();
    }
    const events = ['pointerdown', 'keydown', 'beforeinput', 'change', 'wheel'];
    for (const name of events) window.addEventListener(name, beforeAction, true);
    return () => {
      for (const name of events) window.removeEventListener(name, beforeAction, true);
    };
  }, [pendingMove, file?.activeDraftId, commitPendingMoveIfDraft]);

  const undo = useCallback(() => {
    commitPendingMoveIfDraft();
    if (!canLeaveDetails()) return;
    const current = fileRef.current;
    const items = pastRef.current;
    if (!current || items.length === 0) return;
    const previous = items[items.length - 1]!;
    rememberHistory(items.slice(0, -1), [current, ...futureRef.current].slice(0, 50));
    publish(previous);
    setImpact(null);
    setPendingMove(null);
    setCompareView(null);
    setReviewDraftId(null);
    setStatus('Undid the last change.');
  }, [publish, rememberHistory, commitPendingMoveIfDraft]);

  const redo = useCallback(() => {
    commitPendingMoveIfDraft();
    if (!canLeaveDetails()) return;
    const current = fileRef.current;
    const items = futureRef.current;
    if (!current || items.length === 0) return;
    const next = items[0]!;
    rememberHistory([...pastRef.current, current].slice(-50), items.slice(1));
    publish(next);
    setImpact(null);
    setPendingMove(null);
    setCompareView(null);
    setReviewDraftId(null);
    setStatus('Redid the change.');
  }, [publish, rememberHistory, commitPendingMoveIfDraft]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target;
      if (target instanceof HTMLElement) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return;
      }
      if (document.querySelector('dialog[open]')) return;
      if (event.key === '?') {
        event.preventDefault();
        setDialog({ type: 'shortcuts' });
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [redo, undo]);

  const resetHistory = useCallback(() => {
    rememberHistory([], []);
    setImpact(null);
    setSelection(null);
    setPendingMove(null);
    setCompareView(null);
    setReviewDraftId(null);
  }, [rememberHistory]);

  const replaceDraft = useCallback((draftId: string, nextDraft: PlanDraft | null, note: string | null) => {
    const current = fileRef.current;
    if (!current) return;
    const drafts = (current.drafts ?? []).flatMap((draft) => {
      if (draft.id !== draftId) return [draft];
      return nextDraft ? [nextDraft] : [];
    });
    const active = nextDraft ? current.activeDraftId : current.activeDraftId === draftId ? undefined : current.activeDraftId;
    writeFile(planFile(stripPlanEnvelope(current), drafts, active), note);
  }, [writeFile]);

  const previewImpact = useMemo(() => {
    if (!program || !pendingMove || pendingMove.delta === 0) return null;
    const mutation = applyMove(program, pendingMove);
    return analyzeImpact(
      program,
      mutation.program,
      mutation.action,
      mutation.directIds,
      mutation.requestedStarts,
      mutation.stable,
      mutation.cycles,
    );
  }, [pendingMove, program]);

  const value = useMemo<StoreValue>(
    () => ({
      ready,
      program,
      planFile: file,
      drafts: file?.drafts ?? [],
      activeDraft: file?.drafts?.find((draft) => draft.id === file.activeDraftId) ?? null,
      draftStale: Boolean(file?.activeDraftId && file.drafts?.some((draft) => draft.id === file.activeDraftId && draftIsStale(draft, file))),
      reviewDraftId,
      compareView,
      revision,
      view,
      setView: next => { commitPendingMoveIfDraft(); setView(next); },
      selection,
      detailsDirty,
      setSelection: next => {
        commitPendingMoveIfDraft();
        if ((next?.id !== selection?.id || next?.kind !== selection?.kind) && !canLeaveDetails()) return false;
        setSelection(next && { ...next });
        return true;
      },
      impact: previewImpact ?? impact,
      pendingMove,
      stageMove: (move, continuing) => {
        if (!continuing) commitPendingMoveIfDraft();
        const current = pendingRef.current;
        const same = current && current.kind === move.kind && current.id === move.id;
        pendingRef.current = {
          mode: 'dependents',
          includeOtherProjects: false,
          ...(same ? current : {}),
          ...move,
        };
        setPendingMove(pendingRef.current);
      },
      setMoveMode: (mode) => setPendingMove((current) => (current ? { ...current, mode } : current)),
      setIncludeOtherProjects: (include) => setPendingMove((current) => (current ? { ...current, includeOtherProjects: include } : current)),
      confirmMove,
      cancelMove: () => {
        pendingRef.current = null;
        setPendingMove(null);
      },
      dismissImpact: () => {
        setPendingMove(null);
        setImpact(null);
      },
      showPrevious,
      setShowPrevious,
      saved, setStatus, status,
      clearStatus: () => setStatus(null),
      canUndo: past.length > 0 || Boolean(file?.activeDraftId && pendingMove),
      canRedo: future.length > 0,
      undo,
      redo,
      loadSample: () => {
        commitPendingMoveIfDraft();
        if (!canLeaveDetails()) return;
        publish({ ...structuredClone(sampleProgram), planId: uid('plan') });
        resetHistory();
        setView('gantt');
        setStatus('Loaded the fictional Sentinel Mesa sample. It is stored only in this browser.');
        setDialog({ type: 'none' });
      },
      replaceProgram: (next, message) => {
        commitPendingMoveIfDraft();
        if (!canLeaveDetails()) return;
        publish(next.planId ? next : { ...next, planId: uid('plan') });
        resetHistory();
        setStatus(message);
        setDialog({ type: 'none' });
      },
      clearLocal: () => {
        commitPendingMoveIfDraft();
        if (!canLeaveDetails()) return;
        try {
          clearStoredProgram();
        } catch {
          setDialog({ type: 'message', title: 'Could not clear local data', message: 'Check browser storage permissions and try again.' });
          return;
        }
        publish(null);
        resetHistory();
        setStatus('Cleared the plan stored in this browser.');
        setDialog({ type: 'none' });
      },
      apply: (mutation, fromDetails) => {
        const before = workingRef.current;
        commitPendingMoveIfDraft();
        const after = workingRef.current;
        if (before && after && before !== after) {
          const merged = applyDraftEdits(after, editsFromPlans(before, mutation.program));
          if (!merged.ok) {
            setDialog({ type: 'message', title: 'Could not keep that edit', message: merged.errors.join(' ') });
            return;
          }
          mutation = { ...mutation, program: merged.program };
        }
        apply(mutation, fromDetails);
      },
      shiftTasks: (ids, delta) => {
        commitPendingMoveIfDraft();
        const current = workingRef.current;
        if (!current) return;
        apply(shiftTasksMutation(current, ids, delta));
      },
      shiftProject: (projectId, delta) => {
        commitPendingMoveIfDraft();
        const current = workingRef.current;
        if (!current) return;
        apply(shiftProjectMutation(current, projectId, delta));
      },
      shiftDeliverable: (deliverableId, delta) => {
        commitPendingMoveIfDraft();
        const current = workingRef.current;
        if (!current) return;
        apply(shiftDeliverableMutation(current, deliverableId, delta));
      },
      dialog,
      openDialog: next => { commitPendingMoveIfDraft(); setDialog(next); },
      closeDialog: () => setDialog({ type: 'none' }),
      createDraft: () => {
        commitPendingMoveIfDraft();
        if (!canLeaveDetails()) return;
        const current = fileRef.current;
        if (!current) return;
        const committed = stripPlanEnvelope(current);
        const created = createPlanDraft(committed, `Draft ${(current.drafts?.length ?? 0) + 1}`);
        if (!created.ok) {
          setDialog({ type: 'message', title: 'Could not open a draft', message: created.errors.join(' ') });
          return;
        }
        writeFile(
          planFile(committed, [...(current.drafts ?? []), created.draft], created.draft.id),
          `Opened ${created.draft.name}. Changes stay in the draft until you apply them.`,
        );
        setImpact(null);
      },
      renameDraft: (id, name) => {
        commitPendingMoveIfDraft();
        const current = fileRef.current;
        const draft = current?.drafts?.find((item) => item.id === id);
        const trimmed = name.trim();
        if (!current || !draft || !trimmed || trimmed === draft.name) return;
        const drafts = current.drafts!.map((item) =>
          item.id === id ? { ...item, name: trimmed, updatedAt: new Date().toISOString() } : item,
        );
        if (!canLeaveDetails()) return;
        publish(planFile(stripPlanEnvelope(current), drafts, current.activeDraftId));
      },
      switchDraft: (id) => {
        commitPendingMoveIfDraft();
        if (!canLeaveDetails()) return;
        const current = fileRef.current;
        if (!current) return;
        if (id && !current.drafts?.some((draft) => draft.id === id)) return;
        publish(planFile(stripPlanEnvelope(current), current.drafts ?? [], id));
        setPendingMove(null);
        setImpact(null);
        setReviewDraftId(null);
        setCompareView(null);
        setStatus(id ? 'Showing the draft. The committed plan is unchanged.' : 'Showing the committed plan.');
      },
      discardDraft: (id) => {
        commitPendingMoveIfDraft();
        if (!canLeaveDetails()) return;
        const current = fileRef.current;
        const draft = current?.drafts?.find((item) => item.id === id);
        if (!draft || !window.confirm(`Discard “${draft.name}” and all its changes?`)) return;
        if (current?.planId) recordDecision(current.planId, id, 'discarded');
        replaceDraft(id, null, `Discarded ${draft.name}.`);
        setReviewDraftId((open) => (open === id ? null : open));
        setCompareView(null);
        setImpact(null);
      },
      reviewDraft: (id) => {
        commitPendingMoveIfDraft();
        const current = fileRef.current;
        const draft = current?.drafts?.find((item) => item.id === id);
        if (!current || !draft) return;
        setReviewDraftId(id);
      },
      closeReview: () => {
        commitPendingMoveIfDraft();
        setReviewDraftId(null);
      },
      applyActiveDraft: (options) => {
        commitPendingMoveIfDraft();
        if (!canLeaveDetails()) return;
        const current = fileRef.current;
        const draft = current?.drafts?.find((item) => item.id === current.activeDraftId);
        if (!current || !draft) return;
        if (draftConfirmReasons(draft).length > 0 && !options?.confirmed) {
          setCompareView(null);
          setReviewDraftId(draft.id);
          setStatus('Confirm the removal or the large date slide in the review before applying.');
          return;
        }
        const committed = stripPlanEnvelope(current);
        if (draftIsStale(draft, committed)) {
          const replay = applyDraftEdits(committed, draft.edits);
          if (!replay.ok) {
            setDialog({
              type: 'message',
              title: 'Could not apply this draft',
              message: `The committed plan changed and these edits no longer fit. ${replay.errors.join(' ')}`,
            });
            return;
          }
          setCompareView({
            title: `Apply draft “${draft.name}” to the current plan`,
            leftLabel: 'Committed plan',
            rightLabel: 'After apply',
            left: committed,
            right: replay.program,
            draftId: draft.id,
            pendingApply: true,
            note: 'The committed plan changed after this draft started. Applying writes the draft edits onto the plan as it is now.',
            driftLeft: draft.base,
            driftRight: committed,
          });
          return;
        }
        const applied = materializeDraft(draft);
        if (!applied.ok) {
          setDialog({ type: 'message', title: 'Could not apply this draft', message: applied.errors.join(' ') });
          return;
        }
        const drafts = (current.drafts ?? []).filter((item) => item.id !== draft.id);
        const before = stripPlanEnvelope(current);
        if (current?.planId) recordDecision(current.planId, draft.id, 'accepted');
        writeFile(planFile(applied.program, drafts, null), `Applied ${draft.name}.`);
        setReviewDraftId(null);
        setCompareView(null);
        const report = analyzeImpact(before, applied.program, `Applied ${draft.name}`, new Set(), new Map(), true, []);
        const meaningful = report.moves.length > 0 || report.deliverableMoves.length > 0 || report.warnings.length > 0 || report.funds.length > 0;
        setImpact(meaningful ? report : null);
      },
      confirmApplyDraft: (options) => {
        commitPendingMoveIfDraft();
        if (!canLeaveDetails()) return;
        const current = fileRef.current;
        const view = compareView;
        const draft = current?.drafts?.find((item) => item.id === view?.draftId);
        if (!current || !view?.pendingApply || !draft) return;
        if (draftConfirmReasons(draft).length > 0 && !options?.confirmed) {
          setStatus('Confirm the removal or the large date slide before applying.');
          return;
        }
        const drafts = (current.drafts ?? []).filter((item) => item.id !== draft.id);
        const before = stripPlanEnvelope(current);
        if (current?.planId) recordDecision(current.planId, draft.id, 'accepted');
        writeFile(planFile(view.right, drafts, null), `Applied ${draft.name} onto the current plan.`);
        setReviewDraftId(null);
        setCompareView(null);
        const report = analyzeImpact(before, view.right, `Applied ${draft.name}`, new Set(), new Map(), true, []);
        setImpact(report.warnings.length > 0 || report.moves.length > 0 ? report : null);
      },
      acceptDraftEdit: (draftId, editIds, options) => {
        commitPendingMoveIfDraft();
        if (!canLeaveDetails()) return;
        const current = fileRef.current;
        const draft = current?.drafts?.find((item) => item.id === draftId);
        if (!current || !draft) return;
        const subset = { ...draft, edits: draft.edits.filter((edit) => editIds.includes(edit.id)) };
        if (draftConfirmReasons(subset).length > 0 && !options?.confirmed) {
          setStatus('Confirm that change in the review before accepting it.');
          return;
        }
        const result = acceptDraftChanges(stripPlanEnvelope(current), draft, editIds);
        if (!result.ok) {
          setDialog({ type: 'message', title: 'Could not accept that change', message: result.errors.join(' ') });
          return;
        }
        const drafts = current.drafts!.map((item) => (item.id === draftId ? result.draft : item));
        if (current?.planId) recordDecision(current.planId, draftId, 'accepted', editIds);
        writeFile(planFile(result.committed, drafts, current.activeDraftId), 'Accepted the change into the committed plan.');
        setImpact(null);
      },
      rejectDraftEdit: (draftId, editIds) => {
        commitPendingMoveIfDraft();
        if (!canLeaveDetails()) return;
        const current = fileRef.current;
        const draft = current?.drafts?.find((item) => item.id === draftId);
        if (!draft) return;
        if (current?.planId) recordDecision(current.planId, draftId, 'rejected', editIds);
        replaceDraft(draftId, rejectDraftChanges(draft, editIds), 'Rejected the change.');
        setImpact(null);
      },
      restoreSnapshot: item => {
        const current = fileRef.current;
        if (!current || !canLeaveDetails()) return;
        writeFile(planFile({ ...item.plan, planId: current.planId ?? item.plan.planId }, current.drafts ?? []), `Restored ${item.name}.`);
        setSelection(null);
        setReviewDraftId(null);
        setImpact(null);
        setDialog({ type: 'none' });
      },
      compareSnapshots: (item, other) => {
        const current = fileRef.current;
        if (!current) return;
        const rightLabel = other?.name ?? 'Committed plan';
        setCompareView({
          title: `Compare ${item.name} with ${rightLabel}`,
          leftLabel: item.name, rightLabel,
          left: item.plan, right: other?.plan ?? stripPlanEnvelope(current),
          pendingApply: false,
        });
        setDialog({ type: 'none' });
      },
      openDraftCompare: (id) => {
        commitPendingMoveIfDraft();
        const current = fileRef.current;
        const draft = current?.drafts?.find((item) => item.id === id);
        if (!current || !draft) return;
        const applied = applyDraftEdits(current, draft.edits);
        if (!applied.ok) {
          setDialog({ type: 'message', title: 'Could not compare that draft', message: applied.errors.join(' ') });
          return;
        }
        setReviewDraftId(null);
        setCompareView({
          title: `Compare committed plan with ${draft.name}`,
          leftLabel: 'Committed plan',
          rightLabel: draft.name,
          left: stripPlanEnvelope(current),
          right: applied.program,
          draftId: draft.id,
          pendingApply: false,
        });
      },
      compareWithProgram: (other, label) => {
        commitPendingMoveIfDraft();
        const current = fileRef.current;
        const open = workingRef.current;
        if (!current || !open) return;
        const otherView = viewProgram(other);
        const active = current.drafts?.find((draft) => draft.id === current.activeDraftId);
        setCompareView({
          title: `Compare with ${label}`,
          leftLabel: active ? active.name : 'Open plan',
          rightLabel: label,
          left: open,
          right: otherView,
          pendingApply: false,
          note: 'The file stays on this computer. The open plan is not replaced.',
        });
      },
      closeCompare: () => {
        commitPendingMoveIfDraft();
        setCompareView(null);
      },
      setDraftEdits: (draftId, edits) => {
        commitPendingMoveIfDraft();
        if (!canLeaveDetails()) return;
        const current = fileRef.current;
        const draft = current?.drafts?.find((item) => item.id === draftId);
        if (!draft) return;
        const next = withDraftEdits({ ...draft, edits: [] }, edits);
        if (!next.ok) {
          setDialog({ type: 'message', title: 'Could not store those edits', message: next.errors.join(' ') });
          return;
        }
        try {
          validateProgram(next.program);
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Those edits are not a valid plan.';
          setDialog({ type: 'message', title: 'Could not store those edits', message });
          return;
        }
        replaceDraft(draftId, next.draft, 'Updated the draft.');
      },
      isCurrentRevision: (expected) => revisionRef.current === expected,
      saveAiDraft: (draft, expected) => {
        commitPendingMoveIfDraft();
        const current = fileRef.current;
        if (!current || revisionRef.current !== expected || !canLeaveDetails()) return null;
        const drafts = (current.drafts ?? []).some((item) => item.id === draft.id)
          ? current.drafts!.map((item) => (item.id === draft.id ? draft : item))
          : [...(current.drafts ?? []), draft];
        writeFile(planFile(stripPlanEnvelope(current), drafts, draft.id), null);
        return revisionRef.current;
      },
    }),
    [apply, commitPendingMoveIfDraft, confirmMove, compareView, dialog, file, future.length, impact, past.length, pendingMove, previewImpact, program, publish, ready, redo, replaceDraft, resetHistory, reviewDraftId, revision, selection, showPrevious, saved, status, undo, view, writeFile],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreValue {
  const value = useContext(StoreContext);
  if (!value) throw new Error('Store missing');
  return value;
}
