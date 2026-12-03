# 스팀조아

Steam에서 오래 한 게임으로 취향을 계산해, 아직 안 가진 게임을 이유와 함께 추천하는 웹 서비스다.
DB 설계 텀프로젝트이고, 과제 유형은 통합형(확장형 A 웹 서비스 + 확장형 B NL2SQL)이다.
설계 이유와 평가 결과는 [최종 보고서](docs/스팀조아_보고서.pdf)에 정리했다.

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
| 입장 · Steam 로그인 | Steam으로 로그인하면 보유 게임, 플레이 시간, 위시리스트를 불러온다. 새로고침으로 다시 불러온다 |
| 맞춤 추천 | 플레이한 게임의 태그 · 회사와 플레이 시간으로 취향을 계산해, 매칭 50점 이상인 게임을 이유와 함께 보인다 |
| 할인 목록 | 한국 Steam에서 지금 할인 중인 검증된 게임(긍정 평가 80% 이상, 리뷰 500개 이상)만 보인다 |
| 게임 검색 · 상세 | 제목으로 게임을 찾고(DB에 없으면 ITAD), 상세에서 게임 정보, 할인, 내 매칭 점수를 본다 |
| 위시리스트 | Steam 위시리스트를 할인 중인 게임부터 지금 할인과 함께 본다 |
| 내 게임 | 보유 게임을 많이 한 순, 최근 2주에 많이 한 순, 매칭 점수 순으로 본다 |
| 자연어 질문 | 한국어로 물으면 AI가 SQL을 만들고, 검사한 뒤 읽기 전용 계정으로 실행해 결과를 보인다 |

한국어 지원만 보기, 성인 게임 숨기기, 추천의 "할인 중만 보기"는 서버가 아니라 화면이 받은 목록을 거른다.

## 팀

| 이름 | 담당 | 폴더 |
| --- | --- | --- |
| 김영진 | 백엔드, 속성 설계 | `backend/` |
| 김형민 | DB, 추천 SQL | `db/` |
| 박진수 | 프론트엔드 | `frontend/` |
| 김준식 | LLM, NL2SQL | `llm/` |

## 문서

| 문서 | 내용 |
| --- | --- |
| [docs/스팀조아_보고서.pdf](docs/스팀조아_보고서.pdf) | 최종 보고서: DB 설계와 정규형, 추천 SQL, NL2SQL 보안과 평가, 한계와 향후 과제 |
| [docs/api.md](docs/api.md) | API 명세서: 주소 12개의 보낼 것, 받는 것, 오류 |
| [backend/README.md](backend/README.md) | 서버 파일 11개, 설계 규칙, 자주 나는 문제 |
| [db/README.md](db/README.md) | SQL 파일 실행 순서, 테스트, 실제 데이터 수집 |
| [llm/README.md](llm/README.md) | NL2SQL 흐름, SQL 검사와 세 겹 방어, 모델 바꾸기, Level 1 · 2 · 3 평가 |
| [frontend/README.md](frontend/README.md) | 화면 실행, 서버 주소, 화면 파일 |
| [docs/스팀조아_발표.pptx](docs/스팀조아_발표.pptx) | 최종 발표 자료 |

## 처음 실행하는 순서

준비물: Node.js 22.12 이상, MySQL 8.0(8.0.19 이상).

### 더미 데이터로 켜기

1. 저장소 폴더에서 DB를 만들고 표와 더미 데이터를 넣는다. 비밀번호는 MySQL root 비밀번호다. 표 구조가 바뀌면 이 명령을 다시 실행한다.

   ```bash
   mysql -u root -p -e "CREATE DATABASE IF NOT EXISTS steamjoa CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"
   mysql -u root -p --default-character-set=utf8mb4 steamjoa < db/01_schema.sql
   mysql -u root -p --default-character-set=utf8mb4 steamjoa < db/02_dummy_data.sql
   ```

2. `backend/.env.example`을 `backend/.env`로 복사하고 `DB_PASSWORD`만 채운다.
3. `backend`와 `frontend` 폴더에서 창을 하나씩 열어 각각 `npm install` → `npm run dev`를 실행한다.
4. <http://localhost:5173/?steamId=76561198000000001> 을 열면 더미 1번 사용자로 입장한다.

### 내 Steam 계정으로 (선택)

Steam 키는 <https://steamcommunity.com/dev/apikey>, ITAD 키는 <https://isthereanydeal.com/apps/my/> 에서 받아 `backend/.env`의 `STEAM_API_KEY`, `ITAD_API_KEY`에 넣고, Steam 개인정보 설정의 "게임 세부 정보"를 공개로 둔다. 서버를 다시 켜고 첫 화면에서 "Steam으로 로그인"을 누른다.

### 질문하기 켜기 (선택)

읽기 전용 계정 `nl2sql`을 만들고, `backend/.env`에 아래 세 줄을 넣은 뒤 서버를 다시 켠다. Gemini 키는 <https://aistudio.google.com> 에서 받는다.

```bash
mysql -u root -p -t --default-character-set=utf8mb4 steamjoa < db/04_nl2sql_setup.sql
```

```ini
LLM_API_KEY=받은 AI 키
NL2SQL_DB_USER=nl2sql
NL2SQL_DB_PASSWORD=04 결과 표의 generated password
```

실제 데이터(SteamID, 보유 게임)는 개인정보라 `.env`(키와 비밀번호)와 함께 저장소에 올리지 않는다.

문제가 생기면 [backend/README.md의 자주 나는 문제](backend/README.md#자주-나는-문제)를 본다.
