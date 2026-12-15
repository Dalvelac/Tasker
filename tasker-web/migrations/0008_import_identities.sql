CREATE TABLE IF NOT EXISTS import_identities (
  entity_type TEXT NOT NULL CHECK (entity_type IN ('section', 'task', 'tag')),
  fingerprint TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (entity_type, fingerprint)
);
CREATE INDEX IF NOT EXISTS idx_import_identities_target ON import_identities(entity_type, target_id);
