/**
 * 화면에서 새로고침 버튼을 누르거나, "Steam에서 찜하기"로 연 Steam 상점 탭에서 우리 탭으로 돌아오면 이 파일이 받는다.
 * 명세는 docs/api.md ①-1 새로고침에 있다.
 *
 * 하는 일
 * 1. POST /users/{userId}/refresh 요청을 받는다. 없는 사용자면 404 USER_NOT_FOUND로 답한다.
 * 2. ① 입장하기와 같은 불러오기(enter.ts의 syncLibrary)로 Steam에서 닉네임과 프로필 주소, 보유 게임과 위시리스트를
 *    다시 받는다.
 *    ① 입장하기와 달리 5분 규칙이 없어서, 방금 불러왔어도 다시 받는다.
 * 3. 같은 사용자의 불러오기가 이미 진행 중이면(입장 포함) Steam에 또 묻지 않고 그 결과를 함께 기다린다.
 * 4. 그렇지 않은데 같은 사용자가 10초 안에 다시 불렀으면 Steam에 묻지 않고 지금 정보를 돌려준다.
 * 5. ② 내 정보와 같은 모양에 refreshed와 isPrivate를 더해 답한다. 10초 규칙에 걸리면 retryAfterSeconds도 더한다.
 *
 * 보유 게임과 위시리스트를 늘 함께 받는다. 찜한 게임을 사면 Steam이 위시리스트에서 빼는데,
 * 위시리스트만 다시 받으면 보유 게임에는 아직 없어서 그 게임이 우리 화면에서 사라지기 때문이다.
 */
import { Router } from 'express';
import { isSyncing, syncLibrary } from './enter';
import { ApiError } from './errors';
import { parseUserId } from './shapes';
import { hasSteamKey } from './steam';
import { findUserSummary } from './users';

/**
 * 새로고침 주소를 맡는 묶음이다.
 * Router는 주소별 담당을 모아 두는 묶음이다. index.ts가 이 묶음을 서버에 붙인다.
 */
export const refreshRouter = Router();

// 같은 사용자가 이 시간 안에 다시 부르면 Steam에 묻지 않는다. 10초(10,000밀리초)다.
// 탭을 오가며 몇 초 사이에 여러 번 돌아오거나 새로고침 버튼을 연달아 눌러도, Steam에 요청이 쌓이지 않게 하려는 것이다
const COOLDOWN_MS = 10_000;

// 사용자 번호마다 마지막으로 새로고침을 받아들인 시각이다. Date.now()가 주는 밀리초 값이다.
// DB가 아니라 서버 메모리에 둔다. 그래서 서버를 다시 켜면 비워진다.
// ① 입장하기의 불러오기는 여기에 적지 않는다. 입장하자마자 Steam에서 찜하고 돌아와도 바로 반영되게 하려는 것이다.
// Map은 열쇠로 값을 바로 찾는 상자다
const lastRefreshAt = new Map<number, number>();

// async (req, res) => { ... }는 이 주소로 요청이 올 때마다 실행할 함수다. =>의 왼쪽이 받는 값이다.
// req는 화면이 보낸 요청, res는 돌려줄 응답이다. req.params.userId에는 주소의 {userId} 자리 값이 들어 있다.
// async와 await: Steam이나 DB의 답처럼 시간이 걸리는 일을 기다렸다가 다음 줄로 넘어가게 한다
refreshRouter.post('/users/:userId/refresh', async (req, res) => {
  // 사용자 번호 검사와 없는 사용자는 ② 내 정보와 같은 오류로 답한다.
  // 400은 요청이 잘못됐다는 뜻이고, 404는 찾는 것이 없다는 뜻이다. throw로 던지면 errors.ts가 오류 응답을 만든다
  const userId = parseUserId(req.params.userId);
  const before = await findUserSummary(userId);
  if (before === null) {
    throw new ApiError(404, 'USER_NOT_FOUND', '그런 사용자가 없습니다. /enter로 먼저 입장하세요.');
  }

  // 서버에 Steam API 키가 없으면 Steam에 묻지 않고 지금 정보를 그대로 돌려준다. ① 입장하기와 같은 태도다.
  // 키 없이 더미 DB로 화면을 만들 때도 새로고침 버튼이 오류 없이 돌게 하려는 것이다.
  // ...before는 before 묶음의 칸을 그대로 펼쳐 넣는다는 뜻이다. 그래서 ② 내 정보와 같은 칸이 앞에 온다
  if (!hasSteamKey()) {
    res.json({ ...before, refreshed: false, isPrivate: false });
    return;
  }

  // 진행 중인지를 10초 규칙보다 먼저 본다. 이미 불러오는 중이면 10초 규칙을 보지 않고,
  // 아래 syncLibrary에서 그 결과를 함께 기다린다. Steam에는 묻지 않는다.
  // 예를 들어 우리 사이트를 두 탭에 열어 둔 채 Steam 탭에서 돌아오면 두 탭이 거의 동시에 부른다.
  // 이때 둘째 탭이 "10초 뒤에 다시"를 받지 않고, 첫째 탭이 시작한 불러오기의 새 결과를 같이 받게 한다
  const now = Date.now();
  const last = lastRefreshAt.get(userId);
  if (!isSyncing(userId) && last !== undefined && now - last < COOLDOWN_MS) {
    // 10초 규칙: Steam에 묻지 않는다. 몇 초 뒤에 다시 부르면 되는지 올림해서 알려 준다 (1~10초)
    res.json({
      ...before,
      refreshed: false,
      isPrivate: false,
      retryAfterSeconds: Math.ceil((last + COOLDOWN_MS - now) / 1000),
    });
    return;
  }
  // 받아들인 새로고침은 Steam이 실패해도 10초를 센다.
  // Steam이 잠깐 안 될 때 사용자가 새로고침 버튼을 연달아 눌러도 요청이 몰리지 않게 하려는 것이다
  forgetOld(now);
  lastRefreshAt.set(userId, now);

  // 불러오기는 ① 입장하기와 같은 함수다. 비공개면 아무것도 지우지 않고 isPrivate가 true로 온다.
  // Steam이 실패하면 syncLibrary가 502 STEAM_ERROR를 던지고, DB는 그대로다.
  // { synced, isPrivate } = ...는 돌려받은 묶음의 두 칸을 같은 이름의 변수 두 개에 나눠 담는다는 뜻이다
  const { synced, isPrivate } = await syncLibrary(userId, before.steamId);

  // 바뀐 개수와 불러온 시각을 다시 읽어서 답한다.
  // 방금 있던 사용자라 늘 있어야 한다. 없으면 예상하지 못한 상황이라 오류를 내고, 화면에는 500이 간다
  const after = await findUserSummary(userId);
  if (after === null) throw new Error(`새로고침 직후 사용자 ${userId}를 찾지 못함`);
  res.json({ ...after, refreshed: synced, isPrivate }); // 상태 코드를 따로 정하지 않으면 200(성공)으로 답한다
});

// 10초가 지난 기록을 지운다. 새로고침한 사람이 많아져도 Map이 끝없이 커지지 않게 하려는 것이다.
// 10초가 지난 기록은 규칙에 걸리지 않으므로 지워도 결과는 같다
function forgetOld(now: number): void {
  for (const [id, at] of lastRefreshAt) {
    if (now - at >= COOLDOWN_MS) lastRefreshAt.delete(id);
  }
}
