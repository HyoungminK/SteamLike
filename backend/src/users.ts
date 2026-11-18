/**
 * 화면에서 내 정보를 열면 이 파일이 받는다. 명세는 docs/api.md ② 내 정보에 있다.
 *
 * 하는 일
 * 1. GET /users/{userId} 요청을 받는다.
 * 2. 닉네임, 프로필 주소, 프로필 사진 주소, 보유 게임 수, 위시리스트 수, 마지막으로 Steam에서 불러온 시각을 DB에서 읽어 돌려준다.
 *    프로필 사진 주소는 steam_user.profile_url(프로필 사진 주소 칸)에서 읽고, 프로필 주소는 SteamID로 만든다.
 * 3. DB에 저장된 값만 읽고, Steam에서 다시 불러오지는 않는다. 다시 불러오는 일은 입장하기와 새로고침이 한다.
 * 4. 없는 사용자면 404 USER_NOT_FOUND로 답한다.
 * 5. 사용자 번호를 받는 다른 API가 함께 쓰는 확인 함수를 둔다. 사용자 요약 읽기, 있는지 보기, 없으면 404 내기다.
 */
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import { parseUserId } from './shapes';

/** 내 정보 주소를 맡는 묶음(Router)이다. index.ts가 서버에 붙인다. */
export const usersRouter = Router();

/**
 * 없는 사용자일 때 낼 오류다. 없는 사용자에게 404로 답하는 API는 모두 이 USER_NOT_FOUND 하나를 쓴다.
 * ⑤ 할인 게임 목록, ⑥ 게임 상세, ⑧ 게임 검색은 userId가 없는 사용자여도 막지 않는다.
 * 부를 때마다 새 오류를 만든다.
 */
export const userNotFound = () =>
  new ApiError(404, 'USER_NOT_FOUND', '그런 사용자가 없습니다. /enter로 먼저 입장하세요.');

/**
 * 그 번호의 사용자가 있는지만 본다. 요약은 읽지 않는다.
 * ⑥ 게임 상세는 없는 사용자여도 오류로 막지 않고 match만 null로 주므로, 이 함수로 직접 본다.
 */
export async function userExists(userId: number): Promise<boolean> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT 1 FROM steam_user WHERE user_id = ?', [userId]);
  return rows.length > 0;
}

/** 없는 사용자면 404 USER_NOT_FOUND를 던진다. ③ 맞춤 추천, ④ 위시리스트, ⑨ 내 게임이 DB를 더 읽기 전에 쓴다. */
export async function requireUser(userId: number): Promise<void> {
  if (!(await userExists(userId))) throw userNotFound();
}

// Steam 프로필 페이지 주소의 앞부분이다. 프로필 페이지 주소는 이 뒤에 profiles/와 17자리 SteamID를 붙여 만든다.
// steam_user.profile_url 칸에 이것으로 시작하는 값이 있으면 예전 값이다. 예전 백엔드는 이 칸에 사진 대신 프로필 페이지 주소를 넣었다
const STEAM_COMMUNITY = 'https://steamcommunity.com/';

// DB의 profile_url(프로필 사진 주소 칸) 값을 화면에 줄 사진 주소로 바꾼다. 다음 경우에는 사진이 없다고 보고 null로 준다.
// - 빈 글자다. Steam이 쓸 수 있는 사진을 주지 않았을 때 빈 글자로 저장한다(steam.ts의 readAvatar)
// - 예전 값이다. https://steamcommunity.com/ 으로 시작하는 프로필 페이지 주소라 <img>에 넣어도 사진이 나오지 않는다.
//   다음에 Steam에서 다시 불러올 때 사진 주소로 바뀐다. 더미 데이터와 db/collect.mjs로 만든 사용자가 아직 이 값이다
function avatarFrom(profileUrlColumn: string): string | null {
  if (profileUrlColumn === '' || profileUrlColumn.startsWith(STEAM_COMMUNITY)) return null;
  return profileUrlColumn;
}

/**
 * 사용자 한 명의 요약을 DB에서 읽는다. 없는 사용자면 null을 돌려준다.
 * ② 내 정보, ① 입장하기, ①-1 새로고침이 같은 모양으로 답하려고 이 함수를 함께 쓴다.
 * 그래서 세 API가 늘 같은 avatarUrl과 profileUrl을 준다.
 * ⑦ 질문하기도 사용자가 있는지 이 함수로 본다.
 */
export async function findUserSummary(userId: number) {
  // ?에는 뒤의 [userId]가 들어간다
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
    // SteamID는 17자리라서 숫자로 바꾸면 자바스크립트가 끝자리를 정확히 담지 못한다. 그래서 늘 글자로 준다
    steamId: u.steam_id as string,
    // Steam 닉네임이다. 화면 위쪽 내 정보에 이름으로 보인다. 칸 이름은 DB 칸 이름과 같은 nickname이다.
    // 아직 Steam에서 닉네임을 받지 못한 사용자는 빈 글자라서 null로 준다.
    // a || null은 a가 빈 글자면 null을 쓴다는 뜻이다. 값이 없으면 null을 주는 것이 docs/api.md의 공통 약속이다
    nickname: (u.nickname as string) || null,
    // Steam 프로필 페이지 주소다. DB에서 읽지 않고 SteamID로 만든다. 그래서 늘 있다.
    // DB의 profile_url 칸은 이름과 달리 프로필 사진 주소를 담는 칸이라 여기에 쓰지 않는다
    profileUrl: `${STEAM_COMMUNITY}profiles/${u.steam_id}/`,
    // Steam 프로필 사진 주소다. DB의 profile_url(프로필 사진 주소 칸)에서 읽는다.
    // 입장과 새로고침의 불러오기가 Steam의 avatarfull로 갱신한다. 빈 글자나 예전 값이면 null이다(avatarFrom)
    avatarUrl: avatarFrom(u.profile_url as string),
    ownedCount: u.owned_count as number,
    wishlistCount: u.wishlist_count as number,
    // 한 번도 Steam에서 불러오지 못했으면 null이다. 프로필이 비공개였거나 서버에 Steam API 키가 없던 경우다
    lastSyncedAt: u.last_library_synced_at as Date | null,
  };
}

// req.params.userId에는 주소의 {userId} 자리 값이 들어 있다
usersRouter.get('/users/:userId', async (req, res) => {
  const userId = parseUserId(req.params.userId);
  const user = await findUserSummary(userId);
  if (user === null) throw userNotFound();
  res.json(user); // 상태 코드를 따로 정하지 않으면 200(성공)으로 답한다
});
