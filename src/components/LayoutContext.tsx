import type { Issue } from '../logic/issues';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { clampLayout, layoutRanges, loadLayout, saveLayout, type WorkspaceLayout } from '../logic/layout';

const viewport = () => ({ width: window.innerWidth, height: window.innerHeight });
type WorkspaceMode = 'normal' | 'focus' | 'expanded';
const Context = createContext<{
  settingsRequest: boolean;
  requestSettings: (open: boolean) => void;
  target: Issue | null;
  setTarget: (target: Issue | null) => void;
  mode: WorkspaceMode;
  setMode: (mode: WorkspaceMode) => void;
  layout: WorkspaceLayout;
  ranges: ReturnType<typeof layoutRanges>;
  update: (patch: Partial<WorkspaceLayout>) => void;
} | null>(null);

export function LayoutProvider({ children }: { children: ReactNode }) {
  const [settingsRequest, setSettingsRequest] = useState(false);
  const [target, setTarget] = useState<Issue | null>(null);
  useEffect(() => {
    if (!target) return;
    const frame = requestAnimationFrame(() => {
      const id = CSS.escape(target.selection.id);
      const date = target.view === 'people' ? `[data-week="${target.date}"]` : '';
      document.querySelector(`[data-entity="${id}"]${date}`)?.scrollIntoView({ block: 'center', inline: 'center' });
      setTarget(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [target]);
  const [mode, setMode] = useState<WorkspaceMode>('normal');
  const [preferred, setPreferred] = useState(loadLayout);
  const [size, setSize] = useState(viewport);
  useEffect(() => {
    const resize = () => setSize(viewport());
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  useEffect(() => saveLayout(preferred), [preferred]);
  const layout = clampLayout(preferred, size);
  function update(patch: Partial<WorkspaceLayout>) {
    setPreferred(previous => ({ ...previous, ...patch }));
  }
  return <Context.Provider value={{ settingsRequest, requestSettings: setSettingsRequest, target, setTarget, mode, setMode, layout, ranges: layoutRanges(layout, size), update }}>{children}</Context.Provider>;
}

export function useLayout() {
  return useContext(Context)!;
}
