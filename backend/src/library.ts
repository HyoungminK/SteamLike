/**
 * 화면에서 "내 게임" 탭을 열거나, 맞춤 추천 화면 왼쪽의 "내 취향" 사이드바를 그릴 때 이 파일이 받는다.
 * 명세는 docs/api.md ⑨ 내 게임에 있다.
 *
 * 하는 일
 * 1. GET /users/{userId}/library 요청의 정렬 기준(sort)과 쪽(page)을 검사한다.
 * 2. 그 사용자의 보유 게임을 정한 순서로 한 쪽(20개)만큼 읽는다. 마지막 쪽을 넘으면 1쪽부터 다시 준다.
 *    순서는 많이 한 순(PLAYTIME), 최근 플레이 순(RECENT), 최근 2주 많이 한 순(RECENT_PLAYTIME), 매칭 높은 순(MATCH)이다.
 *    "내 취향" 사이드바의 "요즘 하는 게임"은 RECENT_PLAYTIME을 쓴다.
 * 3. 게임마다 매칭 점수(matchPoint)를 붙인다. ⑥ 게임 상세와 같은 계산이고, matchPoints.ts가 구해서 기억해 둔다.
 *    매칭 높은 순(MATCH)은 모든 보유 게임의 점수를 구한 뒤 줄 세우고, 다른 정렬은 이번 쪽의 게임만 구한다.
 *    게임마다 한국어 상점 정보(titleKr, supportsKr, mature)도 붙인다.
 * 4. 플레이 기록으로 내 취향 태그 1~5위를 계산한다. 맞춤 추천(db/03_recommend.sql)의 취향 계산과 같은 규칙이다.
 *    계산한 취향은 matchPoints.ts가 점수와 함께 사용자마다 기억한다. 사이드바와 내 게임 탭이 연달아 불러도 한 번만 계산한다.
 * 5. 명세서의 응답 모양으로 옮겨 돌려준다.
 */
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import { matchPointsOf, tasteTagsRemembered } from './matchPoints';
import { KR_COLUMNS, parsePageNumber, parseUserId, toKrFields } from './shapes';
import { requireUser } from './users';

/** 내 게임 주소를 맡는 묶음(Router)이다. index.ts가 서버에 붙인다. */
export const libraryRouter = Router();

// 한 쪽에 보여 줄 게임 수다. 맞춤 추천과 같다
const PAGE_SIZE = 20;

// 정렬 이름마다 DB에 줄 정렬 순서다. 어느 정렬이든 마지막 기준은 Steam 앱 번호 순이다.
// 그래야 다른 기준이 모두 같은 게임끼리도 늘 같은 순서가 나와서, 쪽을 넘겨도 겹치거나 빠지지 않는다.
// - PLAYTIME: 지금까지 플레이한 시간이 많은 순이다
// - RECENT: 마지막으로 플레이한 시각이 최근인 순이다. 시각을 모르는 게임(NULL)은 시각을 아는 게임 뒤에 둔다.
//   IS NULL ASC는 "비어 있지 않은 것 먼저"라는 뜻이다. 시각이 같거나 둘 다 모르는 게임끼리는
//   최근 2주 플레이 시간이 많은 순, 그다음 총 플레이 시간이 많은 순, 마지막으로 Steam 앱 번호 순이다.
//   Steam은 이 시각(rtime_last_played)을 .env의 STEAM_API_KEY를 발급받은 계정에만 준다.
//   다른 사용자는 프로필이 공개여도 이 값이 빠져서, 실제 사용자 대부분은 모든 게임의 시각이 NULL이다.
//   그때 Steam 앱 번호 순으로만 두면 "최근 순"이 뜻 없는 순서가 되므로, 플레이 시간으로 줄 세운다
// - RECENT_PLAYTIME: 최근 2주 동안 플레이한 시간이 많은 순이다. 맞춤 추천 화면의 "내 취향" 사이드바가
//   "요즘 하는 게임"을 보여 줄 때 쓴다. 2주 시간이 같으면, 특히 요즘 안 해서 모두 0분이면,
//   마지막으로 플레이한 시각이 최근인 순(모르면 뒤)으로 두고, 그래도 같으면 총 플레이 시간이 많은 순,
//   마지막으로 Steam 앱 번호 순이다. 그래서 시각을 모르는 사용자는 2주 시간, 총 플레이 시간 순이 된다.
//   2주 시간은 Steam에서 마지막으로 불러온 때의 값이다. 불러온 뒤에 한 게임은 다음 불러오기 때 반영된다
// - MATCH: 매칭 점수가 높은 순이다. 점수는 DB 칸이 아니라서 DB에서는 PLAYTIME과 같은 순서로 모두 읽고,
//   아래 sortByMatch가 점수 순으로 다시 줄 세운다. 그래서 점수가 같으면 많이 한 순, 그다음 Steam 앱 번호 순이다
const ORDER_BY = {
  PLAYTIME: 'o.playtime_minutes DESC, o.steam_app_id ASC',
  RECENT: 'o.last_played_at IS NULL ASC, o.last_played_at DESC, o.playtime_2weeks_minutes DESC, o.playtime_minutes DESC, o.steam_app_id ASC',
  RECENT_PLAYTIME: 'o.playtime_2weeks_minutes DESC, o.last_played_at IS NULL ASC, o.last_played_at DESC, o.playtime_minutes DESC, o.steam_app_id ASC',
  MATCH: 'o.playtime_minutes DESC, o.steam_app_id ASC',
} as const;
type Sort = keyof typeof ORDER_BY;

// 매칭 점수가 높은 순으로 다시 줄 세운다. 점수는 0~100이라, 점수가 없는(null) 게임은 -1로 보아 맨 뒤로 보낸다.
// 자바스크립트의 sort는 값이 같은 것끼리 원래 순서를 지키므로, 점수가 같으면 DB에서 읽은 순서가 그대로 남는다
function sortByMatch(rows: RowDataPacket[], points: Map<number, number | null>): RowDataPacket[] {
  const score = (r: RowDataPacket) => points.get(r.steam_app_id) ?? -1;
  return [...rows].sort((a, b) => score(b) - score(a));
}

/**
 * 내 취향 태그 1~5위를 계산하는 SQL이다. ?에는 사용자 번호가 들어간다.
 *
 * db/03_recommend.sql의 취향 계산(mine, rarity, tag_rank, taste)과 같은 규칙이다.
 * 그쪽을 바꾸면 여기도 같이 바꿔야 한다. db/05_tests.sql의 t_run_rec 안에 있는 같은 쿼리도 마찬가지다.
 * 맞춤 추천은 이 계산 결과를 화면에 따로 주지 않아서, 사이드바와 내 게임 탭이 쓸 수 있게 여기에 따로 둔다.
 *
 * 계산 순서
 * 1. mine: 플레이 기록이 있는 내 게임마다 무게를 매긴다. 총 플레이 시간과 최근 2주 플레이 시간을 로그로 완만하게 더한다
 * 2. rarity: 태그마다 희소도를 매긴다. 많은 게임에 붙은 흔한 태그일수록 작다
 * 3. tag_rank: 태그 점수 = (그 태그가 붙은 내 게임 무게의 합) × 희소도. 점수가 같으면 태그 번호 순이다
 * 4. taste: 점수 순 1~5위만 남긴다
 *
 * mine의 "playtime_minutes > 0"(플레이 기록이 있는 게임만)은 db/05_tests.sql의 같은 쿼리에 있는 조건이다.
 * db/03_recommend.sql의 mine에는 이 조건이 없다. 조건이 없으면 플레이 기록이 없는 사용자도
 * 점수 0인 태그 5개가 취향으로 나온다. 여기서는 플레이 기록이 없으면 빈 목록이 되도록 조건을 둔다.
 * 점수가 0보다 큰 태그가 5개 이상인 사용자는 어느 쪽으로 계산해도 결과가 같다
 */
const TASTE_SQL = `
WITH
mine AS (
  SELECT steam_app_id,
         LN(1 + playtime_minutes / 60) + LN(1 + playtime_2weeks_minutes / 60) AS w
  FROM owned_game
  WHERE user_id = ? AND playtime_minutes > 0
),
rarity AS (
  SELECT tag_id, LN((SELECT COUNT(DISTINCT steam_app_id) FROM game_tag) / COUNT(*)) AS r
  FROM game_tag
  GROUP BY tag_id
),
tag_rank AS (
  SELECT gt.tag_id, SUM(m.w) * MAX(r.r) AS s,
         ROW_NUMBER() OVER (ORDER BY SUM(m.w) * MAX(r.r) DESC, gt.tag_id) AS rk
  FROM mine m
  JOIN game_tag gt ON gt.steam_app_id = m.steam_app_id
  JOIN rarity r    ON r.tag_id = gt.tag_id
  GROUP BY gt.tag_id
),
taste AS (SELECT tag_id, s, rk FROM tag_rank WHERE rk <= 5)
SELECT tg.tag_name
  FROM taste t
  JOIN tag tg ON tg.tag_id = t.tag_id
 ORDER BY t.rk`;

/**
 * 내 취향 태그 이름 1~5위를 순서대로 돌려준다. 플레이 기록이 없으면 빈 목록이다.
 * 플레이 기록은 있어도 그 게임들의 태그를 아직 받지 못했으면(게임 정보 대기열이 채우는 중) 빈 목록일 수 있다.
 * 기억은 matchPoints.ts의 tasteTagsRemembered가 맡는다. 매칭 점수 기억과 같이 사용자마다 10분 동안 기억하고 같은 때 지운다.
 * 언제 지우는지는 matchPoints.ts 맨 위 설명 4번에 있다. 기억이 없을 때만 아래 취향 SQL을 실행한다.
 */
export function tasteTagsOf(userId: number): Promise<string[]> {
  return tasteTagsRemembered(userId, async () => {
    const [rows] = await db.query<RowDataPacket[]>(TASTE_SQL, [userId]);
    return rows.map((r) => r.tag_name as string);
  });
}

// req는 화면이 보낸 요청, res는 돌려줄 응답이다. req.params.userId에는 주소의 {userId} 자리 값이 들어 있다
libraryRouter.get('/users/:userId/library', async (req, res) => {
  const userId = parseUserId(req.params.userId);

  // 정렬 기준이다. 보내지 않으면 PLAYTIME(많이 한 순)이다.
  // 잘못된 값은 400이다. message는 화면 알림에 그대로 뜨므로 사람이 읽는 문장으로 쓴다.
  // Object.hasOwn(ORDER_BY, sort)는 sort가 위에 적은 정렬 이름 중 하나인지 본다. 대문자까지 같아야 한다.
  // 같은 이름을 두 번 보내면 글자가 아니라 목록으로 들어와서 역시 400이다
  const sort = req.query.sort === undefined ? 'PLAYTIME' : req.query.sort;
  if (typeof sort !== 'string' || !Object.hasOwn(ORDER_BY, sort)) {
    throw new ApiError(400, 'BAD_SORT', 'sort는 PLAYTIME, RECENT, RECENT_PLAYTIME, MATCH 중 하나여야 합니다.');
  }
  // 쪽이다. 보내지 않으면 1쪽이다. 검사 규칙은 맞춤 추천과 같은 shapes.ts의 parsePageNumber다
  const page = req.query.page === undefined ? 1 : parsePageNumber(req.query.page);

  await requireUser(userId); // 없는 사용자면 404로 답한다

  // 보유 게임 수다. 마지막 쪽을 넘었는지 알려면 먼저 세야 한다. [[countRow]]는 읽은 줄 목록의 첫 줄이다
  const [[countRow]] = await db.query<RowDataPacket[]>('SELECT COUNT(*) AS total FROM owned_game WHERE user_id = ?', [userId]);
  const total = countRow.total as number;

  // 실제로 줄 쪽이다. 마지막 쪽을 넘으면 1쪽부터 다시 센다. 맞춤 추천과 같은 규칙이다.
  // 예를 들어 3쪽까지 있으면 4쪽은 1쪽, 5쪽은 2쪽이다. %는 나눈 나머지다. 게임이 없으면 1쪽이다
  const pages = Math.ceil(total / PAGE_SIZE);
  const shownPage = pages === 0 ? 1 : ((page - 1) % pages) + 1;

  // 보유 게임 표(o)에 게임 표(g)를 이어 이름, 배너, 한국어 상점 정보 세 칸(KR_COLUMNS)을 붙인다.
  // 보유 게임은 늘 game 표에 있다(외래키).
  // 정렬 순서는 위 ORDER_BY에서 고른 것이고, 사용자가 보낸 글자가 아니라 코드에 정해 둔 글자라 쿼리에 바로 넣어도 된다
  const select = `SELECT o.steam_app_id, g.title, g.banner_url, ${KR_COLUMNS},
            o.playtime_minutes, o.playtime_2weeks_minutes, o.last_played_at
       FROM owned_game o
       JOIN game g ON g.steam_app_id = o.steam_app_id
      WHERE o.user_id = ?
      ORDER BY ${ORDER_BY[sort as Sort]}`;
  const offset = (shownPage - 1) * PAGE_SIZE;
  let rows: RowDataPacket[];
  let points: Map<number, number | null>; // Steam 앱 번호마다 매칭 점수다. 모르면 null이다
  if (sort === 'MATCH') {
    // 매칭 높은 순은 모든 보유 게임의 점수가 있어야 줄 세울 수 있다. 모두 읽고 점수를 구한 뒤 줄 세워 이번 쪽만 자른다.
    // 처음에는 보유 게임 수만큼 추천 SQL을 실행해서 느리고, 그 뒤로는 기억해 둔 점수를 쓴다(matchPoints.ts)
    const [all] = await db.query<RowDataPacket[]>(select, [userId]);
    points = await matchPointsOf(userId, all.map((r) => r.steam_app_id as number));
    rows = sortByMatch(all, points).slice(offset, offset + PAGE_SIZE);
  } else {
    [rows] = await db.query<RowDataPacket[]>(`${select}\n      LIMIT ? OFFSET ?`, [userId, PAGE_SIZE, offset]);
    // 다른 정렬은 이번 쪽의 게임 점수만 구한다
    points = await matchPointsOf(userId, rows.map((r) => r.steam_app_id as number));
  }
  const tasteTags = await tasteTagsOf(userId);

  res.json({
    userId,
    sort,
    page: shownPage, // 실제로 준 쪽이다. 마지막 쪽을 넘겨서 1쪽으로 돌아왔으면 1이다
    total, // 보유 게임 전체 수(모든 쪽을 합친 수)다
    count: rows.length, // 이번 쪽의 게임 수다
    tasteTags, // 내 취향 태그 이름 1~5위다. 플레이 기록이 없으면 빈 목록이다
    items: rows.map((r) => ({
      appId: r.steam_app_id as number,
      title: r.title as string,
      ...toKrFields(r), // titleKr, supportsKr, mature 세 칸이다. 모르면 null이다
      bannerUrl: r.banner_url as string | null,
      playtimeForever: r.playtime_minutes as number, // 지금까지 플레이한 시간(분)이다
      playtime2Weeks: r.playtime_2weeks_minutes as number, // 최근 2주 동안의 플레이 시간(분)이다
      // 마지막으로 플레이한 시각이다. 한 번도 안 했으면 null이다. Steam은 이 값을 STEAM_API_KEY를 발급받은
      // 계정에만 주므로, 키 주인이 아닌 계정은 이 값이 오지 않아서 모든 게임이 null이다
      lastPlayedAt: r.last_played_at as Date | null,
      // 매칭 점수(0~100)다. ⑥ 게임 상세의 match.matchPoint와 같다.
      // 추천 SQL이 보는 취향 태그가 0개이거나, 이 게임에서 추천 SQL이 DB 오류를 냈으면 null이다
      matchPoint: points.get(r.steam_app_id) ?? null,
    })),
  });
});
