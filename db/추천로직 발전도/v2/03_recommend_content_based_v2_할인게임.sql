-- =====================================================================
-- 스팀조아 Content-Based 추천 v2 · 할인게임 기준
-- 실제 유사도(match_point)와 상대 정규화 점수(normalized_score)를 분리
--
-- match_point
--   = Content-Based 실제 유사도 점수
--   = 태그 Cosine Similarity 80% + 회사 Cosine Similarity 20%
--   = 0~100
--
-- normalized_score
--   = 현재 추천 후보들 사이에서 raw_similarity의 상대적 위치(PERCENT_RANK)
--   = 0~100
--   = 추천 순위 참고용이지, 실제 취향 유사도 자체는 아님
--
-- 추천 근거
--   matched_tags        : 후보 게임과 겹치는 내 취향 태그
--   similar_owned_games : 후보와 태그가 많이 겹치는 내 보유 게임 Top 3
--   recent_owned        : 최근 2주 플레이 중 후보와 가장 관련 있는 게임
--   matched_companies   : 내가 플레이한 회사 중 후보와 겹치는 회사
-- =====================================================================

SET @uid = 1,
    @cc = 'KR',
    @min_score = 80,
    @min_reviews = 500,
    @min_match = 0,
    @priority = 'MATCH';

WITH

-- ① 내가 플레이한 게임의 선호 가중치
-- 장기 플레이 + 최근 2주 플레이(2배)
mine AS (
    SELECT
        steam_app_id,
        SQRT(playtime_minutes / 60.0)
        + 2 * SQRT(playtime_2weeks_minutes / 60.0) AS w
    FROM owned_game
    WHERE user_id = @uid
      AND playtime_minutes > 0
),

-- ② 태그별 문서 빈도
tag_df AS (
    SELECT
        tag_id,
        COUNT(DISTINCT steam_app_id) AS df
    FROM game_tag
    GROUP BY tag_id
),

-- ③ IDF: 흔한 태그 영향은 낮추고 특징적인 태그는 높임
tag_idf AS (
    SELECT
        tag_id,
        LN(
            ((SELECT COUNT(DISTINCT steam_app_id) FROM game_tag) + 1.0)
            / (df + 1.0)
        ) + 1.0 AS idf
    FROM tag_df
),

-- ④ 사용자 태그 취향 벡터
user_tag AS (
    SELECT
        gt.tag_id,
        SUM(m.w) * MAX(i.idf) AS weight
    FROM mine m
    JOIN game_tag gt
      ON gt.steam_app_id = m.steam_app_id
    JOIN tag_idf i
      ON i.tag_id = gt.tag_id
    GROUP BY gt.tag_id
),

-- 사용자 태그 벡터 크기
user_tag_norm AS (
    SELECT
        SQRT(SUM(weight * weight)) AS norm
    FROM user_tag
),

-- ⑤ 추천 후보: 현재 할인 게임
-- 할인 중 + 평점/리뷰 기준 통과 + 미보유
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
      AND (d.expires_at IS NULL OR d.expires_at > NOW())
),

-- ⑥ 후보 게임 태그 벡터
cand_tag AS (
    SELECT
        c.steam_app_id,
        gt.tag_id,
        i.idf AS weight
    FROM cand c
    JOIN game_tag gt
      ON gt.steam_app_id = c.steam_app_id
    JOIN tag_idf i
      ON i.tag_id = gt.tag_id
),

cand_tag_norm AS (
    SELECT
        steam_app_id,
        SQRT(SUM(weight * weight)) AS norm
    FROM cand_tag
    GROUP BY steam_app_id
),

-- ⑦ 태그 Cosine Similarity
tag_similarity AS (
    SELECT
        ct.steam_app_id,
        SUM(ut.weight * ct.weight)
          / NULLIF(MAX(un.norm) * MAX(cn.norm), 0) AS cosine,
        COUNT(*) AS matched_tag_count
    FROM cand_tag ct
    JOIN user_tag ut
      ON ut.tag_id = ct.tag_id
    CROSS JOIN user_tag_norm un
    JOIN cand_tag_norm cn
      ON cn.steam_app_id = ct.steam_app_id
    GROUP BY ct.steam_app_id
),

-- ⑧ 사용자 회사 취향 벡터
-- 개발사는 1.0, 배급사는 0.5
owned_company AS (
    SELECT
        m.steam_app_id,
        gc.company_id,
        m.w,
        MAX(
            CASE
                WHEN gc.role = 'DEVELOPER' THEN 1.0
                ELSE 0.5
            END
        ) AS role_weight
    FROM mine m
    JOIN game_company gc
      ON gc.steam_app_id = m.steam_app_id
    GROUP BY m.steam_app_id, gc.company_id, m.w
),

user_company AS (
    SELECT
        company_id,
        SUM(w * role_weight) AS weight
    FROM owned_company
    GROUP BY company_id
),

user_company_norm AS (
    SELECT
        SQRT(SUM(weight * weight)) AS norm
    FROM user_company
),

-- 후보 회사 벡터
cand_company AS (
    SELECT
        c.steam_app_id,
        gc.company_id,
        MAX(
            CASE
                WHEN gc.role = 'DEVELOPER' THEN 1.0
                ELSE 0.5
            END
        ) AS weight
    FROM cand c
    JOIN game_company gc
      ON gc.steam_app_id = c.steam_app_id
    GROUP BY c.steam_app_id, gc.company_id
),

cand_company_norm AS (
    SELECT
        steam_app_id,
        SQRT(SUM(weight * weight)) AS norm
    FROM cand_company
    GROUP BY steam_app_id
),

-- ⑨ 회사 Cosine Similarity
company_similarity AS (
    SELECT
        cc.steam_app_id,
        SUM(uc.weight * cc.weight)
          / NULLIF(MAX(un.norm) * MAX(cn.norm), 0) AS cosine
    FROM cand_company cc
    JOIN user_company uc
      ON uc.company_id = cc.company_id
    CROSS JOIN user_company_norm un
    JOIN cand_company_norm cn
      ON cn.steam_app_id = cc.steam_app_id
    GROUP BY cc.steam_app_id
),

-- ⑩ 실제 Content-Based 유사도
raw_score AS (
    SELECT
        c.*,

        COALESCE(ts.cosine, 0) AS tag_cosine,
        COALESCE(cs.cosine, 0) AS company_cosine,

        -- 실제 추천 유사도: 태그 80%, 회사 20%
        0.8 * COALESCE(ts.cosine, 0)
        + 0.2 * COALESCE(cs.cosine, 0) AS raw_similarity,

        COALESCE(ts.matched_tag_count, 0) AS matched_tag_count,

        -- 리뷰 수를 고려한 보정 평점
        c.steam_review_score
          - (c.steam_review_score - 50)
            * POW(2, -LOG10(c.steam_review_count + 1)) AS adj_rating,

        CRC32(
            CONCAT(@uid, '-', c.steam_app_id, '-', CURDATE())
        ) AS rot

    FROM cand c
    LEFT JOIN tag_similarity ts
      ON ts.steam_app_id = c.steam_app_id
    LEFT JOIN company_similarity cs
      ON cs.steam_app_id = c.steam_app_id
),

-- ⑪ 실제 매치포인트와 정규화 점수 분리
scored AS (
    SELECT
        r.*,

        -- 진짜 Content-Based 유사도
        ROUND(100 * raw_similarity) AS match_point,

        -- 세부 유사도
        ROUND(100 * tag_cosine, 1) AS tag_similarity,
        ROUND(100 * company_cosine, 1) AS company_similarity,

        -- 후보군 안에서의 상대적 위치
        ROUND(
            100 * PERCENT_RANK() OVER (
                ORDER BY raw_similarity
            )
        ) AS normalized_score

    FROM raw_score r
),

-- ⑫ 최종 추천 후보
rec AS (
    SELECT
        s.*,

        CASE @priority
            WHEN 'RATING'   THEN s.adj_rating
            WHEN 'DISCOUNT' THEN s.discount_rate
            WHEN 'PRICE'    THEN -s.sale_price
            WHEN 'ENDING'   THEN
                CASE
                    WHEN s.expires_at IS NULL THEN -999999999
                    ELSE -TIMESTAMPDIFF(MINUTE, NOW(), s.expires_at)
                END
            -- MATCH는 실제 유사도 우선
            ELSE s.raw_similarity
        END AS sort_key

    FROM scored s
    WHERE s.match_point >= @min_match
    ORDER BY sort_key DESC, s.raw_similarity DESC, s.rot
    LIMIT 20
)

-- =====================================================================
-- ⑬ 최종 출력 + 추천 근거
-- =====================================================================
SELECT
    r.title,

    -- 실제 Content-Based 점수
    r.match_point,

    -- 현재 할인 후보 중 상대적 상위권 정도
    r.normalized_score,

    -- 세부 유사도
    r.tag_similarity,
    r.company_similarity,
    r.matched_tag_count,

    -- 추천 근거 1:
    -- 후보 게임과 겹치는 사용자 취향 태그
    (
        SELECT GROUP_CONCAT(
            CONCAT(
                tg.tag_name,
                '(',
                ROUND(ut.weight, 1),
                ')'
            )
            ORDER BY ut.weight DESC
            SEPARATOR ' · '
        )
        FROM game_tag gt
        JOIN user_tag ut
          ON ut.tag_id = gt.tag_id
        JOIN tag tg
          ON tg.tag_id = gt.tag_id
        WHERE gt.steam_app_id = r.steam_app_id
    ) AS matched_tags,

    -- 추천 근거 2:
    -- 후보 게임과 공통 태그가 가장 많은 내 보유 게임 Top 3
    (
        SELECT GROUP_CONCAT(
            CONCAT(
                x.title,
                ' · ',
                ROUND(x.playtime_minutes / 60),
                '시간 · 공통태그 ',
                x.common_tags,
                '개'
            )
            ORDER BY x.common_tags DESC, x.playtime_minutes DESC
            SEPARATOR ' / '
        )
        FROM (
            SELECT
                g2.title,
                o.playtime_minutes,
                COUNT(DISTINCT my_gt.tag_id) AS common_tags
            FROM owned_game o
            JOIN game g2
              ON g2.steam_app_id = o.steam_app_id
            JOIN game_tag my_gt
              ON my_gt.steam_app_id = o.steam_app_id
            JOIN game_tag rec_gt
              ON rec_gt.tag_id = my_gt.tag_id
             AND rec_gt.steam_app_id = r.steam_app_id
            WHERE o.user_id = @uid
              AND o.playtime_minutes >= 60
            GROUP BY
                o.steam_app_id,
                g2.title,
                o.playtime_minutes
            ORDER BY
                COUNT(DISTINCT my_gt.tag_id) DESC,
                o.playtime_minutes DESC
            LIMIT 3
        ) x
    ) AS similar_owned_games,

    -- 추천 근거 3:
    -- 최근 2주에 플레이한 게임 중 후보와 공통 태그가 많은 게임
    (
        SELECT CONCAT(
            g3.title,
            ' · 최근 2주 ',
            ROUND(o.playtime_2weeks_minutes / 60),
            '시간 · 공통태그 ',
            COUNT(DISTINCT my_gt.tag_id),
            '개'
        )
        FROM owned_game o
        JOIN game g3
          ON g3.steam_app_id = o.steam_app_id
        JOIN game_tag my_gt
          ON my_gt.steam_app_id = o.steam_app_id
        JOIN game_tag rec_gt
          ON rec_gt.tag_id = my_gt.tag_id
         AND rec_gt.steam_app_id = r.steam_app_id
        WHERE o.user_id = @uid
          AND o.playtime_2weeks_minutes > 0
        GROUP BY
            o.steam_app_id,
            g3.title,
            o.playtime_2weeks_minutes
        ORDER BY
            COUNT(DISTINCT my_gt.tag_id) DESC,
            o.playtime_2weeks_minutes DESC
        LIMIT 1
    ) AS recent_owned,

    -- 추천 근거 4:
    -- 후보와 겹치는 내가 플레이한 회사
    (
        SELECT GROUP_CONCAT(
            DISTINCT CONCAT(
                cm.company_name,
                ' · ',
                IF(gc.role = 'DEVELOPER', '개발사', '배급사')
            )
            ORDER BY cm.company_name
            SEPARATOR ' / '
        )
        FROM game_company gc
        JOIN user_company uc
          ON uc.company_id = gc.company_id
        JOIN company cm
          ON cm.company_id = gc.company_id
        WHERE gc.steam_app_id = r.steam_app_id
    ) AS matched_companies,

    -- 게임/할인 정보
    r.steam_review_score AS review,
    r.steam_review_count AS reviews,
    ROUND(r.adj_rating, 1) AS adj_rating,
    r.discount_rate AS cut,
    r.sale_price,
    (
        r.store_low_price IS NOT NULL
        AND r.sale_price <= r.store_low_price
    ) AS lowest,
    r.expires_at

FROM rec r
ORDER BY
    r.sort_key DESC,
    r.raw_similarity DESC,
    r.rot;
