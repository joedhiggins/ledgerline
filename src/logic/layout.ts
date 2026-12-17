export type WorkspaceLayout = {
  labelWidth: number;
  peopleLabelWidth: number;
  inspectorWidth: number;
  inspectorOpen: boolean;
  impactHeight: number;
};
export const DEFAULT_LAYOUT: WorkspaceLayout = {
  labelWidth: 300, peopleLabelWidth: 220, inspectorWidth: 332, inspectorOpen: true, impactHeight: 260,
};
const key = 'ledgerline.layout.v1';
type Viewport = { width: number; height: number };

function normalize(value: Partial<WorkspaceLayout>): WorkspaceLayout {
  const result = { ...DEFAULT_LAYOUT };
  for (const field of Object.keys(result) as (keyof WorkspaceLayout)[]) {
    if (field === 'inspectorOpen') {
      if (typeof value[field] === 'boolean') result[field] = value[field];
    } else {
      const size = value[field];
      if (typeof size === 'number' && Number.isFinite(size)) result[field] = size;
    }
  }
  return result;
}

export function layoutRanges(layout: WorkspaceLayout, { width, height }: Viewport) {
  const inspectorWidth = { min: 260, max: Math.max(260, Math.min(640, width - 560)) };
  const mainWidth = width - (layout.inspectorOpen ? bound(layout.inspectorWidth, inspectorWidth) + 8 : 28);
  const label = { min: 160, max: Math.max(160, Math.min(560, mainWidth - 240)) };
  return {
    inspectorWidth, labelWidth: label, peopleLabelWidth: label,
    impactHeight: { min: 120, max: Math.max(120, Math.floor(height * 0.6)) },
  };
}

export function bound(value: number, { min, max }: { min: number; max: number }) {
  return Math.max(min, Math.min(value, max));
}

export function clampLayout(layout: WorkspaceLayout, viewport: Viewport) {
  const result = normalize(layout);
  const ranges = layoutRanges(result, viewport);
  for (const field of Object.keys(ranges) as (keyof typeof ranges)[]) {
    result[field] = bound(result[field], ranges[field]);
  }
  return result;
}

export function loadLayout() {
  try {
    return normalize(JSON.parse(localStorage.getItem(key) ?? '{}'));
  } catch {
    return { ...DEFAULT_LAYOUT };
  }
}

export function saveLayout(layout: WorkspaceLayout) {
  try {
    localStorage.setItem(key, JSON.stringify(normalize(layout)));
  } catch {
    // Keep resizing available in memory when storage is blocked.
  }
}

export interface TimelineLayout {
  zoom: number;
  collapsed: Record<string, boolean>;
  left?: number;
  top?: number;
}

export function loadTimeline(id: string): TimelineLayout {
  try {
    const value = JSON.parse(localStorage.getItem('ledgerline.timeline.' + id) ?? 'null');
    if (Number.isFinite(value?.zoom) && value.collapsed && typeof value.collapsed === 'object') {
      return {
        zoom: value.zoom,
        collapsed: Object.fromEntries(Object.entries(value.collapsed).filter(([, v]) => v === true).map(([id]) => [id, true])),
        left: Number.isFinite(value.left) ? value.left : undefined,
        top: Number.isFinite(value.top) ? value.top : undefined,
      };
    }
  } catch {
    // Storage may be unavailable or malformed.
  }
  return { zoom: 8, collapsed: {} };
}

export function saveTimeline(id: string, value: TimelineLayout) {
  try {
    localStorage.setItem('ledgerline.timeline.' + id, JSON.stringify(value));
  } catch {
    // Keep the current view usable without storage.
  }
}
