-- PokeAPI's "Normal" form is the same record as our "기본폼".
-- Keep one learnset per Pokemon and move before enforcing the canonical label.
DELETE FROM pokemon_go_learnsets
WHERE id IN (
  SELECT old_row.id
  FROM pokemon_go_learnsets AS old_row
  WHERE LOWER(TRIM(old_row.form_name)) IN ('normal', 'standard')
    AND EXISTS (
      SELECT 1
      FROM pokemon_go_learnsets AS keep_row
      WHERE keep_row.pokemon_id = old_row.pokemon_id
        AND keep_row.move_id = old_row.move_id
        AND (
          keep_row.form_name = '기본폼'
          OR (
            LOWER(TRIM(keep_row.form_name)) IN ('normal', 'standard')
            AND keep_row.id < old_row.id
          )
        )
    )
);

UPDATE pokemon_go_learnsets
SET form_name = '기본폼', updated_at = CURRENT_TIMESTAMP
WHERE LOWER(TRIM(form_name)) IN ('normal', 'standard');
