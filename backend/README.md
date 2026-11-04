# backend

Node.js + TypeScript API 서버 (담당: 백엔드)

- 추천: 같은 DB 연결에서 `SET @uid = ?, @cc = ?, @min_score = ?, @min_reviews = ?, @min_match = ?, @priority = ?, @app = ?, @page = ?`를 먼저 실행하고, `db/03_recommend.sql`의 `WITH`부터 끝까지를 실행한다 (`src/recommend.ts`)
- 동기화: ① 입장할 때 Steam GetOwnedGames·GetWishlist로 보유 게임·위시리스트를 바꾼다 (`db/collect.mjs`와 같은 순서와 요청 간격)
- 주기 작업 (서버가 켜져 있는 동안, ITAD 키가 없으면 하지 않음. ITAD 요청은 모두 같은 320ms 간격)
  - 게임 정보 대기열 (`src/infoQueue.ts`): `itad_checked_at`이 빈 게임의 태그·회사·리뷰를 보유 플레이시간이 긴 순으로 ITAD에서 받는다. 서버를 켤 때 한 번, 그다음 1분마다, ① 입장 뒤 바로
  - 할인 갱신 (`src/dealRefresh.ts`): `DEAL_REFRESH_MINUTES`분마다(기본 60, 0이면 끔) ITAD에서 한국 Steam 할인을 끝까지 받아 `discounted_game`에 덮어쓰고, 끝까지 받았을 때만 끝난 할인을 지운다. 서버를 켤 때 마지막 갱신이 그보다 오래됐거나 할인이 없으면 바로 한 번
- NL2SQL 실행: nl2sql 계정 연결에서 `SET @app_uid = ?` → 검사를 통과한 SQL 한 문장 → `SET @app_uid = NULL`

설정은 `.env.example`을 `.env`로 복사해서 채운다. `.env`는 저장소에 올리지 않는다.
더미 DB로 시험할 때는 `DEAL_REFRESH_MINUTES=0`으로 둔다. 진짜 ITAD 키로 켜면 더미 할인이 진짜 할인으로 바뀐다.
