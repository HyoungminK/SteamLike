/**
 * 화면에서 맞춤 추천을 열거나 정렬 기준을 바꾸거나 "다른 게임 보기"를 누르면 이 파일이 받는다.
 * 명세는 docs/api.md ③ 맞춤 추천에 있다.
 *
 * 하는 일
 * 1. GET /users/{userId}/recommendations 요청의 정렬 기준(priority)과 쪽(page)을 검사한다.
 * 2. 추천 점수 계산은 db/03_recommend.sql이 모두 한다. 이 파일은 recommend.ts로 실행만 맡긴다.
 * 3. 계산 결과에 없는 배너, 정가, 할인 페이지 주소를 DB에서 한 번 더 읽어 붙인다.
 * 4. 명세서 ③ 맞춤 추천의 응답 모양으로 옮겨 돌려준다.
 */
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import { isPriority, runRecommendQuery, toReasons } from './recommend';
import { ON_SALE, parseUserId, toDeal } from './shapes';

/**
 * 맞춤 추천 주소를 맡는 묶음이다.
 * Router는 주소별 담당을 모아 두는 묶음이다. index.ts가 이 묶음을 서버에 붙인다.
 */
export const recommendationsRouter = Router();

// 쪽 번호를 검사한다. 1 이상의 정수만 받는다.
// 자바스크립트는 아주 큰 정수(약 9천조 이상)를 정확히 다루지 못해서, 그보다 크면 잘못된 값으로 본다.
// 정규식은 글자의 모양을 검사하는 식이다. /^\d+$/는 "처음부터 끝까지 숫자만"이라는 뜻이다.
// 400은 요청이 잘못됐다는 HTTP 상태 코드다. throw로 던지면 errors.ts가 오류 응답을 만든다
function parsePage(value: unknown): number {
  const page = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(page) || page < 1) {
    throw new ApiError(400, 'BAD_PAGE', 'page는 1 이상의 정수여야 합니다.');
  }
  return page;
}

// req는 화면이 보낸 요청, res는 돌려줄 응답이다.
// async와 await: DB 응답처럼 시간이 걸리는 일을 기다렸다가 다음 줄로 넘어가게 한다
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
  const page = req.query.page === undefined ? 1 : parsePage(req.query.page);

  // 없는 사용자면 계산하기 전에 404로 답한다. 쿼리 속 ?는 값이 들어갈 빈자리다
  const [users] = await db.query<RowDataPacket[]>('SELECT 1 FROM steam_user WHERE user_id = ?', [userId]);
  if (users.length === 0) {
    throw new ApiError(404, 'USER_NOT_FOUND', '그런 사용자가 없습니다. /enter로 먼저 입장하세요.');
  }

  // 추천 계산이다. 맞춤 추천은 게임 하나만 보는 것이 아니라서 app은 null로 넘긴다
  const rows = await runRecommendQuery({ userId, priority, app: null, page });

  // 추천 결과에 없는 배너, 정가, 할인 페이지 주소를 추천된 게임들에 대해 한 번에 읽는다.
  // 할인 중인지는 다른 API와 같은 기준(shapes.ts의 ON_SALE)으로 정하고, 게임 표와는 ITAD 게임 ID로 잇는다.
  // 할인 중이 아닌 게임은 할인 칸이 비어서 와서, 아래에서 deal이 null이 된다.
  // Map은 열쇠로 값을 바로 찾는 상자다. Steam 앱 번호로 그 게임의 추가 정보를 바로 찾으려고 쓴다
  const extra = new Map<number, RowDataPacket>();
  if (rows.length > 0) {
    const [extraRows] = await db.query<RowDataPacket[]>(
      `SELECT g.steam_app_id, g.banner_url, d.itad_game_id AS deal_itad_id, d.regular_price, d.deal_url
         FROM game g
         LEFT JOIN discounted_game d ON d.itad_game_id = g.itad_game_id AND ${ON_SALE}
        WHERE g.steam_app_id IN (?)`,
      [rows.map((r) => r.app_id)],
    );
    for (const e of extraRows) extra.set(e.steam_app_id, e);
  }

  // 순서는 db/03_recommend.sql이 정한 그대로 둔다
  const items = rows.map((r) => {
    const e = extra.get(r.app_id);
    return {
      appId: r.app_id,
      title: r.title,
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
    };
  });

  // total은 최소 매칭 점수(50점)를 넘은 추천 후보 수, page는 실제로 준 쪽이다.
  // 마지막 쪽을 넘겨서 1쪽으로 돌아왔으면 page는 1이다. 추천이 하나도 없으면 total 0, page 1로 답한다
  res.json({
    userId,
    priority,
    page: rows[0]?.rec_page ?? 1,
    total: rows[0]?.rec_total ?? 0,
    count: items.length,
    items,
  });
});
