INSERT INTO "competition_topics" ("competition_id", "topic", "position")
SELECT ranked.competition_id, ranked.token::"competition_topic", ranked.pos
FROM (
  SELECT deduped.competition_id, deduped.token,
         (row_number() OVER (PARTITION BY deduped.competition_id ORDER BY deduped.ord) - 1)::smallint AS pos
  FROM (
    SELECT candidates.competition_id, candidates.token, min(candidates.ord) AS ord
    FROM (
      SELECT c."id" AS competition_id, c."category"::text AS token, 0 AS ord
      FROM "competitions" c
      WHERE c."category" IS NOT NULL
      UNION ALL
      SELECT t."competition_id", m.token, m.ord
      FROM "competition_tags" t
      JOIN (VALUES
        ('Pemrograman', 'programming', 1), ('Data & AI', 'data_science', 2), ('UI/UX', 'design', 3),
        ('Desain', 'design', 4), ('Bisnis', 'business', 5), ('Pemasaran', 'marketing', 6),
        ('Manajemen Produk', 'product_management', 7), ('Kewirausahaan', 'entrepreneurship', 8),
        ('Riset', 'research', 9), ('Esai', 'essay', 10), ('Debat', 'debate', 11),
        ('Fotografi', 'photography', 12), ('Film', 'film', 13), ('Hackathon', 'hackathon', 14),
        ('Olimpiade', 'olympiad', 15), ('Presentasi', 'presentation', 16), ('Kuis', 'quiz', 17)
      ) AS m(label, token, ord) ON m.label = t."tag"
    ) AS candidates
    GROUP BY candidates.competition_id, candidates.token
  ) AS deduped
) AS ranked
WHERE ranked.pos < 5;