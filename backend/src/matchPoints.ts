/**
 * 화면에서 "내 게임" 탭을 열면 게임마다 매칭 점수가 붙고, 맞춤 추천 화면 왼쪽 사이드바와 내 게임 탭에는 내 취향 태그가 나온다.
 * 그 점수를 이 파일이 구하고, 점수와 취향 태그를 사용자마다 기억해 둔다.
 *
 * 하는 일
 * 1. 보유 게임의 매칭 점수를 ⑥ 게임 상세와 같은 함수(recommendSql.ts의 runMatchQuery)로 하나씩 구한다.
 *    그래서 같은 게임이면 게임 상세의 match.matchPoint와 같은 점수가 나온다.
 * 2. 한 번에 넷씩 동시에 구한다. 추천 SQL은 게임 하나에 십몇 ms가 걸려서, 하나씩 구하면 보유 게임이 많을 때 느리다.
 * 3. 구한 점수와 취향 태그(계산은 library.ts의 취향 SQL)를 사용자마다 기억해 두고 다음 요청에 다시 쓴다.
 *    쪽을 넘기거나 정렬을 바꾸거나, 사이드바와 내 게임 탭이 연달아 부를 때마다 다시 구하지 않게 하려는 것이다.
 * 4. 점수나 취향이 달라질 수 있는 일이 생기면 기억을 지운다. 점수와 취향은 늘 함께 지운다.
 *    - 그 사용자의 보유 게임 목록이나 플레이 시간(총, 2주)이 바뀜: 입장과 새로고침의 불러오기(steamSync.ts)가 저장한 뒤.
 *      그 사용자만 지운다. 바뀐 게 없으면 지우지 않는다
 *    - 어느 게임이든 태그, 개발사·배급사, 평점, 종류가 바뀜: 게임 정보 받기(itad.ts)가 저장한 뒤. 모두 지운다.
 *      ⑥ 게임 상세가 게임 하나를 새로 받으면 바로 지우고, 게임 정보 대기열(infoQueue.ts)은 한 차례가 끝날 때 한 번 지운다.
 *      태그 희소도는 모든 게임의 태그로 계산하므로 다른 사람의 점수와 취향도 달라질 수 있어서 모두 지운다.
 *      바뀐 게 없으면 지우지 않는다
 *    - 추천 SQL 파일(db/03_recommend.sql)의 수정 시각이 바뀜: 점수나 취향을 꺼내기 전마다 수정 시각을 보고(inTurn),
 *      바뀌었으면 recommendSql.ts가 알려 주어 모두 지운다. 그래서 SQL 파일을 고치면 서버를 다시 켜지 않아도 바로 반영된다
 *    - 할인이 바뀌는 것(할인 갱신)은 지우지 않는다. 매칭 점수와 취향에는 할인이 들어가지 않기 때문이다
 * 5. 서버 밖에서 DB를 바꾼 경우(db/collect.mjs나 직접 SQL로 데이터를 다시 넣는 등)는 서버가 알 수 없다.
 *    그래서 기억한 지 10분이 지나면 다시 구한다. 바로 반영하려면 서버를 다시 켠다.
 */
import { checkRecommendSqlFile, isDbError, onRecommendSqlChange, runMatchQuery } from './recommendSql';
import { reportError } from './serverLog';

// 한 번에 동시에 구하는 게임 수다. DB 연결 묶음은 연결이 10개라서, 다른 요청이 쓸 연결을 남겨 두려고 넷으로 둔다.
// 실제 DB에서 보유 게임 148개를 하나씩 구하면 약 2초, 넷씩 구하면 약 0.6초였다
const PARALLEL = 4;
// 기억한 점수와 취향을 쓰는 시간이다. 10분(600,000밀리초)이다. 서버가 모르는 DB 변화가 이보다 오래 남지 않게 한다
const REMEMBER_MS = 10 * 60_000;
// 기억해 둘 사용자 수의 한도다. 넘으면 가장 오래 쓰지 않은 사용자부터 잊는다. 서버 메모리가 끝없이 커지지 않게 하려는 것이다.
// 점수와 취향은 한 사용자 칸에 함께 들어 있어서 같은 한도를 쓴다
const REMEMBER_MAX = 500;

/**
 * 사용자 한 명에 대해 기억한 것이다.
 * - at: 처음 기억한 시각이다. 10분이 지나면 점수와 취향을 함께 버린다
 * - points: Steam 앱 번호별 매칭 점수다. 점수를 알 수 없는 게임은 null로 기억한다
 * - taste: 내 취향 태그 이름 1~5위다. 아직 구하지 않았으면 null이다. 플레이 기록이 없어 빈 목록([])인 것도 기억한다
 */
type Saved = { at: number; points: Map<number, number | null>; taste: string[] | null };

// 사용자 번호마다 기억한 것이다. 위 4번의 때에 지우고, 10분이 지나면 쓰지 않는다.
// Map은 넣은 순서를 기억해서, 맨 앞이 가장 오래 쓰지 않은 사용자다
const remembered = new Map<number, Saved>();

// 지운 횟수다. 모두 지우면 everyone이, 한 사람만 지우면 그 사람의 수가 1씩 는다.
// 계산을 시작할 때 이 수를 적어 두었다가 끝날 때 달라졌으면, 계산하는 사이에 점수가 바뀌었을 수 있어서 기억하지 않는다.
// perUser에는 지금 계산 중이거나 계산을 기다리는 사용자(running에 있는 사용자)만 둔다.
// 계산 중이 아닌 사용자는 끝날 때 비교할 계산이 없어서 셀 필요가 없고, 계산이 끝나면 그 사용자의 수를 지운다.
// 그래서 perUser는 동시에 계산 중인 사용자 수보다 커지지 않는다.
// 계산 중인 사용자의 수는 지우지 않으므로, 지웠다가 0부터 다시 세어 우연히 시작 때와 같은 수가 되는 일은 없다
let everyone = 0;
const perUser = new Map<number, number>();
const stampOf = (userId: number) => `${everyone}:${perUser.get(userId) ?? 0}`;
// 사용자마다 지금 하고 있는 계산이다. 같은 사람의 점수 계산과 취향 계산은 하나씩 차례로 해서, 같은 것을 두 번 구하지 않게 한다.
// 예를 들어 사이드바와 내 게임 탭이 거의 동시에 부르면, 늦은 쪽은 앞 계산이 끝난 뒤 기억에서 꺼내 쓴다
const running = new Map<number, Promise<unknown>>();

/** 이 사용자의 기억한 점수와 취향을 지운다. 불러오기(steamSync.ts)가 보유 게임이나 플레이 시간을 바꾼 뒤에 부른다. */
export function forgetMatchPoints(userId: number): void {
  remembered.delete(userId);
  if (running.has(userId)) perUser.set(userId, (perUser.get(userId) ?? 0) + 1);
}

/**
 * 모든 사용자의 기억한 점수와 취향을 지운다.
 * 게임 정보 받기(itad.ts, infoQueue.ts)가 점수에 쓰이는 게임 정보를 바꾼 뒤와, 추천 SQL 파일이 바뀌었을 때 부른다.
 */
export function forgetAllMatchPoints(): void {
  remembered.clear();
  perUser.clear();
  everyone++;
}

// 추천 SQL 파일(db/03_recommend.sql)을 고쳐 수정 시각이 바뀌면 recommendSql.ts가 이 함수를 불러 준다
onRecommendSqlChange(forgetAllMatchPoints);

// 같은 사용자의 계산을 차례로 줄 세운다. 앞 계산이 끝나야 work를 시작한다.
// 앞 계산이 실패했어도 이번 계산은 따로 한다. 그래서 앞 계산의 오류는 여기서 무시한다.
// work를 시작하기 전에 추천 SQL 파일의 수정 시각을 본다(checkRecommendSqlFile). 바뀌었으면 기억이 모두 지워진 뒤에 work가 기억을 꺼낸다.
// 기억만으로 답할 때는 추천 SQL을 실행하지 않아서, 이렇게 따로 보지 않으면 파일을 고쳐도 옛 점수를 계속 주기 때문이다
function inTurn<T>(userId: number, work: () => Promise<T>): Promise<T> {
  const before = running.get(userId);
  const job = (before ? before.catch(() => undefined) : Promise.resolve()).then(checkRecommendSqlFile).then(work);
  running.set(userId, job);
  // 끝나면 성공이든 실패든 진행 중 목록에서 뺀다. 그사이 뒤 계산이 들어왔으면 그것은 남긴다.
  // 마지막 계산이 끝났으면 이 사용자의 지운 횟수(perUser)도 더는 비교할 일이 없어서 지운다
  return job.finally(() => {
    if (running.get(userId) === job) {
      running.delete(userId);
      perUser.delete(userId);
    }
  });
}

// 10분이 안 된 기억을 꺼낸다. 없거나 10분이 지났으면 undefined다
function freshSaved(userId: number, now: number): Saved | undefined {
  const saved = remembered.get(userId);
  return saved && now - saved.at < REMEMBER_MS ? saved : undefined;
}

/**
 * 이 사용자의 게임들의 매칭 점수를 돌려준다. 결과는 Steam 앱 번호마다 점수를 담은 Map이고, 모르면 null이다.
 * 기억해 둔 점수는 그대로 쓰고, 없는 게임만 새로 구한다.
 * 사용자가 있는지는 부르는 쪽이 먼저 본다.
 */
export function matchPointsOf(userId: number, appIds: number[]): Promise<Map<number, number | null>> {
  return inTurn(userId, () => fill(userId, appIds));
}

/**
 * 이 사용자의 내 취향 태그 이름 1~5위를 돌려준다. ⑨ 내 게임(library.ts)이 쓴다.
 * 기억해 둔 것이 있으면 그대로 쓰고, 없으면 compute(library.ts의 취향 SQL)로 한 번 구해 기억한다.
 * 점수 계산과 같은 줄(inTurn)에 서므로, 사이드바와 내 게임 탭이 연달아 불러도 취향 SQL은 한 번만 돈다.
 * 기억은 점수와 같은 칸에 두어서, 점수와 같은 때 지우고 같은 한도와 10분을 쓴다.
 */
export function tasteTagsRemembered(userId: number, compute: () => Promise<string[]>): Promise<string[]> {
  return inTurn(userId, async () => {
    const saved = freshSaved(userId, Date.now());
    if (saved && saved.taste !== null) {
      remember(userId, saved); // 쓴 사용자를 맨 뒤(가장 최근)로 보낸다
      return saved.taste;
    }
    const stamp = stampOf(userId);
    const taste = await compute();
    // 계산하는 사이에 기억을 지웠으면(보유 게임이나 태그가 바뀜) 이번 결과는 이번 응답에만 쓰고 기억하지 않는다
    if (stamp === stampOf(userId)) {
      const now = Date.now();
      const entry = freshSaved(userId, now) ?? { at: now, points: new Map<number, number | null>(), taste: null };
      entry.taste = taste;
      remember(userId, entry);
    }
    return taste;
  });
}

// 기억에서 꺼내고, 없는 게임은 넷씩 구해서 기억에 더한다
async function fill(userId: number, appIds: number[]): Promise<Map<number, number | null>> {
  const now = Date.now();
  const saved = freshSaved(userId, now); // 10분이 지난 기억은 쓰지 않는다
  const known = saved?.points ?? new Map<number, number | null>();
  const missing = [...new Set(appIds)].filter((a) => !known.has(a));

  const fresh = new Map<number, number | null>();
  if (missing.length > 0) {
    const stamp = stampOf(userId);
    const t0 = Date.now();
    const failed = new Map<number, number>(); // DB 오류 번호마다 점수를 못 구한 게임 수다
    const failedApps = new Set<number>(); // DB 오류로 점수를 못 구한 게임이다
    // 일꾼 넷이 남은 게임을 하나씩 가져가 구한다. next는 다음에 구할 게임의 자리다
    let next = 0;
    const worker = async () => {
      while (next < missing.length) {
        const appId = missing[next++];
        fresh.set(appId, await pointOf(userId, appId, (errno) => {
          failed.set(errno, (failed.get(errno) ?? 0) + 1);
          failedApps.add(appId);
        }));
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, missing.length) }, worker));
    // 계산하는 사이에 기억을 지웠으면(보유 게임이나 태그가 바뀜) 이번 결과는 이번 응답에만 쓰고 기억하지 않는다.
    // DB 오류로 점수를 못 구한 게임도 기억하지 않는다. 잠깐 생긴 오류(시간 초과, 서버가 바쁨 등)가
    // 10분 동안 null로 남지 않게, 다음 요청에서 다시 구한다
    if (stamp === stampOf(userId)) {
      const entry = saved ?? { at: now, points: new Map<number, number | null>(), taste: null };
      for (const [a, p] of fresh) if (!failedApps.has(a)) entry.points.set(a, p);
      remember(userId, entry);
    }
    const failedCount = [...failed.values()].reduce((a, b) => a + b, 0);
    const byErrno = [...failed].map(([errno, n]) => `오류 ${errno} ${n}개`).join(', ');
    console.log(`내 게임 매칭 점수: 사용자 ${userId} · 게임 ${missing.length}개 계산 · ${Date.now() - t0}ms`
      + (failedCount > 0 ? ` · 추천 SQL이 DB 오류를 내서 점수 없음 ${failedCount}개 (${byErrno})` : ''));
  } else if (saved) {
    remember(userId, saved); // 쓴 사용자를 맨 뒤(가장 최근)로 보낸다
  }
  return new Map(appIds.map((a) => [a, fresh.has(a) ? fresh.get(a)! : (known.get(a) ?? null)]));
}

// 게임 하나의 매칭 점수다. 취향을 모르면 runMatchQuery가 null을 준다.
// 추천 SQL이 이 게임에서 DB 오류를 내면 그 게임만 점수 없이(null) 주고, 오류 번호는 onDbError로 알려 위의 한 줄에 모은다.
// 서버 창에는 원인과 해결을 안내 블록으로도 찍는다. 같은 오류가 1분 안에 또 나면 블록은 다시 찍지 않는다(serverLog.ts).
// 예를 들어 평점이 50% 미만인 게임은 보정 평점을 구하다 오류 1690(값이 범위를 넘음)이 난다.
// ⑥ 게임 상세와 같은 규칙이다. 게임 하나 때문에 목록 전체가 500이 되지 않게 하려는 것이다.
// SQL 파일에 변수나 칸이 없는 것처럼 설정이 잘못된 오류는 번호가 없어서 그대로 올라가 500이 된다(recommendSql.ts의 isDbError)
async function pointOf(userId: number, appId: number, onDbError: (errno: number) => void): Promise<number | null> {
  try {
    const r = await runMatchQuery(userId, appId);
    return r === null ? null : (r.match_point as number);
  } catch (e) {
    if (!isDbError(e)) throw e;
    reportError(e, `내 게임 매칭 점수: 사용자 ${userId} · 게임 ${appId}`, '이 게임만 점수 없이 답함');
    onDbError(e.errno);
    return null;
  }
}

// 사용자의 기억을 넣는다. 한도를 넘으면 가장 오래 쓰지 않은 사용자부터 잊는다
function remember(userId: number, entry: Saved): void {
  remembered.delete(userId); // 다시 넣어서 맨 뒤(가장 최근)로 보낸다
  remembered.set(userId, entry);
  while (remembered.size > REMEMBER_MAX) remembered.delete(remembered.keys().next().value!);
}
