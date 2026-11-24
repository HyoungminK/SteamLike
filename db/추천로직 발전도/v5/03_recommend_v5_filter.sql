-- 03_recommend_v5_filter.sql | V5 scoring preserved, original 22-column output
-- 공통 입력 (두 버전 동일):
-- @uid: 사용자번호, @cc: 국가, @min_score/@min_reviews: Steam 검증 최소값
-- @min_match: 최소 매치포인트, @priority: MATCH/RATING/DISCOUNT/PRICE/ENDING
-- @app: 특정 앱 단건 점수(NULL이면 일반 추천), @page: 20개 단위 페이지
-- @only_discount: 0=전체 GAME 추천, 1=실제 활성 할인이 있는 게임만 추천
-- @min_cut/@max_cut: 최소/최대 할인율(%), @min_price/@max_price: 최소/최대 할인가
-- 할인 상세 조건은 @only_discount=1일 때만 적용. NULL이면 해당 조건 생략.
-- 주의: 전체 추천에서도 할인 중인 게임은 할인 가산점(원본 규칙)을 받음.
-- @app 단건 조회는 모든 후보/할인 조건을 우회함.
-- 스팀조아 V5 추천 · 원본 03_recommend.sql 출력 호환판 (MySQL 8.0+)
-- 출력 열 22개를 원본과 동일한 이름/순서로 반환 (아래 출력 SELECT 참고).
-- V5 계산식: 태그 100*(0.2 global + 0.5 cluster + 0.3 individual) + 최대 회사 3, 최대 100점.
-- rec_point = ROUND(match_point) + 할인 가산점(할인율 10%당 1점, 최대 10점).
-- 주의: 원본과 같은 출력 스키마이지 같은 점수 결과는 아닙니다.
-- @app: 특정 게임 단건 조회(보유/평점/최소매칭 필터 무시)
-- @page: 20개씩 페이지 번호 (초과 시 1쪽부터 순환)
-- @only_discount: 1=현재 할인 중인 게임만 추천, 0=전체 GAME 후보 (기본)
-- @min_cut/@max_price: 할인 조건(활성 할인 게임에만 적용); NULL이면 조건 없음
-- @min_score/@min_reviews: 검증 필터. NULL이면 제한 없음
-- @priority: MATCH | RATING | DISCOUNT | PRICE | ENDING
-- 원본 출력과 의미 차이: V5의 tag_pt는 태그 기여(0~100), company_pt는 회사 가산(0~3),
-- tag_hits는 전체 유저 태그와 겹친 개수, fav_company는 매칭 회사 목록으로 제공.
SET @uid = 1, @cc = 'KR', @min_score = 80, @min_reviews = 500,
    @min_match = 50, @priority = 'MATCH', @app = NULL, @page = 1,
    @only_discount = 0, @min_cut = NULL, @max_cut = NULL,
    @min_price = NULL, @max_price = NULL;
SET @cluster_threshold = 0.50;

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
owned_norm AS (SELECT steam_app_id,SQRT(SUM(wt*wt)) AS norm FROM owned_tags GROUP BY steam_app_id),
user_tags AS (
 SELECT ot.tag_id,SUM(m.w*ot.wt) AS wt FROM owned_tags ot
 JOIN mine m ON m.steam_app_id=ot.steam_app_id GROUP BY ot.tag_id
),
user_norm AS (SELECT SQRT(SUM(wt*wt)) AS norm FROM user_tags),
ranked_owned AS (
 SELECT m.*,ROW_NUMBER() OVER (ORDER BY m.w DESC,m.steam_app_id) AS rn FROM mine m
),
-- Top-40 owned games are eligible as cluster seeds and members.
top_owned AS (SELECT * FROM ranked_owned WHERE rn<=40),
-- Similarity among seed games: used to avoid selecting near-identical seeds.
seed_pair_dot AS (
 SELECT a.steam_app_id AS a_id,b.steam_app_id AS b_id,SUM(a.wt*b.wt) AS dot
 FROM owned_tags a JOIN owned_tags b ON b.tag_id=a.tag_id
 JOIN top_owned x ON x.steam_app_id=a.steam_app_id
 JOIN top_owned y ON y.steam_app_id=b.steam_app_id
 WHERE x.rn<y.rn GROUP BY a.steam_app_id,b.steam_app_id
),
seed_pair_sim AS (
 SELECT d.a_id,d.b_id,d.dot/NULLIF(na.norm*nb.norm,0) AS sim
 FROM seed_pair_dot d JOIN owned_norm na ON na.steam_app_id=d.a_id
 JOIN owned_norm nb ON nb.steam_app_id=d.b_id
),
-- Earlier similar games exclude a seed; avoid outer references inside JOIN ON.
excluded_seeds AS (
 SELECT DISTINCT b_id AS steam_app_id
 FROM seed_pair_sim WHERE sim>=@cluster_threshold
),
seeds AS (
 SELECT x.steam_app_id AS seed_id,x.rn
 FROM top_owned x LEFT JOIN excluded_seeds e ON e.steam_app_id=x.steam_app_id
 WHERE e.steam_app_id IS NULL
 ORDER BY x.rn LIMIT 5
),
-- Cluster membership: game matches seed with cosine >= threshold.
seed_member_dot AS (
 SELECT s.seed_id,ot.steam_app_id AS member_id,SUM(st.wt*ot.wt) AS dot
 FROM seeds s JOIN owned_tags st ON st.steam_app_id=s.seed_id
 JOIN owned_tags ot ON ot.tag_id=st.tag_id
 JOIN top_owned mo ON mo.steam_app_id=ot.steam_app_id
 GROUP BY s.seed_id,ot.steam_app_id
),
cluster_members AS (
 SELECT d.seed_id,d.member_id FROM seed_member_dot d
 JOIN owned_norm ns ON ns.steam_app_id=d.seed_id
 JOIN owned_norm nm ON nm.steam_app_id=d.member_id
 WHERE d.dot/NULLIF(ns.norm*nm.norm,0)>=@cluster_threshold
),
-- Multiple membership is intentional; each cluster has its own tag vector.
cluster_tags AS (
 SELECT cm.seed_id,ot.tag_id,SUM(m.w*ot.wt) AS wt
 FROM cluster_members cm JOIN owned_tags ot ON ot.steam_app_id=cm.member_id
 JOIN mine m ON m.steam_app_id=cm.member_id
 GROUP BY cm.seed_id,ot.tag_id
),
cluster_norm AS (SELECT seed_id,SQRT(SUM(wt*wt)) AS norm FROM cluster_tags GROUP BY seed_id),
-- 전체 GAME에서 조회. 할인 정보는 유효한 경우에만 선택적으로 연결한다.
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
cluster_dot AS (
 SELECT ct.steam_app_id,cl.seed_id,SUM(ct.wt*cl.wt) AS dot
 FROM cand_tags ct JOIN cluster_tags cl ON cl.tag_id=ct.tag_id
 GROUP BY ct.steam_app_id,cl.seed_id
),
cluster_support AS (
 SELECT cm.seed_id,LEAST(1.0,SUM(m.playtime_minutes)/600.0) AS confidence
 FROM cluster_members cm JOIN mine m ON m.steam_app_id=cm.member_id GROUP BY cm.seed_id
),
cluster_sim AS (
 SELECT cd.steam_app_id,cd.seed_id,cd.dot/NULLIF(cn.norm*cln.norm,0)*cs.confidence AS sim
 FROM cluster_dot cd JOIN cand_norm cn ON cn.steam_app_id=cd.steam_app_id
 JOIN cluster_norm cln ON cln.seed_id=cd.seed_id JOIN cluster_support cs ON cs.seed_id=cd.seed_id
),
best_cluster AS (
 SELECT steam_app_id,MAX(sim) AS sim FROM cluster_sim GROUP BY steam_app_id
),
owned_cand_dot AS (
 SELECT ct.steam_app_id AS candidate_id,ot.steam_app_id AS owned_id,SUM(ct.wt*ot.wt) AS dot
 FROM cand_tags ct JOIN owned_tags ot ON ot.tag_id=ct.tag_id
 GROUP BY ct.steam_app_id,ot.steam_app_id
),
owned_cand_sim AS (
 SELECT d.candidate_id,d.owned_id,m.w,m.playtime_minutes AS supporting_minutes,d.dot/NULLIF(cn.norm*onm.norm,0) AS sim
 FROM owned_cand_dot d JOIN cand_norm cn ON cn.steam_app_id=d.candidate_id
 JOIN owned_norm onm ON onm.steam_app_id=d.owned_id
 JOIN mine m ON m.steam_app_id=d.owned_id
),
similar_ranked AS (
 SELECT s.*,ROW_NUMBER() OVER (PARTITION BY candidate_id ORDER BY sim DESC,w DESC,owned_id) AS rn
 FROM owned_cand_sim s
),
individual_sim AS (
 SELECT candidate_id,SUM(sim*w*LEAST(1.0,supporting_minutes/600.0))/NULLIF(SUM(w),0) AS sim
 FROM similar_ranked WHERE rn<=3 GROUP BY candidate_id
),
-- Developer=1, publisher=0.5, as in v2.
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
 LEAST(1,GREATEST(0,COALESCE(bc.sim,0))) AS p,
 LEAST(1,GREATEST(0,COALESCE(ins.sim,0))) AS i,
 LEAST(1,GREATEST(0,COALESCE(cs.sim,0))) AS company_c,
 COALESCE(gs.matched_tag_count,0) AS matched_tag_count,
 c.steam_review_score
  - (CAST(c.steam_review_score AS SIGNED) - 50)
    * POW(2, -LOG10(c.steam_review_count + 1)) AS adj_rating
 FROM cand c LEFT JOIN global_sim gs ON gs.steam_app_id=c.steam_app_id
 LEFT JOIN best_cluster bc ON bc.steam_app_id=c.steam_app_id
 LEFT JOIN individual_sim ins ON ins.candidate_id=c.steam_app_id
 LEFT JOIN company_sim cs ON cs.steam_app_id=c.steam_app_id
),
tag_score AS (SELECT *,100.0*(0.2*g+0.5*p+0.3*i) AS tag_point FROM components),
scoring AS (
 SELECT *, (tag_point+3.0*company_c) AS raw_point FROM tag_score
),
final_scores AS (
 SELECT *,LEAST(100.0,raw_point) AS match_point,
 100.0*PERCENT_RANK() OVER (ORDER BY raw_point) AS normalized_score,
 ROW_NUMBER() OVER (ORDER BY raw_point DESC,tag_point DESC,steam_app_id) AS rank_match
 FROM scoring
),
-- 원본과 동일한 페이지·정렬 의미. 먼저 전체 통과 후보를 순위화한 뒤 20개 선택.
keyed AS (
 SELECT f.*,
        ROUND(f.match_point) + f.discount_bonus AS rec_point,
        CASE @priority
          WHEN 'RATING' THEN f.adj_rating
          WHEN 'DISCOUNT' THEN f.discount_rate
          WHEN 'PRICE' THEN -f.sale_price
          WHEN 'ENDING' THEN CASE WHEN f.expires_at IS NULL THEN NULL
                            ELSE -TIMESTAMPDIFF(MINUTE,NOW(),f.expires_at) END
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
