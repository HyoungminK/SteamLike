/**
 * 내 위시리스트와 내 게임 주소를 맡는다.
 *
 * 하는 일
 * 1. GET /users/{userId}/wishlist: 위시리스트 게임을 할인 중인 것부터 보여 주고, 몇 개가 할인 중인지(onSaleCount) 센다.
 * 2. GET /users/{userId}/library: 보유 게임을 고른 순서로 한 쪽(20개)씩 주고, 게임마다 매칭 점수(matchPoint)를 붙인다.
 *    마지막 쪽을 넘으면 1쪽부터 다시 준다.
 * 3. 플레이 기록으로 내 취향 태그 1~5위를 계산해 내 게임 응답에 붙인다. 맞춤 추천 화면의 "내 취향" 사이드바가 쓴다.
 */
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import {
  ApiError, db, DEAL_COLUMNS, KR_COLUMNS, ON_SALE, parsePage, parseUserId, toDeal, toKoreanFields, toReview,
} from './common';
import { matchPointsOf, tasteTagsRemembered } from './matchPoints';
import { requireUser } from './user';

/** 위시리스트와 내 게임 주소를 맡는 묶음이다. index.ts가 서버에 붙인다. */
export const myRouter = Router();

// ---- 위시리스트 GET /users/{userId}/wishlist

// 위시리스트. 할인 중인 게임이 먼저이고 그 안에서는 할인율이 높은 순, 그다음 할인하지 않는 게임을 이름 순, 마지막은 앱 번호 순이다
myRouter.get('/users/:userId/wishlist', async (req, res) => {
  // 꺼내기 · 검사: 숫자가 아니면 400 BAD_USER_ID, 없는 사용자면 404다
  const userId = parseUserId(req.params.userId);
  await requireUser(userId);

  // 찾기: 위시리스트 게임은 모두 game 표에 있다(외래키). 할인 표는 ITAD 게임 ID로 LEFT JOIN해서 할인 중이 아닌 게임도 남긴다.
  // 할인 중 기준은 다른 주소와 같다(common.ts의 ON_SALE). 할인 중이 아니면 d 칸이 비어서 IS NULL이 참이 되어 뒤로 간다
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT g.steam_app_id, g.title, g.banner_url, ${KR_COLUMNS}, g.steam_review_score, g.steam_review_count,
            ${DEAL_COLUMNS}
       FROM wishlist w
       JOIN game g ON g.steam_app_id = w.steam_app_id
       LEFT JOIN discounted_game d ON d.itad_game_id = g.itad_game_id AND ${ON_SALE}
      WHERE w.user_id = ?
      ORDER BY d.itad_game_id IS NULL ASC, d.discount_rate DESC, g.title ASC, g.steam_app_id ASC`,
    [userId],
  );

  // 보내기: onSaleCount는 deal이 있는 게임, 곧 할인 중인 게임의 수다
  const items = rows.map((r) => ({
    appId: r.steam_app_id,
    title: r.title,
    ...toKoreanFields(r),
    bannerUrl: r.banner_url,
    review: toReview(r),
    deal: toDeal(r),
  }));
  res.json({
    userId,
    count: items.length,
    onSaleCount: items.filter((i) => i.deal !== null).length,
    items,
  });
});

// ---- 내 게임 GET /users/{userId}/library

// 한 쪽에 보여 줄 게임 수다. 맞춤 추천과 같다
const PAGE_SIZE = 20;

// 정렬 이름마다 DB에 줄 정렬 순서다. 어느 정렬이든 마지막 기준은 앱 번호 순이라, 같은 요청에 늘 같은 순서가 나온다.
// - PLAYTIME: 지금까지 플레이한 시간이 많은 순
// - RECENT: 마지막으로 플레이한 시각이 최근인 순. 시각을 모르는 게임(NULL)은 뒤에 두고(IS NULL ASC), 그다음 2주 시간, 총 시간 순이다.
//   Steam은 이 시각을 API 키 주인 계정에만 줘서, 다른 사용자는 모든 게임의 시각이 NULL이라 플레이 시간 순이 된다
// - RECENT_PLAYTIME: 최근 2주 플레이 시간이 많은 순. 사이드바의 "요즘 하는 게임"이 쓴다
// - MATCH: 매칭 점수가 높은 순. 점수는 DB 칸이 아니라서 DB에서는 PLAYTIME 순서로 읽고, 아래 sortByMatch가 다시 줄 세운다
const LIBRARY_ORDER_BY: Record<string, string> = {
  PLAYTIME: 'o.playtime_minutes DESC, o.steam_app_id ASC',
  RECENT: 'o.last_played_at IS NULL ASC, o.last_played_at DESC, o.playtime_2weeks_minutes DESC, o.playtime_minutes DESC, o.steam_app_id ASC',
  RECENT_PLAYTIME: 'o.playtime_2weeks_minutes DESC, o.last_played_at IS NULL ASC, o.last_played_at DESC, o.playtime_minutes DESC, o.steam_app_id ASC',
  MATCH: 'o.playtime_minutes DESC, o.steam_app_id ASC',
};

// 내 게임. 보유 게임을 고른 순서로 한 쪽씩 주고, 게임마다 매칭 점수를, 응답에는 내 취향 태그 1~5위를 붙인다
myRouter.get('/users/:userId/library', async (req, res) => {
  // 꺼내기 · 검사: sort는 네 가지 중 하나(대문자까지 같아야 함), page는 1 이상의 정수다. 보내지 않으면 PLAYTIME, 1쪽이다
  const userId = parseUserId(req.params.userId);
  const sort = req.query.sort === undefined ? 'PLAYTIME' : req.query.sort;
  if (typeof sort !== 'string' || !Object.hasOwn(LIBRARY_ORDER_BY, sort)) {
    throw new ApiError(400, 'BAD_REQUEST', 'sort는 PLAYTIME, RECENT, RECENT_PLAYTIME, MATCH 중 하나여야 합니다.');
  }
  const page = req.query.page === undefined ? 1 : parsePage(req.query.page);
  await requireUser(userId);

  // 찾기: 마지막 쪽을 넘으면 1쪽부터 다시 센다(3쪽까지 있으면 4쪽은 1쪽). %는 나눈 나머지다. 게임이 없으면 1쪽이다
  const [[countRow]] = await db.query<RowDataPacket[]>('SELECT COUNT(*) AS total FROM owned_game WHERE user_id = ?', [userId]);
  const total = countRow.total as number;
  const pages = Math.ceil(total / PAGE_SIZE);
  const shownPage = pages === 0 ? 1 : ((page - 1) % pages) + 1;
  const { rows, points } = await readLibraryPage(userId, sort, shownPage);
  const tasteTags = await tasteTagsOf(userId);

  // 보내기: matchPoint는 취향을 아직 모르거나 그 게임에서 추천 SQL이 DB 오류를 냈으면 null이다
  res.json({
    userId,
    sort,
    page: shownPage,
    total,
    count: rows.length,
    tasteTags,
    items: rows.map((r) => ({
      appId: r.steam_app_id as number,
      title: r.title as string,
      ...toKoreanFields(r),
      bannerUrl: r.banner_url as string | null,
      playtimeForever: r.playtime_minutes as number, // 지금까지 플레이한 시간(분)
      playtime2Weeks: r.playtime_2weeks_minutes as number, // 최근 2주 동안의 플레이 시간(분)
      lastPlayedAt: r.last_played_at as Date | null, // 한 번도 안 했거나 키 주인이 아닌 계정이면 null
      matchPoint: points.get(r.steam_app_id) ?? null,
    })),
  });
});

// 이번 쪽의 보유 게임과 그 매칭 점수를 읽는다. 점수는 matchPoints.ts가 구하고 기억해 둔다.
// MATCH는 점수가 있어야 줄 세울 수 있어서 모든 보유 게임을 읽고 점수를 구한 뒤 줄 세워 이번 쪽만 자른다.
// 다른 정렬은 이번 쪽만 읽고 그 게임들의 점수만 구한다
async function readLibraryPage(userId: number, sort: string, shownPage: number) {
  // 정렬 글자는 사용자가 보낸 글자가 아니라 위 표에서 고른 것이라 쿼리에 바로 넣는다. 사용자 번호는 ? 자리로 넣는다
  const select = `SELECT o.steam_app_id, g.title, g.banner_url, ${KR_COLUMNS},
            o.playtime_minutes, o.playtime_2weeks_minutes, o.last_played_at
       FROM owned_game o
       JOIN game g ON g.steam_app_id = o.steam_app_id
      WHERE o.user_id = ?
      ORDER BY ${LIBRARY_ORDER_BY[sort]}`;
  const offset = (shownPage - 1) * PAGE_SIZE;
  if (sort === 'MATCH') {
    const [all] = await db.query<RowDataPacket[]>(select, [userId]);
    const points = await matchPointsOf(userId, all.map((r) => r.steam_app_id as number));
    return { rows: sortByMatch(all, points).slice(offset, offset + PAGE_SIZE), points };
  }
  const [rows] = await db.query<RowDataPacket[]>(`${select}\n      LIMIT ? OFFSET ?`, [userId, PAGE_SIZE, offset]);
  const points = await matchPointsOf(userId, rows.map((r) => r.steam_app_id as number));
  return { rows, points };
}

// 매칭 점수가 높은 순으로 다시 줄 세운다. 점수가 없는(null) 게임은 -1로 보아 맨 뒤로 보낸다.
// sort는 값이 같은 것끼리 원래 순서를 지키므로, 점수가 같으면 DB에서 읽은 순서(많이 한 순)가 남는다
function sortByMatch(rows: RowDataPacket[], points: Map<number, number | null>): RowDataPacket[] {
  const score = (r: RowDataPacket) => points.get(r.steam_app_id) ?? -1;
  return [...rows].sort((a, b) => score(b) - score(a));
}

/**
 * 내 취향 태그 1~5위를 계산하는 SQL이다. ?에는 사용자 번호가 들어간다.
 * db/03_recommend.sql의 취향 계산(mine, rarity, tag_rank, taste)과 같은 규칙이라, 그쪽을 바꾸면 여기도 같이 바꾼다.
 * 1. mine: 플레이 기록이 있는 내 게임마다 무게를 매긴다. 총 시간과 최근 2주 시간을 로그로 완만하게 더한다
 * 2. rarity: 태그마다 희소도를 매긴다. 많은 게임에 붙은 흔한 태그일수록 작다
 * 3. tag_rank: 태그 점수 = (그 태그가 붙은 내 게임 무게의 합) × 희소도. 점수가 같으면 태그 번호 순이다
 * 4. taste: 점수 순 1~5위만 남긴다
 * mine의 "playtime_minutes > 0"은 플레이 기록이 없는 사용자에게 점수 0인 태그 5개 대신 빈 목록을 주려는 조건이다.
 * db/03_recommend.sql의 mine에는 이 조건이 없다. 점수가 0보다 큰 태그가 5개 이상인 사용자는 어느 쪽이든 결과가 같다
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
 * 내 취향 태그 이름 1~5위를 순서대로 돌려준다. 플레이 기록이 없거나 그 게임들의 태그를 아직 못 받았으면 빈 목록이다.
 * 기억은 matchPoints.ts의 tasteTagsRemembered가 맡아서, 기억이 없을 때만 위 취향 SQL을 실행한다.
 */
export function tasteTagsOf(userId: number): Promise<string[]> {
  return tasteTagsRemembered(userId, async () => {
    const [rows] = await db.query<RowDataPacket[]>(TASTE_SQL, [userId]);
    return rows.map((r) => r.tag_name as string);
  });
}
