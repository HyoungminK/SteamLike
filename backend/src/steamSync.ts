/**
 * 화면에서 입장하거나 새로고침을 부르면, Steam에서 보유 게임과 위시리스트를 다시 받는 일은 이 파일이 한다.
 * 이 일을 "불러오기"라고 부른다. ① 입장하기(enter.ts)와 ①-1 새로고침(refresh.ts)이 syncLibrary 하나를 함께 쓴다.
 *
 * 하는 일
 * 1. 같은 사람의 불러오기가 이미 진행 중이면 Steam에 또 묻지 않고 그 결과를 함께 기다리게 한다.
 * 2. Steam에서 닉네임과 프로필 사진 주소를 받아 바꾼다. 사진 주소는 steam_user.profile_url(프로필 사진 주소 칸)에 넣는다.
 * 3. 보유 게임과 위시리스트를 받는다. 프로필이 비공개라 게임 목록을 주지 않으면 아무것도 지우지 않고 끝낸다.
 * 4. 처음 보는 게임은 이름, 평가, ITAD 게임 ID를 받아 game 표에 먼저 넣는다.
 * 5. 이 사용자의 보유 게임과 위시리스트를 받은 것으로 통째로 바꾸고, 게임 정보 대기열을 깨운다.
 *    보유 게임 목록이나 플레이 시간이 바뀌었을 때만 ⑨ 내 게임이 기억해 둔 그 사용자의 점수와 취향을 지운다.
 * 6. 사용자마다 Steam에 마지막으로 물은 시각을 서버 메모리에 기억한다. 입장하기의 5분 규칙이 쓴다.
 *
 * 언제 부를지와 서버에 Steam API 키가 있는지는 부르는 쪽이 먼저 정한다. 입장하기는 5분 규칙을 보고, 새로고침은 10초 규칙을 본다.
 * 아래 주석의 "명세서 4단계"부터 "6단계"까지는 docs/api.md ① 입장하기의 "서버가 하는 일" 순서다.
 */
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { wakeInfoQueue } from './infoQueue';
import { lookupItadIds } from './itad';
import { forgetMatchPoints } from './matchPoints';
import { appsInGame } from './shapes';
import { getOwnedGames, getPlayerSummary, getStoreItems, getWishlist, isSteamError, type OwnedGame } from './steam';

/**
 * 불러오기의 결과다.
 * - synced: 이번에 Steam에서 받아 보유 게임과 위시리스트를 새로 바꿨으면 true다
 * - isPrivate: 프로필이 비공개라서 Steam이 게임 목록을 주지 않았으면 true다. 그때는 아무것도 바꾸지 않는다
 */
export type SyncResult = { synced: boolean; isPrivate: boolean };

/**
 * 사용자 한 명에게 Steam에 마지막으로 물은 기록이다.
 * - at: 불러오기가 Steam에 묻는 일을 마친 시각이다. Date.now()가 주는 밀리초 값이다
 * - isPrivate: 그때 프로필이 비공개라서 게임 목록을 받지 못했는지다. 실패했으면 false다
 */
export type SteamAsked = { at: number; isPrivate: boolean };

// 사용자 번호마다 Steam에 마지막으로 물은 기록이다.
// - 무엇을: 불러오기(입장과 새로고침 모두)가 Steam에 묻는 일을 마친 시각과 그때 비공개였는지다.
//   성공과 비공개는 늘 적는다. 실패를 적는 때와 적지 않는 때는 아래 syncLibrary 설명에 있다
// - 왜: 입장하기의 5분 규칙이 이 시각을 본다. DB의 마지막 불러온 시각은 성공했을 때만 적혀서,
//   그것만 보면 비공개 사용자나 Steam이 실패한 사용자는 들어올 때마다 Steam에 다시 묻기 때문이다.
//   비공개였는지는 5분 안이라 묻지 않은 입장도 지난번처럼 isPrivate를 알려 주려고 함께 적는다
// - 얼마나 오래: 서버를 끌 때까지다. DB가 아니라 서버 메모리에 두므로 서버를 다시 켜면 비워진다.
//   그때 입장하기는 DB의 마지막 불러온 시각으로 판단한다
// - 언제 지우나: 따로 지우지 않는다. 대신 아래 ASKED_MAX명을 넘으면 가장 오래 쓰지 않은 사용자부터 잊는다.
//   잊힌 사용자도 DB의 시각으로 판단하므로 틀린 답을 주지는 않는다
// 끝난 시각을 적는 까닭: 불러오는 동안 같은 사람이 다시 입장하면 5분 규칙에 걸리지 않고 진행 중인 불러오기를 함께 기다리게 하려는 것이다.
// Map은 넣은 순서를 기억해서, 맨 앞이 가장 오래 쓰지 않은 사용자다
const askedAt = new Map<number, SteamAsked>();
// 기억해 둘 사용자 수의 한도다. 서버 메모리가 끝없이 커지지 않게 하려는 것이다
const ASKED_MAX = 500;

// 기록을 적거나 꺼낸 사용자를 맨 뒤(가장 최근)로 보내고, 한도를 넘으면 맨 앞부터 잊는다
function touchAsked(userId: number, asked: SteamAsked): void {
  askedAt.delete(userId);
  askedAt.set(userId, asked);
  while (askedAt.size > ASKED_MAX) askedAt.delete(askedAt.keys().next().value!);
}

/**
 * 이 사용자에게 Steam에 마지막으로 물은 기록이다. 서버를 켠 뒤 물은 적이 없거나 한도 때문에 잊었으면 undefined다.
 * ① 입장하기가 5분 규칙을 볼 때 쓴다. 부를 때마다 이 사용자를 가장 최근에 쓴 것으로 바꾼다.
 */
export function steamAskedAt(userId: number): SteamAsked | undefined {
  const asked = askedAt.get(userId);
  if (asked !== undefined) touchAsked(userId, asked);
  return asked;
}

// 지금 Steam에서 불러오고 있는 사용자들이다. 사용자 번호마다 진행 중인 불러오기(Promise)를 담는다.
// 예를 들어 입장하자마자 "Steam에서 찜하기"로 상점 탭에 갔다가 바로 돌아오면,
// 입장의 불러오기가 끝나기 전에 새로고침이 온다. 그때 Steam에 두 번 묻지 않고,
// 늦게 온 쪽은 먼저 시작한 불러오기의 결과를 함께 기다린다
const syncing = new Map<number, Promise<SyncResult>>();

/** 이 사용자의 불러오기가 지금 진행 중인지 알려 준다. ①-1 새로고침이 10초 규칙을 보기 전에 쓴다. */
export const isSyncing = (userId: number) => syncing.has(userId);

/**
 * 불러오기다. 사용자 한 명의 닉네임과 프로필 사진 주소, 보유 게임과 위시리스트를 Steam에서 다시 받아 DB를 바꾼다.
 * 명세서 4단계부터 6단계까지다.
 * 같은 사용자의 불러오기가 이미 진행 중이면 Steam에 또 묻지 않고, 진행 중인 일을 그대로 돌려줘서 함께 기다리게 한다.
 * Steam이 실패하면 502 STEAM_ERROR 오류를 던진다. 보유 게임과 위시리스트를 바꾸기 전에 실패하므로 아무것도 지워지지 않는다.
 * 이 오류를 어떻게 답할지는 부르는 쪽이 정한다. 입장하기는 이미 있는 사용자면 DB 값으로 200을 주고, 새로고침은 오류를 그대로 준다.
 * 성공하거나 비공개로 끝나면 Steam에 물은 시각과 비공개였는지를 적는다(askedAt).
 * 실패는 새 사용자의 첫 불러오기가 아니고, Steam 문제(steam.ts의 isSteamError)일 때만 적는다.
 * - 이미 있던 사용자가 Steam 문제로 실패: 적는다. 5분 안에 다시 들어오면 Steam에 묻지 않고 DB 값으로 입장한다
 * - 새 사용자의 첫 불러오기(profileSaved가 true)가 실패: 적지 않는다. 사용자는 만들어졌지만 보유 게임이 0개라서,
 *   적어 두면 5분 동안 0개로 들어온다. 바로 다시 들어오면 Steam에 다시 묻게 하려는 것이다
 * - DB 오류처럼 Steam 문제가 아닌 실패: 적지 않는다. Steam 탓이 아니라서, Steam 요청을 줄이려고 5분을 기다리게 할 까닭이 없다
 * profileSaved가 true면 닉네임과 프로필 사진 주소를 방금 DB에 넣었다는 뜻이라 Steam에 다시 묻지 않는다.
 * 처음 온 사람의 입장만 true로 부른다. = false는 넘기지 않으면 false로 본다는 뜻이라 새로고침은 넘기지 않는다.
 */
export function syncLibrary(userId: number, steamId: string, profileSaved = false): Promise<SyncResult> {
  const running = syncing.get(userId);
  if (running) return running;
  // 끝나면 Steam에 물은 기록을 적고 진행 중 목록에서 뺀다. 성공과 비공개는 늘 적고, 실패는 아래 조건일 때만 적는다.
  // then의 두 함수는 각각 성공했을 때와 실패했을 때 할 일이다. 실패하면 오류는 그대로 다시 던진다.
  // finally는 성공과 실패 어느 쪽이든 마지막에 하는 일이다
  const job = loadFromSteam(userId, steamId, profileSaved)
    .then(
      (result) => {
        touchAsked(userId, { at: Date.now(), isPrivate: result.isPrivate });
        return result;
      },
      (e) => {
        // 새 사용자의 첫 불러오기가 아니고(profileSaved가 false) Steam 문제일 때만 적는다. 까닭은 위 설명에 있다
        if (!profileSaved && isSteamError(e)) touchAsked(userId, { at: Date.now(), isPrivate: false });
        throw e;
      },
    )
    .finally(() => syncing.delete(userId));
  syncing.set(userId, job);
  return job;
}

// 불러오기의 실제 순서다. syncLibrary가 같은 사용자를 한 번만 부르도록 감싸서 쓴다
async function loadFromSteam(userId: number, steamId: string, profileSaved: boolean): Promise<SyncResult> {
  // 닉네임과 프로필 사진 주소를 먼저 받아 바꾼다. Steam에서 닉네임이나 사진을 바꾼 사람도 다시 불러올 때 우리 화면에 반영된다.
  // 사진 주소는 steam_user.profile_url(프로필 사진 주소 칸)에 넣는다. 쓸 수 없는 사진이면 빈 글자('')를 넣는다.
  // 게임 세부 정보가 비공개인 프로필도 이 둘은 받을 수 있어서, 아래에서 게임 목록을 못 받아도 닉네임과 사진은 새것이 된다.
  // Steam이 이 사용자를 주지 않으면 있던 닉네임과 사진을 그대로 둔다
  if (!profileSaved) {
    const profile = await getPlayerSummary(steamId);
    if (profile !== null) {
      await db.query('UPDATE steam_user SET nickname = ?, profile_url = ? WHERE user_id = ?', [
        profile.nickname, profile.avatarUrl, userId,
      ]);
      // 사진을 쓸 수 없으면 서버 창에 까닭을 한 줄 남긴다. 사용자는 번호로만 적는다
      if (profile.avatarProblem !== null) {
        console.warn(`프로필 사진: 사용자 ${userId} · profile_url을 빈 글자로 저장 (${profile.avatarProblem})`);
      }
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
  // DB에 넣는 단계는 트랜잭션, 곧 "전부 성공, 아니면 전부 취소"로 묶여 있어서,
  // 그 안에서 느린 Steam 응답을 기다리면 DB가 오래 붙잡힌다. 그래서 밖에서 먼저 받는다
  const newGames = await prepareNewGames(owned, wishlist);
  // 명세서 4단계와 5단계: DB에 저장한다. 돌려받는 값은 보유 게임 목록이나 플레이 시간이 바뀌었는지다
  const ownedChanged = await replaceLibrary(userId, owned, wishlist, newGames);
  // 보유 게임이나 플레이 시간이 바뀌었으면 이 사용자의 취향도 달라진다. ⑨ 내 게임이 기억해 둔 그 사용자의 점수와 취향을 지운다.
  // 바뀐 게 없으면 지우지 않는다. 점수는 보유 게임과 플레이 시간(총, 2주)으로만 달라지고,
  // 위시리스트나 마지막 플레이 시각은 점수에 쓰이지 않기 때문이다
  if (ownedChanged) forgetMatchPoints(userId);
  // 새로 넣은 게임의 태그와 회사는 게임 정보 대기열이 채운다. 지금 바로 시작하라고 깨운다.
  // 그 일이 끝나기를 기다리지 않고 바로 답한다. 게임이 많으면 태그 채우기에 몇 분이 걸리기 때문이다.
  // 새 게임이 없을 때 깨워도 대기열은 고를 게임이 없으면 바로 끝난다
  wakeInfoQueue();
  return { synced: true, isPrivate: false };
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
  // 보유와 위시리스트에 겹친 게임을 Set으로 하나로 줄인다
  const all = [...new Set([...owned.map((g) => g.appid), ...wishlist])];
  if (all.length === 0) return [];
  const inGame = await appsInGame(all); // 이미 game 표에 있는 게임을 한 번에 찾는다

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

// 보유 게임 목록과 플레이 시간을 비교하기 쉬운 모양으로 만든다. Steam 앱 번호마다 "총 시간:2주 시간"(분) 글자다
const playtimeKey = (total: number, twoWeeks: number) => `${total}:${twoWeeks}`;

// 두 보유 게임 목록이 다른지 본다. 게임이 하나라도 더 있거나 빠졌거나, 총 시간이나 2주 시간이 하나라도 다르면 true다
function ownedDiffers(before: Map<number, string>, after: Map<number, string>): boolean {
  if (before.size !== after.size) return true;
  for (const [appid, key] of after) if (before.get(appid) !== key) return true;
  return false;
}

// 명세서 4단계: 이 사용자의 보유 게임과 위시리스트를 Steam에서 받은 것으로 통째로 바꾼다.
// 모두 트랜잭션 하나로 묶는다.
// 예를 들어 보유 게임을 지운 직후 오류가 나면 지운 것까지 되돌려서, 보유 게임이 텅 빈 채로 남지 않게 한다.
// 돌려주는 값은 보유 게임 목록이나 플레이 시간(총, 2주)이 바뀌었는지다. ⑨ 내 게임의 기억을 지울지 정할 때 쓴다
async function replaceLibrary(userId: number, owned: OwnedGame[], wishlist: number[], newGames: NewGame[]): Promise<boolean> {
  const conn = await db.getConnection(); // 트랜잭션은 연결 하나 안에서만 묶이므로 연결 하나를 빌린다
  try {
    await conn.beginTransaction();

    // 지우기 전에 지금 DB의 보유 게임과 플레이 시간을 읽어 둔다. 아래에서 새로 받은 것과 비교한다.
    // 같은 사용자의 불러오기는 syncLibrary가 하나씩만 하므로, 읽은 뒤 다른 요청이 이 사용자의 줄을 바꾸지 않는다
    const [oldRows] = await conn.query<RowDataPacket[]>(
      'SELECT steam_app_id, playtime_minutes, playtime_2weeks_minutes FROM owned_game WHERE user_id = ?',
      [userId],
    );
    const before = new Map(oldRows.map((r) => [r.steam_app_id as number, playtimeKey(r.playtime_minutes, r.playtime_2weeks_minutes)]));
    const after = new Map(owned.map((g) => [g.appid, playtimeKey(minutes(g.playtime_forever), minutes(g.playtime_2weeks))]));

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
          // 한 번도 안 한 게임은 0으로 오므로 비워 둔다. 또 Steam은 이 값을 STEAM_API_KEY를 발급받은
          // 계정에만 준다. 키 주인이 아닌 계정은 이 값이 오지 않아서 NULL이다(steam.ts의 OwnedGame 설명)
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

    // 마지막으로 불러온 시각을 지금으로 적는다. 화면이 받는 lastSyncedAt이 이 값이다.
    // 서버 메모리에 Steam에 물은 기록이 없을 때는 입장하기의 5분 규칙도 이 시각을 본다(위 askedAt 설명)
    await conn.query('UPDATE steam_user SET last_library_synced_at = NOW() WHERE user_id = ?', [userId]);
    await conn.commit(); // 여기까지 모두 성공했으면 한꺼번에 확정한다
    return ownedDiffers(before, after);
  } catch (e) {
    // 중간에 오류가 나면 이 트랜잭션에서 한 일을 모두 되돌리고, 오류는 위로 올린다. 화면에는 500이 간다
    await conn.rollback();
    throw e;
  } finally {
    conn.release(); // 성공하든 실패하든 빌린 연결을 돌려준다
  }
}
