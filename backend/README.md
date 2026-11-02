# backend

Node.js + TypeScript API 서버 (담당: 백엔드)

- 추천: 같은 DB 연결에서 `SET @uid = ?, @cc = ?, @min_score = ?, @min_reviews = ?, @min_match = ?, @priority = ?`를 먼저 실행하고, `db/03_recommend.sql`의 `WITH`부터 끝까지를 실행한다
- 동기화: Steam GetOwnedGames·GetWishlist, ITAD 할인 갱신 (`db/collect.mjs`와 같은 순서와 요청 간격)
- NL2SQL 실행: nl2sql 계정 연결에서 `SET @app_uid = ?` → 검사를 통과한 SQL 한 문장 → `SET @app_uid = NULL`

설정은 `.env.example`을 `.env`로 복사해서 채운다. `.env`는 저장소에 올리지 않는다.
