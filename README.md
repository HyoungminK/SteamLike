# 스팀조아

Steam에서 오래 한 게임으로 취향을 계산해, 아직 안 가진 게임을 이유와 함께 추천하는 서비스입니다. 할인 중인 게임은 추천 점수에 가산점을 받고, 지금 할인 중인 게임만 모아 볼 수도 있습니다.
DB 설계 텀프로젝트 (MySQL 8.0 · 확장형 A 웹 서비스 + 확장형 B NL2SQL).

```mermaid
flowchart LR
  A["화면 (프론트)<br/>frontend/<br/>localhost:5173"] -->|API 요청| B["서버 (백엔드)<br/>backend/<br/>localhost:3000"]
  B --> C[("DB (MySQL)<br/>steamjoa")]
  B -. 키가 있을 때만 .-> D["Steam"]
  B -. 키가 있을 때만 .-> E["ITAD (할인 정보)"]
```

## 기능

| 기능 | 하는 일 |
| --- | --- |
| 입장·Steam 로그인 | Steam으로 로그인하면 Steam에서 보유 게임, 플레이 시간, 위시리스트를 불러온다. 새로고침으로 다시 불러온다 |
| 맞춤 추천 | 내가 플레이한 게임의 태그·회사와 플레이 시간으로 취향을 계산해, 매칭 점수 50점 이상인 게임을 이유와 함께 보인다. 취향·평가·할인율·낮은 가격·마감 임박 우선으로 바꿔 본다 |
| 할인 목록 | 한국 Steam에서 지금 할인 중인 게임. 제목·태그·가격·할인율로 거르고 할인율·가격·평가·마감 순으로 정렬한다 |
| 게임 검색·상세 | 제목으로 전체 게임을 찾고, 상세에서 게임 정보와 할인, 내 매칭 점수를 본다 |
| 위시리스트 | Steam 위시리스트의 게임을 지금 할인과 함께 본다 |
| 내 게임 | 보유 게임을 많이 한 순, 최근 2주에 한 순, 매칭 점수 순으로 본다 |
| 자연어 질문 | 한국어로 물으면 AI가 SQL을 만들고, 검사한 뒤 읽기 전용 계정으로 실행해 결과를 보인다 |

## 팀과 담당

| 이름 | 담당 |
| --- | --- |
| 김영진 | 백엔드, 속성 설계 |
| 김형민 | DB, 추천 SQL |
| 박진수 | 프론트엔드 |
| 김준식 | LLM·NL2SQL |

## 폴더와 담당

| 폴더 | 담당 | 들어가는 것 |
| --- | --- | --- |
| `backend/` | 백엔드 | Node.js + TypeScript API 서버: 추천, 동기화(Steam·ITAD), NL2SQL 실행 |
| `frontend/` | 프론트엔드 | React 화면 |
| `db/` | SQL·DB | 스키마, 더미 데이터, 추천 쿼리, 테스트, 실제 데이터 수집기 |
| `llm/` | LLM | NL2SQL 프롬프트, SQL 검사, Level 1·2·3 비교 |
| `docs/` | 모두 | API 명세서(`api.md`) |

## 문서 안내

| 문서 | 읽는 사람 | 내용 |
| --- | --- | --- |
| [docs/api.md](docs/api.md) | 모두 | API 명세서: 주소 12개의 보낼 것, 받는 것, 오류 |
| [backend/README.md](backend/README.md) | 백엔드 | 서버 파일 11개, 요청이 흐르는 길, 서버 창에 찍히는 줄, 자주 나는 문제 |
| [db/README.md](db/README.md) | DB | SQL 파일 순서, 테스트, 실제 데이터 수집 |
| [llm/README.md](llm/README.md) | LLM | NL2SQL 모듈과 비교 실험 |
| [frontend/README.md](frontend/README.md) | 프론트 | 화면 파일, 실행, 서버 주소 |

`docs/`에는 실제 SteamID나 보유 게임 목록이 보이는 캡처를 올리지 않는다.

## 처음 실행하는 순서

Windows 기준이에요. 순서만 보면 이래요. 자세한 것은 아래 1~3단계에 있어요.

1. DB를 만들고 `db/01_schema.sql` → `db/02_dummy_data.sql`(또는 실제 데이터) → (질문하기를 쓰면) `db/04_nl2sql_setup.sql` 순서로 넣는다
2. `backend/.env.example`을 `backend/.env`로 복사해서 `DB_PASSWORD`를 채운다
3. `backend`에서 `npm install` → `npm run dev` (백엔드, http://localhost:3000)
4. `frontend`에서 `npm install` → `npm run dev` (화면, http://localhost:5173)
5. 화면에서 Steam으로 로그인한다 (더미 손님은 주소 뒤에 `?steamId=17자리`를 붙여 입장한다)

| 단계 | 하면 볼 수 있는 것 | 필요한 것 |
| --- | --- | --- |
| [1단계](#1단계-더미-데이터로-화면-보기) | 가짜 손님으로 모든 화면 (그림 없음) | MySQL, Node.js |
| [2단계](#2단계-실제-데이터로-보기-키-없이) | **실제 게임**으로 추천·할인·그림 | 1단계 + 실제 데이터 파일 |
| [3단계](#3단계-내-steam-계정으로-써-보기) | **내 Steam 계정**으로 내 추천, 최신 할인 | 2단계 + 내 API 키 2개 |

> [!TIP]
> 화면을 만드는 사람(프론트)은 **2단계까지면 충분해요.** 키 없이도 실제 게임 이름, 그림 주소, 추천 이유가 다 나와요.
> 주소마다 보낼 것과 받는 것은 [docs/api.md](docs/api.md)에 있어요.

### 준비물 (한 번만)

| 프로그램 | 받는 곳 | 메모 |
| --- | --- | --- |
| Node.js **22 이상** | [nodejs.org](https://nodejs.org) (LTS) | 설치 후 `node -v`로 확인 |
| MySQL **8.0** | [MySQL Installer](https://dev.mysql.com/downloads/installer/) | 설치할 때 정한 **root 비밀번호**를 기억해 두세요 |
| GitHub Desktop | [desktop.github.com](https://desktop.github.com) | |

**명령 프롬프트 여는 법** (이 문서의 명령은 전부 여기서 실행해요)
1. GitHub Desktop → **Repository → Show in Explorer**로 저장소 폴더를 열어요.
2. 탐색기 위쪽 **주소창을 클릭**하고 `cmd`를 입력한 뒤 Enter를 눌러요.
3. 저장소 폴더에서 명령 프롬프트가 열려요. 앞부분이 `...\SteamLike>`로 끝나면 맞아요.

> [!TIP]
> `npm` 대신 **`npm.cmd`**를 쓰세요. PowerShell의 "스크립트를 실행할 수 없으므로" 오류를 피할 수 있어요.

### 1단계: 더미 데이터로 화면 보기

**① DB 만들고 더미 데이터 넣기.** 명령 프롬프트(저장소 폴더)에서 한 줄씩 실행해요. 비밀번호를 물으면 MySQL root 비밀번호를 넣어요.

```bat
set MYSQL="C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe"
%MYSQL% -u root -p -e "CREATE DATABASE IF NOT EXISTS steamjoa CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"
%MYSQL% -u root -p --default-character-set=utf8mb4 steamjoa < db\01_schema.sql
%MYSQL% -u root -p --default-character-set=utf8mb4 steamjoa < db\02_dummy_data.sql
```
조용히 끝나면 성공이에요. `set` 줄은 창을 새로 열 때마다 다시 해야 해요. DB 테스트는 [db/README.md](db/README.md)에 있어요.

**② 백엔드 설정 파일(`.env`) 만들기**
```bat
copy backend\.env.example backend\.env
notepad backend\.env
```
메모장에서 **`DB_PASSWORD=` 뒤에 MySQL 비밀번호만** 적고 저장(Ctrl+S)해요. 1·2단계에서는 **키 칸은 비워 두세요.** 이름마다 무엇인지는 `.env.example`의 주석에 있어요.

서버는 `backend/.env` 하나만 읽는다(질문하기의 AI 키와 nl2sql 비밀번호도 여기서 `llm` 쪽으로 넘긴다). `llm/.env`는 `llm` 폴더에서 `npm run ask`나 `npm run eval`을 따로 돌릴 때만 쓴다. 넣을 이름은 각 폴더의 `.env.example`(`backend/.env.example`, `llm/.env.example`)에 있다.

> [!WARNING]
> **`.env.example`이 아니라 `.env`를 고쳐야 해요.** `.env.example`은 GitHub에 올라가는 빈 양식이에요. GitHub Desktop의 Changes에 `.env.example`이 뜨면 잘못 고친 거예요 → 오른쪽 클릭 → Discard changes.

**③ 백엔드 켜기**
```bat
cd backend
npm.cmd install --include=dev
npm.cmd run dev
```
`백엔드 실행 중: http://127.0.0.1:3000/health`과 `DB 연결됨`이 나오면 성공이에요. **이 창은 켜 둬요.**

**④ 프론트 켜기** (새 명령 프롬프트 창). 위의 "명령 프롬프트 여는 법"으로 창을 하나 더 열고:
```bat
cd frontend
npm.cmd install
npm.cmd run dev
```
`Local: http://localhost:5173/`이 나오면 브라우저에서 그 주소를 열어요.

**⑤ 입장.** 첫 화면에는 **Steam으로 로그인** 버튼만 있어요. 더미 손님으로는 Steam에 로그인할 수 없으니, 브라우저 주소창에 **`http://localhost:5173/?steamId=76561198000000001`** (더미 1번 손님)을 넣어요.

| 이렇게 나오면 정상 | |
| --- | --- |
| 위쪽 이름 | **전략 마니아** (더미 1번 손님의 닉네임) |
| 맞춤 추천 | 15개, 1위 **Frostline Dominion** |
| 위시리스트 | 7개 |
| 질문하기 | "준비 중" (AI 키가 없어서예요. 켜는 법은 3단계 ④) |
| 며칠 뒤 할인이 줄어듦 | 더미 할인은 넣은 때부터 5시간~13일 뒤에 끝나고, 끝난 할인은 목록에서 빠져요. 1단계 ①을 다시 하면 돌아와요 |

### 2단계: 실제 데이터로 보기 (키 없이)

**① 실제 데이터 넣기**
- **DB 담당에게 `02_real_data.sql`을 직접 받아요.** GitHub에는 없어요. 실제 사용자 정보가 들어 있어서 올리면 안 돼요.
- 2026-11-13 전에 받은 파일은 새 `01_schema.sql`과 맞지 않아요(닉네임 칸이 없음). 새 파일을 받아요.
- 받은 파일을 오른쪽 클릭 → **경로로 복사**(Windows 10은 Shift+오른쪽 클릭)한 뒤, 아래 명령의 `받은파일경로` 자리에 붙여 넣어요.

```bat
set MYSQL="C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe"
%MYSQL% -u root -p --default-character-set=utf8mb4 steamjoa < db\01_schema.sql
%MYSQL% -u root -p --default-character-set=utf8mb4 steamjoa < 받은파일경로
```
> [!NOTE]
> `01_schema.sql`은 표를 **전부 지우고 새로** 만들어요. 더미로 돌아가고 싶으면 1단계 ①을 다시 하면 돼요.

**② 백엔드 다시 켜기.** `.env`의 **키 칸은 비워 둔 채로** 백엔드를 껐다 켜요(Ctrl+C → `npm.cmd run dev`). 프론트는 그대로 둬도 돼요.

**③ 파일 속 손님으로 입장.** 입장할 SteamID를 DB에서 꺼내요.
```bat
%MYSQL% -u root -p steamjoa -e "SELECT user_id, steam_id FROM steam_user"
```
나온 17자리 `steam_id`를 1단계 ⑤처럼 주소 뒤에 붙여 `http://localhost:5173/?steamId=17자리`를 열어요.
결과가 비어 있으면 받은 파일에 사용자가 없는 거예요. 키 없이는 입장할 수 없으니 [3단계](#3단계-내-steam-계정으로-써-보기)로 가요.

| 이렇게 나오면 정상 | |
| --- | --- |
| 맞춤 추천 | 실제 게임 이름으로 추천과 이유가 나옴 |
| 게임 그림 | 게임마다 Steam 그림이 나옴 |
| 할인 목록 | 실제 할인. 데이터를 모은 날 기준이라 조금 오래됐어요 |

> [!NOTE]
> 키가 없으면 서버가 Steam에 못 가요. 새 손님은 Steam에서 닉네임을 받아야 만들 수 있어서, **DB에 없는 SteamID로 입장하면 "Steam 계정을 찾지 못했습니다"**가 나와요. 내 계정으로 보려면 3단계를 해요.

### 3단계: 내 Steam 계정으로 써 보기

2단계를 먼저 해 두세요(실제 데이터가 DB에 있어야 해요).

**① 내 API 키 2개 받기**

| 키 | 받는 곳 | 주의 |
| --- | --- | --- |
| Steam | [steamcommunity.com/dev/apikey](https://steamcommunity.com/dev/apikey) | 도메인 칸은 아무거나(예: `localhost`) |
| ITAD | [isthereanydeal.com/apps](https://isthereanydeal.com/apps/) → **Register App** | **계정 이메일 인증 필수.** 안 하면 5분에 100번쯤에서 막혀요 |

`backend\.env`의 `STEAM_API_KEY=`, `ITAD_API_KEY=` 뒤에 붙여 넣고 저장해요.

**잘 들어갔는지 확인** (backend 폴더에서)
```bat
node -e "require('dotenv').config(); const e=process.env; console.log('DB_USER=['+e.DB_USER+']','비밀번호:',!!e.DB_PASSWORD,'Steam키:',!!e.STEAM_API_KEY,'ITAD키:',!!e.ITAD_API_KEY)"
```
`DB_USER=[root]`이고 나머지가 모두 `true`면 돼요.

**② Steam 공개 설정.** Steam → 내 프로필 → **프로필 편집 → 개인정보 설정**
- **내 프로필: 공개**
- **게임 세부 정보: 공개** ("친구만"이면 안 돼요)
- **"플레이 시간을 항상 비공개로 유지"는 체크 해제**

**③ 켜고 입장**
1. 백엔드를 껐다 켜요(Ctrl+C → `npm.cmd run dev`).
2. 몇 분 뒤 서버 창에 `할인 갱신: N개 …`가 나와요. 한국 Steam 할인을 전부(성인 게임 포함) 새로 받는 중이에요.
3. 프론트 첫 화면에서 **Steam으로 로그인**을 눌러요. Steam 사이트에서 로그인하면 내 SteamID로 돌아와 입장해요. 위쪽에 **내 Steam 닉네임**이 나오면 성공이에요.
   - 로그인 대신 1단계 ⑤처럼 주소 뒤에 내 17자리 SteamID를 붙여도 돼요. Steam 프로필 주소가 `…/profiles/7656…`이면 그 17자리 숫자예요.
4. **1~2분 뒤** 맞춤 추천을 다시 열어요. 내 게임의 태그를 채우는 시간이에요.

**④ 질문하기 켜기 (선택).** 자연어 질문 탭은 AI 키와 읽기 전용 DB 계정이 있어야 켜져요. 없으면 "준비 중"이 나오고, 다른 기능은 그대로 써요.

1. 읽기 전용 계정 `nl2sql`을 만들어요(저장소 폴더에서, 창을 새로 열었으면 1단계 ①의 `set` 줄부터). 표의 `generated password` 칸 글자가 비밀번호예요. 이 명령을 다시 하면 비밀번호가 바뀌어요.
   ```bat
   %MYSQL% -u root -p -t --default-character-set=utf8mb4 steamjoa < db\04_nl2sql_setup.sql
   ```
2. AI 키를 받아요. Gemini는 [aistudio.google.com](https://aistudio.google.com)에서 무료로 받아요.
3. `backend\.env`에 넣고 저장해요. 비밀번호는 **따옴표 없이 그대로** 붙여 넣어요.
   ```
   LLM_API_KEY=받은 키
   NL2SQL_DB_USER=nl2sql
   NL2SQL_DB_PASSWORD=1에서 나온 비밀번호
   ```
   - 이 이름의 줄이 `.env`에 이미 있으면 그 줄을 고쳐요. 같은 이름이 두 줄이면 **아래 줄**이 쓰여요.
   - 값 뒤에 메모를 붙이지 않아요. 메모는 윗줄에 `#`으로 써요.
4. 백엔드를 껐다 켜고 자연어 질문 탭에서 "내가 가장 오래 한 게임 5개"를 물어요. 서버 창에 `질문하기 · 사용자 … · 200`이 나오면 성공이에요.

`llm` 폴더의 부품은 backend에서 `npm.cmd install`을 할 때 함께 설치돼요. 따로 할 일은 없어요. main을 받은 뒤 이것을 빼먹어도 백엔드는 켜지고, 질문하기만 "준비 중"이 돼요.

### 끄기
켜 둔 창마다 **Ctrl+C**를 눌러요. `일괄 작업을 끝내시겠습니까 (Y/N)?`가 나오면 `Y` → Enter. 창을 닫아도 꺼져요.

### DB 다시 만들기
표가 없거나(1146), 칸이 없거나(1054), 글자 비교 설정이 다를 때(1267) 해요. **DB 내용이 모두 지워지고 새로 들어가요.** 입장했던 사용자는 다시 입장하면 돼요.

백엔드를 먼저 끄고(Ctrl+C), 저장소 폴더의 명령 프롬프트에서 한 줄씩 실행해요. 비밀번호를 물으면 MySQL root 비밀번호를 넣어요.
```bat
set MYSQL="C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe"
%MYSQL% -u root -p -e "DROP DATABASE IF EXISTS steamjoa; CREATE DATABASE steamjoa CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"
%MYSQL% -u root -p --default-character-set=utf8mb4 steamjoa < db\01_schema.sql
%MYSQL% -u root -p --default-character-set=utf8mb4 steamjoa < db\02_dummy_data.sql
```
- 실제 데이터를 쓰고 있었으면 마지막 줄의 `db\02_dummy_data.sql` 자리에 받은 `02_real_data.sql`의 경로를 넣어요(2단계 ①).
- 질문하기를 쓰고 있었으면 3단계 ④의 1(`04_nl2sql_setup.sql`)도 다시 해요. 비밀번호가 바뀌니 `.env`의 `NL2SQL_DB_PASSWORD`도 새 값으로 고쳐요.
- 백엔드를 다시 켜서 `DB 연결됨`이 나오고 화면에서 입장이 되면 끝이에요.

## 막혔을 때

서버 창(백엔드)에 찍힌 줄로 찾는 문제는 [backend/README.md의 자주 나는 문제](backend/README.md#자주-나는-문제)에 있어요.

| 이런 글자가 보이면 | 이유 | 이렇게 해요 |
| --- | --- | --- |
| `npm error Missing script: "dev"` | 폴더가 틀림 | `backend`나 `frontend` 폴더 **안에서** 실행 |
| `스크립트를 실행할 수 없으므로` | PowerShell 보안 설정 | `npm` 대신 `npm.cmd` |
| `지정된 파일을 찾을 수 없습니다` | 파일 위치가 틀림 | 파일을 명령 프롬프트 창으로 **끌어다 놓으면** 경로가 자동으로 들어가요 |
| 입장하면 "Steam 계정을 찾지 못했습니다" (키 없음) | 키가 없으면 DB에 없는 새 손님을 만들 수 없음 | 1단계 ⑤나 2단계 ③의 SteamID로 입장하거나 3단계 |
| 서버 창에 `Unknown column 'nickname'` | 닉네임 칸이 생기기 전에 만든 DB | 표 구조가 바뀌면 DB를 01 → 02 → 04로 새로 만든다 (위 **DB 다시 만들기**) |
| `Field 'nickname' doesn't have a default value` | 닉네임 칸이 생기기 전에 만든 `02_real_data.sql` | DB 담당에게 새 파일 받기 |
| 입장하면 "Steam 프로필의 게임 정보가 비공개로 설정되어 있습니다", 게임 0개 (키 있음) | Steam 게임 정보가 비공개 | 3단계 ② 공개 설정 |
| 브랜치를 바꿨더니 `.env`나 `node_modules`가 사라짐 | 그 브랜치에 그 파일들이 올라가 있음 | 내 브랜치로 돌아와서 `.env` 다시 만들고 `npm.cmd install --include=dev` |
| 게임 그림 대신 첫 글자만 나와요 | 그림 주소가 없고 Steam에도 그 게임 그림이 없음(더미 게임은 지어낸 번호) | 더미 데이터에서는 정상이에요. 실제 데이터에서는 Steam 그림이 나와요 |

그래도 안 되면 **명령 프롬프트 화면을 그대로 캡처해서** 단톡방에 올려 주세요. `.env` 내용(비밀번호·키)은 올리지 마세요.

## 올리면 안 되는 것

`.env`(API 키·비밀번호), `node_modules/`, `02_real_data.sql`과 `raw/`(실제 SteamID·보유 게임). `.gitignore`가 막고 있지만, **이미 한 번 올라간 파일은 계속 올라가요.** 커밋 전에 Changes 목록을 꼭 보세요.
키를 실수로 올렸으면 먼저 그 키를 폐기하고 새로 받는다. 커밋에서 지워도 기록에는 남는다.

## 데이터

- 시연은 팀 노트북 DB의 실제 데이터로 해요.
- 실제 데이터(SteamID, 보유 게임)는 개인정보라 저장소에 올리지 않아요. `02_real_data.sql`과 `raw/`는 `.gitignore`가 막아요.
- 저장소만으로 돌려 보려면 `db/`의 더미 데이터(`02_dummy_data.sql`)를 써요(위 1단계). 자세한 것은 [db/README.md](db/README.md)에 있어요.

## 제출물

- 소스 코드: 이 저장소
- 결과보고서와 발표 자료: LMS로 따로 제출해요
