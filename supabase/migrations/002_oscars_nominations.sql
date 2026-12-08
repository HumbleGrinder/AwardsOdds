-- awardsodds.com v5.2 — Dedicated 99th Oscars Nominations Show & Categories
-- Completely isolated from the main 'oscars' winner odds show.
-- Idempotent so `ao-update` / `pnpm db:migrate` safely adds it to existing Pi databases.

INSERT INTO award_shows (slug, name, short_name, subtitle, ceremony_date, status, sort_order, stale_after_hours)
VALUES (
  'oscars-nominations',
  '99th Oscars Nominations',
  'Oscars Noms',
  'nomination markets only · separate from winner odds',
  '2027-01-22',
  'live',
  999,
  30
)
ON CONFLICT (slug) DO NOTHING;

WITH nom_show AS (
  SELECT id FROM award_shows WHERE slug = 'oscars-nominations' LIMIT 1
)
INSERT INTO categories (show_id, slug, name, short_name, subtitle, sort_order, is_person_cat, is_active)
SELECT
  nom_show.id,
  v.slug,
  v.name,
  v.short_name,
  v.subtitle,
  v.sort_order,
  v.is_person_cat,
  TRUE
FROM nom_show
CROSS JOIN (
  VALUES
    ('best-picture', 'Best Picture Nominations', 'Best Picture', 'top 10 nominated films', 10, FALSE),
    ('best-director', 'Best Director Nominations', 'Best Director', 'top 5 nominated directors', 20, TRUE),
    ('best-actor', 'Best Actor Nominations', 'Best Actor', 'top 5 nominated lead actors', 30, TRUE),
    ('best-actress', 'Best Actress Nominations', 'Best Actress', 'top 5 nominated lead actresses', 40, TRUE),
    ('best-supporting-actor', 'Best Supporting Actor Nominations', 'Best Supp. Actor', 'top 5 nominated supporting actors', 50, TRUE),
    ('best-supporting-actress', 'Best Supporting Actress Nominations', 'Best Supp. Actress', 'top 5 nominated supporting actresses', 60, TRUE),
    ('best-original-screenplay', 'Best Original Screenplay Nominations', 'Orig. Screenplay', 'top 5 nominated original screenplays', 70, FALSE),
    ('best-adapted-screenplay', 'Best Adapted Screenplay Nominations', 'Adapt. Screenplay', 'top 5 nominated adapted screenplays', 80, FALSE)
) AS v(slug, name, short_name, subtitle, sort_order, is_person_cat)
ON CONFLICT (show_id, slug) DO NOTHING;
