-- PokeAPI's "Normal" form is the same record as our "기본폼".
-- Keep one learnset per Pokemon and move before enforcing the canonical label.
DELETE FROM pokemon_go_learnsets
WHERE id IN (
  SELECT duplicate.id
  FROM pokemon_go_learnsets AS duplicate
  WHERE LOWER(TRIM(duplicate.form_name)) IN ('normal', 'standard')
    AND EXISTS (
      SELECT 1
      FROM pokemon_go_learnsets AS keeper
      WHERE keeper.pokemon_id = duplicate.pokemon_id
        AND keeper.move_id = duplicate.move_id
        AND (
          keeper.form_name = '기본폼'
          OR (
            LOWER(TRIM(keeper.form_name)) IN ('normal', 'standard')
            AND keeper.id < duplicate.id
          )
        )
    )
);

UPDATE pokemon_go_learnsets
SET form_name = '기본폼', updated_at = CURRENT_TIMESTAMP
WHERE LOWER(TRIM(form_name)) IN ('normal', 'standard');
