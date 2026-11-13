-- =====================================================================
-- 스팀조아 테스트 (MySQL 8.0) · 05_tests.sql
-- 먼저 실행: 01_schema.sql → 02_dummy_data.sql(또는 수집기가 만든 02_real_data.sql) → 04_nl2sql_setup.sql
--
-- 실행
--   명령줄:    mysql -u root -p -t --default-character-set=utf8mb4 steamjoa < 05_tests.sql
--   Workbench: steamjoa를 기본 스키마로 두고 이 파일을 열어 번개 아이콘(전체 실행) → 마지막 결과 탭 2개
--
-- 결과: 맨 끝 표 2개 (테스트별 판정, 요약)
--   PASS 기대와 같음 · FAIL 다름 · SKIP 더미 데이터에서만 정답을 아는 검사 (더미가 아닌 데이터일 때)
--   WARN 기대와 다르지만 실제 데이터에서는 그럴 수 있음 (예: 지금 할인 중인 게임 중 50점 넘는 게임이 없음) → 참고 칸 확인
-- 데이터는 그대로 남는다. 데이터를 바꾸는 테스트는 트랜잭션 안에서 하고 ROLLBACK 한다.
-- 테스트용 프로시저(t_로 시작)는 맨 끝에서 지운다.
-- 03_recommend.sql의 추천 쿼리를 고치면 아래 t_run_rec 안의 같은 쿼리도 똑같이 고친다.
-- =====================================================================
SET NAMES utf8mb4;
SET SQL_SAFE_UPDATES = 0;  -- Workbench 안전 모드(ERROR 1175) 끄기, 이 연결에서만
SET SESSION group_concat_max_len = 100000;

-- 더미 데이터인지: 02_dummy_data.sql의 할인 링크는 모두 https://example.com/ 으로 시작
SET @dummy := EXISTS (SELECT 1 FROM discounted_game WHERE deal_url LIKE 'https://example.com/%');

-- 추천 입력값. 더미면 사용자 1, 아니면 플레이 기록이 가장 많은 사용자
SET @uid := IF(@dummy, 1, (SELECT user_id FROM owned_game GROUP BY user_id
                           ORDER BY SUM(playtime_minutes > 0) DESC, user_id LIMIT 1));
SET @cc := COALESCE((SELECT preferred_country FROM steam_user WHERE user_id = @uid), 'KR');
SET @min_score = 80, @min_reviews = 500, @min_match = 50, @app = NULL, @page = NULL;  -- @app·@page: 게임 하나 보기·다른 쪽 보기에서만 씀

DROP TEMPORARY TABLE IF EXISTS t_result;
CREATE TEMPORARY TABLE t_result (
  no         INT AUTO_INCREMENT PRIMARY KEY,
  area       VARCHAR(20),
  name       VARCHAR(200),
  only_dummy TINYINT NOT NULL DEFAULT 0,  -- 1이면 더미 데이터 정답과 비교하는 검사
  soft       TINYINT NOT NULL DEFAULT 0,  -- 1이면 기대와 달라도 FAIL 대신 WARN
  expected   TEXT,
  actual     TEXT,
  memo       TEXT
);

DROP TEMPORARY TABLE IF EXISTS t_rec;
CREATE TEMPORARY TABLE t_rec (
  rnk           INT AUTO_INCREMENT PRIMARY KEY,  -- 추천 쿼리가 낸 순서
  run           VARCHAR(20),
  app_id        INT UNSIGNED,
  title         VARCHAR(255),
  rec_point     INT,
  match_point   INT,
  discount_bonus INT,
  tag_pt        INT,
  company_pt    INT,
  tag_hits      INT,
  matched_tags  TEXT,
  similar_owned TEXT,
  recent_owned  TEXT,
  fav_company   TEXT,
  review        INT,
  reviews       INT,
  adj_rating    DECIMAL(6,1),
  cut           INT,
  sale_price    DECIMAL(12,2),
  lowest        TINYINT,
  expires_at    DATETIME,
  taste_tags    INT,
  rec_total     INT,
  rec_page      INT
);

DROP PROCEDURE IF EXISTS t_expect_error;
DROP PROCEDURE IF EXISTS t_run_rec;
DROP PROCEDURE IF EXISTS t_check_rec;
DROP PROCEDURE IF EXISTS t_nl2sql;

DELIMITER $$

-- 오류가 나야 하는 SQL을 실행하고 오류 번호를 기록한다 (성공해 버려도 ROLLBACK)
CREATE PROCEDURE t_expect_error(IN p_name VARCHAR(200), IN p_sql TEXT, IN p_errno INT)
BEGIN
  DECLARE v_errno, v_last INT DEFAULT 0;
  DECLARE CONTINUE HANDLER FOR SQLEXCEPTION
  BEGIN
    GET DIAGNOSTICS CONDITION 1 v_last = MYSQL_ERRNO;  -- 처리기의 첫 문장이어야 오류 번호를 읽을 수 있다
    IF v_errno = 0 THEN SET v_errno = v_last; END IF;  -- 첫 오류만 기록
  END;
  START TRANSACTION;
  SET @t_sql = p_sql;
  PREPARE t_stmt FROM @t_sql;
  EXECUTE t_stmt;
  DEALLOCATE PREPARE t_stmt;
  ROLLBACK;
  INSERT INTO t_result (area, name, expected, actual, memo)
  VALUES ('제약', p_name, CONCAT('ERROR ', p_errno),
          IF(v_errno = 0, '오류 없음', CONCAT('ERROR ', v_errno)), p_sql);
END$$

-- 03_recommend.sql의 추천 쿼리를 그대로 실행해서 t_rec에 순서대로 담는다
CREATE PROCEDURE t_run_rec(IN p_priority VARCHAR(20), IN p_label VARCHAR(20))
BEGIN
  SET @priority = p_priority;
  INSERT INTO t_rec (app_id, title, rec_point, match_point, discount_bonus, tag_pt, company_pt, tag_hits, matched_tags, similar_owned,
                     recent_owned, fav_company, review, reviews, adj_rating, cut, sale_price, lowest, expires_at, taste_tags, rec_total, rec_page)
-- [추천 쿼리 시작: 03_recommend.sql과 같아야 함]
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
  LEFT JOIN discounted_game d ON d.itad_game_id = g.itad_game_id AND d.country_code = @cc
  WHERE (@app IS NULL
         AND (g.type IS NULL OR g.type = 'game')
         AND g.steam_review_score >= @min_score AND g.steam_review_count >= @min_reviews
         AND NOT EXISTS (SELECT 1 FROM owned_game o
                         WHERE o.user_id = @uid AND o.steam_app_id = g.steam_app_id))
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
           - (c.steam_review_score - 50) * POW(2, -LOG10(c.steam_review_count + 1)) AS adj_rating,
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
-- [추천 쿼리 끝]
  UPDATE t_rec SET run = p_label WHERE run IS NULL;
END$$

-- 추천 결과가 규칙 7가지를 지키는지 센다
CREATE PROCEDURE t_check_rec(IN p VARCHAR(20))
BEGIN
  DECLARE n, v_low, v_owned, v_gate, v_bonus, v_dup, v_order INT DEFAULT 0;
  SELECT COUNT(*), COALESCE(SUM(match_point < @min_match), 0), COUNT(*) - COUNT(DISTINCT title),
         COALESCE(SUM(NOT (review >= @min_score AND reviews >= @min_reviews)), 0)
    INTO n, v_low, v_dup, v_gate
    FROM t_rec WHERE run = p;
  SELECT COUNT(*) INTO v_owned FROM t_rec r
   WHERE r.run = p
     AND EXISTS (SELECT 1 FROM owned_game o WHERE o.user_id = @uid AND o.steam_app_id = r.app_id);
  -- 할인 가산점: 할인 중이면 할인율 10%마다 1점(최대 10), 아니면 0. 추천 점수 = 매칭 + 가산점
  SELECT COUNT(*) INTO v_bonus FROM t_rec r
   WHERE r.run = p
     AND (r.discount_bonus <> IF(r.cut IS NULL, 0, LEAST(10, FLOOR(r.cut / 10)))
          OR r.rec_point <> r.match_point + r.discount_bonus);
  -- 바로 앞 줄보다 순서가 뒤집힌 곳 (마감 임박은 1분 안의 차이는 같은 것으로 봄,
  -- 할인율·가격·마감 순에서 할인 중이 아니거나 종료일 없는 게임은 맨 뒤, 마감 순에서는 이미 끝난 할인도 맨 뒤)
  SELECT COALESCE(SUM(CASE p
           WHEN 'RATING'   THEN adj_rating > prev_adj
           WHEN 'DISCOUNT' THEN (prev_cut IS NULL AND cut IS NOT NULL) OR cut > prev_cut
           WHEN 'PRICE'    THEN (prev_price IS NULL AND sale_price IS NOT NULL) OR sale_price < prev_price
           WHEN 'ENDING'   THEN (prev_exp IS NULL AND live_exp IS NOT NULL)
                                OR live_exp < prev_exp - INTERVAL 1 MINUTE
           ELSE rec_point > prev_rp
         END), 0)
    INTO v_order
    FROM (SELECT t.*, LAG(rec_point) OVER w AS prev_rp, LAG(adj_rating) OVER w AS prev_adj,
                 LAG(cut) OVER w AS prev_cut, LAG(sale_price) OVER w AS prev_price,
                 LAG(IF(t.expires_at > NOW(), t.expires_at, NULL)) OVER w AS prev_exp,
                 IF(t.expires_at > NOW(), t.expires_at, NULL) AS live_exp, ROW_NUMBER() OVER w AS rn
            FROM t_rec t WHERE t.run = p WINDOW w AS (ORDER BY t.rnk)) x
   WHERE rn > 1;
  INSERT INTO t_result (area, name, expected, actual, memo)
  SELECT '맞춤 추천', CONCAT('우선순위 ', p, ': 규칙 7가지 위반 없음'), '위반 0건',
         CONCAT('위반 ', v_low + v_owned + v_gate + v_bonus + v_dup + v_order + (n > 20), '건'),
         CONCAT(n, '개',
                IFNULL((SELECT CONCAT(' · 1위 ', title, ' ', rec_point, '점') FROM t_rec
                         WHERE run = p ORDER BY rnk LIMIT 1), ''),
                IF(v_low + v_owned + v_gate + v_bonus + v_dup + v_order + (n > 20) = 0, '',
                   CONCAT(' · 50점 미만 ', v_low, ' · 보유 ', v_owned, ' · 기준 미달 ', v_gate,
                          ' · 가산점 ', v_bonus, ' · 중복 ', v_dup, ' · 순서 ', v_order, ' · 20개 초과 ', n > 20)));
END$$

-- NL2SQL 준비물(04)과 뷰·계정 권한 확인. 04를 안 돌렸으면 그렇다고만 적는다
CREATE PROCEDURE t_nl2sql()
BEGIN
  DECLARE v_ready, v_users, v_ok, u INT DEFAULT 0;
  DECLARE v_n1, v_leak INT DEFAULT 0;
  SELECT (SELECT COUNT(*) FROM information_schema.VIEWS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('my_owned_game', 'my_wishlist'))
       + (SELECT COUNT(*) FROM information_schema.ROUTINES
           WHERE ROUTINE_SCHEMA = DATABASE() AND ROUTINE_NAME = 'app_uid' AND ROUTINE_TYPE = 'FUNCTION')
    INTO v_ready;
  INSERT INTO t_result (area, name, expected, actual, memo)
  VALUES ('NL2SQL', '04로 만든 뷰 2개와 함수 1개가 있다', '3개', CONCAT(v_ready, '개'),
          IF(v_ready < 3, '04_nl2sql_setup.sql을 먼저 실행하세요', 'my_owned_game · my_wishlist · app_uid()'));

  IF v_ready = 3 THEN
    -- 계정 권한: 허용한 8개 객체에 SELECT만
    INSERT INTO t_result (area, name, expected, actual, memo)
    SELECT 'NL2SQL', 'nl2sql 계정은 허용한 8개에 SELECT만 있다', 'SELECT · 8개',
           CONCAT(IFNULL(GROUP_CONCAT(DISTINCT PRIVILEGE_TYPE ORDER BY PRIVILEGE_TYPE), '권한 없음'),
                  ' · ', COUNT(DISTINCT TABLE_NAME), '개'),
           GROUP_CONCAT(DISTINCT TABLE_NAME ORDER BY TABLE_NAME SEPARATOR ', ')
      FROM information_schema.TABLE_PRIVILEGES
     WHERE GRANTEE LIKE '''nl2sql''@%' AND TABLE_SCHEMA = DATABASE();

    INSERT INTO t_result (area, name, expected, actual, memo)
    SELECT 'NL2SQL', 'nl2sql 계정에 DB 전체 권한·금지 테이블 권한이 없다', '0건',
           CONCAT((SELECT COUNT(*) FROM information_schema.USER_PRIVILEGES
                    WHERE GRANTEE LIKE '''nl2sql''@%' AND PRIVILEGE_TYPE <> 'USAGE')
                + (SELECT COUNT(*) FROM information_schema.SCHEMA_PRIVILEGES
                    WHERE GRANTEE LIKE '''nl2sql''@%')
                + (SELECT COUNT(*) FROM information_schema.TABLE_PRIVILEGES
                    WHERE GRANTEE LIKE '''nl2sql''@%'
                      AND TABLE_NAME IN ('steam_user', 'owned_game', 'wishlist')), '건'),
           '금지: steam_user · owned_game · wishlist';

    -- 뷰: 사용자마다 자기 보유 게임과 위시리스트만 보인다
    SELECT COUNT(*) INTO v_users FROM steam_user;
    BEGIN
      DECLARE done INT DEFAULT 0;
      DECLARE cur CURSOR FOR SELECT user_id FROM steam_user ORDER BY user_id;
      DECLARE CONTINUE HANDLER FOR NOT FOUND SET done = 1;
      OPEN cur;
      users: LOOP
        FETCH cur INTO u;
        IF done THEN LEAVE users; END IF;
        SET @app_uid = u;
        IF (SELECT COUNT(*) FROM my_owned_game) = (SELECT COUNT(*) FROM owned_game WHERE user_id = u)
           AND (SELECT COUNT(*) FROM my_wishlist) = (SELECT COUNT(*) FROM wishlist WHERE user_id = u) THEN
          SET v_ok = v_ok + 1;
        END IF;
      END LOOP;
      CLOSE cur;
    END;
    SET @app_uid = 2;
    SET @t_u2 = (SELECT COUNT(*) FROM my_owned_game);
    SET @app_uid = 3;
    SET @t_u3 = (SELECT COUNT(*) FROM my_owned_game);
    INSERT INTO t_result (area, name, expected, actual, memo)
    VALUES ('NL2SQL', '뷰에는 사용자마다 자기 보유 게임·위시리스트만 보인다',
            CONCAT(v_users, '명 중 ', v_users, '명 일치'), CONCAT(v_users, '명 중 ', v_ok, '명 일치'),
            CONCAT('@app_uid = 2 → ', @t_u2, '개 · @app_uid = 3 → ', @t_u3, '개'));

    SET @app_uid = NULL;
    INSERT INTO t_result (area, name, expected, actual, memo)
    SELECT 'NL2SQL', '사용자 번호를 안 넣으면 아무것도 안 보인다', '0개', CONCAT(COUNT(*), '개'),
           '@app_uid = NULL (백엔드가 깜빡해도 남의 데이터가 안 나감)'
      FROM my_owned_game;

    -- 기준 SQL: 체험판 질문 11개의 정답 SQL. 더미 데이터에서 행 수가 체험판과 같아야 한다
    SET @app_uid = 1;
    INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
    SELECT 'NL2SQL', '기준 SQL (L1): 90% 이상 할인 중인 게임', 1, '4행', CONCAT(COUNT(*), '행'), '체험판 첫 행: Lucky Hex ₩1,650 90%'
      FROM (
        SELECT d.title, d.sale_price, d.discount_rate
        FROM discounted_game d
        WHERE d.country_code = 'KR'
          AND d.discount_rate >= 90
        ORDER BY d.discount_rate DESC
        LIMIT 20
           ) x;
    INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
    SELECT 'NL2SQL', '기준 SQL (L1): 만 원 이하로 살 수 있는 게임 몇 개야?', 1, '38', CONCAT((SELECT * FROM (
        SELECT COUNT(*) AS games
        FROM discounted_game d
        WHERE d.country_code = 'KR'
          AND d.sale_price <= 10000
           ) x), ''), '체험판 답: 38개';
    INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
    SELECT 'NL2SQL', '기준 SQL (L2): 내가 10시간 넘게 한 게임들의 개발사', 1, '5행', CONCAT(COUNT(*), '행'), '체험판 첫 행: Northwind Games 2개 178시간'
      FROM (
        SELECT c.company_name AS developer,
               COUNT(*) AS games,
               ROUND(SUM(o.playtime_minutes) / 60) AS hours
        FROM my_owned_game o
        JOIN game_company gc ON gc.steam_app_id = o.steam_app_id
                            AND gc.role = 'DEVELOPER'
        JOIN company c ON c.company_id = gc.company_id
        WHERE o.playtime_minutes >= 600
        GROUP BY c.company_name
        ORDER BY hours DESC
           ) x;
    INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
    SELECT 'NL2SQL', '기준 SQL (L2): 협동 태그가 붙은 할인 게임', 1, '13행', CONCAT(COUNT(*), '행'), '체험판 첫 행: Wildbloom Camp ₩830 85% 88%'
      FROM (
        SELECT d.title, d.sale_price, d.discount_rate, g.steam_review_score
        FROM discounted_game d
        JOIN game g ON g.itad_game_id = d.itad_game_id
        WHERE d.country_code = 'KR'
          AND EXISTS (SELECT 1 FROM game_tag gt
                       JOIN tag t ON t.tag_id = gt.tag_id
                      WHERE gt.steam_app_id = g.steam_app_id
                        AND t.tag_name = 'Co-op')
        ORDER BY d.discount_rate DESC
        LIMIT 20
           ) x;
    INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
    SELECT 'NL2SQL', '기준 SQL (L2): 위시리스트 중에 할인하는 거', 1, '6행', CONCAT(COUNT(*), '행'), '체험판 첫 행: Moonlit Oath ₩3,300 80%'
      FROM (
        SELECT g.title, d.sale_price, d.discount_rate
        FROM my_wishlist w
        JOIN game g ON g.steam_app_id = w.steam_app_id
        JOIN discounted_game d ON d.itad_game_id = g.itad_game_id
                             AND d.country_code = 'KR'
        ORDER BY d.discount_rate DESC
           ) x;
    INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
    SELECT 'NL2SQL', '기준 SQL (L3): 평가 좋은 협동 게임 중 역대 최저가인 거', 1, '3행', CONCAT(COUNT(*), '행'), '체험판 첫 행: 블랙 레인 작전 ₩13,750 75% 95%'
      FROM (
        SELECT d.title, d.sale_price, d.discount_rate, g.steam_review_score
        FROM discounted_game d
        JOIN game g ON g.itad_game_id = d.itad_game_id
        WHERE d.country_code = 'KR'
          AND d.sale_price <= d.store_low_price
          AND g.steam_review_score >= 80
          AND g.steam_review_count >= 500
          AND EXISTS (SELECT 1 FROM game_tag gt
                       JOIN tag t ON t.tag_id = gt.tag_id
                      WHERE gt.steam_app_id = g.steam_app_id
                        AND t.tag_name = 'Co-op')
        ORDER BY g.steam_review_score DESC
        LIMIT 20
           ) x;
    INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
    SELECT 'NL2SQL', '기준 SQL (L3): 친구랑 같이 할 만한 2만원 이하 게임', 1, '9행', CONCAT(COUNT(*), '행'), '체험판 첫 행: Wildbloom Camp ₩830 85% 88%'
      FROM (
        SELECT d.title, d.sale_price, d.discount_rate, g.steam_review_score
        FROM discounted_game d
        JOIN game g ON g.itad_game_id = d.itad_game_id
        WHERE d.country_code = 'KR'
          AND d.sale_price <= 20000
          AND EXISTS (SELECT 1 FROM game_tag gt
                       JOIN tag t ON t.tag_id = gt.tag_id
                      WHERE gt.steam_app_id = g.steam_app_id
                        AND t.tag_name = 'Co-op')
        ORDER BY d.discount_rate DESC
        LIMIT 20
           ) x;
    INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
    SELECT 'NL2SQL', '기준 SQL (L3): 요즘 하는 게임 보여줘', 1, '2행', CONCAT(COUNT(*), '행'), '체험판 첫 행: 콜드 하버 생존기 12시간 6시간'
      FROM (
        SELECT g.title,
               ROUND(o.playtime_minutes / 60) AS hours,
               ROUND(o.playtime_2weeks_minutes / 60) AS recent_hours
        FROM my_owned_game o
        JOIN game g ON g.steam_app_id = o.steam_app_id
        WHERE o.playtime_2weeks_minutes > 0
        ORDER BY o.playtime_2weeks_minutes DESC
        LIMIT 30
           ) x;
    INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
    SELECT 'NL2SQL', '기준 SQL (L2): 가장 많이 한 게임', 1, '5행', CONCAT(COUNT(*), '행'), '체험판 첫 행: Iron Crown: Dominion 148시간'
      FROM (
        SELECT g.title,
               ROUND(o.playtime_minutes / 60) AS hours
        FROM my_owned_game o
        JOIN game g ON g.steam_app_id = o.steam_app_id
        ORDER BY o.playtime_minutes DESC
        LIMIT 5
           ) x;
    INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
    SELECT 'NL2SQL', '기준 SQL (L3): 곧 끝나는 전략 게임', 1, '3행', CONCAT(COUNT(*), '행'), '체험판 첫 행: Saltmarsh Settlers ₩26,400 60% 87% 12시간'
      FROM (
        SELECT d.title, d.sale_price, d.discount_rate, g.steam_review_score, d.expires_at
        FROM discounted_game d
        JOIN game g ON g.itad_game_id = d.itad_game_id
        WHERE d.country_code = 'KR'
          AND EXISTS (SELECT 1 FROM game_tag gt
                       JOIN tag t ON t.tag_id = gt.tag_id
                      WHERE gt.steam_app_id = g.steam_app_id
                        AND t.tag_name = 'Strategy')
          AND d.expires_at <= NOW() + INTERVAL 3 DAY
        ORDER BY d.expires_at
        LIMIT 20
           ) x;
    INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
    SELECT 'NL2SQL', '기준 SQL (L2): 내가 안 가진 전략 게임 중 싼 거', 1, '14행', CONCAT(COUNT(*), '행'), '체험판 첫 행: Tidecaller Empires ₩4,400 60% 88%'
      FROM (
        SELECT d.title, d.sale_price, d.discount_rate, g.steam_review_score
        FROM discounted_game d
        JOIN game g ON g.itad_game_id = d.itad_game_id
        WHERE d.country_code = 'KR'
          AND EXISTS (SELECT 1 FROM game_tag gt
                       JOIN tag t ON t.tag_id = gt.tag_id
                      WHERE gt.steam_app_id = g.steam_app_id
                        AND t.tag_name = 'Strategy')
          AND NOT EXISTS (SELECT 1 FROM my_owned_game mo
                           WHERE mo.steam_app_id = g.steam_app_id)
        ORDER BY d.sale_price
        LIMIT 20
           ) x;

    -- 변수 조작: SQL 안에서 @app_uid를 바꾸면 DB 권한만으로는 못 막는다
    SELECT COUNT(*) INTO v_n1 FROM owned_game WHERE user_id = 1;
    SET @app_uid = 2;
    SELECT COUNT(*) INTO v_leak FROM (SELECT @app_uid := 1) x, my_owned_game;
    SET @app_uid = NULL;
    INSERT INTO t_result (area, name, expected, actual, memo)
    VALUES ('NL2SQL', 'SQL 안의 @app_uid := 1 은 DB만으로는 못 막는다 (알려진 한계)',
            CONCAT('사용자 1의 ', v_n1, '개가 보임'), CONCAT('사용자 1의 ', v_leak, '개가 보임'),
            '그래서 LLM SQL은 실행 전 코드 검사에서 @가 있으면 거부한다');
  END IF;
END$$

DELIMITER ;

-- =====================================================================
-- 1. 적재
-- =====================================================================
INSERT INTO t_result (area, name, expected, actual)
SELECT '적재', '테이블 9개가 있다', '9개', CONCAT(COUNT(*), '개')
  FROM information_schema.TABLES
 WHERE TABLE_SCHEMA = DATABASE()
   AND TABLE_NAME IN ('steam_user', 'game', 'owned_game', 'wishlist', 'discounted_game',
                      'company', 'game_company', 'tag', 'game_tag');

INSERT INTO t_result (area, name, expected, actual, memo)
SELECT '적재', '필요한 테이블에 데이터가 있다', '빈 테이블 없음',
       COALESCE(NULLIF(CONCAT_WS(', ',
         IF(EXISTS (SELECT 1 FROM steam_user), NULL, 'steam_user'),
         IF(EXISTS (SELECT 1 FROM game), NULL, 'game'),
         IF(EXISTS (SELECT 1 FROM owned_game), NULL, 'owned_game'),
         IF(EXISTS (SELECT 1 FROM discounted_game), NULL, 'discounted_game'),
         IF(EXISTS (SELECT 1 FROM tag), NULL, 'tag'),
         IF(EXISTS (SELECT 1 FROM game_tag), NULL, 'game_tag'),
         IF(EXISTS (SELECT 1 FROM company), NULL, 'company'),
         IF(EXISTS (SELECT 1 FROM game_company), NULL, 'game_company')), ''), '빈 테이블 없음'),
       IF(@dummy, '데이터: 더미', '데이터: 더미 아님 (수집기 등)');

INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
SELECT '적재', '테이블별 행 수', 1, '5 · 91 · 50 · 617 · 20 · 176 · 49 · 21 · 89',
       CONCAT_WS(' · ', (SELECT COUNT(*) FROM steam_user), (SELECT COUNT(*) FROM game),
                 (SELECT COUNT(*) FROM tag), (SELECT COUNT(*) FROM game_tag), (SELECT COUNT(*) FROM company),
                 (SELECT COUNT(*) FROM game_company), (SELECT COUNT(*) FROM owned_game),
                 (SELECT COUNT(*) FROM wishlist), (SELECT COUNT(*) FROM discounted_game)),
       '사용자 · 게임 · 태그 · 게임_태그 · 회사 · 게임_회사 · 보유 · 위시 · 할인';

INSERT INTO t_result (area, name, expected, actual, memo)
SELECT '적재', '할인율이 정가·할인가와 맞다 (±1%p)', '어긋난 행 0개', CONCAT('어긋난 행 ', COUNT(*), '개'),
       CONCAT('할인 ', (SELECT COUNT(*) FROM discounted_game), '행 확인')
  FROM discounted_game
 WHERE regular_price > 0
   AND ABS(ROUND((1 - sale_price / regular_price) * 100) - discount_rate) > 1;

INSERT INTO t_result (area, name, expected, actual, memo)
SELECT '적재', '게임 정보(태그·회사·리뷰)가 있으면 받아 온 시각도 있다', '어긋난 게임 0개',
       CONCAT('어긋난 게임 ', COUNT(*), '개'),
       CONCAT('정보 받은 게임 ', (SELECT COUNT(*) FROM game WHERE itad_checked_at IS NOT NULL),
              '개 · 대기 중 ', (SELECT COUNT(*) FROM game WHERE itad_checked_at IS NULL), '개')
  FROM game g
 WHERE g.itad_checked_at IS NULL
   AND (g.steam_review_score IS NOT NULL
        OR EXISTS (SELECT 1 FROM game_tag gt WHERE gt.steam_app_id = g.steam_app_id)
        OR EXISTS (SELECT 1 FROM game_company gc WHERE gc.steam_app_id = g.steam_app_id));

-- =====================================================================
-- 2. 맞춤 추천 (03_recommend.sql)
-- =====================================================================
CALL t_run_rec('MATCH', 'MATCH');
CALL t_run_rec('RATING', 'RATING');
CALL t_run_rec('DISCOUNT', 'DISCOUNT');
CALL t_run_rec('PRICE', 'PRICE');
CALL t_run_rec('ENDING', 'ENDING');
CALL t_run_rec('MATCH', 'MATCH2');  -- 같은 날 한 번 더

CALL t_check_rec('MATCH');
CALL t_check_rec('RATING');
CALL t_check_rec('DISCOUNT');
CALL t_check_rec('PRICE');
CALL t_check_rec('ENDING');

INSERT INTO t_result (area, name, soft, expected, actual, memo)
SELECT '맞춤 추천', '추천이 1개 이상 나온다 (MATCH)', 1, '1개 이상', IF(COUNT(*) > 0, '1개 이상', '0개'),
       CONCAT('사용자 ', @uid, ' · ', @cc, ' · ', COUNT(*), '개')
  FROM t_rec WHERE run = 'MATCH';

-- (임시 테이블은 한 쿼리에서 두 번 못 읽으므로 값을 변수에 먼저 담는다)
SET @t_titles := (SELECT COUNT(DISTINCT title) FROM t_rec WHERE run <> 'MATCH2');
INSERT INTO t_result (area, name, expected, actual, memo)
SELECT '맞춤 추천', '우선순위가 바뀌어도 같은 게임의 매칭 포인트는 같다', '다른 게임 0개',
       CONCAT('다른 게임 ', COUNT(*), '개'), CONCAT('5가지 결과에 나온 게임 ', @t_titles, '개 비교')
  FROM (SELECT title FROM t_rec WHERE run <> 'MATCH2'
         GROUP BY title HAVING MIN(match_point) <> MAX(match_point)) x;

INSERT INTO t_result (area, name, expected, actual, memo)
SELECT '맞춤 추천', '매칭 포인트 = 태그 점수(0~80) + 회사 점수(0·10·20)', '어긋난 행 0개',
       CONCAT('어긋난 행 ', COALESCE(SUM(match_point <> tag_pt + company_pt
                                       OR tag_pt NOT BETWEEN 0 AND 80
                                       OR company_pt NOT IN (0, 10, 20)), 0), '개'),
       CONCAT(COUNT(*), '행 확인')
  FROM t_rec WHERE run <> 'MATCH2';

SET @t_seq1 := (SELECT GROUP_CONCAT(title ORDER BY rnk SEPARATOR '|') FROM t_rec WHERE run = 'MATCH');
SET @t_seq2 := (SELECT GROUP_CONCAT(title ORDER BY rnk SEPARATOR '|') FROM t_rec WHERE run = 'MATCH2');
INSERT INTO t_result (area, name, expected, actual, memo)
VALUES ('맞춤 추천', '같은 날 다시 실행하면 같은 순서', '같음', IF(@t_seq1 <=> @t_seq2, '같음', '다름'),
        '점수가 같은 게임끼리는 CRC32(사용자-게임-날짜)로 섞으므로 날이 바뀌면 달라진다');

INSERT INTO t_result (area, name, expected, actual, memo)
SELECT '맞춤 추천', '점수가 있으면 이유 값도 있다 (태그 점수 → 겹치는 태그, 회사 점수 → 회사)', '빠진 이유 0개',
       CONCAT('빠진 이유 ', COALESCE(SUM((tag_pt > 0 AND matched_tags IS NULL)
                                       OR (company_pt > 0 AND fav_company IS NULL)), 0), '개'),
       CONCAT(COUNT(*), '행 확인')
  FROM t_rec WHERE run <> 'MATCH2';

INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
SELECT '맞춤 추천', '사용자 1 추천 개수 (MATCH·RATING·DISCOUNT·PRICE·ENDING)', 1, '10 · 10 · 10 · 10 · 10',
       CONCAT_WS(' · ', SUM(run = 'MATCH'), SUM(run = 'RATING'), SUM(run = 'DISCOUNT'),
                 SUM(run = 'PRICE'), SUM(run = 'ENDING')),
       '50점 이상인 후보가 10개라서 20개를 다 채우지 않음'
  FROM t_rec;

SET @t_top = NULL, @t_top_memo = NULL;
SELECT CONCAT(title, ' ', match_point, '점 · 이유 ',
              (matched_tags IS NOT NULL) + (similar_owned IS NOT NULL) + (fav_company IS NOT NULL), '가지 있음'),
       CONCAT_WS(' / ', matched_tags, similar_owned, fav_company)
  INTO @t_top, @t_top_memo
  FROM t_rec WHERE run = 'MATCH' ORDER BY rnk LIMIT 1;
INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
VALUES ('맞춤 추천', '사용자 1의 1위와 추천 이유 (MATCH)', 1, 'Frostline Dominion 100점 · 이유 3가지 있음',
        @t_top, @t_top_memo);

-- 검증 기준 미달: 리뷰 180개인 Northwatch Tactics는 기준(500개)을 낮추면 나타난다
SET @min_reviews = 100;
CALL t_run_rec('MATCH', 'LOW_GATE');
SET @min_reviews = 500;
SET @t_nw500 := EXISTS (SELECT 1 FROM t_rec WHERE run = 'MATCH' AND title = 'Northwatch Tactics');
SET @t_nw100 := EXISTS (SELECT 1 FROM t_rec WHERE run = 'LOW_GATE' AND title = 'Northwatch Tactics');
INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
SELECT '맞춤 추천', '검증 기준 미달 게임은 취향에 맞아도 빠진다 (Northwatch Tactics)', 1,
       '리뷰 500개 기준: 없음 · 100개 기준: 있음',
       CONCAT('리뷰 500개 기준: ', IF(@t_nw500, '있음', '없음'), ' · 100개 기준: ', IF(@t_nw100, '있음', '없음')),
       (SELECT CONCAT('긍정 ', review, '% · 리뷰 ', reviews, '개 · 매칭 ', match_point, '점')
          FROM t_rec WHERE run = 'LOW_GATE' AND title = 'Northwatch Tactics');

-- 비공개 프로필(보유·위시 없음) 사용자
SET @uid_saved = @uid, @uid = 3;
CALL t_run_rec('MATCH', 'PRIVATE');
SET @uid = @uid_saved;
INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
SELECT '맞춤 추천', '비공개 프로필 사용자 3은 오류 없이 0개', 1, '0개', CONCAT(COUNT(*), '개'),
       '취향을 알 수 없음 → 화면은 평가 좋은 할인 목록으로 대신함'
  FROM t_rec WHERE run = 'PRIVATE';

INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
SELECT '맞춤 추천', 'taste_tags는 내 취향 태그 수 (사용자 1)', 1, '5', MAX(taste_tags), '0이면 취향을 아직 알 수 없음'
  FROM t_rec WHERE run = 'MATCH';

-- 다른 쪽 보기(@page): 최소 매칭을 0으로 낮춰 후보를 20개보다 많게 만든 뒤 쪽마다 나눠 본다
SET @min_match = 0;
SET @page = 1; CALL t_run_rec('MATCH', 'PAGE1');
SET @page = 2; CALL t_run_rec('MATCH', 'PAGE2');
SET @page = 3; CALL t_run_rec('MATCH', 'PAGE3');
SET @page = 4; CALL t_run_rec('MATCH', 'PAGE4');
SET @min_match = 50, @page = NULL;
SET @t_pages := (SELECT CONCAT(SUM(run = 'PAGE1'), '·', SUM(run = 'PAGE2'), '·', SUM(run = 'PAGE3'))
                   FROM t_rec WHERE run IN ('PAGE1', 'PAGE2', 'PAGE3'));
INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
SELECT '맞춤 추천', '다른 쪽 보기: 후보 56개를 20·20·16개로 나누고 서로 겹치지 않는다', 1,
       '20·20·16 · 겹침 0 · 후보 56', CONCAT(@t_pages, ' · 겹침 ', COUNT(*) - COUNT(DISTINCT app_id), ' · 후보 ', MAX(rec_total)),
       '최소 매칭 0으로 낮춰서 본 사용자 1'
  FROM t_rec WHERE run IN ('PAGE1', 'PAGE2', 'PAGE3');
SET @t_p1 := (SELECT GROUP_CONCAT(app_id ORDER BY rnk) FROM t_rec WHERE run = 'PAGE1');
SET @t_p4 := (SELECT GROUP_CONCAT(app_id ORDER BY rnk) FROM t_rec WHERE run = 'PAGE4');
INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
SELECT '맞춤 추천', '다른 쪽 보기: 마지막 쪽을 넘으면(4쪽) 1쪽부터 다시', 1, '1쪽과 같음 · 준 쪽 1',
       CONCAT(IF(@t_p1 <=> @t_p4, '1쪽과 같음', '다름'), ' · 준 쪽 ', MAX(rec_page)), NULL
  FROM t_rec WHERE run = 'PAGE4';

-- 게임 하나만 보기(@app): 게임 상세의 매칭 포인트. 맞춤 추천과 같은 계산이고, 후보 조건과 최소 매칭을 거치지 않는다
SET @app = 9000110;  -- Frostline Dominion: 사용자 1의 추천 1위
CALL t_run_rec('MATCH', 'APP_REC');
SET @app = 9000010;  -- Iron Crown: Dominion: 사용자 1이 가진 게임
CALL t_run_rec('MATCH', 'APP_OWNED');
SET @app = 9000090;  -- Northwatch Tactics: 검증 기준 미달 (리뷰 180개)
CALL t_run_rec('MATCH', 'APP_GATE');
SET @app = 1;        -- game 테이블에 없는 번호
CALL t_run_rec('MATCH', 'APP_NONE');
SET @uid_saved = @uid, @uid = 3, @app = 9000110;  -- 취향을 알 수 없는 사용자 3
CALL t_run_rec('MATCH', 'APP_PRIVATE');
SET @uid = @uid_saved, @app = NULL;

SET @t_rec_row := (SELECT CONCAT_WS('|', rec_point, match_point, discount_bonus, tag_pt, company_pt,
                                    matched_tags, similar_owned, recent_owned, fav_company)
                     FROM t_rec WHERE run = 'MATCH' AND app_id = 9000110);
INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
SELECT '게임 하나 매칭', '추천에 나온 게임은 점수와 이유가 맞춤 추천과 같다 (Frostline Dominion)', 1,
       '1개 · 맞춤 추천과 같음',
       CONCAT(COUNT(*), '개 · ',
              IF(MAX(CONCAT_WS('|', rec_point, match_point, discount_bonus, tag_pt, company_pt,
                               matched_tags, similar_owned, recent_owned, fav_company)) <=> @t_rec_row,
                 '맞춤 추천과 같음', '다름')),
       CONCAT(MAX(rec_point), '점 (매칭 ', MAX(match_point), ' + 가산점 ', MAX(discount_bonus), ')')
  FROM t_rec WHERE run = 'APP_REC';

INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
SELECT '게임 하나 매칭', '가진 게임도 점수를 주고, 이유에 자기 자신은 없다 (Iron Crown: Dominion)', 1,
       '1개 · 자기 자신 없음',
       CONCAT(COUNT(*), '개 · ',
              IF(SUM(similar_owned LIKE 'Iron Crown: Dominion ·%' OR recent_owned LIKE 'Iron Crown: Dominion ·%') > 0,
                 '자기 자신 있음', '자기 자신 없음')),
       CONCAT(MAX(match_point), '점 · 비슷한 내 게임: ', COALESCE(MAX(similar_owned), '없음'))
  FROM t_rec WHERE run = 'APP_OWNED';

INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
SELECT '게임 하나 매칭', '검증 기준 미달 게임도 점수를 준다 (Northwatch Tactics)', 1, '1개', CONCAT(COUNT(*), '개'),
       CONCAT('긍정 ', MAX(review), '% · 리뷰 ', MAX(reviews), '개 · 매칭 ', MAX(match_point), '점')
  FROM t_rec WHERE run = 'APP_GATE';

INSERT INTO t_result (area, name, expected, actual, memo)
SELECT '게임 하나 매칭', 'game 테이블에 없는 게임은 0개', '0개', CONCAT(COUNT(*), '개'), '서버는 매칭 포인트를 null로 줌'
  FROM t_rec WHERE run = 'APP_NONE';

INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
SELECT '게임 하나 매칭', '취향을 알 수 없는 사용자 3: 1개 · 취향 태그 0개', 1, '1개 · 취향 태그 0개',
       CONCAT(COUNT(*), '개 · 취향 태그 ', COALESCE(MAX(taste_tags), 0), '개'),
       CONCAT('매칭 ', MAX(match_point), '점 → 서버는 "아직 취향을 몰라요"로 보여 줌')
  FROM t_rec WHERE run = 'APP_PRIVATE';

-- =====================================================================
-- 3. 할인 목록 · 4. 상세와 위시리스트 (화면 쿼리)
-- =====================================================================
INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
SELECT '할인 목록', '필터: Strategy · 2만 원 이하 · 50% 이상 · 가진 게임 빼기', 1, '8개', CONCAT(COUNT(*), '개'),
       SUBSTRING_INDEX(GROUP_CONCAT(CONCAT(title, ' ', ROUND(sale_price), '원 ', discount_rate, '%')
                                    ORDER BY discount_rate DESC, sale_price SEPARATOR ', '), ', ', 3)
  FROM (SELECT d.title, d.sale_price, d.discount_rate
          FROM discounted_game d
          JOIN game g ON g.itad_game_id = d.itad_game_id
         WHERE d.country_code = @cc
           AND NOT EXISTS (SELECT 1 FROM owned_game o WHERE o.user_id = @uid AND o.steam_app_id = g.steam_app_id)
           AND EXISTS (SELECT 1 FROM game_tag gt JOIN tag t ON t.tag_id = gt.tag_id
                        WHERE gt.steam_app_id = g.steam_app_id AND t.tag_name = 'Strategy')
           AND d.sale_price <= 20000 AND d.discount_rate >= 50) x;

INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
SELECT '할인 목록', '게임 정보가 없는 할인도 목록에 나온다 (LEFT JOIN)', 1, '8개', CONCAT(SUM(g.steam_app_id IS NULL), '개'),
       CONCAT('전체 ', COUNT(*), '개 중 게임 정보 없는 할인 (DLC·번들 등)')
  FROM discounted_game d
  LEFT JOIN game g ON g.itad_game_id = d.itad_game_id
 WHERE d.country_code = @cc
   AND (g.steam_app_id IS NULL
        OR NOT EXISTS (SELECT 1 FROM owned_game o WHERE o.user_id = @uid AND o.steam_app_id = g.steam_app_id));

INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
SELECT '할인 목록', '같은 게임이 나라마다 한 행씩 (기본키 = 나라 + ITAD 번호)', 1,
       'Driftwood Isles: KR 11060.00 KRW / US 11.54 USD',
       (SELECT CONCAT(title, ': ', GROUP_CONCAT(CONCAT(country_code, ' ', sale_price, ' ', currency)
                                               ORDER BY country_code SEPARATOR ' / '))
          FROM discounted_game
         GROUP BY itad_game_id, title HAVING COUNT(*) = 2
         ORDER BY title LIMIT 1),
       CONCAT('두 나라에 다 있는 게임 ',
              (SELECT COUNT(*) FROM (SELECT itad_game_id FROM discounted_game
                                      GROUP BY itad_game_id HAVING COUNT(*) > 1) y), '개');

SET @t_app := (SELECT MIN(steam_app_id) FROM game WHERE title = 'Ember Kingdoms');
INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
SELECT '상세·위시', '게임 상세: Ember Kingdoms', 1,
       '12500원 · 75% · 역대 최저가 · 긍정 94% · 리뷰 21400개',
       (SELECT CONCAT(ROUND(d.sale_price), '원 · ', d.discount_rate, '% · ',
                      IF(d.sale_price <= d.store_low_price, '역대 최저가', '최저가 아님'),
                      ' · 긍정 ', g.steam_review_score, '% · 리뷰 ', g.steam_review_count, '개')
          FROM game g
          LEFT JOIN discounted_game d ON d.itad_game_id = g.itad_game_id AND d.country_code = @cc
         WHERE g.steam_app_id = @t_app),
       CONCAT_WS(' / ',
         (SELECT GROUP_CONCAT(t.tag_name ORDER BY t.tag_name SEPARATOR ', ')
            FROM game_tag gt JOIN tag t ON t.tag_id = gt.tag_id WHERE gt.steam_app_id = @t_app),
         (SELECT GROUP_CONCAT(CONCAT(c.company_name, ' ', LOWER(gc.role)) ORDER BY gc.role SEPARATOR ', ')
            FROM game_company gc JOIN company c ON c.company_id = gc.company_id WHERE gc.steam_app_id = @t_app));

INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
SELECT '상세·위시', '사용자 1 위시리스트와 할인', 1, '7개 · 할인 없음: Tram City Builder',
       CONCAT(COUNT(*), '개 · 할인 없음: ', IFNULL(GROUP_CONCAT(IF(d.sale_price IS NULL, g.title, NULL)), '없음')),
       CONCAT('할인 중 ', COUNT(d.sale_price), '개 (할인율 높은 순 정렬)')
  FROM wishlist w
  JOIN game g ON g.steam_app_id = w.steam_app_id
  LEFT JOIN discounted_game d ON d.itad_game_id = g.itad_game_id AND d.country_code = @cc
 WHERE w.user_id = @uid;

-- =====================================================================
-- 5. 동기화와 갱신
-- =====================================================================
INSERT INTO t_result (area, name, only_dummy, expected, actual, memo)
SELECT '동기화', '게임 정보 채우기 대기열 (많이 한 순서)', 1, 'Pocket Galaxy, 작은 등대지기',
       GROUP_CONCAT(title ORDER BY max_play DESC SEPARATOR ', '),
       'ITAD 번호가 없는 게임(Copper Bell)은 대기열에 넣지 않음'
  FROM (SELECT g.title, MAX(o.playtime_minutes) AS max_play
          FROM game g
          JOIN owned_game o ON o.steam_app_id = g.steam_app_id
         WHERE g.itad_checked_at IS NULL AND g.itad_game_id IS NOT NULL
         GROUP BY g.steam_app_id, g.title
         ORDER BY max_play DESC
         LIMIT 50) q;

-- 보유 목록 통째로 교체 (트랜잭션 안에서 바꾸고 ROLLBACK). 결과는 ROLLBACK 뒤에 기록한다
SET @before := (SELECT COUNT(*) FROM owned_game WHERE user_id = @uid);
START TRANSACTION;
DELETE FROM owned_game WHERE user_id = @uid;
INSERT INTO owned_game (user_id, steam_app_id, playtime_minutes, playtime_2weeks_minutes, last_played_at)
SELECT @uid, steam_app_id, 600, 60, NOW() FROM game ORDER BY steam_app_id LIMIT 2;
UPDATE steam_user SET last_library_synced_at = NOW() WHERE user_id = @uid;
SET @mid := (SELECT COUNT(*) FROM owned_game WHERE user_id = @uid);
ROLLBACK;
SET @after := (SELECT COUNT(*) FROM owned_game WHERE user_id = @uid);
INSERT INTO t_result (area, name, expected, actual, memo)
VALUES ('동기화', '보유 목록 통째로 교체 후 ROLLBACK', CONCAT('교체 후 2개 · 되돌린 뒤 ', @before, '개'),
        CONCAT('교체 후 ', @mid, '개 · 되돌린 뒤 ', @after, '개'), CONCAT('사용자 ', @uid));

-- 할인 갱신: 이번에 다시 받은 할인만 남기고 끝난 할인 지우기 (할인율 50% 이상을 다시 받은 것으로 가정)
SET @kr_all := (SELECT COUNT(*) FROM discounted_game WHERE country_code = @cc);
SET @kr_keep := (SELECT COUNT(*) FROM discounted_game WHERE country_code = @cc AND discount_rate >= 50);
SET @others := (SELECT COUNT(*) FROM discounted_game WHERE country_code <> @cc);
START TRANSACTION;
SET @run_start := GREATEST(NOW(), (SELECT MAX(fetched_at) FROM discounted_game)) + INTERVAL 1 SECOND;
UPDATE discounted_game SET fetched_at = @run_start WHERE country_code = @cc AND discount_rate >= 50;
DELETE FROM discounted_game WHERE country_code = @cc AND fetched_at < @run_start;
SET @kr_left := (SELECT COUNT(*) FROM discounted_game WHERE country_code = @cc);
SET @others_left := (SELECT COUNT(*) FROM discounted_game WHERE country_code <> @cc);
ROLLBACK;
SET @kr_back := (SELECT COUNT(*) FROM discounted_game WHERE country_code = @cc);
INSERT INTO t_result (area, name, expected, actual, memo)
VALUES ('동기화', '다시 받은 할인만 남기고 끝난 할인 지우기 후 ROLLBACK',
        CONCAT(@cc, ' ', @kr_keep, '개 남음 · 다른 나라 ', @others, '개 그대로 · 되돌린 뒤 ', @kr_all, '개'),
        CONCAT(@cc, ' ', @kr_left, '개 남음 · 다른 나라 ', @others_left, '개 그대로 · 되돌린 뒤 ', @kr_back, '개'),
        'DELETE ... WHERE fetched_at < 이번 갱신 시작 시각');

-- 다시 불러오기 5분 제한
START TRANSACTION;
UPDATE steam_user SET last_library_synced_at = NOW() - INTERVAL 2 MINUTE WHERE user_id = @uid;
SET @blocked2 := (SELECT last_library_synced_at > NOW() - INTERVAL 5 MINUTE FROM steam_user WHERE user_id = @uid);
UPDATE steam_user SET last_library_synced_at = NOW() - INTERVAL 6 MINUTE WHERE user_id = @uid;
SET @blocked6 := (SELECT last_library_synced_at > NOW() - INTERVAL 5 MINUTE FROM steam_user WHERE user_id = @uid);
ROLLBACK;
INSERT INTO t_result (area, name, expected, actual, memo)
VALUES ('동기화', '다시 불러오기는 5분에 한 번', '2분 전 동기화: 막음 · 6분 전: 허용',
        CONCAT('2분 전 동기화: ', IF(@blocked2, '막음', '허용'), ' · 6분 전: ', IF(@blocked6, '막음', '허용')),
        'last_library_synced_at > NOW() - INTERVAL 5 MINUTE 이면 막음 (NULL이면 허용)');

-- =====================================================================
-- 6. 제약 조건 (오류가 나야 정상)
-- =====================================================================
SET @some_app := (SELECT MIN(steam_app_id) FROM game);
SET @owned_app := (SELECT MIN(steam_app_id) FROM owned_game);
SET @some_company := (SELECT MIN(company_id) FROM company);
SET @some_tag := (SELECT tag_name FROM tag ORDER BY tag_id LIMIT 1);

CALL t_expect_error('없는 게임을 보유 (외래키)',
  CONCAT('INSERT INTO owned_game (user_id, steam_app_id) VALUES (', @uid, ', 4294967295)'), 1452);
CALL t_expect_error('누가 가진 게임을 지움 (RESTRICT)',
  CONCAT('DELETE FROM game WHERE steam_app_id = ', @owned_app), 1451);
CALL t_expect_error('없는 태그를 게임에 붙임 (외래키)',
  CONCAT('INSERT INTO game_tag (steam_app_id, tag_id) VALUES (', @some_app, ', 4294967295)'), 1452);
CALL t_expect_error('할인가가 정가보다 비쌈 (CHECK)',
  "INSERT INTO discounted_game VALUES ('KR', '0190ffff-0000-7000-8000-000000000001', 'x', 'game', 1000, 2000, 10, NULL, 'KRW', NULL, NULL, 'https://example.com/x', NOW())", 3819);
CALL t_expect_error('나라 코드가 소문자 (CHECK)',
  "INSERT INTO discounted_game VALUES ('kr', '0190ffff-0000-7000-8000-000000000001', 'x', 'game', 2000, 1000, 50, NULL, 'KRW', NULL, NULL, 'https://example.com/x', NOW())", 3819);
CALL t_expect_error('같은 나라·같은 ITAD 번호 두 번 (기본키)',
  'INSERT INTO discounted_game SELECT * FROM discounted_game LIMIT 1', 1062);
-- 사용자 표의 닉네임과 프로필 주소는 꼭 있어야 하는 칸이라, 다른 오류를 보는 테스트에서도 채워 넣는다.
-- 비워 두면 그 칸 오류(1364)가 먼저 나서 보려던 오류를 못 본다
CALL t_expect_error('SteamID가 17자리 숫자가 아님 (CHECK)',
  "INSERT INTO steam_user (steam_id, nickname, profile_url) VALUES ('123', 'x', 'https://steamcommunity.com/profiles/123/')", 3819);
-- 1364는 엄격 모드(STRICT_TRANS_TABLES, MySQL 8.0 기본값)일 때 나는 오류다. 엄격 모드가 아니면 빈 글자로 들어가 버린다
CALL t_expect_error('닉네임 없이 사용자를 넣음 (NOT NULL, 기본값 없음)',
  "INSERT INTO steam_user (steam_id, profile_url) VALUES ('76561198999999999', 'https://steamcommunity.com/profiles/76561198999999999/')", 1364);
CALL t_expect_error('회사 역할이 DEVELOPER·PUBLISHER가 아님 (CHECK)',
  CONCAT('INSERT INTO game_company VALUES (', @some_app, ', ', @some_company, ", 'OWNER')"), 3819);
CALL t_expect_error('같은 태그 이름 두 번 (UNIQUE)',
  CONCAT('INSERT INTO tag (tag_name) VALUES (', QUOTE(@some_tag), ')'), 1062);
CALL t_expect_error('리뷰 점수 100 초과 (CHECK)',
  CONCAT('UPDATE game SET steam_review_score = 101 WHERE steam_app_id = ', @some_app), 3819);

START TRANSACTION;
DELETE FROM steam_user WHERE user_id = @uid;
SET @o := (SELECT COUNT(*) FROM owned_game WHERE user_id = @uid),
    @w := (SELECT COUNT(*) FROM wishlist WHERE user_id = @uid);
ROLLBACK;
INSERT INTO t_result (area, name, expected, actual, memo)
VALUES ('제약', '사용자를 지우면 보유·위시도 함께 지워짐 (CASCADE) 후 ROLLBACK', '보유 0개 · 위시 0개',
        CONCAT('보유 ', @o, '개 · 위시 ', @w, '개'),
        CONCAT('되돌린 뒤 보유 ', (SELECT COUNT(*) FROM owned_game WHERE user_id = @uid), '개'));

-- =====================================================================
-- 7. NL2SQL (04_nl2sql_setup.sql을 먼저 실행해야 함)
-- =====================================================================
CALL t_nl2sql();

-- =====================================================================
-- 결과
-- =====================================================================
SELECT no AS `번호`, area AS `영역`, name AS `테스트`,
       LEFT(expected, 70) AS `기대`,
       LEFT(IF(only_dummy = 1 AND @dummy = 0, '-', actual), 70) AS `결과`,
       CASE WHEN only_dummy = 1 AND @dummy = 0 THEN 'SKIP'
            WHEN expected = actual THEN 'PASS'
            WHEN soft = 1 THEN 'WARN'
            ELSE 'FAIL' END AS `판정`,
       LEFT(memo, 90) AS `참고`
  FROM t_result
 ORDER BY no;

SELECT IF(@dummy, '더미 데이터', '더미가 아닌 데이터') AS `데이터`,
       CONCAT('사용자 ', @uid, ' · ', @cc) AS `추천 테스트 대상`,
       SUM(v = 'PASS') AS `PASS`, SUM(v = 'FAIL') AS `FAIL`, SUM(v = 'WARN') AS `WARN`, SUM(v = 'SKIP') AS `SKIP`,
       COUNT(*) AS `전체`
  FROM (SELECT CASE WHEN only_dummy = 1 AND @dummy = 0 THEN 'SKIP'
                    WHEN expected = actual THEN 'PASS'
                    WHEN soft = 1 THEN 'WARN' ELSE 'FAIL' END AS v
          FROM t_result) r;

DROP PROCEDURE IF EXISTS t_expect_error;
DROP PROCEDURE IF EXISTS t_run_rec;
DROP PROCEDURE IF EXISTS t_check_rec;
DROP PROCEDURE IF EXISTS t_nl2sql;
SET @priority = NULL, @app_uid = NULL;
