# backend

Node.js + TypeScript API 서버 (담당: 백엔드). 주소마다 무엇을 보내고 받는지는 [docs/api.md](../docs/api.md)에, 처음 켜는 순서는 저장소 맨 위 [README.md](../README.md)에 있다.

## 실행

- 설치: 이 폴더에서 `npm install` 한 번이면 된다. 끝에 `postinstall`이 `llm` 폴더의 패키지도 `npm ci`로 설치한다(`llm/node_modules`). 질문하기가 `llm/src/index.ts`를 가져다 쓰고, 그 파일들이 쓰는 mysql2는 `llm/node_modules`에서 찾기 때문이다.
- 켜기: `npm run dev`. 파일을 고치면 서버가 저절로 다시 켜진다(`tsx watch src/index.ts`).
- 타입 검사: `npm run typecheck`(`tsc --noEmit`). `llm` 폴더의 파일도 함께 검사한다.
- 설정: `.env.example`을 `.env`로 복사해서 채운다. 이름마다 꼭 넣어야 하는지, 비우면 어떻게 되는지가 `.env.example`의 주석에 있다. `.env`는 저장소에 올리지 않는다.
- 서버는 기본으로 `127.0.0.1:3000`에서만 받는다(이 컴퓨터 안에서만). 다른 컴퓨터에서 붙어야 할 때만 `.env`에 `HOST=0.0.0.0`을 넣는다. 그러면 같은 망의 누구나 붙을 수 있고, 공용 Wi-Fi에서는 Windows 방화벽 허용 창이 뜬다.

## 파일 구조

`src` 폴더의 파일 11개다. 처음 읽을 때는 이 표의 순서로 읽는다(`src/index.ts` 맨 위 주석의 읽는 순서와 같다). 파일마다 맨 위 주석에 "하는 일"이 번호로 적혀 있고, 주소를 맡는 함수에는 "꺼내기 · 검사", "찾기", "보내기" 단계 표시가 있다. 바꿀 만한 값 바로 위에는 `// 바꾸려면:` 주석이 있다.

| 파일 | 맡은 주소나 일 | 옛 파일 |
| --- | --- | --- |
| `index.ts` | 서버를 켜고, 주소마다 담당 파일을 붙이고, 뒤에서 도는 두 작업을 시작한다. `GET /health` | `index.ts` |
| `common.ts` | DB 연결, 오류 응답 모양, 여러 파일이 함께 쓰는 기준(할인 중, 검증된 게임)·검사·응답 묶음 | `db.ts`, `errors.ts`, `serverLog.ts`, `shapes.ts` |
| `login.ts` | `GET /auth/steam`, `GET /auth/steam/return` (Steam으로 로그인) | `steamLogin.ts` |
| `user.ts` | `POST /enter`, `POST /users/{userId}/refresh`, Steam에서 보유 게임과 위시리스트 불러오기 | `enter.ts`, `refresh.ts`, `users.ts`, `steamSync.ts` |
| `games.ts` | `GET /deals`, `GET /games/{appId}`, `GET /games?q=` | `deals.ts`, `games.ts`, `search.ts` |
| `my.ts` | `GET /users/{userId}/wishlist`, `GET /users/{userId}/library` | `wishlist.ts`, `library.ts` |
| `recommend.ts` | `GET /users/{userId}/recommendations`, 추천 SQL 실행, 매칭 점수, 내 취향 태그 | `recommendations.ts`, `recommendSql.ts`, `matchPoints.ts` |
| `ask.ts` | `POST /users/{userId}/ask`, 질문하기의 게임 카드 | `ask.ts`, `gameCards.ts` |
| `steam.ts` | Steam Web API와 Steam 상점에 묻기, 요청 간격 지키기(`spacer`) | `steam.ts`, `throttle.ts` |
| `itad.ts` | ITAD에 묻기, 게임 정보(태그·회사·한국 상점 정보) 받아 저장하기 | `itad.ts` |
| `jobs.ts` | 뒤에서 도는 두 작업: 게임 정보 대기열(1분마다), 할인 갱신(기본 60분마다) | `dealRefresh.ts`, `infoQueue.ts` |

## 요청 하나가 흐르는 길: 입장하기(`POST /enter`)

1. **`index.ts`**: `express.json()`이 본문 JSON을 읽어 `req.body`에 넣고, `userRouter`가 `POST /enter`를 받는다.
2. **`user.ts` 꺼내기 · 검사**: `steamId`가 앞뒤 공백을 뗀 뒤 17자리 숫자인지 본다(아니면 400 `BAD_REQUEST`). 화면은 Steam 로그인(`login.ts`)으로 받은 17자리를 보내므로, 이 값을 Steam에 묻지 않고 그대로 쓴다.
3. **`user.ts` 찾기**: `findUser`가 `steam_user`에서 찾으면서 5분 규칙(`needs_sync`)도 SQL로 계산한다. 없으면 `steam.ts`의 `getPlayerSummary`로 닉네임과 사진을 받아 INSERT 한다(키가 없거나 Steam에 없는 계정이면 404).
4. **`user.ts` 불러오기**(키가 있고 5분 규칙에 걸릴 때): `syncLibrary`가 닉네임·사진을 고치고, `getOwnedGames`·`getWishlist`(`steam.ts`)로 받는다. 처음 보는 게임은 `prepareNewGames`가 이름과 평가(`steam.ts`의 `getStoreItems`)와 ITAD 번호(`itad.ts`의 `lookupItadIds`)를 트랜잭션 밖에서 미리 받는다. 그다음 `replaceLibrary`가 **한 트랜잭션**으로 새 게임 넣기 → 보유 게임 지우고 넣기 → 위시리스트 지우고 넣기 → `last_library_synced_at` 적기를 하고, `jobs.ts`의 `wakeInfoQueue`가 새 게임의 태그를 채우러 간다. 이미 있는 사용자가 Steam 실패(502)를 만나면 서버 창에 경고 한 줄을 남기고 DB 값으로 계속 간다.
5. **`user.ts` 보내기**: `findUserSummary`로 다시 읽어 새 사용자면 201, 아니면 200으로 답한다.
6. **오류**: 어느 단계에서든 `ApiError`를 던지면 `common.ts`의 `handleError`가 `{error, message}`로 바꿔 답한다. 그 밖의 오류는 500이고 서버 창에 `서버 오류 · …` 한 줄이 남는다.

다른 주소도 같은 모양이다: `index.ts` → 담당 파일의 주소 함수(꺼내기 · 검사 → 찾기 → 보내기) → 오류는 `common.ts`의 `handleError`.

## 꼭 알아 둘 규칙

- **추천 SQL 실행** (`recommend.ts`): 요청마다 `db/03_recommend.sql`을 읽어, 줄 맨 앞의 `WITH`부터 끝까지를 실행한다. 파일 앞부분의 SET 줄(기본값)은 실행하지 않는다. 같은 DB 연결에서 먼저 `SET @uid = ?, @cc = ?, @min_score = ?, @min_reviews = ?, @min_match = ?, @priority = ?, @app = ?, @page = ?, @only_discount = ?, @min_cut = ?, @max_cut = ?, @min_price = ?, @max_price = ?, @exclude_mature = 0, @kr_only = 0`(15개를 매번. 할인 조건은 화면이 쓰지 않아 `@only_discount`는 늘 0, 범위 넷은 늘 NULL)를 넣는다. @변수는 연결마다 따로 남기 때문이다. `@exclude_mature`(1이면 성인·미확인 게임 제외)와 `@kr_only`(1이면 한국어 지원 확인 게임만)는 늘 0(제한 없음)이다. SQL을 고치면 서버를 다시 켜지 않아도 다음 요청부터 바뀐다. 15개 말고 다른 `@변수`를 SQL에 쓰려면 `recommend.ts`도 같이 고친다. `WITH`로 시작하는 줄이 없으면 500이다.
- **매칭 점수** (`recommend.ts`): 게임 상세, 내 게임, 질문하기의 게임 카드는 같은 함수로 추천 SQL을 게임 하나씩(`@app`) 실행해 구한다. 기억해 두지 않고 요청마다 모든 게임을 한꺼번에(`Promise.all`) 구하며, DB 연결 묶음(10개)이 차례로 연결을 나눠 준다(실제 DB에서 보유 게임 119개의 `sort=MATCH`가 약 0.5초, 2026-11-24, 그때는 넷씩 구함). 추천 SQL이 그 게임에서 DB 오류를 내면 그 게임 점수만 `null`이다. 내 취향 태그 SQL(`TASTE_SQL`)은 `db/03_recommend.sql`의 취향 계산과 같아야 한다.
- **5분 규칙과 10초 규칙** (`user.ts`): 입장은 마지막으로 불러온 시각(`last_library_synced_at`, 불러오기가 성공했을 때만 적힘)이 5분이 지났거나 비었을 때만 Steam에 다시 묻는다. 새로고침은 같은 사용자가 10초 안에 다시 부르면 묻지 않는다(시각은 서버 메모리, 서버를 다시 켜면 비워짐).
- **닉네임과 프로필 사진** (`user.ts`, `steam.ts`): 새 사용자는 GetPlayerSummaries로 닉네임(`personaname`)과 사진 주소(`avatarfull`)를 먼저 받아 INSERT 한 번에 넣는다. 꼭 있어야 하는 값은 닉네임이다. 사진은 `https://`로 시작하고 500자 이하일 때만 `steam_user.profile_url`에 넣고, 아니면 빈 글자다. 응답의 `avatarUrl`은 이 칸에서 읽고(빈 글자이거나 `https://steamcommunity.com/`으로 시작하는 예전 값이면 `null`), `profileUrl`은 `steamId`로 만든다.
- **게임 정보 받기** (`itad.ts`의 `fetchGameInfo`): DB의 ITAD 번호를 읽고, 비었으면 Lookup으로 찾는다(다른 게임이 쓰는 번호면 ITAD에 없는 게임으로 다룸). ITAD 게임 정보를 받고, Steam 한국 상점 정보를 받은 뒤(실패해도 계속), **한 트랜잭션**으로 새 게임 넣기 → 빈 ITAD 번호 붙이기(`UPDATE IGNORE`, 바뀐 줄이 0이면 되돌림) → 게임 줄 고치기 → 태그 지우고 넣기 → 회사 지우고 넣기를 한다. 결과는 `saved`, `missing`(game 표에 있으면 확인한 시각만 적고 7일 뒤 다시), `failed`(아무것도 바꾸지 않음)다. 게임 상세와 게임 정보 대기열이 함께 쓴다.
- **Steam으로 로그인** (`login.ts`): 돌아온 값을 여섯 가지로 확인한다. `openid.mode`가 `id_res`, `op_endpoint`가 Steam 로그인 주소, `return_to`가 이 서버의 돌아올 주소, `claimed_id`가 Steam 계정 주소 모양이고 `identity`와 같음, `signed`에 필요한 이름이 모두 있음, 마지막으로 Steam에 `check_authentication`으로 물어 `is_valid:true`. 같은 이름의 값이 두 번 오면 실패다. 1~5번은 누구나 주소로 꾸밀 수 있어서 6번이 꼭 있어야 한다.
- **질문하기** (`ask.ts`): `llm` 폴더는 서버를 켤 때가 아니라 질문하기를 처음 쓸 때 `import()`로 불러오고, AI와 nl2sql 연결은 첫 질문 때 만들어 다시 쓴다. AI의 SQL은 `askQuestion`에 nl2sql 연결만 넘기므로 그 계정으로만 실행된다. `ask.ts`의 백엔드 계정 연결(`db`)은 게임 카드를 읽는 정해 둔 SQL에만 쓴다.
- **AI가 만든 SQL을 막는 세 겹**: ① 검사기(`llm/src/validate.ts`)가 문장 하나의 SELECT만, 허락한 8개 표·뷰만 통과시키고 `@`를 거부한다. ② nl2sql 계정(`db/04_nl2sql_setup.sql`)은 그 8개를 읽기만 할 수 있다. ③ `my_owned_game`, `my_wishlist` 뷰는 서버가 넣은 `@app_uid`의 줄만 보여 주고, 3초가 넘는 SELECT는 MySQL이 끊는다.
- **뒤에서 도는 작업** (`jobs.ts`): ITAD 키가 없으면 둘 다 하지 않는다.
  - 게임 정보 대기열: 정보를 받지 않은 게임을 보유 플레이시간이 긴 순으로, 그다음 받은 지 7일이 넘은 보유 게임과 위시리스트 게임을 다시 받는다. 서버를 켤 때, 1분마다, 불러오기 뒤에 돈다. 연달아 세 번 실패하면 그 차례를 멈춘다.
  - 할인 갱신: `DEAL_REFRESH_MINUTES`분마다(비었거나 숫자가 아니면 60, 0이면 끔) ITAD에서 한국 Steam 할인을 끝까지 받아 쪽마다 INSERT 문 하나로 덮어쓴다. 끝난 할인은 매번, 이번에 안 온 할인은 끝까지 받았을 때만 지운다(300쪽을 넘으면 멈춤). 그다음 빈 칸(성인 게임 여부, 한국어 이름·소개·한글 지원)을 game 줄, ITAD Lookup, Steam 한국 상점으로 채운다. 서버를 켤 때 마지막 갱신이 주기보다 오래됐으면 바로 한 번 돈다.
- **트랜잭션**: 두 곳뿐이다. 불러오기의 `replaceLibrary`(`user.ts`)와 게임 정보 저장의 `saveInfo`(`itad.ts`).
- **요청 간격과 시간 제한** (`steam.ts`의 `spacer`): Steam 요청 사이 0.4초, ITAD 요청 사이 0.32초. 둘 다 10초 안에 답이 없으면 실패로 본다.
- **지킬 것**: 키와 비밀번호는 `.env`에만 둔다. AI가 만든 SQL을 백엔드 계정으로 실행하는 길을 만들지 않는다. 사용자가 보낸 값과 밖에서 받은 값은 늘 SQL의 `?` 자리로 넣는다. "할인 중" 조건은 `common.ts`의 `ON_SALE` 한 곳에 두고 할인 표를 읽는 주소가 모두 쓴다. mysql2 연결에는 `charset: 'UTF8MB4_0900_AI_CI'`(없으면 @변수 비교에서 `Illegal mix of collations`), `decimalNumbers: true`, `dateStrings: ['DATE']`를 넣는다.

## 서버 창에 찍히는 줄

무슨 일이 있을 때마다 한 줄이 찍힌다. 비밀번호와 API 키는 찍지 않고, 사용자는 번호로만 찍는다. 자주 나는 오류에는 줄 끝에 `→ 해결: …` 한 마디가 붙는다(아래 "자주 나는 문제"의 첫 표).

| 언제 | 나오는 줄 |
| --- | --- |
| 켤 때 | `백엔드 실행 중: http://127.0.0.1:3000/health`, `DB 연결됨`. DB에 붙지 못하면 `DB 연결 안 됨: ECONNREFUSED · … → 해결: MySQL이 켜져 있는지 확인하세요` 같은 줄이 나오고, 서버는 꺼지지 않는다 |
| ITAD 키가 없을 때 켜면 | `ITAD_API_KEY가 없어서 게임 정보 대기열과 할인 갱신을 하지 않음` |
| 포트 3000을 못 열 때 | `백엔드를 켜지 못함 (포트 3000): EADDRINUSE … → 해결: 다른 창에서 백엔드가 이미 켜져 있습니다. 그 창을 끄세요` |
| 예상하지 못한 오류(화면에는 500) | `서버 오류 · GET /users/3/recommendations · ER_NO_SUCH_TABLE 1146 · Table 'steamjoa.game_tag' doesn't exist → 해결: 표가 없습니다. db/01부터 다시 실행하세요` 같은 줄. 주소의 `?` 뒤는 적지 않는다 |
| 입장 중 Steam 실패(이미 있는 사용자) | `입장 불러오기 실패: 사용자 N · DB에 있는 값으로 200 (synced false) · Steam 연결에 실패했습니다 (응답 429). … → 해결: 요청이 너무 많습니다. 잠시 후 저절로 다시 합니다` |
| 질문하기 | 요청마다 `질문하기 · 사용자 1 · 200 · 시도 1번 · 전체 1950ms`. 실패면 `실패 단계 …`, AI 서비스 오류면 `AI 503`(상태 코드만, 오류 원문은 적지 않음), 501이면 `까닭 …`이 붙는다. 예: `질문하기 · 사용자 1 · 502 LLM_ERROR · 시도 1번 · 실패 단계 generate · AI 503 · 전체 21631ms → 해결: Google 쪽 과부하예요. 잠시 후 다시 하세요` |
| 게임 정보 대기열 | 한 차례 끝에 `게임 정보 대기열: N개 (받음 N · ITAD에 없음 N · 실패 N)`. DB 오류면 `게임 정보 대기열: 게임 N · 오류 코드 번호 · … → 해결: …` |
| 할인 갱신 | 한 차례 끝에 `할인 갱신: N개 덮어씀 · N개 지움 (종료 시각 지남 N · 이번에 안 옴 N)`, 중간에 멈추면 `할인 갱신 실패 (3쪽 응답 429): … → 해결: 요청이 너무 많습니다. 잠시 후 저절로 다시 합니다` |
| ITAD 실패 | `ITAD 게임 정보 받기 실패 (게임 정보 응답 503): 게임 N는 다음에 다시 → 해결: 그 서비스 쪽 일시 문제입니다. 잠시 후 다시 합니다` 같은 경고. Lookup, 제목 검색, Steam 번호 찾기 실패도 같은 모양이다 |
| Steam으로 로그인 실패 | `Steam 로그인 확인 실패: 까닭` |

## 자주 나는 문제

서버 창에 찍힌 줄로 찾는다. 모르겠으면 `서버 오류 ·`나 `DB 연결 안 됨:`으로 시작하는 줄을 통째로 복사해 백엔드 담당에게 보낸다(명령 프롬프트에서는 마우스로 고른 뒤 오른쪽 클릭. 아무것도 고르지 않고 Ctrl+C를 누르면 서버가 꺼진다).

**줄 끝에 붙는 `→ 해결:` 한 마디**

| 줄에 이게 있으면 | 붙는 한 마디 | 붙는 줄 |
| --- | --- | --- |
| `ECONNREFUSED` | MySQL이 켜져 있는지 확인하세요 | `DB 연결 안 됨`, `서버 오류`, 게임 정보 대기열·할인 갱신·게임 상세 매칭 점수의 오류 줄 |
| `1045` (백엔드 계정) | .env의 DB_USER, DB_PASSWORD를 확인하세요 | 위와 같음 |
| `1045` (nl2sql 계정) | .env의 NL2SQL_DB_PASSWORD를 확인하세요. 04를 다시 실행하면 비밀번호가 바뀝니다 | `서버 오류 · POST /users/…/ask`, 질문하기 줄 |
| `1049` | DB가 없습니다. db/01 → 02 → 04를 실행하세요 | `DB 연결 안 됨`, `서버 오류` 등 |
| `1146` | 표가 없습니다. db/01부터 다시 실행하세요 | `DB 연결 안 됨`, `서버 오류` 등 |
| `EADDRINUSE` | 다른 창에서 백엔드가 이미 켜져 있습니다. 그 창을 끄세요 | `백엔드를 켜지 못함` |
| `Steam API 키 확인 필요` | .env의 STEAM_API_KEY를 확인하세요 | `입장 불러오기 실패` |
| `응답 401`, `응답 403` | .env의 ITAD_API_KEY를 확인하세요 (Steam이면 STEAM_API_KEY) | ITAD 실패 줄, `할인 갱신 실패`, `입장 불러오기 실패` |
| `응답 429` | 요청이 너무 많습니다. 잠시 후 저절로 다시 합니다 | 위와 같음 |
| `응답 없음`, `응답 5xx` | 그 서비스 쪽 일시 문제입니다. 잠시 후 다시 합니다 | 위와 같음 |
| `AI 503` | Google 쪽 과부하예요. 잠시 후 다시 하세요 | 질문하기 줄 |
| `AI 429` | AI 호출 한도 초과예요. 잠시 기다리거나 다른 키를 쓰세요 | 질문하기 줄 |
| `AI 400`, `AI 403` | .env의 LLM_API_KEY와 LLM_MODEL을 확인하세요 | 질문하기 줄 |
| `AI 시간 초과` | AI가 시간 안에 답하지 않았어요. 잠시 후 다시 하세요 | 질문하기 줄 |

**그 밖의 문제**

| 이런 글자가 보이면 | 이유 | 이렇게 한다 |
| --- | --- | --- |
| `ECONNREFUSED` | MySQL이 꺼져 있음 | Windows 검색 → "서비스" → `MySQL80` → 시작. 켜져 있는데도 나면 `.env`의 `DB_HOST`(보통 `localhost`)와 `DB_PORT`(보통 `3306`) 확인 |
| `Access denied for user ''@'localhost'` | `.env`를 못 읽음 | `backend\.env`가 있는지 확인. `.env.txt`면 이름 바꾸기(`ren backend\.env.txt .env`) |
| `… (using password: NO)` | 비밀번호 칸이 비어 있음 | `.env`의 `DB_PASSWORD` 채우고 서버 다시 켜기 |
| `1045` (`ER_ACCESS_DENIED_ERROR`) | `.env`의 DB 계정이나 비밀번호가 MySQL과 다름 | `DB_USER`(보통 `root`)와 `DB_PASSWORD`를 고치고 서버 다시 켜기 |
| `1049` (`ER_BAD_DB_ERROR`) | DB를 아직 안 만듦 | [README.md](../README.md)의 1단계 ①부터. 이미 만들었으면 `DB_NAME`이 `steamjoa`인지 확인 |
| `1146`, `1054`, `1267` | 표나 칸이 없음, 글자 비교 설정이 다름 | [README.md의 DB 다시 만들기](../README.md#db-다시-만들기) |
| `1064` | 최근에 고친 SQL 파일에 문법 오류 | 그 파일 확인. 모르겠으면 GitHub Desktop에서 Discard changes |
| `PROTOCOL_CONNECTION_LOST`, `ECONNRESET` | MySQL이 중간에 꺼짐 | MySQL을 켜면 다음 요청부터 저절로 다시 붙는다 |
| `EADDRINUSE` | 백엔드가 이미 다른 창에서 켜져 있음 | 먼저 켠 백엔드 창에서 Ctrl+C. 창을 못 찾으면 컴퓨터 다시 시작 |
| `응답 401`, `응답 403`(ITAD 경고), 입장 경고의 `Steam API 키 확인 필요` | `.env`의 `ITAD_API_KEY`나 `STEAM_API_KEY`가 틀림 | 키를 다시 복사해 넣고 서버 다시 켜기 |
| `응답 429` | 짧은 시간에 요청이 많았음 | 저절로 다시 한다. ITAD면 계정 이메일 인증을 했는지 확인 |
| `응답 없음` | 인터넷이 끊겼거나 그쪽 서버 문제(10초 안에 답이 없음) | 인터넷 확인. 저절로 다시 한다 |
| 질문하기가 계속 "준비 중", 서버 창에 `501 NOT_IMPLEMENTED · 시도 0번 · 까닭 …` | 질문하기 설정이 비었거나 잘못됨 | 까닭에 적힌 설정을 `.env`에 채우고 서버 다시 켜기([README.md](../README.md)의 3단계 ④) |
| 서버 창에 `까닭 llm 폴더를 불러오지 못함` | main을 받은 뒤 설치를 다시 안 함 | 이 폴더에서 `npm.cmd install --include=dev` → 서버 다시 켜기 |
| 질문하면 "서버에서 오류가 났습니다"이고 `서버 오류 · POST /users/…/ask` 줄에 `1045` | `NL2SQL_DB_PASSWORD`가 지금 비밀번호와 다름 | `.env`에 `NL2SQL_DB_PASSWORD` 줄이 **둘이면 아래 줄이 쓰인다**. 하나만 남기고, 따옴표나 값 뒤 메모를 뺀다. 그래도 안 되면 `db/04_nl2sql_setup.sql`을 다시 하고 새 비밀번호를 넣는다 |
| 같은 줄에 `1142`나 `1146` | `04_nl2sql_setup.sql`을 아직 안 했거나 DB를 새로 만든 뒤 다시 안 함 | `db/04_nl2sql_setup.sql`을 다시 하고 새 비밀번호를 넣는다 |
| 질문하면 "AI가 제대로 답하지 않았어요" | AI 서비스가 실패함(과부하, 한도 초과, 키나 모델 문제, 시간 초과) | 서버 창 질문하기 줄의 `AI …`와 `→ 해결:`을 본다 |
| VS Code에 빨간 줄(`implicitly has an 'any' type`) | 개발용 부품이 없음 | 이 폴더에서 `npm.cmd install --include=dev` → VS Code에서 Ctrl+Shift+P → `Developer: Reload Window` |

## 시험할 때

- 키 없이 더미 DB로 시험할 때는 DB에 이미 있는 사용자(더미 1~5번, `76561198000000001`~`76561198000000005`)로만 입장할 수 있다.
- 실제 데이터 파일(`02_real_data.sql`)에는 받은 때에 따라 사용자가 들어 있을 수도, 없을 수도 있다. 들어 있으면 그 사용자로 키 없이 입장할 수 있고([README.md](../README.md)의 2단계 ③), 없거나 다른 계정으로 들어가려면 `STEAM_API_KEY`가 있어야 한다. DB에 없는 사용자는 입장할 때 Steam에서 받기 때문이다.
- 더미 DB로 시험할 때는 `DEAL_REFRESH_MINUTES=0`으로 둔다. 진짜 ITAD 키로 켜면 더미 할인이 진짜 할인으로 바뀌고, 게임 정보 대기열이 받은 지 7일이 넘은 더미 보유·위시리스트 게임도 ITAD에 다시 묻는다.
- 키 없이 Steam 흐름을 볼 가짜 Steam 서버는 지금 저장소에 없다(`db/mock-api.mjs`는 2026-11-26에 지웠다). 키가 없으면 위처럼 DB에 이미 있는 사용자로만 입장한다.
