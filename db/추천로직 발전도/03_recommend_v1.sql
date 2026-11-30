-- 03_recommend_original_filter.sql | original scoring preserved, shared discount filtering
-- 공통 입력 (두 버전 동일):
-- @uid: 사용자번호, @cc: 국가, @min_score/@min_reviews: Steam 검증 최소값
-- @min_match: 최소 매치포인트, @priority: MATCH/RATING/DISCOUNT/PRICE/ENDING
-- @app: 특정 앱 단건 점수(NULL이면 일반 추천), @page: 20개 단위 페이지
-- @only_discount: 0=전체 GAME 추천, 1=실제 활성 할인이 있는 게임만 추천
-- @min_cut/@max_cut: 최소/최대 할인율(%), @min_price/@max_price: 최소/최대 할인가
-- 할인 상세 조건은 @only_discount=1일 때만 적용. NULL이면 해당 조건 생략.
-- 주의: 전체 추천에서도 할인 중인 게임은 할인 가산점(원본 규칙)을 받음.
-- @app 단건 조회는 모든 후보/할인 조건을 우회함.
-- 스팀조아 맞춤 추천: 매칭 포인트(100점), 추천 이유, 사용자가 고른 우선순위 · 03_recommend.sql
-- 입력
--   @uid          사용자번호
--   @cc           국가
--   @min_score    검증 기준: Steam 긍정 비율 최소값 (예: 80)
--   @min_reviews  검증 기준: Steam 리뷰 수 최소값 (예: 500)
--   @min_match    추천으로 보여 줄 최소 매칭 포인트 (예: 50)
--   @priority     우선순위: 'MATCH' 취향(기본) | 'RATING' 평가 | 'DISCOUNT' 할인율 | 'PRICE' 낮은 가격 | 'ENDING' 마감 임박
--   @app          게임 하나만 볼 때 그 Steam 게임 번호 (게임 상세의 매칭 포인트). NULL이면 맞춤 추천
--   @page         몇째 쪽 (1부터, 한 쪽에 20개). NULL이면 1쪽. 마지막 쪽을 넘으면 처음 쪽부터 다시 (새로고침 = 다른 게임 보기)
-- @app을 주면 후보 조건(검증 기준·보유·DLC)과 최소 매칭을 거치지 않고, 그 게임 하나의 점수와 이유를 같은 계산으로 준다
-- taste_tags = 내 취향 태그 수(0~5). 0이면 취향을 아직 알 수 없음 (게임 정보가 아직 안 채워졌거나 플레이 기록이 없음)
-- rec_total = 최소 매칭을 넘은 후보 수, rec_page = 실제로 준 쪽
-- 후보 = game 테이블에서 검증 기준을 넘고 아직 안 가진 게임 (할인 여부와 상관없음)
-- 매칭 포인트 (100점) = 취향 태그 점수 (최대 80) + 좋아하는 회사 점수 (최대 20)
-- 할인 가산점 = 지금 할인 중이면 할인율 10%마다 1점 (최대 10점), 아니면 0점
-- 추천 점수 = 매칭 포인트 + 할인 가산점. 최소 매칭(@min_match)은 가산점 전 매칭 포인트로 거른다
-- 우선순위 순으로 줄 세워 그 쪽의 20개를 준다. 후보가 20개보다 많으면 우선순위에 따라 나오는 게임도 달라진다.
-- 할인율·가격·마감 순에서는 할인 중이 아닌 게임이, 마감 순에서는 종료일을 모르거나 이미 끝난 할인도 맨 뒤로 간다.
-- 실행: 아래 SET 줄의 값만 바꿔서 파일 전체를 실행 (게임 하나만 보려면 @app에 그 게임 번호)
SET @uid = 1, @cc = 'KR', @min_score = 80, @min_reviews = 500,
    @min_match = 50, @priority = 'MATCH', @app = NULL, @page = 1,
    @only_discount = 0, @min_cut = NULL, @max_cut = NULL,
    @min_price = NULL, @max_price = NULL;

WITH
-- ① 내 게임마다 무게: 총 플레이시간과 최근 2주 플레이시간을 로그로 완만하게 더함
mine AS (
  SELECT steam_app_id,
         LN(1 + playtime_minutes / 60) + LN(1 + playtime_2weeks_minutes / 60) AS w
  FROM owned_game
  WHERE user_id = @uid AND playtime_minutes > 0
),
-- ② 태그 희소도: 붙은 게임이 많은 흔한 태그일수록 작음
rarity AS (
  SELECT tag_id, LN((SELECT COUNT(DISTINCT steam_app_id) FROM game_tag) / COUNT(*)) AS r
  FROM game_tag
  GROUP BY tag_id
),
-- ③ 내 취향 태그 Top 5: 태그 점수 = (그 태그가 붙은 내 게임 무게의 합) × 희소도
tag_rank AS (
  SELECT gt.tag_id, SUM(m.w) * MAX(r.r) AS s,
         ROW_NUMBER() OVER (ORDER BY SUM(m.w) * MAX(r.r) DESC, gt.tag_id) AS rk
  FROM mine m
  JOIN game_tag gt ON gt.steam_app_id = m.steam_app_id
  JOIN rarity r    ON r.tag_id = gt.tag_id
  GROUP BY gt.tag_id
),
taste AS (SELECT tag_id, s, rk FROM tag_rank WHERE rk <= 5),
-- ④ 좋아하는 회사 Top 3: 회사별 내 게임 무게의 합 (개발과 배급을 함께 한 게임은 한 번만 셈)
company_rank AS (
  SELECT company_id, SUM(w) AS c,
         ROW_NUMBER() OVER (ORDER BY SUM(w) DESC, company_id) AS rk
  FROM (SELECT DISTINCT gc.company_id, m.steam_app_id, m.w
          FROM mine m
          JOIN game_company gc ON gc.steam_app_id = m.steam_app_id) x
  GROUP BY company_id
),
fav AS (SELECT company_id, rk FROM company_rank WHERE rk <= 3),
-- ⑤ 후보: 검증 기준 통과 + 아직 안 가진 게임. 지금 할인 중이면 할인 정보를 붙임 (아니면 NULL)
--    게임 하나만 볼 때(@app)는 조건 없이 그 게임만
cand AS (
  SELECT g.steam_app_id, g.title, d.sale_price, d.discount_rate, d.store_low_price, d.expires_at,
         g.steam_review_score, g.steam_review_count,
         IF(d.discount_rate IS NULL, 0, LEAST(10, FLOOR(d.discount_rate / 10))) AS discount_bonus
  FROM game g
  LEFT JOIN discounted_game d ON d.itad_game_id = g.itad_game_id
       AND d.country_code = @cc
       AND d.discount_rate > 0
       AND (d.expires_at IS NULL OR d.expires_at > NOW())
  WHERE (@app IS NULL
         AND (g.type IS NULL OR g.type = 'game')
         AND g.steam_review_score >= @min_score AND g.steam_review_count >= @min_reviews
         AND NOT EXISTS (SELECT 1 FROM owned_game o
                         WHERE o.user_id = @uid AND o.steam_app_id = g.steam_app_id)
         AND (COALESCE(@only_discount, 0) = 0 OR (
              d.itad_game_id IS NOT NULL
              AND (@min_cut IS NULL OR d.discount_rate >= @min_cut)
              AND (@max_cut IS NULL OR d.discount_rate <= @max_cut)
              AND (@min_price IS NULL OR d.sale_price >= @min_price)
              AND (@max_price IS NULL OR d.sale_price <= @max_price)
         )))
     OR g.steam_app_id = @app
),
-- ⑥ 취향 태그 점수 (최대 80): 후보가 가진 내 취향 태그 점수의 합 / Top 5 점수의 합
tag_pt AS (
  SELECT c.steam_app_id, 80 * SUM(t.s) / (SELECT SUM(s) FROM taste) AS pt, COUNT(*) AS hits
  FROM cand c
  JOIN game_tag gt ON gt.steam_app_id = c.steam_app_id
  JOIN taste t     ON t.tag_id = gt.tag_id
  GROUP BY c.steam_app_id
),
-- ⑦ 좋아하는 회사 점수 (최대 20): 개발사가 겹치면 20, 배급사만 겹치면 10
company_pt AS (
  SELECT c.steam_app_id, MAX(IF(gc.role = 'DEVELOPER', 20, 10)) AS pt
  FROM cand c
  JOIN game_company gc ON gc.steam_app_id = c.steam_app_id
  JOIN fav f           ON f.company_id = gc.company_id
  GROUP BY c.steam_app_id
),
-- ⑧ 후보마다 매칭 포인트, 보정 평점, 섞기 값
scored AS (
  SELECT c.*,
         ROUND(COALESCE(tp.pt, 0) + COALESCE(cp.pt, 0)) AS match_point,
         ROUND(COALESCE(tp.pt, 0) + COALESCE(cp.pt, 0)) + c.discount_bonus AS rec_point,
         ROUND(COALESCE(tp.pt, 0)) AS tag_pt, COALESCE(cp.pt, 0) AS company_pt,
         COALESCE(tp.hits, 0) AS tag_hits,
         -- 보정 평점: 리뷰가 적을수록 50% 쪽으로 당김 (SteamDB 방식)
         c.steam_review_score
			- (CAST(c.steam_review_score AS SIGNED) - 50)
			* POW(2, -LOG10(c.steam_review_count + 1)) AS adj_rating,
         -- 순위가 같은 게임끼리 섞는 값: 같은 날에는 같고, 날이 바뀌면 달라짐
         CRC32(CONCAT(@uid, '-', c.steam_app_id, '-', CURDATE())) AS rot
  FROM cand c
  LEFT JOIN tag_pt tp     ON tp.steam_app_id = c.steam_app_id
  LEFT JOIN company_pt cp ON cp.steam_app_id = c.steam_app_id
),
-- ⑨ 최소 매칭 이상만 남기고(게임 하나만 볼 때는 거르지 않음), 고른 우선순위 순으로 줄 세움 (같으면 추천 점수, 그다음 섞기)
keyed AS (
  SELECT s.*,
         CASE @priority
           WHEN 'RATING'   THEN s.adj_rating
           WHEN 'DISCOUNT' THEN s.discount_rate
           WHEN 'PRICE'    THEN -s.sale_price
           WHEN 'ENDING'   THEN IF(s.expires_at > NOW(), -TIMESTAMPDIFF(MINUTE, NOW(), s.expires_at), NULL)  -- 종료일을 모르거나 이미 끝났으면 맨 뒤
           ELSE s.rec_point
         END AS sort_key
  FROM scored s
  WHERE @app IS NOT NULL OR s.match_point >= @min_match
),
ranked AS (
  SELECT k.*,
         ROW_NUMBER() OVER (ORDER BY k.sort_key DESC, k.rec_point DESC, k.rot) AS pos,  -- 줄 선 순서 (1부터)
         COUNT(*) OVER () AS rec_total                                                  -- 최소 매칭을 넘은 후보 수
  FROM keyed k
),
-- 한 쪽에 20개. @page쪽을 주고, 마지막 쪽을 넘으면 처음 쪽부터 다시 (새로고침 = 다른 게임 보기)
rec AS (
  SELECT r.*, MOD(GREATEST(COALESCE(@page, 1), 1) - 1, CEIL(r.rec_total / 20)) + 1 AS rec_page
  FROM ranked r
  WHERE CEIL(r.pos / 20) = MOD(GREATEST(COALESCE(@page, 1), 1) - 1, CEIL(r.rec_total / 20)) + 1
)
-- ⑩ 추천 이유의 값: 화면에서 정해진 문장 틀에 넣음
SELECT r.steam_app_id AS app_id, r.title, r.rec_point, r.match_point, r.discount_bonus,
  r.tag_pt, r.company_pt, r.tag_hits,
  -- 겹치는 취향 태그와 순위
  (SELECT GROUP_CONCAT(CONCAT(tg.tag_name, '(', t.rk, '위)') ORDER BY t.rk SEPARATOR ' · ')
     FROM game_tag gt
     JOIN taste t ON t.tag_id = gt.tag_id
     JOIN tag tg  ON tg.tag_id = gt.tag_id
    WHERE gt.steam_app_id = r.steam_app_id) AS matched_tags,
  -- 취향 태그가 가장 많이 겹치는 내 게임 (1시간 이상 한 게임, 그 게임 자신은 뺌)
  (SELECT CONCAT(g2.title, ' · ', ROUND(o.playtime_minutes / 60), '시간 · 겹치는 취향 태그 ', COUNT(*), '개')
     FROM owned_game o
     JOIN game g2    ON g2.steam_app_id = o.steam_app_id
     JOIN game_tag a ON a.steam_app_id = o.steam_app_id
     JOIN game_tag b ON b.tag_id = a.tag_id AND b.steam_app_id = r.steam_app_id
     JOIN taste t    ON t.tag_id = a.tag_id
    WHERE o.user_id = @uid AND o.playtime_minutes >= 60 AND o.steam_app_id <> r.steam_app_id
    GROUP BY o.steam_app_id, g2.title, o.playtime_minutes
    ORDER BY COUNT(*) DESC, o.playtime_minutes DESC
    LIMIT 1) AS similar_owned,
  -- 최근 2주에 가장 많이 한 게임 중 취향 태그가 겹치는 게임 (그 게임 자신은 뺌)
  (SELECT CONCAT(g3.title, ' · 최근 2주 ', ROUND(o.playtime_2weeks_minutes / 60), '시간')
     FROM owned_game o
     JOIN game g3    ON g3.steam_app_id = o.steam_app_id
     JOIN game_tag a ON a.steam_app_id = o.steam_app_id
     JOIN game_tag b ON b.tag_id = a.tag_id AND b.steam_app_id = r.steam_app_id
     JOIN taste t    ON t.tag_id = a.tag_id
    WHERE o.user_id = @uid AND o.playtime_2weeks_minutes >= 60 AND o.steam_app_id <> r.steam_app_id
    ORDER BY o.playtime_2weeks_minutes DESC
    LIMIT 1) AS recent_owned,
  -- 겹치는 좋아하는 회사 (개발사 우선)
  (SELECT CONCAT(cm.company_name, ' · ', IF(gc.role = 'DEVELOPER', '개발사', '배급사'),
                 ' · 내 플레이 ', f.rk, '위 회사')
     FROM game_company gc
     JOIN fav f      ON f.company_id = gc.company_id
     JOIN company cm ON cm.company_id = gc.company_id
    WHERE gc.steam_app_id = r.steam_app_id
    ORDER BY gc.role = 'DEVELOPER' DESC, f.rk
    LIMIT 1) AS fav_company,
  r.steam_review_score AS review, r.steam_review_count AS reviews, ROUND(r.adj_rating, 1) AS adj_rating,
  r.discount_rate AS cut, r.sale_price, r.sale_price <= r.store_low_price AS lowest, r.expires_at,
  (SELECT COUNT(*) FROM taste) AS taste_tags, r.rec_total, r.rec_page
FROM rec r
ORDER BY r.pos;
