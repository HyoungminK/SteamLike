# 스팀조아 실행 가이드 (팀원용)

> Windows 기준이에요. 처음부터 끝까지 따라 하면 **내 컴퓨터에서 스팀조아 화면**이 떠요.
> 막히면 맨 아래 [막혔을 때](#7-막혔을-때)부터 보세요. 서버 창에 `서버 오류` 블록이 뜨면 [서버 창에 오류가 뜨면](#8-서버-창에-오류가-뜨면)을 보세요.

## 한눈에 보기

```mermaid
flowchart LR
  A["화면 (프론트)<br/>frontend/<br/>localhost:5173"] -->|API 요청| B["서버 (백엔드)<br/>backend/<br/>localhost:3000"]
  B --> C[("DB (MySQL)<br/>steamjoa")]
  B -. 키가 있을 때만 .-> D["Steam"]
  B -. 키가 있을 때만 .-> E["ITAD (할인 정보)"]
```

| 폴더 | 담당 | 여기서만 작업해요 |
| --- | --- | --- |
| `frontend/` | 프론트 | React 화면 |
| `backend/` | 백엔드 | API 서버, Steam·ITAD 연결 |
| `db/` | DB | 스키마, 더미 데이터, 추천 SQL, 테스트, 수집기 |
| `llm/` | LLM | 질문하기(NL2SQL) |
| `docs/` | 모두 | 명세서(`api.md`), 보고서 자료 |

**어디까지 할까요?**

| 단계 | 하면 볼 수 있는 것 | 필요한 것 |
| --- | --- | --- |
| [1단계](#2-1단계-더미-데이터로-화면-보기) | 가짜 손님으로 모든 화면 (그림 없음) | MySQL, Node.js |
| [2단계](#3-2단계-실제-데이터로-보기-키-없이) | **실제 게임**으로 추천·할인·그림 주소 | 1단계 + 실제 데이터 파일 |
| [3단계](#4-3단계-내-steam-계정으로-써-보기) | **내 Steam 계정**으로 내 추천, 최신 할인 | 2단계 + 내 API 키 2개 |

> [!TIP]
> 화면을 만드는 사람(프론트)은 **2단계까지면 충분해요.** 키 없이도 실제 게임 이름, 그림 주소, 추천 이유가 다 나와요.
> 화면마다 부를 API와 쓸 칸은 [docs/frontend-guide.md](docs/frontend-guide.md)에 모아 뒀어요.

---

## 0. main이 새로 정리됐어요: 다 같이 새로 시작해요

브랜치에 `.env`(키·비밀번호)나 `node_modules`가 올라간 경우가 있어서, 브랜치를 바꾸면 다른 사람 파일이 지워지는 문제가 있었어요. **깨끗한 main에서 새로 시작**해요.

1. **내 작업 파일만 따로 복사**해 둬요. 예: 바탕화면에 `내작업` 폴더. `.env`도 따로 복사해요.
2. 컴퓨터에 있는 저장소 폴더는 **이름을 바꿔요.** 예: `SteamLike_backup_1106`. 지우지 말고 일단 두세요.
3. GitHub Desktop → **File → Clone repository** → SteamLike를 새로 받아요.
4. **Current branch → New branch**로 main에서 새 브랜치를 만들어요. 이름 예: `feat/frontend`, `feat/db-algorithm`
5. 1번에서 복사해 둔 작업 파일을 **내 폴더**에 넣어요(위 표).
6. Changes 목록에 **`.env`, `node_modules`, `02_real_data.sql`이 없는지** 보고 커밋 → Push해요.
7. 다 되면 **Pull Request**로 main에 올려요.

> [!IMPORTANT]
> **다른 사람 브랜치로 바꾸지 마세요.** 남의 작업은 main으로 받아요(**Branch → Update from main**). 브랜치를 바꾸는 순간 내 `.env`와 `node_modules`가 덮어써지거나 지워질 수 있어요.

---

## 1. 준비물 (한 번만)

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

---

## 2. 1단계: 더미 데이터로 화면 보기

### ① DB 만들고 더미 데이터 넣기
명령 프롬프트(저장소 폴더)에서 한 줄씩 실행해요. 비밀번호를 물으면 MySQL root 비밀번호를 넣어요.

```bat
set MYSQL="C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe"
%MYSQL% -u root -p -e "CREATE DATABASE IF NOT EXISTS steamjoa CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"
%MYSQL% -u root -p --default-character-set=utf8mb4 steamjoa < db\01_schema.sql
%MYSQL% -u root -p --default-character-set=utf8mb4 steamjoa < db\02_dummy_data.sql
```
조용히 끝나면 성공이에요. `set` 줄은 창을 새로 열 때마다 다시 해야 해요.

### ② 백엔드 설정 파일(`.env`) 만들기
```bat
copy backend\.env.example backend\.env
notepad backend\.env
```
메모장에서 **`DB_PASSWORD=` 뒤에 MySQL 비밀번호만** 적고 저장(Ctrl+S)해요. 1·2단계에서는 **키 칸은 비워 두세요.**

> [!WARNING]
> **`.env.example`이 아니라 `.env`를 고쳐야 해요.** `.env.example`은 GitHub에 올라가는 빈 양식이에요. GitHub Desktop의 Changes에 `.env.example`이 뜨면 잘못 고친 거예요 → 오른쪽 클릭 → Discard changes.

### ③ 백엔드 켜기
```bat
cd backend
npm.cmd install --include=dev
npm.cmd run dev
```
`백엔드 실행 중: http://localhost:3000/health (HOST=127.0.0.1)`이 나오면 성공이에요. **이 창은 켜 둬요.**

### ④ 프론트 켜기 (새 명령 프롬프트 창)
위의 "명령 프롬프트 여는 법"으로 창을 하나 더 열고:
```bat
cd frontend
npm.cmd install
npm.cmd run dev
```
`Local: http://localhost:5173/`이 나오면 브라우저에서 그 주소를 열어요.

### ⑤ 입장
SteamID 칸에 **`76561198000000001`** (더미 1번 손님)

| 이렇게 나오면 정상 | |
| --- | --- |
| 위쪽 이름 | **전략 마니아** (더미 1번 손님의 닉네임) |
| 맞춤 추천 | 10개, 1위 **Frostline Dominion** |
| 위시리스트 | 7개 |
| 질문하기 | "준비 중" (AI 키가 없어서예요. 켜는 법은 3단계 ④) |
| "할인 종료"가 많이 보임 | 더미 데이터 날짜가 지나서 그래요. 정상이에요 |

---

## 3. 2단계: 실제 데이터로 보기 (키 없이)

### ① 실제 데이터 넣기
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

### ② 백엔드 다시 켜기
`.env`의 **키 칸은 비워 둔 채로** 백엔드를 껐다 켜요(Ctrl+C → `npm.cmd run dev`). 프론트는 그대로 둬도 돼요.

### ③ 파일 속 손님으로 입장
입장할 SteamID를 DB에서 꺼내요.
```bat
%MYSQL% -u root -p steamjoa -e "SELECT user_id, steam_id FROM steam_user"
```
나온 17자리 `steam_id`를 프론트 입장 칸에 넣어요.

| 이렇게 나오면 정상 | |
| --- | --- |
| 맞춤 추천 | 실제 게임 이름으로 추천과 이유가 나옴 |
| 게임 그림 | 응답에 `bannerUrl`(그림 주소)이 들어 있음 |
| 할인 목록 | 실제 할인. 데이터를 모은 날 기준이라 조금 오래됐어요 |

> [!NOTE]
> 키가 없으면 서버가 Steam에 못 가요. 새 손님은 Steam에서 닉네임을 받아야 만들 수 있어서, **DB에 없는 SteamID로 입장하면 "Steam 계정을 찾지 못했습니다"**가 나와요. 내 계정으로 보려면 3단계를 해요.

---

## 4. 3단계: 내 Steam 계정으로 써 보기

2단계를 먼저 해 두세요(실제 데이터가 DB에 있어야 해요).

### ① 내 API 키 2개 받기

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

### ② Steam 공개 설정
Steam → 내 프로필 → **프로필 편집 → 개인정보 설정**
- **내 프로필: 공개**
- **게임 세부 정보: 공개** ("친구만"이면 안 돼요)
- **"플레이 시간을 항상 비공개로 유지"는 체크 해제**

### ③ 켜고 입장
1. 백엔드를 껐다 켜요(Ctrl+C → `npm.cmd run dev`).
2. 몇 분 뒤 서버 창에 `할인 갱신: N개 …`가 나와요. 한국 Steam 할인을 전부(성인 게임 포함) 새로 받는 중이에요.
3. 프론트에서 **내 SteamID**로 입장해요. 위쪽에 **내 Steam 닉네임**이 나오면 성공이에요.
   - 내 SteamID: Steam 프로필 주소가 `…/profiles/7656…`이면 그 17자리 숫자예요. `…/id/이름/`이면 그 주소를 통째로 넣어도 돼요.
   - SteamID를 넣는 대신 첫 화면의 **Steam으로 로그인** 버튼을 눌러도 돼요. Steam 사이트에서 로그인하면 내 SteamID로 돌아와 입장해요.
4. **1~2분 뒤** 맞춤 추천을 다시 열어요. 내 게임의 태그를 채우는 시간이에요.

### ④ 질문하기 켜기 (선택)
자연어 질문 탭은 AI 키와 읽기 전용 DB 계정이 있어야 켜져요. 없으면 "준비 중"이 나오고, 다른 기능은 그대로 써요.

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

---

## 5. 끄기
켜 둔 창마다 **Ctrl+C**를 눌러요. `일괄 작업을 끝내시겠습니까 (Y/N)?`가 나오면 `Y` → Enter. 창을 닫아도 꺼져요.

---

## 6. 앞으로 매일

| 언제 | 할 일 |
| --- | --- |
| 작업 시작 전 | **Fetch origin** → main이 바뀌었으면 **Branch → Update from main** |
| 커밋 전 | Changes에 `.env`, `node_modules`, `02_real_data.sql`이 **없는지** 확인 |
| 작업이 끝나면 | Push → **Pull Request**로 main에 올리기(팀원 1명이 보고 합쳐요) |
| 브랜치 바꾸기 전 | 켜 둔 서버를 먼저 끄기. **다른 사람 브랜치로는 바꾸지 않기** |

---

## 7. 막혔을 때

| 이런 글자가 보이면 | 이유 | 이렇게 해요 |
| --- | --- | --- |
| `npm error Missing script: "dev"` | 폴더가 틀림 | `backend`나 `frontend` 폴더 **안에서** 실행 |
| `스크립트를 실행할 수 없으므로` | PowerShell 보안 설정 | `npm` 대신 `npm.cmd` |
| `Access denied for user ''@'localhost'` | `.env`를 못 읽음 | `backend\.env`가 있는지 확인. `.env.txt`면 이름 바꾸기(`ren backend\.env.txt .env`) |
| `… (using password: NO)` | 비밀번호 칸이 비어 있음 | `.env`의 `DB_PASSWORD` 채우고 서버 다시 켜기 |
| `포트 3000을 열지 못해서 백엔드가 켜지지 않았어요` | 서버가 이미 켜져 있음 | 먼저 켠 백엔드 창에서 Ctrl+C로 끄고 다시 |
| `지정된 파일을 찾을 수 없습니다` | 파일 위치가 틀림 | 파일을 명령 프롬프트 창으로 **끌어다 놓으면** 경로가 자동으로 들어가요 |
| 입장하면 "Steam 계정을 찾지 못했습니다" (키 없음) | 키가 없으면 DB에 없는 새 손님을 만들 수 없음 | 1단계 ⑤나 2단계 ③의 SteamID로 입장하거나 3단계 |
| 서버 창에 `Unknown column 'nickname'` | 닉네임 칸이 생기기 전에 만든 DB | 표 구조가 바뀌면 DB를 01 → 02 → 04로 새로 만든다 (8장의 **DB 다시 만들기**) |
| `Field 'nickname' doesn't have a default value` | 닉네임 칸이 생기기 전에 만든 `02_real_data.sql` | DB 담당에게 새 파일 받기 |
| 입장하면 `isPrivate: true`, 게임 0개 (키 있음) | Steam 게임 정보가 비공개 | 3단계 ② 공개 설정 |
| 서버 창에 `응답 429` | ITAD 요청 한도 초과 | ITAD 이메일 인증. 몇 분 기다리면 자동으로 다시 해요 |
| VS Code에 빨간 줄(`implicitly has an 'any' type`) | 개발용 부품이 없음 | backend에서 `npm.cmd install --include=dev` → VS Code에서 Ctrl+Shift+P → `Developer: Reload Window` |
| 브랜치를 바꿨더니 `.env`나 `node_modules`가 사라짐 | 그 브랜치에 그 파일들이 올라가 있음 | 내 브랜치로 돌아와서 `.env` 다시 만들고 `npm.cmd install --include=dev` |
| 그림이 안 나와요 | 프론트에 그림 표시 기능이 아직 없음 | 프론트 작업 목록에 있어요 |
| 질문하기가 계속 "준비 중" | 질문하기 설정이 비었음 | 서버 창의 `501 NOT_IMPLEMENTED · 까닭 …`에 적힌 설정을 `.env`에 채우고 서버 다시 켜기 (3단계 ④) |
| 서버 창에 `까닭 llm 폴더 패키지가 설치되지 않음` | main을 받은 뒤 backend에서 설치를 다시 안 함 | backend에서 `npm.cmd install --include=dev` → 서버 다시 켜기 |
| 질문하면 "준비 중"이고 서버 창에 `nl2sql 계정으로 DB에 접속하지 못함(오류 번호 1045)` | `NL2SQL_DB_PASSWORD`가 지금 비밀번호와 다름 | `.env`에 `NL2SQL_DB_PASSWORD` 줄이 **둘이면 아래 줄이 쓰여요**. 하나만 남기기. 따옴표나 값 뒤 메모가 있으면 빼기. 그래도 안 되면 3단계 ④의 1을 다시 하고 새 비밀번호를 넣기 |
| 질문하면 "준비 중"이고 서버 창에 `nl2sql 계정의 권한이나 뷰가 없음` | `04_nl2sql_setup.sql`을 아직 안 했거나 DB를 새로 만든 뒤 다시 안 함 | 3단계 ④의 1을 다시 하고 새 비밀번호를 넣기 |
| 질문하면 "AI가 제대로 답하지 않았어요" | AI 키가 틀렸거나 무료 사용 한도를 넘음 | 키 확인. 한도면 잠시 뒤 다시 |

그래도 안 되면 **명령 프롬프트 화면을 그대로 캡처해서** 단톡방에 올려 주세요. `.env` 내용(비밀번호·키)은 올리지 마세요.

---

## 8. 서버 창에 오류가 뜨면

백엔드 서버 창(명령 프롬프트)에 문제가 생기면 이런 **블록**이 떠요.

```
──────── 서버 오류 ────────
언제: 11-18 14:05:12
어디: GET /users/3/recommendations (화면에는 500 SERVER_ERROR로 답함)
무엇: DB에 백엔드가 쓰는 표가 없어요 (MySQL 1146)
원인: DB를 덜 만들었거나, 01_schema.sql을 실행하기 전의 옛 DB예요
해결: START_HERE.md의 "DB 다시 만들기"대로 01 → 02 → 04를 다시 실행하세요
자세히: Table 'game_tag' doesn't exist
────────────────────────
```

| 줄 | 뜻 |
| --- | --- |
| `언제` | 오류가 난 시각(월-일 시:분:초) |
| `어디` | 오류가 난 곳. 화면의 요청이면 요청 주소예요. 괄호 안은 화면에 어떻게 답했는지예요 |
| `무엇` | 무슨 일이 났는지. 괄호 안은 오류 번호예요 |
| `원인` | 왜 났는지 |
| `해결` | **이것만 하면 돼요** |
| `자세히` | MySQL이 준 설명이나 오류 코드. 백엔드 담당이 볼 내용이에요 |

- 제목이 `서버 알림`(노란색)이면 할 일이 없거나 저절로 풀리는 일이에요. `서버 오류`는 빨간색이에요.
- 같은 오류가 1분 안에 또 나면 블록을 다시 찍지 않아요. 대신 1분마다 `위와 같은 오류가 1분 동안 N번 더 났어요` 한 줄만 찍어요.
- 백엔드를 켜면 DB를 확인해서 `DB 연결 확인: 표 9개 모두 있음`이 나와요. 이게 정상이에요. DB에 문제가 있으면 블록이 뜨지만 서버는 꺼지지 않아요. 고친 뒤 껐다 켜요.
- 블록에는 비밀번호, API 키, SteamID, 닉네임이 찍히지 않게 되어 있어요.

### 자주 나는 오류

| `무엇` 줄에 이게 보이면 | 원인 | 이렇게 해요 |
| --- | --- | --- |
| `ECONNREFUSED` | MySQL이 꺼져 있음 | Windows 검색 → "서비스" → `MySQL80` → 시작. 켜져 있는데도 나면 `.env`의 `DB_HOST`(보통 `localhost`)와 `DB_PORT`(보통 `3306`) 확인 |
| `MySQL 1045` | `.env`의 DB 계정이나 비밀번호가 MySQL과 다름 | `.env`의 `DB_USER`(보통 `root`)와 `DB_PASSWORD` 고치고 백엔드 다시 켜기 |
| `MySQL 1049` | DB를 아직 안 만듦 | 1단계 ①부터. 이미 만들었으면 `.env`의 `DB_NAME`이 `steamjoa`인지 확인 |
| `MySQL 1146` | DB를 덜 만들어서 표가 없음 | 아래 **DB 다시 만들기** |
| `MySQL 1146`인데 `자세히`에 `#sql`이 보임 | `db/03_recommend.sql`을 v5 SQL로 바꿔 끼워서 난 MySQL 버그 | GitHub Desktop에서 `db/03_recommend.sql` 오른쪽 클릭 → Discard changes (원래 파일로 되돌리기) |
| `MySQL 1054` | 옛 구조로 만든 DB라서 칸이 없음 | 아래 **DB 다시 만들기** |
| `MySQL 1267` | DB의 글자 비교 설정(콜레이션)이 다름 | 아래 **DB 다시 만들기** |
| `MySQL 1690` (서버 알림) | 추천 SQL의 알려진 문제. Steam 평점이 50% 미만인 게임에서 나요 | 할 일 없음. 그 게임의 매칭 점수만 비고 나머지는 정상이에요. 추천 SQL 담당이 고칠 예정 |
| `MySQL 1064` | 최근에 고친 SQL 파일에 문법 오류 | 그 파일 확인. 모르겠으면 GitHub Desktop에서 Discard changes |
| `PROTOCOL_CONNECTION_LOST`, `ECONNRESET` | MySQL이 중간에 꺼짐 | MySQL을 켜면 다음 요청부터 저절로 다시 붙어요 |
| `EADDRINUSE` | 백엔드가 이미 다른 cmd 창에서 켜져 있음 | 먼저 켠 백엔드 창에서 Ctrl+C. 창을 못 찾으면 컴퓨터 다시 시작 |
| `ITAD가 API 키를 받아 주지 않았어요`, `Steam이 API 키를 받아 주지 않았어요` | `.env`의 `ITAD_API_KEY`나 `STEAM_API_KEY`가 틀림 | 3단계 ①에서 키를 다시 복사해 넣고 백엔드 다시 켜기 |
| `너무 자주 물어서 잠시 막혔어요 (429)` (서버 알림) | 짧은 시간에 요청이 많았음 | 할 일 없음. 잠시 뒤 저절로 다시 해요. ITAD면 이메일 인증을 했는지 확인 |
| `대답하지 않았어요` (서버 알림) | 인터넷이 끊겼거나 그쪽 서버 문제 | 인터넷 확인. 잠시 뒤 저절로 다시 해요 |
| `예상하지 못한 오류예요` | 아직 모르는 원인 | 아래 **모르겠으면** |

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
- 백엔드를 다시 켜서 `DB 연결 확인: 표 9개 모두 있음`이 나오면 끝이에요.

### 모르겠으면
블록을 **`──────── 서버 오류 ────────`부터 `────────────────────────`까지 통째로 복사**해서 백엔드 담당에게 보내 주세요.
- 명령 프롬프트에서 복사: 마우스로 끌어서 고른 뒤 **오른쪽 클릭**. (아무것도 고르지 않고 Ctrl+C를 누르면 서버가 꺼져요.)
- 블록 아래에 `위와 같은 오류가 … 더 났어요` 줄이 있으면 그 줄도 함께 보내 주세요.

## 절대 올리면 안 되는 것
- `.env` (API 키, DB 비밀번호)
- `node_modules/`
- `02_real_data.sql`, `raw/` (실제 사용자 데이터)

`.gitignore`가 막아 주지만, **이미 한 번 올라간 파일은 계속 올라가요.** 커밋 전에 Changes 목록을 꼭 보세요.
