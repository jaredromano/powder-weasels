-- The mountain list's answer, one row per mountain. summary_json is a MountainSummary (src/shared/types.ts).
CREATE TABLE list_rows (
  mountain_id TEXT PRIMARY KEY,
  version INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  summary_json TEXT NOT NULL
);
