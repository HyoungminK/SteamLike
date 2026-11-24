/**
 * 화면의 "자연어 질문" 탭에서 질문을 보내면 이 파일이 받는다. 명세는 docs/api.md ⑦ 질문하기에 있다.
 *
 * 하는 일
 * 1. POST /users/{userId}/ask 요청의 사용자 번호와 질문(question)을 검사한다.
 * 2. llm 폴더의 NL2SQL 모듈(askQuestion)에 질문을 넘긴다. 모듈이 AI로 SQL을 만들고, 검사하고, 실행한다.
 * 3. AI가 만든 SQL은 읽기 전용 nl2sql 계정의 연결로만 실행한다.
 * 4. 모듈의 결과를 명세서의 응답 모양으로 바꾼다. 표의 줄은 칸 순서대로 값이 든 목록으로 바꾼다.
 *    결과 표에서 게임을 찾아 게임 카드 목록(games)도 붙인다. 화면이 결과를 게임 카드로 그릴 때 쓴다.
 *    결과 표에 Steam 앱 번호 칸(g.steam_app_id 등)이 있을 때만 카드가 나온다. 없으면 games는 []이고 화면은 표로 보여 준다.
 *    그래서 게임을 고르는 질문이면 AI의 SQL이 SELECT에 g.steam_app_id를 넣어야 한다(LLM 팀과 정한 규칙, gameCards.ts 참고).
 *    카드마다 그 사용자의 매칭 점수(matchPoint)도 붙인다. ⑨ 내 게임과 같은 함수(matchPoints.ts의 matchPointsOf)로 구한다.
 *    화면이 카드마다 게임 상세를 따로 불러 점수를 채우지 않아도 되게 하려는 것이다.
 * 5. 서버에 AI 설정이 없거나, llm 폴더를 불러오지 못하거나, nl2sql 계정의 DB 설정이 끝나지 않았으면 501로 답한다.
 *    DB 설정이 끝나지 않았다는 것은 nl2sql 계정으로 접속하지 못하거나 권한이나 뷰가 없는 경우다.
 *    요청마다 서버 창에 한 줄을 남긴다.
 * 6. 같은 사용자의 같은 질문은 AI를 다시 부르지 않는다. 처리하는 동안 또 오면 진행 중인 결과를 함께 주고,
 *    성공한 결과는 1분 동안 기억해 그대로 준다. 오류는 기억하지 않는다.
 *    게임 카드와 매칭 점수는 이 기억에 넣지 않고 요청마다 새로 붙인다. 점수 자체는 matchPoints.ts가 10분 동안 기억한 것을 쓴다.
 *
 * llm 폴더는 LLM 팀이 맡는다. 이 파일은 llm/src/index.ts가 내보내는 것만 가져다 쓴다.
 * llm 폴더는 서버를 켤 때가 아니라 질문하기를 처음 쓸 때 불러온다(아래 loadLlm).
 * 그래서 llm 폴더의 패키지가 설치되지 않아도 서버와 다른 기능은 켜지고, 질문하기만 501로 답한다.
 *
 * 모든 표를 읽고 쓸 수 있는 백엔드 계정으로 AI의 SQL이 실행될 길은 없다.
 * 그래서 이 파일은 일부러 db.ts(백엔드 계정의 DB 연결)를 가져오지 않는다.
 * 백엔드 계정으로 DB를 읽는 일은 다른 파일에 정해 둔 세 가지뿐이다. 값은 ? 자리에만 넣는다.
 * - 사용자가 있는지: users.ts의 findUserSummary다. 사용자 번호를 넣는다
 * - 게임 카드: gameCards.ts의 gameCardsFromResult다. 결과 표에서 꺼낸 Steam 앱 번호를 넣는다
 * - 매칭 점수: matchPoints.ts의 matchPointsOf다. 추천 SQL(db/03_recommend.sql)을 실행하고,
 *   사용자 번호와 카드의 Steam 앱 번호는 SQL 변수(@uid, @app)에 ? 자리로 넣는다(recommendSql.ts)
 */
import { Router } from 'express';
// llm 폴더에서는 여기서 타입(값의 모양)만 가져온다. import type 줄은 타입 검사에만 쓰이고 실행할 때는 지워져서,
// 서버를 켤 때 llm 폴더를 읽지 않는다. 실제 함수는 아래 loadLlm이 질문하기를 처음 쓸 때 불러온다.
// 파일 이름 끝의 .ts는 llm 폴더의 규칙이다. tsconfig.json의 allowImportingTsExtensions가 이것을 허락한다
import type { AskOptions, AskResult, SqlGenerator } from '../../llm/src/index.ts';
import { ApiError } from './errors';
import { gameCardsFromResult, type GameCard } from './gameCards';
import { matchPointsOf } from './matchPoints';
import { COUNTRY, parseUserId } from './shapes';
import { findUserSummary, userNotFound } from './users';

// 질문은 300자까지다. llm 모듈의 한도와 같다. 모듈과 같은 방법(자바스크립트 글자 길이)으로 센다.
// 한글 한 자는 한 글자로 세고, 이모지 하나는 두 글자로 센다. 모듈이 그렇게 세기 때문이다
const MAX_QUESTION = 300;

// 태그 이름 목록을 기억해 두는 시간이다. 10분(600,000밀리초)이다.
// 태그 이름은 질문마다 AI에게 주는 설명에 들어간다. 게임 정보 대기열이 새 게임의 태그를 채우면서 조금씩 늘지만,
// 하루에 몇 개 늘까 말까라서 10분 늦게 반영돼도 답이 달라질 일은 거의 없다.
// 대신 질문마다 태그 표 전체(수백 줄)를 다시 읽지 않아도 되고, 10분 안의 질문들은 같은 설명을 받는다
const TAG_CACHE_MS = 10 * 60 * 1000;

// 실행 시간 초과를 알아보는 글자 모양이다.
// llm 모듈은 MySQL 오류 3024(실행 시간 초과)를 "실행 시간 3000ms 를 넘어 중단했습니다"라는 글로 바꿔 주고,
// 시도 기록(attempt)에는 오류 번호 없이 이 글만 남긴다. 번호가 없어서 글자로 가려낸다.
// 그래서 모듈이 이 글을 바꾸면 504 대신 422 SQL_FAILED로 답하게 된다
const TIMEOUT_TEXT = /실행 시간 \d+ms 를 넘어 중단|maximum statement execution time exceeded/i;

// nl2sql 계정의 연결 묶음 모양이다. llm 모듈이 쓰는 mysql2의 모양을 그대로 따른다
type Nl2SqlPool = AskOptions['pool'];

/** 질문하기에 필요한 두 가지다. generator는 질문을 SQL로 바꾸는 AI, pool은 nl2sql 계정의 DB 연결 묶음이다. */
export type AskParts = { generator: SqlGenerator; pool: Nl2SqlPool };

/**
 * 준비가 안 됐을 때의 까닭이다. notReady는 서버 창에만 남기고 화면에는 보내지 않는다.
 * message는 화면에 보낼 문장이고, 없으면 NOT_READY_MESSAGE를 보낸다.
 */
type NotReady = { notReady: string; message?: string };
const NOT_READY_MESSAGE = '질문하기는 서버에 AI 설정이 없어서 아직 쓸 수 없어요.';

/**
 * nl2sql 계정의 DB 설정이 끝나지 않아서 질문하기를 쓸 수 없을 때 던지는 오류다. 화면에는 501과 아래 문장이 간다.
 * why는 서버 창에만 남기는 까닭이다. 오류 번호만 적고, 계정 이름이나 비밀번호 같은 값은 적지 않는다.
 * class ... extends ApiError는 ApiError를 바탕으로 칸(why)을 하나 더 가진 오류 종류를 만든다는 뜻이다
 */
class Nl2SqlSetupError extends ApiError {
  constructor(readonly why: string) {
    super(501, 'NOT_IMPLEMENTED', '질문하기는 서버의 DB 설정이 끝나지 않아서 아직 쓸 수 없어요.');
  }
}

// nl2sql 계정으로 DB를 쓰다가 난 오류가 설정 문제인지 MySQL 오류 번호(errno)로 가린다. 설정 문제가 아니면 null이다.
// stage는 어디서 난 오류인지다. 'tags'는 태그 이름 읽기, 'ask'는 llm 모듈의 askQuestion이다.
// - 1045(비밀번호가 틀림 등 접속 거부), 1044(이 DB를 쓸 권한이 없음): 어느 단계든 계정 설정 문제다
// - 1142, 1143(표나 칸을 읽을 권한이 없음), 1146(표나 뷰가 없음): 태그 이름 읽기에서만 설정 문제로 본다.
//   태그 표는 늘 있는 표라서, 여기서 나면 db/04_nl2sql_setup.sql이 덜 실행된 것이다.
//   askQuestion 안에서 AI의 SQL이 그런 오류를 내면 모듈이 시도 기록으로 다루므로(422 SQL_FAILED 등) 여기로 오지 않는다
function nl2sqlSetupError(e: unknown, stage: 'tags' | 'ask'): Nl2SqlSetupError | null {
  const errno = (e as { errno?: unknown } | null)?.errno;
  if (errno === 1045 || errno === 1044) {
    return new Nl2SqlSetupError(`nl2sql 계정으로 DB에 접속하지 못함(오류 번호 ${errno}). `
      + '.env의 NL2SQL_DB_USER·NL2SQL_DB_PASSWORD가 db/04_nl2sql_setup.sql로 만든 계정과 같은지 확인');
  }
  if (stage === 'tags' && (errno === 1142 || errno === 1143 || errno === 1146)) {
    return new Nl2SqlSetupError(`nl2sql 계정의 권한이나 뷰가 없음(오류 번호 ${errno}). db/04_nl2sql_setup.sql을 다시 실행`);
  }
  return null;
}

// llm/src/index.ts가 내보내는 것 전체의 모양이다. typeof import(...)도 타입이라 실행할 때는 지워진다
type Llm = typeof import('../../llm/src/index.ts');

// 불러오고 있거나 다 불러온 llm 모듈이다. 처음 부를 때 채우고 그 뒤로는 다시 쓴다. 서버를 다시 켜면 비워진다
let llmLoading: Promise<Llm> | null = null;

// llm 폴더를 처음 한 번 불러와 기억한다. import(...)는 파일을 실행 중에 불러오는 방법이다.
// 불러오지 못하면 까닭을 돌려주고 기억을 지워서, 다음 질문 때 다시 불러 본다.
// 까닭에는 오류 글의 첫 줄만 넣는다. 둘째 줄부터는 파일 경로 목록이라 서버 창만 길어진다.
// MODULE_NOT_FOUND와 ERR_MODULE_NOT_FOUND는 찾는 패키지나 파일이 없다는 Node.js의 오류 코드다.
// main을 받은 팀원이 backend에서 npm install을 다시 하지 않아 llm 폴더의 mysql2가 없을 때 이 코드가 나온다
async function loadLlm(): Promise<Llm | NotReady> {
  llmLoading ??= import('../../llm/src/index.ts');
  try {
    return await llmLoading;
  } catch (e) {
    llmLoading = null;
    const err = e as NodeJS.ErrnoException;
    const firstLine = String(err?.message ?? e).split('\n')[0];
    const missing = err?.code === 'MODULE_NOT_FOUND' || err?.code === 'ERR_MODULE_NOT_FOUND';
    const why = missing
      ? 'llm 폴더 패키지가 설치되지 않음. backend에서 npm install을 다시 하고 서버를 다시 켜세요'
      : 'llm 폴더를 불러오지 못함';
    return { notReady: `${why} · 오류 ${firstLine}`, message: '질문하기는 서버에 필요한 부품이 설치되지 않아서 아직 쓸 수 없어요.' };
  }
}

// 한 번 만든 AI와 연결 묶음이다. 첫 요청 때 만들고 그 뒤로는 다시 쓴다. 서버를 다시 켜면 비워진다
let parts: AskParts | null = null;

/**
 * 서버의 설정(.env)으로 질문하기에 필요한 두 가지를 만든다. 첫 요청 때 한 번만 만들고 그 뒤로는 다시 쓴다.
 * 이때 llm 폴더도 처음으로 불러온다(loadLlm).
 * 다음 경우에는 만들지 않고 까닭을 돌려준다. 화면에는 501이 간다.
 * - LLM_API_KEY나 NL2SQL_DB_PASSWORD가 비었다
 * - NL2SQL_DB_USER가 비었거나 백엔드의 DB 계정(DB_USER)과 같다. 백엔드 계정은 모든 표를 읽고 쓸 수 있어서,
 *   AI가 만든 SQL을 그 계정으로 실행하면 계정 권한과 my_* 뷰라는 방어가 사라진다
 * - llm 폴더를 불러오지 못했다(llm 폴더의 패키지가 설치되지 않음 등)
 * - LLM_PROVIDER가 gemini, anthropic, openai 중 하나가 아니다
 * 까닭에는 설정의 이름만 적고 값은 적지 않는다.
 */
export async function partsFromEnv(): Promise<AskParts | NotReady> {
  if (parts !== null) return parts;
  const empty = ['LLM_API_KEY', 'NL2SQL_DB_PASSWORD'].filter((name) => (process.env[name] ?? '').trim() === '');
  if (empty.length > 0) return { notReady: `${empty.join(', ')}가 비어 있음` };
  const nl2sqlUser = (process.env.NL2SQL_DB_USER ?? '').trim();
  if (nl2sqlUser === '') return { notReady: 'NL2SQL_DB_USER가 비어 있음' };
  if (nl2sqlUser === (process.env.DB_USER ?? '').trim()) {
    return { notReady: 'NL2SQL_DB_USER가 DB_USER와 같음. 읽기 전용 nl2sql 계정이 아니어서 AI의 SQL을 실행하지 않음' };
  }
  // 설정이 다 있을 때만 llm 폴더를 불러온다. 'notReady' in llm은 llm에 notReady 칸이 있는지, 곧 불러오지 못했는지 본다
  const llm = await loadLlm();
  if ('notReady' in llm) return llm;
  // loadLlm을 기다리는 사이에 다른 요청이 먼저 만들었을 수 있다. 그러면 그것을 쓴다
  if (parts !== null) return parts;
  let generator: SqlGenerator;
  // 설정이 잘못되면 configFromEnv가 오류를 던진다
  try {
    generator = llm.createGenerator(llm.configFromEnv(process.env));
  } catch {
    return { notReady: 'LLM_PROVIDER가 gemini, anthropic, openai 중 하나가 아님' };
  }
  // dbConfigFromEnv는 DB_HOST, DB_PORT, DB_NAME과 NL2SQL_DB_USER, NL2SQL_DB_PASSWORD로 접속 정보를 만든다.
  // createNl2SqlPool은 한 번에 한 문장만 실행하는 연결 묶음을 만든다. 연결은 실제로 쓸 때 맺는다
  parts = { generator, pool: llm.createNl2SqlPool(llm.dbConfigFromEnv(process.env)) };
  return parts;
}

// 태그 이름 목록과 그것을 읽은 시각(Date.now()의 밀리초)이다. 위 TAG_CACHE_MS만큼 다시 쓴다
let tagCache: { names: string[]; at: number } | null = null;

// 태그 이름 목록을 돌려준다. 10분이 지났으면 nl2sql 계정으로 tag 표를 다시 읽는다
async function tagNames(llm: Llm, pool: Nl2SqlPool): Promise<string[]> {
  if (tagCache === null || Date.now() - tagCache.at >= TAG_CACHE_MS) {
    tagCache = { names: await llm.loadTagNames(pool), at: Date.now() };
  }
  return tagCache.names;
}

// ---- 같은 질문 기억
// 같은 사용자의 같은 질문에 대한 성공한 결과를 기억하는 시간이다. 1분(60,000밀리초)이다.
// 질문하기 버튼을 두 번 누르거나 같은 질문을 바로 다시 보내도 AI를 다시 부르지 않게 하려는 것이다.
// 그래서 1분 안에는 그사이 DB가 바뀌었어도(입장으로 보유 게임이 바뀌는 등) 기억한 표를 그대로 준다
const ANSWER_CACHE_MS = 60_000;
// 기억해 둘 질문 수의 한도다. 넘으면 가장 오래된 것부터 잊는다. 서버 메모리가 끝없이 커지지 않게 하려는 것이다
const ANSWER_CACHE_MAX = 200;

// 성공한 결과의 기억이다.
// - 열쇠: "사용자 번호, 줄바꿈, 앞뒤 공백을 뗀 질문"이다. 사용자마다 따로 기억한다. 내 보유 게임처럼 사람마다 답이 다르기 때문이다
// - 값: 모듈의 결과(status가 ok인 것만)와 기억한 시각이다
// - 언제 지우나: 1분이 지나면 쓰지 않는다. 지우는 일은 아래 rememberAnswer가 한다.
//   답할 수 없는 질문(422)과 실패(422, 502, 504, 500)는 기억하지 않아서, 다시 보내면 AI에 다시 묻는다
// Map은 넣은 순서를 기억해서, 맨 앞이 가장 오래된 것이다
const answers = new Map<string, { at: number; result: AskResult }>();
// 지금 처리 중인 질문이다. 열쇠는 위와 같다. 같은 질문이 또 오면 AI를 다시 부르지 않고 이 결과를 함께 기다린다.
// 처리가 끝나면 성공이든 실패든 지운다. 함께 기다린 요청은 실패도 같은 실패를 받는다
const asking = new Map<string, Promise<AskResult>>();

// 성공한 결과를 기억한다. 1분이 지난 것과 한도를 넘은 것은 앞(오래된 것)부터 지운다
function rememberAnswer(key: string, result: AskResult): void {
  const now = Date.now();
  answers.delete(key); // 다시 넣어서 맨 뒤(가장 최근)로 보낸다
  answers.set(key, { at: now, result });
  for (const [k, v] of answers) {
    if (answers.size <= ANSWER_CACHE_MAX && now - v.at < ANSWER_CACHE_MS) break;
    answers.delete(k);
  }
}

// 이 질문의 결과를 얻는다. 어떻게 얻었는지(how)도 함께 돌려준다. 서버 창의 한 줄에 쓴다.
// 1. 1분 안에 성공한 같은 질문이 있으면 그 결과를 그대로 쓴다. AI에 묻지 않는다
// 2. 같은 질문을 처리하는 중이면 그 결과를 함께 기다린다. AI에 묻지 않는다
// 3. 그 밖에는 ask로 새로 묻고, 성공했으면 기억한다
async function answerOnce(key: string, ask: () => Promise<AskResult>): Promise<{ result: AskResult; how: string | null }> {
  const saved = answers.get(key);
  if (saved && Date.now() - saved.at < ANSWER_CACHE_MS) return { result: saved.result, how: '1분 안 같은 질문의 기억한 결과 · AI 0번' };
  const running = asking.get(key);
  if (running) return { result: await running, how: '처리 중인 같은 질문의 결과를 함께 받음 · AI 0번' };
  const job = ask();
  asking.set(key, job);
  try {
    const result = await job;
    if (result.status === 'ok') rememberAnswer(key, result);
    return { result, how: null };
  } finally {
    asking.delete(key);
  }
}

/** 화면의 표 한 칸에 들어갈 값이다. 글자, 숫자, null만 보낸다. */
type Cell = string | number | null;

// 표 한 칸의 값을 화면에 그대로 넣을 수 있는 값으로 바꾼다.
// 화면은 받은 값을 칸에 그대로 넣는다. 그래서 글자, 숫자, null만 보내고 그 밖의 값은 글자로 바꾼다.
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

// 모듈의 결과에서 표의 줄을 바꾼다. 모듈은 줄마다 {칸 이름: 값} 묶음을 주는데,
// 화면은 줄마다 row.map으로 칸을 그리므로 칸 순서(columns)대로 값만 든 목록이 필요하다.
// 예: columns가 ["title", "sale_price"]면 {title: "A", sale_price: 1000}은 ["A", 1000]이 된다
function toRows(r: AskResult): Cell[][] {
  return r.rows.map((row) => r.columns.map((c) => toCell(row[c])));
}

// 실패한 결과를 화면에 보낼 오류로 바꾼다. 마지막 시도가 어느 단계에서 실패했는지로 나눈다.
// 화면에는 사람이 읽을 우리말 문장만 보낸다. AI 서비스의 오류 원문에는 그 서비스가 돌려준 응답이 섞여 있어서
// 화면에 보내지 않고 서버 창에만 남긴다.
// 422는 요청은 알아들었지만 처리할 수 없다는 HTTP 상태 코드, 502는 다른 서비스(여기서는 AI)에게서 제대로 된 답을
// 받지 못했다는 코드, 504는 시간 안에 끝내지 못했다는 코드다
function failedError(r: AskResult): ApiError {
  const last = r.attempts.at(-1); // 시도 기록의 마지막 줄이다
  if (last?.stage === 'generate') {
    return new ApiError(502, 'LLM_ERROR', '질문을 SQL로 바꾸는 AI가 제대로 답하지 않았어요. 잠시 후 다시 시도해 주세요.');
  }
  if (last?.stage === 'validate') {
    return new ApiError(422, 'UNSAFE_SQL', 'AI가 만든 SQL이 안전 검사를 통과하지 못해서 실행하지 않았어요. 질문을 조금 바꿔 다시 해 보세요.');
  }
  if (last?.stage === 'execute' && TIMEOUT_TEXT.test(last.error ?? '')) {
    return new ApiError(504, 'QUERY_TIMEOUT', '답을 찾는 데 너무 오래 걸려서 멈췄어요. 조건을 좁혀서 다시 물어봐 주세요.');
  }
  if (last?.stage === 'execute') {
    return new ApiError(422, 'SQL_FAILED', 'AI가 만든 SQL을 실행하지 못했어요. 질문을 조금 바꿔 다시 해 보세요.');
  }
  // 시도 기록이 없는 실패는 모듈이 질문을 받기 전에 거절한 경우다. 위에서 같은 검사를 먼저 하므로 생기지 않아야 한다.
  // 생기면 예상하지 못한 상황이라 오류를 던지고, 화면에는 500이 간다
  throw new Error(`askQuestion이 시도 없이 실패함: ${r.message}`);
}

// 서버 창에 남길 글에서 키와 비밀번호의 값을 "(LLM_API_KEY 값)"처럼 이름으로 바꿔 가린다.
// 서버 창의 오류 글에는 AI 서비스가 돌려준 글이 그대로 들어간다. 키는 요청 머리말로만 보내서 보통은 들어가지 않지만,
// 어떤 서비스가 받은 키를 오류 글에 적어 돌려주더라도 서버 창에 남지 않게 한 번 더 가린다.
// 가리는 값은 질문하기가 쓰는 두 가지다. 여덟 글자보다 짧은 값을 가리지 않는 규칙과 까닭은 serverLog.ts의 hide와 같다.
// AI 서비스의 키와 04_nl2sql_setup.sql이 만든 비밀번호는 여덟 글자보다 길다
const SECRET_NAMES = ['LLM_API_KEY', 'NL2SQL_DB_PASSWORD'];
function hideSecrets(text: string): string {
  let out = text;
  for (const name of SECRET_NAMES) {
    const value = process.env[name] ?? '';
    if (value.length >= 8) out = out.split(value).join(`(${name} 값)`);
  }
  return out;
}

// 서버 창에 남길 한 줄이다. 키 값은 넣지 않는다. 사용자는 사용자 번호로만 적는다.
// 줄바꿈은 빈칸으로 바꾸고 300자에서 자른다. 오류 글이 길어도 한 줄로 남게 하려는 것이다
function logLine(pieces: (string | null | undefined)[]): void {
  const line = hideSecrets(pieces.filter(Boolean).join(' · ')).replace(/\s+/g, ' ');
  console.log(line.length > 300 ? `${line.slice(0, 300)}…` : line);
}

// 게임 카드나 매칭 점수를 읽다가 난 오류를 서버 창에 남길 짧은 까닭으로 바꾼다.
// DB 오류면 MySQL 오류 번호를, 아니면 오류의 이름을 적는다. 오류 글 전체는 길어서 한 줄에 넣지 않는다
function failReason(e: unknown): string {
  const errno = (e as { errno?: unknown } | null)?.errno;
  return errno === undefined ? (e as Error)?.name ?? '알 수 없음' : `DB 오류 ${errno}`;
}

/** 질문하기 응답의 게임 카드 하나다. 게임 카드(gameCards.ts)에 이 사용자의 매칭 점수(0~100, 모르면 null)를 더한 것이다. */
type AskGameCard = GameCard & { matchPoint: number | null };

// 결과 하나를 서버 창의 한 줄로 바꾼다. 상태, 시도 횟수, AI 시간, DB 시간, 실패한 단계와 오류를 담는다
function resultLog(r: AskResult): string[] {
  const last = r.attempts.at(-1);
  return [
    `결과 ${r.status}`,
    `시도 ${r.attempts.length}번`,
    `LLM ${r.llmMs}ms`,
    `DB ${r.dbMs}ms`,
    r.status === 'failed' && last ? `실패 단계 ${last.stage}` : '',
    r.status === 'failed' ? `오류 ${last?.error ?? r.message}` : '',
  ];
}

/**
 * 질문하기 주소를 맡는 묶음을 만든다.
 * getParts는 AI와 nl2sql 연결 묶음을 주는 함수다. 서버는 .env로 만드는 partsFromEnv를 쓴다.
 * 시험할 때는 진짜 AI 대신 가짜 AI를 주는 함수를 넘겨, 키 없이도 모든 결과를 확인할 수 있다.
 * getParts는 바로 돌려줘도 되고(가짜 AI), Promise로 나중에 돌려줘도 된다(partsFromEnv).
 */
export function createAskRouter(
  getParts: () => AskParts | NotReady | Promise<AskParts | NotReady> = partsFromEnv,
): Router {
  const router = Router();

  // req는 화면이 보낸 요청, res는 돌려줄 응답이다. req.params.userId에는 주소의 {userId} 자리 값이 들어 있다
  router.post('/users/:userId/ask', async (req, res) => {
    const t0 = Date.now();
    const who = `질문하기 · 사용자 ${String(req.params.userId).slice(0, 20)}`;
    let detail: string[] = [];
    try {
      // 사용자 번호가 숫자가 아니면 400 BAD_USER_ID다
      const userId = parseUserId(req.params.userId);

      // 화면은 {"question": "..."} 모양의 본문을 보낸다. 글자가 아니거나 앞뒤 공백을 뺀 뒤 비었으면 400이다
      const raw = req.body?.question;
      const question = typeof raw === 'string' ? raw.trim() : '';
      if (question === '') {
        throw new ApiError(400, 'QUESTION_REQUIRED', 'question에 질문을 글자로 넣어 주세요.');
      }
      if (question.length > MAX_QUESTION) {
        throw new ApiError(400, 'QUESTION_TOO_LONG', `질문은 ${MAX_QUESTION}자까지 쓸 수 있어요.`);
      }

      // 없는 사용자면 404 USER_NOT_FOUND다
      if ((await findUserSummary(userId)) === null) throw userNotFound();

      // 서버에 AI 설정이 없거나 llm 폴더를 불러오지 못하면 501이다. 501은 서버가 아직 이 기능을 쓸 수 없다는 HTTP 상태 코드다.
      // 화면은 이 코드를 "준비 중"으로 보여 준다. 무엇 때문인지는 서버 창에만 남긴다.
      // 'notReady' in p는 p에 notReady 칸이 있는지, 곧 준비가 안 됐는지 본다
      const p = await getParts();
      if ('notReady' in p) {
        detail = [`까닭 ${p.notReady}`];
        throw new ApiError(501, 'NOT_IMPLEMENTED', p.message ?? NOT_READY_MESSAGE);
      }
      // askQuestion과 loadTagNames도 llm 폴더에 있다. 서버에서는 위 partsFromEnv가 이미 불러 두어서 기억한 것을 쓴다.
      // 가짜 AI로 시험할 때는 여기서 처음 불러온다
      const llm = await loadLlm();
      if ('notReady' in llm) {
        detail = [`까닭 ${llm.notReady}`];
        throw new ApiError(501, 'NOT_IMPLEMENTED', llm.message ?? NOT_READY_MESSAGE);
      }

      // llm 모듈에 질문을 넘긴다. 모듈이 하는 일은 이렇다.
      // AI에게 SQL을 받고, 검사기로 검사하고, nl2sql 계정으로 이 사용자의 것만 보이게 실행한다.
      // 검사나 실행에 실패하면 오류를 알려 주고 AI에게 한 번 더 고치게 한다.
      // DB에 연결하지 못하는 것처럼 모듈이 다룰 수 없는 오류는 그대로 던진다.
      // 그 오류와 태그 이름 읽기의 오류 중 nl2sql 계정 설정 문제(위 nl2sqlSetupError)는 501로 바꾸고, 그 밖의 오류는 500이 간다.
      // 같은 사용자의 같은 질문(앞뒤 공백을 뗀 글자가 같음)이 처리 중이거나 1분 안에 성공했으면 모듈을 다시 부르지 않는다(answerOnce)
      const { result, how } = await answerOnce(`${userId}\n${question}`, async () => {
        let names: string[];
        try {
          names = await tagNames(llm, p.pool);
        } catch (e) {
          throw nl2sqlSetupError(e, 'tags') ?? e;
        }
        try {
          return await llm.askQuestion({
            question,
            uid: userId, // 내 보유 게임과 위시리스트를 보여 주는 뷰(my_owned_game, my_wishlist)가 이 사용자 것만 보인다
            country: COUNTRY, // 할인은 한국(KR) 것만 다룬다고 AI에게 알려 준다
            pool: p.pool,
            generator: p.generator,
            tagNames: names,
          });
        } catch (e) {
          throw nl2sqlSetupError(e, 'ask') ?? e;
        }
      });
      detail = how === null ? resultLog(result) : [how, ...resultLog(result)];

      if (result.status === 'unanswerable') {
        // AI가 이 DB로는 답할 수 없는 질문이라고 했다. message는 AI가 준 까닭이다
        throw new ApiError(422, 'UNANSWERABLE', result.message || '이 질문은 스팀조아 데이터로 답할 수 없어요.');
      }
      if (result.status === 'failed') throw failedError(result);

      // 결과 표에서 게임을 찾아 게임 카드를 만든다(gameCards.ts). 기억한 결과를 쓸 때도 요청마다 새로 읽어서,
      // 할인과 위시리스트 상태가 늘 지금 것이다. 게임 카드를 읽다가 DB 오류가 나도 질문의 답은 그대로 주고 games만 빈 목록으로 준다
      let cards: GameCard[] = [];
      try {
        const found = await gameCardsFromResult(userId, result.columns, result.rows);
        cards = found.games;
        detail.push(`게임 카드 ${cards.length}개 (${found.how})`);
      } catch (e) {
        detail.push(`게임 카드 읽기 실패(${failReason(e)}) · games는 빈 목록으로 줌`);
      }

      // 카드마다 이 사용자의 매칭 점수를 붙인다. ⑨ 내 게임과 같은 함수(matchPoints.ts의 matchPointsOf)라서
      // 같은 게임이면 ⑥ 게임 상세의 match.matchPoint, ⑨ 내 게임의 matchPoint와 같은 값이다.
      // 카드처럼 요청마다 새로 붙이고, 점수는 matchPoints.ts가 사용자마다 10분 동안 기억한 것을 쓴다. 처음 보는 게임만 새로 구한다.
      // 취향을 아직 모르거나 그 게임에서 추천 SQL이 DB 오류를 내면 그 카드만 null이다(matchPoints.ts가 정함).
      // 점수 구하기가 아예 실패해도 질문의 답과 카드는 그대로 주고 모든 카드의 matchPoint만 null로 준다. 카드 읽기 실패와 같은 방식이다
      let points = new Map<number, number | null>();
      if (cards.length > 0) {
        const t = Date.now();
        try {
          // 카드는 game 표의 게임이라 Steam 앱 번호가 늘 있다. 그래도 비어 있는 것은 빼고 묻는다
          points = await matchPointsOf(userId, cards.map((c) => c.appId).filter((a): a is number => a !== null));
          const scored = cards.filter((c) => c.appId !== null && (points.get(c.appId) ?? null) !== null).length;
          detail.push(`매칭 점수 붙인 카드 ${scored}/${cards.length}개 ${Date.now() - t}ms`);
        } catch (e) {
          points = new Map();
          detail.push(`매칭 점수 구하기 실패(${failReason(e)}) · matchPoint는 모두 null로 줌 · ${Date.now() - t}ms`);
        }
      }
      const games: AskGameCard[] = cards.map((c) => ({
        ...c,
        matchPoint: c.appId === null ? null : (points.get(c.appId) ?? null),
      }));

      // 성공이다. message는 AI가 SQL을 어떻게 짰는지 적은 한 줄이고, sql은 실제로 실행한 SQL이다.
      // games는 결과 표에서 찾은 게임의 카드다. 앞의 다섯 칸은 그대로 두고 뒤에 더했다.
      // 카드의 칸은 ⑧ 게임 검색의 DB 결과 항목과 같고, 맨 뒤에 matchPoint 하나가 더 있다
      res.json({
        question: result.question,
        message: result.message,
        sql: result.sql,
        columns: result.columns,
        rows: toRows(result),
        games,
      });
      logLine([who, '200', ...detail, `전체 ${Date.now() - t0}ms`]);
    } catch (e) {
      // 어떤 결과든 서버 창에 한 줄을 남긴 뒤, 오류는 그대로 위로 올려 errors.ts가 답하게 한다.
      // 예상하지 못한 오류(500)면 그 뒤에 errors.ts가 안내 블록(serverLog.ts)도 찍는다.
      // nl2sql 계정 설정 문제면 까닭(오류 번호와 확인할 것)을 남긴다
      if (e instanceof Nl2SqlSetupError) detail = [`까닭 ${e.why}`];
      const status = e instanceof ApiError ? `${e.status} ${e.code}` : `500 SERVER_ERROR · 오류 ${(e as Error)?.message}`;
      logLine([who, status, ...detail, `전체 ${Date.now() - t0}ms`]);
      throw e;
    }
  });
  return router;
}

/** 서버가 쓰는 질문하기 묶음이다. .env의 설정으로 AI와 nl2sql 연결 묶음을 만든다. */
export const askRouter = createAskRouter();
