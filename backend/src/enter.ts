import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import { wakeInfoQueue } from './infoQueue';
import { lookupItadIds } from './itad';
import {
  getOwnedGames, getStoreItems, getWishlist, hasSteamKey, parseSteamInput, resolveVanity, type OwnedGame,
} from './steam';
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
      // 5. game에 없는 게임의 이름·평가·ITAD 번호를 미리 받아 둔다 (Steam·ITAD 호출은 트랜잭션 밖)
      const newGames = await prepareNewGames(owned, wishlist);
      await replaceLibrary(userId, owned, wishlist, newGames); // 4·5
      synced = true;
      wakeInfoQueue(); // 새로 넣은 게임의 태그·회사를 바로 받기 시작 (기다리지 않음)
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
function gameTitle(appid: number, name: unknown) {
  const s = typeof name === 'string' ? name.trim() : '';
  return [...(s || `Steam App ${appid}`)].slice(0, 255).join('');
}
const minutes = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : 0);

type NewGame = { appid: number; title: string; score: number | null; count: number | null; itadId: string | null };

// 5. game에 없는 게임(보유·위시리스트)을 넣을 준비. 이미 game에 있는 게임은 묻지도 바꾸지도 않는다
//  - 보유 게임: Steam이 함께 준 이름. 평가는 받지 않는다
//  - 위시리스트 게임: Steam 상점에서 받은 이름과 평가. 보유 게임에도 있는 번호는 보유 쪽 이름을 쓴다
//  - 둘 다: ITAD 번호. 두 게임이 같은 번호를 받으면 먼저 나온 게임에만 연결한다 (db/collect.mjs와 같게)
// 실패한 묶음과 못 찾은 게임은 결과에 없다 → 이름 "Steam App {번호}"·평가 없음 / ITAD 번호 NULL
async function prepareNewGames(owned: OwnedGame[], wishlist: number[]): Promise<NewGame[]> {
  const all = [...new Set([...owned.map((g) => g.appid), ...wishlist])];
  if (all.length === 0) return [];
  const [rows] = await db.query<RowDataPacket[]>('SELECT steam_app_id FROM game WHERE steam_app_id IN (?)', [all]);
  const inGame = new Set(rows.map((r) => r.steam_app_id as number));

  const ownedIds = new Set(owned.map((g) => g.appid));
  const newOwned = owned.filter((g) => !inGame.has(g.appid));
  const newWish = wishlist.filter((appid) => !inGame.has(appid) && !ownedIds.has(appid));
  if (newOwned.length === 0 && newWish.length === 0) return [];

  const store = await getStoreItems(newWish);
  const itad = await lookupItadIds([...newOwned.map((g) => g.appid), ...newWish]);

  const games: Omit<NewGame, 'itadId'>[] = [
    ...newOwned.map((g) => ({ appid: g.appid, title: gameTitle(g.appid, g.name), score: null, count: null })),
    ...newWish.map((appid) => {
      const it = store.get(appid);
      return { appid, title: gameTitle(appid, it?.name), score: it?.score ?? null, count: it?.count ?? null };
    }),
  ];
  const taken = new Set<string>();
  return games.map((g) => {
    const itadId = itad.get(g.appid) ?? null;
    if (itadId === null || taken.has(itadId)) return { ...g, itadId: null };
    taken.add(itadId);
    return { ...g, itadId };
  });
}

// 4. 보유 게임과 위시리스트를 통째로 바꾼다. 중간에 실패하면 전부 되돌린다 (트랜잭션)
async function replaceLibrary(userId: number, owned: OwnedGame[], wishlist: number[], newGames: NewGame[]) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    // 5. game 테이블에 없는 게임은 먼저 game에 넣는다 (이름·평가·ITAD 번호는 트랜잭션 밖에서 받아 둔 것)
    //    itad_checked_at은 NULL: 태그·회사와 함께 게임 정보 대기열(infoQueue.ts)이 채운다
    //    ITAD 번호는 비운 채로 넣고 아래에서 따로 연결한다. itad_game_id도 UNIQUE라서, 넣으면서 겹치면
    //    ON DUPLICATE KEY가 그 번호를 쓰는 다른 게임의 줄에 걸려 이 게임이 들어가지 않기 때문이다
    if (newGames.length > 0) {
      await conn.query(
        `INSERT INTO game (steam_app_id, title, steam_review_score, steam_review_count) VALUES ?
         ON DUPLICATE KEY UPDATE steam_app_id = steam_app_id`, // 그사이 누가 넣었으면 그 줄은 그대로 둔다
        [newGames.map((g) => [g.appid, g.title, g.score, g.count])],
      );
      // ITAD 번호 연결. 이미 다른 게임이 쓰는 번호면 IGNORE가 그 줄만 건너뛰어 NULL로 남는다.
      // itad_game_id IS NULL: 그사이 다른 입장이 번호까지 넣은 게임은 바꾸지 않는다
      const linked = newGames.filter((g) => g.itadId !== null);
      if (linked.length > 0) {
        await conn.query(
          `UPDATE IGNORE game g
             JOIN (VALUES ${linked.map(() => 'ROW(?, ?)').join(', ')}) AS v ON v.column_0 = g.steam_app_id
              SET g.itad_game_id = v.column_1
            WHERE g.itad_game_id IS NULL`,
          linked.flatMap((g) => [g.appid, g.itadId]),
        );
      }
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

    // 위시리스트: 위에서 game에 다 넣었으므로 전부 들어간다 (game을 거쳐 넣어서 외래키가 깨지지 않게)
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
