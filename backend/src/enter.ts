/**
 * 화면에서 SteamID나 Steam 프로필 주소를 넣고 입장 버튼을 누르면 이 파일이 받는다.
 * 명세는 docs/api.md ① 입장하기에 있다.
 *
 * 하는 일
 * 1. 입력을 17자리 SteamID로 바꾼다. 프로필 이름이면 Steam에 물어서 찾는다.
 * 2. 우리 DB에서 그 사용자를 찾는다. 처음 온 사람이면 Steam에서 닉네임과 프로필 주소를 먼저 받아 사용자 번호를 새로 만든다.
 *    서버에 Steam API 키가 없거나 Steam이 그 사용자를 주지 않으면 새로 만들지 않는다.
 * 3. 처음 왔거나, 마지막으로 불러온 지 5분이 지났거나, 닉네임이 비었으면 Steam에서 다시 불러온다.
 *    불러오기는 steamSync.ts의 syncLibrary가 한다. 화면의 새로고침(refresh.ts)도 같은 함수를 쓴다.
 * 4. 사용자 요약에 Steam 프로필 사진 주소(avatarUrl)를 더해 돌려준다. 처음 온 사람이면 201, 다시 온 사람이면 200으로 답한다.
 *    사진은 DB에 저장하지 않고 입장할 때마다 Steam에서 받는다. 한 번의 입장에서 GetPlayerSummaries는 많아야 한 번만 묻는다.
 *    못 받으면 입장은 그대로 성공하고 avatarUrl만 null이다.
 *
 * 아래 주석의 "명세서 1단계"부터 "3단계"까지는 docs/api.md ① 입장하기의 "서버가 하는 일" 순서다.
 * 4단계부터 6단계까지는 불러오기라서 steamSync.ts에 있다.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import { getAvatar, getPlayerSummary, hasSteamKey, parseSteamInput, resolveVanity, type Avatar } from './steam';
import { syncLibrary } from './steamSync';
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
  // 새로 만들 때는 Steam에서 닉네임과 프로필 주소를 먼저 받는다. 못 받으면 오류로 끝나고 사용자는 생기지 않는다.
  // { userId, isNew, needsSync } = ...는 돌려받은 묶음의 칸들을 같은 이름의 변수에 나눠 담는다는 뜻이다.
  // avatar는 처음 온 사람일 때만 있다. 새로 만들 때 받은 Steam 응답의 프로필 사진이다
  const { userId, isNew, needsSync, avatar: newUserAvatar } = await findOrCreateUser(steamId);

  // 명세서 3단계: Steam에서 다시 불러올지 정한다.
  // 처음 왔거나, 한 번도 불러오지 못했거나, 마지막으로 불러온 지 5분이 지났거나, 닉네임이 비어 있으면 다시 불러온다.
  // 서버에 Steam API 키가 없으면 건너뛴다. 이미 있는 사용자는 키 없이 더미 DB로 연습할 수 있게 하려는 것이다.
  // 불러오기는 steamSync.ts의 syncLibrary가 한다. 명세서 4단계부터 6단계까지가 그 안에 있다.
  // 세 번째 값 isNew는 처음 온 사람인지다. 처음 온 사람은 닉네임과 프로필 주소를 방금 넣었으므로 Steam에 다시 묻지 않는다
  let synced = false; // 이번에 Steam에서 새로 불러왔는지다
  let isPrivate = false; // Steam이 게임 목록을 주지 않았는지다
  let avatar: Avatar | undefined = newUserAvatar; // 이번 입장에서 이미 받은 프로필 사진이다. 아직 안 받았으면 undefined다
  if (hasSteamKey() && needsSync) {
    // 돌려받은 칸들을 위에서 만든 변수에 나눠 담는다. 이미 있는 변수에 담을 때는 문법상 전체를 괄호로 감싼다.
    // 다시 온 사람의 불러오기는 닉네임을 받으면서 사진도 함께 받아 오므로, 그 사진을 쓴다
    const result = await syncLibrary(userId, steamId, isNew);
    ({ synced, isPrivate } = result);
    avatar ??= result.avatar; // ??=는 왼쪽이 비었을(undefined) 때만 오른쪽 값을 넣는다는 뜻이다
  }

  // 사용자 요약과 사진 주소를 함께 구한다. 둘은 서로 기다릴 필요가 없다.
  // 방금 찾았거나 만든 사용자라 요약은 늘 있어야 한다. 없으면 예상하지 못한 상황이라 오류를 내고, 화면에는 500이 간다
  const [user, avatarUrl] = await Promise.all([findUserSummary(userId), avatarUrlFor(userId, steamId, avatar)]);
  if (user === null) throw new Error(`입장 직후 사용자 ${userId}를 찾지 못함`);
  // 201은 "새로 만들었다", 200은 "성공"이라는 뜻의 상태 코드다
  res.status(isNew ? 201 : 200).json({
    userId: user.userId,
    steamId: user.steamId,
    nickname: user.nickname,
    profileUrl: user.profileUrl,
    avatarUrl, // Steam 프로필 사진 주소다. 못 받았으면 null이다. 화면은 null이면 닉네임 첫 글자를 보여 준다
    isNew,
    synced,
    isPrivate,
    ownedCount: user.ownedCount,
    wishlistCount: user.wishlistCount,
    lastSyncedAt: user.lastSyncedAt,
  });
});

// 입장 응답에 넣을 프로필 사진 주소를 정한다.
// 이번 입장에서 이미 받은 사진(새로 만들 때나 불러오기 때)이 있으면 그것을 쓰고, 없으면 Steam에 한 번 묻는다(getAvatar).
// 다시 온 사람이 5분 안에 다시 입장해서 불러오기를 건너뛴 경우가 여기서 묻는 경우다.
// 사진은 없어도 입장할 수 있으므로 오류를 던지지 않는다. 못 받으면 null을 주고 서버 창에 경고 한 줄을 남긴다.
// 경고에는 사용자 번호와 까닭만 적고, SteamID나 닉네임은 적지 않는다
async function avatarUrlFor(userId: number, steamId: string, got: Avatar | undefined): Promise<string | null> {
  const avatar = got ?? (await getAvatar(steamId));
  if (avatar.url === null) console.warn(`입장 프로필 사진: 사용자 ${userId} · avatarUrl을 null로 줌 (${avatar.why})`);
  return avatar.url;
}

// SteamID로 사용자를 찾는다. 없으면 null이다.
// needs_sync는 Steam에서 다시 불러와야 하면 1이다. 한 번도 불러오지 못했거나, 5분이 지났거나, 닉네임이 비었을 때다.
// 한 번도 불러오지 못했으면 불러온 시각 칸이 NULL, 곧 비어 있다.
// 닉네임이 빈 글자('')인 사용자는 아직 Steam에서 닉네임을 받지 못한 사람이다.
// 이때는 5분이 안 됐어도 다시 불러와 닉네임과 프로필 주소를 채운다.
// 5분 판단은 DB의 NOW()로 한다. 불러온 시각도 DB 시계로 적었으므로 같은 시계로 비교해야 어긋나지 않는다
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
// 새로 만들었으면 같은 Steam 응답의 프로필 사진(avatar)도 돌려준다. 입장 응답에 넣으려고 Steam에 다시 묻지 않게 하려는 것이다
// { ...found, isNew: false }는 found의 칸을 그대로 펼쳐 넣고 isNew 칸을 더한 묶음이다
async function findOrCreateUser(steamId: string): Promise<{ userId: number; isNew: boolean; needsSync: boolean; avatar?: Avatar }> {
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
      [steamId, profile.nickname, profile.profileUrl],
    );
    // insertId는 DB가 새로 매긴 사용자 번호다
    return { userId: r.insertId, isNew: true, needsSync: true, avatar: profile.avatar };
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
