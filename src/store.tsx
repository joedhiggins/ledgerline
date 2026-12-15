import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { analyzeImpact, type ImpactReport } from './logic/impact';
import { applyMove, type MoveMode, type MoveSpec } from './logic/move';
import { shiftDeliverable as shiftDeliverableMutation, shiftProject as shiftProjectMutation, shiftTasks as shiftTasksMutation, type Mutation } from './logic/mutate';
import { logDiagnostic } from './diagnostics';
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
  | { type: 'message'; title: string; message: string };

interface StoreValue {
  ready: boolean;
  program: Program | null;
  revision: number;
  view: ViewId;
  setView: (view: ViewId) => void;
  selection: Selection | null;
  setSelection: (selection: Selection | null) => void;
  impact: ImpactReport | null;
  dismissImpact: () => void;
  showPrevious: boolean;
  setShowPrevious: (value: boolean) => void;
  status: string | null;
  clearStatus: () => void;
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  loadSample: () => void;
  replaceProgram: (program: Program, status: string) => void;
  clearLocal: () => void;
  apply: (mutation: Mutation) => void;
  shiftTasks: (ids: string[], delta: number) => void;
  shiftProject: (projectId: string, delta: number) => void;
  shiftDeliverable: (deliverableId: string, delta: number) => void;
  pendingMove: MoveSpec | null;
  stageMove: (move: Pick<MoveSpec, 'kind' | 'id' | 'delta'> & Partial<Pick<MoveSpec, 'taskPatch' | 'deliverablePatch'>>) => void;
  setMoveMode: (mode: MoveMode) => void;
  setIncludeOtherProjects: (include: boolean) => void;
  confirmMove: () => void;
  cancelMove: () => void;
  dialog: DialogState;
  openDialog: (dialog: DialogState) => void;
  closeDialog: () => void;
}

const StoreContext = createContext<StoreValue | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [program, setProgram] = useState<Program | null>(null);
  const [revision, setRevision] = useState(0);
  const [ready, setReady] = useState(false);
  const [past, setPast] = useState<Program[]>([]);
  const [future, setFuture] = useState<Program[]>([]);
  const [impact, setImpact] = useState<ImpactReport | null>(null);
  const [showPrevious, setShowPrevious] = useState(true);
  const [view, setView] = useState<ViewId>('gantt');
  const [selection, setSelection] = useState<Selection | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState>({ type: 'none' });
  const [pendingMove, setPendingMove] = useState<MoveSpec | null>(null);
  const programRef = useRef<Program | null>(null);
  const pendingRef = useRef<MoveSpec | null>(null);
  const pastRef = useRef<Program[]>([]);
  const futureRef = useRef<Program[]>([]);
  programRef.current = program;
  pendingRef.current = pendingMove;

  const rememberHistory = useCallback((nextPast: Program[], nextFuture: Program[]) => {
    pastRef.current = nextPast;
    futureRef.current = nextFuture;
    setPast(nextPast);
    setFuture(nextFuture);
  }, []);

  const bump = useCallback((next: Program | null) => {
    programRef.current = next;
    setProgram(next);
    setRevision((value) => value + 1);
  }, []);

  useEffect(() => {
    const stored = loadStoredProgram();
    if (stored) {
      bump(stored);
      logDiagnostic('Loaded the plan stored in this browser.', 'info');
    } else {
      logDiagnostic('No plan is stored in this browser.', 'info');
    }
    setReady(true);
  }, [bump]);

  useEffect(() => {
    if (!ready) return;
    try {
      saveStoredProgram(program);
      if (!program) return;
      const stamp = new Date().toISOString();
      markStoredSave(stamp);
      logDiagnostic(`Saved the plan in this browser at ${stamp}.`, 'info');
    } catch {
      setStatus('Could not save in this browser. The plan is still open in this tab.');
    }
  }, [program, ready]);

  const apply = useCallback(
    (mutation: Mutation) => {
      const current = programRef.current;
      if (!current || !mutation.action) return;
      const report = analyzeImpact(
        current,
        mutation.program,
        mutation.action,
        mutation.directIds,
        mutation.requestedStarts,
        mutation.stable,
        mutation.cycles,
      );
      rememberHistory([...pastRef.current, current].slice(-50), []);
      bump(mutation.program);
      const meaningful =
        report.moves.length > 0 ||
        report.deliverableMoves.length > 0 ||
        report.warnings.length > 0 ||
        report.resolved.length > 0 ||
        report.funds.length > 0;
      setImpact(meaningful ? report : null);
      setShowPrevious(true);
      setStatus(meaningful ? null : `${mutation.action}. No schedule conflicts.`);
    },
    [bump, rememberHistory],
  );

  const undo = useCallback(() => {
    const current = programRef.current;
    const items = pastRef.current;
    if (!current || items.length === 0) return;
    const previous = items[items.length - 1]!;
    rememberHistory(items.slice(0, -1), [current, ...futureRef.current].slice(0, 50));
    bump(previous);
    setImpact(null);
    setStatus('Undid the last change.');
  }, [bump, rememberHistory]);

  const redo = useCallback(() => {
    const current = programRef.current;
    const items = futureRef.current;
    if (!current || items.length === 0) return;
    const next = items[0]!;
    rememberHistory([...pastRef.current, current].slice(-50), items.slice(1));
    bump(next);
    setImpact(null);
    setStatus('Redid the change.');
  }, [bump, rememberHistory]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target;
      if (target instanceof HTMLElement) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return;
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
  }, [rememberHistory]);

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
      revision,
      view,
      setView,
      selection,
      setSelection,
      impact: previewImpact ?? impact,
      pendingMove,
      stageMove: (move) => {
        setPendingMove((current) => ({
          kind: move.kind,
          id: move.id,
          delta: move.delta,
          mode: current && current.kind === move.kind && current.id === move.id ? current.mode : 'dependents',
          includeOtherProjects: current && current.kind === move.kind && current.id === move.id ? current.includeOtherProjects : false,
          ...(move.taskPatch ? { taskPatch: move.taskPatch } : current && current.kind === move.kind && current.id === move.id && current.taskPatch ? { taskPatch: current.taskPatch } : {}),
          ...(move.deliverablePatch ? { deliverablePatch: move.deliverablePatch } : current && current.kind === move.kind && current.id === move.id && current.deliverablePatch ? { deliverablePatch: current.deliverablePatch } : {}),
        }));
      },
      setMoveMode: (mode) => setPendingMove((current) => (current ? { ...current, mode } : current)),
      setIncludeOtherProjects: (include) => setPendingMove((current) => (current ? { ...current, includeOtherProjects: include } : current)),
      confirmMove: () => {
        const current = programRef.current;
        const pending = pendingRef.current;
        if (!current || !pending || pending.delta === 0) {
          setPendingMove(null);
          return;
        }
        apply(applyMove(current, pending));
        setPendingMove(null);
      },
      cancelMove: () => setPendingMove(null),
      dismissImpact: () => {
        setPendingMove(null);
        setImpact(null);
      },
      showPrevious,
      setShowPrevious,
      status,
      clearStatus: () => setStatus(null),
      canUndo: past.length > 0,
      canRedo: future.length > 0,
      undo,
      redo,
      loadSample: () => {
        bump(structuredClone(sampleProgram));
        resetHistory();
        setView('gantt');
        setStatus('Loaded the fictional Sentinel Mesa sample. It is stored only in this browser.');
        setDialog({ type: 'none' });
      },
      replaceProgram: (next, message) => {
        bump(next);
        resetHistory();
        setStatus(message);
      },
      clearLocal: () => {
        clearStoredProgram();
        bump(null);
        resetHistory();
        setStatus('Cleared the plan stored in this browser.');
        setDialog({ type: 'none' });
      },
      apply,
      shiftTasks: (ids, delta) => {
        const current = programRef.current;
        if (!current) return;
        apply(shiftTasksMutation(current, ids, delta));
      },
      shiftProject: (projectId, delta) => {
        const current = programRef.current;
        if (!current) return;
        apply(shiftProjectMutation(current, projectId, delta));
      },
      shiftDeliverable: (deliverableId, delta) => {
        const current = programRef.current;
        if (!current) return;
        apply(shiftDeliverableMutation(current, deliverableId, delta));
      },
      dialog,
      openDialog: setDialog,
      closeDialog: () => setDialog({ type: 'none' }),
    }),
    [apply, dialog, future.length, impact, past.length, pendingMove, previewImpact, program, ready, redo, resetHistory, revision, selection, showPrevious, status, undo, view, bump],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreValue {
  const value = useContext(StoreContext);
  if (!value) throw new Error('Store missing');
  return value;
}
