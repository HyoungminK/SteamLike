-- =====================================================================
-- 스팀조아 테이블 스키마 (MySQL 8.0 · InnoDB · utf8mb4) · 01_schema.sql
-- 테이블 9개를 새로 만든다. 같은 이름의 테이블이 있으면 지우고 다시 만든다 (데이터도 지워짐).
--
-- 실행 (DB는 처음 한 번만 만들면 됨)
--   mysql -u root -p -e "CREATE DATABASE IF NOT EXISTS steamjoa CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"
--   mysql -u root -p --default-character-set=utf8mb4 steamjoa < 01_schema.sql
-- =====================================================================
SET NAMES utf8mb4;

DROP TABLE IF EXISTS game_tag, tag, game_company, company,
                     discounted_game, wishlist, owned_game, game, steam_user;

CREATE TABLE steam_user (
  user_id                 INT UNSIGNED  NOT NULL  AUTO_INCREMENT,
  steam_id                CHAR(17)      NOT NULL,
  nickname                VARCHAR(64)   NOT NULL,
  profile_url             VARCHAR(500)  NOT NULL,
  preferred_country       CHAR(2)       NOT NULL  DEFAULT 'KR',
  last_library_synced_at  DATETIME      NULL,
  PRIMARY KEY (user_id),
  UNIQUE (steam_id),
  CHECK (REGEXP_LIKE(steam_id, '^[0-9]{17}$')),
  CHECK (REGEXP_LIKE(preferred_country, '^[A-Z]{2}$', 'c'))
);

CREATE TABLE game (
  steam_app_id        INT UNSIGNED      NOT NULL,
  itad_game_id        CHAR(36)          NULL,
  title               VARCHAR(255)      NOT NULL,
  title_kr            VARCHAR(255)      NULL,
  description		  TEXT			    NULL,
  type                VARCHAR(20)       NULL,
  mature              TINYINT(1)        NULL DEFAULT NULL COMMENT '0=일반, 1=성인, NULL=미확인',
  release_date        DATE              NULL,
  supports_kr         TINYINT(1)        NULL DEFAULT NULL COMMENT '0=한글미지원,1=한글지원,NULL=모름',
  banner_url          VARCHAR(500)      NULL,
  steam_review_score  TINYINT UNSIGNED  NULL,
  steam_review_count  INT UNSIGNED      NULL,
  itad_checked_at     DATETIME          NULL,
  PRIMARY KEY (steam_app_id),
  UNIQUE (itad_game_id),
  CHECK (steam_review_score <= 100),
  CHECK (mature IN (0, 1)),
  CHECK (supports_kr IN (0, 1))
);

CREATE TABLE owned_game (
  user_id                  INT UNSIGNED  NOT NULL,
  steam_app_id             INT UNSIGNED  NOT NULL,
  playtime_minutes         INT UNSIGNED  NOT NULL  DEFAULT 0,
  playtime_2weeks_minutes  INT UNSIGNED  NOT NULL  DEFAULT 0,
  last_played_at           DATETIME      NULL,
  PRIMARY KEY (user_id, steam_app_id),
  FOREIGN KEY (user_id) REFERENCES steam_user (user_id)
    ON DELETE CASCADE,
  FOREIGN KEY (steam_app_id) REFERENCES game (steam_app_id)
    ON DELETE RESTRICT,
  INDEX (steam_app_id)
);

CREATE TABLE wishlist (
  user_id       INT UNSIGNED  NOT NULL,
  steam_app_id  INT UNSIGNED  NOT NULL,
  PRIMARY KEY (user_id, steam_app_id),
  FOREIGN KEY (user_id) REFERENCES steam_user (user_id)
    ON DELETE CASCADE,
  FOREIGN KEY (steam_app_id) REFERENCES game (steam_app_id)
    ON DELETE RESTRICT,
  INDEX (steam_app_id)
);

CREATE TABLE discounted_game (
  country_code     CHAR(2)           NOT NULL,
  itad_game_id     CHAR(36)          NOT NULL,
  title            VARCHAR(255)      NOT NULL,
  title_kr         VARCHAR(255)      NULL,
  type             VARCHAR(20)       NULL,
  description	   TEXT			     NULL,
  mature           TINYINT(1)        NULL DEFAULT NULL COMMENT '0=일반, 1=성인, NULL=미확인',
  supports_kr      TINYINT(1)        NULL DEFAULT NULL COMMENT '0=한글미지원,1=한글지원,NULL=모름',
  regular_price    DECIMAL(12,2)     NOT NULL,
  sale_price       DECIMAL(12,2)     NOT NULL,
  discount_rate    TINYINT UNSIGNED  NOT NULL,
  store_low_price  DECIMAL(12,2)     NULL,
  currency         CHAR(3)           NOT NULL,
  expires_at       DATETIME          NULL,
  image_url        VARCHAR(500)      NULL,
  deal_url         VARCHAR(500)      NOT NULL,
  fetched_at       DATETIME          NOT NULL,

  PRIMARY KEY (country_code, itad_game_id),

  CHECK (REGEXP_LIKE(country_code, '^[A-Z]{2}$', 'c')),
  CHECK (sale_price >= 0 AND sale_price <= regular_price),
  CHECK (discount_rate <= 100),
  CHECK (store_low_price >= 0),
  CHECK (mature IN (0, 1)),
  CHECK (supports_kr IN (0, 1)),

  INDEX (country_code, discount_rate),
  INDEX (country_code, sale_price),
  INDEX (country_code, fetched_at)
);

CREATE TABLE company (
  company_id    INT UNSIGNED  NOT NULL,
  company_name  VARCHAR(255)  NOT NULL,
  PRIMARY KEY (company_id)
);

CREATE TABLE game_company (
  steam_app_id  INT UNSIGNED  NOT NULL,
  company_id    INT UNSIGNED  NOT NULL,
  role          VARCHAR(10)   NOT NULL,
  PRIMARY KEY (steam_app_id, company_id, role),
  FOREIGN KEY (steam_app_id) REFERENCES game (steam_app_id)
    ON DELETE CASCADE,
  FOREIGN KEY (company_id) REFERENCES company (company_id)
    ON DELETE RESTRICT,
  CHECK (role IN ('DEVELOPER', 'PUBLISHER')),
  INDEX (company_id)
);

CREATE TABLE tag (
  tag_id    INT UNSIGNED  NOT NULL  AUTO_INCREMENT,
  tag_name  VARCHAR(50)   NOT NULL,
  PRIMARY KEY (tag_id),
  UNIQUE (tag_name)
);

CREATE TABLE game_tag (
  steam_app_id  INT UNSIGNED  NOT NULL,
  tag_id        INT UNSIGNED  NOT NULL,
  PRIMARY KEY (steam_app_id, tag_id),
  FOREIGN KEY (steam_app_id) REFERENCES game (steam_app_id)
    ON DELETE CASCADE,
  FOREIGN KEY (tag_id) REFERENCES tag (tag_id)
    ON DELETE RESTRICT,
  INDEX (tag_id)
);
