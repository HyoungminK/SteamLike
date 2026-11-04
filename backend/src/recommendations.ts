import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import { isPriority, runRecommendQuery, toReasons } from './recommend';
import { COUNTRY, parseUserId, toDeal } from './shapes';

// ③ 맞춤 추천: GET /users/{userId}/recommendations (docs/api.md ③)
// 계산은 db/03_recommend.sql이 다 한다(recommend.ts). 여기서는 결과를 명세 ③ 모양으로 옮기기만 한다
export const recommendationsRouter = Router();

// page: 1 이상 정수. 자바스크립트가 정확히 다룰 수 있는 크기까지만 받는다
function parsePage(value: unknown): number {
  const page = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(page) || page < 1) {
    throw new ApiError(400, 'BAD_PAGE', 'page는 1 이상의 정수여야 합니다.');
  }
  return page;
}

recommendationsRouter.get('/users/:userId/recommendations', async (req, res) => {
  const userId = parseUserId(req.params.userId);
  // 안 보내면 MATCH. 빈 값(?priority=), 소문자, 두 번 보낸 값은 잘못된 값
  const priority = req.query.priority === undefined ? 'MATCH' : req.query.priority;
  if (!isPriority(priority)) {
    throw new ApiError(400, 'BAD_PRIORITY', 'priority는 MATCH, RATING, DISCOUNT, PRICE, ENDING 중 하나여야 합니다.');
  }
  // 안 보내면 1쪽. 마지막 쪽을 넘으면 03이 1쪽부터 다시 준다 (다른 게임 보기)
  const page = req.query.page === undefined ? 1 : parsePage(req.query.page);

  const [users] = await db.query<RowDataPacket[]>('SELECT 1 FROM steam_user WHERE user_id = ?', [userId]);
  if (users.length === 0) {
    throw new ApiError(404, 'USER_NOT_FOUND', '그런 사용자가 없습니다. /enter로 먼저 입장하세요.');
  }

  const rows = await runRecommendQuery({ userId, priority, app: null, page });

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
      reasons: toReasons(r),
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

  // total: 최소 매칭을 넘은 후보 수, page: 실제로 준 쪽 (03의 rec_total·rec_page). 추천이 0개면 0과 1
  res.json({
    userId,
    priority,
    page: rows[0]?.rec_page ?? 1,
    total: rows[0]?.rec_total ?? 0,
    count: items.length,
    items,
  });
});
