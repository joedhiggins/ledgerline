/**
 * Issue #9 — people notes and plan rules.
 *
 * The board writes schemaVersion 2. Version 1 still imports: this step adds
 * `rules: []` when the list is missing and leaves every other field alone,
 * including person `notes`, which already existed.
 *
 * Parallel file-format work (drafts, compare, snapshots) should add its own
 * file in this folder and call it from `applyPlanMigrations`. Do not put
 * those fields in this function.
 */
export const NOTES_RULES_SCHEMA_VERSION = 2 as const;

export function migrateNotesAndRules(record: Record<string, unknown>): Record<string, unknown> {
  const version = record.schemaVersion;
  if (version !== 1 && version !== NOTES_RULES_SCHEMA_VERSION) {
    throw new Error('schemaVersion must be 1 or 2.');
  }
  return {
    ...record,
    schemaVersion: NOTES_RULES_SCHEMA_VERSION,
    rules: record.rules === undefined ? [] : record.rules,
  };
}
