UPDATE pokemon
SET
  rarity_category = '전설',
  form_name = '울트라비스트',
  updated_at = CURRENT_TIMESTAMP
WHERE korean_name IN (
  '텅비드',
  '매시붕',
  '페로코체',
  '전수목',
  '철화구야',
  '종이신도',
  '악식킹',
  '베베놈',
  '아고용',
  '차곡차곡',
  '두파팡'
);
