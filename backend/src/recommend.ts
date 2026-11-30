/**
 * 화면에서 맞춤 추천을 열면 이 파일이 받는다. 매칭 점수와 내 취향 태그도 맡는다. 점수 계산은 추천 SQL(db/03_recommend.sql)이 모두 한다.
 *
 * 하는 일
 * 1. 추천 SQL을 요청마다 파일에서 읽어 @변수 15개를 넣고 실행한다.
 * 2. 같은 SQL로 게임 하나의 매칭 점수를 구한다. 게임 상세, 내 게임, 질문하기의 게임 카드가 이 점수를 쓴다.
 * 3. 플레이 기록으로 내 취향 태그 1~5위를 구한다. 내 게임 응답에 붙는다.
 * 4. GET /users/{userId}/recommendations: 추천 결과에 배너, 정가, 할인 주소, 한국어 상점 정보, 찜 여부를 붙여 준다.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import {
  ApiError, COUNTRY, db, findWishlisted, isWishlisted, KR_COLUMNS, MIN_REVIEWS, MIN_SCORE, ON_SALE, parsePage,
  parseUserId, toDeal, toKoreanFields,
} from './common';
import { requireUser } from './user';

// ---- 추천 SQL 실행

// 추천 SQL 파일의 위치다. 이 파일이 있는 backend/src에서 두 단계 위의 db 폴더에 있다
const RECOMMEND_SQL = join(__dirname, '..', '..', 'db', '03_recommend.sql');
// 추천으로 보여 줄 최소 매칭 점수다. 50점 미만인 게임은 추천 목록에서 뺀다
// 바꾸려면: 이 값을 고친다. SQL에는 @min_match로 넘어간다. (함께 볼 곳: docs/api.md의 맞춤 추천 total 설명)
const MIN_MATCH = 50;

// 추천 SQL의 할인 조건 다섯 칸이다. 화면이 보내지 않아서 늘 NO_FILTER(조건 없음)를 넘긴다.
// 추천 SQL이 이 값들을 읽으므로 칸은 남겨 두고 0과 NULL로 넣는다. 할인 중만 보기는 화면이 받은 목록을 거른다
type RecommendFilter = {
  onSaleOnly: boolean;
  minDiscount: number | null; // 할인율(%) 범위
  maxDiscount: number | null;
  minPrice: number | null; // 할인가(원) 범위
  maxPrice: number | null;
};
const NO_FILTER: RecommendFilter = { onSaleOnly: false, minDiscount: null, maxDiscount: null, minPrice: null, maxPrice: null };

// 추천 SQL 파일에서 줄 맨 앞의 WITH부터 끝까지를 읽는다. 요청마다 읽어서, 파일을 고치면 서버를 다시 켜지 않아도 반영된다.
// 앞부분의 SET 줄(기본값)은 쓰지 않는다. WITH 줄이 없으면 오류를 던져 500으로 답한다
async function readRecommendSql(): Promise<string> {
  const text = await readFile(RECOMMEND_SQL, 'utf8');
  const start = text.search(/^[ \t]*WITH\b/im);
  if (start < 0) throw new Error(`${RECOMMEND_SQL}에 WITH로 시작하는 줄이 없습니다`);
  return text.slice(start);
}

// 추천 SQL을 실행하고 결과 줄을 돌려준다. app이 있으면 그 게임 하나만, 없으면 맞춤 추천 한 쪽(20개)을 계산한다.
// @변수는 DB 연결마다 따로 남아서, 연결 하나를 빌려 SET과 계산을 이어 하고 앞 요청의 값이 남지 않게 15개를 매번 모두 넣는다
export async function runRecommendQuery(
  userId: number, priority: string, app: number | null, page: number, filter: RecommendFilter,
): Promise<RowDataPacket[]> {
  const query = await readRecommendSql();
  const conn = await db.getConnection();
  try {
    // ? 자리: 사용자 번호와 조건 값은 SQL 글에 붙이지 않고 값으로만 넣는다
    await conn.query(
      `SET @uid = ?, @cc = ?, @min_score = ?, @min_reviews = ?, @min_match = ?, @priority = ?, @app = ?, @page = ?,
           @only_discount = ?, @min_cut = ?, @max_cut = ?, @min_price = ?, @max_price = ?, @exclude_mature = 0, @kr_only = 0`,
      [
        userId, COUNTRY, MIN_SCORE, MIN_REVIEWS, MIN_MATCH, priority, app, page,
        filter.onSaleOnly ? 1 : 0, filter.minDiscount, filter.maxDiscount, filter.minPrice, filter.maxPrice,
      ],
    );
    const [rows] = await conn.query<RowDataPacket[]>(query);
    return rows;
  } finally {
    conn.release(); // 성공하든 실패하든 빌린 연결을 돌려준다
  }
}

// ---- 점수

// 게임 하나의 매칭 결과 줄을 돌려준다. @app을 주면 SQL이 후보 조건을 거치지 않아 가진 게임에도 점수가 나온다.
// 취향 태그가 0개면 null이다. 보유 게임을 하나도 해 보지 않은 사용자도 그렇다
export async function runMatchQuery(userId: number, appId: number): Promise<RowDataPacket | null> {
  const rows = await runRecommendQuery(userId, 'MATCH', appId, 1, NO_FILTER);
  if (rows.length === 0 || rows[0].taste_tags === 0) return null;
  return rows[0];
}

/**
 * DB가 낸 오류인지 본다. mysql2는 MySQL 오류에 오류 번호(errno)를 붙인다. 추천 SQL 파일을 못 찾은 오류도 여기에 든다.
 * 게임 상세와 매칭 점수는 DB 오류면 그 게임의 점수만 비우고, 그 밖의 오류는 500으로 답한다.
 */
export const isDbError = (e: unknown): e is Error & { errno: number } =>
  typeof (e as { errno?: unknown } | null)?.errno === 'number';

// 추천 이유를 화면에 보낼 모양으로 바꾼다. 맞춤 추천의 항목과 게임 상세의 match가 같은 규칙으로 쓴다.
// 겹치는 취향 태그는 SQL이 한 줄로 이어 주므로 다시 나눠 목록으로 만든다. 없으면 빈 목록이다
export function toReasons(r: RowDataPacket) {
  return {
    matchedTags: r.matched_tags ? (r.matched_tags as string).split(' · ') : [],
    similarOwned: r.similar_owned,
    recentOwned: r.recent_owned,
    favoriteCompany: r.fav_company,
  };
}

// 게임들의 매칭 점수(0~100)를 한꺼번에 구한다. 결과는 앱 번호마다 점수를 담은 Map이고, 모르면 null이다.
// 추천 SQL이 DB 오류를 내면 그 게임만 null로 둔다. 게임 하나 때문에 목록 전체가 500이 되지 않게 하려는 것이다
export async function matchPointsOf(userId: number, appIds: number[]): Promise<Map<number, number | null>> {
  const todo = [...new Set(appIds)];
  // 점수 구하기: Promise.all로 모든 게임을 함께 묻는다. DB 연결은 연결 묶음이 차례로 나눠 준다
  const found = await Promise.all(
    todo.map(async (appId): Promise<number | null> => {
      try {
        const r = await runMatchQuery(userId, appId);
        if (r === null) return null;
        return r.match_point as number;
      } catch (e) {
        if (!isDbError(e)) throw e;
        return null;
      }
    }),
  );
  // 담기: found는 todo와 같은 순서다
  const points = new Map<number, number | null>();
  todo.forEach((appId, i) => points.set(appId, found[i]));
  return points;
}

// ---- 내 취향 태그

/**
 * 내 취향 태그 1~5위를 구하는 SQL이다. 03_recommend.sql의 취향 계산(mine, rarity, user_tags, tag_rank, taste)과 같다.
 * 추천 결과에는 취향 태그 이름이 따로 나오지 않아서, 내 게임과 "내 취향" 사이드바가 쓰게 여기 둔다.
 */
// 바꾸려면: 이 SQL을 고친다. (함께 볼 곳: db/03_recommend.sql의 mine~taste를 똑같이 고침. 다르면 추천 이유의 "N위"와 tasteTags가 어긋남)
const TASTE_SQL = `
WITH
mine AS (
  SELECT steam_app_id,
         LN(1 + GREATEST(playtime_minutes, 0) / 60.0)
         + 2 * LN(1 + GREATEST(COALESCE(playtime_2weeks_minutes, 0), 0) / 60.0) AS w
  FROM owned_game
  WHERE user_id = ? AND playtime_minutes > 0
),
rarity AS (
  SELECT tag_id,
         LN(((SELECT COUNT(DISTINCT steam_app_id) FROM game_tag) + 1.0) / (COUNT(*) + 1.0)) AS r
  FROM game_tag
  GROUP BY tag_id
),
user_tags AS (
  SELECT gt.tag_id, SUM(m.w) * MAX(r.r) AS s
  FROM mine m
  JOIN game_tag gt ON gt.steam_app_id = m.steam_app_id
  JOIN rarity r ON r.tag_id = gt.tag_id
  WHERE r.r > 0
  GROUP BY gt.tag_id
),
tag_rank AS (
  SELECT tag_id, s, ROW_NUMBER() OVER (ORDER BY s DESC, tag_id) AS rk
  FROM user_tags
),
taste AS (SELECT tag_id, s, rk FROM tag_rank WHERE rk <= 5)
SELECT tg.tag_name
  FROM taste t
  JOIN tag tg ON tg.tag_id = t.tag_id
 ORDER BY t.rk`;

// 내 취향 태그 이름 1~5위를 순서대로 돌려준다. 플레이 기록이 없거나 그 게임들의 태그를 아직 못 받았으면 빈 목록이다
export async function tasteTagsOf(userId: number): Promise<string[]> {
  const [rows] = await db.query<RowDataPacket[]>(TASTE_SQL, [userId]);
  return rows.map((r) => r.tag_name as string);
}

// ---- 맞춤 추천 GET /users/{userId}/recommendations

/** 맞춤 추천 주소를 맡는 묶음이다. index.ts가 서버에 붙인다. */
export const recommendRouter = Router();

// 정렬 기준 다섯 가지다. MATCH 추천 점수, RATING 보정 평점, DISCOUNT 할인율, PRICE 할인가, ENDING 마감 순이다
// 바꾸려면: 이 목록과 db/03_recommend.sql의 keyed(정렬 기준을 고르는 CASE)를 같이 고친다. (함께 볼 곳: 아래 priority 검사의 오류 문장, 프론트의 정렬 버튼, docs/api.md)
const PRIORITIES = ['MATCH', 'RATING', 'DISCOUNT', 'PRICE', 'ENDING'];

// 맞춤 추천. 추천 SQL이 정한 순서 그대로 한 쪽(최대 20개)을 준다
recommendRouter.get('/users/:userId/recommendations', async (req, res) => {
  // 꺼내기 · 검사: priority는 다섯 가지 중 하나(대문자까지 같아야 함)이고 보내지 않으면 MATCH다
  const query = req.query as Record<string, unknown>;
  const userId = parseUserId(req.params.userId);
  const priority = query.priority === undefined ? 'MATCH' : query.priority;
  if (typeof priority !== 'string' || !PRIORITIES.includes(priority)) {
    throw new ApiError(400, 'BAD_REQUEST', 'priority는 MATCH, RATING, DISCOUNT, PRICE, ENDING 중 하나여야 합니다.');
  }
  const page = query.page === undefined ? 1 : parsePage(query.page);
  await requireUser(userId);

  // 찾기: 마지막 쪽을 넘으면 SQL이 1쪽부터 다시 준다
  const rows = await runRecommendQuery(userId, priority, null, page, NO_FILTER);
  const appIds = rows.map((r) => r.app_id as number);
  const wished = await findWishlisted(userId, appIds);

  // 추가 정보 읽기: 추천 결과에 없는 배너, 정가, 할인 주소, 한국어 상점 정보를 한 번에 읽는다. 추천 SQL을 고치지 않으려는 것이다
  const extras = new Map<number, RowDataPacket>();
  if (appIds.length > 0) {
    const [extraRows] = await db.query<RowDataPacket[]>(
      `SELECT g.steam_app_id, g.banner_url, ${KR_COLUMNS}, d.itad_game_id AS deal_itad_id, d.regular_price, d.deal_url
         FROM game g
         LEFT JOIN discounted_game d ON d.itad_game_id = g.itad_game_id AND ${ON_SALE}
        WHERE g.steam_app_id IN (?)`,
      [appIds],
    );
    for (const row of extraRows) extras.set(row.steam_app_id, row);
  }

  // 보내기: page는 실제로 준 쪽, total은 50점 이상인 후보 수다. 추천이 0개면 1쪽, 0개로 답한다
  let shownPage = 1;
  let total = 0;
  if (rows.length > 0) {
    shownPage = rows[0].rec_page;
    total = rows[0].rec_total;
  }
  const items = rows.map((r) => toRecommendItem(r, extras.get(r.app_id), wished));
  res.json({ userId, priority, page: shownPage, total, count: items.length, items });
});

// 추천 결과 한 줄(row)을 화면에 보낼 항목으로 바꾼다. extra는 따로 읽은 추가 정보다.
// deal의 정가와 할인 주소는 추가 정보에서, 나머지는 추천 결과에서 가져온다. 다시 읽을 때 할인 중이 아니면 deal은 null이다
function toRecommendItem(row: RowDataPacket, extra: RowDataPacket | undefined, wished: Set<number> | null) {
  return {
    appId: row.app_id,
    title: row.title,
    ...toKoreanFields(extra),
    bannerUrl: extra?.banner_url ?? null,
    recPoint: row.rec_point,
    matchPoint: row.match_point,
    discountBonus: row.discount_bonus,
    tagPoint: row.tag_pt,
    companyPoint: row.company_pt,
    reasons: toReasons(row),
    review: { score: row.review, count: row.reviews, adjusted: row.adj_rating }, // 추천 후보는 검증된 게임이라 평가가 늘 있다
    deal: toDeal({
      deal_itad_id: extra?.deal_itad_id ?? null,
      regular_price: extra?.regular_price,
      deal_url: extra?.deal_url,
      sale_price: row.sale_price,
      discount_rate: row.cut,
      is_lowest: row.lowest,
      expires_at: row.expires_at,
    } as RowDataPacket),
    wishlisted: isWishlisted(wished, row.app_id) === true, // 사용자를 확인했으므로 늘 true나 false다
  };
}
