-- data_json is a StoredHistory (src/worker/lib/snow-history.ts).
CREATE TABLE snow_history (
  mountain_id TEXT PRIMARY KEY,
  fetched_at INTEGER,
  last_attempt_at INTEGER NOT NULL,
  data_json TEXT
);
