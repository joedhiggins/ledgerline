import { useRef, type PointerEvent } from 'react';
import { bound, DEFAULT_LAYOUT } from '../logic/layout';
import { useLayout } from './LayoutContext';

const labels = {
  labelWidth: 'Task label width', peopleLabelWidth: 'Person label width',
  inspectorWidth: 'Inspector width', impactHeight: 'Impact height',
};

export function Splitter({ field }: { field: keyof typeof labels }) {
  const { layout, ranges, update } = useLayout();
  const drag = useRef(0);
  const horizontal = field === 'impactHeight';
  const sign = horizontal || field === 'inspectorWidth' ? -1 : 1;
  const position = (event: PointerEvent) => sign * (horizontal ? event.clientY : event.clientX);
  const range = ranges[field];
  const value = layout[field];
  const resize = (size: number) => update({ [field]: bound(size, range) });
  return (
    <div role="separator" tabIndex={0} className="splitter"
      aria-label={labels[field]} aria-orientation={horizontal ? 'horizontal' : 'vertical'}
      aria-valuemin={range.min} aria-valuemax={range.max} aria-valuenow={value}
      onDoubleClick={() => update({ [field]: DEFAULT_LAYOUT[field] })}
      onPointerDown={event => {
        if (event.button !== 0) return;
        drag.current = value - position(event);
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) resize(drag.current + position(event));
      }}
      onKeyDown={event => {
        const step = sign * (event.shiftKey ? 64 : 16);
        if (event.key === 'Home') resize(range.min);
        else if (event.key === 'End') resize(range.max);
        else if (event.key === (horizontal ? 'ArrowUp' : 'ArrowLeft')) resize(value - step);
        else if (event.key === (horizontal ? 'ArrowDown' : 'ArrowRight')) resize(value + step);
        else return;
        event.preventDefault();
        event.stopPropagation();
      }}
    />
  );
}
