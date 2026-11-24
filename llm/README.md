# llm

NL2SQL: 질문 → SQL 만들기 → 검사 → 실행 (담당: LLM)

- 실행 전 검사: 문장 하나, SELECT(또는 WITH … SELECT)만, 허용한 8개 테이블·뷰만, `@`가 있으면 거부, LIMIT이 없으면 붙임
- 허용 목록: my_owned_game, my_wishlist, game, discounted_game, tag, game_tag, company, game_company
- 기준 SQL 11개(Level 1·2·3)는 `db/05_tests.sql`의 45~55번에 있다. LLM이 만든 SQL의 결과 행 수를 이것과 비교한다

설정은 `.env.example`을 `.env`로 복사해서 채운다. `.env`는 저장소에 올리지 않는다.

## 처음 한 번

Node.js 18.18 이상이 필요하다.

```bash
cd llm
npm install
cp .env.example .env      # LLM_API_KEY, NL2SQL_DB_PASSWORD 채우기
npm test                  # DB·키 없이 도는 테스트 (검사기 + 흐름)
npm run ask -- "친구랑 같이 할 만한 2만원 이하 게임"
npm run eval              # 기준 SQL 11개와 비교 → eval/results/ 에 표 저장
```

DB는 `db/README.md` 순서대로 01 → 02(더미) → 04를 넣어 둔다. LLM 쪽은 **nl2sql 읽기 전용 계정만** 쓴다.

## 흐름

```
질문 ─▶ ① LLM: 시스템 프롬프트(스키마·규칙·용어) + 질문 → {answerable, sql, reason}
          │ answerable=false → "DB로 답할 수 없음"과 이유를 돌려줌
          ▼
       ② 검사기 validateSql ── 거부 ─▶ 오류를 LLM에게 알려 주고 한 번 더 (최대 1회)
          ▼ LIMIT 붙인 SQL
       ③ nl2sql 계정으로 실행 (SET @app_uid → 3초 제한 → SQL → SET @app_uid = NULL)
          │ MySQL 오류 ─▶ 오류를 LLM에게 알려 주고 한 번 더
          ▼
       결과 표 + LLM의 한 줄 설명
```

## 파일

| 파일 | 하는 일 |
| --- | --- |
| `src/index.ts` | 백엔드가 가져다 쓰는 입구 |
| `src/nl2sql.ts` | `askQuestion()`: 위 흐름 전체 |
| `src/validate.ts` | 실행 전 SQL 검사기 |
| `src/run.ts` | nl2sql 계정 연결 풀, `@app_uid` 순서대로 실행, 태그 목록 읽기 |
| `src/prompt.ts` | 시스템 프롬프트 `basic`(DDL만) · `full`(열 의미·용어·태그·예시) |
| `src/llm-client.ts` | Gemini · Claude · OpenAI 호출 (fetch, SDK 없음) |
| `src/schema.ts` | 허용 8개 객체와 열 설명 (04의 GRANT와 같아야 함) |
| `src/tag-ko.ts` | 영어 태그 → 한국어 이름, 한국어 표현 → 태그 힌트 (화면에서도 쓸 수 있음) |
| `eval/questions.json` | 기준 SQL 11개 (05_tests.sql에서 옮김) |
| `eval/eval.ts` | Level 1·2·3 × 프롬프트 정확도 평가 |
| `eval/ask.ts` | 질문 하나 해 보기 (시연용) |
| `test/` | 검사기 테스트, 흐름 테스트 |

## 모델 바꾸기

`.env`의 세 줄만 바꾼다. 코드는 그대로다.

```bash
LLM_PROVIDER=gemini     LLM_MODEL=gemini-3.1-flash-lite   # 기본. 안정판, 무료 등급, 빠름
LLM_PROVIDER=anthropic  LLM_MODEL=claude-sonnet-5-5       # 비교용. 유료 ($2 / $10 per 1M 토큰)
LLM_PROVIDER=openai     LLM_MODEL=gpt-4.1-mini            # 비교용. 이름은 OpenAI 문서에서 확인
```

**기본 모델을 gemini-3.1-flash-lite로 고른 이유** (2026년 11월, 실제로 호출해 보고 정함)

| 모델 | 결과 |
| --- | --- |
| gemini-3.8-flash | 무료 등급에서 생각 정도를 low로 줄여도 60초 안에 응답 없음 |
| gemini-2.5-flash | 404 "새 사용자에게 더 이상 제공되지 않음" |
| **gemini-3.1-flash-lite** | **약 5초에 응답, "협동 태그가 붙은 할인 게임" 정답(13행)** |

- 무료 등급으로 개발·평가·시연을 모두 할 수 있다.
- 안정판이라 평가를 다시 돌려도 결과가 흔들리지 않는다.
- 주의: 무료 등급에서는 입력과 출력이 Google 모델 개선에 쓰일 수 있다. 더미 데이터와 게임 질문만 다루고, 실제 SteamID 같은 개인 정보는 넣지 않는다.

**응답 속도·대기 시간 설정 (선택)**: `.env`에 `LLM_THINKING=low`(생각 정도: minimal | low | medium | high, 모델마다 지원 값이 다름)와 `LLM_TIMEOUT_MS=60000`(최대 대기 ms)을 넣을 수 있다.

**`.env`를 고쳤는데 반영이 안 될 때**: 터미널에서 `source .env`를 실행한 적이 있으면 그 값이 남아 `.env`보다 우선한다. 새 터미널을 열거나 `unset LLM_MODEL` 등으로 지운다.

**비교 모델로 claude-sonnet-5-5를 둔 이유**

- 평가 한 번(질문 11개 × 프롬프트 2종, 고치기 포함)에 몇백 원 수준이다.
- Gemini보다 정확도가 높게 나오면, 보고서에 "정확도와 비용의 트레이드오프"로 쓸 수 있다.

모델마다 평가를 돌리면 `eval/results/`에 모델 이름이 붙은 표가 따로 남는다. 이 표들로 모델을 비교할 수 있다.

## 백엔드에서 쓰기

`backend/`에서 이 폴더를 가져다 쓴다. 예: `backend/package.json`에 `"steamjoa-llm": "file:../llm"`을 넣거나, tsx로 상대 경로를 import 한다.

```ts
import { askQuestion, createGenerator, configFromEnv, createNl2SqlPool, dbConfigFromEnv, loadTagNames } from 'steamjoa-llm';

const nl2sqlPool = createNl2SqlPool(dbConfigFromEnv());   // NL2SQL_DB_USER / NL2SQL_DB_PASSWORD
const generator = createGenerator(configFromEnv());        // LLM_PROVIDER / LLM_MODEL / LLM_API_KEY
const tagNames = await loadTagNames(nl2sqlPool);           // 서버 켤 때 한 번 (태그가 바뀌면 다시)

// POST /api/ask  { question }
app.post('/api/ask', async (req, res) => {
  const result = await askQuestion({
    question: req.body.question,
    uid: req.session.userId,            // 로그인한 사용자 번호. 절대 요청 본문에서 받지 않는다
    country: req.session.country ?? 'KR',
    pool: nl2sqlPool, generator, tagNames,
  });
  res.json(result); // { status: 'ok' | 'unanswerable' | 'failed', message, sql, columns, rows, gameIds, attempts }
});
```

- `pool`에는 **반드시 nl2sql 계정 풀**을 넘긴다. root 풀을 넘기면 권한 방어가 사라진다.
- 화면에는 `rows`를 표로, `message`(LLM의 한 줄 설명)와 `sql`을 함께 보여 주면 "어떻게 답을 찾았는지"가 드러난다.

### 게임 번호로 받기 (`gameIds`)

게임 목록을 답한 질문이면 `result.gameIds`에 게임 번호(`steam_app_id`) 목록이 들어 있다. 백엔드는 이 번호로 자기 쪽 게임 카드(제목·그림·가격·매칭 점수)를 그리면 된다.

| 질문 | `gameIds` | `columns` |
|---|---|---|
| "70% 넘게 할인하는 RPG" | `[1091500, 292030, …]` (결과 순서 그대로) | `steam_app_id, title, sale_price, discount_rate` |
| "내 위시리스트 몇 개야?" | `[]` (게임 목록이 아님) | `games` |
| 답할 수 없음·실패 | `[]` | `[]` |

- 순서는 SQL 결과 순서(할인율 순, 플레이시간 순 등) 그대로이고, 중복은 빠진다.
- 프롬프트 규칙 6이 게임 목록이면 첫 열에 `steam_app_id`를 넣게 한다. LLM이 빠뜨리면(제목 열은 있는데 번호 열이 없음) 한 번 더 요청한다. 그래도 안 되면 표(`columns`, `rows`)는 그대로 주고 `gameIds`만 빈 목록이 된다.
- `columns`에도 `steam_app_id`가 들어 있다. 표를 그대로 화면에 보여 준다면 백엔드에서 이 열을 빼고 보내면 된다.

```ts
// backend/src/ask.ts 의 성공 응답 예시
const idCol = result.columns.findIndex((c) => c.toLowerCase() === 'steam_app_id');
res.json({
  question: result.question,
  message: result.message,
  sql: result.sql,
  gameIds: result.gameIds,                                   // 게임 카드용 번호 목록
  columns: result.columns.filter((_, i) => i !== idCol),     // 표에서는 번호 열을 숨김
  rows: toRows(result).map((row) => row.filter((_, i) => i !== idCol)),
});
```

### 한글 지원·성인 게임·한국어 이름 (2026-11 스키마 변경)

`game`과 `discounted_game`에 새로 생긴 칸 4개를 LLM이 쓴다.

| 칸 | 질문 예 | LLM이 쓰는 조건 |
|---|---|---|
| `supports_kr` | "한글 되는 할인 게임" | `supports_kr = 1` (NULL은 모름이라 빼고 셈) |
| `mature` | "성인 게임 빼고" | `(mature = 0 OR mature IS NULL)`. 질문에서 말할 때만 건다 |
| `title_kr` | "엘든 링 할인해?" | `title LIKE … OR title_kr LIKE …` |
| `description` | "좀비 나오는 게임" | `description LIKE …` (태그·이름으로 안 될 때만, 화면 열로는 안 넣음) |

- 이 칸들을 채우는 코드가 백엔드에 들어오기 전에는 값이 비어 있어서, "한글 지원" 같은 질문의 결과가 0개일 수 있다.
- DB가 새 `01_schema.sql`로 만들어져 있어야 한다. 예전 DB에서 이 칸을 쓰면 `Unknown column` 오류가 나고, LLM이 한 번 고쳐 보다가 실패한다.

## 보안: 세 겹 방어

| 겹 | 어디서 | 막는 것 |
| --- | --- | --- |
| ① 검사기 | `src/validate.ts` | 여러 문장, 조회가 아닌 문장, 8개 밖 테이블, `@` 변수 조작, `/*! */`·`/*+ */`, SLEEP 등, 무제한 결과 |
| ② DB 계정 | `db/04_nl2sql_setup.sql` | nl2sql 계정은 8개 객체에 SELECT만. 남의 데이터 테이블(owned_game 등)은 권한 없음 |
| ③ 뷰·실행 제한 | 04 + `src/run.ts` | `my_*` 뷰는 `@app_uid` 사용자 것만 보임. 3초 넘는 쿼리 중단. 연결을 돌려주기 전 `@app_uid = NULL` |

`my_owned_game.last_played_at`(마지막 플레이 시각)은 LLM에게 보여 주지 않고 ①에서 거부한다. Steam API가 이 값을 **API 키 주인 계정에만** 줘서 다른 사용자는 거의 다 비어 있기 때문이다. "최근에 한 게임"은 `playtime_2weeks_minutes`(최근 2주 플레이시간)로 답하고, "마지막으로 언제 했어?"는 답할 수 없는 질문으로 처리한다.

`@`는 ②③으로 막을 수 없는 유일한 구멍이다(`06_nl2sql_account_check.sql`의 10번). 그래서 ①에서 반드시 거부한다. `/*+ MAX_EXECUTION_TIME(…) */` 힌트는 세션의 3초 제한을 덮어쓸 수 있어서 함께 막는다.

## 평가

```bash
npm run eval                          # basic · full 프롬프트 둘 다
npm run eval -- --variant full --repeat 3
npm run eval -- --only L3
```

- 정답 기준: 결과 **행 수**가 기준 SQL과 같고, 기준 결과 **첫 열 값**(게임 제목, 개수 등)이 LLM 결과에 모두 들어 있으면 PASS. 열 이름과 순서는 상관없다.
- 결과: `eval/results/<시각>_<모델>.md`에 다음이 저장된다.
  - 난이도 × 프롬프트 정확도
  - 첫 시도 성공률
  - 실패 유형 (검사기 거부, 실행 오류, 답할 수 없다고 함, 결과 다름)
  - 틀린 SQL과 기준 SQL 비교
- 보고서용 비교 예:
  - 프롬프트: basic과 full 비교 (용어 정의와 태그 힌트의 효과)
  - 모델: Gemini, Claude, GPT 비교
  - 난이도: L1, L2, L3 비교
- 더미 데이터가 아니면 기준 SQL 행 수가 05의 값과 달라 경고가 뜬다. 비교는 그 DB의 기준 SQL 결과로 그대로 진행한다.
