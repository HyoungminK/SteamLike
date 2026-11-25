-- V9 C_full: global 20%, cluster 50%, individual 30%
-- V8 long/recent play weights + IDF; V5-style group/neighbor comparisons.
-- Company bonus stays V8 max +20; final match and rec both capped at 100.
-- Same input parameters and 22 output columns as V8.
-- For controlled comparison, set the same @uid/@cc/filters in all scripts.
-- V9 experimental SQL | Global/cluster/individual blend

-- V8 핵심:
--   1) 최근 2주 플레이는 장기 플레이보다 2배 가중
--   2) 흔한 태그는 IDF 희소도로 감점
--   3) 전체 태그 + 군집/개별 유사도 가중 결합 (최대 100점)
--   4) 회사는 플레이 기반 선호도에 따라 최대 +20 보너스, 최종 match_point는 100점 상한
--   5) 할인 가산 후 추천 점수는 최대 100점. 정렬은 MATCH/RATING/DISCOUNT/PRICE/ENDING 지원
-- 공통 입력 (두 버전 동일):
-- @uid: 사용자번호, @cc: 국가, @min_score/@min_reviews: Steam 검증 최소값
-- @min_match: 최소 매치포인트, @priority: MATCH/RATING/DISCOUNT/PRICE/ENDING
-- @app: 특정 앱 단건 점수(NULL이면 일반 추천), @page: 20개 단위 페이지
-- @only_discount: 0=전체 GAME 추천, 1=실제 활성 할인이 있는 게임만 추천
-- @min_cut/@max_cut: 최소/최대 할인율(%), @min_price/@max_price: 최소/최대 할인가
-- @exclude_mature: 1=성인/미확인 제외(일반만), 0=제한 없음
-- @kr_only: 1=한국어 지원 확인된 게임만, 0=제한 없음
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
-- V9 매칭 포인트 = 태그 취향 점수(최대 100) + 회사 선호 보너스(최대 +20), 단 최종 match_point는 최대 100
-- 할인 가산점 = 지금 할인 중이면 할인율 10%마다 1점 (최대 10점), 아니면 0점
-- 추천 점수 = 매칭 포인트 + 할인 가산점 (최대 100). 최소 매칭(@min_match)은 가산점 전 매칭 포인트로 거른다
-- 우선순위 순으로 줄 세워 그 쪽의 20개를 준다. 후보가 20개보다 많으면 우선순위에 따라 나오는 게임도 달라진다.
-- 할인율·가격·마감 순에서는 할인 중이 아닌 게임이, 마감 순에서는 종료일을 모르거나 이미 끝난 할인도 맨 뒤로 간다.
-- 실행: 아래 SET 줄의 값만 바꿔서 파일 전체를 실행 (게임 하나만 보려면 @app에 그 게임 번호)
SET @cluster_threshold = 0.50;
SET @uid = 1, @cc = 'KR', @min_score = 80, @min_reviews = 500,
    @min_match = 50, @priority = 'MATCH', @app = NULL, @page = 1,
    @only_discount = 0, @min_cut = NULL, @max_cut = NULL,
    @min_price = NULL, @max_price = NULL,
    @exclude_mature = 1, @kr_only = 0;


-- ① 내 게임마다 무게: 장기 플레이 + 최근 2주 플레이를 더 강하게 반영
--    로그를 써서 플레이시간이 아주 큰 게임 하나가 취향 전체를 독점하지 않게 하고,
--    최근 2주 플레이는 현재 관심사로 보고 2배 가중한다.
WITH
mine AS (
  SELECT steam_app_id, playtime_minutes, playtime_2weeks_minutes,
         LN(1 + GREATEST(playtime_minutes, 0) / 60.0)
         + 2 * LN(1 + GREATEST(COALESCE(playtime_2weeks_minutes, 0), 0) / 60.0) AS w
  FROM owned_game
  WHERE user_id = @uid AND playtime_minutes > 0
),
-- ② 태그 희소도(IDF): 많은 게임에 붙는 흔한 태그일수록 작고, 드문 태그일수록 큼
--    +1 smoothing으로 0 나눗셈/극단값을 피한다.
rarity AS (
  SELECT tag_id,
         LN(((SELECT COUNT(DISTINCT steam_app_id) FROM game_tag) + 1.0) / (COUNT(*) + 1.0)) AS r
  FROM game_tag
  GROUP BY tag_id
),
-- ③ 전체 취향 태그 벡터와 표시용 상위 5개
user_tags AS (
  SELECT gt.tag_id, SUM(m.w) * MAX(r.r) AS s
  FROM mine m
  JOIN game_tag gt ON gt.steam_app_id = m.steam_app_id
  JOIN rarity r ON r.tag_id = gt.tag_id
  WHERE r.r > 0
  GROUP BY gt.tag_id
),
user_tag_norm AS (
  SELECT SQRT(SUM(s * s)) AS norm
  FROM user_tags
),
tag_rank AS (
  SELECT tag_id, s, ROW_NUMBER() OVER (ORDER BY s DESC, tag_id) AS rk
  FROM user_tags
),
taste AS (SELECT tag_id, s, rk FROM tag_rank WHERE rk <= 5),
-- ④ 회사 선호도: 내가 그 회사 게임을 얼마나 플레이했는지를 0~1로 정규화
--    예전처럼 Top 3 회사면 개발사 +20 / 배급사 +10을 고정 지급하지 않는다.
--    가장 많이 플레이한 회사가 1.0, 그 절반 수준이면 약 0.5가 된다.
company_raw AS (
  SELECT company_id, SUM(w) AS c
  FROM (
    SELECT DISTINCT gc.company_id, m.steam_app_id, m.w
    FROM mine m
    JOIN game_company gc ON gc.steam_app_id = m.steam_app_id
  ) x
  GROUP BY company_id
),
company_pref AS (
  SELECT company_id,
         c / NULLIF(MAX(c) OVER (), 0) AS preference,
         ROW_NUMBER() OVER (ORDER BY c DESC, company_id) AS rk
  FROM company_raw
),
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
         -- 두 테이블에 값이 있을 때: 성인 여부는 ITAD 기반 할인 데이터를 우선,
         -- 한국어 지원 여부는 Steam에서 수집한 game 데이터를 우선 사용.
         -- 필터 ON이면 NULL(미확인)도 통과시키지 않는다.
         AND (COALESCE(@exclude_mature, 0) = 0 OR COALESCE(d.mature, g.mature) = 0)
         AND (COALESCE(@kr_only, 0) = 0 OR COALESCE(g.supports_kr, d.supports_kr) = 1)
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
-- ⑥ 전체 태그 코사인 유사도 × 100
--    후보 벡터는 태그 희소도를 사용한다. 겹치지 않는 후보 태그도 벡터 길이에 포함한다.
candidate_tag_stats AS (
  SELECT c.steam_app_id,
         SUM(r.r * COALESCE(u.s, 0)) AS dot_product,
         SQRT(SUM(r.r * r.r)) AS norm,
         COUNT(u.tag_id) AS hits
  FROM (SELECT DISTINCT steam_app_id FROM cand) c
  JOIN game_tag gt ON gt.steam_app_id = c.steam_app_id
  JOIN rarity r ON r.tag_id = gt.tag_id AND r.r > 0
  LEFT JOIN user_tags u ON u.tag_id = gt.tag_id
  GROUP BY c.steam_app_id
),
tag_pt AS (
  SELECT c.steam_app_id,
         LEAST(100, 100 * c.dot_product / NULLIF(c.norm * u.norm, 0)) AS pt,
         c.hits
  FROM candidate_tag_stats c
  CROSS JOIN user_tag_norm u
),

-- V9: IDF-weighted vectors for owned games and candidate games.
owned_tags AS (
  SELECT m.steam_app_id, gt.tag_id, r.r AS wt
  FROM mine m JOIN game_tag gt ON gt.steam_app_id=m.steam_app_id
  JOIN rarity r ON r.tag_id=gt.tag_id AND r.r>0
),
owned_norm AS (
  SELECT steam_app_id, SQRT(SUM(wt*wt)) AS norm FROM owned_tags GROUP BY steam_app_id
),
cand_tags AS (
  SELECT x.steam_app_id, gt.tag_id, r.r AS wt
  FROM (SELECT DISTINCT steam_app_id FROM cand) x
  JOIN game_tag gt ON gt.steam_app_id=x.steam_app_id
  JOIN rarity r ON r.tag_id=gt.tag_id AND r.r>0
),

-- V5-like greedy seed grouping: top 40 owned by V8 weight, at most 5 seeds.
ranked_owned AS (
  SELECT m.*, ROW_NUMBER() OVER (ORDER BY m.w DESC,m.steam_app_id) AS rn FROM mine m
),
top_owned AS (SELECT * FROM ranked_owned WHERE rn<=40),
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
excluded_seeds AS (SELECT DISTINCT b_id AS steam_app_id FROM seed_pair_sim WHERE sim>=@cluster_threshold),
seeds AS (
  SELECT x.steam_app_id AS seed_id,x.rn
  FROM top_owned x LEFT JOIN excluded_seeds e ON e.steam_app_id=x.steam_app_id
  WHERE e.steam_app_id IS NULL ORDER BY x.rn LIMIT 5
),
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
cluster_tags AS (
  SELECT cm.seed_id,ot.tag_id,SUM(m.w*ot.wt) AS wt
  FROM cluster_members cm JOIN owned_tags ot ON ot.steam_app_id=cm.member_id
  JOIN mine m ON m.steam_app_id=cm.member_id
  GROUP BY cm.seed_id,ot.tag_id
),
cluster_norm AS (SELECT seed_id,SQRT(SUM(wt*wt)) AS norm FROM cluster_tags GROUP BY seed_id),
cluster_dot AS (
  SELECT ct.steam_app_id,cl.seed_id,SUM(ct.wt*cl.wt) AS dot
  FROM cand_tags ct JOIN cluster_tags cl ON cl.tag_id=ct.tag_id
  GROUP BY ct.steam_app_id,cl.seed_id
),
cluster_support AS (
  SELECT cm.seed_id, LEAST(1.0,SUM(m.playtime_minutes)/600.0) AS confidence
  FROM cluster_members cm JOIN mine m ON m.steam_app_id=cm.member_id GROUP BY cm.seed_id
),
cluster_sim AS (
  SELECT cd.steam_app_id,cd.seed_id,
    cd.dot/NULLIF(cs.norm*cl.norm,0)*sup.confidence AS sim
  FROM cluster_dot cd
  JOIN candidate_tag_stats cs ON cs.steam_app_id=cd.steam_app_id
  JOIN cluster_norm cl ON cl.seed_id=cd.seed_id
  JOIN cluster_support sup ON sup.seed_id=cd.seed_id
),
best_cluster AS (SELECT steam_app_id,MAX(sim) AS sim FROM cluster_sim GROUP BY steam_app_id),

-- V5-like top-3 individual owned-game neighbors, weighted by V8 playtime signal.
owned_cand_dot AS (
  SELECT ct.steam_app_id AS candidate_id,ot.steam_app_id AS owned_id,SUM(ct.wt*ot.wt) AS dot
  FROM cand_tags ct JOIN owned_tags ot ON ot.tag_id=ct.tag_id
  GROUP BY ct.steam_app_id,ot.steam_app_id
),
owned_cand_sim AS (
  SELECT d.candidate_id,d.owned_id,m.w,m.playtime_minutes AS supporting_minutes,
    d.dot/NULLIF(cn.norm*onm.norm,0) AS sim
  FROM owned_cand_dot d
  JOIN candidate_tag_stats cn ON cn.steam_app_id=d.candidate_id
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
-- ⑦ 회사 선호 보너스 (계산상 최대 20): 회사 선호도 × 역할 가중치
--    개발사는 1.0, 배급사는 0.5. 여러 회사가 있으면 가장 강한 한 회사의 값만 사용한다.
--    실제 최종 기여는 태그 점수와 합쳐 100점을 넘지 않는 범위까지만 반영한다.
company_pt AS (
  SELECT c.steam_app_id,
         20 * MAX(cp.preference * CASE WHEN gc.role = 'DEVELOPER' THEN 1.0 ELSE 0.5 END) AS pt
  FROM cand c
  JOIN game_company gc ON gc.steam_app_id = c.steam_app_id
  JOIN company_pref cp ON cp.company_id = gc.company_id
  GROUP BY c.steam_app_id
),
-- ⑧ 혼합 태그 점수와 회사 보너스로 매칭 포인트 계산
--    match_point = MIN(100, 태그점수 + 회사보너스)
--    company_pt는 실제로 최종점수에 들어간 회사 기여분만 표시한다.
--    rec_point는 match_point에 할인 보너스(최대 +10)를 더한 뒤 100점으로 제한한다.
blend AS (
  SELECT c.steam_app_id,
    100.0 * (0.20 * (COALESCE(tp.pt,0)/100.0) + 0.50 * COALESCE(bc.sim,0) + 0.30 * COALESCE(ins.sim,0)) AS tagpt,
    COALESCE(tp.hits,0) AS hits
  FROM (SELECT DISTINCT steam_app_id FROM cand) c
  LEFT JOIN tag_pt tp ON tp.steam_app_id=c.steam_app_id
  LEFT JOIN best_cluster bc ON bc.steam_app_id=c.steam_app_id
  LEFT JOIN individual_sim ins ON ins.candidate_id=c.steam_app_id
),
scored AS (
  SELECT c.*,
         ROUND(LEAST(100, COALESCE(bl.tagpt, 0) + COALESCE(cp.pt, 0))) AS match_point,
         LEAST(100, ROUND(LEAST(100, COALESCE(bl.tagpt, 0) + COALESCE(cp.pt, 0)))
                    + c.discount_bonus) AS rec_point,
         ROUND(COALESCE(bl.tagpt, 0)) AS tag_pt,
         ROUND(LEAST(COALESCE(cp.pt, 0), GREATEST(0, 100 - COALESCE(bl.tagpt, 0)))) AS company_pt,
         COALESCE(bl.hits, 0) AS tag_hits,
         -- 보정 평점: 리뷰가 적을수록 50% 쪽으로 당김 (SteamDB 방식)
         c.steam_review_score - (CAST(c.steam_review_score AS SIGNED) - 50) * 
          POW(2, -LOG10(c.steam_review_count + 1)) AS adj_rating,
         -- 순위가 같은 게임끼리 섞는 값: 같은 날에는 같고, 날이 바뀌면 달라짐
         CRC32(CONCAT(@uid, '-', c.steam_app_id, '-', CURDATE())) AS rot
  FROM cand c
  LEFT JOIN blend bl     ON bl.steam_app_id = c.steam_app_id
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
  -- 겹치는 선호 회사: 선호도와 역할 가중치가 가장 큰 회사를 추천 이유로 표시
  (SELECT CONCAT(cm.company_name, ' · ', IF(gc.role = 'DEVELOPER', '개발사', '배급사'),
                 ' · 회사 선호 ', ROUND(cp.preference * 100), '%')
     FROM game_company gc
     JOIN company_pref cp ON cp.company_id = gc.company_id
     JOIN company cm      ON cm.company_id = gc.company_id
    WHERE gc.steam_app_id = r.steam_app_id
    ORDER BY cp.preference * IF(gc.role = 'DEVELOPER', 1.0, 0.5) DESC, cp.rk
    LIMIT 1) AS fav_company,
  r.steam_review_score AS review, r.steam_review_count AS reviews, ROUND(r.adj_rating, 1) AS adj_rating,
  r.discount_rate AS cut, r.sale_price, r.sale_price <= r.store_low_price AS lowest, r.expires_at,
  (SELECT COUNT(*) FROM taste) AS taste_tags, r.rec_total, r.rec_page
FROM rec r
ORDER BY r.pos;
