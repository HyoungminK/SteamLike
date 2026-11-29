# backend

Node.js + TypeScript(Express) API 서버다. 주소마다 보낼 것과 받는 것은 [docs/api.md](../docs/api.md), 처음 켜는 순서는 [README.md](../README.md#처음-실행하는-순서)에 있다.

## 실행

- `npm install`: `llm` 폴더의 패키지도 함께 설치한다. 질문하기가 `llm/src`를 가져다 쓴다.
- `npm run dev`: <http://127.0.0.1:3000> 에서 켠다. 파일을 고치면 저절로 다시 켜진다.
- `npm run typecheck`: 타입 검사. `llm/src`의 파일도 함께 본다.
- `.env`: `.env.example`을 복사해 채운다. 이름마다 뜻과 기본값은 `.env.example`의 주석에 있다.

## 파일

`src`의 11개 파일이다. 표의 순서가 읽는 순서다.

| 파일 | 맡은 주소나 일 |
| --- | --- |
| `index.ts` | 서버 켜기, 주소마다 담당 파일 붙이기, 뒤에서 도는 두 작업 시작, `GET /health` |
| `common.ts` | DB 연결, 오류 응답, 함께 쓰는 기준(할인 중, 검증된 게임)과 값 검사, 응답 묶음 |
| `login.ts` | `GET /auth/steam`, `GET /auth/steam/return` (Steam으로 로그인) |
| `user.ts` | `POST /enter`, `POST /users/{userId}/refresh`, Steam에서 보유 게임과 위시리스트 불러오기 |
| `games.ts` | `GET /deals`, `GET /games/{appId}`, `GET /games?q=` |
| `my.ts` | `GET /users/{userId}/wishlist`, `GET /users/{userId}/library` |
| `recommend.ts` | `GET /users/{userId}/recommendations`, 추천 SQL 실행, 매칭 점수, 내 취향 태그 |
| `ask.ts` | `POST /users/{userId}/ask`, 질문하기의 게임 카드 |
| `steam.ts` | Steam Web API와 Steam 상점에 묻기, 요청 간격 지키기(`spacer`) |
| `itad.ts` | ITAD에 묻기, 게임 정보(태그, 회사, 한국 상점 정보)를 받아 저장하기 |
| `jobs.ts` | 뒤에서 도는 두 작업: 게임 정보 대기열(1분마다), 할인 갱신(기본 60분마다) |

## 설계 규칙

- 사용자가 보낸 값은 늘 SQL의 `?` 자리로 넣는다. ORDER BY에는 정렬 이름 표(`DEAL_ORDER_BY`, `LIBRARY_ORDER_BY`)의 글만 넣는다.
- 추천 SQL(`db/03_recommend.sql`)은 DB 연결 하나를 빌려 `SET @변수` 15개를 넣고 같은 연결로 실행한다. @변수가 연결마다 따로 남기 때문이다.
- 트랜잭션은 두 곳이다: 불러오기의 `replaceLibrary`(`user.ts`), 게임 정보 저장의 `saveInfo`(`itad.ts`). 바깥 API는 트랜잭션 밖에서 미리 부른다.
- 바깥 API(Steam, ITAD)는 정해진 때만 부른다: 입장(마지막 불러오기에서 5분이 지났을 때), 새로고침(같은 사용자는 10초에 한 번), 게임 상세(받은 지 7일이 지났을 때), 게임 검색(DB에 없거나 "더 찾기"일 때), 게임 정보 대기열(1분마다), 할인 갱신(60분마다).
- 질문하기에서 AI가 만든 SQL은 읽기 전용 `nl2sql` 계정으로만 실행한다. 검사기(`llm/src/validate.ts`), 계정 권한, `my_*` 뷰(`db/04_nl2sql_setup.sql`)의 세 겹으로 막는다.
- 오류는 `ApiError`로 던지면 `handleError`(`common.ts`)가 상태 코드와 `{error, message}`로 답한다. 서버 창에는 한 줄을 남기고, 자주 나는 오류에는 끝에 `→ 해결:` 한 마디를 붙인다.

## 자주 나는 문제

서버 창에 찍힌 줄로 찾는다.

| 줄에 보이는 것 | 까닭 | 할 일 |
| --- | --- | --- |
| `ECONNREFUSED` | MySQL이 꺼져 있음 | MySQL을 켠다. 켜져 있으면 `.env`의 `DB_HOST`, `DB_PORT`를 본다 |
| `1045` | DB 계정이나 비밀번호가 틀림 | `.env`의 `DB_USER`, `DB_PASSWORD`를 고친다. 질문하기 줄이면 `NL2SQL_DB_PASSWORD`(04를 다시 하면 바뀜) |
| `1049` | DB가 없음 | [README.md](../README.md#처음-실행하는-순서)의 명령으로 DB를 만든다. `DB_NAME`도 본다 |
| `1146`, `1054` | 표나 칸이 없음(예전 구조의 DB) | `db/01_schema.sql`부터 다시 넣는다 |
| `EADDRINUSE` | 포트 3000을 다른 창의 백엔드가 쓰고 있음 | 먼저 켠 백엔드 창을 끈다 |
| `응답 401`, `응답 403`, `Steam API 키 확인 필요` | API 키가 틀림 | `.env`의 `ITAD_API_KEY`나 `STEAM_API_KEY`를 고치고 서버를 다시 켠다 |
| `응답 429` | 짧은 시간에 요청이 많았음 | 기다리면 저절로 다시 한다 |
| `501 NOT_IMPLEMENTED` (질문하기 줄) | 질문하기 설정이 비었거나 틀림 | 그 줄의 `까닭`에 적힌 대로 `.env`를 채우고 서버를 다시 켠다 |
