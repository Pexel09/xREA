-- Project registry + clone-risk history.
--
-- Applied by tauri-plugin-sql on first launch. Timestamps are ISO-8601 UTC
-- strings so they sort lexicographically and survive JSON round-trips.
-- Deleting a project deletes its children explicitly in the frontend
-- registry (SQLite foreign_keys is per-connection, not a schema setting).

CREATE TABLE IF NOT EXISTS projects (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  path                  TEXT    NOT NULL UNIQUE,
  display_name          TEXT    NOT NULL,
  added_at              TEXT    NOT NULL,
  last_opened_at        TEXT,
  last_scan_at          TEXT,
  last_risk_score       INTEGER CHECK (last_risk_score BETWEEN 0 AND 100),
  protection_status     TEXT    NOT NULL DEFAULT 'unprotected'
                        CHECK (protection_status IN ('unprotected', 'partial', 'protected')),
  shield_active         INTEGER NOT NULL DEFAULT 0 CHECK (shield_active IN (0, 1)),
  last_scan_fingerprint TEXT,
  path_status           TEXT    NOT NULL DEFAULT 'ok'
                        CHECK (path_status IN ('ok', 'missing'))
);

CREATE TABLE IF NOT EXISTS risk_scores (
  id                          INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id                  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  score                       INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100),
  score_before                INTEGER CHECK (score_before BETWEEN 0 AND 100),
  trigger                     TEXT    NOT NULL CHECK (trigger IN ('scan', 'protect')),
  recorded_at                 TEXT    NOT NULL,
  findings_critical           INTEGER NOT NULL DEFAULT 0,
  findings_high               INTEGER NOT NULL DEFAULT 0,
  findings_medium             INTEGER NOT NULL DEFAULT 0,
  findings_low                INTEGER NOT NULL DEFAULT 0,
  sensitive_files             INTEGER NOT NULL DEFAULT 0,
  unprotected_sensitive_files INTEGER NOT NULL DEFAULT 0,
  shield_active               INTEGER NOT NULL DEFAULT 0 CHECK (shield_active IN (0, 1))
);

CREATE INDEX IF NOT EXISTS idx_risk_scores_project_time
  ON risk_scores(project_id, recorded_at);

CREATE TABLE IF NOT EXISTS protected_files (
  project_id   INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  file         TEXT    NOT NULL,
  build_id     TEXT    NOT NULL,
  protected_at TEXT    NOT NULL,
  PRIMARY KEY (project_id, file)
);
