import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import { getOwnedGames, getWishlist, hasSteamKey, parseSteamInput, resolveVanity, type OwnedGame } from './steam';
import { findUserSummary } from './users';

// ① 입장하기: POST /enter (docs/api.md ①). 단계 번호는 명세서 '서버가 하는 일'의 번호
export const enterRouter = Router();

const SYNC_AFTER_MINUTES = 5;

const notFound = () =>
  new ApiError(404, 'STEAM_ID_NOT_FOUND', 'Steam 계정을 찾지 못했습니다. SteamID나 프로필 주소를 확인하세요.');

enterRouter.post('/enter', async (req, res) => {
  // Content-Type이 없으면 본문이 비어 있다. steamId가 글자가 아니거나 빈 글자면 STEAM_ID_REQUIRED
  const input = req.body?.steamId;
  if (typeof input !== 'string' || input.trim() === '') {
    throw new ApiError(400, 'STEAM_ID_REQUIRED', 'steamId에 SteamID나 Steam 프로필 주소를 글자로 넣어 주세요.');
  }

  // 1. 17자리로 바꾼다. 이름·/id/ 주소는 ResolveVanityURL (키가 없으면 찾지 않고 404)
  const parsed = parseSteamInput(input);
  let steamId: string | null = null;
  if (parsed.kind === 'id') steamId = parsed.steamId;
  else if (parsed.kind === 'vanity' && hasSteamKey()) steamId = await resolveVanity(parsed.name);
  if (steamId === null) throw notFound();

  // 2. steam_user에서 찾고, 없으면 새로 만든다
  const { userId, isNew, needsSync } = await findOrCreateUser(steamId);

  // 3. 새 사용자이거나 마지막 불러오기가 5분 넘게 지났으면 Steam에서 다시 불러온다 (키가 없으면 건너뜀)
  let synced = false;
  let isPrivate = false;
  if (hasSteamKey() && needsSync) {
    const owned = await getOwnedGames(steamId);
    if (owned === null) {
      // 6. 게임 목록을 주지 않으면(비공개) 있던 보유 게임·위시리스트를 지우지 않는다
      isPrivate = true;
    } else {
      const wishlist = await getWishlist(steamId);
      await replaceLibrary(userId, owned, wishlist); // 4·5
      synced = true;
    }
  }

  const user = await findUserSummary(userId);
  if (user === null) throw new Error(`입장 직후 사용자 ${userId}를 찾지 못함`);
  res.status(isNew ? 201 : 200).json({
    userId: user.userId,
    steamId: user.steamId,
    isNew,
    synced,
    isPrivate,
    ownedCount: user.ownedCount,
    wishlistCount: user.wishlistCount,
    lastSyncedAt: user.lastSyncedAt,
  });
});

async function findUser(steamId: string) {
  // 5분 판단은 DB의 NOW()로 한다 (저장된 시각과 같은 시계)
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT user_id,
            (last_library_synced_at IS NULL
             OR last_library_synced_at < NOW() - INTERVAL ${SYNC_AFTER_MINUTES} MINUTE) AS needs_sync
       FROM steam_user WHERE steam_id = ?`,
    [steamId],
  );
  return rows.length === 0 ? null : { userId: rows[0].user_id as number, needsSync: rows[0].needs_sync === 1 };
}

async function findOrCreateUser(steamId: string) {
  const found = await findUser(steamId);
  if (found) return { ...found, isNew: false };
  try {
    const [r] = await db.query<ResultSetHeader>('INSERT INTO steam_user (steam_id) VALUES (?)', [steamId]);
    return { userId: r.insertId, isNew: true, needsSync: true };
  } catch (e: any) {
    // 같은 계정이 동시에 입장해서 다른 요청이 먼저 만든 경우: 그 사용자를 쓴다
    if (e?.code !== 'ER_DUP_ENTRY') throw e;
    const again = await findUser(steamId);
    if (!again) throw e;
    return { ...again, isNew: false };
  }
}

// 이름이 없는 게임은 "Steam App {번호}". game.title은 VARCHAR(255)
function gameTitle(g: OwnedGame) {
  const name = typeof g.name === 'string' ? g.name.trim() : '';
  return [...(name || `Steam App ${g.appid}`)].slice(0, 255).join('');
}
const minutes = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : 0);

// 4. 보유 게임과 위시리스트를 통째로 바꾼다. 중간에 실패하면 전부 되돌린다 (트랜잭션)
async function replaceLibrary(userId: number, owned: OwnedGame[], wishlist: number[]) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    // 5. game 테이블에 없는 보유 게임은 번호와 이름만 넣어 둔다 (있던 게임은 그대로)
    if (owned.length > 0) {
      await conn.query(
        `INSERT INTO game (steam_app_id, title) VALUES ?
         ON DUPLICATE KEY UPDATE steam_app_id = steam_app_id`,
        [owned.map((g) => [g.appid, gameTitle(g)])],
      );
    }

    await conn.query('DELETE FROM owned_game WHERE user_id = ?', [userId]);
    if (owned.length > 0) {
      await conn.query(
        `INSERT INTO owned_game (user_id, steam_app_id, playtime_minutes, playtime_2weeks_minutes, last_played_at)
         VALUES ?`,
        [owned.map((g) => [
          userId,
          g.appid,
          minutes(g.playtime_forever),
          minutes(g.playtime_2weeks), // 최근 2주에 안 했으면 응답에 없음 → 0
          minutes(g.rtime_last_played) > 0 ? new Date(g.rtime_last_played! * 1000) : null, // 안 했으면 0 → null
        ])],
      );
    }

    // 5. 위시리스트는 game에 있는 게임만 넣는다
    await conn.query('DELETE FROM wishlist WHERE user_id = ?', [userId]);
    if (wishlist.length > 0) {
      await conn.query(
        'INSERT INTO wishlist (user_id, steam_app_id) SELECT ?, steam_app_id FROM game WHERE steam_app_id IN (?)',
        [userId, wishlist],
      );
    }

    await conn.query('UPDATE steam_user SET last_library_synced_at = NOW() WHERE user_id = ?', [userId]);
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}
