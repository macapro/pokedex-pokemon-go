-- 아르세우스 타입별 항목은 변형폼 필터가 아닌 독립 도감 항목으로 노출되어야 합니다.
-- 공개 도감 기본 목록은 is_base_form=1만 조회하므로 18개 모두 기본 목록에 포함합니다.
UPDATE pokemon
SET is_base_form = 1,
    updated_at = CURRENT_TIMESTAMP
WHERE national_number = 493
  AND slug IN (
    'arceus-normal', 'arceus-bug', 'arceus-dark', 'arceus-dragon',
    'arceus-electric', 'arceus-fairy', 'arceus-fighting', 'arceus-fire',
    'arceus-flying', 'arceus-ghost', 'arceus-grass', 'arceus-ground',
    'arceus-ice', 'arceus-poison', 'arceus-psychic', 'arceus-rock',
    'arceus-steel', 'arceus-water'
  );
