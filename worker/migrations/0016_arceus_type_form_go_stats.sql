-- 아르세우스 18개 타입 폼 각각에 Pokémon GO 기본 능력치를 연결합니다.
-- Pokémon GO에서 타입 폼별 종족값은 동일하므로 동일한 기본 스탯을 사용합니다.
-- 이미 개별 능력치가 등록된 항목은 덮어쓰지 않습니다.
INSERT OR IGNORE INTO pokemon_go_stats (
  pokemon_id, attack, defense, stamina, max_cp, max_hp, buddy_distance
)
SELECT
  id, 238, 238, 237, 4510, 211, 20
FROM pokemon
WHERE national_number = 493
  AND slug IN (
    'arceus-normal', 'arceus-bug', 'arceus-dark', 'arceus-dragon',
    'arceus-electric', 'arceus-fairy', 'arceus-fighting', 'arceus-fire',
    'arceus-flying', 'arceus-ghost', 'arceus-grass', 'arceus-ground',
    'arceus-ice', 'arceus-poison', 'arceus-psychic', 'arceus-rock',
    'arceus-steel', 'arceus-water'
  );
