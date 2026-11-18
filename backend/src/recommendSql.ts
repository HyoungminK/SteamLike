/**
 * 화면에서 맞춤 추천을 열거나, 게임 상세나 내 게임 탭에서 매칭 점수를 볼 때, 점수 계산은 이 파일을 거친다.
 * 계산 자체는 db/03_recommend.sql이 모두 하고, 이 파일은 그 SQL을 실행해 결과 줄을 돌려준다.
 *
 * 하는 일
 * 1. db/03_recommend.sql 파일을 읽어, WITH 앞의 SET 줄(기본값)과 WITH부터의 계산으로 나눈다.
 *    읽어서 나눈 결과는 기억해 두고, 파일 수정 시각이 바뀌었을 때만 다시 읽는다.
 *    바뀌었으면 ⑨ 내 게임이 기억해 둔 점수와 취향도 모두 지우게 알린다(onRecommendSqlChange).
 *    WITH 앞에 @변수에 값을 넣는 SET이 아닌 문장이 있으면 실행하지 않고 500 오류로 알린다.
 * 2. SET 줄을 먼저 실행하고, 사용자, 정렬 기준, 쪽, 할인 조건 같은 입력 값을 SQL 변수(@로 시작하는 이름) 13개에
 *    넣어 덮어쓴 뒤 계산을 실행한다.
 * 3. 이번에 쓰려는 변수가 SQL에 있는지, 결과에 필요한 칸이 모두 있는지 확인한다. 없으면 500 오류로 알린다.
 *    다만 "할인하는 게임만 보기"의 @only_discount가 없으면 그 SQL로는 아직 쓸 수 없는 기능이라 501로 알린다.
 * 4. 게임 하나의 매칭 결과(runMatchQuery)를 준다. ⑥ 게임 상세와 ⑨ 내 게임이 같은 함수를 쓴다.
 * 5. 추천 이유를 화면에 보낼 모양으로 바꾼다.
 *
 * docs/api.md ③ 맞춤 추천, ⑥ 게임 상세, ⑨ 내 게임이 함께 쓴다.
 */
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import { COUNTRY, MIN_REVIEWS, MIN_SCORE } from './shapes';

/**
 * 맞춤 추천의 정렬 기준 다섯 가지다.
 * MATCH는 추천 점수 높은 순, RATING은 평가 좋은 순, DISCOUNT는 할인 큰 순,
 * PRICE는 싼 순, ENDING은 할인이 빨리 끝나는 순이다.
 */
export const PRIORITIES = ['MATCH', 'RATING', 'DISCOUNT', 'PRICE', 'ENDING'] as const;
export type Priority = (typeof PRIORITIES)[number];
/** 보낸 값이 다섯 가지 정렬 기준 중 하나인지 확인한다. 대문자까지 똑같아야 한다. */
export const isPriority = (v: unknown): v is Priority =>
  typeof v === 'string' && (PRIORITIES as readonly string[]).includes(v);

// 추천으로 보여 줄 최소 매칭 점수다. 100점 만점에 50점 미만인 게임은 추천 목록에서 뺀다.
// SQL에서는 @min_match라는 이름으로 쓴다
const MIN_MATCH = 50;

// 추천 SQL 파일의 위치다. 추천 계산 방식이 아직 확정되지 않아서, 서버를 다시 켜지 않아도 고친 파일이 바로 반영되게 한다.
// 요청마다 파일 수정 시각만 보고, 바뀌었을 때만 다시 읽는다(readRecommendSql).
// __dirname은 이 파일이 있는 폴더(backend/src)다. 두 단계 위로 올라가 db 폴더를 찾는다
const RECOMMEND_SQL = join(__dirname, '..', '..', 'db', '03_recommend.sql');

// "할인하는 게임만 보기"를 아직 모르는 추천 SQL일 때 줄 오류다. 501은 서버가 아직 이 기능을 쓸 수 없다는 HTTP 상태 코드다.
// 지금 저장소의 03_recommend.sql에는 할인 변수가 없어서 onSaleOnly=true를 보내면 이 오류가 간다.
// 할인 변수가 있는 새 추천 SQL로 바뀌면 코드를 고치지 않아도 이 오류가 나지 않고 그대로 동작한다
const onSaleNotReady = () =>
  new ApiError(501, 'NOT_IMPLEMENTED', '할인 중인 게임만 보기는 새 추천 SQL이 들어오면 쓸 수 있어요.');

// 추천 결과에 꼭 있어야 하는 칸 이름이다.
// 누가 SQL을 고치다 칸 이름이 바뀌면, 화면에 빈칸을 보내는 대신 500 오류로 바로 알 수 있게 한다
const COLUMNS = [
  'app_id', 'title', 'rec_point', 'match_point', 'discount_bonus', 'tag_pt', 'company_pt',
  'matched_tags', 'similar_owned', 'recent_owned', 'fav_company',
  'review', 'reviews', 'adj_rating', 'cut', 'sale_price', 'lowest', 'expires_at',
  'taste_tags', 'rec_total', 'rec_page',
];

/** SQL 파일을 나눈 결과다. defaults는 WITH 앞의 SET 문장들, query는 WITH부터 끝까지의 계산이다. */
type RecommendSql = { defaults: string[]; query: string };

// 읽어서 나눈 SQL 파일의 기억이다.
// - 무엇을: 파일 수정 시각(mtimeMs, 밀리초)과, 그때 읽어서 나눈 결과(sql)다. sql은 읽는 중이면 아직 끝나지 않은 Promise다
// - 얼마나 오래: 파일 수정 시각이 바뀔 때까지다. 서버를 다시 켜면 비워진다
// - 언제 바꾸나: 요청마다 수정 시각을 보고, 다르면 파일을 다시 읽어 바꾼다.
//   파일이 잘못돼서 나누다 오류가 났으면 그 오류도 기억해서, 같은 파일로는 요청마다 같은 500이 난다. 파일을 고치면 다시 읽는다
let loaded: { mtimeMs: number; sql: Promise<RecommendSql> } | null = null;
// SQL 파일이 바뀌었을 때 알려 줄 곳이다. matchPoints.ts가 점수와 취향 기억을 모두 지우는 함수를 여기에 넣는다
const changeListeners: (() => void)[] = [];

/**
 * 추천 SQL 파일(db/03_recommend.sql)의 수정 시각이 바뀌어 다시 읽을 때 부를 함수를 넣는다.
 * 서버를 켠 뒤 처음 읽을 때는 부르지 않는다. 그때는 기억해 둔 것이 아직 없기 때문이다.
 */
export function onRecommendSqlChange(listener: () => void): void {
  changeListeners.push(listener);
}

/**
 * 추천 SQL 파일의 수정 시각만 보고, 바뀌었으면 다시 읽고 onRecommendSqlChange로 알린다.
 * ⑨ 내 게임(matchPoints.ts)이 기억해 둔 점수와 취향을 꺼내기 전에 부른다. 까닭은 matchPoints.ts의 inTurn 설명에 있다.
 * 파일이 없거나 잘못돼서 오류가 나도 여기서는 던지지 않는다. 그 오류는 추천 SQL을 실제로 실행할 때 다시 난다.
 * 그때 어떻게 답하는지는 아래 isDbError 설명에 있다.
 */
export async function checkRecommendSqlFile(): Promise<void> {
  try {
    await readRecommendSql();
  } catch {
    // 위 설명대로 여기서는 무시한다
  }
}

// SQL 파일을 읽어 나눈 결과를 돌려준다. 파일 수정 시각이 기억한 것과 같으면 기억한 결과를 그대로 쓴다.
// 그래서 파일을 그대로 두면 서버를 켠 뒤 한 번만 읽는다. "매칭 높은 순"처럼 추천 SQL을 수백 번 돌릴 때도 파일은 다시 읽지 않는다
async function readRecommendSql(): Promise<RecommendSql> {
  const { mtimeMs } = await stat(RECOMMEND_SQL);
  if (loaded === null || loaded.mtimeMs !== mtimeMs) {
    const changed = loaded !== null;
    loaded = { mtimeMs, sql: parseRecommendSql() };
    if (changed) {
      console.log('추천 SQL 파일이 바뀌어 다시 읽음: 내 게임 점수와 취향 기억을 모두 지움');
      for (const listener of changeListeners) listener();
    }
  }
  return loaded.sql;
}

// SQL 파일을 두 부분으로 나눈다.
// 1. WITH로 시작하는 줄 앞부분: 설명 주석과 SET 줄이다. SET 줄은 SQL 작성자가 정한 변수의 기본값이라 먼저 실행한다.
//    백엔드가 넣는 13개 말고 다른 변수(예: @cluster_threshold)를 SET 줄에만 정해도, 그 값이 비지 않고 쓰이게 하려는 것이다
// 2. WITH로 시작하는 줄부터 끝까지: 실제 계산이다
// 정규식 /^[ \t]*WITH\b/im은 줄 맨 앞의 WITH라는 낱말을 찾는다. 앞에 공백이 있어도 되고, 대소문자는 가리지 않는다
async function parseRecommendSql(): Promise<RecommendSql> {
  const text = await readFile(RECOMMEND_SQL, 'utf8');
  const start = text.search(/^[ \t]*WITH\b/im);
  if (start < 0) throw new Error(`${RECOMMEND_SQL}에 WITH로 시작하는 줄이 없습니다`);
  return { defaults: splitStatements(text.slice(0, start)).map(checkSet), query: text.slice(start) };
}

// SQL 글을 ;로 나눠 문장 목록을 만든다. 주석은 빼고, 빈 문장은 버린다.
// 따옴표(', ", `) 안과 주석 안의 ;에서는 나누지 않는다. 주석은 MySQL 규칙대로 "-- "(뒤에 빈칸이나 줄바꿈), #, /* */이다
function splitStatements(sql: string): string[] {
  const statements: string[] = [];
  let cur = '';
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if ((c === '-' && sql[i + 1] === '-' && (i + 2 >= sql.length || /\s/.test(sql[i + 2]))) || c === '#') {
      while (i < sql.length && sql[i] !== '\n') i++; // 줄 끝까지 건너뛴다
      cur += '\n';
    } else if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 1;
      cur += ' ';
    } else if (c === "'" || c === '"' || c === '`') {
      // 따옴표 안은 그대로 옮긴다. 역슬래시 다음 글자와 따옴표를 두 번 쓴 것('')은 끝으로 보지 않는다
      let j = i + 1;
      for (; j < sql.length; j++) {
        if (sql[j] === '\\' && c !== '`') j++;
        else if (sql[j] === c && sql[j + 1] === c) j++;
        else if (sql[j] === c) break;
      }
      cur += sql.slice(i, j + 1);
      i = j;
    } else if (c === ';') {
      statements.push(cur);
      cur = '';
    } else {
      cur += c;
    }
  }
  statements.push(cur);
  return statements.map((s) => s.trim()).filter((s) => s !== '');
}

// 문장이 @변수에 값을 넣는 SET인지 검사하고, 그렇지 않으면 실행하지 않고 오류를 던진다. errors.ts가 500으로 답한다.
// - SET이 아닌 문장이다. 예를 들어 SELECT나 UPDATE다. 파일을 고치다 섞여 들어간 문장이 백엔드 계정으로 실행되지 않게 한다
// - @변수가 아닌 것에 값을 넣는다. 예를 들어 SET SESSION sql_mode나 SET @@time_zone이다.
//   DB 연결은 여러 요청이 돌려쓰므로, 세션 설정을 바꾸면 추천과 상관없는 다른 요청의 결과까지 바뀐다
// SET @a = 1, @b = COALESCE(@x, 2)처럼 한 문장에 여럿을 넣어도 된다. 괄호와 따옴표 밖의 쉼표로 나눠 하나씩 본다
function checkSet(statement: string, index: number): string {
  const head = statement.split(/\s+/).slice(0, 3).join(' ');
  const m = /^SET\s+([\s\S]+)$/i.exec(statement);
  if (!m) throw new Error(`03_recommend.sql의 WITH 앞에 SET이 아닌 문장이 있습니다 (${index + 1}번째 문장: ${head} …)`);
  for (const part of splitTopLevelCommas(m[1])) {
    if (!/^@[A-Za-z0-9_$.]+\s*:?=/.test(part.trim())) {
      throw new Error(`03_recommend.sql의 SET 줄은 @변수에만 값을 넣을 수 있습니다 (${index + 1}번째 문장: ${part.trim().slice(0, 40)})`);
    }
  }
  return statement;
}

// 쉼표로 나눈다. 괄호 안과 따옴표 안의 쉼표에서는 나누지 않는다
function splitTopLevelCommas(s: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let depth = 0; // 열린 괄호 수다
  let quote: string | null = null; // 지금 안에 있는 따옴표다. 따옴표 밖이면 null이다
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote !== null) {
      if (c === '\\' && quote !== '`') cur += s[i++];
      else if (c === quote) quote = null;
    } else if (c === "'" || c === '"' || c === '`') {
      quote = c;
    } else if (c === '(') {
      depth++;
    } else if (c === ')') {
      depth--;
    } else if (c === ',' && depth === 0) {
      parts.push(cur);
      cur = '';
      continue;
    }
    cur += s[i];
  }
  parts.push(cur);
  return parts;
}

/**
 * DB가 낸 오류인지 본다. mysql2는 MySQL 오류에 오류 번호(errno)를 붙인다. 예를 들어 1690은 값이 범위를 넘었다는 뜻이다.
 * Steam 평점이 50% 미만인 게임은 추천 SQL이 보정 평점을 구하다 1690이 난다.
 * 이 파일이 던지는 설정 오류(SQL 파일에 변수나 칸이 없음, SET 줄이 잘못됨)에는 번호가 없다.
 * ⑥ 게임 상세와 ⑨ 내 게임은 DB 오류면 그 게임의 점수만 비우고, 설정 오류면 500으로 답한다.
 * 이 규칙의 설명은 여기 한 곳에 둔다. games.ts와 matchPoints.ts는 이곳을 가리킨다.
 * 다만 추천 SQL 파일을 찾지 못하거나 읽지 못한 오류에는 Node.js가 음수 번호(예: -4058)를 붙인다.
 * 그래서 그때는 ⑥ 게임 상세와 ⑨ 내 게임도 DB 오류처럼 점수만 비우고, ③ 맞춤 추천만 500으로 답한다.
 */
export const isDbError = (e: unknown): e is Error & { errno: number } =>
  typeof (e as { errno?: unknown } | null)?.errno === 'number';

/**
 * 맞춤 추천의 할인 조건이다. 화면의 "할인하는 게임만 보기"와 범위 칸이 정한다.
 * - onSaleOnly: true면 지금 할인 중인 게임만 추천한다. SQL에서는 @only_discount(1 또는 0)다
 * - minDiscount, maxDiscount: 할인율(%) 범위다. SQL에서는 @min_cut, @max_cut이다
 * - minPrice, maxPrice: 할인가(원) 범위다. SQL에서는 @min_price, @max_price다
 * 범위에서 보내지 않은 쪽은 null이고, 그 조건은 걸지 않는다.
 * 범위는 onSaleOnly가 true일 때만 쓰인다. 그렇게 오는지는 recommendations.ts가 먼저 검사한다.
 */
export type RecommendFilter = {
  onSaleOnly: boolean;
  minDiscount: number | null;
  maxDiscount: number | null;
  minPrice: number | null;
  maxPrice: number | null;
};
/**
 * 할인 조건을 하나도 걸지 않는다는 뜻의 기본값이다. runRecommendQuery에 filter를 넘기지 않으면 이 값을 쓴다.
 * ⑥ 게임 상세와 ⑨ 내 게임이 쓰는 runMatchQuery가 그렇게 부른다. ③ 맞춤 추천은 늘 filter를 넘긴다.
 */
export const NO_FILTER: RecommendFilter = { onSaleOnly: false, minDiscount: null, maxDiscount: null, minPrice: null, maxPrice: null };

/** 추천 SQL에 넣을 입력 값이다. */
export type RecommendRun = {
  userId: number; // 사용자 번호다
  priority: Priority; // 정렬 기준이다
  // 게임 하나만 볼 때 그 게임의 Steam 앱 번호다. ⑥ 게임 상세와 ⑨ 내 게임의 매칭 점수가 쓴다. 맞춤 추천은 null이다
  app: number | null;
  page: number; // 몇째 쪽인지다. 1부터 세고, 한 쪽에 20개다
  // 할인 조건이다. 넘기지 않으면(?) 조건 없음(NO_FILTER)이다. 게임 하나만 볼 때(app)는 SQL이 이 조건을 보지 않는다
  filter?: RecommendFilter;
};

// SQL에 그 @변수가 쓰였는지 본다. 대소문자는 가리지 않는다. MySQL이 변수 이름의 대소문자를 가리지 않기 때문이다.
// 주석(-- 뒤)에만 이름이 있으면 실제로는 쓰지 않으므로, 주석을 지운 SQL을 받아서 찾는다.
// \b는 낱말의 끝이라는 뜻이다. @min_cut을 찾을 때 @min_cutoff 같은 다른 이름이 걸리지 않게 한다
const usesVariable = (sqlWithoutComments: string, name: string) => new RegExp(`@${name}\\b`, 'i').test(sqlWithoutComments);

/**
 * 추천 SQL을 실행하고 결과 줄을 돌려준다. 같은 DB 연결에서 아래 순서로 한 문장씩 실행한다.
 * 1. 파일의 WITH 앞에 있는 SET 문장을 차례로 실행한다. SQL 작성자가 정한 기본값이다
 * 2. 백엔드의 변수 13개를 SET해서 덮어쓴다. 사용자, 정렬, 쪽, 할인 조건처럼 요청마다 다른 값이다
 * 3. 계산(WITH부터 끝까지)을 실행한다
 * SQL의 @변수는 DB 연결 하나마다 따로 저장되고, 다음에 다시 넣기 전까지 그 연결에 남는다.
 * 그래서 SET과 쿼리를 반드시 같은 연결에서 이어서 실행한다.
 * 연결은 여러 요청이 돌려쓴다. 예를 들어 "할인하는 게임만 보기"로 @only_discount = 1을 넣은 연결을
 * 다음 요청이 그대로 받으면, 그 요청은 조건을 보내지 않았는데도 할인 게임만 받게 된다.
 * 이런 일이 없게 쓰지 않는 변수까지 13개를 매번 모두 넣는다. 쓰지 않는 할인 조건은 0이나 null을 넣는다.
 * 파일의 SET 줄도 매번 먼저 실행하므로, SET 줄에만 있는 변수도 요청마다 기본값으로 돌아간다.
 * 한 번에 여러 문장을 보내는 설정(multipleStatements)은 켜지 않는다. 문장을 하나씩 보내서 필요 없기 때문이다.
 */
export async function runRecommendQuery({ userId, priority, app, page, filter = NO_FILTER }: RecommendRun): Promise<RowDataPacket[]> {
  const { defaults, query } = await readRecommendSql();

  // 넣을 변수 13개다. [이름, 값, 이번에 쓰는지]를 한 줄씩 적었다.
  // 앞의 8개는 늘 쓴다. 할인 조건 5개는 조건을 걸 때만 "쓴다"로 본다.
  // 조건을 걸지 않을 때는 SQL에 그 변수가 없어도 되므로, 할인 조건이 없는 예전 SQL로도 그대로 돌아간다
  const vars: [name: string, value: unknown, used: boolean][] = [
    ['uid', userId, true],
    ['cc', COUNTRY, true],
    ['min_score', MIN_SCORE, true],
    ['min_reviews', MIN_REVIEWS, true],
    ['min_match', MIN_MATCH, true],
    ['priority', priority, true],
    ['app', app, true],
    ['page', page, true],
    ['only_discount', filter.onSaleOnly ? 1 : 0, filter.onSaleOnly],
    ['min_cut', filter.minDiscount, filter.minDiscount !== null],
    ['max_cut', filter.maxDiscount, filter.maxDiscount !== null],
    ['min_price', filter.minPrice, filter.minPrice !== null],
    ['max_price', filter.maxPrice, filter.maxPrice !== null],
  ];
  // 쓰려는 변수가 SQL에 없으면 실행하지 않고 오류를 던진다. errors.ts가 500으로 답한다.
  // 그냥 실행하면 SQL이 그 조건을 모른 채 조건 없는 결과를 줘서, 화면에서는 잘못을 알아채기 어렵다.
  // 추천 SQL을 바꾸다 변수 이름이 달라졌을 때 바로 알 수 있게 하려는 것이다.
  // 다만 "할인하는 게임만 보기"의 @only_discount가 없으면 할인 조건을 모르는 SQL이라, 고장이 아니라 아직 없는 기능이다.
  // 그때는 501 NOT_IMPLEMENTED로 답하고 서버 창에 빠진 변수 이름을 남긴다.
  // @only_discount는 있는데 범위 변수(@min_cut 등)만 없는 것처럼 그 밖의 경우는 설정 오류라서 500이다
  const withoutComments = query.replace(/--[^\n]*/g, '');
  const missingVars = vars.filter(([name, , used]) => used && !usesVariable(withoutComments, name)).map(([name]) => `@${name}`);
  if (missingVars.includes('@only_discount')) {
    console.warn(`맞춤 추천: 03_recommend.sql에 할인 변수가 없어서 onSaleOnly=true에 501로 답함 (없는 변수: ${missingVars.join(', ')})`);
    throw onSaleNotReady();
  }
  if (missingVars.length > 0) throw new Error(`03_recommend.sql에 쓰려는 변수가 없습니다: ${missingVars.join(', ')}`);

  const conn = await db.getConnection(); // 연결 묶음에서 연결 하나를 빌린다
  // 중간에 오류가 나도 finally에서 빌린 연결을 반드시 돌려준다
  try {
    // 1. 파일의 SET 줄(기본값)을 하나씩 실행한다.
    //    실패하면 SQL 파일이 잘못된 것이라, DB 오류 번호를 떼고 설정 오류로 던진다.
    //    그래야 ⑥ 게임 상세와 ⑨ 내 게임도 점수만 비우지 않고 500으로 알린다(isDbError 참고)
    for (const [i, statement] of defaults.entries()) {
      try {
        await conn.query(statement);
      } catch (e) {
        throw new Error(`03_recommend.sql의 SET 줄을 실행하지 못했습니다 (${i + 1}번째 SET): ${(e as Error).message}`);
      }
    }
    // 2. SET @uid = ?, @cc = ?, ... 처럼 13개를 한 줄로 만들어 덮어쓴다. ?에는 값 목록이 차례로 들어간다
    await conn.query(`SET ${vars.map(([name]) => `@${name} = ?`).join(', ')}`, vars.map(([, value]) => value));
    // 3. 계산을 실행한다
    const [rows, fields] = await conn.query<RowDataPacket[]>(query);
    // 결과에 빠진 칸이 있으면 오류를 던진다. errors.ts가 500으로 답한다
    const missing = COLUMNS.filter((c) => !fields.some((f) => f.name === c));
    if (missing.length > 0) throw new Error(`03_recommend.sql 결과에 칸이 없습니다: ${missing.join(', ')}`);
    return rows;
  } finally {
    conn.release();
  }
}

/**
 * 게임 하나의 매칭 결과 줄을 돌려준다. 추천 SQL을 이 게임 하나만으로(@app) 실행한다.
 * ⑥ 게임 상세의 match와 ⑨ 내 게임의 matchPoint가 이 함수 하나를 함께 써서, 같은 게임이면 같은 점수가 나온다.
 * 이미 가진 게임이나 검증된 게임이 아닌 게임도 점수를 준다. SQL이 @app을 받으면 후보 조건과 최소 매칭을 거치지 않기 때문이다.
 * 할인 조건은 넘기지 않는다. 그래서 맞춤 추천에서 "할인하는 게임만 보기"를 켰는지와 상관없이 같은 점수가 나온다.
 * 취향 태그가 0개, 곧 아직 취향을 알 수 없는 사용자면 null이다. 보유 게임이 없거나 보유 게임의 태그를 아직 받지 못했을 때다.
 * 보유 게임을 하나도 해 보지 않은 사용자는 null이 아니다. 추천 SQL이 플레이 시간을 따지지 않고 점수 0인 태그를 취향으로 잡기 때문이다.
 * 이 차이는 library.ts의 TASTE_SQL 설명에 있다.
 * 사용자가 있는지는 부르는 쪽이 먼저 본다.
 */
export async function runMatchQuery(userId: number, appId: number): Promise<RowDataPacket | null> {
  const [r] = await runRecommendQuery({ userId, priority: 'MATCH', app: appId, page: 1 });
  return r === undefined || r.taste_tags === 0 ? null : r;
}

/**
 * 추천 이유를 화면에 보낼 모양으로 바꾼다. ③ 맞춤 추천의 항목과 ⑥ 게임 상세의 match가 같은 규칙으로 쓴다.
 * 겹치는 취향 태그는 SQL이 "Strategy(1위)"처럼 태그 이름 뒤에 순위를 붙여 가운뎃점으로 이어 준다. 그래서 다시 나눠 목록으로 만든다.
 * 겹치는 태그가 없으면 빈 목록이다.
 */
export function toReasons(r: RowDataPacket) {
  return {
    matchedTags: r.matched_tags ? (r.matched_tags as string).split(' · ') : [],
    similarOwned: r.similar_owned,
    recentOwned: r.recent_owned,
    favoriteCompany: r.fav_company,
  };
}
