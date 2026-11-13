# 스팀조아

> 처음이면 [START_HERE.md](START_HERE.md)부터 보세요.

Steam에서 오래 한 게임으로 취향을 계산해, 지금 할인 중인 게임을 이유와 함께 추천하는 서비스입니다.
DB 설계 텀프로젝트 (MySQL 8.0 · 확장형 A 웹 서비스 + 확장형 B NL2SQL).

## 폴더와 담당

| 폴더 | 담당 | 들어가는 것 |
| --- | --- | --- |
| `backend/` | 백엔드 | Node.js + TypeScript API 서버: 추천, 동기화(Steam·ITAD), NL2SQL 실행 |
| `frontend/` | 프론트엔드 | React 화면 |
| `db/` | SQL·DB | 스키마, 더미 데이터, 추천 쿼리, 테스트, 실제 데이터 수집기 |
| `llm/` | LLM | NL2SQL 프롬프트, SQL 검사, Level 1·2·3 비교 |
| `docs/` | 모두 | 보고서 자료, 실행 화면 캡처, ERD |

## 처음 한 번

1. `git clone https://github.com/<저장소 주인 아이디>/steamjoa.git`
2. DB를 만들고 테스트한다: `db/README.md` 순서대로 (더미 데이터에서 테스트 65개 PASS)
3. 키가 필요한 폴더는 `.env.example`을 `.env`로 복사해서 채운다

## 바뀐 점 (2026-11-13): 사용자 닉네임

- `steam_user`에 `nickname`(Steam 닉네임)과 `profile_url`(Steam 프로필 사진 주소, `GetPlayerSummaries`의 `avatarfull`)이 생겼다. 둘 다 NOT NULL 칸이다. 사진을 쓸 수 없으면 `profile_url`은 빈 글자로 둔다.
- 새 사용자는 백엔드가 Steam에서 닉네임을 받아야 만들 수 있다. 사진은 없어도 만든다. **백엔드 `.env`에 `STEAM_API_KEY`가 없으면 DB에 없는 SteamID로는 입장할 수 없다** (404). 이미 DB에 있는 사용자는 키가 없어도 입장한다.
- 입장·내 정보·새로고침 응답에 `nickname`, `profileUrl`이 더해졌다 (`docs/api.md`). 닉네임 칸 이름은 DB 칸과 같은 `nickname`이다.
- 표 구조가 바뀌면 DB를 01 → 02 → 04로 새로 만든다. 이 칸이 생기기 전에 만든 `02_real_data.sql`은 새 `01_schema.sql` 다음에 넣으면 ERROR 1364가 나므로 수집기로 다시 만든다.

## 작업 규칙

- `main`에 바로 push하지 않는다. 작업마다 가지를 만들고 Pull Request로 합친다.
- 가지 이름은 `feat/할-일`, `fix/고칠-것`, `docs/문서`처럼 영어 소문자와 `-`로 쓴다.
- PR은 다른 팀원 1명이 보고 합친다. `db/01_schema.sql`을 바꾸는 PR은 SQL·DB 담당이 본다.
- PR을 올리면 GitHub Actions가 `db/` 테스트를 자동으로 돌린다. 빨간 X가 뜨면 합치지 않는다.

## 올리면 안 되는 것

`.env`(API 키·비밀번호), `02_real_data.sql`과 `raw/`(실제 SteamID·보유 게임). `.gitignore`가 막고 있다.
키를 실수로 올렸으면 먼저 그 키를 폐기하고 새로 받는다. 커밋에서 지워도 기록에는 남는다.
