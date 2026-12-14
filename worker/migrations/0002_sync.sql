-- Phase 4: sync. Routes gain the "no dirt roads" mode and store full stops; a revision counter lets the app
-- ask "anything new?" cheaply. Nothing has been deployed yet, so saved_routes is rebuilt rather than migrated.

DROP TABLE saved_routes;

CREATE TABLE saved_routes (
  id         TEXT PRIMARY KEY,              -- 'route-' + random
  name       TEXT NOT NULL,
  stops      TEXT NOT NULL,                 -- JSON array of {id|null, x, y, name}
  mode       TEXT NOT NULL DEFAULT 'drive' CHECK (mode IN ('drive', 'drive-no-minor', 'foot')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

INSERT INTO settings (key, value) VALUES ('rev', '0') ON CONFLICT (key) DO NOTHING;
