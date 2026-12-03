CREATE TABLE IF NOT EXISTS sync_records (
  record_key TEXT PRIMARY KEY,
  namespace TEXT NOT NULL,
  bucket INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL,
  record_hash INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_records_bucket ON sync_records(bucket);
