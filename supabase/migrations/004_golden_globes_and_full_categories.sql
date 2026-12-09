-- awardsodds.com v5.2 — 84th Golden Globes (15 Film Categories) + Full Critics Choice (18) & Oscars (21) Film Categories
-- Excludes TV categories and Oscar Short Film categories.
-- Idempotent so `ao-update` / `pnpm db:migrate` safely applies on existing Pi databases.

-- 1. Add 84th Golden Globe Awards
INSERT INTO award_shows (slug, name, short_name, subtitle, ceremony_date, status, sort_order, stale_after_hours)
VALUES (
  'golden-globes',
  '84th Golden Globe Awards',
  'Golden Globes',
  'film categories only · drama vs musical/comedy',
  '2027-01-10',
  'live',
  15,
  30
)
ON CONFLICT (slug) DO NOTHING;

-- 2. Golden Globes — 15 Film Categories (no TV, stand-up, or podcast)
WITH gg_show AS (
  SELECT id FROM award_shows WHERE slug = 'golden-globes' LIMIT 1
)
INSERT INTO categories (show_id, slug, name, short_name, subtitle, sort_order, is_person_cat, is_active)
SELECT
  gg_show.id, v.slug, v.name, v.short_name, v.subtitle, v.sort_order, v.is_person_cat, TRUE
FROM gg_show
CROSS JOIN (
  VALUES
    ('best-motion-picture-drama', 'Best Motion Picture – Drama', 'Best Drama', 'drama feature race', 10, FALSE),
    ('best-motion-picture-musical-or-comedy', 'Best Motion Picture – Musical or Comedy', 'Musical / Comedy', 'musical or comedy feature race', 20, FALSE),
    ('best-director', 'Best Director', 'Best Director', 'motion picture directing', 30, TRUE),
    ('best-actor-drama', 'Best Actor – Drama', 'Actor (Drama)', 'lead actor in a drama', 40, TRUE),
    ('best-actress-drama', 'Best Actress – Drama', 'Actress (Drama)', 'lead actress in a drama', 50, TRUE),
    ('best-actor-musical-or-comedy', 'Best Actor – Musical or Comedy', 'Actor (M/C)', 'lead actor in musical or comedy', 60, TRUE),
    ('best-actress-musical-or-comedy', 'Best Actress – Musical or Comedy', 'Actress (M/C)', 'lead actress in musical or comedy', 70, TRUE),
    ('best-supporting-actor', 'Best Supporting Actor', 'Supp. Actor', 'supporting actor in a motion picture', 80, TRUE),
    ('best-supporting-actress', 'Best Supporting Actress', 'Supp. Actress', 'supporting actress in a motion picture', 90, TRUE),
    ('best-screenplay', 'Best Screenplay', 'Screenplay', 'motion picture screenplay', 100, FALSE),
    ('best-animated-feature', 'Best Animated Feature', 'Animated', 'animated motion picture', 110, FALSE),
    ('best-non-english-film', 'Best Non-English Language Film', 'Non-English', 'non-english language motion picture', 120, FALSE),
    ('best-original-score', 'Best Original Score', 'Orig. Score', 'motion picture score', 130, FALSE),
    ('best-original-song', 'Best Original Song', 'Orig. Song', 'motion picture song', 140, FALSE),
    ('cinematic-and-box-office-achievement', 'Cinematic & Box Office Achievement', 'Box Office', 'box office & cinematic achievement', 150, FALSE)
) AS v(slug, name, short_name, subtitle, sort_order, is_person_cat)
ON CONFLICT (show_id, slug) DO NOTHING;

-- 3. Critics Choice — 10 Additional Film Categories (18 total, no TV)
WITH cc_show AS (
  SELECT id FROM award_shows WHERE slug = 'critics-choice' LIMIT 1
)
INSERT INTO categories (show_id, slug, name, short_name, subtitle, sort_order, is_person_cat, is_active)
SELECT
  cc_show.id, v.slug, v.name, v.short_name, v.subtitle, v.sort_order, v.is_person_cat, TRUE
FROM cc_show
CROSS JOIN (
  VALUES
    ('best-comedy', 'Best Comedy', 'Best Comedy', 'comedy feature race', 90, FALSE),
    ('best-animated-feature', 'Best Animated Feature', 'Animated', 'animated feature race', 100, FALSE),
    ('best-foreign-language-film', 'Best Foreign Language Film', 'Foreign Film', 'foreign language film', 110, FALSE),
    ('best-cinematography', 'Best Cinematography', 'Cinematography', 'cinematography craft', 120, FALSE),
    ('best-costume-design', 'Best Costume Design', 'Costume Design', 'costume design craft', 130, FALSE),
    ('best-editing', 'Best Editing', 'Editing', 'film editing craft', 140, FALSE),
    ('best-hair-and-makeup', 'Best Hair and Makeup', 'Hair & Makeup', 'hair and makeup craft', 150, FALSE),
    ('best-production-design', 'Best Production Design', 'Prod. Design', 'production design craft', 160, FALSE),
    ('best-score', 'Best Score', 'Best Score', 'original score', 170, FALSE),
    ('best-visual-effects', 'Best Visual Effects', 'Visual Effects', 'visual effects craft', 180, FALSE)
) AS v(slug, name, short_name, subtitle, sort_order, is_person_cat)
ON CONFLICT (show_id, slug) DO NOTHING;

-- 4. 99th Oscars Winners — 13 Additional Film Categories (21 total, excluding 3 shorts)
WITH osc_show AS (
  SELECT id FROM award_shows WHERE slug = 'oscars' LIMIT 1
)
INSERT INTO categories (show_id, slug, name, short_name, subtitle, sort_order, is_person_cat, is_active)
SELECT
  osc_show.id, v.slug, v.name, v.short_name, v.subtitle, v.sort_order, v.is_person_cat, TRUE
FROM osc_show
CROSS JOIN (
  VALUES
    ('best-animated-feature', 'Best Animated Feature', 'Animated', 'animated feature film', 90, FALSE),
    ('best-international-feature', 'Best International Feature', 'Int''l Feature', 'international feature film', 100, FALSE),
    ('best-documentary-feature', 'Best Documentary Feature', 'Documentary', 'documentary feature film', 110, FALSE),
    ('best-casting', 'Best Casting', 'Casting', 'achievement in casting', 120, FALSE),
    ('best-cinematography', 'Best Cinematography', 'Cinematography', 'cinematography craft', 130, FALSE),
    ('best-costume-design', 'Best Costume Design', 'Costume Design', 'costume design craft', 140, FALSE),
    ('best-film-editing', 'Best Film Editing', 'Film Editing', 'film editing craft', 150, FALSE),
    ('best-makeup-and-hairstyling', 'Best Makeup & Hairstyling', 'Makeup & Hair', 'makeup and hairstyling', 160, FALSE),
    ('best-original-score', 'Best Original Score', 'Orig. Score', 'music (original score)', 170, FALSE),
    ('best-original-song', 'Best Original Song', 'Orig. Song', 'music (original song)', 180, FALSE),
    ('best-production-design', 'Best Production Design', 'Prod. Design', 'production design craft', 190, FALSE),
    ('best-sound', 'Best Sound', 'Sound', 'sound craft', 200, FALSE),
    ('best-visual-effects', 'Best Visual Effects', 'Visual Effects', 'visual effects craft', 210, FALSE)
) AS v(slug, name, short_name, subtitle, sort_order, is_person_cat)
ON CONFLICT (show_id, slug) DO NOTHING;

-- 5. 99th Oscars Nominations — 13 Additional Film Categories (21 total, excluding 3 shorts)
WITH nom_show AS (
  SELECT id FROM award_shows WHERE slug = 'oscars-nominations' LIMIT 1
)
INSERT INTO categories (show_id, slug, name, short_name, subtitle, sort_order, is_person_cat, is_active)
SELECT
  nom_show.id, v.slug, v.name, v.short_name, v.subtitle, v.sort_order, v.is_person_cat, TRUE
FROM nom_show
CROSS JOIN (
  VALUES
    ('best-animated-feature', 'Best Animated Feature Nominations', 'Animated', 'top 5 nominated animated features', 90, FALSE),
    ('best-international-feature', 'Best International Feature Nominations', 'Int''l Feature', 'top 5 nominated international features', 100, FALSE),
    ('best-documentary-feature', 'Best Documentary Feature Nominations', 'Documentary', 'top 5 nominated documentaries', 110, FALSE),
    ('best-casting', 'Best Casting Nominations', 'Casting', 'top 5 nominated casting achievements', 120, FALSE),
    ('best-cinematography', 'Best Cinematography Nominations', 'Cinematography', 'top 5 nominated cinematographies', 130, FALSE),
    ('best-costume-design', 'Best Costume Design Nominations', 'Costume Design', 'top 5 nominated costume designs', 140, FALSE),
    ('best-film-editing', 'Best Film Editing Nominations', 'Film Editing', 'top 5 nominated film editings', 150, FALSE),
    ('best-makeup-and-hairstyling', 'Best Makeup & Hairstyling Nominations', 'Makeup & Hair', 'top 5 nominated makeup & hairstyling', 160, FALSE),
    ('best-original-score', 'Best Original Score Nominations', 'Orig. Score', 'top 5 nominated original scores', 170, FALSE),
    ('best-original-song', 'Best Original Song Nominations', 'Orig. Song', 'top 5 nominated original songs', 180, FALSE),
    ('best-production-design', 'Best Production Design Nominations', 'Prod. Design', 'top 5 nominated production designs', 190, FALSE),
    ('best-sound', 'Best Sound Nominations', 'Sound', 'top 5 nominated sound achievements', 200, FALSE),
    ('best-visual-effects', 'Best Visual Effects Nominations', 'Visual Effects', 'top 5 nominated visual effects', 210, FALSE)
) AS v(slug, name, short_name, subtitle, sort_order, is_person_cat)
ON CONFLICT (show_id, slug) DO NOTHING;
