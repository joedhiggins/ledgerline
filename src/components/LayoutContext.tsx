import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { clampLayout, layoutRanges, loadLayout, saveLayout, type WorkspaceLayout } from '../logic/layout';

const viewport = () => ({ width: window.innerWidth, height: window.innerHeight });
const Context = createContext<{
  layout: WorkspaceLayout;
  ranges: ReturnType<typeof layoutRanges>;
  update: (patch: Partial<WorkspaceLayout>) => void;
} | null>(null);

export function LayoutProvider({ children }: { children: ReactNode }) {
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
  return <Context.Provider value={{ layout, ranges: layoutRanges(layout, size), update }}>{children}</Context.Provider>;
}

export function useLayout() {
  return useContext(Context)!;
}
