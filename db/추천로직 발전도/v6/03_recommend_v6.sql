-- SteamJoa V6 / MySQL 8.0+
-- V5 누적/최근 플레이 가중치 및 IDF 유지.
-- 프론트 정렬 버튼 공통 규칙:
--   취향 우선   = MATCH
--   평가 우선   = RATING
--   할인율 우선 = DISCOUNT
--   낮은 가격   = PRICE
--   마감 임박   = ENDING
-- 후보 생성/필터는 동일하고, @priority는 최종 정렬 기준만 바꾼다.
-- 태그점수 = 100 * 통합 취향 코사인 유사도.
-- 매칭점수 = LEAST(100, 태그점수 + 3 * 회사 유사도).
-- 추천점수 = ROUND(매칭점수) + 할인 가산점.
-- 군집 및 후보-개별 보유 게임 유사도 계산 제거.
-- 출력 22개 컬럼 이름/순서 및 필터/페이지/추천 이유는 첨부 V5와 동일.
-- 백엔드 적용: 프로젝트 db/03_recommend.sql을 이 파일 내용으로 교체.
-- SET 기본값은 백엔드가 요청별 입력으로 덮어씀. Workbench에서는 @uid를 수정.
-- 스키마 변경 및 SESSION/GLOBAL 설정 변경 없음.

SET @uid = 1, @cc = 'KR', @min_score = 80, @min_reviews = 500,
    @min_match = 50, @priority = 'MATCH', @app = NULL, @page = 1,
    @only_discount = 0, @min_cut = NULL, @max_cut = NULL,
    @min_price = NULL, @max_price = NULL;

WITH
mine AS (
 SELECT steam_app_id,playtime_minutes,playtime_2weeks_minutes,
 (1-a)*lt/NULLIF(slt,0)+CASE WHEN srt>0 THEN a*rt/srt ELSE 0 END AS w
 FROM (SELECT *,0.5*total_recent/(total_recent+10.0) AS a FROM (
 SELECT *,SUM(lt) OVER() AS slt,SUM(rt) OVER() AS srt,
 SUM(COALESCE(playtime_2weeks_minutes,0)/60.0) OVER() AS total_recent FROM (
 SELECT o.*,SQRT(GREATEST(playtime_minutes,0)/60.0) AS lt,
 SQRT(GREATEST(COALESCE(playtime_2weeks_minutes,0),0)/60.0) AS rt
 FROM owned_game o WHERE user_id=@uid) a) b) c
),
counts AS (SELECT COUNT(DISTINCT steam_app_id) AS n FROM game_tag),
tag_df AS (SELECT tag_id,COUNT(DISTINCT steam_app_id) AS df FROM game_tag GROUP BY tag_id),
idf AS (SELECT d.tag_id, LN((n+1.0)/(df+1.0)) AS weight FROM tag_df d CROSS JOIN counts WHERE df<n),
-- IDF-weighted tags for every owned game
owned_tags AS (
 SELECT m.steam_app_id,gt.tag_id,i.weight AS wt FROM mine m
 JOIN game_tag gt ON gt.steam_app_id=m.steam_app_id JOIN idf i ON i.tag_id=gt.tag_id
),
user_tags AS (
 SELECT ot.tag_id,SUM(m.w*ot.wt) AS wt FROM owned_tags ot
 JOIN mine m ON m.steam_app_id=ot.steam_app_id GROUP BY ot.tag_id
),
user_norm AS (SELECT SQRT(SUM(wt*wt)) AS norm FROM user_tags),
-- 후보 및 할인 조건은 V5와 동일.
cand AS (
  SELECT g.steam_app_id,g.title,d.sale_price,d.discount_rate,d.store_low_price,d.expires_at,
         g.steam_review_score,g.steam_review_count,
         IF(d.discount_rate IS NULL,0,LEAST(10,FLOOR(d.discount_rate/10))) AS discount_bonus
  FROM game g
  LEFT JOIN discounted_game d ON d.itad_game_id=g.itad_game_id
    AND d.country_code=@cc AND d.discount_rate>0
    AND (d.expires_at IS NULL OR d.expires_at>NOW())
  WHERE g.steam_app_id=@app
     OR (@app IS NULL
         AND (g.type IS NULL OR g.type='game')
         AND (@min_score IS NULL OR g.steam_review_score>=@min_score)
         AND (@min_reviews IS NULL OR g.steam_review_count>=@min_reviews)
         AND NOT EXISTS (SELECT 1 FROM owned_game o WHERE o.user_id=@uid AND o.steam_app_id=g.steam_app_id)
         AND (COALESCE(@only_discount,0)=0 OR (
              d.itad_game_id IS NOT NULL
              AND (@min_cut IS NULL OR d.discount_rate>=@min_cut)
              AND (@max_cut IS NULL OR d.discount_rate<=@max_cut)
              AND (@min_price IS NULL OR d.sale_price>=@min_price)
              AND (@max_price IS NULL OR d.sale_price<=@max_price)
         )))
),
cand_tags AS (
 SELECT c.steam_app_id,gt.tag_id,i.weight AS wt FROM cand c
 JOIN game_tag gt ON gt.steam_app_id=c.steam_app_id JOIN idf i ON i.tag_id=gt.tag_id
),
cand_norm AS (SELECT steam_app_id,SQRT(SUM(wt*wt)) AS norm FROM cand_tags GROUP BY steam_app_id),
global_sim AS (
 SELECT ct.steam_app_id,SUM(ct.wt*ut.wt)/NULLIF(MAX(cn.norm)*MAX(un.norm),0) AS sim,
 COUNT(*) AS matched_tag_count
 FROM cand_tags ct JOIN user_tags ut ON ut.tag_id=ct.tag_id
 JOIN cand_norm cn ON cn.steam_app_id=ct.steam_app_id CROSS JOIN user_norm un
 GROUP BY ct.steam_app_id
),
-- 회사 가산점은 V5와 동일.
owned_company AS (
 SELECT m.steam_app_id,gc.company_id,m.w,
 MAX(CASE WHEN gc.role='DEVELOPER' THEN 1.0 ELSE 0.5 END) AS role_weight
 FROM mine m JOIN game_company gc ON gc.steam_app_id=m.steam_app_id
 GROUP BY m.steam_app_id,gc.company_id,m.w
),
user_company AS (
 SELECT company_id,SUM(w*role_weight) AS wt FROM owned_company GROUP BY company_id
),
user_company_norm AS (SELECT SQRT(SUM(wt*wt)) AS norm FROM user_company),
cand_company AS (
 SELECT c.steam_app_id,gc.company_id,
 MAX(CASE WHEN gc.role='DEVELOPER' THEN 1.0 ELSE 0.5 END) AS wt
 FROM cand c JOIN game_company gc ON gc.steam_app_id=c.steam_app_id
 GROUP BY c.steam_app_id,gc.company_id
),
cand_company_norm AS (SELECT steam_app_id,SQRT(SUM(wt*wt)) AS norm FROM cand_company GROUP BY steam_app_id),
company_sim AS (
 SELECT cc.steam_app_id,SUM(cc.wt*uc.wt)/NULLIF(MAX(cn.norm)*MAX(un.norm),0) AS sim
 FROM cand_company cc JOIN user_company uc ON uc.company_id=cc.company_id
 JOIN cand_company_norm cn ON cn.steam_app_id=cc.steam_app_id CROSS JOIN user_company_norm un
 GROUP BY cc.steam_app_id
),
components AS (
 SELECT c.*, LEAST(1,GREATEST(0,COALESCE(gs.sim,0))) AS g,
 LEAST(1,GREATEST(0,COALESCE(cs.sim,0))) AS company_c,
 COALESCE(gs.matched_tag_count,0) AS matched_tag_count,
 c.steam_review_score - (c.steam_review_score-50)*POW(2,-LOG10(c.steam_review_count+1)) AS adj_rating
 FROM cand c LEFT JOIN global_sim gs ON gs.steam_app_id=c.steam_app_id
 LEFT JOIN company_sim cs ON cs.steam_app_id=c.steam_app_id
),
tag_score AS (SELECT *,100.0*g AS tag_point FROM components),
scoring AS (
 SELECT *, (tag_point+3.0*company_c) AS raw_point FROM tag_score
),
final_scores AS (
 SELECT *,LEAST(100.0,raw_point) AS match_point FROM scoring
),
-- 원본과 동일한 페이지·정렬 의미.
-- @priority에 따라 아래 5개 기준 중 하나로 같은 후보 집합을 정렬한다.
-- MATCH=추천점수(매치포인트+할인가산점), RATING=보정평점,
-- DISCOUNT=할인율 높은 순, PRICE=할인가 낮은 순, ENDING=마감 임박 순.
-- 먼저 전체 통과 후보를 순위화한 뒤 20개 선택.
keyed AS (
 SELECT f.*,
        ROUND(f.match_point) + f.discount_bonus AS rec_point,
        CASE @priority
           WHEN 'MATCH'    THEN ROUND(f.match_point) + f.discount_bonus
           WHEN 'RATING'   THEN f.adj_rating
           WHEN 'DISCOUNT' THEN f.discount_rate
           WHEN 'PRICE'    THEN -f.sale_price
           WHEN 'ENDING'   THEN CASE
                                  WHEN f.expires_at IS NULL THEN NULL
                                  ELSE -TIMESTAMPDIFF(MINUTE,NOW(),f.expires_at)
                                END
           ELSE ROUND(f.match_point) + f.discount_bonus
         END AS sort_key
 FROM final_scores f
 WHERE @app IS NOT NULL OR f.match_point>=COALESCE(@min_match,0)
),
ranked AS (
 SELECT k.*,
        ROW_NUMBER() OVER(ORDER BY k.sort_key DESC,k.rec_point DESC,k.raw_point DESC,k.steam_app_id) AS pos,
        COUNT(*) OVER() AS rec_total
 FROM keyed k
),
rec AS (
 SELECT r.*,
        MOD(GREATEST(COALESCE(@page,1),1)-1,CEIL(r.rec_total/20))+1 AS rec_page
 FROM ranked r
 WHERE CEIL(r.pos/20)=MOD(GREATEST(COALESCE(@page,1),1)-1,CEIL(r.rec_total/20))+1
),
-- Explanation rows use ordinary CTEs instead of correlated derived tables.
reason_pairs AS (
 SELECT r.steam_app_id AS candidate_id,o.steam_app_id AS owned_id,
 g.title,o.playtime_minutes,o.playtime_2weeks_minutes,
 COUNT(DISTINCT a.tag_id) AS common_tags
 FROM rec r JOIN game_tag b ON b.steam_app_id=r.steam_app_id
 JOIN game_tag a ON a.tag_id=b.tag_id
 JOIN owned_game o ON o.steam_app_id=a.steam_app_id AND o.user_id=@uid
 JOIN game g ON g.steam_app_id=o.steam_app_id
 GROUP BY r.steam_app_id,o.steam_app_id,g.title,o.playtime_minutes,o.playtime_2weeks_minutes
),
reason_owned_rank AS (
 SELECT p.*,ROW_NUMBER() OVER (
 PARTITION BY candidate_id ORDER BY common_tags DESC,playtime_minutes DESC,owned_id) AS reason_rn
 FROM reason_pairs p WHERE playtime_minutes>=60
),
reason_owned AS (
 SELECT candidate_id,
 GROUP_CONCAT(CONCAT(title,' · ',ROUND(playtime_minutes/60),'시간 · 공통태그 ',common_tags,'개')
 ORDER BY reason_rn SEPARATOR ' / ') AS similar_owned_games
 FROM reason_owned_rank WHERE reason_rn<=3 GROUP BY candidate_id
),
reason_recent_rank AS (
 SELECT p.*,ROW_NUMBER() OVER (
 PARTITION BY candidate_id ORDER BY common_tags DESC,playtime_2weeks_minutes DESC,owned_id) AS reason_rn
 FROM reason_pairs p WHERE playtime_2weeks_minutes>0
),
reason_recent AS (
 SELECT candidate_id,CONCAT(title,' · 최근 2주 ',ROUND(playtime_2weeks_minutes/60),
 '시간 · 공통태그 ',common_tags,'개') AS recent_owned
 FROM reason_recent_rank WHERE reason_rn=1
),
reason_tags AS (
 SELECT r.steam_app_id,
 GROUP_CONCAT(CONCAT(t.tag_name,'(',ROUND(u.wt,1),')')
 ORDER BY u.wt DESC,t.tag_id SEPARATOR ' · ') AS matched_tags
 FROM rec r JOIN game_tag gt ON gt.steam_app_id=r.steam_app_id
 JOIN user_tags u ON u.tag_id=gt.tag_id JOIN tag t ON t.tag_id=gt.tag_id
 GROUP BY r.steam_app_id
),
reason_companies AS (
 SELECT r.steam_app_id,
 GROUP_CONCAT(DISTINCT CONCAT(cm.company_name,' · ',IF(gc.role='DEVELOPER','개발사','배급사'))
 ORDER BY cm.company_name SEPARATOR ' / ') AS matched_companies
 FROM rec r JOIN game_company gc ON gc.steam_app_id=r.steam_app_id
 JOIN user_company uc ON uc.company_id=gc.company_id
 JOIN company cm ON cm.company_id=gc.company_id GROUP BY r.steam_app_id
)
-- 출력 형식: 원본 03_recommend.sql과 열 이름 및 순서 일치 (22열)
SELECT r.steam_app_id AS app_id,
       r.title,
       r.rec_point,
       ROUND(r.match_point) AS match_point,
       r.discount_bonus,
       ROUND(r.tag_point) AS tag_pt,
       ROUND(r.raw_point-r.tag_point) AS company_pt,
       r.matched_tag_count AS tag_hits,
       rt.matched_tags,
       ro.similar_owned_games AS similar_owned,
       rr.recent_owned,
       rc.matched_companies AS fav_company,
       r.steam_review_score AS review,
       r.steam_review_count AS reviews,
       ROUND(r.adj_rating,1) AS adj_rating,
       r.discount_rate AS cut,
       r.sale_price,
       (r.store_low_price IS NOT NULL AND r.sale_price<=r.store_low_price) AS lowest,
       r.expires_at,
       (SELECT LEAST(5,COUNT(*)) FROM user_tags WHERE wt>0) AS taste_tags,
       r.rec_total,
       r.rec_page
FROM rec r
LEFT JOIN reason_tags rt ON rt.steam_app_id=r.steam_app_id
LEFT JOIN reason_owned ro ON ro.candidate_id=r.steam_app_id
LEFT JOIN reason_recent rr ON rr.candidate_id=r.steam_app_id
LEFT JOIN reason_companies rc ON rc.steam_app_id=r.steam_app_id
ORDER BY r.pos;
