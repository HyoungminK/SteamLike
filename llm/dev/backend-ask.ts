/**
 * ⚠ 내 컴퓨터에서 화면 연동을 시험해 보기 위한 임시 파일 (LLM 담당 제공). 백엔드 담당의 정식 코드가 아님.
 *
 * 쓰는 법 (SteamLike 폴더에서)
 *   1) 백업 없이 덮어써도 됨 (git에 원본이 있음):  cp llm/dev/backend-ask.ts backend/src/ask.ts
 *   2) backend/.env 에 LLM_API_KEY, NL2SQL_DB_PASSWORD 등 추가 → 백엔드·프론트 실행
 *   3) 시험이 끝나면 반드시 원래대로:              git restore backend/src/ask.ts
 *   커밋하지 말 것. 정식 연동은 백엔드 담당이 이 파일을 참고해 만든다.
 */
/**
 * 화면에서 질문하기 창에 질문을 보내면 이 파일이 받는다. 명세는 docs/api.md ⑦ 질문하기에 있다.
 *
 * 하는 일
 * 1. POST /users/{userId}/ask 요청을 받는다. 본문은 {"question": "질문 글자"}다.
 * 2. llm/ 폴더의 askQuestion()에 질문을 넘긴다. 그 안에서 LLM이 SQL을 쓰고, 검사기가 확인하고,
 *    읽기 전용 nl2sql 계정으로 실행한다. 자세한 흐름은 llm/README.md에 있다.
 * 3. 결과를 명세의 모양(rows는 columns 순서대로 값이 든 목록)으로 바꿔 돌려준다.
 *
 * 필요한 설정 (backend/.env)
 *   NL2SQL_DB_USER, NL2SQL_DB_PASSWORD   읽기 전용 계정 (root 계정을 쓰지 않는다)
 *   LLM_PROVIDER, LLM_MODEL, LLM_API_KEY LLM 설정 (llm/.env.example 참고)
 *   LLM_THINKING, LLM_TIMEOUT_MS         선택
 * llm/ 폴더에서 npm install을 한 번 해 두어야 한다 (mysql2를 llm 쪽에서 읽는다).
 */
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import { parseUserId } from './shapes';

export const askRouter = Router();

/** llm 모듈에서 쓰는 것만 적은 모양. llm 쪽 코드가 바뀌어도 여기는 이 다섯 가지만 맞으면 된다 */
interface AskResult {
  question: string;
  status: 'ok' | 'unanswerable' | 'failed';
  message: string;
  sql: string | null;
  columns: string[];
  rows: Record<string, unknown>[];
  llmMs: number;
  dbMs: number;
}
interface LlmModule {
  askQuestion(o: Record<string, unknown>): Promise<AskResult>;
  createNl2SqlPool(cfg: unknown): unknown;
  dbConfigFromEnv(): unknown;
  createGenerator(cfg: unknown): unknown;
  configFromEnv(): unknown;
  loadTagNames(pool: unknown): Promise<string[]>;
}

// llm 폴더는 ESM(TypeScript 그대로)이라 처음 질문이 올 때 한 번만 불러온다.
// 경로를 변수에 담아 두면 VS Code가 이 import를 타입 검사하지 않는다 (tsx가 실행할 때 읽음)
const LLM_PATH = '../../llm/src/index.ts';
let ready: Promise<{ llm: LlmModule; pool: unknown; generator: unknown; tagNames: string[] }> | null = null;

function loadLlm() {
  if (!ready) {
    ready = (async () => {
      const llm = (await import(LLM_PATH)) as LlmModule;
      const pool = llm.createNl2SqlPool(llm.dbConfigFromEnv()); // nl2sql 계정 연결 묶음 (root 아님)
      const generator = llm.createGenerator(llm.configFromEnv()); // LLM_API_KEY가 없으면 여기서 오류
      const tagNames = await llm.loadTagNames(pool); // 프롬프트에 넣을 태그 목록
      return { llm, pool, generator, tagNames };
    })();
    ready.catch(() => {
      ready = null; // 설정을 고친 뒤 다시 시도할 수 있게 비워 둔다
    });
  }
  return ready;
}

askRouter.post('/users/:userId/ask', async (req, res) => {
  const userId = parseUserId(req.params.userId);

  const question = req.body?.question;
  if (typeof question !== 'string' || question.trim() === '') {
    throw new ApiError(400, 'QUESTION_REQUIRED', '질문(question)을 글자로 보내 주세요.');
  }
  if (question.length > 300) {
    throw new ApiError(400, 'QUESTION_TOO_LONG', '질문은 300자까지입니다.');
  }

  // 사용자가 있는지와 보는 나라를 확인한다 (할인 가격은 나라마다 다름)
  const [users] = await db.query<RowDataPacket[]>(
    'SELECT preferred_country FROM steam_user WHERE user_id = ?',
    [userId],
  );
  if (users.length === 0) {
    throw new ApiError(404, 'USER_NOT_FOUND', '그런 사용자가 없습니다. /enter로 먼저 입장하세요.');
  }
  const country = String(users[0].preferred_country ?? 'KR');

  let llm;
  try {
    llm = await loadLlm();
  } catch (e) {
    console.error('[ask] LLM 준비 실패:', (e as Error).message);
    throw new ApiError(503, 'LLM_NOT_READY', '질문하기 설정이 끝나지 않았습니다. 서버의 LLM·nl2sql 설정을 확인하세요.');
  }

  const r = await llm.llm.askQuestion({
    question, uid: userId, country,
    pool: llm.pool, generator: llm.generator, tagNames: llm.tagNames,
  });

  // 명세: rows는 columns 순서대로 값이 든 목록 (화면이 row.map으로 그림)
  res.json({
    question: r.question,
    status: r.status,     // ok | unanswerable(DB로 답할 수 없는 질문) | failed
    message: r.message,   // LLM의 한 줄 설명, 또는 답할 수 없는 이유·실패 이유
    sql: r.sql,
    columns: r.columns,
    rows: r.rows.map((row) => r.columns.map((c) => row[c] ?? null)),
    llmMs: r.llmMs,
    dbMs: r.dbMs,
  });
});
