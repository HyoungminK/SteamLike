-- =====================================================================
-- 스팀조아 NL2SQL 준비 (MySQL 8.0) · 04_nl2sql_setup.sql
-- LLM이 만든 SQL을 실행할 읽기 전용 계정과, 사용자마다 자기 데이터만 보이는 뷰를 만든다.
--
-- 실행: root로 steamjoa DB에서 (01, 02를 넣은 다음)
--   명령줄:    mysql -u root -p --default-character-set=utf8mb4 steamjoa < 04_nl2sql_setup.sql
--   Workbench: steamjoa를 기본 스키마로 두고 이 파일을 열어 전체 실행
--
-- 비밀번호는 이 파일에 쓰지 않는다. MySQL이 무작위로 만들어 결과 표(generated password)로 한 번 보여 준다.
--   그 값을 백엔드 .env에 NL2SQL_DB_PASSWORD=복사한 값 처럼 따옴표 없이 그대로 넣는다.
--   MySQL 8.0이 만드는 비밀번호는 영문, 숫자, !%&()*+,-./:;<>@[]_{} 로만 되어 있어서(#, 따옴표, 빈칸이 없음)
--   따옴표 없이 넣어도 백엔드가 그대로 읽는다. 감싸려면 키보드의 ' 만 된다(‘ ’ 같은 둥근 따옴표는 값에 붙는다).
--   .env에 NL2SQL_DB_PASSWORD 줄은 하나만 둔다. 같은 이름이 두 번 있으면 아래 줄의 값이 쓰인다.
--   값 뒤에 메모를 붙이지 않는다. 메모는 윗줄에 # 으로 쓴다.
--   명령 창에서 이 계정으로 접속해 볼 때는 mysql -u nl2sql -p 까지만 쓰고 비밀번호는 물어볼 때 붙여 넣는다.
--   cmd 창은 -p 뒤의 작은따옴표를 벗기지 않고 비밀번호에 붙여 보내며, & < > 를 명령 기호로 읽는다.
--   다시 실행하면 계정을 새로 만들고 비밀번호도 바뀐다.
--
-- 백엔드가 LLM SQL을 실행하는 순서 (nl2sql 계정 연결에서)
--   1) SET @app_uid = <요청한 사용자 번호>;          -- 백엔드가 넣는 값. LLM SQL에는 @를 허용하지 않는다
--   2) SET SESSION MAX_EXECUTION_TIME = 3000;       -- 3초 넘는 SELECT는 끊음
--   3) 검사를 통과한 LLM SQL 한 문장 실행
--   4) SET @app_uid = NULL;
-- =====================================================================
SET NAMES utf8mb4;

-- ① 지금 요청한 사용자 번호를 돌려주는 함수 (뷰 안에서는 @변수를 직접 못 쓰므로 함수로 감싼다)
DROP FUNCTION IF EXISTS app_uid;
CREATE FUNCTION app_uid() RETURNS INT UNSIGNED NO SQL RETURN @app_uid;

-- ② 내 데이터만 보이는 뷰. LLM은 owned_game, wishlist, steam_user를 직접 보지 못하고 이 뷰만 본다
CREATE OR REPLACE VIEW my_owned_game AS
  SELECT steam_app_id, playtime_minutes, playtime_2weeks_minutes, last_played_at
  FROM owned_game
  WHERE user_id = app_uid();

CREATE OR REPLACE VIEW my_wishlist AS
  SELECT steam_app_id
  FROM wishlist
  WHERE user_id = app_uid();

-- ③ 읽기 전용 계정: 허용한 8개 객체에 SELECT만
--    '%'는 어느 주소에서든 접속 가능이라는 뜻 (docker-compose처럼 DB와 백엔드가 다른 컨테이너일 때 필요)
DROP USER IF EXISTS 'nl2sql'@'%';
DROP USER IF EXISTS 'nl2sql'@'localhost';  -- 예전에 localhost로 만든 계정이 있으면 그쪽이 먼저 잡혀 비밀번호가 안 맞음
CREATE USER 'nl2sql'@'%' IDENTIFIED BY RANDOM PASSWORD;  -- 결과 표의 generated password를 복사해 둔다

GRANT SELECT ON my_owned_game   TO 'nl2sql'@'%';
GRANT SELECT ON my_wishlist     TO 'nl2sql'@'%';
GRANT SELECT ON game            TO 'nl2sql'@'%';
GRANT SELECT ON discounted_game TO 'nl2sql'@'%';
GRANT SELECT ON tag             TO 'nl2sql'@'%';
GRANT SELECT ON game_tag        TO 'nl2sql'@'%';
GRANT SELECT ON company         TO 'nl2sql'@'%';
GRANT SELECT ON game_company    TO 'nl2sql'@'%';
-- steam_user, owned_game, wishlist에는 권한을 주지 않는다 (다른 사람 데이터)

SHOW GRANTS FOR 'nl2sql'@'%';
