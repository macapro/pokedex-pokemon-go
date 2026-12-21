-- 노말 타입폼은 기본폼으로 취급하되, 기타폼 카테고리에는 노말을 포함한 18개 타입폼을 모두 둔다.
UPDATE pokemon
SET is_base_form = CASE WHEN slug = 'arceus-normal' THEN 1 ELSE 0 END,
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
