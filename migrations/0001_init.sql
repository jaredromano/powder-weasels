-- Timestamps are unix seconds unless named *_date (YYYY-MM-DD, local).
CREATE TABLE members (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  timezone TEXT NOT NULL,
  digest_enabled INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE follows (
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  mountain_id TEXT NOT NULL,
  threshold_in REAL NOT NULL,
  window_hours INTEGER NOT NULL,
  band TEXT NOT NULL,
  PRIMARY KEY (member_id, mountain_id)
);
CREATE INDEX idx_follows_mountain ON follows(mountain_id);

CREATE TABLE push_subscriptions (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_test_at INTEGER
);
CREATE INDEX idx_push_member ON push_subscriptions(member_id);

-- data_json is a StoredForecast (src/worker/lib/forecast-store.ts).
CREATE TABLE forecasts (
  mountain_id TEXT PRIMARY KEY,
  fetched_at INTEGER,
  last_attempt_at INTEGER NOT NULL,
  data_json TEXT
);

-- data_json is a Conditions (src/shared/types.ts).
CREATE TABLE conditions (
  mountain_id TEXT PRIMARY KEY,
  fetched_at INTEGER,
  last_attempt_at INTEGER NOT NULL,
  data_json TEXT
);

-- One row per member and mountain while a storm alert is active.
CREATE TABLE alert_state (
  member_id TEXT NOT NULL,
  mountain_id TEXT NOT NULL,
  last_amount_in REAL NOT NULL,
  last_sent_at INTEGER NOT NULL,
  PRIMARY KEY (member_id, mountain_id),
  FOREIGN KEY (member_id, mountain_id) REFERENCES follows(member_id, mountain_id) ON DELETE CASCADE
);

-- fetched_at is that of the forecast the text was written from.
CREATE TABLE digests (
  mountain_id TEXT NOT NULL,
  digest_date TEXT NOT NULL,
  text TEXT NOT NULL,
  source TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  PRIMARY KEY (mountain_id, digest_date)
);

CREATE TABLE digest_sends (
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  digest_date TEXT NOT NULL,
  PRIMARY KEY (member_id, digest_date)
);

CREATE TABLE ski_days (
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  mountain_id TEXT NOT NULL,
  ski_date TEXT NOT NULL,
  PRIMARY KEY (member_id, mountain_id, ski_date)
);
CREATE INDEX idx_ski_days_date ON ski_days(ski_date);

CREATE TABLE join_attempts (
  ip_hash TEXT NOT NULL,
  hour INTEGER NOT NULL,
  attempts INTEGER NOT NULL,
  PRIMARY KEY (ip_hash, hour)
);
