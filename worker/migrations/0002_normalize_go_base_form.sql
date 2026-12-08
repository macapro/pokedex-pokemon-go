-- Bring the deployed table in line with worker/schema.sql. Older deployments
-- used a composite primary key and had no row id, but the admin editor needs it.
CREATE TABLE pokemon_go_learnsets_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pokemon_id INTEGER NOT NULL REFERENCES pokemon(id) ON DELETE CASCADE,
  move_id INTEGER NOT NULL REFERENCES pokemon_go_moves(id) ON DELETE CASCADE,
  form_name TEXT NOT NULL DEFAULT '기본폼',
  move_slot TEXT NOT NULL,
  is_legacy INTEGER NOT NULL DEFAULT 0,
  source TEXT DEFAULT 'manual',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (pokemon_id, move_id, form_name)
);

-- Convert alternate labels for the default form. Preserve canonical rows first
-- if an old Normal/Standard row maps to an already existing 기본폼 learnset.
INSERT OR IGNORE INTO pokemon_go_learnsets_new (
  pokemon_id,
  move_id,
  form_name,
  move_slot,
  is_legacy,
  source,
  updated_at
)
SELECT
  pokemon_id,
  move_id,
  CASE
    WHEN LOWER(TRIM(form_name)) IN ('normal', 'standard') THEN '기본폼'
    ELSE form_name
  END,
  move_slot,
  is_legacy,
  source,
  COALESCE(NULLIF(updated_at, ''), CURRENT_TIMESTAMP)
FROM pokemon_go_learnsets
ORDER BY CASE WHEN form_name = '기본폼' THEN 0 ELSE 1 END;

DROP TABLE pokemon_go_learnsets;
ALTER TABLE pokemon_go_learnsets_new RENAME TO pokemon_go_learnsets;

CREATE INDEX IF NOT EXISTS idx_go_learnsets_pokemon
ON pokemon_go_learnsets(pokemon_id);

CREATE INDEX IF NOT EXISTS idx_go_learnsets_move
ON pokemon_go_learnsets(move_id);
