import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { COUNTRY, MIN_REVIEWS, MIN_SCORE } from './shapes';

// 맞춤 추천 쿼리(db/03_recommend.sql) 실행. ③ 맞춤 추천과 ⑥ 게임 상세의 매칭 포인트가 함께 쓴다
// 계산은 03이 다 한다. 여기서는 SET과 쿼리를 실행하고 결과 줄을 돌려준다

export const PRIORITIES = ['MATCH', 'RATING', 'DISCOUNT', 'PRICE', 'ENDING'] as const;
export type Priority = (typeof PRIORITIES)[number];
export const isPriority = (v: unknown): v is Priority =>
  typeof v === 'string' && (PRIORITIES as readonly string[]).includes(v);

const MIN_MATCH = 50; // 추천으로 보여 줄 최소 일치 점수 (@min_match)

// 알고리즘이 아직 확정이 아니라서 파일을 요청마다 읽는다. 03만 바꿔도 서버를 다시 켜지 않고 반영된다
const RECOMMEND_SQL = join(__dirname, '..', '..', 'db', '03_recommend.sql');

// 03 결과에서 옮기는 칸. 03을 고치다 칸 이름이 바뀌면 빈칸으로 내보내지 않고 오류(500)로 알린다
const COLUMNS = [
  'app_id', 'title', 'rec_point', 'match_point', 'discount_bonus', 'tag_pt', 'company_pt',
  'matched_tags', 'similar_owned', 'recent_owned', 'fav_company',
  'review', 'reviews', 'adj_rating', 'cut', 'sale_price', 'lowest', 'expires_at',
  'taste_tags', 'rec_total', 'rec_page',
];

// 맨 위 설명과 SET 줄은 빼고, WITH로 시작하는 줄부터 끝까지가 쿼리 (대소문자·앞 공백은 상관없음)
async function readRecommendQuery(): Promise<string> {
  const text = await readFile(RECOMMEND_SQL, 'utf8');
  const start = text.search(/^[ \t]*WITH\b/im);
  if (start < 0) throw new Error(`${RECOMMEND_SQL}에 WITH로 시작하는 줄이 없습니다`);
  return text.slice(start);
}

export type RecommendRun = {
  userId: number;
  priority: Priority;
  app: number | null; // 게임 하나만 볼 때 그 게임 번호 (⑥ 매칭 포인트). 맞춤 추천은 null
  page: number; // 몇째 쪽 (1부터, 한 쪽에 20개)
};

// @변수는 연결마다 따로라서, SET과 쿼리를 같은 연결에서 이어서 실행한다
// 연결에 남은 값이 섞이지 않게 여덟 개를 매번 모두 넣는다 (맞춤 추천은 @app = NULL)
export async function runRecommendQuery({ userId, priority, app, page }: RecommendRun): Promise<RowDataPacket[]> {
  const query = await readRecommendQuery();
  const conn = await db.getConnection();
  try {
    await conn.query(
      'SET @uid = ?, @cc = ?, @min_score = ?, @min_reviews = ?, @min_match = ?, @priority = ?, @app = ?, @page = ?',
      [userId, COUNTRY, MIN_SCORE, MIN_REVIEWS, MIN_MATCH, priority, app, page],
    );
    const [rows, fields] = await conn.query<RowDataPacket[]>(query);
    const missing = COLUMNS.filter((c) => !fields.some((f) => f.name === c));
    if (missing.length > 0) throw new Error(`03_recommend.sql 결과에 칸이 없습니다: ${missing.join(', ')}`);
    return rows;
  } finally {
    conn.release();
  }
}

// 추천 이유: ③의 항목과 ⑥의 match가 같은 이름, 같은 규칙으로 쓴다
export function toReasons(r: RowDataPacket) {
  return {
    matchedTags: r.matched_tags ? (r.matched_tags as string).split(' · ') : [], // 03은 ' · '로 이어서 준다
    similarOwned: r.similar_owned,
    recentOwned: r.recent_owned,
    favoriteCompany: r.fav_company,
  };
}
