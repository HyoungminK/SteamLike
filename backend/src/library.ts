/**
 * 화면에서 "내 게임" 탭을 열거나, 맞춤 추천 화면 왼쪽의 "내 취향" 사이드바를 그릴 때 이 파일이 받는다.
 * 명세는 docs/api.md ⑨ 내 게임에 있다.
 *
 * 하는 일
 * 1. GET /users/{userId}/library 요청의 정렬 기준(sort)과 쪽(page)을 검사한다.
 * 2. 그 사용자의 보유 게임을 정한 순서로 한 쪽(20개)만큼 읽는다. 마지막 쪽을 넘으면 1쪽부터 다시 준다.
 * 3. 플레이 기록으로 내 취향 태그 1~5위를 계산한다. 맞춤 추천(db/03_recommend.sql)의 취향 계산과 같은 규칙이다.
 * 4. 명세서의 응답 모양으로 옮겨 돌려준다.
 *
 * 매칭 포인트(matchPoint)는 아직 계산하지 않고 늘 null로 준다. 그래서 "매칭 높은 순" 정렬도 아직 막아 둔다.
 */
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import { parsePageNumber, parseUserId } from './shapes';

/**
 * 내 게임 주소를 맡는 묶음이다.
 * Router는 주소별 담당을 모아 두는 묶음이다. index.ts가 이 묶음을 서버에 붙인다.
 */
export const libraryRouter = Router();

// 한 쪽에 보여 줄 게임 수다. 맞춤 추천과 같다
const PAGE_SIZE = 20;

// 정렬 이름마다 DB에 줄 정렬 순서다. 값이 같은 게임끼리는 Steam 앱 번호 순으로 둔다.
// 그래야 같은 요청에 늘 같은 순서가 나와서, 쪽을 넘겨도 겹치거나 빠지지 않는다.
// - PLAYTIME: 지금까지 플레이한 시간이 많은 순이다
// - RECENT: 마지막으로 플레이한 시각이 최근인 순이다. 한 번도 안 했거나 Steam이 알려 주지 않아
//   시각을 모르는 게임(NULL)은 맨 뒤로 보낸다. IS NULL ASC는 "비어 있지 않은 것 먼저"라는 뜻이다
const ORDER_BY = {
  PLAYTIME: 'o.playtime_minutes DESC, o.steam_app_id ASC',
  RECENT: 'o.last_played_at IS NULL ASC, o.last_played_at DESC, o.steam_app_id ASC',
} as const;
type Sort = keyof typeof ORDER_BY;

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
 * mine의 "playtime_minutes > 0"(플레이 기록이 있는 게임만)은 db/05_tests.sql과 새 추천 SQL에 있는 조건이다.
 * 2026-11-13 지금 저장소의 db/03_recommend.sql에는 이 조건이 빠져 있다. 빠지면 플레이 기록이 없는 사용자도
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
 * async와 await: DB 응답처럼 시간이 걸리는 일을 기다렸다가 다음 줄로 넘어가게 한다
 */
export async function tasteTagsOf(userId: number): Promise<string[]> {
  const [rows] = await db.query<RowDataPacket[]>(TASTE_SQL, [userId]);
  return rows.map((r) => r.tag_name as string);
}

// req는 화면이 보낸 요청, res는 돌려줄 응답이다. req.params.userId에는 주소의 {userId} 자리 값이 들어 있다
libraryRouter.get('/users/:userId/library', async (req, res) => {
  const userId = parseUserId(req.params.userId);

  // 정렬 기준이다. 보내지 않으면 PLAYTIME(많이 한 순)이다.
  // 400은 요청이 잘못됐다는 HTTP 상태 코드다. throw로 던지면 errors.ts가 오류 응답을 만든다.
  // message는 화면 알림에 그대로 뜨므로 사람이 읽는 문장으로 쓴다
  const sort = req.query.sort === undefined ? 'PLAYTIME' : req.query.sort;
  if (sort === 'MATCH') {
    // 매칭 높은 순은 매칭 포인트를 계산한 뒤에 연다. 화면에는 이미 버튼이 있어서 눌리면 이 안내가 뜬다
    throw new ApiError(400, 'SORT_NOT_READY', '매칭 높은 순은 아직 준비 중이에요. 많이 한 순이나 최근 순으로 볼 수 있어요.');
  }
  // Object.hasOwn(ORDER_BY, sort)는 sort가 위에 적은 정렬 이름 중 하나인지 본다. 대문자까지 같아야 한다
  if (typeof sort !== 'string' || !Object.hasOwn(ORDER_BY, sort)) {
    throw new ApiError(400, 'BAD_SORT', 'sort는 PLAYTIME, RECENT, MATCH 중 하나여야 합니다.');
  }
  // 쪽이다. 보내지 않으면 1쪽이다. 검사 규칙은 맞춤 추천과 같은 shapes.ts의 parsePageNumber다
  const page = req.query.page === undefined ? 1 : parsePageNumber(req.query.page);

  // 없는 사용자면 404로 답한다. 404는 찾는 것이 없다는 HTTP 상태 코드다. 쿼리 속 ?는 값이 들어갈 빈자리다
  const [users] = await db.query<RowDataPacket[]>('SELECT 1 FROM steam_user WHERE user_id = ?', [userId]);
  if (users.length === 0) {
    throw new ApiError(404, 'USER_NOT_FOUND', '그런 사용자가 없습니다. /enter로 먼저 입장하세요.');
  }

  // 보유 게임 수다. 마지막 쪽을 넘었는지 알려면 먼저 세야 한다.
  // [[countRow]]는 읽은 줄 목록에서 첫 줄만 꺼내 담는다는 뜻이다
  const [[countRow]] = await db.query<RowDataPacket[]>('SELECT COUNT(*) AS total FROM owned_game WHERE user_id = ?', [userId]);
  const total = countRow.total as number;

  // 실제로 줄 쪽이다. 마지막 쪽을 넘으면 1쪽부터 다시 센다. 맞춤 추천과 같은 규칙이다.
  // 예를 들어 3쪽까지 있으면 4쪽은 1쪽, 5쪽은 2쪽이다. %는 나눈 나머지다. 게임이 없으면 1쪽이다
  const pages = Math.ceil(total / PAGE_SIZE);
  const shownPage = pages === 0 ? 1 : ((page - 1) % pages) + 1;

  // 보유 게임 표(o)에 게임 표(g)를 이어 이름과 배너를 붙인다. 보유 게임은 늘 game 표에 있다(외래키).
  // 정렬 순서는 위 ORDER_BY에서 고른 것이고, 사용자가 보낸 글자가 아니라 코드에 정해 둔 글자라 쿼리에 바로 넣어도 된다
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT o.steam_app_id, g.title, g.banner_url, o.playtime_minutes, o.playtime_2weeks_minutes, o.last_played_at
       FROM owned_game o
       JOIN game g ON g.steam_app_id = o.steam_app_id
      WHERE o.user_id = ?
      ORDER BY ${ORDER_BY[sort as Sort]}
      LIMIT ? OFFSET ?`,
    [userId, PAGE_SIZE, (shownPage - 1) * PAGE_SIZE],
  );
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
      bannerUrl: r.banner_url as string | null,
      playtimeForever: r.playtime_minutes as number, // 지금까지 플레이한 시간(분)이다
      playtime2Weeks: r.playtime_2weeks_minutes as number, // 최근 2주 동안의 플레이 시간(분)이다
      // 마지막으로 플레이한 시각이다. 한 번도 안 했거나 모르면 null이다
      lastPlayedAt: r.last_played_at as Date | null,
      matchPoint: null, // 매칭 포인트는 아직 계산하지 않는다. 나중에 채운다
    })),
  });
});
