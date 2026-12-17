import { afterEach, expect, it, vi } from 'vitest';
import { clampLayout, DEFAULT_LAYOUT, loadLayout, saveLayout } from './layout';

afterEach(() => { vi.unstubAllGlobals(); });

it('keeps space for the chart and respects minimum sizes', () => {
  const preferred = { ...DEFAULT_LAYOUT, labelWidth: 900, peopleLabelWidth: 0, inspectorWidth: 900, impactHeight: 800 };
  expect(clampLayout(preferred, { width: 960, height: 600 })).toEqual({
    labelWidth: 312, peopleLabelWidth: 160, inspectorWidth: 400, inspectorOpen: true, impactHeight: 360,
  });
  expect(clampLayout({ ...preferred, inspectorOpen: false }, { width: 960, height: 600 }).labelWidth).toBe(560);
  expect(clampLayout(preferred, { width: 400, height: 180 })).toMatchObject({ inspectorWidth: 260, impactHeight: 120, labelWidth: 160 });
  expect(preferred.labelWidth).toBe(900);
});

it('round trips preferences and tolerates malformed values and unavailable storage', () => {
  const data = new Map<string,string>();
  vi.stubGlobal('localStorage', { getItem: data.get.bind(data), setItem: data.set.bind(data) });
  const layout = { ...DEFAULT_LAYOUT, inspectorOpen: false };
  saveLayout(layout);
  expect(loadLayout()).toEqual(layout);
  for (const raw of ['{', 'null', '{"labelWidth":"wide","inspectorOpen":0}']) {
    data.set('ledgerline.layout.v1', raw);
    expect(loadLayout()).toEqual(DEFAULT_LAYOUT);
  }
  vi.stubGlobal('localStorage', undefined);
  saveLayout(layout);
  expect(loadLayout()).toEqual(DEFAULT_LAYOUT);
});
