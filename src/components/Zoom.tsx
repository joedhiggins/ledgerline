import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { nextPanelPercent, scrollLeftAfterZoom, timelineWheelPreventsPageZoom } from '../logic/zoom';
import type { ViewId } from '../store';

export function useAxisZoom(initial: number, labelWidth: number, step: (width: number, delta: number) => number) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(initial);
  const pending = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (pending.current !== null) el.scrollLeft = pending.current;
    pending.current = null;
    function resize(event: WheelEvent) {
      if (!timelineWheelPreventsPageZoom(event)) return;
      event.preventDefault();
      const next = step(width, event.deltaY);
      if (next === width) return;
      const port = event.currentTarget as HTMLElement;
      pending.current = scrollLeftAfterZoom({
        pxPerDay: width, nextPxPerDay: next, scrollLeft: port.scrollLeft,
        viewportX: Math.max(0, event.clientX - port.getBoundingClientRect().left - labelWidth),
      });
      setWidth(next);
    }
    el.addEventListener('wheel', resize, { passive: false });
    return () => el.removeEventListener('wheel', resize);
  }, [width, labelWidth, step]);
  const controls = (
    <div className="zoom" aria-label="Horizontal zoom" role="group">
      <button type="button" aria-label="Zoom out" onClick={() => setWidth(step(width, 100))}>−</button>
      <button type="button" onClick={() => setWidth(initial)}>Reset</button>
      <button type="button" aria-label="Zoom in" onClick={() => setWidth(step(width, -100))}>+</button>
    </div>
  );
  return { scrollRef, width, controls };
}

export function ViewBody({ view, children }: { view: ViewId; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [levels, setLevels] = useState<Partial<Record<ViewId, number>>>({});
  const percent = levels[view] ?? 100;
  function reset() {
    setLevels(previous => ({ ...previous, [view]: 100 }));
  }
  useEffect(() => {
    const panel = ref.current;
    if (!panel || view === 'gantt' || view === 'people') return;
    const wheel = (event: WheelEvent) => {
      if (!timelineWheelPreventsPageZoom(event)) return;
      event.preventDefault();
      setLevels(previous => ({ ...previous, [view]: nextPanelPercent(previous[view] ?? 100, event.deltaY) }));
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== '0' || !timelineWheelPreventsPageZoom(event) || !panel.matches(':hover, :focus-within')) return;
      event.preventDefault();
      reset();
    };
    panel.addEventListener('wheel', wheel, { passive: false });
    window.addEventListener('keydown', key);
    return () => {
      panel.removeEventListener('wheel', wheel);
      window.removeEventListener('keydown', key);
    };
  }, [view]);
  return (
    <div className="viewbody" ref={ref}>
      {percent !== 100 && <button type="button" className="panel-reset" onClick={reset}>{percent}% · Reset</button>}
      {view === 'gantt' || view === 'people' ? children : (
        <div className="panel-content" style={{ zoom: percent / 100 }}>{children}</div>
      )}
    </div>
  );
}
