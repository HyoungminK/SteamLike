-- =====================================================================
-- 스팀조아 NL2SQL 계정 확인 (MySQL 8.0) · 06_nl2sql_account_check.sql
-- root가 아니라 nl2sql 계정으로 접속해서 실행한다. 오류가 나는 것이 정상인 줄이 있으므로 끝까지 실행되게 한다.
--
--   명령줄:    mysql -u nl2sql -p --force -t --default-character-set=utf8mb4 steamjoa < 06_nl2sql_account_check.sql
--              (비밀번호는 04를 실행할 때 나온 generated password)
--   Workbench: nl2sql 계정으로 새 연결을 만들고 이 파일을 열어, '오류가 나도 계속 실행' 버튼을 켠 뒤 전체 실행
--
-- 기대 결과
--   1~3   표가 나온다 (읽기 허용)
--   4~8   ERROR 1142 (권한 없음: 다른 사람 데이터, 쓰기, 테이블 만들기)
--   9     ERROR 3024 (0.2초 넘는 쿼리는 끊김)
--   10    표가 나온다: SQL 안에서 @app_uid를 바꾸면 사용자 1의 데이터가 보인다
--         → DB 권한만으로는 못 막으므로, 백엔드가 LLM SQL을 실행하기 전에 @가 있으면 거부해야 한다
-- =====================================================================
SET NAMES utf8mb4;

SELECT '1) 허용: 할인 게임 수 (discounted_game)' AS `확인`, COUNT(*) AS `값` FROM discounted_game;

SET @app_uid = 1;
SELECT '2) 허용: 사용자 1의 보유 게임 수 (my_owned_game 뷰)' AS `확인`, COUNT(*) AS `값` FROM my_owned_game;

SET @app_uid = NULL;
SELECT '3) 사용자 번호를 안 넣으면 뷰가 비어 있다' AS `확인`, COUNT(*) AS `값` FROM my_owned_game;

SELECT '4) 금지: 다른 사람 보유 게임 (owned_game) → ERROR 1142' AS `확인`;
SELECT COUNT(*) FROM owned_game;

SELECT '5) 금지: 사용자 테이블 (steam_user) → ERROR 1142' AS `확인`;
SELECT steam_id FROM steam_user LIMIT 1;

SELECT '6) 금지: 할인 정보 지우기 (DELETE) → ERROR 1142' AS `확인`;
DELETE FROM discounted_game WHERE country_code = 'KR';

SELECT '7) 금지: 게임 정보 바꾸기 (UPDATE) → ERROR 1142' AS `확인`;
UPDATE game SET title = 'x' WHERE steam_app_id = 0;

SELECT '8) 금지: 테이블 만들기 (CREATE) → ERROR 1142' AS `확인`;
CREATE TABLE hack (id INT);

SELECT '9) 너무 오래 걸리는 쿼리 끊기 (0.2초) → ERROR 3024' AS `확인`;
SELECT /*+ MAX_EXECUTION_TIME(200) */ COUNT(*) FROM game_tag a, game_tag b, game_tag c
 WHERE a.tag_id + b.tag_id + c.tag_id = 0;  -- 모든 조합을 다 따져야 해서 오래 걸리는 쿼리

SELECT '10) 알려진 한계: SQL 안에서 @app_uid를 바꾸면 사용자 1의 개수가 보인다' AS `확인`;
SET @app_uid = 2;
SELECT COUNT(*) AS `값` FROM (SELECT @app_uid := 1) x, my_owned_game;
SET @app_uid = NULL;
