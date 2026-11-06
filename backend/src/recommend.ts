/**
 * 화면에서 맞춤 추천을 열거나 게임 상세에서 매칭 포인트를 볼 때, 점수 계산은 이 파일을 거친다.
 * 계산 자체는 db/03_recommend.sql이 모두 하고, 이 파일은 그 SQL을 실행해 결과 줄을 돌려준다.
 *
 * 하는 일
 * 1. db/03_recommend.sql 파일을 요청마다 읽어 계산 부분만 떼어 낸다.
 * 2. 사용자, 정렬 기준, 쪽 같은 입력 값을 SQL 변수(@로 시작하는 이름)에 넣고 실행한다.
 * 3. 결과에 필요한 칸이 모두 있는지 확인한다.
 * 4. 추천 이유를 화면에 보낼 모양으로 바꾼다.
 *
 * docs/api.md ③ 맞춤 추천과 ⑥ 게임 상세가 함께 쓴다.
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
// 정규식은 글자의 모양을 검사하는 식이다. /^[ \t]*WITH\b/im은 줄 맨 앞의 WITH라는 낱말을 찾는다.
// 앞에 공백이 있어도 되고, 대소문자는 가리지 않는다
// async와 await: 파일 읽기처럼 시간이 걸리는 일을 기다렸다가 다음 줄로 넘어가게 한다
async function readRecommendQuery(): Promise<string> {
  const text = await readFile(RECOMMEND_SQL, 'utf8');
  const start = text.search(/^[ \t]*WITH\b/im);
  if (start < 0) throw new Error(`${RECOMMEND_SQL}에 WITH로 시작하는 줄이 없습니다`); // throw: 멈추고 오류를 올려 보낸다
  return text.slice(start);
}

/** 추천 SQL에 넣을 입력 값이다. */
export type RecommendRun = {
  userId: number; // 사용자 번호다
  priority: Priority; // 정렬 기준이다
  // 게임 하나만 볼 때 그 게임의 Steam 앱 번호다. ⑥ 게임 상세의 매칭 포인트가 쓴다. 맞춤 추천은 null이다
  app: number | null;
  page: number; // 몇째 쪽인지다. 1부터 세고, 한 쪽에 20개다
};

/**
 * 추천 SQL을 실행하고 결과 줄을 돌려준다.
 * SQL의 @변수는 DB 연결 하나마다 따로 저장된다. 그래서 SET과 쿼리를 반드시 같은 연결에서 이어서 실행한다.
 * 연결은 여러 요청이 돌려쓰므로, 앞 요청이 남긴 값이 섞이지 않게 변수 여덟 개를 매번 모두 넣는다.
 */
export async function runRecommendQuery({ userId, priority, app, page }: RecommendRun): Promise<RowDataPacket[]> {
  const query = await readRecommendQuery();
  const conn = await db.getConnection(); // 연결 묶음에서 연결 하나를 빌린다
  // try와 finally: 중간에 오류가 나도 finally 부분은 꼭 실행된다. 빌린 연결을 반드시 돌려주려고 쓴다
  try {
    // SET 줄의 ?는 값이 들어갈 빈자리다. 아래 목록의 값이 차례로 들어간다
    await conn.query(
      'SET @uid = ?, @cc = ?, @min_score = ?, @min_reviews = ?, @min_match = ?, @priority = ?, @app = ?, @page = ?',
      [userId, COUNTRY, MIN_SCORE, MIN_REVIEWS, MIN_MATCH, priority, app, page],
    );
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
