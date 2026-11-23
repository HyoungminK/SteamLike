-- 스팀조아 V3 · 할인게임 추천 · SET → WITH → SELECT
-- 원본/V2와 같은 MySQL 8.0 CTE·윈도우 함수 기반. MySQL 5.7용이 아닙니다.
-- 임시 테이블/DDL/프로시저/추가 권한 없이 파일 전체 실행.
-- 점수 계산은 첨부된 V3 로직 유지; 조회 구조와 별칭, NULL 처리만 정리.
-- 공통 태그 점수: 전체 취향 20% + 취향 군집 50% + 유사 보유게임 30%.
-- V3: 태그 80점 + 회사 20점. V4/V5: 태그 100점 + 회사 최대 3점, 100점 상한.
-- V5: 장기/최근 적응형 가중치, 공통 태그 IDF=0, 플레이시간 근거 보정 유지.
-- normalized_score는 후보 내 상대 순위이며, 실제 적중률이 아닙니다.
-- 개인 기록이 없으면 취향 점수는 0; @min_match=0이면 평점 조건 통과 후보도 표시.
-- 사용자 DB에서 직접 실행한 검증은 별도로 필요합니다.
SET @uid = 1, @cc = 'KR', @min_score = 80, @min_reviews = 500,
    @min_match = 0, @priority = 'MATCH', @cluster_threshold = 0.50;

WITH
mine AS (
 SELECT o.steam_app_id, o.playtime_minutes, o.playtime_2weeks_minutes,
        SQRT(GREATEST(o.playtime_minutes,0)/60.0)
        + 2*SQRT(GREATEST(COALESCE(o.playtime_2weeks_minutes,0),0)/60.0) AS w
 FROM owned_game o WHERE o.user_id=@uid AND o.playtime_minutes>0
),
counts AS (SELECT COUNT(DISTINCT steam_app_id) AS n FROM game_tag),
tag_df AS (SELECT tag_id,COUNT(DISTINCT steam_app_id) AS df FROM game_tag GROUP BY tag_id),
idf AS (SELECT d.tag_id, 1.0+LN((n+1.0)/(df+1.0)) AS weight FROM tag_df d CROSS JOIN counts),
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
cand AS (
 SELECT g.steam_app_id,d.title,d.sale_price,d.discount_rate,d.store_low_price,d.expires_at,
        g.steam_review_score,g.steam_review_count
 FROM discounted_game d JOIN game g ON g.itad_game_id=d.itad_game_id
 WHERE d.country_code=@cc AND g.steam_review_score>=@min_score
 AND g.steam_review_count>=@min_reviews
 AND (d.expires_at IS NULL OR d.expires_at>NOW())
 AND NOT EXISTS (SELECT 1 FROM owned_game o WHERE o.user_id=@uid AND o.steam_app_id=g.steam_app_id)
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
cluster_sim AS (
 SELECT cd.steam_app_id,cd.seed_id,cd.dot/NULLIF(cn.norm*cln.norm,0) AS sim
 FROM cluster_dot cd JOIN cand_norm cn ON cn.steam_app_id=cd.steam_app_id
 JOIN cluster_norm cln ON cln.seed_id=cd.seed_id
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
 SELECT d.candidate_id,d.owned_id,m.w,d.dot/NULLIF(cn.norm*onm.norm,0) AS sim
 FROM owned_cand_dot d JOIN cand_norm cn ON cn.steam_app_id=d.candidate_id
 JOIN owned_norm onm ON onm.steam_app_id=d.owned_id
 JOIN mine m ON m.steam_app_id=d.owned_id
),
similar_ranked AS (
 SELECT s.*,ROW_NUMBER() OVER (PARTITION BY candidate_id ORDER BY sim DESC,w DESC,owned_id) AS rn
 FROM owned_cand_sim s
),
individual_sim AS (
 SELECT candidate_id,SUM(sim*w)/NULLIF(SUM(w),0) AS sim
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
 c.steam_review_score - (c.steam_review_score-50)*POW(2,-LOG10(c.steam_review_count+1)) AS adj_rating
 FROM cand c LEFT JOIN global_sim gs ON gs.steam_app_id=c.steam_app_id
 LEFT JOIN best_cluster bc ON bc.steam_app_id=c.steam_app_id
 LEFT JOIN individual_sim ins ON ins.candidate_id=c.steam_app_id
 LEFT JOIN company_sim cs ON cs.steam_app_id=c.steam_app_id
),
tag_score AS (SELECT *,100.0*(0.2*g+0.5*p+0.3*i) AS tag_point FROM components),
scoring AS (
 SELECT *, (80.0*(0.2*g+0.5*p+0.3*i)+20.0*company_c) AS raw_point FROM tag_score
),
final_scores AS (
 SELECT *,LEAST(100.0,raw_point) AS match_point,
 100.0*PERCENT_RANK() OVER (ORDER BY raw_point) AS normalized_score,
 ROW_NUMBER() OVER (ORDER BY raw_point DESC,tag_point DESC,steam_app_id) AS rank_match
 FROM scoring
),
-- V2-style priority, minimum score and top 20 selection.
rec AS (
 SELECT f.*,
 CASE @priority
 WHEN 'RATING' THEN adj_rating WHEN 'DISCOUNT' THEN discount_rate
 WHEN 'PRICE' THEN -sale_price
 WHEN 'ENDING' THEN CASE WHEN expires_at IS NULL THEN -999999999
                        ELSE -TIMESTAMPDIFF(MINUTE,NOW(),expires_at) END
 ELSE raw_point END AS sort_key
 FROM final_scores f WHERE match_point>=@min_match
 ORDER BY sort_key DESC,raw_point DESC,tag_point DESC,steam_app_id
 LIMIT 20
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
SELECT r.steam_app_id AS app_id,r.title,
 ROUND(r.match_point,2) AS match_point,ROUND(r.normalized_score,2) AS normalized_score,
 ROUND(100*(0.2*r.g+0.5*r.p+0.3*r.i),2) AS tag_similarity,
 ROUND(100*r.company_c,2) AS company_similarity,r.matched_tag_count,
 rt.matched_tags,ro.similar_owned_games,rr.recent_owned,rc.matched_companies,
 ROUND(100*r.g,2) AS g_score,ROUND(100*r.p,2) AS p_score,ROUND(100*r.i,2) AS i_score,
 ROUND(r.tag_point,4) AS tag_point,ROUND(r.raw_point-r.tag_point,4) AS company_contribution,
 ROUND(r.raw_point,4) AS raw_point,r.rank_match,
 r.steam_review_score AS review,r.steam_review_count AS reviews,ROUND(r.adj_rating,1) AS adj_rating,
 r.discount_rate AS cut,r.sale_price,
 (r.store_low_price IS NOT NULL AND r.sale_price<=r.store_low_price) AS lowest,r.expires_at
FROM rec r
LEFT JOIN reason_tags rt ON rt.steam_app_id=r.steam_app_id
LEFT JOIN reason_owned ro ON ro.candidate_id=r.steam_app_id
LEFT JOIN reason_recent rr ON rr.candidate_id=r.steam_app_id
LEFT JOIN reason_companies rc ON rc.steam_app_id=r.steam_app_id
ORDER BY r.sort_key DESC,r.raw_point DESC,r.tag_point DESC,r.steam_app_id;
