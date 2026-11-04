import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import { COUNTRY, MIN_REVIEWS, MIN_SCORE, parseUserId, toDeal } from './shapes';

// ③ 맞춤 추천: GET /users/{userId}/recommendations (docs/api.md ③)
// 계산은 db/03_recommend.sql이 다 한다. 여기서는 결과를 명세 ③ 모양으로 옮기기만 한다
export const recommendationsRouter = Router();

const PRIORITIES = ['MATCH', 'RATING', 'DISCOUNT', 'PRICE', 'ENDING'] as const;
type Priority = (typeof PRIORITIES)[number];
const isPriority = (v: unknown): v is Priority => typeof v === 'string' && (PRIORITIES as readonly string[]).includes(v);

const MIN_MATCH = 50; // 추천으로 보여 줄 최소 일치 점수 (@min_match)

// 알고리즘이 아직 확정이 아니라서 파일을 요청마다 읽는다. 03만 바꿔도 서버를 다시 켜지 않고 반영된다
const RECOMMEND_SQL = join(__dirname, '..', '..', 'db', '03_recommend.sql');

// 03 결과에서 옮기는 칸. 03을 고치다 칸 이름이 바뀌면 빈칸으로 내보내지 않고 오류(500)로 알린다
const COLUMNS = [
  'app_id', 'title', 'rec_point', 'match_point', 'discount_bonus', 'tag_pt', 'company_pt',
  'matched_tags', 'similar_owned', 'recent_owned', 'fav_company',
  'review', 'reviews', 'adj_rating', 'cut', 'sale_price', 'lowest', 'expires_at',
];

// 맨 위 설명과 SET 줄은 빼고, WITH로 시작하는 줄부터 끝까지가 쿼리 (대소문자·앞 공백은 상관없음)
async function readRecommendQuery(): Promise<string> {
  const text = await readFile(RECOMMEND_SQL, 'utf8');
  const start = text.search(/^[ \t]*WITH\b/im);
  if (start < 0) throw new Error(`${RECOMMEND_SQL}에 WITH로 시작하는 줄이 없습니다`);
  return text.slice(start);
}

// @변수는 연결마다 따로라서, SET과 쿼리를 같은 연결에서 이어서 실행한다
async function runRecommendQuery(userId: number, priority: Priority): Promise<RowDataPacket[]> {
  const query = await readRecommendQuery();
  const conn = await db.getConnection();
  try {
    await conn.query(
      'SET @uid = ?, @cc = ?, @min_score = ?, @min_reviews = ?, @min_match = ?, @priority = ?',
      [userId, COUNTRY, MIN_SCORE, MIN_REVIEWS, MIN_MATCH, priority],
    );
    const [rows, fields] = await conn.query<RowDataPacket[]>(query);
    const missing = COLUMNS.filter((c) => !fields.some((f) => f.name === c));
    if (missing.length > 0) throw new Error(`03_recommend.sql 결과에 칸이 없습니다: ${missing.join(', ')}`);
    return rows;
  } finally {
    conn.release();
  }
}

recommendationsRouter.get('/users/:userId/recommendations', async (req, res) => {
  const userId = parseUserId(req.params.userId);
  // 안 보내면 MATCH. 빈 값(?priority=), 소문자, 두 번 보낸 값은 잘못된 값
  const priority = req.query.priority === undefined ? 'MATCH' : req.query.priority;
  if (!isPriority(priority)) {
    throw new ApiError(400, 'BAD_PRIORITY', 'priority는 MATCH, RATING, DISCOUNT, PRICE, ENDING 중 하나여야 합니다.');
  }

  const [users] = await db.query<RowDataPacket[]>('SELECT 1 FROM steam_user WHERE user_id = ?', [userId]);
  if (users.length === 0) {
    throw new ApiError(404, 'USER_NOT_FOUND', '그런 사용자가 없습니다. /enter로 먼저 입장하세요.');
  }

  const rows = await runRecommendQuery(userId, priority);

  // 03 결과에 없는 배너, 정가, 할인 페이지 주소: 추천된 게임 번호로 한 번 더 읽는다
  // 할인 중인지는 다른 API처럼 discounted_game의 KR 줄로만, game과는 itad_game_id로 잇는다
  const extra = new Map<number, RowDataPacket>();
  if (rows.length > 0) {
    const [extraRows] = await db.query<RowDataPacket[]>(
      `SELECT g.steam_app_id, g.banner_url, d.itad_game_id AS deal_itad_id, d.regular_price, d.deal_url
         FROM game g
         LEFT JOIN discounted_game d ON d.itad_game_id = g.itad_game_id AND d.country_code = ?
        WHERE g.steam_app_id IN (?)`,
      [COUNTRY, rows.map((r) => r.app_id)],
    );
    for (const e of extraRows) extra.set(e.steam_app_id, e);
  }

  // 순서는 03이 준 그대로
  const items = rows.map((r) => {
    const e = extra.get(r.app_id);
    return {
      appId: r.app_id,
      title: r.title,
      bannerUrl: e?.banner_url ?? null,
      recPoint: r.rec_point,
      matchPoint: r.match_point,
      discountBonus: r.discount_bonus,
      tagPoint: r.tag_pt,
      companyPoint: r.company_pt,
      reasons: {
        matchedTags: r.matched_tags ? r.matched_tags.split(' · ') : [], // 03은 ' · '로 이어서 준다
        similarOwned: r.similar_owned,
        recentOwned: r.recent_owned,
        favoriteCompany: r.fav_company,
      },
      // 추천 후보는 검증 기준을 넘은 게임이라 평가가 항상 있다
      review: { score: r.review, count: r.reviews, adjusted: r.adj_rating },
      // 공통 deal 모양(shapes.ts toDeal). 할인가·할인율·최저가 여부·종료 시각은 03 결과, 정가와 주소는 다시 읽은 값
      deal: toDeal({
        deal_itad_id: e?.deal_itad_id ?? null,
        regular_price: e?.regular_price,
        deal_url: e?.deal_url,
        sale_price: r.sale_price,
        discount_rate: r.cut,
        is_lowest: r.lowest,
        expires_at: r.expires_at,
      } as RowDataPacket),
    };
  });

  res.json({ userId, priority, count: items.length, items });
});
