-- Progress, notes, custom pins, saved routes and settings for one user.
-- Location ids are upstream `id`s and are permanent keys (see CLAUDE.md).

CREATE TABLE found (
  id         TEXT PRIMARY KEY,
  state      TEXT NOT NULL DEFAULT 'found' CHECK (state IN ('found', 'archived')),
  found_at   INTEGER NOT NULL,              -- unix ms
  updated_at INTEGER NOT NULL
);

CREATE TABLE notes (
  id         TEXT PRIMARY KEY,              -- upstream location id or custom pin id
  text       TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE custom_pins (
  id         TEXT PRIMARY KEY,              -- 'pin-' + random
  x          REAL NOT NULL,                 -- map units
  y          REAL NOT NULL,
  label      TEXT NOT NULL,
  note       TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE saved_routes (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  stops      TEXT NOT NULL,                 -- JSON array of location ids or {x, y}
  mode       TEXT NOT NULL DEFAULT 'drive' CHECK (mode IN ('drive', 'foot')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL                  -- JSON
);
