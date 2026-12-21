-- Keep Mega and Gigantamax entries out of the default-form list, including
-- older rows whose form category or base flag was saved incorrectly.
INSERT OR IGNORE INTO pokemon_form_categories (pokemon_id, category)
SELECT id, 'mega'
FROM pokemon
WHERE lower(trim(form_name)) LIKE '%mega%'
   OR lower(trim(form_name)) LIKE '%primal%'
   OR form_name LIKE '메가%'
   OR form_name LIKE '원시회귀%';

INSERT OR IGNORE INTO pokemon_form_categories (pokemon_id, category)
SELECT id, 'gigantamax'
FROM pokemon
WHERE lower(trim(form_name)) LIKE '%gigantamax%'
   OR lower(trim(form_name)) LIKE '%gmax%'
   OR form_name LIKE '거다이맥스%';

UPDATE pokemon
SET is_base_form = 0
WHERE EXISTS (
  SELECT 1
  FROM pokemon_form_categories fc
  WHERE fc.pokemon_id = pokemon.id
    AND fc.category IN ('mega', 'gigantamax')
)
OR lower(trim(form_name)) LIKE '%mega%'
OR lower(trim(form_name)) LIKE '%primal%'
OR lower(trim(form_name)) LIKE '%gigantamax%'
OR lower(trim(form_name)) LIKE '%gmax%'
OR form_name LIKE '메가%'
OR form_name LIKE '원시회귀%'
OR form_name LIKE '거다이맥스%';
