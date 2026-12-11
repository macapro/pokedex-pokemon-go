CREATE TABLE IF NOT EXISTS pokemon_form_categories (
  pokemon_id INTEGER NOT NULL REFERENCES pokemon(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  PRIMARY KEY (pokemon_id, category)
);

CREATE INDEX IF NOT EXISTS idx_pokemon_form_categories_category
ON pokemon_form_categories(category);

WITH classifications AS (
  SELECT
    id,
    CASE
      WHEN gender_form IN ('수컷', '암컷') THEN 'gender_forms'
      WHEN form_name = '메가진화' THEN 'mega'
      WHEN form_name = '테라스탈' THEN 'terastal'
      WHEN form_name = '다이맥스' THEN 'dynamax'
      WHEN form_name = '거다이맥스' THEN 'gigantamax'
      WHEN form_name = '패러독스(과거)' THEN 'paradox_past'
      WHEN form_name = '패러독스(미래)' THEN 'paradox_future'
      WHEN form_name = '울트라비스트' THEN 'ultra_beast'
      WHEN form_name = '리전폼(알로라)' THEN 'alola'
      WHEN form_name = '리전폼(가라르)' THEN 'galar'
      WHEN form_name = '리전폼(히스이)' THEN 'hisui'
      WHEN form_name = '리전폼(팔데아)' THEN 'paldea'
      WHEN form_name IN ('Fall_2019', 'Winter_2020', 'Wildarea_2025', 'Gofest_2025_train_conductor') THEN 'costume'
      WHEN national_number = 773 THEN 'other_forms'
      WHEN form_name = '기본폼' THEN NULL
      ELSE 'other_forms'
    END AS category
  FROM pokemon
)
INSERT OR IGNORE INTO pokemon_form_categories (pokemon_id, category)
SELECT id, category
FROM classifications
WHERE category IS NOT NULL;

UPDATE pokemon
SET is_base_form = 0
WHERE gender_form IN ('수컷', '암컷');
