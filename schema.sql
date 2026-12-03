-- Cloudflare D1 Schema for ShiftMaster (schedule_tares)
-- Database ID: 27f1211f-40da-460d-9591-b2bb8b23b365

CREATE TABLE IF NOT EXISTS staff_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  config_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS realisasi_months (
  year INTEGER NOT NULL,
  month INTEGER NOT NULL,
  overrides_json TEXT NOT NULL DEFAULT '{}',
  rolling_logs_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (year, month)
);
