ALTER TABLE pokemon
ADD COLUMN is_base_form INTEGER NOT NULL DEFAULT 1;

UPDATE pokemon
SET is_base_form = CASE
  WHEN form_name = '기본폼'
    OR form_name IN ('패러독스(과거)', '패러독스(미래)', '울트라비스트', '일격의 태세')
    OR (national_number = 718 AND korean_name = '지가르데(50%)')
    OR (national_number = 1017 AND korean_name LIKE '오거폰%')
  THEN 1
  ELSE 0
END;
