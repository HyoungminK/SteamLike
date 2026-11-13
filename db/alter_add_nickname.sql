-- =====================================================================
-- 스팀조아 사용자 표에 닉네임·프로필 주소 칸 더하기 (MySQL 8.0) · alter_add_nickname.sql
-- 01_schema.sql을 다시 돌리면 데이터가 지워진다. 이미 데이터가 있어서 지우면 안 되는 DB에만 이 파일을 쓴다.
-- 01_schema.sql로 새로 만든 DB에는 두 칸이 이미 있으므로 쓰지 않는다 (쓰면 ERROR 1060 Duplicate column).
--
-- 실행 (한 번만)
--   mysql -u root -p --default-character-set=utf8mb4 steamjoa < alter_add_nickname.sql
--
-- 있던 사용자의 두 칸은 빈 글자('')로 채워진다.
-- 백엔드는 닉네임이 빈 사용자가 입장하면 5분 규칙과 상관없이 Steam에서 다시 불러와 두 칸을 채운다.
-- 그러려면 백엔드 .env에 STEAM_API_KEY가 있어야 한다.
-- =====================================================================
ALTER TABLE steam_user
  ADD COLUMN nickname     VARCHAR(64)   NOT NULL  AFTER steam_id,
  ADD COLUMN profile_url  VARCHAR(500)  NOT NULL  AFTER nickname;
