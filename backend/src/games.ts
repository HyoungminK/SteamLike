import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import { COUNTRY, DEAL_COLUMNS, MIN_REVIEWS, MIN_SCORE, parseId, parseUserId, toDeal, toReview } from './shapes';

// ⑥ 게임 상세: GET /games/{appId} (docs/api.md ⑥)
export const gamesRouter = Router();

gamesRouter.get('/games/:appId', async (req, res) => {
  const appId = parseId(req.params.appId, 'BAD_APP_ID', '게임 번호(appId)는 숫자여야 합니다.');
  // userId는 꼭 보내지 않아도 된다. 보내면 owned·wishlisted를 채운다
  const userId = req.query.userId === undefined ? null : parseUserId(req.query.userId);

  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT g.steam_app_id, g.title, g.type, g.release_date, g.banner_url,
            g.steam_review_score, g.steam_review_count,
            ${DEAL_COLUMNS}
       FROM game g
       LEFT JOIN discounted_game d ON d.itad_game_id = g.itad_game_id AND d.country_code = ?
      WHERE g.steam_app_id = ?`,
    [COUNTRY, appId],
  );
  if (rows.length === 0) {
    throw new ApiError(404, 'GAME_NOT_FOUND', '그런 게임이 없습니다.');
  }
  const g = rows[0];

  const [[tagRows], [companyRows], mine] = await Promise.all([
    db.query<RowDataPacket[]>(
      `SELECT t.tag_name FROM game_tag gt JOIN tag t ON t.tag_id = gt.tag_id
        WHERE gt.steam_app_id = ? ORDER BY t.tag_name`,
      [appId],
    ),
    db.query<RowDataPacket[]>(
      `SELECT c.company_name, gc.role FROM game_company gc JOIN company c ON c.company_id = gc.company_id
        WHERE gc.steam_app_id = ? ORDER BY c.company_name`,
      [appId],
    ),
    // 없는 사용자 번호면 둘 다 false
    userId === null
      ? null
      : db.query<RowDataPacket[]>(
          `SELECT EXISTS (SELECT 1 FROM owned_game WHERE user_id = ? AND steam_app_id = ?) AS owned,
                  EXISTS (SELECT 1 FROM wishlist   WHERE user_id = ? AND steam_app_id = ?) AS wishlisted`,
          [userId, appId, userId, appId],
        ),
  ]);
  const flags = mine === null ? null : mine[0][0];

  const review = toReview(g);
  res.json({
    appId: g.steam_app_id,
    title: g.title,
    type: g.type,
    releaseDate: g.release_date, // dateStrings: ['DATE'] → 'YYYY-MM-DD' 또는 null
    bannerUrl: g.banner_url,
    storeUrl: `https://store.steampowered.com/app/${g.steam_app_id}/`,
    review,
    verified: review !== null && review.score >= MIN_SCORE && review.count >= MIN_REVIEWS,
    tags: tagRows.map((t) => t.tag_name),
    developers: companyRows.filter((c) => c.role === 'DEVELOPER').map((c) => c.company_name),
    publishers: companyRows.filter((c) => c.role === 'PUBLISHER').map((c) => c.company_name),
    deal: toDeal(g),
    owned: flags === null ? null : flags.owned === 1,
    wishlisted: flags === null ? null : flags.wishlisted === 1,
  });
});
