# 스팀조아 DB 테스트 패키지

MySQL 8.0.19 이상. 이 폴더에서 순서대로 실행한다. 자세한 설명은 「스팀조아 DB 테스트 설명서」 문서에 있다.

```bash
mysql -u root -p -e "CREATE DATABASE IF NOT EXISTS steamjoa CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"
mysql -u root -p --default-character-set=utf8mb4 steamjoa < 01_schema.sql
mysql -u root -p --default-character-set=utf8mb4 steamjoa < 02_dummy_data.sql      # 실제 데이터면 02_real_data.sql
mysql -u root -p --default-character-set=utf8mb4 steamjoa < 04_nl2sql_setup.sql    # generated password를 복사
mysql -u root -p -t --default-character-set=utf8mb4 steamjoa < 05_tests.sql        # 더미 데이터: PASS 65 / 65
mysql -u nl2sql -p --force -t --default-character-set=utf8mb4 steamjoa < 06_nl2sql_account_check.sql
```

Windows PowerShell에서는 `<`가 안 되므로 명령 전체를 `cmd /c "…"`로 감싼다.

| 파일 | 하는 일 |
| --- | --- |
| 01_schema.sql | 테이블 9개 만들기 |
| 02_dummy_data.sql | 더미 데이터 (지어낸 값, 실제 API 형식) |
| 03_recommend.sql | 맞춤 추천 쿼리 (맨 위 SET 줄만 바꿔 실행) |
| 04_nl2sql_setup.sql | LLM용 읽기 전용 계정·뷰·함수 |
| 05_tests.sql | 테스트 65개 → PASS/FAIL 표 |
| 06_nl2sql_account_check.sql | LLM 계정으로 접속해 막히는지 확인 |
| alter_add_nickname.sql | 데이터가 있는 예전 DB에 `steam_user`의 `nickname`·`profile_url` 칸만 더하기 (01로 새로 만든 DB에는 쓰지 않음) |
| collect.mjs | 실제 API 데이터 수집 → 02_real_data.sql (Node.js 18+) |
| mock-api.mjs | 키 없이 수집기 시험: `node mock-api.mjs --collect` → 02_mock_data.sql |
| .env.example | 키 넣는 틀. `.env`로 복사해서 채움 |

실제 데이터: `.env.example`을 `.env`로 복사해 키와 SteamID를 채운 뒤 `node collect.mjs`.
`.env`, `02_real_data.sql`, `raw/`는 실제 키와 사용자 데이터라서 저장소에 올리지 않는다 (`.gitignore`).

사용자 닉네임 (2026-11-13): `steam_user`의 `nickname`(Steam 닉네임, 최대 64자)과 `profile_url`(Steam 프로필 주소)은 꼭 있어야 하는 칸이다.
수집기는 사용자마다 Steam GetPlayerSummaries로 두 값을 받고, 못 받은 사용자는 SQL에 넣지 않고 "확인할 것"에 경고를 남긴다.
이 칸이 생기기 전에 만든 `02_real_data.sql`은 새 01 다음에 넣으면 `ERROR 1364 Field 'nickname' doesn't have a default value`가 난다.
수집기로 다시 만든다 (`CATALOG_MINUTES=0`이면 게임 목록은 `raw/`에 받아 둔 것을 그대로 쓴다).
데이터를 지우면 안 되는 DB는 01 대신 `alter_add_nickname.sql`로 칸만 더한다. 있던 사용자의 두 칸은 빈 글자로 들어가고,
백엔드에 Steam 키가 있으면 그 사용자가 다음에 입장할 때 채워진다.

게임 목록: 수집기는 실행할 때마다 `CATALOG_MINUTES`분(기본 60분) 동안 기준(긍정 80%·리뷰 500개 이상)을 넘는
Steam 게임을 리뷰 많은 순으로 받아 game 테이블에 더한다. 처음 다 채우려면 1~2시간쯤 걸리므로, 끝에 "다 채웠습니다"가
나올 때까지 다시 실행한다 (진행 상황은 `raw/`에 남아서 이어서 받는다). Ctrl+C로 멈춰도 받은 데까지 저장하고 SQL을 쓴다.
SQL에는 매번 지금까지 받은 게임이 전부 들어 있으므로, 실행할 때마다 01 → 02_real_data 순서로 다시 넣으면 된다.
