/**
 * 맞춤 추천, 매칭 점수, 내 취향 태그를 맡는다. 점수 계산은 추천 SQL(db/03_recommend.sql)이 모두 한다.
 *
 * 하는 일
 * 1. 추천 SQL을 요청마다 파일에서 읽어, 사용자와 조건을 @변수 14개로 넣고 실행한다.
 * 2. 게임 하나의 매칭 점수를 같은 SQL로 구한다. 게임 상세, 내 게임, 질문하기의 게임 카드가 이 점수를 쓴다.
 * 3. 플레이 기록으로 내 취향 태그 1~5위를 구한다. 내 게임 응답에 붙는다.
 * 4. GET /users/{userId}/recommendations: 추천 결과에 배너, 정가, 할인 주소, 한국어 상점 정보, 위시리스트 여부를 붙여 준다.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import {
  ApiError, COUNTRY, db, findWishlisted, isWishlisted, KR_COLUMNS, MIN_REVIEWS, MIN_SCORE, ON_SALE, parsePage,
  parsePercent, parsePrice, parseUserId, toDeal, toKoreanFields,
} from './common';
import { requireUser } from './user';

// ---- 추천 SQL 실행

// 추천 SQL 파일의 위치다. __dirname은 이 파일이 있는 폴더(backend/src)이고, 두 단계 위의 db 폴더에 있다
const RECOMMEND_SQL = join(__dirname, '..', '..', 'db', '03_recommend.sql');
// 추천으로 보여 줄 최소 매칭 점수다. 50점 미만인 게임은 추천 목록에서 뺀다
// 바꾸려면: 이 값을 고친다. SQL에는 @min_match로 넘어간다. (함께 볼 곳: docs/api.md의 맞춤 추천 total과 emptyReason 설명)
const MIN_MATCH = 50;
// 군집 기준값이다. 내 게임끼리 태그 유사도가 이 값 이상이면 같은 묶음(군집)으로 본다.
// 태그 유사도는 두 게임의 태그가 닮은 정도로, 0에서 1 사이이고 1에 가까울수록 많이 닮았다.
// 추천 SQL은 후보 게임이 이 묶음들과 닮은 정도로 태그 취향 점수의 50%를 매긴다.
// 이 값을 넣지 않으면 묶음이 하나도 생기지 않아 그 50%가 늘 0점이 된다
// 바꾸려면: 이 값을 고친다. SQL에는 @cluster_threshold로 넘어간다.
// (함께 볼 곳: db/03_recommend.sql 머리의 SET 기본값, 형민과 같은 값으로 둔다)
const CLUSTER_THRESHOLD = 0.5;

// 맞춤 추천의 할인 조건이다. onSaleOnly가 켜져 있으면 할인 중인 게임만 추천하고, 그때만 SQL이 네 범위를 본다.
// 범위에서 보내지 않은 쪽은 null이라 그 조건은 걸지 않는다
type RecommendFilter = {
  onSaleOnly: boolean;
  minDiscount: number | null; // 할인율(%) 범위
  maxDiscount: number | null;
  minPrice: number | null; // 할인가(원) 범위
  maxPrice: number | null;
};
// 할인 조건을 하나도 걸지 않는다는 뜻이다. 게임 하나의 점수를 구할 때 쓴다
const NO_FILTER: RecommendFilter = { onSaleOnly: false, minDiscount: null, maxDiscount: null, minPrice: null, maxPrice: null };

// 추천 SQL 파일에서 계산 부분, 곧 줄 맨 앞의 WITH부터 끝까지를 읽는다. 요청마다 읽어서, 파일을 고치면 서버를 다시 켜지 않아도 바로 반영된다.
// 파일 앞부분의 SET 줄(기본값)은 쓰지 않는다. 그 14개 변수는 runRecommendQuery가 모두 넣는다.
// 정규식 /^[ \t]*WITH\b/im은 줄 맨 앞의 WITH라는 낱말을 찾는다(대소문자 무시). 없으면 오류를 던져 500으로 답한다
async function readRecommendSql(): Promise<string> {
  const text = await readFile(RECOMMEND_SQL, 'utf8');
  const start = text.search(/^[ \t]*WITH\b/im);
  if (start < 0) throw new Error(`${RECOMMEND_SQL}에 WITH로 시작하는 줄이 없습니다`);
  return text.slice(start);
}

// 추천 SQL을 실행하고 결과 줄을 돌려준다. app이 있으면 그 게임 하나만, 없으면 맞춤 추천 한 쪽(20개)을 계산한다.
// @변수는 DB 연결마다 따로 남아서, SET과 계산을 반드시 같은 연결에서 이어 실행한다. 그래서 연결 하나를 빌린다.
// 연결은 여러 요청이 돌려쓰므로, 앞 요청이 넣은 값이 남지 않게 14개를 매번 모두 넣는다. 쓰지 않는 할인 조건은 0이나 NULL이다
export async function runRecommendQuery(
  userId: number, priority: string, app: number | null, page: number, filter: RecommendFilter,
): Promise<RowDataPacket[]> {
  const query = await readRecommendSql();
  const conn = await db.getConnection();
  try {
    // ? 자리: 사용자 번호와 조건 값은 SQL 글에 붙이지 않고 값으로만 넣는다
    await conn.query(
      `SET @uid = ?, @cc = ?, @min_score = ?, @min_reviews = ?, @min_match = ?, @priority = ?, @app = ?, @page = ?,
           @only_discount = ?, @min_cut = ?, @max_cut = ?, @min_price = ?, @max_price = ?, @cluster_threshold = ?`,
      [
        userId, COUNTRY, MIN_SCORE, MIN_REVIEWS, MIN_MATCH, priority, app, page,
        filter.onSaleOnly ? 1 : 0, filter.minDiscount, filter.maxDiscount, filter.minPrice, filter.maxPrice,
        CLUSTER_THRESHOLD,
      ],
    );
    const [rows] = await conn.query<RowDataPacket[]>(query);
    return rows;
  } finally {
    conn.release(); // 성공하든 실패하든 빌린 연결을 돌려준다
  }
}

// ---- 점수

// 게임 하나의 매칭 결과 줄을 돌려준다. 추천 SQL을 이 게임 하나(@app)로 실행한다.
// @app을 주면 SQL이 후보 조건과 최소 매칭을 거치지 않아서, 가진 게임이나 검증되지 않은 게임도 점수가 나온다.
// 취향 태그가 0개면 null이다. 03_recommend.sql(지금 V9)의 mine은 플레이 시간이 0보다 큰 게임만 보므로,
// 보유 게임을 하나도 해 보지 않은 사용자도 null이다
export async function runMatchQuery(userId: number, appId: number): Promise<RowDataPacket | null> {
  const rows = await runRecommendQuery(userId, 'MATCH', appId, 1, NO_FILTER);
  if (rows.length === 0 || rows[0].taste_tags === 0) return null;
  return rows[0];
}

/**
 * DB가 낸 오류인지 본다. mysql2는 MySQL 오류에 오류 번호(errno)를 붙인다.
 * 추천 SQL 파일을 찾지 못한 오류에도 Node.js가 음수 번호를 붙여서 여기에 든다. WITH 줄이 없다는 오류에는 번호가 없다.
 * 게임 상세와 매칭 점수는 DB 오류면 그 게임의 점수만 비우고, 그 밖의 오류는 500으로 답한다.
 * e is ...는 true를 돌려주면 그 뒤로 e를 errno 칸이 있는 오류로 믿고 써도 된다는 표시다
 */
export const isDbError = (e: unknown): e is Error & { errno: number } =>
  typeof (e as { errno?: unknown } | null)?.errno === 'number';

// 추천 이유를 화면에 보낼 모양으로 바꾼다. 맞춤 추천의 항목과 게임 상세의 match가 같은 규칙으로 쓴다.
// 겹치는 취향 태그는 SQL이 "Strategy(1위) · RPG(2위)"처럼 이어 주므로 다시 나눠 목록으로 만든다. 없으면 빈 목록이다
export function toReasons(r: RowDataPacket) {
  return {
    matchedTags: r.matched_tags ? (r.matched_tags as string).split(' · ') : [],
    similarOwned: r.similar_owned,
    recentOwned: r.recent_owned,
    favoriteCompany: r.fav_company,
  };
}

// 한 번에 동시에 구하는 게임 수다. DB 연결이 10개라서 다른 요청이 쓸 연결을 남겨 두려고 넷으로 둔다
const PARALLEL = 4;

// 게임들의 매칭 점수(0~100)를 구한다. 결과는 앱 번호마다 점수를 담은 Map이고, 모르면 null이다.
// 일꾼 넷이 남은 게임을 하나씩 가져가 구한다. 하나씩 차례로 구하면 게임이 많을 때 느리기 때문이다
export async function matchPointsOf(userId: number, appIds: number[]): Promise<Map<number, number | null>> {
  const points = new Map<number, number | null>();
  const todo = [...new Set(appIds)];
  let next = 0; // 다음에 구할 게임의 자리다
  const work = async () => {
    while (next < todo.length) {
      const appId = todo[next];
      next++;
      points.set(appId, await pointOf(userId, appId));
    }
  };
  const workers: Promise<void>[] = [];
  for (let i = 0; i < Math.min(PARALLEL, todo.length); i++) workers.push(work());
  await Promise.all(workers);
  return points;
}

// 게임 하나의 매칭 점수다. 취향을 모르면 null이다.
// 추천 SQL이 실행 중 DB 오류를 내면 그 게임만 점수를 null로 한다. 게임 하나 때문에 목록 전체가 500이 되지 않게 하려는 것이다
async function pointOf(userId: number, appId: number): Promise<number | null> {
  try {
    const r = await runMatchQuery(userId, appId);
    if (r === null) return null;
    return r.match_point as number;
  } catch (e) {
    if (!isDbError(e)) throw e;
    return null;
  }
}

// ---- 내 취향 태그

/**
 * 내 취향 태그 1~5위를 구하는 SQL이다. ?에는 사용자 번호가 들어간다.
 * 03_recommend.sql의 취향 계산(mine, rarity, user_tags, tag_rank, taste)과 같다. 그쪽을 바꾸면 여기도 같이 바꾼다.
 * 맞춤 추천 결과에는 취향 태그 이름이 따로 나오지 않아서, 내 게임과 "내 취향" 사이드바가 쓸 수 있게 여기 둔다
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

// 내 취향 태그 이름 1~5위를 순서대로 돌려준다. 요청마다 계산한다.
// 플레이 기록이 없거나 그 게임들의 태그를 아직 못 받았으면 빈 목록이다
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

// 맞춤 추천. 추천 SQL이 정한 순서 그대로 한 쪽(최대 20개)을 주고, 추천이 0개면 왜 0개인지(emptyReason)도 알려 준다
recommendRouter.get('/users/:userId/recommendations', async (req, res) => {
  // 꺼내기 · 검사: priority는 다섯 가지 중 하나(대문자까지 같아야 함)이고 보내지 않으면 MATCH다.
  // onSaleOnly는 'true'일 때만 켜고, 그 밖의 값은 끈 것으로 본다. 범위 네 개는 숫자인지와 범위 안인지만 본다.
  // includes는 목록에 그 값이 들어 있는지 본다
  const q = req.query as Record<string, unknown>;
  const userId = parseUserId(req.params.userId);
  const priority = q.priority === undefined ? 'MATCH' : q.priority;
  if (typeof priority !== 'string' || !PRIORITIES.includes(priority)) {
    throw new ApiError(400, 'BAD_REQUEST', 'priority는 MATCH, RATING, DISCOUNT, PRICE, ENDING 중 하나여야 합니다.');
  }
  const page = q.page === undefined ? 1 : parsePage(q.page);
  const filter: RecommendFilter = {
    onSaleOnly: q.onSaleOnly === 'true',
    minDiscount: parsePercent(q.minDiscount, 'minDiscount'),
    maxDiscount: parsePercent(q.maxDiscount, 'maxDiscount'),
    minPrice: parsePrice(q.minPrice, 'minPrice'),
    maxPrice: parsePrice(q.maxPrice, 'maxPrice'),
  };
  await requireUser(userId);

  // 찾기: 마지막 쪽을 넘으면 SQL이 1쪽부터 다시 준다. 추가 정보와 위시리스트 여부는 함께 읽는다
  const rows = await runRecommendQuery(userId, priority, null, page, filter);
  const appIds = rows.map((r) => r.app_id as number);
  const [extras, wished] = await Promise.all([findExtras(appIds), findWishlisted(userId, appIds)]);
  const emptyReason = await findEmptyReason(userId, rows.length);

  // 보내기: page는 실제로 준 쪽, total은 50점 이상이고 할인 조건에 맞는 후보 수다. 추천이 0개면 1쪽, 0개로 답한다
  let shownPage = 1;
  let total = 0;
  if (rows.length > 0) {
    shownPage = rows[0].rec_page;
    total = rows[0].rec_total;
  }
  const items = rows.map((r) => toRecommendItem(r, extras.get(r.app_id), wished));
  res.json({ userId, priority, page: shownPage, total, count: items.length, emptyReason, items });
});

// 추천 결과에 없는 배너, 정가, 할인 주소, 한국어 상점 정보를 추천된 게임들에 대해 한 번에 읽는다. 추천 SQL을 고치지 않으려는 것이다.
// 할인 중 기준은 다른 주소와 같다(common.ts의 ON_SALE). 결과는 앱 번호마다 한 줄을 담은 Map이다
async function findExtras(appIds: number[]): Promise<Map<number, RowDataPacket>> {
  const extras = new Map<number, RowDataPacket>();
  if (appIds.length === 0) return extras;
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT g.steam_app_id, g.banner_url, ${KR_COLUMNS}, d.itad_game_id AS deal_itad_id, d.regular_price, d.deal_url
       FROM game g
       LEFT JOIN discounted_game d ON d.itad_game_id = g.itad_game_id AND ${ON_SALE}
      WHERE g.steam_app_id IN (?)`,
    [appIds],
  );
  for (const row of rows) extras.set(row.steam_app_id, row);
  return extras;
}

// 추천이 0개일 때 그 까닭을 정한다. 추천이 1개 이상이면 null이다.
// 플레이 기록이 있는 보유 게임이 하나도 없으면 NO_TASTE(취향을 알 수 없음), 있으면 NO_MATCH(조건에 맞는 게임이 없음)다
async function findEmptyReason(userId: number, count: number): Promise<'NO_TASTE' | 'NO_MATCH' | null> {
  if (count > 0) return null;
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT EXISTS (SELECT 1 FROM owned_game WHERE user_id = ? AND playtime_minutes > 0) AS played',
    [userId],
  );
  return rows[0].played === 1 ? 'NO_MATCH' : 'NO_TASTE';
}

// 추천 결과 한 줄을 화면에 보낼 항목으로 바꾼다. e는 따로 읽은 추가 정보다.
// deal의 할인가, 할인율, 최저가 여부, 종료 시각은 추천 결과에서, 정가와 할인 주소는 추가 정보에서 가져온다.
// 다시 읽을 때 할인 중이 아니었거나 SQL이 준 할인율이 비었거나 0이면 deal은 null이다(common.ts의 toDeal)
function toRecommendItem(r: RowDataPacket, e: RowDataPacket | undefined, wished: Set<number> | null) {
  return {
    appId: r.app_id,
    title: r.title,
    ...toKoreanFields(e),
    bannerUrl: e?.banner_url ?? null,
    recPoint: r.rec_point,
    matchPoint: r.match_point,
    discountBonus: r.discount_bonus,
    tagPoint: r.tag_pt,
    companyPoint: r.company_pt,
    reasons: toReasons(r),
    review: { score: r.review, count: r.reviews, adjusted: r.adj_rating }, // 추천 후보는 검증된 게임이라 평가가 늘 있다
    deal: toDeal({
      deal_itad_id: e?.deal_itad_id ?? null,
      regular_price: e?.regular_price,
      deal_url: e?.deal_url,
      sale_price: r.sale_price,
      discount_rate: r.cut,
      is_lowest: r.lowest,
      expires_at: r.expires_at,
    } as RowDataPacket),
    wishlisted: isWishlisted(wished, r.app_id) === true, // 사용자를 확인했으므로 늘 true나 false다
  };
}
