import { expect, it } from 'vitest';
import { nextPanelPercent, nextWeekWidth, scrollLeftAfterZoom } from './zoom';

it('steps panel zoom and clamps both ends', () => {
  expect(nextPanelPercent(100, -1)).toBe(110);
  expect(nextPanelPercent(150, -100)).toBe(150);
  expect(nextPanelPercent(80, 100)).toBe(75);
  expect(nextPanelPercent(75, 100)).toBe(75);
  expect(nextPanelPercent(75, -100)).toBe(80);
});

it('limits week widths and anchors the column under the pointer', () => {
  expect(nextWeekWidth(52, 10000)).toBe(44);
  expect(nextWeekWidth(52, -10000)).toBe(156);
  expect(scrollLeftAfterZoom({ pxPerDay: 50, nextPxPerDay: 75, viewportX: 125, scrollLeft: 75 })).toBe(175);
});
