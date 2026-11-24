/**
 * 화면의 "자연어 질문" 탭에서 보낸 우리말 질문을, AI(LLM)가 만든 SQL로 찾아 표와 게임 카드로 답한다.
 *
 * 하는 일
 * 1. POST /users/{userId}/ask의 사용자 번호와 질문을 검사한다.
 * 2. 서버에 AI 설정이 없거나 llm 폴더를 불러오지 못하면 501로 답한다. 까닭은 서버 창에만 적는다.
 * 3. llm 폴더의 askQuestion에 질문을 넘긴다. AI가 SQL을 만들고, 검사하고, 읽기 전용 nl2sql 계정으로만 실행한다.
 * 4. 결과 표를 화면 모양으로 바꾸고, 표에 Steam 앱 번호 칸이 있으면 게임 카드(games)와 카드마다 매칭 점수를 붙인다.
 * 5. 요청마다 서버 창에 한 줄을 남긴다.
 */
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
// llm 폴더에서는 타입(값의 모양)만 가져온다. import type은 실행할 때 지워져서, 서버를 켤 때 llm 폴더를 읽지 않는다.
// 파일 이름 끝의 .ts는 llm 폴더의 규칙이고, tsconfig.json의 allowImportingTsExtensions가 허락한다
import type { AskOptions, AskResult, SqlGenerator } from '../../llm/src/index.ts';
// db(백엔드 계정)는 게임 카드를 읽는 정해 둔 SQL에만 쓴다.
// AI가 만든 SQL은 askQuestion에 nl2sql 연결(p.pool)만 넘기므로 그 계정으로만 실행된다
import {
  ApiError, COUNTRY, db, DEAL_COLUMNS, findOwned, findTags, findWishlisted, hintFor, KR_COLUMNS, MAX_UINT, ON_SALE,
  parseUserId, toGameCard, withHint,
} from './common';
import { matchPointsOf } from './recommend';
import { requireUser } from './user';

// 질문은 300자까지다. llm 모듈의 한도와 같고, 모듈과 같은 방법(자바스크립트 글자 길이)으로 센다
// 바꾸려면: 이 값을 고친다. (함께 볼 곳: llm/src/nl2sql.ts의 300자 검사를 같이 바꿈, 화면의 질문 입력 칸)
const MAX_QUESTION = 300;
// AI 설정이 없을 때 화면에 보낼 501 문장이다
const NOT_READY_MESSAGE = '질문하기는 서버에 AI 설정이 없어서 아직 쓸 수 없어요.';

// llm/src/index.ts가 내보내는 것 전체의 모양이다. typeof import(...)도 타입이라 실행할 때는 지워진다
type Llm = typeof import('../../llm/src/index.ts');
// 질문하기에 필요한 세 가지다. llm은 llm 모듈, generator는 질문을 SQL로 바꾸는 AI, pool은 nl2sql 계정의 DB 연결 묶음이다.
// AskOptions['pool']은 askQuestion이 받는 pool 칸과 같은 모양이라는 뜻이다
type AskParts = { llm: Llm; generator: SqlGenerator; pool: AskOptions['pool'] };
// 준비가 안 됐을 때의 까닭이다. notReady는 서버 창에만 적고, message는 화면에 보낼 501 문장이다(없으면 NOT_READY_MESSAGE)
type NotReady = { notReady: string; message?: string };

// 불러오고 있거나 다 불러온 llm 모듈이다. 처음 쓸 때 채우고 그 뒤로는 다시 쓴다
let llmLoading: Promise<Llm> | null = null;

// llm 폴더를 처음 쓸 때 한 번 불러온다. import(...)는 파일을 서버가 도는 중에 불러오는 방법이다.
// 서버를 켤 때 불러오지 않아서, llm 폴더의 패키지가 설치되지 않아도 서버와 다른 기능은 켜지고 질문하기만 501이 된다.
// 불러오지 못하면 기억을 지워서 다음 질문 때 다시 불러 본다
async function loadLlm(): Promise<Llm | NotReady> {
  if (llmLoading === null) llmLoading = import('../../llm/src/index.ts');
  try {
    return await llmLoading;
  } catch (e) {
    llmLoading = null;
    const firstLine = String((e as Error)?.message ?? e).split('\n')[0];
    return {
      notReady: `llm 폴더를 불러오지 못함. backend에서 npm install을 다시 하고 서버를 다시 켜세요 · ${firstLine}`,
      message: '질문하기는 서버에 필요한 부품이 설치되지 않아서 아직 쓸 수 없어요.',
    };
  }
}

// llm 모듈, AI, nl2sql 연결 묶음이다. 첫 질문 때 한 번 만들고 그 뒤로는 다시 쓴다
let parts: AskParts | null = null;

// .env 설정으로 질문하기에 필요한 세 가지를 만든다. 준비가 안 됐으면 까닭을 돌려주고, 화면에는 501이 간다.
// 까닭에는 설정 이름만 적고 값은 적지 않는다
async function partsFromEnv(): Promise<AskParts | NotReady> {
  if (parts !== null) return parts;
  for (const name of ['LLM_API_KEY', 'NL2SQL_DB_PASSWORD', 'NL2SQL_DB_USER']) {
    if ((process.env[name] || '').trim() === '') return { notReady: `${name}가 비어 있음` };
  }
  // 꼭 남기는 검사: nl2sql 계정이 백엔드 계정과 같으면 AI의 SQL이 모든 표를 읽고 쓸 수 있는 계정으로 실행된다. 그래서 막는다
  if ((process.env.NL2SQL_DB_USER || '').trim() === (process.env.DB_USER || '').trim()) {
    return { notReady: 'NL2SQL_DB_USER가 DB_USER와 같음. 읽기 전용 nl2sql 계정이 아니어서 AI의 SQL을 실행하지 않음' };
  }
  // 'notReady' in llm은 llm에 notReady 칸이 있는지, 곧 불러오지 못했는지 본다
  const llm = await loadLlm();
  if ('notReady' in llm) return llm;
  let generator: SqlGenerator;
  try {
    generator = llm.createGenerator(llm.configFromEnv(process.env)); // LLM_PROVIDER가 잘못되면 configFromEnv가 오류를 던진다
  } catch {
    return { notReady: 'LLM_PROVIDER가 gemini, anthropic, openai 중 하나가 아님' };
  }
  // dbConfigFromEnv는 DB 주소와 NL2SQL_DB_USER, NL2SQL_DB_PASSWORD로 접속 정보를 만든다. 연결은 실제로 쓸 때 맺는다
  parts = { llm, generator, pool: llm.createNl2SqlPool(llm.dbConfigFromEnv(process.env)) };
  return parts;
}

/** 질문하기 주소를 맡는 묶음이다. index.ts가 서버에 붙인다. */
export const askRouter = Router();

// 서버 창 한 줄에 적을 값이다. attempts는 AI에게 시도한 횟수, stage는 실패한 단계, why는 501의 까닭,
// ai는 AI 서비스 오류의 상태 코드(예: "503")나 "시간 초과", hint는 줄 끝에 붙일 해결 한 마디다
type AskLog = { attempts: number; stage: string; why: string; ai: string; hint: string };

// 질문하기. 결과가 무엇이든 서버 창에 한 줄을 남기고, 오류는 그대로 올려 common.ts의 handleError가 답하게 한다
askRouter.post('/users/:userId/ask', async (req, res) => {
  const startedAt = Date.now();
  const log: AskLog = { attempts: 0, stage: '', why: '', ai: '', hint: '' };
  try {
    // 꺼내기 · 검사, 찾기: answerQuestion이 한다(아래 같은 이름의 표시)
    const body = await answerQuestion(req.params.userId, req.body?.question, log);
    // 보내기: 서버 창에도 한 줄 남긴다
    res.json(body);
    writeAskLog(req.params.userId, '200', log, startedAt);
  } catch (e) {
    const status = e instanceof ApiError ? `${e.status} ${e.code}` : '500 SERVER_ERROR';
    // 500이면 오류 코드로 해결 한 마디를 고른다. nl2sql 계정의 1045면 NL2SQL_DB_PASSWORD 안내가 나온다(common.ts의 hintFor)
    if (!(e instanceof ApiError)) log.hint = hintFor(e);
    writeAskLog(req.params.userId, status, log, startedAt);
    throw e;
  }
});

// 질문 하나에 답한다. 서버 창에 적을 값은 log에 채운다
async function answerQuestion(userIdText: string, raw: unknown, log: AskLog) {
  // 꺼내기 · 검사: 질문은 글자이고 앞뒤 공백을 뺀 1~300자여야 한다. 없는 사용자면 404다
  const userId = parseUserId(userIdText);
  const question = typeof raw === 'string' ? raw.trim() : '';
  if (question === '') throw new ApiError(400, 'BAD_REQUEST', 'question에 질문을 글자로 넣어 주세요.');
  if (question.length > MAX_QUESTION) throw new ApiError(400, 'BAD_REQUEST', `질문은 ${MAX_QUESTION}자까지 쓸 수 있어요.`);
  await requireUser(userId);

  // 준비 확인: 서버에 AI 설정이 없거나 llm 폴더를 불러오지 못하면 501이다. 화면은 이 코드를 "준비 중"으로 보여 준다
  const p = await partsFromEnv();
  if ('notReady' in p) {
    log.why = p.notReady;
    throw new ApiError(501, 'NOT_IMPLEMENTED', p.message ?? NOT_READY_MESSAGE);
  }

  // 찾기: 태그 이름은 AI가 정확히 쓰게 설명에 넣는다. askQuestion은 AI에게 SQL을 받고, 검사하고,
  // nl2sql 연결(p.pool)로 이 사용자의 것만 보이게 실행한다. 실패하면 오류를 알려 주고 한 번 더 고치게 한다
  const tagNames = await p.llm.loadTagNames(p.pool);
  const result = await p.llm.askQuestion({
    question, uid: userId, country: COUNTRY, pool: p.pool, generator: p.generator, tagNames,
  });
  log.attempts = result.attempts.length;
  checkAskResult(result, log);
  const games = await makeGameCards(userId, result.columns, result.rows);

  // 보내기: message는 AI가 SQL을 어떻게 짰는지 적은 한 줄이고, sql은 실제로 실행한 SQL이다
  return { question: result.question, message: result.message, sql: result.sql, columns: result.columns, rows: toRows(result), games };
}

// AI의 결과가 답이 아니면 화면에 보낼 오류를 던진다.
// - unanswerable: AI가 이 DB로는 답할 수 없다고 했다. 422이고 message는 AI가 준 까닭이다
// - failed이고 마지막 단계가 generate: AI 서비스가 제대로 답하지 않았다. 502다
// - 그 밖의 failed(검사 실패, 실행 실패, 시간 초과, 시도 기록 없음): 모두 422 한 문장으로 답한다
function checkAskResult(result: AskResult, log: AskLog): void {
  if (result.status === 'unanswerable') {
    throw new ApiError(422, 'UNANSWERABLE', result.message || '이 질문은 스팀조아 데이터로 답할 수 없어요.');
  }
  if (result.status !== 'failed') return;
  const last = result.attempts.at(-1); // at(-1)은 목록의 마지막 항목이다. 시도 기록이 없으면 undefined다
  if (last !== undefined) {
    log.stage = last.stage;
    const ai = readAiError(last.error ?? '');
    log.ai = ai.code;
    log.hint = ai.hint;
  }
  if (last !== undefined && last.stage === 'generate') {
    throw new ApiError(502, 'LLM_ERROR', '질문을 SQL로 바꾸는 AI가 제대로 답하지 않았어요. 잠시 후 다시 시도해 주세요.');
  }
  throw new ApiError(422, 'UNANSWERABLE', 'AI가 만든 SQL로 답을 찾지 못했어요. 질문을 조금 바꾸거나 조건을 좁혀 다시 해 보세요.');
}

// 바꾸려면: 이 글들을 고친다. (함께 볼 곳: backend/README.md의 "자주 나는 문제")
const AI_HINTS: Record<string, string> = {
  '503': 'Google 쪽 과부하예요. 잠시 후 다시 하세요',
  '429': 'AI 호출 한도 초과예요. 잠시 기다리거나 다른 키를 쓰세요',
  '400': '.env의 LLM_API_KEY와 LLM_MODEL을 확인하세요',
  '403': '.env의 LLM_API_KEY와 LLM_MODEL을 확인하세요',
  '시간 초과': 'AI가 시간 안에 답하지 않았어요. 잠시 후 다시 하세요',
};

/**
 * AI 시도의 오류 글에서 상태 코드만 꺼내고 해결 한 마디를 고른다. "LLM API 오류 503: {…}"이면 code는 "503"이고,
 * "LLM 응답이 …ms 안에 오지 않았습니다"면 "시간 초과"다. 그 밖에는 둘 다 빈 글자다.
 * 오류 원문은 키가 섞일 수 있어서 돌려주지 않는다
 */
export function readAiError(text: string): { code: string; hint: string } {
  const found = /LLM API 오류 (\d{3})/.exec(text);
  let code = '';
  if (found !== null) code = found[1];
  else if (text.includes('안에 오지 않았습니다')) code = '시간 초과';
  return { code, hint: AI_HINTS[code] ?? '' };
}

// 서버 창에 요청마다 한 줄을 남긴다. 사용자 번호, 상태 코드, 시도 횟수, 실패 단계, AI 오류 코드, 전체 시간과 해결 한 마디다.
// AI 서비스의 오류 원문은 키가 섞일 수 있어서 적지 않는다. 501이면 까닭(설정 이름)을 붙인다
function writeAskLog(userIdText: string, status: string, log: AskLog, startedAt: number): void {
  const pieces = [`질문하기 · 사용자 ${userIdText.slice(0, 20)}`, status, `시도 ${log.attempts}번`];
  if (log.stage !== '') pieces.push(`실패 단계 ${log.stage}`);
  if (log.ai !== '') pieces.push(`AI ${log.ai}`);
  if (log.why !== '') pieces.push(`까닭 ${log.why}`);
  pieces.push(`전체 ${Date.now() - startedAt}ms`);
  console.log(pieces.join(' · ') + withHint(log.hint));
}

// ---- 결과 표 바꾸기

// 화면의 표 한 칸에 들어갈 값이다. 글자, 숫자, null만 보낸다
type Cell = string | number | null;

// 표 한 칸의 값을 화면에 그대로 넣을 수 있는 값으로 바꾼다. 글자, 숫자, null이 아닌 값은 글자로 바꾼다.
// 예를 들어 아주 큰 정수(bigint)는 "12345678901234567890" 같은 글자가 된다
function toCell(v: unknown): Cell {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : String(v);
  if (v instanceof Date) return v.toISOString();
  if (Buffer.isBuffer(v)) return v.toString('utf8'); // DB가 글자를 바이트 묶음(Buffer)으로 줄 때가 있다
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v); // bigint, true와 false 같은 값이다
}

// 결과의 줄을 칸 순서(columns)대로 값만 든 목록으로 바꾼다. 화면은 줄마다 row.map으로 칸을 그리기 때문이다.
// 예: columns가 ["title", "sale_price"]면 {title: "A", sale_price: 1000}은 ["A", 1000]이 된다
function toRows(r: AskResult): Cell[][] {
  return r.rows.map((row) => r.columns.map((c) => toCell(row[c])));
}

// ---- 게임 카드

// 결과 표에서 Steam 앱 번호로 볼 칸 이름이다. 대소문자는 가리지 않고, 여럿이면 이 목록의 앞쪽 이름을 고른다
const APP_ID_COLUMNS = ['steam_app_id', 'app_id', 'appid'];

// 결과 표에서 게임을 찾아 게임 카드를 만들고, 카드마다 이 사용자의 매칭 점수(matchPoint)를 붙인다.
// Steam 앱 번호 칸이 없으면 빈 목록이다. 같은 제목의 게임이 여럿일 수 있어서 제목으로는 찾지 않는다.
// 같은 게임은 결과 줄에 처음 나온 자리에 한 번만 둔다
async function makeGameCards(userId: number, columns: string[], rows: Record<string, unknown>[]) {
  const idColumn = findAppIdColumn(columns);
  if (idColumn === null) return [];
  const appIds: number[] = [];
  for (const row of rows) {
    const appId = toAppId(row[idColumn]);
    if (appId !== null && !appIds.includes(appId)) appIds.push(appId);
  }
  const cards = await readGameCards(userId, appIds);
  const points = await matchPointsOf(userId, cards.map((card) => card.appId as number));
  return cards.map((card) => ({ ...card, matchPoint: points.get(card.appId as number) ?? null }));
}

// 칸 이름 목록에서 Steam 앱 번호 칸을 찾는다. 없으면 null이다. 대소문자만 다른 칸이 여럿이면 앞의 칸을 준다
function findAppIdColumn(columns: string[]): string | null {
  for (const name of APP_ID_COLUMNS) {
    const found = columns.find((c) => c.toLowerCase() === name);
    if (found !== undefined) return found;
  }
  return null;
}

// 값을 Steam 앱 번호로 바꾼다. 숫자 620이나 글자 "620"처럼 양의 정수로 바꿀 수 있는 값만 받고, 그 밖에는 null이다.
// DB 칸(INT UNSIGNED)에 들어갈 수 없는 큰 수도 null이다
function toAppId(v: unknown): number | null {
  let n = NaN;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'bigint') n = Number(v);
  else if (typeof v === 'string' && /^\d+$/.test(v.trim())) n = Number(v.trim());
  if (Number.isInteger(n) && n > 0 && n <= MAX_UINT) return n;
  return null;
}

// 앱 번호들의 게임 카드를 정해 둔 SQL로 읽는다. 게임 검색의 DB 결과와 같은 모양(common.ts의 toGameCard)이고,
// 보유·위시 여부는 질문한 사용자 기준이다. 순서는 appIds 그대로이고, game 표에 없는 앱 번호는 뺀다.
// ? 자리: 결과 표에서 꺼낸 앱 번호는 값으로만 넣는다
async function readGameCards(userId: number, appIds: number[]) {
  if (appIds.length === 0) return [];
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT g.steam_app_id, g.itad_game_id, g.title, g.type, g.banner_url, ${KR_COLUMNS},
            g.steam_review_score, g.steam_review_count,
            ${DEAL_COLUMNS}
       FROM game g
       LEFT JOIN discounted_game d ON d.itad_game_id = g.itad_game_id AND ${ON_SALE}
      WHERE g.steam_app_id IN (?)`,
    [appIds],
  );
  const byId = new Map<number, RowDataPacket>();
  for (const row of rows) byId.set(row.steam_app_id, row);
  const found = appIds.filter((id) => byId.has(id));
  const [tags, owned, wished] = await Promise.all([findTags(found), findOwned(userId, found), findWishlisted(userId, found)]);
  const cards = [];
  for (const id of found) {
    const row = byId.get(id);
    if (row !== undefined) cards.push(toGameCard(row, tags, owned, wished));
  }
  return cards;
}
