/**
 * 화면에서 위시리스트를 열면 이 파일이 받는다. 명세는 docs/api.md ④ 위시리스트에 있다.
 *
 * 하는 일
 * 1. GET /users/{userId}/wishlist 요청을 받는다.
 * 2. 그 사용자가 Steam 위시리스트에 담은 게임을 DB에서 읽는다.
 * 3. 게임마다 평가와 지금의 한국 Steam 할인 정보를 붙인다.
 * 4. 할인 중인 게임을 위로 올리고, 몇 개가 할인 중인지(onSaleCount)를 함께 돌려준다.
 */
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import { DEAL_COLUMNS, ON_SALE, parseUserId, toDeal, toReview } from './shapes';

/**
 * 위시리스트 주소를 맡는 묶음이다.
 * Router는 주소별 담당을 모아 두는 묶음이다. index.ts가 이 묶음을 서버에 붙인다.
 */
export const wishlistRouter = Router();

// req는 화면이 보낸 요청, res는 돌려줄 응답이다.
// async와 await: DB 응답처럼 시간이 걸리는 일을 기다렸다가 다음 줄로 넘어가게 한다
wishlistRouter.get('/users/:userId/wishlist', async (req, res) => {
  const userId = parseUserId(req.params.userId);

  // 없는 사용자면 404로 답한다. 404는 찾는 것이 없다는 HTTP 상태 코드다.
  // 쿼리 속 ?는 값이 들어갈 빈자리이고, 뒤의 [userId]가 들어간다
  const [users] = await db.query<RowDataPacket[]>('SELECT 1 FROM steam_user WHERE user_id = ?', [userId]);
  if (users.length === 0) {
    throw new ApiError(404, 'USER_NOT_FOUND', '그런 사용자가 없습니다. /enter로 먼저 입장하세요.');
  }

  // 위시리스트 게임은 모두 game 표에 있다. 위시리스트 표가 game 표를 가리키도록(외래키) 묶여 있어서다.
  // 할인 중인지는 다른 API와 같은 기준(shapes.ts의 ON_SALE)으로 정한다.
  // 할인 표에 한국 줄이 있어도 할인율이 0%이거나 이미 끝났으면 할인 중이 아니다.
  // 두 표는 ITAD 게임 ID로 잇는다. 할인 표에는 Steam 앱 번호 칸이 없기 때문이다.
  // 순서는 할인 중인 게임이 먼저이고 그 안에서는 할인율이 높은 순이다.
  // 그다음 할인하지 않는 게임을 이름 순으로 둔다. 이름까지 같으면 Steam 앱 번호 순이다
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT g.steam_app_id, g.title, g.banner_url, g.steam_review_score, g.steam_review_count,
            ${DEAL_COLUMNS}
       FROM wishlist w
       JOIN game g ON g.steam_app_id = w.steam_app_id
       LEFT JOIN discounted_game d ON d.itad_game_id = g.itad_game_id AND ${ON_SALE}
      WHERE w.user_id = ?
      ORDER BY d.itad_game_id IS NULL ASC, d.discount_rate DESC, g.title ASC, g.steam_app_id ASC`,
    [userId],
  );

  // 명세서 ④ 위시리스트의 항목 모양으로 옮긴다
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
    onSaleCount: items.filter((i) => i.deal !== null).length, // deal이 있는 게임, 곧 할인 중인 게임의 수다
    items,
  });
});
