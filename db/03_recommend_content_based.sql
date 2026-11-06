-- 스팀조아 Content-Based 추천
SET @uid = 1,
    @cc = 'KR',
    @min_score = 80,
    @min_reviews = 500,
    @min_match = 20,
    @priority = 'MATCH';

WITH
mine AS (
    SELECT
        steam_app_id,
        SQRT(playtime_minutes / 60.0)
        + 2 * SQRT(playtime_2weeks_minutes / 60.0) AS w
    FROM owned_game
    WHERE user_id = @uid
      AND playtime_minutes > 0
),
tag_df AS (
    SELECT tag_id, COUNT(DISTINCT steam_app_id) AS df
    FROM game_tag
    GROUP BY tag_id
),
tag_idf AS (
    SELECT
        tag_id,
        LN(
            ((SELECT COUNT(DISTINCT steam_app_id) FROM game_tag) + 1.0)
            / (df + 1.0)
        ) + 1.0 AS idf
    FROM tag_df
),
user_tag AS (
    SELECT
        gt.tag_id,
        SUM(m.w) * MAX(i.idf) AS weight
    FROM mine m
    JOIN game_tag gt ON gt.steam_app_id = m.steam_app_id
    JOIN tag_idf i ON i.tag_id = gt.tag_id
    GROUP BY gt.tag_id
),
user_tag_norm AS (
    SELECT SQRT(SUM(weight * weight)) AS norm
    FROM user_tag
),
cand AS (
    SELECT
        g.steam_app_id,
        d.title,
        d.sale_price,
        d.discount_rate,
        d.store_low_price,
        d.expires_at,
        g.steam_review_score,
        g.steam_review_count
    FROM discounted_game d
    JOIN game g
      ON g.itad_game_id = d.itad_game_id
    WHERE d.country_code = @cc
      AND g.steam_review_score >= @min_score
      AND g.steam_review_count >= @min_reviews
      AND NOT EXISTS (
          SELECT 1
          FROM owned_game o
          WHERE o.user_id = @uid
            AND o.steam_app_id = g.steam_app_id
      )
),
cand_tag AS (
    SELECT
        c.steam_app_id,
        gt.tag_id,
        i.idf AS weight
    FROM cand c
    JOIN game_tag gt ON gt.steam_app_id = c.steam_app_id
    JOIN tag_idf i ON i.tag_id = gt.tag_id
),
cand_tag_norm AS (
    SELECT
        steam_app_id,
        SQRT(SUM(weight * weight)) AS norm
    FROM cand_tag
    GROUP BY steam_app_id
),
tag_similarity AS (
    SELECT
        ct.steam_app_id,
        SUM(ut.weight * ct.weight)
        / NULLIF(MAX(un.norm) * MAX(cn.norm), 0) AS cosine,
        COUNT(*) AS hits
    FROM cand_tag ct
    JOIN user_tag ut ON ut.tag_id = ct.tag_id
    CROSS JOIN user_tag_norm un
    JOIN cand_tag_norm cn ON cn.steam_app_id = ct.steam_app_id
    GROUP BY ct.steam_app_id
),
owned_company AS (
    SELECT
        m.steam_app_id,
        gc.company_id,
        m.w,
        MAX(CASE WHEN gc.role = 'DEVELOPER' THEN 1.0 ELSE 0.5 END) AS role_weight
    FROM mine m
    JOIN game_company gc ON gc.steam_app_id = m.steam_app_id
    GROUP BY m.steam_app_id, gc.company_id, m.w
),
user_company AS (
    SELECT company_id, SUM(w * role_weight) AS weight
    FROM owned_company
    GROUP BY company_id
),
user_company_norm AS (
    SELECT SQRT(SUM(weight * weight)) AS norm
    FROM user_company
),
cand_company AS (
    SELECT
        c.steam_app_id,
        gc.company_id,
        MAX(CASE WHEN gc.role = 'DEVELOPER' THEN 1.0 ELSE 0.5 END) AS weight
    FROM cand c
    JOIN game_company gc ON gc.steam_app_id = c.steam_app_id
    GROUP BY c.steam_app_id, gc.company_id
),
cand_company_norm AS (
    SELECT
        steam_app_id,
        SQRT(SUM(weight * weight)) AS norm
    FROM cand_company
    GROUP BY steam_app_id
),
company_similarity AS (
    SELECT
        cc.steam_app_id,
        SUM(uc.weight * cc.weight)
        / NULLIF(MAX(un.norm) * MAX(cn.norm), 0) AS cosine
    FROM cand_company cc
    JOIN user_company uc ON uc.company_id = cc.company_id
    CROSS JOIN user_company_norm un
    JOIN cand_company_norm cn ON cn.steam_app_id = cc.steam_app_id
    GROUP BY cc.steam_app_id
),
scored AS (
    SELECT
        c.*,
        ROUND(80 * COALESCE(ts.cosine, 0)) AS tag_point,
        ROUND(20 * COALESCE(cs.cosine, 0)) AS company_point,
        ROUND(
            80 * COALESCE(ts.cosine, 0)
            + 20 * COALESCE(cs.cosine, 0)
        ) AS match_point,
        COALESCE(ts.hits, 0) AS matched_tag_count,
        c.steam_review_score
          - (c.steam_review_score - 50)
            * POW(2, -LOG10(c.steam_review_count + 1)) AS adj_rating,
        CRC32(CONCAT(@uid, '-', c.steam_app_id, '-', CURDATE())) AS rot
    FROM cand c
    LEFT JOIN tag_similarity ts ON ts.steam_app_id = c.steam_app_id
    LEFT JOIN company_similarity cs ON cs.steam_app_id = c.steam_app_id
),
rec AS (
    SELECT
        s.*,
        CASE @priority
            WHEN 'RATING' THEN s.adj_rating
            WHEN 'DISCOUNT' THEN s.discount_rate
            WHEN 'PRICE' THEN -s.sale_price
            WHEN 'ENDING' THEN
                CASE
                    WHEN s.expires_at IS NULL THEN -999999999
                    ELSE -TIMESTAMPDIFF(MINUTE, NOW(), s.expires_at)
                END
            ELSE s.match_point
        END AS sort_key
    FROM scored s
    WHERE s.match_point >= @min_match
    ORDER BY sort_key DESC, s.match_point DESC, s.rot
    LIMIT 20
)
SELECT
    r.title,
    r.match_point,
    r.tag_point,
    r.company_point,
    r.matched_tag_count,
    (
        SELECT GROUP_CONCAT(
            CONCAT(tg.tag_name, '(', ROUND(ut.weight, 1), ')')
            ORDER BY ut.weight DESC
            SEPARATOR ' · '
        )
        FROM game_tag gt
        JOIN user_tag ut ON ut.tag_id = gt.tag_id
        JOIN tag tg ON tg.tag_id = gt.tag_id
        WHERE gt.steam_app_id = r.steam_app_id
    ) AS matched_tags,
    (
        SELECT CONCAT(
            g2.title,
            ' · ',
            ROUND(o.playtime_minutes / 60),
            '시간 · 공통 태그 ',
            COUNT(*),
            '개'
        )
        FROM owned_game o
        JOIN game g2 ON g2.steam_app_id = o.steam_app_id
        JOIN game_tag my_gt ON my_gt.steam_app_id = o.steam_app_id
        JOIN game_tag rec_gt
          ON rec_gt.tag_id = my_gt.tag_id
         AND rec_gt.steam_app_id = r.steam_app_id
        WHERE o.user_id = @uid
          AND o.playtime_minutes >= 60
        GROUP BY o.steam_app_id, g2.title, o.playtime_minutes
        ORDER BY COUNT(*) DESC, o.playtime_minutes DESC
        LIMIT 1
    ) AS similar_owned,
    (
        SELECT GROUP_CONCAT(
            DISTINCT cm.company_name
            ORDER BY cm.company_name
            SEPARATOR ' · '
        )
        FROM game_company gc
        JOIN user_company uc ON uc.company_id = gc.company_id
        JOIN company cm ON cm.company_id = gc.company_id
        WHERE gc.steam_app_id = r.steam_app_id
    ) AS matched_companies,
    r.steam_review_score AS review,
    r.steam_review_count AS reviews,
    ROUND(r.adj_rating, 1) AS adj_rating,
    r.discount_rate AS cut,
    r.sale_price,
    (r.store_low_price IS NOT NULL AND r.sale_price <= r.store_low_price) AS lowest,
    r.expires_at
FROM rec r
ORDER BY r.sort_key DESC, r.match_point DESC, r.rot;
