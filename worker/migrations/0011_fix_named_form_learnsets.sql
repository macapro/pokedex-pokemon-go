-- Some Mega/Gigantamax rows were named as variants but still stored as the
-- default form. Normalize those rows from their Pokémon names and slugs.
UPDATE pokemon
SET form_name = '메가진화', is_base_form = 0
WHERE (
  korean_name LIKE '메가%'
  OR lower(english_name) LIKE 'mega %'
  OR lower(slug) LIKE 'mega-%'
  OR lower(slug) LIKE 'mega_%'
)
AND (form_name IS NULL OR trim(form_name) = '' OR lower(trim(form_name)) IN ('기본폼', 'normal', 'standard'));
UPDATE pokemon
SET form_name = '거다이맥스', is_base_form = 0
WHERE (
  korean_name LIKE '거다이맥스%'
  OR lower(english_name) LIKE 'gigantamax %'
  OR lower(slug) LIKE 'gigantamax-%'
  OR lower(slug) LIKE 'gmax-%'
)
AND (form_name IS NULL OR trim(form_name) = '' OR lower(trim(form_name)) IN ('기본폼', 'normal', 'standard'));
INSERT OR IGNORE INTO pokemon_form_categories (pokemon_id, category)
SELECT id, 'mega'
FROM pokemon
WHERE form_name = '메가진화';
INSERT OR IGNORE INTO pokemon_form_categories (pokemon_id, category)
SELECT id, 'gigantamax'
FROM pokemon
WHERE form_name = '거다이맥스';
-- Correct previously imported learnset entries that inherited the wrong
-- default form from the corresponding Pokémon row.
-- If the correctly named form already has this move, keep that canonical row
-- and remove the duplicate default-form row before changing its form_name.
DELETE FROM pokemon_go_learnsets
WHERE (form_name IS NULL
   OR trim(form_name) = ''
   OR lower(trim(form_name)) IN ('기본폼', 'normal', 'standard'))
AND EXISTS (
  SELECT 1
  FROM pokemon p
  JOIN pokemon_go_learnsets canonical
    ON canonical.pokemon_id = pokemon_go_learnsets.pokemon_id
   AND canonical.move_id = pokemon_go_learnsets.move_id
   AND canonical.form_name = p.form_name
  WHERE p.id = pokemon_go_learnsets.pokemon_id
    AND p.form_name IS NOT NULL
    AND trim(p.form_name) <> ''
    AND p.form_name <> '기본폼'
);
UPDATE pokemon_go_learnsets
SET form_name = (
  SELECT p.form_name
  FROM pokemon p
  WHERE p.id = pokemon_go_learnsets.pokemon_id
)
WHERE (form_name IS NULL
   OR trim(form_name) = ''
   OR lower(trim(form_name)) IN ('기본폼', 'normal', 'standard'))
AND EXISTS (
  SELECT 1
  FROM pokemon p
  WHERE p.id = pokemon_go_learnsets.pokemon_id
    AND p.form_name IS NOT NULL
    AND trim(p.form_name) <> ''
);
