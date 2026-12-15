/**
 * Issues #10 and #11 — drafts.
 *
 * schemaVersion stays 2, the same version notes and rules already write.
 * A version 1 file must not carry `drafts` or `activeDraftId`. A version 2
 * file may. This step does not invent another version: no released file used
 * version 2 for only one of these features.
 */
export function migrateDrafts(record: Record<string, unknown>, originalVersion: unknown): Record<string, unknown> {
  if (originalVersion === 1 && (record.drafts !== undefined || record.activeDraftId !== undefined)) {
    throw new Error('drafts require schemaVersion 2.');
  }
  return record;
}
