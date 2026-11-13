/**
 * 화면에서 SteamID나 Steam 프로필 주소를 넣고 입장 버튼을 누르면 이 파일이 받는다.
 * 명세는 docs/api.md ① 입장하기에 있다.
 *
 * 하는 일
 * 1. 입력을 17자리 SteamID로 바꾼다. 프로필 이름이면 Steam에 물어서 찾는다.
 * 2. 우리 DB에서 그 사용자를 찾는다. 처음 온 사람이면 Steam에서 닉네임과 프로필 주소를 먼저 받아 사용자 번호를 새로 만든다.
 *    서버에 Steam API 키가 없거나 Steam이 그 사용자를 주지 않으면 새로 만들지 않는다.
 * 3. 처음 왔거나 마지막으로 불러온 지 5분이 지났으면 Steam에서 닉네임과 프로필 주소, 보유 게임과 위시리스트를 다시 받는다.
 * 4. 처음 보는 게임은 이름, 평가, ITAD 게임 ID를 받아 game 표에 먼저 넣는다.
 * 5. 사용자 요약을 돌려준다. 처음 온 사람이면 201, 다시 온 사람이면 200으로 답한다.
 *
 * 3번과 4번처럼 Steam에서 다시 받아 DB를 바꾸는 일을 "불러오기"라고 부르고, syncLibrary 함수 하나에 모았다.
 * 화면의 새로고침(docs/api.md ①-1 새로고침, refresh.ts)도 이 함수를 그대로 쓴다. 다른 점은 5분 규칙이 없다는 것뿐이다.
 * 같은 사람의 불러오기가 이미 진행 중이면 Steam에 또 묻지 않고 그 결과를 함께 기다린다.
 *
 * 아래 주석의 "명세서 1단계"부터 "6단계"까지는 docs/api.md ① 입장하기의 "서버가 하는 일" 순서다.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import { wakeInfoQueue } from './infoQueue';
import { lookupItadIds } from './itad';
import {
  getOwnedGames, getPlayerSummary, getStoreItems, getWishlist, hasSteamKey, parseSteamInput, resolveVanity,
  type OwnedGame,
} from './steam';
import { findUserSummary } from './users';

/**
 * 입장하기 주소를 맡는 묶음이다.
 * Router는 주소별 담당을 모아 두는 묶음이다. index.ts가 이 묶음을 서버에 붙인다.
 */
export const enterRouter = Router();

// 마지막으로 불러온 지 5분이 안 됐으면 Steam에 다시 묻지 않고 DB에 있는 것을 그대로 쓴다.
// 화면을 새로고침하거나 다시 입장할 때마다 Steam에 물으면 입장이 느려지고 Steam 요청도 쌓이기 때문이다.
// 5분 안에 게임을 새로 사는 일은 드물어서 이 정도면 충분하다
const SYNC_AFTER_MINUTES = 5;

// Steam 계정을 찾지 못했을 때 낼 오류다. 404는 찾는 것이 없다는 HTTP 상태 코드다.
// () => ...는 =>의 오른쪽 값을 만들어 돌려주는 짧은 함수다. 그래서 부를 때마다 새 오류가 만들어진다
const notFound = () =>
  new ApiError(404, 'STEAM_ID_NOT_FOUND', 'Steam 계정을 찾지 못했습니다. SteamID나 프로필 주소를 확인하세요.');

// req는 화면이 보낸 요청, res는 돌려줄 응답이다.
// async와 await: Steam이나 DB의 답처럼 시간이 걸리는 일을 기다렸다가 다음 줄로 넘어가게 한다
enterRouter.post('/enter', async (req, res) => {
  // 화면은 {"steamId": "..."} 모양의 본문을 보낸다.
  // 본문이 JSON이라고 알리는 머리말(Content-Type)이 없으면 서버가 본문을 읽지 않아서 비어 있다.
  // steamId가 없거나, 글자가 아니거나, 공백뿐이면 400 STEAM_ID_REQUIRED로 답한다.
  // 400은 요청이 잘못됐다는 뜻이다. throw로 던지면 errors.ts가 오류 응답을 만든다
  const input = req.body?.steamId;
  if (typeof input !== 'string' || input.trim() === '') {
    throw new ApiError(400, 'STEAM_ID_REQUIRED', 'steamId에 SteamID나 Steam 프로필 주소를 글자로 넣어 주세요.');
  }

  // 명세서 1단계: 입력을 17자리 SteamID로 바꾼다.
  // 17자리 숫자나 /profiles/ 주소는 바로 쓰고, 프로필 이름이나 /id/ 주소는 Steam의 ResolveVanityURL로 찾는다.
  // 서버에 Steam API 키가 없으면 이름으로 찾을 수 없어서 404로 답한다. 알아볼 수 없는 입력도 404다
  const parsed = parseSteamInput(input);
  let steamId: string | null = null;
  if (parsed.kind === 'id') steamId = parsed.steamId;
  else if (parsed.kind === 'vanity' && hasSteamKey()) steamId = await resolveVanity(parsed.name);
  if (steamId === null) throw notFound();

  // 명세서 2단계: 우리 DB에서 찾고, 없으면 새로 만든다.
  // 새로 만들 때는 Steam에서 닉네임과 프로필 주소를 먼저 받는다. 못 받으면 오류로 끝나고 사용자는 생기지 않는다.
  // { userId, isNew, needsSync } = ...는 돌려받은 묶음의 칸들을 같은 이름의 변수에 나눠 담는다는 뜻이다
  const { userId, isNew, needsSync } = await findOrCreateUser(steamId);

  // 명세서 3단계: Steam에서 다시 불러올지 정한다.
  // 처음 왔거나, 한 번도 불러오지 못했거나, 마지막으로 불러온 지 5분이 지났거나, 닉네임이 비어 있으면 다시 불러온다.
  // 서버에 Steam API 키가 없으면 건너뛴다. 이미 있는 사용자는 키 없이 더미 DB로 연습할 수 있게 하려는 것이다.
  // 불러오기는 아래 syncLibrary가 한다. 명세서 4단계부터 6단계까지가 그 안에 있다.
  // 세 번째 값 isNew는 처음 온 사람인지다. 처음 온 사람은 닉네임과 프로필 주소를 방금 넣었으므로 Steam에 다시 묻지 않는다
  let synced = false; // 이번에 Steam에서 새로 불러왔는지다
  let isPrivate = false; // Steam이 게임 목록을 주지 않았는지다
  if (hasSteamKey() && needsSync) {
    // 돌려받은 두 칸을 위에서 만든 두 변수에 나눠 담는다. 이미 있는 변수에 담을 때는 문법상 전체를 괄호로 감싼다
    ({ synced, isPrivate } = await syncLibrary(userId, steamId, isNew));
  }

  // 방금 찾았거나 만든 사용자라 늘 있어야 한다. 없으면 예상하지 못한 상황이라 오류를 내고, 화면에는 500이 간다
  const user = await findUserSummary(userId);
  if (user === null) throw new Error(`입장 직후 사용자 ${userId}를 찾지 못함`);
  // 201은 "새로 만들었다", 200은 "성공"이라는 뜻의 상태 코드다
  res.status(isNew ? 201 : 200).json({
    userId: user.userId,
    steamId: user.steamId,
    personaName: user.personaName,
    profileUrl: user.profileUrl,
    isNew,
    synced,
    isPrivate,
    ownedCount: user.ownedCount,
    wishlistCount: user.wishlistCount,
    lastSyncedAt: user.lastSyncedAt,
  });
});

/**
 * 불러오기의 결과다.
 * - synced: 이번에 Steam에서 받아 보유 게임과 위시리스트를 새로 바꿨으면 true다
 * - isPrivate: 프로필이 비공개라서 Steam이 게임 목록을 주지 않았으면 true다. 그때는 아무것도 바꾸지 않는다
 */
export type SyncResult = { synced: boolean; isPrivate: boolean };

// 지금 Steam에서 불러오고 있는 사용자들이다. 사용자 번호마다 진행 중인 불러오기를 담는다.
// 예를 들어 입장하자마자 "Steam에서 찜하기"로 상점 탭에 갔다가 바로 돌아오면,
// 입장의 불러오기가 끝나기 전에 새로고침이 온다. 그때 Steam에 두 번 묻지 않고,
// 늦게 온 쪽은 먼저 시작한 불러오기의 결과를 함께 기다린다.
// Map은 열쇠로 값을 바로 찾는 상자다. Promise는 "나중에 끝날 일"을 나타내는 값이다
const syncing = new Map<number, Promise<SyncResult>>();

/** 이 사용자의 불러오기가 지금 진행 중인지 알려 준다. ①-1 새로고침이 10초 규칙을 보기 전에 쓴다. */
export const isSyncing = (userId: number) => syncing.has(userId);

/**
 * 불러오기다. 사용자 한 명의 닉네임과 프로필 주소, 보유 게임과 위시리스트를 Steam에서 다시 받아 DB를 바꾼다.
 * 명세서 4단계부터 6단계까지다.
 * ① 입장하기와 ①-1 새로고침(refresh.ts)이 함께 쓴다.
 * 언제 부를지와 서버에 Steam API 키가 있는지는 부르는 쪽이 먼저 정한다.
 * 입장하기는 5분 규칙을 보고, 새로고침은 10초 규칙을 본다.
 * 같은 사용자의 불러오기가 이미 진행 중이면 Steam에 또 묻지 않고, 진행 중인 일을 그대로 돌려줘서 함께 기다리게 한다.
 * Steam이 실패하면 502 STEAM_ERROR 오류를 던진다. 보유 게임과 위시리스트를 바꾸기 전에 실패하므로 아무것도 지워지지 않는다.
 * profileSaved가 true면 닉네임과 프로필 주소를 방금 DB에 넣었다는 뜻이라 Steam에 다시 묻지 않는다.
 * 처음 온 사람의 입장만 true로 부른다. = false는 넘기지 않으면 false로 본다는 뜻이라 새로고침은 넘기지 않는다.
 */
export function syncLibrary(userId: number, steamId: string, profileSaved = false): Promise<SyncResult> {
  const running = syncing.get(userId);
  if (running) return running;
  // 끝나면 성공이든 실패든 진행 중 목록에서 뺀다. finally는 성공과 실패 어느 쪽이든 마지막에 하는 일이다
  const job = loadFromSteam(userId, steamId, profileSaved).finally(() => syncing.delete(userId));
  syncing.set(userId, job);
  return job;
}

// 불러오기의 실제 순서다. syncLibrary가 같은 사용자를 한 번만 부르도록 감싸서 쓴다
async function loadFromSteam(userId: number, steamId: string, profileSaved: boolean): Promise<SyncResult> {
  // 닉네임과 프로필 주소를 먼저 받아 바꾼다. Steam에서 닉네임을 바꾼 사람도 다시 불러올 때 우리 화면에 반영된다.
  // 게임 세부 정보가 비공개인 프로필도 이 둘은 받을 수 있어서, 아래에서 게임 목록을 못 받아도 닉네임은 새것이 된다.
  // Steam이 이 사용자를 주지 않으면 있던 닉네임을 그대로 둔다
  if (!profileSaved) {
    const profile = await getPlayerSummary(steamId);
    if (profile !== null) {
      await db.query('UPDATE steam_user SET nickname = ?, profile_url = ? WHERE user_id = ?', [
        profile.nickname, profile.profileUrl, userId,
      ]);
    }
  }
  const owned = await getOwnedGames(steamId);
  if (owned === null) {
    // 명세서 6단계: 프로필이 비공개라서 게임 목록을 주지 않으면, 있던 보유 게임과 위시리스트를 지우지 않는다.
    // 잠깐 비공개로 바꿨다고 지금까지 모은 기록을 모두 잃지 않게 하려는 것이다
    return { synced: false, isPrivate: true };
  }
  const wishlist = await getWishlist(steamId);
  // 처음 보는 게임은 이름과 평가를 여기서 미리 받아 둔다. 명세서 5단계의 준비다.
  // DB에 넣는 단계(트랜잭션)는 "전부 성공, 아니면 전부 취소"로 묶여 있어서,
  // 그 안에서 느린 Steam 응답을 기다리면 DB가 오래 붙잡힌다. 그래서 밖에서 먼저 받는다
  const newGames = await prepareNewGames(owned, wishlist);
  await replaceLibrary(userId, owned, wishlist, newGames); // 명세서 4단계와 5단계: DB에 저장한다
  // 새로 넣은 게임의 태그와 회사는 게임 정보 대기열이 채운다. 지금 바로 시작하라고 깨운다.
  // 그 일이 끝나기를 기다리지 않고 바로 답한다. 게임이 많으면 태그 채우기에 몇 분이 걸리기 때문이다.
  // 새 게임이 없을 때 깨워도 대기열은 고를 게임이 없으면 바로 끝난다
  wakeInfoQueue();
  return { synced: true, isPrivate: false };
}

// SteamID로 사용자를 찾는다. 없으면 null이다.
// needs_sync는 Steam에서 다시 불러와야 하면 1이다. 한 번도 불러오지 못했거나, 5분이 지났거나, 닉네임이 비었을 때다.
// 한 번도 불러오지 못했으면 불러온 시각 칸이 NULL, 곧 비어 있다.
// 닉네임이 빈 글자('')인 사용자는 닉네임 칸을 나중에 더한 DB(db/alter_add_nickname.sql)에서 아직 못 받은 사람이다.
// 이때는 5분이 안 됐어도 다시 불러와 닉네임과 프로필 주소를 채운다.
// 5분 판단은 DB의 NOW()로 한다. 불러온 시각도 DB 시계로 적었으므로 같은 시계로 비교해야 어긋나지 않는다.
// SQL의 ?는 값이 들어갈 빈자리다. 값을 글자로 이어 붙이지 않아야 입력 때문에 쿼리가 바뀌지 않는다.
// db.query는 [읽은 줄 목록, 칸 정보]를 돌려준다. [rows]는 그중 읽은 줄 목록만 꺼내 담는다는 뜻이다
async function findUser(steamId: string) {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT user_id,
            (last_library_synced_at IS NULL
             OR last_library_synced_at < NOW() - INTERVAL ${SYNC_AFTER_MINUTES} MINUTE
             OR nickname = '') AS needs_sync
       FROM steam_user WHERE steam_id = ?`,
    [steamId],
  );
  return rows.length === 0 ? null : { userId: rows[0].user_id as number, needsSync: rows[0].needs_sync === 1 };
}

// 사용자를 찾고, 없으면 새로 만든다. isNew는 이번에 새로 만들었는지다.
// 닉네임과 프로필 주소는 steam_user 표에 꼭 있어야 하는 칸이라, 새로 만들기 전에 Steam에서 먼저 받아 INSERT 한 번에 같이 넣는다.
// 다음 경우에는 사용자를 만들지 않고 오류를 던진다. 이미 있는 사용자는 이 검사를 거치지 않고 지금처럼 입장한다.
// - 서버에 Steam API 키가 없다. 닉네임을 받을 수 없어서 404 STEAM_ID_NOT_FOUND다.
//   키가 없을 때 프로필 이름을 못 찾는 것과 같은 오류다
// - Steam이 그 SteamID의 사용자를 주지 않았다. Steam에 없는 SteamID라서 404 STEAM_ID_NOT_FOUND다
// - Steam이 대답하지 않거나 이상한 답을 줬다. getPlayerSummary가 502 STEAM_ERROR를 던진다
// { ...found, isNew: false }는 found의 칸을 그대로 펼쳐 넣고 isNew 칸을 더한 묶음이다
async function findOrCreateUser(steamId: string) {
  const found = await findUser(steamId);
  if (found) return { ...found, isNew: false };
  if (!hasSteamKey()) {
    // 화면에는 404만 가서 왜 안 되는지 알기 어려우므로 서버 창에 이유를 남긴다
    console.warn('STEAM_API_KEY가 없어서 새 사용자를 만들지 못함: 이미 DB에 있는 사용자만 입장할 수 있다');
    throw notFound();
  }
  const profile = await getPlayerSummary(steamId);
  if (profile === null) throw notFound();
  // try와 catch: try 안에서 오류가 나면 멈추지 않고 catch로 넘어가 처리한다
  try {
    const [r] = await db.query<ResultSetHeader>(
      'INSERT INTO steam_user (steam_id, nickname, profile_url) VALUES (?, ?, ?)',
      [steamId, profile.nickname, profile.profileUrl],
    );
    return { userId: r.insertId, isNew: true, needsSync: true }; // insertId는 DB가 새로 매긴 사용자 번호다
  } catch (e: any) {
    // 같은 사람이 입장 버튼을 빠르게 두 번 누르면, 두 요청이 동시에 "없네, 만들자"를 할 수 있다.
    // 그러면 늦은 쪽은 "이미 있음(ER_DUP_ENTRY)" 오류가 나는데, 이때는 먼저 만든 사람을 그대로 쓴다.
    // steam_id 칸은 UNIQUE라서 같은 SteamID가 두 줄 생기지는 않는다. 다른 오류는 그대로 위로 올린다
    if (e?.code !== 'ER_DUP_ENTRY') throw e;
    const again = await findUser(steamId);
    if (!again) throw e;
    return { ...again, isNew: false };
  }
}

// 게임 이름을 정한다. 이름을 못 받았으면 "Steam App 123456"처럼 Steam 앱 번호로 대신한다.
// game 표의 이름 칸은 255자까지라서 넘치면 자른다.
// [...s]처럼 글자 단위로 나눠 자르므로 한글이나 이모지가 중간에 깨지지 않는다
function gameTitle(appid: number, name: unknown) {
  const s = typeof name === 'string' ? name.trim() : '';
  return [...(s || `Steam App ${appid}`)].slice(0, 255).join('');
}
// Steam이 준 플레이 시간 같은 값은 0보다 큰 정수일 때만 쓰고, 아니면 0으로 둔다.
// Steam은 값이 없으면 그 칸을 아예 빼고 주기도 해서, 비어 있는 값을 0으로 맞춘다
const minutes = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : 0);

// 처음 보는 게임 하나를 game 표에 넣을 때 필요한 값이다.
// appid는 Steam 앱 번호, score와 count는 평가, itadId는 ITAD 게임 ID다. 모르면 null이다
type NewGame = { appid: number; title: string; score: number | null; count: number | null; itadId: string | null };

// 명세서 5단계의 준비: 우리 game 표에 없는 게임의 이름, 평가, ITAD 게임 ID를 미리 받는다.
// 이미 game 표에 있는 게임은 묻지도 바꾸지도 않는다.
// - 보유 게임: Steam이 보유 목록과 함께 준 이름을 쓴다. 평가는 받지 않는다
// - 위시리스트 게임: Steam 상점에 이름과 평가를 따로 묻는다. 보유도 한 게임이면 보유 쪽 이름을 쓴다
// - ITAD 게임 ID: 둘 다 Lookup으로 찾는다
// 서로 다른 두 게임이 같은 ITAD 게임 ID를 받으면 먼저 나온 게임에만 붙인다.
// game 표에서 ITAD 게임 ID는 UNIQUE, 곧 한 게임만 가질 수 있기 때문이다. db/collect.mjs도 같게 한다.
// 이름을 못 받은 게임은 "Steam App 123456"에 평가 없이 넣고, ITAD 게임 ID를 못 찾은 게임은 비운 채로 넣는다
async function prepareNewGames(owned: OwnedGame[], wishlist: number[]): Promise<NewGame[]> {
  // Set은 같은 값을 한 번만 담는 상자다. 보유와 위시리스트에 겹친 게임을 하나로 줄인다
  const all = [...new Set([...owned.map((g) => g.appid), ...wishlist])];
  if (all.length === 0) return [];
  // IN (?) 자리에는 목록이 통째로 들어간다. 이미 game 표에 있는 게임을 한 번에 찾는다
  const [rows] = await db.query<RowDataPacket[]>('SELECT steam_app_id FROM game WHERE steam_app_id IN (?)', [all]);
  const inGame = new Set(rows.map((r) => r.steam_app_id as number));

  const ownedIds = new Set(owned.map((g) => g.appid));
  const newOwned = owned.filter((g) => !inGame.has(g.appid)); // 처음 보는 보유 게임이다
  // 처음 보는 위시리스트 게임 중 보유하지 않은 게임이다
  const newWish = wishlist.filter((appid) => !inGame.has(appid) && !ownedIds.has(appid));
  if (newOwned.length === 0 && newWish.length === 0) return [];

  // 둘 다 Steam 앱 번호를 열쇠로 결과를 Map에 담아 돌려준다
  const store = await getStoreItems(newWish);
  const itad = await lookupItadIds([...newOwned.map((g) => g.appid), ...newWish]);

  // Omit<NewGame, 'itadId'>는 NewGame에서 itadId 칸만 뺀 모양이다.
  // ITAD 게임 ID는 아래에서 다른 게임과 겹치는지 보며 따로 붙인다
  const games: Omit<NewGame, 'itadId'>[] = [
    ...newOwned.map((g) => ({ appid: g.appid, title: gameTitle(g.appid, g.name), score: null, count: null })),
    ...newWish.map((appid) => {
      const it = store.get(appid);
      return { appid, title: gameTitle(appid, it?.name), score: it?.score ?? null, count: it?.count ?? null };
    }),
  ];
  const taken = new Set<string>(); // 이미 다른 게임에 붙인 ITAD 게임 ID다
  return games.map((g) => {
    const itadId = itad.get(g.appid) ?? null;
    if (itadId === null || taken.has(itadId)) return { ...g, itadId: null };
    taken.add(itadId);
    return { ...g, itadId };
  });
}

// 명세서 4단계: 이 사용자의 보유 게임과 위시리스트를 Steam에서 받은 것으로 통째로 바꾼다.
// 모두 트랜잭션 하나로 묶는다.
// 예를 들어 보유 게임을 지운 직후 오류가 나면 지운 것까지 되돌려서, 보유 게임이 텅 빈 채로 남지 않게 한다
async function replaceLibrary(userId: number, owned: OwnedGame[], wishlist: number[], newGames: NewGame[]) {
  const conn = await db.getConnection(); // 트랜잭션은 연결 하나 안에서만 묶이므로 연결 하나를 빌린다
  try {
    await conn.beginTransaction();

    // 명세서 5단계: game 표에 없는 게임을 먼저 넣는다. 보유 게임 표와 위시리스트 표가 game 표를 가리키기 때문이다.
    // 이름과 평가, ITAD 게임 ID는 prepareNewGames가 트랜잭션 밖에서 미리 받아 둔 것이다.
    // itad_checked_at은 비워 둔다. 태그와 회사는 나중에 게임 정보 대기열(infoQueue.ts)이 채운다.
    // ITAD 게임 ID는 처음에는 비운 채로 넣고 아래에서 따로 붙인다.
    // 이 칸도 UNIQUE라서, 넣을 때 함께 넣다가 다른 게임의 ID와 겹치면 DB가 "이미 있는 줄"로 보고
    // 그 다른 게임의 줄을 건드리는 바람에 이 게임은 아예 들어가지 않기 때문이다
    if (newGames.length > 0) {
      // VALUES ?에는 넣을 줄 여러 개가 한꺼번에 들어간다.
      // ON DUPLICATE KEY UPDATE: 다른 사용자의 불러오기가 같은 게임을 먼저 넣었으면 그 줄을 그대로 둔다
      await conn.query(
        `INSERT INTO game (steam_app_id, title, steam_review_score, steam_review_count) VALUES ?
         ON DUPLICATE KEY UPDATE steam_app_id = steam_app_id`,
        [newGames.map((g) => [g.appid, g.title, g.score, g.count])],
      );
      // 이제 ITAD 게임 ID를 붙인다. (Steam 앱 번호, ITAD 게임 ID) 짝을 표처럼 만들어 한 번에 붙인다.
      // 다른 게임이 이미 쓰는 ID면 IGNORE가 그 줄만 건너뛰어 비운 채로 남는다. 나중에 게임 정보 대기열이 다시 찾아본다.
      // itad_game_id IS NULL 조건: 그사이 다른 사용자의 불러오기가 ID까지 붙여 둔 게임은 건드리지 않는다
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

    // 보유 게임: 이 사용자의 줄을 모두 지우고 Steam에서 받은 목록으로 다시 넣는다
    await conn.query('DELETE FROM owned_game WHERE user_id = ?', [userId]);
    if (owned.length > 0) {
      await conn.query(
        `INSERT INTO owned_game (user_id, steam_app_id, playtime_minutes, playtime_2weeks_minutes, last_played_at)
         VALUES ?`,
        [owned.map((g) => [
          userId,
          g.appid,
          minutes(g.playtime_forever), // 지금까지 플레이한 시간(분)이다
          // 최근 2주 동안의 플레이 시간(분)이다. 최근 2주에 안 했으면 Steam이 이 칸을 빼고 주므로 0이 된다
          minutes(g.playtime_2weeks),
          // 마지막으로 한 시각이다. Steam은 1970년부터 센 초로 주므로 1000을 곱해 시각으로 바꾼다.
          // 한 번도 안 한 게임은 0으로 오므로 비워 둔다
          minutes(g.rtime_last_played) > 0 ? new Date(g.rtime_last_played! * 1000) : null,
        ])],
      );
    }

    // 위시리스트: 이 사용자의 줄을 모두 지우고 다시 넣는다.
    // game 표에 있는 게임만 골라 넣는 모양으로 써서, 위시리스트 표가 game 표를 가리키는 연결(외래키)이 깨지지 않게 한다.
    // 위에서 처음 보는 게임을 다 넣었으므로 실제로는 전부 들어간다
    await conn.query('DELETE FROM wishlist WHERE user_id = ?', [userId]);
    if (wishlist.length > 0) {
      await conn.query(
        'INSERT INTO wishlist (user_id, steam_app_id) SELECT ?, steam_app_id FROM game WHERE steam_app_id IN (?)',
        [userId, wishlist],
      );
    }

    // 마지막으로 불러온 시각을 지금으로 적는다. 다음 입장 때 5분이 지났는지 볼 때 쓴다
    await conn.query('UPDATE steam_user SET last_library_synced_at = NOW() WHERE user_id = ?', [userId]);
    await conn.commit(); // 여기까지 모두 성공했으면 한꺼번에 확정한다
  } catch (e) {
    // 중간에 오류가 나면 이 트랜잭션에서 한 일을 모두 되돌리고, 오류는 위로 올린다. 화면에는 500이 간다
    await conn.rollback();
    throw e;
  } finally {
    conn.release(); // 성공하든 실패하든 빌린 연결을 돌려준다
  }
}
