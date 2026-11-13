# backend

Node.js + TypeScript API 서버 (담당: 백엔드)

- 추천: 같은 DB 연결에서 ① `db/03_recommend.sql`의 `WITH` 앞에 있는 SET 줄(SQL 작성자가 정한 기본값)을 한 문장씩 실행하고 ② `SET @uid = ?, @cc = ?, @min_score = ?, @min_reviews = ?, @min_match = ?, @priority = ?, @app = ?, @page = ?, @only_discount = ?, @min_cut = ?, @max_cut = ?, @min_price = ?, @max_price = ?`(13개, 쓰지 않는 할인 조건도 0이나 NULL로 매번)로 덮어쓴 뒤 ③ `WITH`부터 끝까지를 실행한다. 13개가 아닌 변수(예: `@cluster_threshold`)는 SET 줄의 값이 쓰인다. `WITH` 앞에 `@변수`에 넣는 SET이 아닌 문장이 있거나, 쓰려는 변수가 SQL에 없으면 500으로 알린다 (`src/recommendSql.ts`). 게임 상세와 내 게임은 이 계산이 DB 오류(MySQL 오류 번호가 있는 오류, 예: 평점 50% 미만 게임의 1690)를 내면 서버 창에 남기고 그 점수만 null로 준다. ③ `onSaleOnly`와 할인율·가격 범위는 `src/recommendations.ts`가 검사한다
- 동기화(불러오기): ① 입장할 때 Steam GetOwnedGames·GetWishlist로 보유 게임·위시리스트를 바꾼다 (`db/collect.mjs`와 같은 순서와 요청 간격). ①과 ①-1 새로고침이 같은 `syncLibrary`를 쓴다 (`src/steamSync.ts`)
- 사용자 확인: 사용자 번호를 받는 API는 `src/users.ts`의 함수(`requireUser`, `userExists`, `findUserSummary`)로 확인하고, 없으면 모두 같은 404 `USER_NOT_FOUND`로 답한다
- 닉네임: 새 사용자는 Steam GetPlayerSummaries로 닉네임(`nickname`)과 프로필 주소(`profile_url`)를 먼저 받아 INSERT 한 번에 같이 넣는다. Steam이 그 사용자를 안 주면 404 `STEAM_ID_NOT_FOUND`, Steam이 실패하면 502 `STEAM_ERROR`로 끝나고 사용자를 만들지 않는다. **`STEAM_API_KEY`가 없으면 새 사용자를 만들 수 없다** (404, 서버 창에 이유가 남음). 이미 있는 사용자는 키가 없어도 입장한다. 불러올 때마다(①의 5분 규칙, ①-1 새로고침) 두 값도 갱신하고, 게임 세부 정보가 비공개여도 갱신한다. 닉네임이 빈 사용자는 5분과 상관없이 다시 불러온다. 응답에는 `nickname`(DB 칸과 같은 이름), `profileUrl`로 나간다 (`src/enter.ts`, `src/steamSync.ts`, `src/steam.ts`, `src/users.ts`)
- 할인 목록 보유 표시: ⑤ `GET /deals?userId=`면 항목마다 `owned`. 한 쪽의 게임을 쿼리 한 번으로 본다 (`src/shapes.ts`의 `ownedAmong`)
- 게임 검색: ⑧ `GET /games?q=`는 `game`에서 제목으로 찾고(할인 여부 상관없음, 기본은 종류가 game이거나 모르는 게임 전체, 리뷰 기준은 보지 않고 `verified`로 알림), 0개이거나 `source=itad`("더 찾기")면 ITAD 제목 검색 → Steam 앱 번호 Lookup(종류가 game이고 Steam 앱 번호가 있는 것만, 최대 20개). 검색은 DB에 쓰지 않고, ITAD 결과는 검색어별로 10분 서버 메모리에 기억한다 (`src/search.ts`)
- 새로고침: ①-1 `POST /users/{userId}/refresh`는 ①과 같은 불러오기(`src/steamSync.ts`의 `syncLibrary`)를 5분 규칙 없이 한다. 같은 사용자는 10초에 한 번(서버 메모리), 이미 진행 중인 불러오기(① 포함)는 Steam에 다시 묻지 않고 함께 기다리며, 끝나면 게임 정보 대기열을 깨운다 (`src/refresh.ts`)
- 내 게임 매칭 점수: ⑨ `GET /users/{userId}/library`의 `matchPoint`는 ⑥ 게임 상세와 같은 함수(`src/recommendSql.ts`의 `runMatchQuery`)로 게임마다 구해 같은 값이 나온다. `sort=MATCH`는 보유 게임 전체, 다른 순서는 그 쪽의 게임만 구한다. 넷씩 동시에 구하고, 사용자마다 서버 메모리에 기억한다(실제 DB 148개: 처음 약 0.6초, 다음부터 수십 ms). 기억은 그 사용자의 불러오기가 끝나면 그 사용자 것을, 게임 정보(태그·회사)를 저장하면 모두 지우고, 10분이 지나도 다시 구한다 (`src/matchPoints.ts`)
- 주기 작업 (서버가 켜져 있는 동안, ITAD 키가 없으면 하지 않음. ITAD 요청은 모두 같은 320ms 간격)
  - 게임 정보 대기열 (`src/infoQueue.ts`): `itad_checked_at`이 빈 게임의 태그·회사·리뷰를 보유 플레이시간이 긴 순으로 ITAD에서 받고, 그다음 받은 지 7일(`INFO_DAYS`, ⑥ 상세 화면과 같은 값)이 넘은 보유 게임(플레이시간이 긴 순)과 위시리스트 게임을 다시 받는다. 다시 받을 때는 ITAD 번호도 Lookup으로 다시 확인한다. 서버를 켤 때 한 번, 그다음 1분마다, ① 입장 뒤 바로
  - 할인 갱신 (`src/dealRefresh.ts`): `DEAL_REFRESH_MINUTES`분마다(기본 60, 0이면 끔) ITAD에서 한국 Steam 할인을 끝까지 받아 `discounted_game`에 덮어쓴다. 종료 시각이 지난 할인은 매번 지우고, 이번에 안 온 할인은 끝까지 받았을 때만 지운다(300쪽 = 6만 개를 넘으면 멈추고 지우지 않음). 서버를 켤 때 마지막 갱신이 그보다 오래됐거나 할인이 없으면 바로 한 번
- 질문하기: ⑦ `POST /users/{userId}/ask`는 `llm` 폴더의 NL2SQL 모듈(`askQuestion`)에 질문을 넘긴다. 모듈이 AI로 SQL을 만들고, 검사기로 검사하고, nl2sql 계정 연결에서 `SET @app_uid = ?` → SQL 한 문장 → `SET @app_uid = NULL`로 실행한다. AI의 SQL은 nl2sql 계정 연결로만 실행하고 `src/ask.ts`는 `db.ts`를 가져오지 않는다. `llm` 폴더는 서버를 켤 때가 아니라 질문하기를 처음 쓸 때 불러온다(`import type`으로 타입만 가져오고, 함수는 `import()`로 한 번 불러와 기억). AI와 연결은 첫 요청 때 한 번 만들고, 태그 이름은 10분 기억한다. `LLM_API_KEY`나 `NL2SQL_DB_PASSWORD`가 비었거나, `NL2SQL_DB_USER`가 `DB_USER`와 같거나, `llm` 폴더를 불러오지 못하면 501로 답한다. 요청마다 서버 창에 한 줄(사용자 번호, 결과, 시도 횟수, LLM·DB 시간, 실패 단계와 오류)을 남기고, 그 줄에 키나 비밀번호 값이 섞이면 이름으로 바꿔 가린다 (`src/ask.ts`)

설정은 `.env.example`을 `.env`로 복사해서 채운다. `.env`는 저장소에 올리지 않는다.

설치는 이 폴더에서 `npm install` 한 번이면 된다. 끝에 `postinstall`이 `llm` 폴더의 패키지도 `npm ci`로 설치한다(`llm/node_modules`). 질문하기가 `llm/src/index.ts`를 가져다 쓰고, 그 파일들이 쓰는 mysql2는 `llm/node_modules`에서 찾기 때문이다. `llm` 폴더에서 따로 `npm install`할 필요는 없다. main을 받은 뒤 이 설치를 빼먹어 `llm/node_modules`가 없어도 서버와 다른 기능은 켜지고, 질문하기만 501로 답하며 서버 창에 `llm 폴더 패키지가 설치되지 않음`을 남긴다. 타입 검사는 `npm run typecheck`이고, `llm` 폴더의 파일도 함께 검사한다.

서버는 기본으로 `127.0.0.1:3000`에서만 받는다(이 컴퓨터 안에서만). 브라우저·프론트 개발 서버·curl은 그대로 `http://localhost:3000`으로 붙는다. 다른 컴퓨터에서 붙어야 할 때만 `.env`에 `HOST=0.0.0.0`을 넣는다. 그러면 같은 망의 누구나 붙을 수 있고, 공용 Wi-Fi에서는 Windows 방화벽 허용 창이 뜬다.

키 없이 더미 DB로 시험할 때는 DB에 이미 있는 사용자(더미 1~5번, `76561198000000001`~`76561198000000005`)로만 입장할 수 있다.

실제 데이터 파일(`02_real_data.sql`)에는 게임 데이터만 있고 사용자는 없다. 사용자는 입장할 때 Steam에서 받으므로, 실제 데이터로 시험할 때는 `STEAM_API_KEY`가 있어야 입장할 수 있다.

더미 DB로 시험할 때는 `DEAL_REFRESH_MINUTES=0`으로 둔다. 진짜 ITAD 키로 켜면 더미 할인이 진짜 할인으로 바뀌고, 게임 정보 대기열이 받은 지 7일이 넘은 더미 보유·위시리스트 게임도 ITAD에 다시 묻는다.
