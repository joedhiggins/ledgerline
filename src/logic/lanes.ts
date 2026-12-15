/** Inclusive dates. A lane is free when its last bar ends before the next one starts. */
export interface LaneItem {
  id: string;
  start: string;
  end: string;
}

export interface LanePlacement {
  lane: number;
  laneCount: number;
}

export const LANE_PITCH = 18;
export const ROW_MIN = 34;

export function assignLanes(items: LaneItem[]): Map<string, LanePlacement> {
  const ordered = [...items].sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || a.id.localeCompare(b.id));
  const laneEnds: string[] = [];
  const laneById = new Map<string, number>();
  for (const item of ordered) {
    let lane = laneEnds.findIndex((end) => end < item.start);
    if (lane < 0) {
      lane = laneEnds.length;
      laneEnds.push(item.end);
    } else {
      laneEnds[lane] = item.end;
    }
    laneById.set(item.id, lane);
  }
  const laneCount = Math.max(1, laneEnds.length);
  const placed = new Map<string, LanePlacement>();
  for (const item of items) {
    placed.set(item.id, { lane: laneById.get(item.id) ?? 0, laneCount });
  }
  return placed;
}

export function lanesHeight(laneCount: number): number {
  return Math.max(ROW_MIN, 8 + Math.max(1, laneCount) * LANE_PITCH);
}

export function laneTop(lane: number): number {
  return 4 + lane * LANE_PITCH;
}

/** A label narrower than this is hidden. The full name stays on the bar's title. */
export const LANE_LABEL_MIN_PX = 28;

/**
 * Place a label inside its bar, in the visible part of the bar, stopping before
 * the next obstacle (a deliverable marker). Coordinates are pixels from the bar's left.
 * `viewStart` and `viewEnd` are the visible window; omit them when the whole bar is visible.
 */
export function laneLabelBox(
  barWidth: number,
  obstacles: number[],
  viewStart = 0,
  viewEnd = barWidth,
): { show: boolean; left: number; width: number } {
  if (!Number.isFinite(barWidth) || barWidth <= 0) return { show: false, left: 0, width: 0 };
  const inset = 4;
  const pad = 8;
  const radius = 10;
  const start = Math.max(0, Math.min(barWidth, viewStart));
  const end = Math.max(start, Math.min(barWidth, viewEnd));
  const regionStart = Math.max(inset, start);
  const regionEnd = end - pad;
  if (regionEnd - regionStart < LANE_LABEL_MIN_PX) return { show: false, left: 0, width: 0 };
  const blocked = obstacles
    .filter((value) => Number.isFinite(value))
    .map((value) => [value - radius, value + radius] as const)
    .filter(([from, to]) => to > regionStart && from < regionEnd)
    .sort((a, b) => a[0] - b[0]);
  let cursor = regionStart;
  for (const [from, to] of blocked) {
    const gapEnd = Math.min(from, regionEnd);
    const gap = Math.floor(Math.min(gapEnd - cursor, 180));
    if (gap >= LANE_LABEL_MIN_PX) return { show: true, left: cursor, width: gap };
    cursor = Math.max(cursor, to);
  }
  const width = Math.floor(Math.min(regionEnd - cursor, 180));
  if (width < LANE_LABEL_MIN_PX) return { show: false, left: 0, width: 0 };
  return { show: true, left: cursor, width };
}
