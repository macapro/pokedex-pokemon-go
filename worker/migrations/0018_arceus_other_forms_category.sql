-- 아르세우스 18개 타입폼을 별도 타입폼 분류가 아닌 기타폼으로 분류한다.
UPDATE pokemon
SET is_base_form = 0,
    updated_at = CURRENT_TIMESTAMP
WHERE national_number = 493
  AND slug IN (
    'arceus-normal', 'arceus-bug', 'arceus-dark', 'arceus-dragon',
    'arceus-electric', 'arceus-fairy', 'arceus-fighting', 'arceus-fire',
    'arceus-flying', 'arceus-ghost', 'arceus-grass', 'arceus-ground',
    'arceus-ice', 'arceus-poison', 'arceus-psychic', 'arceus-rock',
    'arceus-steel', 'arceus-water'
  );

INSERT OR IGNORE INTO pokemon_form_categories (pokemon_id, category)
SELECT id, 'other_forms'
FROM pokemon
WHERE national_number = 493
  AND slug IN (
    'arceus-normal', 'arceus-bug', 'arceus-dark', 'arceus-dragon',
    'arceus-electric', 'arceus-fairy', 'arceus-fighting', 'arceus-fire',
    'arceus-flying', 'arceus-ghost', 'arceus-grass', 'arceus-ground',
    'arceus-ice', 'arceus-poison', 'arceus-psychic', 'arceus-rock',
    'arceus-steel', 'arceus-water'
  );

DELETE FROM pokemon_form_categories
WHERE category = 'type_forms'
  AND pokemon_id IN (
    SELECT id FROM pokemon
    WHERE national_number = 493
      AND slug IN (
        'arceus-normal', 'arceus-bug', 'arceus-dark', 'arceus-dragon',
        'arceus-electric', 'arceus-fairy', 'arceus-fighting', 'arceus-fire',
        'arceus-flying', 'arceus-ghost', 'arceus-grass', 'arceus-ground',
        'arceus-ice', 'arceus-poison', 'arceus-psychic', 'arceus-rock',
        'arceus-steel', 'arceus-water'
      )
  );
