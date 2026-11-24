# backend

Node.js + TypeScript API 서버 (담당: 백엔드). 주소마다 무엇을 보내고 받는지는 [docs/api.md](../docs/api.md)에 있다.

## 실행

- 설치: 이 폴더에서 `npm install` 한 번이면 된다. 끝에 `postinstall`이 `llm` 폴더의 패키지도 `npm ci`로 설치한다(`llm/node_modules`). 질문하기가 `llm/src/index.ts`를 가져다 쓰고, 그 파일들이 쓰는 mysql2는 `llm/node_modules`에서 찾기 때문이다. `llm` 폴더에서 따로 `npm install`할 필요는 없다.
- 켜기: `npm run dev`. 파일을 고치면 서버가 저절로 다시 켜진다(`tsx watch src/index.ts`). 켜지면 서버 창에 `백엔드 실행 중: http://127.0.0.1:3000/health`와 `DB 연결됨`이 나온다.
- 타입 검사: `npm run typecheck`(`tsc --noEmit`). `llm` 폴더의 파일도 함께 검사한다.

설정은 `.env.example`을 `.env`로 복사해서 채운다. `.env`는 저장소에 올리지 않는다.

main을 받은 뒤 설치를 빼먹어 `llm/node_modules`가 없어도 서버와 다른 기능은 켜지고, 질문하기만 501로 답한다. 그때 서버 창의 질문하기 줄에 `까닭 llm 폴더를 불러오지 못함. backend에서 npm install을 다시 하고 서버를 다시 켜세요 · …`가 붙는다.

서버는 기본으로 `127.0.0.1:3000`에서만 받는다(이 컴퓨터 안에서만). 브라우저·프론트 개발 서버·curl은 그대로 `http://localhost:3000`으로 붙는다. 다른 컴퓨터에서 붙어야 할 때만 `.env`에 `HOST=0.0.0.0`을 넣는다. 그러면 같은 망의 누구나 붙을 수 있고, 공용 Wi-Fi에서는 Windows 방화벽 허용 창이 뜬다.

## 파일 구조

`src` 폴더의 파일 11개다. 처음 읽을 때는 이 표의 순서로 읽는다(`src/index.ts` 맨 위 주석의 읽는 순서와 같다). 파일마다 맨 위 주석에 "하는 일"이 번호로 적혀 있다.

| 파일 | 맡은 주소나 일 | 옛 파일 |
| --- | --- | --- |
| `index.ts` | 서버를 켜고, 주소마다 담당 파일을 붙이고, 뒤에서 도는 두 작업을 시작한다. ⓪ `GET /health` | `index.ts` |
| `common.ts` | DB 연결, 오류 응답 모양, 여러 파일이 함께 쓰는 기준(할인 중, 검증된 게임)·검사·응답 묶음 | `db.ts`, `errors.ts`, `serverLog.ts`, `shapes.ts` |
| `login.ts` | ①-2 `GET /auth/steam`, `GET /auth/steam/return` (Steam으로 로그인) | `steamLogin.ts` |
| `user.ts` | ① `POST /enter`, ①-1 `POST /users/{userId}/refresh`, ② `GET /users/{userId}`, Steam에서 보유 게임과 위시리스트 불러오기 | `enter.ts`, `refresh.ts`, `users.ts`, `steamSync.ts` |
| `games.ts` | ⑤ `GET /deals`, ⑥ `GET /games/{appId}`, ⑧ `GET /games?q=` | `deals.ts`, `games.ts`, `search.ts` |
| `my.ts` | ④ `GET /users/{userId}/wishlist`, ⑨ `GET /users/{userId}/library` | `wishlist.ts`, `library.ts` |
| `recommend.ts` | ③ `GET /users/{userId}/recommendations`, 추천 SQL 실행, 매칭 점수, 내 취향 태그 | `recommendations.ts`, `recommendSql.ts`, `matchPoints.ts` |
| `ask.ts` | ⑦ `POST /users/{userId}/ask`, 질문하기의 게임 카드 | `ask.ts`, `gameCards.ts` |
| `steam.ts` | Steam Web API와 Steam 상점에 묻기, 요청 간격 지키기(`spacer`) | `steam.ts`, `throttle.ts` |
| `itad.ts` | ITAD에 묻기, 게임 정보(태그·회사·한국 상점 정보) 받아 저장하기 | `itad.ts` |
| `jobs.ts` | 뒤에서 도는 두 작업: 게임 정보 대기열(1분마다), 할인 갱신(기본 60분마다) | `dealRefresh.ts`, `infoQueue.ts` |

## 꼭 알아 둘 규칙

- **추천 SQL 실행** (`recommend.ts`): 요청마다 `db/03_recommend.sql`을 읽어, 줄 맨 앞의 `WITH`부터 끝까지를 실행한다. 파일 앞부분의 SET 줄(기본값)은 실행하지 않는다. 같은 DB 연결에서 먼저 `SET @uid = ?, @cc = ?, @min_score = ?, @min_reviews = ?, @min_match = ?, @priority = ?, @app = ?, @page = ?, @only_discount = ?, @min_cut = ?, @max_cut = ?, @min_price = ?, @max_price = ?`(13개, 쓰지 않는 할인 조건도 0이나 NULL로 매번)를 넣는다. 파일을 요청마다 읽으므로 SQL을 고치면 서버를 다시 켜지 않아도 다음 요청부터 바뀐다. 13개 말고 다른 `@변수`를 SQL에 쓰려면 `recommend.ts`도 같이 고친다. `WITH`로 시작하는 줄이 없으면 500이다.
- **매칭 점수** (`recommend.ts`): ⑥ 게임 상세, ⑨ 내 게임, ⑦ 질문하기의 게임 카드는 같은 함수로 추천 SQL을 게임 하나씩(`@app`) 실행해 구한다. 기억해 두지 않고 요청마다 넷씩 동시에 구한다(실제 DB에서 보유 게임 119개의 `sort=MATCH`가 약 0.5초, 2026-11-24). 추천 SQL이 그 게임에서 DB 오류를 내면 그 게임 점수만 `null`이다. 내 취향 태그(`tasteTags`)도 요청마다 구한다.
- **불러오기** (`user.ts`): ① 입장은 새 사용자이거나, 닉네임이 빈 글자이거나, DB의 마지막으로 불러온 시각(`last_library_synced_at`)이 비었거나 5분이 지났을 때만 Steam에서 다시 불러온다(5분 규칙). 이 시각은 불러오기가 성공했을 때만 적힌다. 이미 있는 사용자는 Steam이 실패해도 DB 값으로 200(`synced: false`, 서버 창에 `입장 불러오기 실패: 사용자 … · DB에 있는 값으로 200 (synced false) · 까닭`)이고, 새 사용자는 502 `STEAM_ERROR`다. ①-1 새로고침은 5분 규칙 없이 불러오고, 같은 사용자가 10초 안에 다시 부르면 Steam에 묻지 않는다(10초 규칙, 시각은 서버 메모리에 두어 서버를 다시 켜면 비워진다). 불러오기는 보유 게임과 위시리스트를 한 트랜잭션으로 통째로 바꾸고, 끝나면 게임 정보 대기열을 깨운다. 프로필이 비공개라 게임 목록을 못 받으면 아무것도 지우지 않는다.
- **닉네임과 프로필 사진** (`user.ts`, `steam.ts`): 새 사용자는 Steam GetPlayerSummaries로 닉네임(`personaname`)과 프로필 사진 주소(`avatarfull`)를 먼저 받아 INSERT 한 번에 같이 넣는다. 사진 주소는 `steam_user.profile_url` 칸에 둔다. 꼭 있어야 하는 값은 닉네임 하나다. 사진은 `https://`로 시작하고 500자 이하일 때만 쓰고, 아니면 그 칸을 빈 글자로 둔다. Steam이 그 사용자를 안 주면 404 `STEAM_ID_NOT_FOUND`, Steam이 실패하면 502 `STEAM_ERROR`이고 사용자를 만들지 않는다. **`STEAM_API_KEY`가 없으면 새 사용자를 만들 수 없다**(404, 서버 창에 `STEAM_API_KEY가 없어서 새 사용자를 만들지 못함`). 이미 있는 사용자는 키가 없어도 입장한다. 불러올 때마다 두 값도 갱신한다. 응답의 `avatarUrl`은 DB의 `profile_url`에서 읽고(빈 글자이거나 `https://steamcommunity.com/`으로 시작하는 예전 값이면 `null`), `profileUrl`은 `steamId`로 만든다.
- **할인 목록·검색의 보유와 위시리스트 표시** (`games.ts`, `common.ts`): `userId`를 보내면 한 쪽의 게임을 표마다 쿼리 한 번으로 본다(`common.ts`의 `findOwned`, `findWishlisted`). ③ 맞춤 추천은 결과를 받은 뒤 항목마다 `wishlisted`를 붙인다.
- **게임 검색** (`games.ts`): ⑧ `GET /games?q=`는 `game`에서 이름(`title`, `title_kr`)으로 찾고(기본은 종류가 game이거나 모르는 게임 전체, 리뷰 기준은 보지 않고 `verified`로 알림), 0개이거나 `source=itad`("더 찾기")면 ITAD 제목 검색과 Steam 앱 번호 찾기로 최대 20개를 준다. DB에 쓰지 않고, ITAD 결과는 기억하지 않아 검색할 때마다 묻는다.
- **Steam으로 로그인** (`login.ts`): ①-2 `GET /auth/steam`은 브라우저를 Steam OpenID 2.0 로그인 화면으로 302로 보내고, `GET /auth/steam/return`은 돌아온 `openid.*` 값의 모양을 본 뒤 Steam에 `check_authentication`으로 서명을 물어 `is_valid:true`일 때만 `{FRONTEND_URL}/?steamId=17자리`로 보낸다. 취소는 `?steamLogin=cancel`, 그 밖의 실패는 `?steamLogin=fail`이고 서버 창에 `Steam 로그인 확인 실패: 까닭` 한 줄을 남긴다(SteamID와 받은 값은 적지 않음). DB, 토큰, 세션을 쓰지 않는다. 주소는 `.env`의 `BACKEND_URL`(기본 `http://localhost:3000`)과 `FRONTEND_URL`(기본 `http://localhost:5173`)이다.
- **질문하기** (`ask.ts`): `llm` 폴더의 NL2SQL 모듈(`askQuestion`)에 질문을 넘긴다. 모듈이 AI로 SQL을 만들고, 검사기로 검사하고, nl2sql 계정 연결에서 실행한다. AI의 SQL은 `askQuestion`에 nl2sql 연결만 넘기므로 그 계정으로만 실행된다. `ask.ts`의 백엔드 계정 연결(`db`)은 게임 카드를 읽는 정해 둔 SQL에만 쓴다(값은 `?` 자리에만). `llm` 폴더는 서버를 켤 때가 아니라 질문하기를 처음 쓸 때 `import()`로 불러오고, AI와 nl2sql 연결은 첫 질문 때 한 번 만들어 다시 쓴다. `LLM_API_KEY`, `NL2SQL_DB_PASSWORD`, `NL2SQL_DB_USER` 중 하나가 비었거나, `NL2SQL_DB_USER`가 `DB_USER`와 같거나, `LLM_PROVIDER`가 gemini·anthropic·openai가 아니거나, `llm` 폴더를 불러오지 못하면 501로 답한다. 요청마다 서버 창에 한 줄(사용자 번호, 상태 코드, 시도 횟수, 실패 단계, 501의 까닭, 전체 시간)을 남긴다. AI 서비스의 오류 원문은 적지 않는다.
- **뒤에서 도는 작업** (`jobs.ts`): ITAD 요청은 모두 같은 0.32초 간격을 지킨다. ITAD 키가 없으면 둘 다 하지 않고, 서버를 켤 때 서버 창에 `ITAD_API_KEY가 없어서 게임 정보 대기열과 할인 갱신을 하지 않음` 한 줄을 남긴다(`index.ts`).
  - 게임 정보 대기열: `itad_checked_at`이 빈 게임을 보유 플레이시간이 긴 순으로 ITAD와 Steam 한국 상점에서 받고, 그다음 받은 지 7일(`INFO_DAYS`, ⑥ 상세와 같은 값)이 넘은 보유 게임(플레이시간이 긴 순)과 위시리스트 게임을 다시 받는다. 서버를 켤 때 한 번, 그다음 1분마다, ① 입장과 ①-1 새로고침의 불러오기 뒤 바로 돈다. 연달아 세 번 실패하면 그 차례를 멈춘다. 한 차례가 끝나면 `게임 정보 대기열: N개 (받음 N · ITAD에 없음 N · 실패 N)` 한 줄을 남긴다.
  - 할인 갱신: `DEAL_REFRESH_MINUTES`분마다(비었거나 숫자가 아니면 60, 0이면 끔) ITAD에서 한국 Steam 할인을 끝까지 받아 `discounted_game`에 덮어쓴다. 한 쪽(200개)을 INSERT 문 하나로 쓴다. 성인 게임 할인도 받는다(`itad.ts`의 `getDealsPage`가 `mature=true`를 붙임). 종료 시각이 지난 할인은 매번 지우고, 이번에 안 온 할인은 끝까지 받았을 때만 지운다(300쪽을 넘으면 멈추고 지우지 않음). 그다음 빈 칸(한국어 이름, 소개, 한글 지원, 성인 게임 여부)을 채운다. 서버를 켤 때 마지막 갱신이 주기보다 오래됐거나 할인이 없으면 바로 한 번 돈다. 한 차례가 끝나면 `할인 갱신: N개 덮어씀 · N개 지움 (종료 시각 지남 N · 이번에 안 옴 N)` 한 줄을 남긴다.
- **트랜잭션**: 두 곳뿐이다. 불러오기의 보유 게임·위시리스트 바꾸기(`user.ts`의 `replaceLibrary`)와 게임 정보 저장(`itad.ts`의 `saveInfo`)이다.
- **요청 간격과 시간 제한** (`steam.ts`): Steam 요청 사이 0.4초, ITAD 요청 사이 0.32초를 둔다(`spacer`). 둘 다 10초 안에 답이 없으면 실패로 본다.

## 서버 창

| 언제 | 나오는 줄 |
| --- | --- |
| 켤 때 | `백엔드 실행 중: http://127.0.0.1:3000/health`, `DB 연결됨` (DB에 붙지 못하면 `DB 연결 안 됨: 오류 코드 번호 · 설명`. 서버는 꺼지지 않는다) |
| 포트 3000을 못 열 때 | `백엔드를 켜지 못함 (포트 3000): EADDRINUSE …` (백엔드가 다른 창에서 이미 켜져 있음) |
| 예상하지 못한 오류 (화면에는 500) | `서버 오류 · GET /주소 · 오류 코드 번호 · 설명 첫 줄`. 주소의 `?` 뒤는 적지 않는다 |
| 질문하기 | 요청마다 `질문하기 · 사용자 1 · 200 · 시도 1번 · 전체 1950ms` 같은 한 줄 |
| 뒤에서 도는 작업 | 위 "뒤에서 도는 작업"의 한 차례 결과 줄. ITAD가 실패하면 `ITAD 게임 정보 받기 실패 (게임 정보 응답 429): 게임 N는 다음에 다시` 같은 경고 |

## 시험할 때

키 없이 더미 DB로 시험할 때는 DB에 이미 있는 사용자(더미 1~5번, `76561198000000001`~`76561198000000005`)로만 입장할 수 있다.

실제 데이터 파일(`02_real_data.sql`)에는 게임 데이터만 있고 사용자는 없다. 사용자는 입장할 때 Steam에서 받으므로, 실제 데이터로 시험할 때는 `STEAM_API_KEY`가 있어야 입장할 수 있다.

더미 DB로 시험할 때는 `DEAL_REFRESH_MINUTES=0`으로 둔다. 진짜 ITAD 키로 켜면 더미 할인이 진짜 할인으로 바뀌고, 게임 정보 대기열이 받은 지 7일이 넘은 더미 보유·위시리스트 게임도 ITAD에 다시 묻는다.
