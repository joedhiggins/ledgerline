/** Same limits as the timeline zoom buttons. */
export const MIN_PX_PER_DAY = 2.5;
export const MAX_PX_PER_DAY = 22;

export function clampPxPerDay(value: number): number {
  if (!Number.isFinite(value)) return MIN_PX_PER_DAY;
  return Math.min(MAX_PX_PER_DAY, Math.max(MIN_PX_PER_DAY, value));
}

/** Ctrl or Cmd plus wheel is the browser's page-zoom gesture. The timeline must cancel it. */
export function timelineWheelPreventsPageZoom(event: { ctrlKey: boolean; metaKey: boolean }): boolean {
  return event.ctrlKey || event.metaKey;
}

/** Wheel down (positive deltaY) zooms out. One notch is about 100 pixels. */
export function nextPxPerDay(current: number, deltaY: number): number {
  const steps = deltaY / 100;
  return clampPxPerDay(current * Math.pow(1.12, -steps));
}

/**
 * Keep the date under the cursor fixed. `viewportX` is the pointer's x inside the
 * scrollport; `scrollLeft` is the timeline's horizontal scroll.
 */
export function scrollLeftAfterZoom(input: {
  pxPerDay: number;
  nextPxPerDay: number;
  viewportX: number;
  scrollLeft: number;
}): number {
  const current = input.pxPerDay;
  if (!(current > 0)) return Math.max(0, input.scrollLeft);
  const contentX = input.viewportX + input.scrollLeft;
  const day = contentX / current;
  return Math.max(0, day * input.nextPxPerDay - input.viewportX);
}

export function nextWeekWidth(current: number, deltaY: number): number {
  return Math.min(156, Math.max(44, current * Math.pow(1.12, -deltaY / 100)));
}

export function nextPanelPercent(current: number, deltaY: number): number {
  if (!Number.isFinite(current) || !Number.isFinite(deltaY)) return 100;
  const step = current <= 80 && deltaY > 0 || current < 80 ? 5 : 10;
  return Math.max(75, Math.min(150, current - Math.sign(deltaY) * step));
}
