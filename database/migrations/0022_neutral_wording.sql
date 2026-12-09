-- 0022 — Masculine / neutral wording (owner request, Dec 2026): the app no longer addresses the
-- customer in the feminine. Banner buttons typed with the old seed wording are updated (exact values
-- only, so wording chosen in the back office is never touched).
BEGIN;

UPDATE banners SET cta_ar = v.new
  FROM (VALUES
    ('تسوقي الآن',   'تسوّق الآن'),
    ('تسوّقي الآن',  'تسوّق الآن'),
    ('تسوقي العروض', 'تسوّق العروض'),
    ('تسوقي الترند', 'تسوّق الترند'),
    ('اكتشفي',       'اكتشف')
  ) AS v(old, new)
 WHERE banners.cta_ar = v.old;

COMMIT;
