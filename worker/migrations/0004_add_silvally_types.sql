UPDATE pokemon
SET rarity_category = '전설', updated_at = CURRENT_TIMESTAMP
WHERE slug = 'silvally';

WITH silvally_types(slug_suffix, form_name, type_name, sort_offset) AS (
  VALUES
    ('fire', '불꽃타입', '불꽃', 1),
    ('water', '물타입', '물', 2),
    ('electric', '전기타입', '전기', 3),
    ('grass', '풀타입', '풀', 4),
    ('ice', '얼음타입', '얼음', 5),
    ('fighting', '격투타입', '격투', 6),
    ('poison', '독타입', '독', 7),
    ('ground', '땅타입', '땅', 8),
    ('flying', '비행타입', '비행', 9),
    ('psychic', '에스퍼타입', '에스퍼', 10),
    ('bug', '벌레타입', '벌레', 11),
    ('rock', '바위타입', '바위', 12),
    ('ghost', '고스트타입', '고스트', 13),
    ('dragon', '드래곤타입', '드래곤', 14),
    ('dark', '악타입', '악', 15),
    ('steel', '강철타입', '강철', 16),
    ('fairy', '페어리타입', '페어리', 17)
)
INSERT INTO pokemon (
  national_number, slug, korean_name, english_name, form_name, generation,
  region, image_url, shiny_image_url, type1, type2, description,
  is_published, sort_order, rarity_category, trade_status
)
SELECT
  base.national_number,
  'silvally-' || types.slug_suffix,
  base.korean_name,
  base.english_name,
  types.form_name,
  base.generation,
  base.region,
  base.image_url,
  base.shiny_image_url,
  types.type_name,
  '',
  base.description,
  base.is_published,
  base.sort_order + types.sort_offset,
  '전설',
  base.trade_status
FROM pokemon AS base
CROSS JOIN silvally_types AS types
WHERE base.slug = 'silvally'
  AND NOT EXISTS (
    SELECT 1 FROM pokemon AS existing
    WHERE existing.slug = 'silvally-' || types.slug_suffix
  );
