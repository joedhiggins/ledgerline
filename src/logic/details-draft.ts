// Decides whether an Inspector Details form has unsaved user edits and
// whether an untouched form should re-sync to a changed plan value.
// Keys are JSON strings of the form draft, the value it was last synced to
// (baseline) and the current plan value.
export function detailsDraftState(draftKey: string, baselineKey: string, valueKey: string) {
  const dirty = draftKey !== baselineKey;
  return { dirty, resync: !dirty && valueKey !== baselineKey };
}
