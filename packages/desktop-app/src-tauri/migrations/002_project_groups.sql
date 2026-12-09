-- Project groups for the multi-project sidebar.
--
-- Projects keep their existing columns; grouping is additive so migration 001
-- data survives untouched. A group delete ungroups its projects instead of
-- deleting them (the frontend also clears group_id explicitly because SQLite
-- foreign keys are per-connection, not a schema setting).
--
-- `collapsed` persists the sidebar tree state per group across launches.

CREATE TABLE IF NOT EXISTS project_groups (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT    NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  collapsed  INTEGER NOT NULL DEFAULT 0 CHECK (collapsed IN (0, 1)),
  created_at TEXT    NOT NULL
);

ALTER TABLE projects ADD COLUMN group_id INTEGER
  REFERENCES project_groups(id) ON DELETE SET NULL;

ALTER TABLE projects ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;

-- Seed a stable explicit order from the id; the sidebar can reorder later.
UPDATE projects SET sort_order = id WHERE sort_order = 0;

CREATE INDEX IF NOT EXISTS idx_projects_group_order
  ON projects(group_id, sort_order);

CREATE INDEX IF NOT EXISTS idx_project_groups_order
  ON project_groups(sort_order);
