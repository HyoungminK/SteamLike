/**
 * 화면에서 맞춤 추천을 열거나 정렬 기준을 바꾸거나 "다른 게임 보기"를 누르면 이 파일이 받는다.
 * 명세는 docs/api.md ③ 맞춤 추천에 있다.
 *
 * 하는 일
 * 1. GET /users/{userId}/recommendations 요청의 정렬 기준(priority)과 쪽(page),
 *    "할인하는 게임만 보기"(onSaleOnly)와 할인율, 가격 범위를 검사한다.
 * 2. 추천 점수 계산은 db/03_recommend.sql이 모두 한다. 이 파일은 recommendSql.ts로 실행만 맡긴다.
 * 3. 계산 결과에 없는 배너, 정가, 할인 페이지 주소, 한국어 상점 정보(titleKr, supportsKr, mature)를 DB에서 한 번 더 읽어 붙인다.
 *    위시리스트에 담은 게임인지(wishlisted)도 함께 읽어 붙인다. 추천 SQL은 고치지 않는다.
 * 4. 추천이 0개면 왜 0개인지(emptyReason)를 알아본다.
 * 5. 명세서 ③ 맞춤 추천의 응답 모양으로 옮겨 돌려준다.
 */
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import { isPriority, runRecommendQuery, toReasons, type RecommendFilter } from './recommendSql';
import {
  KR_COLUMNS, ON_SALE, parsePageNumber, parsePriceParam, parseRateParam, parseUserId, toDeal, toKrFields, wishlistedAmong,
  wishlistedFlag,
} from './shapes';
import { requireUser } from './users';

/** 맞춤 추천 주소를 맡는 묶음(Router)이다. index.ts가 서버에 붙인다. */
export const recommendationsRouter = Router();

// "할인하는 게임만 보기"와 할인율, 가격 범위를 검사해서 할인 조건 하나로 묶는다.
// 다음 경우는 400으로 답한다. 조용히 0개나 조건 없는 결과를 주면 화면에서 잘못을 알아채기 어렵기 때문이다.
// - onSaleOnly가 true나 false가 아니다. TRUE 같은 대문자, 1, 빈 값, 같은 이름을 두 번 보낸 값도 여기에 든다
// - 할인율이 0에서 100 사이 숫자가 아니거나, 가격이 0 이상의 숫자가 아니다. 할인 목록과 같은 shapes.ts의 검사다
// - 최솟값이 최댓값보다 크다. 그런 범위에 맞는 게임은 없어서 늘 0개가 된다
// - 범위를 보냈는데 onSaleOnly=true가 아니다. 추천 SQL은 할인하는 게임만 볼 때만 범위를 쓰기 때문이다
function parseFilter(q: Record<string, unknown>): RecommendFilter {
  if (q.onSaleOnly !== undefined && q.onSaleOnly !== 'true' && q.onSaleOnly !== 'false') {
    throw new ApiError(400, 'BAD_ON_SALE_ONLY', 'onSaleOnly는 true나 false여야 합니다.');
  }
  const onSaleOnly = q.onSaleOnly === 'true'; // 보내지 않으면 false다
  const minDiscount = parseRateParam(q.minDiscount, 'minDiscount', 'BAD_MIN_DISCOUNT');
  const maxDiscount = parseRateParam(q.maxDiscount, 'maxDiscount', 'BAD_MAX_DISCOUNT');
  const minPrice = parsePriceParam(q.minPrice, 'minPrice', 'BAD_MIN_PRICE');
  const maxPrice = parsePriceParam(q.maxPrice, 'maxPrice', 'BAD_MAX_PRICE');
  if (minDiscount !== null && maxDiscount !== null && minDiscount > maxDiscount) {
    throw new ApiError(400, 'BAD_DISCOUNT_RANGE', 'minDiscount가 maxDiscount보다 큽니다. 범위를 확인하세요.');
  }
  if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) {
    throw new ApiError(400, 'BAD_PRICE_RANGE', 'minPrice가 maxPrice보다 큽니다. 범위를 확인하세요.');
  }
  // [...].some(...)은 목록 중 하나라도 조건에 맞으면 true다. 범위를 하나라도 보냈는지 본다
  const hasRange = [minDiscount, maxDiscount, minPrice, maxPrice].some((v) => v !== null);
  if (hasRange && !onSaleOnly) {
    throw new ApiError(400, 'ON_SALE_ONLY_REQUIRED', '할인율이나 가격 범위는 onSaleOnly=true와 함께 보내야 합니다.');
  }
  return { onSaleOnly, minDiscount, maxDiscount, minPrice, maxPrice };
}

// req는 화면이 보낸 요청, res는 돌려줄 응답이다
recommendationsRouter.get('/users/:userId/recommendations', async (req, res) => {
  const userId = parseUserId(req.params.userId);
  // 정렬 기준이다. 보내지 않으면 MATCH(추천 점수 높은 순)다.
  // ?priority= 처럼 빈 값, match 같은 소문자, 같은 이름을 두 번 보낸 값은 모두 잘못된 값으로 본다
  const priority = req.query.priority === undefined ? 'MATCH' : req.query.priority;
  if (!isPriority(priority)) {
    throw new ApiError(400, 'BAD_PRIORITY', 'priority는 MATCH, RATING, DISCOUNT, PRICE, ENDING 중 하나여야 합니다.');
  }
  // 쪽이다. 보내지 않으면 1쪽이다. 마지막 쪽을 넘으면 db/03_recommend.sql이 1쪽부터 다시 준다.
  // 그래서 화면의 "다른 게임 보기"는 page를 하나씩 늘려 보내기만 하면 된다
  const page = req.query.page === undefined ? 1 : parsePageNumber(req.query.page);
  // 할인 조건이다. 아무것도 보내지 않으면 조건 없이 모든 추천 후보를 본다
  const filter = parseFilter(req.query as Record<string, unknown>);

  // 없는 사용자면 계산하기 전에 404로 답한다
  await requireUser(userId);

  // 추천 계산이다. 맞춤 추천은 게임 하나만 보는 것이 아니라서 app은 null로 넘긴다.
  // 할인 조건을 모르는 추천 SQL이면 recommendSql.ts가 501을, SQL 설정이 잘못됐으면 500을 던진다.
  // 자세한 건 recommendSql.ts의 runRecommendQuery에 있다
  const rows = await runRecommendQuery({ userId, priority, app: null, page, filter });

  // 추천 결과에 없는 배너, 정가, 할인 페이지 주소, 한국어 상점 정보 세 칸(KR_COLUMNS)을 추천된 게임들에 대해 한 번에 읽는다.
  // 한국어 상점 정보는 추천 SQL을 고치지 않으려고 여기서 붙인다. 추천 후보를 거르는 데는 쓰지 않는다.
  // 할인 중인지는 다른 API와 같은 기준(shapes.ts의 ON_SALE)으로 정하고, 게임 표와는 ITAD 게임 ID로 잇는다.
  // 할인 중이 아닌 게임은 할인 칸이 비어서 와서, 아래에서 deal이 null이 된다.
  // Map은 열쇠로 값을 바로 찾는 상자다. Steam 앱 번호로 그 게임의 추가 정보를 바로 찾으려고 쓴다
  const extra = new Map<number, RowDataPacket>();
  // 추천된 게임 중 이 사용자의 위시리스트에 있는 게임이다. 추천 SQL은 위시리스트를 보지 않아서, 결과를 받은 뒤
  // 할인 목록과 같은 방법(shapes.ts의 wishlistedAmong)으로 쿼리 한 번에 읽는다. 추천이 0개면 DB에 묻지 않는다
  let wished: Set<number> = new Set();
  if (rows.length > 0) {
    const appIds = rows.map((r) => r.app_id as number);
    const [[extraRows], wishedIds] = await Promise.all([
      db.query<RowDataPacket[]>(
        `SELECT g.steam_app_id, g.banner_url, ${KR_COLUMNS}, d.itad_game_id AS deal_itad_id, d.regular_price, d.deal_url
           FROM game g
           LEFT JOIN discounted_game d ON d.itad_game_id = g.itad_game_id AND ${ON_SALE}
          WHERE g.steam_app_id IN (?)`,
        [appIds],
      ),
      wishlistedAmong(userId, appIds),
    ]);
    for (const e of extraRows) extra.set(e.steam_app_id, e);
    wished = wishedIds ?? new Set();
  }

  // 순서는 db/03_recommend.sql이 정한 그대로 둔다
  const items = rows.map((r) => {
    const e = extra.get(r.app_id);
    return {
      appId: r.app_id,
      title: r.title,
      ...toKrFields(e), // titleKr, supportsKr, mature 세 칸이다. 위에서 다시 읽은 값이고, 모르면 null이다
      bannerUrl: e?.banner_url ?? null,
      recPoint: r.rec_point,
      matchPoint: r.match_point,
      discountBonus: r.discount_bonus,
      tagPoint: r.tag_pt,
      companyPoint: r.company_pt,
      reasons: toReasons(r),
      // 추천 후보는 검증된 게임만이라 평가가 늘 있다
      review: { score: r.review, count: r.reviews, adjusted: r.adj_rating },
      // deal은 다른 API와 같은 모양(shapes.ts의 toDeal)으로 만든다.
      // 할인가, 할인율, 최저가 여부, 종료 시각은 추천 결과에서 가져온다.
      // 정가와 할인 페이지 주소는 위에서 다시 읽은 값에서 가져온다.
      // 다음 둘 중 하나면 deal은 null이다.
      // - 위에서 다시 읽을 때 할인 중이 아니었다. 추천 SQL이 끝난 할인이나 0% 할인을 붙여 줘도 여기서 걸러진다
      // - 추천 SQL이 준 할인율(cut)이 비었거나 0이다. 할인 중이 아니면 할인 칸을 비워 주는 추천 SQL도 있어서다
      deal: toDeal({
        deal_itad_id: e?.deal_itad_id ?? null,
        regular_price: e?.regular_price,
        deal_url: e?.deal_url,
        sale_price: r.sale_price,
        discount_rate: r.cut,
        is_lowest: r.lowest,
        expires_at: r.expires_at,
      } as RowDataPacket),
      // 이 사용자의 위시리스트에 있는 게임이면 true다. 사용자는 위에서 확인했으므로 늘 true나 false다
      wishlisted: wishlistedFlag(wished, r.app_id) === true,
    };
  });

  // 추천이 0개면 왜 0개인지 알아본다. 화면은 이 값에 따라 다른 안내 문구를 띄운다.
  // - NO_TASTE: 플레이 기록이 있는 보유 게임이 하나도 없다. 취향을 계산할 재료가 없어서 추천할 수 없다.
  //   보유 게임이 없거나, 게임 정보가 비공개이거나, 가진 게임을 하나도 해 보지 않은 사용자다
  // - NO_MATCH: 플레이 기록은 있는데, 최소 매칭 점수나 할인 조건에 맞는 게임이 없다
  // 추천이 1개 이상이면 null이다. 쪽을 넘겨도 1쪽부터 다시 주므로, 0개는 후보가 하나도 없을 때뿐이다
  let emptyReason: 'NO_TASTE' | 'NO_MATCH' | null = null;
  if (rows.length === 0) {
    // EXISTS는 괄호 안 쿼리에 맞는 줄이 하나라도 있으면 1, 없으면 0이다
    const [[p]] = await db.query<RowDataPacket[]>(
      'SELECT EXISTS (SELECT 1 FROM owned_game WHERE user_id = ? AND playtime_minutes > 0) AS played',
      [userId],
    );
    emptyReason = p.played === 1 ? 'NO_MATCH' : 'NO_TASTE';
  }

  // total은 최소 매칭 점수(50점)와 할인 조건을 넘은 추천 후보 수, page는 실제로 준 쪽이다.
  // 마지막 쪽을 넘겨서 1쪽으로 돌아왔으면 page는 1이다. 추천이 하나도 없으면 total 0, page 1로 답한다
  res.json({
    userId,
    priority,
    page: rows[0]?.rec_page ?? 1,
    total: rows[0]?.rec_total ?? 0,
    count: items.length,
    emptyReason,
    items,
  });
});
