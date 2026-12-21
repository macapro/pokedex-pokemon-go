-- Each Vivillon pattern gets the six canonical moves once, under its own form.
DELETE FROM pokemon_go_learnsets
WHERE pokemon_id IN (
  SELECT id FROM pokemon WHERE national_number = 666
);

INSERT OR IGNORE INTO pokemon_go_learnsets (
  pokemon_id,
  move_id,
  form_name,
  move_slot,
  is_legacy,
  source
)
SELECT
  p.id,
  m.id,
  p.form_name,
  CASE
    WHEN m.name_en IN ('Struggle Bug', 'Gust') THEN '노말기술'
    ELSE '스페셜기술'
  END,
  0,
  'PoGoAPI'
FROM pokemon p
JOIN pokemon_go_moves m
  ON m.name_en IN ('Struggle Bug', 'Gust', 'Bug Buzz', 'Aerial Ace', 'Energy Ball', 'Hurricane')
WHERE p.national_number = 666;
