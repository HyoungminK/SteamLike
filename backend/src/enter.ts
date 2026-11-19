/**
 * 화면에서 SteamID나 Steam 프로필 주소를 넣고 입장 버튼을 누르면 이 파일이 받는다.
 * 명세는 docs/api.md ① 입장하기에 있다.
 *
 * 하는 일
 * 1. 입력을 17자리 SteamID로 바꾼다. 프로필 이름이면 Steam에 물어서 찾는다.
 * 2. 우리 DB에서 그 사용자를 찾는다. 처음 온 사람이면 Steam에서 닉네임과 프로필 사진 주소를 먼저 받아 사용자 번호를 새로 만든다.
 *    사진 주소는 steam_user.profile_url(프로필 사진 주소 칸)에 넣는다. 꼭 있어야 하는 값은 닉네임 하나다.
 *    서버에 Steam API 키가 없거나 Steam이 그 사용자를 주지 않으면 새로 만들지 않는다.
 * 3. 처음 왔거나, Steam에 마지막으로 물은 지 5분이 지났거나, 닉네임이 비었으면 Steam에서 다시 불러온다.
 *    불러오기는 steamSync.ts의 syncLibrary가 한다. 화면의 새로고침(refresh.ts)도 같은 함수를 쓴다.
 *    이미 있는 사용자는 불러오기 중에 Steam이 실패해도 DB에 있는 값으로 입장시킨다(synced: false).
 *    5분 안이라 묻지 않을 때는 지난번에 물었을 때 비공개였는지를 isPrivate로 알려 준다.
 * 4. 사용자 요약을 돌려준다. 처음 온 사람이면 201, 다시 온 사람이면 200으로 답한다.
 *    프로필 사진 주소(avatarUrl)도 요약에 들어 있다. users.ts가 DB의 profile_url에서 읽으므로, 입장할 때 사진 때문에 Steam에 묻지 않는다.
 *
 * 아래 주석의 "명세서 1단계"부터 "3단계"까지와 "7단계"는 docs/api.md ① 입장하기의 "서버가 하는 일" 순서다.
 * 4단계부터 6단계까지는 불러오기라서 steamSync.ts에 있다.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import { reportService } from './serverLog';
import { getPlayerSummary, hasSteamKey, isSteamError, parseSteamInput, resolveVanity } from './steam';
import { steamAskedAt, syncLibrary } from './steamSync';
import { findUserSummary } from './users';

/**
 * 입장하기 주소를 맡는 묶음이다.
 * Router는 주소별 담당을 모아 두는 묶음이다. index.ts가 이 묶음을 서버에 붙인다.
 */
export const enterRouter = Router();

// Steam에 마지막으로 물은 지 5분이 안 됐으면 다시 묻지 않고 DB에 있는 것을 그대로 쓴다.
// 화면을 새로고침하거나 다시 입장할 때마다 Steam에 물으면 입장이 느려지고 Steam 요청도 쌓이기 때문이다.
// 5분 안에 게임을 새로 사는 일은 드물어서 이 정도면 충분하다
const SYNC_AFTER_MINUTES = 5;
const SYNC_AFTER_MS = SYNC_AFTER_MINUTES * 60_000; // 같은 5분을 밀리초로 나타낸 값이다. 서버 메모리의 시각과 비교할 때 쓴다

// Steam 계정을 찾지 못했을 때 낼 404 오류다. errors.ts의 notFound(없는 주소)와는 다른 오류다.
// () => ...는 =>의 오른쪽 값을 만들어 돌려주는 짧은 함수다. 그래서 부를 때마다 새 오류가 만들어진다
const steamIdNotFound = () =>
  new ApiError(404, 'STEAM_ID_NOT_FOUND', 'Steam 계정을 찾지 못했습니다. SteamID나 프로필 주소를 확인하세요.');

// req는 화면이 보낸 요청, res는 돌려줄 응답이다
enterRouter.post('/enter', async (req, res) => {
  // 화면은 {"steamId": "..."} 모양의 본문을 보낸다.
  // 본문이 JSON이라고 알리는 머리말(Content-Type)이 없으면 서버가 본문을 읽지 않아서 비어 있다.
  // steamId가 없거나, 글자가 아니거나, 공백뿐이면 400 STEAM_ID_REQUIRED로 답한다.
  // throw로 던지면 errors.ts가 오류 응답을 만든다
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
  if (steamId === null) throw steamIdNotFound();

  // 명세서 2단계: 우리 DB에서 찾고, 없으면 새로 만든다.
  // 새로 만들 때는 Steam에서 닉네임과 프로필 사진 주소를 먼저 받는다. 못 받으면 오류로 끝나고 사용자는 생기지 않는다.
  // { userId, isNew, needsSync, lastPrivate } = ...는 돌려받은 묶음의 칸들을 같은 이름의 변수에 나눠 담는다는 뜻이다
  const { userId, isNew, needsSync, lastPrivate } = await findOrCreateUser(steamId);

  // 명세서 3단계: Steam에서 다시 불러올지 정한다.
  // 처음 왔거나, Steam에 마지막으로 물은 지 5분이 지났거나, 닉네임이 비어 있으면 다시 불러온다(findUser).
  // 서버에 Steam API 키가 없으면 건너뛴다. 이미 있는 사용자는 키 없이 더미 DB로 연습할 수 있게 하려는 것이다.
  // 불러오기는 steamSync.ts의 syncLibrary가 한다. 명세서 4단계부터 6단계까지가 그 안에 있다.
  // 세 번째 값 isNew는 처음 온 사람인지다. 처음 온 사람은 닉네임과 프로필 사진 주소를 방금 넣었으므로 Steam에 다시 묻지 않는다
  let synced = false; // 이번에 Steam에서 새로 불러왔는지다
  let isPrivate = false; // Steam이 게임 목록을 주지 않았는지다
  if (hasSteamKey() && needsSync) {
    try {
      // 돌려받은 칸들을 위에서 만든 변수에 나눠 담는다. 이미 있는 변수에 담을 때는 문법상 전체를 괄호로 감싼다
      ({ synced, isPrivate } = await syncLibrary(userId, steamId, isNew));
    } catch (e) {
      // 명세서 7단계: 이미 있는 사용자는 Steam이 실패해도(오류, 10초 시간 초과, 키가 틀림) 502 대신 DB에 있는 값으로 입장시킨다.
      // 화면은 자동 입장이 실패하면 기억한 사용자를 지우므로, Steam이 잠깐 안 될 때 로그아웃되지 않게 하려는 것이다.
      // synced는 false 그대로이고, 보유 게임과 위시리스트는 지워지지 않았다(syncLibrary 설명).
      // 처음 온 사람(isNew)은 불러올 기록이 없으므로 502로 답한다. DB 오류처럼 Steam 문제가 아닌 오류도 그대로 올린다.
      // 이 두 실패는 Steam에 물은 기록에 적히지 않아서, 바로 다시 입장해도 5분을 기다리지 않고 다시 불러온다.
      // 서버 창에는 까닭이 키가 틀림, 너무 자주 물음, 대답 없음이면 해결 안내 블록(serverLog.ts)을 먼저 찍고,
      // 이어서 사용자 번호와 까닭을 한 줄 남긴다. SteamID나 닉네임은 적지 않는다
      if (isNew || !isSteamError(e)) throw e;
      reportService('Steam', e.message, 'POST /enter 입장 불러오기 (화면에는 DB에 있는 값으로 200)');
      console.warn(`입장 불러오기 실패: 사용자 ${userId} · DB에 있는 값으로 200 (synced false) · ${e.message}`);
    }
  } else if (hasSteamKey()) {
    // 5분 안이라 Steam에 묻지 않았다. 지난번에 물었을 때 비공개였으면 그대로 isPrivate를 true로 알려 준다.
    // 화면이 비공개 안내를 계속 보여 주게 하려는 것이다. 서버 메모리에 기록이 없으면 false다
    isPrivate = lastPrivate;
  }

  // 방금 찾았거나 만든 사용자라 요약은 늘 있어야 한다. 없으면 예상하지 못한 상황이라 오류를 내고, 화면에는 500이 간다
  const user = await findUserSummary(userId);
  if (user === null) throw new Error(`입장 직후 사용자 ${userId}를 찾지 못함`);
  // 201은 "새로 만들었다", 200은 "성공"이라는 뜻의 상태 코드다
  res.status(isNew ? 201 : 200).json({
    userId: user.userId,
    steamId: user.steamId,
    nickname: user.nickname,
    profileUrl: user.profileUrl, // Steam 프로필 페이지 주소다. users.ts가 SteamID로 만든다
    // Steam 프로필 사진 주소다. users.ts가 DB의 profile_url(프로필 사진 주소 칸)에서 읽는다.
    // 쓸 수 없으면 null이다. 화면은 null이면 닉네임 첫 글자를 보여 준다
    avatarUrl: user.avatarUrl,
    isNew,
    synced,
    isPrivate,
    ownedCount: user.ownedCount,
    wishlistCount: user.wishlistCount,
    lastSyncedAt: user.lastSyncedAt,
  });
});

// SteamID로 사용자를 찾는다. 없으면 null이다.
// needsSync는 Steam에서 다시 불러와야 하면 true다. 닉네임이 비었거나, Steam에 마지막으로 물은 지 5분이 지났을 때다.
// - 닉네임이 빈 글자('')인 사용자는 아직 Steam에서 닉네임을 받지 못한 사람이다.
//   이때는 5분이 안 됐어도 다시 불러와 닉네임과 프로필 사진 주소를 채운다
// - 5분은 서버 메모리에 적어 둔 "Steam에 마지막으로 물은 시각"(steamSync.ts의 steamAskedAt)으로 잰다.
//   비공개 사용자나 Steam이 실패한 사용자도 5분 안에는 다시 묻지 않는다. 어떤 때 적는지는 steamSync.ts의 syncLibrary 설명에 있다
// - 그 시각이 없으면(서버를 막 켰거나, 기록이 500명을 넘어 이 사용자를 잊었을 때) DB의 마지막 불러온 시각으로 잰다.
//   한 번도 불러오지 못했으면 그 칸이 NULL, 곧 비어 있어서 다시 불러온다.
//   이 판단은 DB의 NOW()로 한다. 불러온 시각도 DB 시계로 적었으므로 같은 시계로 비교해야 어긋나지 않는다
// lastPrivate는 서버 메모리의 기록에서 지난번에 물었을 때 비공개였는지다. 기록이 없으면 false다
async function findUser(steamId: string) {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT user_id, nickname = '' AS no_nickname,
            (last_library_synced_at IS NULL
             OR last_library_synced_at < NOW() - INTERVAL ${SYNC_AFTER_MINUTES} MINUTE) AS db_stale
       FROM steam_user WHERE steam_id = ?`,
    [steamId],
  );
  if (rows.length === 0) return null;
  const userId = rows[0].user_id as number;
  const asked = steamAskedAt(userId);
  const stale = asked === undefined ? rows[0].db_stale === 1 : Date.now() - asked.at > SYNC_AFTER_MS;
  return { userId, needsSync: rows[0].no_nickname === 1 || stale, lastPrivate: asked?.isPrivate ?? false };
}

// 사용자를 찾고, 없으면 새로 만든다. isNew는 이번에 새로 만들었는지다.
// 닉네임은 steam_user 표에 꼭 있어야 하는 칸이라, 새로 만들기 전에 Steam에서 먼저 받아 INSERT 한 번에 같이 넣는다.
// 같은 응답의 프로필 사진 주소도 profile_url(프로필 사진 주소 칸)에 함께 넣는다. 쓸 수 없는 사진이면 빈 글자('')를 넣는다.
// 다음 경우에는 사용자를 만들지 않고 오류를 던진다. 이미 있는 사용자는 이 검사를 거치지 않고 지금처럼 입장한다.
// - 서버에 Steam API 키가 없다. 닉네임을 받을 수 없어서 404 STEAM_ID_NOT_FOUND다.
//   키가 없을 때 프로필 이름을 못 찾는 것과 같은 오류다
// - Steam이 그 SteamID의 사용자를 주지 않았다. Steam에 없는 SteamID라서 404 STEAM_ID_NOT_FOUND다
// - Steam이 대답하지 않거나, 닉네임이 빈 이상한 답을 줬다. getPlayerSummary가 502 STEAM_ERROR를 던진다
// { ...found, isNew: false }는 found의 칸을 그대로 펼쳐 넣고 isNew 칸을 더한 묶음이다
async function findOrCreateUser(
  steamId: string,
): Promise<{ userId: number; isNew: boolean; needsSync: boolean; lastPrivate: boolean }> {
  const found = await findUser(steamId);
  if (found) return { ...found, isNew: false };
  if (!hasSteamKey()) {
    // 화면에는 404만 가서 왜 안 되는지 알기 어려우므로 서버 창에 이유를 남긴다
    console.warn('STEAM_API_KEY가 없어서 새 사용자를 만들지 못함: 이미 DB에 있는 사용자만 입장할 수 있다');
    throw steamIdNotFound();
  }
  const profile = await getPlayerSummary(steamId);
  if (profile === null) throw steamIdNotFound();
  // try와 catch: try 안에서 오류가 나면 멈추지 않고 catch로 넘어가 처리한다
  try {
    const [r] = await db.query<ResultSetHeader>(
      'INSERT INTO steam_user (steam_id, nickname, profile_url) VALUES (?, ?, ?)',
      [steamId, profile.nickname, profile.avatarUrl],
    );
    // 사진을 쓸 수 없었으면 서버 창에 까닭을 한 줄 남긴다. insertId는 DB가 새로 매긴 사용자 번호다
    if (profile.avatarProblem !== null) {
      console.warn(`프로필 사진: 사용자 ${r.insertId} · profile_url을 빈 글자로 저장 (${profile.avatarProblem})`);
    }
    return { userId: r.insertId, isNew: true, needsSync: true, lastPrivate: false };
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
