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
