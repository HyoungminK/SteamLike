/**
 * 입장하기, 새로고침, 내 정보 주소와, Steam에서 보유 게임과 위시리스트를 다시 받는 일(불러오기)을 맡는다.
 *
 * 하는 일
 * 1. 다른 파일이 쓰는 사용자 함수를 둔다. 사용자 요약 읽기, 있는지 보기, 없으면 404 내기다.
 * 2. POST /enter: 입력을 17자리 SteamID로 바꾸고 사용자를 찾거나 만든다. 마지막으로 불러온 지 5분이 지났으면 Steam에서 다시 불러온다.
 * 3. POST /users/{userId}/refresh: 5분 규칙 없이 바로 다시 불러온다. 같은 사용자가 10초 안에 또 부르면 묻지 않는다.
 * 4. GET /users/{userId}: 사용자 요약을 DB에서 읽어 준다.
 * 5. 불러오기: 닉네임과 사진, 보유 게임, 위시리스트를 Steam에서 받아 DB를 바꾼다. 처음 보는 게임은 game 표에 먼저 넣는다.
 */
import { Router } from 'express';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { ApiError, cutText, db, findGamesInDb, hintForReason, parseUserId, withHint } from './common';
import { lookupItadIds } from './itad';
import { wakeInfoQueue } from './jobs';
import {
  getOwnedGames, getPlayerSummary, getStoreItems, getWishlist, hasSteamKey, isSteamError, parseSteamInput, resolveVanity,
  type OwnedGame,
} from './steam';

// ---- 다른 파일이 쓰는 사용자 함수

// 없는 사용자일 때 낼 404 오류를 만든다. 없는 사용자에게 404로 답하는 주소는 모두 이 USER_NOT_FOUND 하나를 쓴다.
// 화면은 이 코드를 받으면 기억한 사용자 번호를 지우고 첫 화면으로 간다
export function userNotFound(): ApiError {
  return new ApiError(404, 'USER_NOT_FOUND', '그런 사용자가 없습니다. /enter로 먼저 입장하세요.');
}

// 그 번호의 사용자가 있는지만 본다. 게임 상세는 없는 사용자여도 막지 않고 match만 null로 주므로 이 함수로 직접 본다
export async function userExists(userId: number): Promise<boolean> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT 1 FROM steam_user WHERE user_id = ?', [userId]);
  return rows.length > 0;
}

// 없는 사용자면 404를 던진다. 맞춤 추천, 위시리스트, 내 게임이 DB를 더 읽기 전에 쓴다
export async function requireUser(userId: number): Promise<void> {
  if (!(await userExists(userId))) throw userNotFound();
}

// Steam 프로필 페이지 주소의 앞부분이다. 프로필 페이지 주소는 이 뒤에 profiles/와 SteamID를 붙여 만든다
const STEAM_COMMUNITY = 'https://steamcommunity.com/';

// DB의 profile_url(프로필 사진 주소 칸) 값을 화면에 줄 사진 주소로 바꾼다. 빈 글자나 예전 값이면 사진이 없다고 보고 null이다.
// 예전 값은 사진 대신 https://steamcommunity.com/ 으로 시작하는 프로필 페이지 주소다. 더미 데이터에 아직 이 값이 있다
function avatarFrom(profileUrlColumn: string): string | null {
  if (profileUrlColumn === '' || profileUrlColumn.startsWith(STEAM_COMMUNITY)) return null;
  return profileUrlColumn;
}

// 사용자 한 명의 요약을 DB에서 읽는다. 없는 사용자면 null이다.
// 입장, 새로고침, 내 정보가 같은 모양으로 답하려고 함께 쓴다. 질문하기도 사용자가 있는지 이 함수로 본다
export async function findUserSummary(userId: number) {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT u.user_id, u.steam_id, u.nickname, u.profile_url, u.last_library_synced_at,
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
    steamId: u.steam_id as string, // 17자리라 숫자로 바꾸면 끝자리가 바뀌어서 늘 글자로 준다
    nickname: (u.nickname as string) || null, // 아직 닉네임을 받지 못해 빈 글자면 null이다
    profileUrl: `${STEAM_COMMUNITY}profiles/${u.steam_id}/`, // 프로필 페이지 주소는 DB에서 읽지 않고 SteamID로 만든다
    avatarUrl: avatarFrom(u.profile_url as string),
    ownedCount: u.owned_count as number,
    wishlistCount: u.wishlist_count as number,
    lastSyncedAt: u.last_library_synced_at as Date | null, // 한 번도 불러오지 못했으면 null이다
  };
}

// ---- 주소 세 개: 입장하기, 새로고침, 내 정보

/** 입장하기, 새로고침, 내 정보 주소를 맡는 묶음이다. index.ts가 서버에 붙인다. */
export const userRouter = Router();

// 5분 규칙: 마지막으로 불러온 지 이만큼 지나지 않았으면 입장할 때 Steam에 다시 묻지 않는다.
// 다시 입장하거나 화면을 새로 열 때마다 Steam에 물으면 입장이 느려지고 Steam 요청도 쌓이기 때문이다
// 바꾸려면: 이 값을 고친다. (함께 볼 곳: docs/api.md의 POST /enter "5분 규칙")
const SYNC_AFTER_MINUTES = 5;

// Steam 계정을 찾지 못했을 때 낼 404 오류를 만든다
function steamIdNotFound(): ApiError {
  return new ApiError(404, 'STEAM_ID_NOT_FOUND', 'Steam 계정을 찾지 못했습니다. SteamID나 프로필 주소를 확인하세요.');
}

// 입장하기. 입력을 SteamID로 바꾸고, 사용자를 찾거나 만들고, 5분 규칙에 따라 Steam에서 다시 불러온 뒤 요약을 준다
userRouter.post('/enter', async (req, res) => {
  // 꺼내기 · 검사: 화면은 {"steamId": "..."}를 보낸다. 없거나 글자가 아니거나 공백뿐이면 400이다
  const input = req.body?.steamId;
  if (typeof input !== 'string' || input.trim() === '') {
    throw new ApiError(400, 'BAD_REQUEST', 'steamId에 SteamID나 Steam 프로필 주소를 글자로 넣어 주세요.');
  }
  const steamId = await toSteamId(input);

  // 찾기: DB에서 찾고, 없으면 Steam에서 닉네임과 사진을 받아 만든다
  const found = await findOrCreateUser(steamId);

  // 불러오기: 키가 있고 5분 규칙에 걸릴 때만 Steam에서 다시 받는다. 키가 없으면 있는 사용자는 DB 값으로 들어온다
  let synced = false;
  let isPrivate = false;
  if (hasSteamKey() && found.needsSync) {
    try {
      const result = await syncLibrary(found.userId, steamId);
      synced = result.synced;
      isPrivate = result.isPrivate;
    } catch (e) {
      // 이미 있는 사용자는 Steam이 실패해도 DB 값으로 200을 준다. 화면이 자동 입장 실패로 사용자를 지우지 않게 하려는 것이다.
      // 처음 온 사람이거나 Steam 문제가 아닌 오류(DB 오류 등)는 그대로 올린다
      if (found.isNew || !isSteamError(e)) throw e;
      console.warn(`입장 불러오기 실패: 사용자 ${found.userId} · DB에 있는 값으로 200 (synced false) · ${e.message}${withHint(hintForReason(e.message, 'STEAM_API_KEY'))}`);
    }
  }

  // 보내기: 처음 왔으면 201(새로 만들었음), 다시 왔으면 200이다
  const user = await findUserSummary(found.userId);
  if (user === null) throw new Error(`입장 직후 사용자 ${found.userId}를 찾지 못함`);
  res.status(found.isNew ? 201 : 200).json({
    userId: user.userId,
    steamId: user.steamId,
    nickname: user.nickname,
    profileUrl: user.profileUrl,
    avatarUrl: user.avatarUrl,
    isNew: found.isNew,
    synced,
    isPrivate,
    ownedCount: user.ownedCount,
    wishlistCount: user.wishlistCount,
    lastSyncedAt: user.lastSyncedAt,
  });
});

// 입력을 17자리 SteamID로 바꾼다. 17자리 숫자나 /profiles/ 주소는 바로 쓰고, 프로필 이름이나 /id/ 주소는 Steam에 물어 찾는다.
// 키가 없어 물을 수 없거나, 찾지 못하거나, 알아볼 수 없는 입력이면 404다
async function toSteamId(input: string): Promise<string> {
  const parsed = parseSteamInput(input);
  if (parsed.kind === 'id') return parsed.steamId;
  if (parsed.kind === 'vanity' && hasSteamKey()) {
    const steamId = await resolveVanity(parsed.name);
    if (steamId !== null) return steamId;
  }
  throw steamIdNotFound();
}

// SteamID로 사용자를 찾는다. 없으면 null이다. needsSync는 입장할 때 Steam에서 다시 불러와야 하는지다.
// 5분 규칙: 닉네임이 빈 글자이거나, 한 번도 불러오지 못했거나(NULL), 마지막으로 불러온 지 5분이 지났으면 다시 불러온다.
// 시각 비교는 SQL 안에서 DB 시계(NOW())로 한다. 불러온 시각도 DB 시계로 적었으므로 같은 시계로 비교해야 어긋나지 않는다
async function findUser(steamId: string): Promise<{ userId: number; needsSync: boolean } | null> {
  // ? 자리: 사용자가 보낸 SteamID는 SQL 글에 붙이지 않고 값으로만 넣는다. 5분은 코드에 정해 둔 값이라 글자로 넣는다
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT user_id,
            (nickname = '' OR last_library_synced_at IS NULL
             OR last_library_synced_at < NOW() - INTERVAL ${SYNC_AFTER_MINUTES} MINUTE) AS needs_sync
       FROM steam_user WHERE steam_id = ?`,
    [steamId],
  );
  if (rows.length === 0) return null;
  return { userId: rows[0].user_id as number, needsSync: rows[0].needs_sync === 1 };
}

// 사용자를 찾고, 없으면 만든다. isNew는 이번에 새로 만들었는지다.
// 닉네임은 비울 수 없는 칸이라, 만들기 전에 Steam에서 닉네임과 사진 주소를 먼저 받아 INSERT 한 번에 넣는다.
// 키가 없거나 Steam이 그 사용자를 주지 않으면 만들지 않고 404다
async function findOrCreateUser(steamId: string): Promise<{ userId: number; isNew: boolean; needsSync: boolean }> {
  const found = await findUser(steamId);
  if (found !== null) return { userId: found.userId, isNew: false, needsSync: found.needsSync };
  if (!hasSteamKey()) {
    console.warn('STEAM_API_KEY가 없어서 새 사용자를 만들지 못함');
    throw steamIdNotFound();
  }
  const profile = await getPlayerSummary(steamId);
  if (profile === null) throw steamIdNotFound();
  try {
    // ResultSetHeader는 INSERT의 결과다. insertId는 DB가 새로 매긴 사용자 번호다
    const [result] = await db.query<ResultSetHeader>(
      'INSERT INTO steam_user (steam_id, nickname, profile_url) VALUES (?, ?, ?)',
      [steamId, profile.nickname, profile.avatarUrl],
    );
    return { userId: result.insertId, isNew: true, needsSync: true };
  } catch (e) {
    // ER_DUP_ENTRY: 같은 사람이 입장을 빠르게 두 번 누르면 두 요청이 함께 만들려 할 수 있다.
    // steam_id 칸이 UNIQUE라서 늦은 쪽은 이 오류가 나는데, 그때는 먼저 만든 사람을 다시 찾아 쓴다
    if ((e as { code?: unknown })?.code !== 'ER_DUP_ENTRY') throw e;
    const again = await findUser(steamId);
    if (again === null) throw e;
    return { userId: again.userId, isNew: false, needsSync: again.needsSync };
  }
}

// 10초 규칙: 같은 사용자가 이 시간 안에 다시 새로고침하면 Steam에 묻지 않는다. 버튼을 연달아 눌러도 요청이 쌓이지 않게 하려는 것이다
// 바꾸려면: 이 값을 고친다. (함께 볼 곳: docs/api.md의 POST /users/{userId}/refresh, retryAfterSeconds를 보는 프론트)
const REFRESH_GAP_MS = 10_000;
// 사용자 번호마다 마지막으로 받아들인 새로고침 시각(밀리초)이다. 서버 메모리에 두어서 서버를 다시 켜면 비워진다.
// 입장의 불러오기는 여기 적지 않는다. 입장하자마자 Steam에서 찜하고 돌아와도 바로 새로고침되게 하려는 것이다
const lastRefreshAt = new Map<number, number>();

// 새로고침. 5분 규칙 없이 Steam에서 다시 불러온다. 사용자가 직접 누른 것이라 Steam이 실패하면 502를 그대로 준다
userRouter.post('/users/:userId/refresh', async (req, res) => {
  // 꺼내기 · 검사: 숫자가 아니면 400 BAD_USER_ID, 없는 사용자면 404 USER_NOT_FOUND다
  const userId = parseUserId(req.params.userId);
  const before = await findUserSummary(userId);
  if (before === null) throw userNotFound();

  // 키가 없으면 Steam에 묻지 않고 지금 정보를 준다. 키 없이 더미 DB로 화면을 만들 때도 오류 없이 돌게 하려는 것이다
  if (!hasSteamKey()) {
    res.json({ ...before, refreshed: false, isPrivate: false });
    return;
  }

  // 10초 규칙: 걸리면 Steam에 묻지 않고, 몇 초 뒤에 다시 부르면 되는지(1~10초, 올림) 알려 준다
  const now = Date.now();
  const last = lastRefreshAt.get(userId);
  if (last !== undefined && now - last < REFRESH_GAP_MS) {
    const retryAfterSeconds = Math.ceil((last + REFRESH_GAP_MS - now) / 1000);
    res.json({ ...before, refreshed: false, isPrivate: false, retryAfterSeconds });
    return;
  }
  // 받아들인 새로고침은 Steam이 실패해도 시각을 적는다. Steam이 잠깐 안 될 때 요청이 몰리지 않게 하려는 것이다
  lastRefreshAt.set(userId, now);

  // 찾기: Steam에서 다시 불러온다. Steam이 실패하면 502 STEAM_ERROR가 그대로 올라간다
  const result = await syncLibrary(userId, before.steamId);

  // 보내기: 바뀐 개수와 불러온 시각을 다시 읽어 준다
  const after = await findUserSummary(userId);
  if (after === null) throw new Error(`새로고침 직후 사용자 ${userId}를 찾지 못함`);
  res.json({ ...after, refreshed: result.synced, isPrivate: result.isPrivate });
});

// 내 정보. DB에 있는 요약만 읽어 준다. Steam에서 다시 불러오지는 않는다
userRouter.get('/users/:userId', async (req, res) => {
  // 꺼내기 · 검사
  const userId = parseUserId(req.params.userId);
  // 찾기
  const user = await findUserSummary(userId);
  if (user === null) throw userNotFound();
  // 보내기
  res.json(user);
});

// ---- 불러오기: syncLibrary → prepareNewGames → replaceLibrary

// 불러오기의 결과다. synced는 보유 게임과 위시리스트를 새로 바꿨는지, isPrivate는 프로필이 비공개라 게임 목록을 못 받았는지다
type SyncResult = { synced: boolean; isPrivate: boolean };

// 사용자 한 명의 닉네임과 사진, 보유 게임, 위시리스트를 Steam에서 다시 받아 DB를 바꾼다. 입장과 새로고침이 함께 쓴다.
// Steam이 실패하면 502 STEAM_ERROR를 던진다. 보유 게임과 위시리스트를 바꾸기 전에 실패하므로 아무것도 지워지지 않는다
async function syncLibrary(userId: number, steamId: string): Promise<SyncResult> {
  // 닉네임과 사진 주소를 바꾼다. 비공개 프로필도 이 둘은 받을 수 있다. Steam이 이 사용자를 주지 않으면 그대로 둔다
  const profile = await getPlayerSummary(steamId);
  if (profile !== null) {
    await db.query('UPDATE steam_user SET nickname = ?, profile_url = ? WHERE user_id = ?', [
      profile.nickname, profile.avatarUrl, userId,
    ]);
  }
  // 프로필이 비공개라 게임 목록을 주지 않으면 아무것도 지우지 않고 끝낸다. 잠깐 비공개로 바꿨다고 기록을 잃지 않게 하려는 것이다
  const owned = await getOwnedGames(steamId);
  if (owned === null) return { synced: false, isPrivate: true };
  const wishlist = await getWishlist(steamId);
  // 처음 보는 게임의 이름과 ITAD ID는 트랜잭션 밖에서 미리 받는다. 느린 Steam과 ITAD를 기다리는 동안 DB를 붙잡지 않으려는 것이다
  const newGames = await prepareNewGames(owned, wishlist);
  await replaceLibrary(userId, owned, wishlist, newGames);
  // 새 게임의 태그를 채우게 게임 정보 대기열을 깨운다
  wakeInfoQueue();
  return { synced: true, isPrivate: false };
}

// 처음 보는 게임 하나를 game 표에 넣을 때 쓰는 값이다. score와 count는 평가, itadId는 ITAD 게임 ID다. 모르면 null이다
type NewGame = { appid: number; title: string; score: number | null; count: number | null; itadId: string | null };

// 게임 이름을 정한다. 이름이 없으면 "Steam App 123456"으로 대신하고, 이름 칸(255자)을 넘으면 자른다
function makeGameTitle(appid: number, name: unknown): string {
  let title = '';
  if (typeof name === 'string') title = name.trim();
  if (title === '') title = `Steam App ${appid}`;
  return cutText(title, 255);
}

// 우리 game 표에 없는 게임의 이름, 평가, ITAD ID를 미리 받는다. 이미 있는 게임은 묻지도 바꾸지도 않는다.
// 보유 게임은 Steam이 목록과 함께 준 이름을 쓰고, 위시리스트 게임은 Steam 상점에 이름과 평가를 묻는다. ITAD ID는 한 번에 찾는다
async function prepareNewGames(owned: OwnedGame[], wishlist: number[]): Promise<NewGame[]> {
  const ownedIds = new Set(owned.map((g) => g.appid));
  const inGame = await findGamesInDb([...new Set([...ownedIds, ...wishlist])]);
  const newOwned = owned.filter((g) => !inGame.has(g.appid));
  // 보유도 한 위시리스트 게임은 보유 쪽 이름을 쓰므로 뺀다
  const newWish = wishlist.filter((appid) => !inGame.has(appid) && !ownedIds.has(appid));
  if (newOwned.length === 0 && newWish.length === 0) return [];

  const store = await getStoreItems(newWish);
  const itad = await lookupItadIds([...newOwned.map((g) => g.appid), ...newWish]);
  const games: NewGame[] = [];
  for (const g of newOwned) {
    games.push({ appid: g.appid, title: makeGameTitle(g.appid, g.name), score: null, count: null, itadId: itad.get(g.appid) ?? null });
  }
  for (const appid of newWish) {
    const item = store.get(appid);
    games.push({
      appid, title: makeGameTitle(appid, item?.name), score: item?.score ?? null, count: item?.count ?? null,
      itadId: itad.get(appid) ?? null,
    });
  }
  return games;
}

// Steam이 준 플레이 시간 같은 값은 0보다 큰 정수일 때만 쓰고, 아니면 0으로 둔다. Steam은 값이 없으면 칸을 빼고 주기도 한다
function toPositiveInt(value: unknown): number {
  if (Number.isInteger(value) && (value as number) > 0) return value as number;
  return 0;
}

// 보유 게임 하나를 owned_game 표의 한 줄 값으로 바꾼다.
// 마지막 플레이 시각은 Steam이 1970년부터 센 초로 주므로 1000을 곱해 날짜로 바꾼다.
// 0이거나 없으면 NULL이다. Steam은 이 값을 API 키 주인 계정에만 줘서, 다른 계정은 늘 없다
function toOwnedRow(userId: number, g: OwnedGame) {
  let lastPlayed: Date | null = null;
  if (toPositiveInt(g.rtime_last_played) > 0) lastPlayed = new Date((g.rtime_last_played as number) * 1000);
  return [userId, g.appid, toPositiveInt(g.playtime_forever), toPositiveInt(g.playtime_2weeks), lastPlayed];
}

// 이 사용자의 보유 게임과 위시리스트를 Steam에서 받은 것으로 통째로 바꾼다.
// 트랜잭션: 모두 하나로 묶어서 중간에 오류가 나면 전부 되돌린다. 보유 게임을 지운 직후 실패해도 텅 빈 채로 남지 않게 하려는 것이다
async function replaceLibrary(userId: number, owned: OwnedGame[], wishlist: number[], newGames: NewGame[]): Promise<void> {
  const conn = await db.getConnection(); // 트랜잭션은 연결 하나 안에서만 묶이므로 연결 하나를 빌린다
  try {
    await conn.beginTransaction();
    await insertNewGames(conn, newGames);
    // 보유 게임: 이 사용자의 줄을 모두 지우고 다시 넣는다. VALUES ?에는 넣을 줄 여러 개가 한꺼번에 들어간다
    await conn.query('DELETE FROM owned_game WHERE user_id = ?', [userId]);
    if (owned.length > 0) {
      await conn.query(
        'INSERT INTO owned_game (user_id, steam_app_id, playtime_minutes, playtime_2weeks_minutes, last_played_at) VALUES ?',
        [owned.map((g) => toOwnedRow(userId, g))],
      );
    }
    // 위시리스트: 지우고, game 표에 있는 게임만 골라 다시 넣는다. 위시리스트 표가 game 표를 가리키는 연결(외래키)이 깨지지 않게 한다
    await conn.query('DELETE FROM wishlist WHERE user_id = ?', [userId]);
    if (wishlist.length > 0) {
      await conn.query(
        'INSERT INTO wishlist (user_id, steam_app_id) SELECT ?, steam_app_id FROM game WHERE steam_app_id IN (?)',
        [userId, wishlist],
      );
    }
    // 마지막으로 불러온 시각을 DB 시계로 적는다. 화면의 lastSyncedAt이고, 입장의 5분 규칙이 이 시각을 본다
    await conn.query('UPDATE steam_user SET last_library_synced_at = NOW() WHERE user_id = ?', [userId]);
    await conn.commit(); // 여기까지 모두 성공했으면 한꺼번에 확정한다
  } catch (e) {
    await conn.rollback(); // 중간에 오류가 나면 이 트랜잭션에서 한 일을 모두 되돌린다
    throw e;
  } finally {
    conn.release(); // finally는 성공하든 실패하든 마지막에 한다. 빌린 연결을 돌려준다
  }
}

// 처음 보는 게임을 game 표에 넣는다. 보유 게임 표와 위시리스트 표가 game 표를 가리켜서 먼저 넣어야 한다.
// ITAD ID는 넣을 때 함께 넣지 않고 따로 붙인다. 이 칸은 UNIQUE라서, 함께 넣다가 다른 게임의 ID와 겹치면
// DB가 "이미 있는 줄"로 보고 그 다른 줄을 건드리는 바람에 이 게임이 아예 들어가지 않기 때문이다
async function insertNewGames(conn: PoolConnection, newGames: NewGame[]): Promise<void> {
  if (newGames.length === 0) return;
  // ON DUPLICATE KEY UPDATE: 다른 사용자의 불러오기가 같은 게임을 먼저 넣었으면 그 줄을 그대로 둔다
  await conn.query(
    `INSERT INTO game (steam_app_id, title, steam_review_score, steam_review_count) VALUES ?
     ON DUPLICATE KEY UPDATE steam_app_id = steam_app_id`,
    [newGames.map((g) => [g.appid, g.title, g.score, g.count])],
  );
  // ITAD ID를 게임마다 붙인다. 다른 게임이 이미 쓰는 ID면 IGNORE가 그 줄만 건너뛰어 비운 채로 남고,
  // 게임 정보 대기열이 나중에 다시 찾는다. 두 새 게임이 같은 ID를 받으면 먼저 붙인 쪽만 남는다.
  // itad_game_id IS NULL 조건: 이미 ID가 붙어 있는 게임은 건드리지 않는다
  for (const g of newGames) {
    if (g.itadId === null) continue;
    await conn.query('UPDATE IGNORE game SET itad_game_id = ? WHERE steam_app_id = ? AND itad_game_id IS NULL', [
      g.itadId, g.appid,
    ]);
  }
}
