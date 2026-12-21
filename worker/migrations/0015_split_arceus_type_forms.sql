-- 아르세우스의 18개 타입 플레이트 폼을 각각 독립 도감 항목으로 구성합니다.
-- 기존 아르세우스 레코드는 노말 타입 항목으로 유지해 기존 연결 ID를 보존합니다.
UPDATE pokemon
SET slug = 'arceus-normal',
    korean_name = '아르세우스 (노말)',
    english_name = 'Arceus (Normal)',
    form_name = '노말타입',
    is_base_form = 1,
    image_url = 'https://img.pokemondb.net/sprites/home/normal/arceus-normal.png',
    shiny_image_url = 'https://img.pokemondb.net/sprites/home/shiny/arceus-normal.png',
    type1 = '노말',
    type2 = '',
    updated_at = CURRENT_TIMESTAMP
WHERE national_number = 493 AND slug = 'arceus';

-- 원본 아르세우스가 아직 없는 DB에서도 노말 타입 레코드를 생성합니다.
INSERT INTO pokemon (
  national_number, slug, korean_name, english_name, form_name, is_base_form,
  generation, region, image_url, shiny_image_url, type1, type2, description,
  is_published, sort_order
)
SELECT
  493, 'arceus-normal', '아르세우스 (노말)', 'Arceus (Normal)', '노말타입', 1,
  4, '신오',
  'https://img.pokemondb.net/sprites/home/normal/arceus-normal.png',
  'https://img.pokemondb.net/sprites/home/shiny/arceus-normal.png',
  '노말', '', '지닌 플레이트에 따라 타입이 변하는 아르세우스의 노말 타입 폼입니다.',
  1, 49300
WHERE NOT EXISTS (SELECT 1 FROM pokemon WHERE slug = 'arceus-normal');

WITH arceus_types(slug_suffix, name_ko, name_en, type_name, sort_offset) AS (
  VALUES
    ('bug', '벌레', 'Bug', '벌레', 1),
    ('dark', '악', 'Dark', '악', 2),
    ('dragon', '드래곤', 'Dragon', '드래곤', 3),
    ('electric', '전기', 'Electric', '전기', 4),
    ('fairy', '페어리', 'Fairy', '페어리', 5),
    ('fighting', '격투', 'Fighting', '격투', 6),
    ('fire', '불꽃', 'Fire', '불꽃', 7),
    ('flying', '비행', 'Flying', '비행', 8),
    ('ghost', '고스트', 'Ghost', '고스트', 9),
    ('grass', '풀', 'Grass', '풀', 10),
    ('ground', '땅', 'Ground', '땅', 11),
    ('ice', '얼음', 'Ice', '얼음', 12),
    ('poison', '독', 'Poison', '독', 13),
    ('psychic', '에스퍼', 'Psychic', '에스퍼', 14),
    ('rock', '바위', 'Rock', '바위', 15),
    ('steel', '강철', 'Steel', '강철', 16),
    ('water', '물', 'Water', '물', 17)
)
INSERT INTO pokemon (
  national_number, slug, korean_name, english_name, form_name, is_base_form,
  generation, region, image_url, shiny_image_url, type1, type2, description,
  is_published, sort_order
)
SELECT
  base.national_number,
  'arceus-' || types.slug_suffix,
  '아르세우스 (' || types.name_ko || ')',
  'Arceus (' || types.name_en || ')',
  types.name_ko || '타입',
  0,
  base.generation,
  base.region,
  'https://img.pokemondb.net/sprites/home/normal/arceus-' || types.slug_suffix || '.png',
  'https://img.pokemondb.net/sprites/home/shiny/arceus-' || types.slug_suffix || '.png',
  types.type_name,
  '',
  '지닌 플레이트에 따라 타입이 변하는 아르세우스의 ' || types.name_ko || ' 타입 폼입니다.',
  base.is_published,
  base.sort_order + types.sort_offset
FROM pokemon AS base
CROSS JOIN arceus_types AS types
WHERE base.slug = 'arceus-normal'
  AND NOT EXISTS (
    SELECT 1 FROM pokemon AS existing
    WHERE existing.slug = 'arceus-' || types.slug_suffix
  );
