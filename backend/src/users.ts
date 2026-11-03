import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import { parseUserId } from './shapes';

// ② 내 정보: GET /users/{userId} (docs/api.md ②). Steam에서 다시 불러오지 않는다
export const usersRouter = Router();

usersRouter.get('/users/:userId', async (req, res) => {
  const userId = parseUserId(req.params.userId);

  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT u.user_id, u.steam_id, u.last_library_synced_at,
            (SELECT COUNT(*) FROM owned_game o WHERE o.user_id = u.user_id) AS owned_count,
            (SELECT COUNT(*) FROM wishlist w WHERE w.user_id = u.user_id) AS wishlist_count
       FROM steam_user u
      WHERE u.user_id = ?`,
    [userId],
  );
  if (rows.length === 0) {
    throw new ApiError(404, 'USER_NOT_FOUND', '그런 사용자가 없습니다. /enter로 먼저 입장하세요.');
  }

  const u = rows[0];
  res.json({
    userId: u.user_id,
    steamId: u.steam_id, // CHAR(17) → 항상 글자
    ownedCount: u.owned_count,
    wishlistCount: u.wishlist_count,
    lastSyncedAt: u.last_library_synced_at, // 한 번도 못 불러왔으면 null
  });
});
