-- Add workspace customization fields to sections and ordering support to tasks.
-- Non-destructive: existing rows receive safe defaults and retain all IDs and relationships.

ALTER TABLE sections ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sections ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sections ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sections ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;

ALTER TABLE tasks ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_sections_order ON sections(pinned DESC, sort_order ASC, name ASC);
CREATE INDEX IF NOT EXISTS idx_tasks_sort_order ON tasks(sort_order);

CREATE TABLE IF NOT EXISTS schema_migrations (
  name TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
