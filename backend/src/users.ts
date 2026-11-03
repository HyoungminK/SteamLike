import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import { parseUserId } from './shapes';

// ② 내 정보: GET /users/{userId} (docs/api.md ②). Steam에서 다시 불러오지 않는다
export const usersRouter = Router();

// 사용자 요약 (②와 ① 입장하기의 응답이 함께 쓴다). 없으면 null
export async function findUserSummary(userId: number) {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT u.user_id, u.steam_id, u.last_library_synced_at,
            (SELECT COUNT(*) FROM owned_game o WHERE o.user_id = u.user_id) AS owned_count,
            (SELECT COUNT(*) FROM wishlist w WHERE w.user_id = u.user_id) AS wishlist_count
       FROM steam_user u
      WHERE u.user_id = ?`,
    [userId],
  );
  if (rows.length === 0) return null;
  const u = rows[0];
  return {
    userId: u.user_id as number,
    steamId: u.steam_id as string, // CHAR(17) → 항상 글자
    ownedCount: u.owned_count as number,
    wishlistCount: u.wishlist_count as number,
    lastSyncedAt: u.last_library_synced_at as Date | null, // 한 번도 못 불러왔으면 null
  };
}

usersRouter.get('/users/:userId', async (req, res) => {
  const userId = parseUserId(req.params.userId);
  const user = await findUserSummary(userId);
  if (user === null) {
    throw new ApiError(404, 'USER_NOT_FOUND', '그런 사용자가 없습니다. /enter로 먼저 입장하세요.');
  }
  res.json(user);
});
