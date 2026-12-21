-- Vivillon's wing patterns are cosmetic and share one Pokémon GO learnset.
-- Collapse pattern-specific copies to one row per Pokémon and move.
DELETE FROM pokemon_go_learnsets
WHERE pokemon_id IN (
  SELECT id FROM pokemon WHERE national_number = 666
)
AND id NOT IN (
  SELECT id
  FROM (
    SELECT
      l.id,
      ROW_NUMBER() OVER (
        PARTITION BY l.pokemon_id, l.move_id
        ORDER BY
          CASE WHEN l.form_name = '기본폼' THEN 0 ELSE 1 END,
          l.is_legacy DESC,
          l.id
      ) AS row_number
    FROM pokemon_go_learnsets l
    JOIN pokemon p ON p.id = l.pokemon_id
    WHERE p.national_number = 666
  ) ranked
  WHERE row_number = 1
);

UPDATE pokemon_go_learnsets
SET form_name = '기본폼'
WHERE pokemon_id IN (
  SELECT id FROM pokemon WHERE national_number = 666
)
AND form_name <> '기본폼';
