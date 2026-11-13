/**
 * 화면에서 맞춤 추천을 열거나 게임 상세에서 매칭 포인트를 볼 때, 점수 계산은 이 파일을 거친다.
 * 계산 자체는 db/03_recommend.sql이 모두 하고, 이 파일은 그 SQL을 실행해 결과 줄을 돌려준다.
 *
 * 하는 일
 * 1. db/03_recommend.sql 파일을 요청마다 읽어 계산 부분만 떼어 낸다.
 * 2. 사용자, 정렬 기준, 쪽, 할인 조건 같은 입력 값을 SQL 변수(@로 시작하는 이름) 13개에 넣고 실행한다.
 * 3. 이번에 쓰려는 변수가 SQL에 있는지, 결과에 필요한 칸이 모두 있는지 확인한다. 없으면 500 오류로 알린다.
 * 4. 게임 하나의 매칭 결과(runMatchQuery)를 준다. ⑥ 게임 상세와 ⑨ 내 게임이 같은 함수를 쓴다.
 * 5. 추천 이유를 화면에 보낼 모양으로 바꾼다.
 *
 * docs/api.md ③ 맞춤 추천, ⑥ 게임 상세, ⑨ 내 게임이 함께 쓴다.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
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

// 추천 계산 방식이 아직 확정되지 않아서 SQL 파일을 요청마다 새로 읽는다.
// 그래서 db/03_recommend.sql만 고쳐도 서버를 다시 켜지 않고 바로 반영된다.
// __dirname은 이 파일이 있는 폴더(backend/src)다. 두 단계 위로 올라가 db 폴더를 찾는다
const RECOMMEND_SQL = join(__dirname, '..', '..', 'db', '03_recommend.sql');

// 추천 결과에 꼭 있어야 하는 칸 이름이다.
// 누가 SQL을 고치다 칸 이름이 바뀌면, 화면에 빈칸을 보내는 대신 500 오류로 바로 알 수 있게 한다
const COLUMNS = [
  'app_id', 'title', 'rec_point', 'match_point', 'discount_bonus', 'tag_pt', 'company_pt',
  'matched_tags', 'similar_owned', 'recent_owned', 'fav_company',
  'review', 'reviews', 'adj_rating', 'cut', 'sale_price', 'lowest', 'expires_at',
  'taste_tags', 'rec_total', 'rec_page',
];

// SQL 파일에서 실제 계산 부분만 떼어 낸다.
// 파일 맨 위에는 설명과 시험용 SET 줄이 있어서, WITH로 시작하는 줄부터 끝까지만 쓴다.
// 정규식 /^[ \t]*WITH\b/im은 줄 맨 앞의 WITH라는 낱말을 찾는다. 앞에 공백이 있어도 되고, 대소문자는 가리지 않는다
async function readRecommendQuery(): Promise<string> {
  const text = await readFile(RECOMMEND_SQL, 'utf8');
  const start = text.search(/^[ \t]*WITH\b/im);
  if (start < 0) throw new Error(`${RECOMMEND_SQL}에 WITH로 시작하는 줄이 없습니다`);
  return text.slice(start);
}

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
/** 할인 조건을 하나도 걸지 않는다는 뜻의 기본값이다. 조건 없는 맞춤 추천과 게임 상세의 매칭 포인트가 쓴다. */
export const NO_FILTER: RecommendFilter = { onSaleOnly: false, minDiscount: null, maxDiscount: null, minPrice: null, maxPrice: null };

/** 추천 SQL에 넣을 입력 값이다. */
export type RecommendRun = {
  userId: number; // 사용자 번호다
  priority: Priority; // 정렬 기준이다
  // 게임 하나만 볼 때 그 게임의 Steam 앱 번호다. ⑥ 게임 상세의 매칭 포인트가 쓴다. 맞춤 추천은 null이다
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
 * 추천 SQL을 실행하고 결과 줄을 돌려준다.
 * SQL의 @변수는 DB 연결 하나마다 따로 저장되고, 다음에 다시 넣기 전까지 그 연결에 남는다.
 * 그래서 SET과 쿼리를 반드시 같은 연결에서 이어서 실행한다.
 * 연결은 여러 요청이 돌려쓴다. 예를 들어 "할인하는 게임만 보기"로 @only_discount = 1을 넣은 연결을
 * 다음 요청이 그대로 받으면, 그 요청은 조건을 보내지 않았는데도 할인 게임만 받게 된다.
 * 이런 일이 없게 쓰지 않는 변수까지 13개를 매번 모두 넣는다. 쓰지 않는 할인 조건은 0이나 null을 넣는다.
 */
export async function runRecommendQuery({ userId, priority, app, page, filter = NO_FILTER }: RecommendRun): Promise<RowDataPacket[]> {
  const query = await readRecommendQuery();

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
  // 추천 SQL을 바꾸다 변수 이름이 달라졌을 때 바로 알 수 있게 하려는 것이다
  const withoutComments = query.replace(/--[^\n]*/g, '');
  const missingVars = vars.filter(([name, , used]) => used && !usesVariable(withoutComments, name)).map(([name]) => `@${name}`);
  if (missingVars.length > 0) throw new Error(`03_recommend.sql에 쓰려는 변수가 없습니다: ${missingVars.join(', ')}`);

  const conn = await db.getConnection(); // 연결 묶음에서 연결 하나를 빌린다
  // 중간에 오류가 나도 finally에서 빌린 연결을 반드시 돌려준다
  try {
    // SET @uid = ?, @cc = ?, ... 처럼 13개를 한 줄로 만든다. ?는 값이 들어갈 빈자리이고, 값 목록이 차례로 들어간다
    await conn.query(`SET ${vars.map(([name]) => `@${name} = ?`).join(', ')}`, vars.map(([, value]) => value));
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
 * 취향 태그가 0개, 곧 아직 취향을 알 수 없는 사용자면 null이다. 게임 정보가 덜 채워졌거나 플레이 기록이 없을 때다.
 * 사용자가 있는지는 부르는 쪽이 먼저 본다.
 */
export async function runMatchQuery(userId: number, appId: number): Promise<RowDataPacket | null> {
  const [r] = await runRecommendQuery({ userId, priority: 'MATCH', app: appId, page: 1 });
  return r === undefined || r.taste_tags === 0 ? null : r;
}

/**
 * 추천 이유를 화면에 보낼 모양으로 바꾼다. ③ 맞춤 추천의 항목과 ⑥ 게임 상세의 match가 같은 규칙으로 쓴다.
 * 겹치는 취향 태그는 SQL이 태그 이름을 가운뎃점으로 이어 붙인 글자로 주므로, 다시 나눠 목록으로 만든다.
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
