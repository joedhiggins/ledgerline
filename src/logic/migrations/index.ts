/**
 * Plan-file migrations, one step per issue. Both stay on schemaVersion 2.
 *
 * 1. Issue #9 — `migrateNotesAndRules` (`rules`, person `notes`).
 * 2. Issues #10 and #11 — `migrateDrafts` (`drafts`, `activeDraftId`).
 *
 * A version 1 file runs both steps and is stored as version 2.
 */
export { NOTES_RULES_SCHEMA_VERSION as SCHEMA_VERSION } from './notes-rules';

import { migrateDrafts } from './drafts';
import { migrateNotesAndRules } from './notes-rules';

export function applyPlanMigrations(record: Record<string, unknown>): Record<string, unknown> {
  const originalVersion = record.schemaVersion;
  return migrateDrafts(migrateNotesAndRules(record), originalVersion);
}
