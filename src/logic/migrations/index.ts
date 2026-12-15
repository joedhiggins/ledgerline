/**
 * Plan-file migrations, one step per issue.
 *
 * 1. Issue #9 — `migrateNotesAndRules` (schemaVersion 2: `rules`, person `notes`).
 *
 * Add the next migration as its own module and call it below, after this one.
 */
export { NOTES_RULES_SCHEMA_VERSION as SCHEMA_VERSION } from './notes-rules';

import { migrateNotesAndRules } from './notes-rules';

export function applyPlanMigrations(record: Record<string, unknown>): Record<string, unknown> {
  return migrateNotesAndRules(record);
}
