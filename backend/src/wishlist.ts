/**
 * 화면에서 위시리스트를 열면 이 파일이 받는다. 명세는 docs/api.md ④ 위시리스트에 있다.
 *
 * 하는 일
 * 1. GET /users/{userId}/wishlist 요청을 받는다.
 * 2. 그 사용자가 Steam 위시리스트에 담은 게임을 DB에서 읽는다.
 * 3. 게임마다 평가와 지금의 한국 Steam 할인 정보, 한국어 상점 정보(titleKr, supportsKr, mature)를 붙인다.
 * 4. 할인 중인 게임을 위로 올리고, 몇 개가 할인 중인지(onSaleCount)를 함께 돌려준다.
 */
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { DEAL_COLUMNS, KR_COLUMNS, ON_SALE, parseUserId, toDeal, toKrFields, toReview } from './shapes';
import { requireUser } from './users';

/** 위시리스트 주소를 맡는 묶음(Router)이다. index.ts가 서버에 붙인다. */
export const wishlistRouter = Router();

// req는 화면이 보낸 요청, res는 돌려줄 응답이다
wishlistRouter.get('/users/:userId/wishlist', async (req, res) => {
  const userId = parseUserId(req.params.userId);
  await requireUser(userId); // 없는 사용자면 404로 답한다

  // 위시리스트 게임은 모두 game 표에 있다. 위시리스트 표가 game 표를 가리키도록(외래키) 묶여 있어서다.
  // 할인 중인지는 다른 API와 같은 기준(shapes.ts의 ON_SALE)으로 정한다.
  // 할인 표에 한국 줄이 있어도 할인율이 0%이거나 이미 끝났으면 할인 중이 아니다.
  // 두 표는 ITAD 게임 ID로 잇는다. 할인 표에는 Steam 앱 번호 칸이 없기 때문이다.
  // 순서는 할인 중인 게임이 먼저이고 그 안에서는 할인율이 높은 순이다.
  // 그다음 할인하지 않는 게임을 이름 순으로 둔다. 이름까지 같으면 Steam 앱 번호 순이다
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT g.steam_app_id, g.title, g.banner_url, ${KR_COLUMNS}, g.steam_review_score, g.steam_review_count,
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
    ...toKrFields(r), // titleKr, supportsKr, mature 세 칸이다. 모르면 null이다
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
