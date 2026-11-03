import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import { COUNTRY, DEAL_COLUMNS, parseUserId, toDeal, toReview } from './shapes';

// ④ 위시리스트: GET /users/{userId}/wishlist (docs/api.md ④)
export const wishlistRouter = Router();

wishlistRouter.get('/users/:userId/wishlist', async (req, res) => {
  const userId = parseUserId(req.params.userId);

  const [users] = await db.query<RowDataPacket[]>('SELECT 1 FROM steam_user WHERE user_id = ?', [userId]);
  if (users.length === 0) {
    throw new ApiError(404, 'USER_NOT_FOUND', '그런 사용자가 없습니다. /enter로 먼저 입장하세요.');
  }

  // game에 있는 게임만 (wishlist는 game을 외래키로 가리킨다)
  // 할인 중인지는 discounted_game의 KR 줄로만, game과는 itad_game_id로 잇는다
  // 순서: 할인 중인 게임이 위(할인율 높은 순), 그다음 할인 안 하는 게임(이름 순)
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT g.steam_app_id, g.title, g.banner_url, g.steam_review_score, g.steam_review_count,
            ${DEAL_COLUMNS}
       FROM wishlist w
       JOIN game g ON g.steam_app_id = w.steam_app_id
       LEFT JOIN discounted_game d ON d.itad_game_id = g.itad_game_id AND d.country_code = ?
      WHERE w.user_id = ?
      ORDER BY d.itad_game_id IS NULL ASC, d.discount_rate DESC, g.title ASC, g.steam_app_id ASC`,
    [COUNTRY, userId],
  );

  const items = rows.map((r) => ({
    appId: r.steam_app_id,
    title: r.title,
    bannerUrl: r.banner_url,
    review: toReview(r),
    deal: toDeal(r),
  }));

  res.json({
    userId,
    count: items.length,
    onSaleCount: items.filter((i) => i.deal !== null).length,
    items,
  });
});
