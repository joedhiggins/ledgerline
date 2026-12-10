const STORAGE_KEY = 'ledgerline.collapsed.v1';

export function toggleCollapsed(state: Record<string, boolean>, id: string): Record<string, boolean> {
  return { ...state, [id]: !state[id] };
}

export function loadCollapsed(storage: Pick<Storage, 'getItem'> | null = globalThis.localStorage ?? null): Record<string, boolean> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (value === true && key) out[key] = true;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveCollapsed(
  state: Record<string, boolean>,
  storage: Pick<Storage, 'setItem'> | null = globalThis.localStorage ?? null,
): void {
  if (!storage) return;
  const compact = Object.fromEntries(Object.entries(state).filter(([, value]) => value));
  storage.setItem(STORAGE_KEY, JSON.stringify(compact));
}
