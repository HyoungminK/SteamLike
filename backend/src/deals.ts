/**
 * 화면에서 할인 목록을 열거나 검색어, 정렬, 필터를 바꾸면 이 파일이 받는다.
 * 명세는 docs/api.md ⑤ 할인 게임 목록에 있다.
 *
 * 하는 일
 * 1. GET /deals 요청의 쿼리(정렬, 쪽, 태그, 제목 검색, 최고 가격, 최소 할인율 등)를 검사한다.
 * 2. 한국 Steam 할인 중 조건에 맞는 것을 DB에서 골라, 정한 순서로 한 쪽만큼 읽는다.
 * 3. 조건에 맞는 전체 개수(total)도 함께 센다. 화면이 쪽 이동 단추를 그릴 때 쓴다.
 * 4. 게임마다 평가, 태그, 할인 정보를 붙여 돌려준다.
 *
 * 할인 정보는 할인 갱신(dealRefresh.ts)이 기본 1시간마다 ITAD에서 받아 둔 것이다.
 */
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import { COUNTRY, DEAL_COLUMNS, MIN_REVIEWS, MIN_SCORE, parseUserId, toDeal, toReview } from './shapes';

/**
 * 할인 목록 주소를 맡는 묶음이다.
 * Router는 주소별 담당을 모아 두는 묶음이다. index.ts가 이 묶음을 서버에 붙인다.
 */
export const dealsRouter = Router();

// 정렬 이름마다 DB에 줄 정렬 순서다. 값이 같은 할인끼리는 명세서대로 다음 기준으로 가르고,
// 마지막에는 ITAD 게임 ID 순으로 둔다. 그래야 같은 요청에 늘 같은 순서가 나와서, 쪽을 넘겨도 겹치거나 빠지지 않는다
const ORDER_BY = {
  discount: 'd.discount_rate DESC, d.sale_price ASC, d.itad_game_id ASC',
  price: 'd.sale_price ASC, d.discount_rate DESC, d.itad_game_id ASC',
  // 끝나는 시각을 모르거나 이미 끝난 할인은 맨 뒤로 보낸다. 그들끼리는 ITAD 게임 ID 순이다
  ending: `(d.expires_at IS NULL OR d.expires_at <= NOW()) ASC,
           CASE WHEN d.expires_at > NOW() THEN d.expires_at END ASC, d.itad_game_id ASC`,
  // 평가가 없는 상품은 all=true일 때만 나온다. 높은 순(DESC)으로 정렬하면 비어 있는 값(NULL)은 맨 뒤로 간다
  rating: 'g.steam_review_score DESC, g.steam_review_count DESC, d.itad_game_id ASC',
} as const;
type Sort = keyof typeof ORDER_BY;

// 보낸 sort 값이 위 네 가지 중 하나인지 확인한다
const isSort = (v: unknown): v is Sort => typeof v === 'string' && Object.hasOwn(ORDER_BY, v);
// 정규식은 글자의 모양을 검사하는 식이다.
// NUMBER는 "1000"이나 "1000.5" 같은 0 이상의 숫자를, INTEGER는 소수점 없는 0 이상의 정수를 통과시킨다
const NUMBER = /^\d+(\.\d+)?$/;
const INTEGER = /^\d+$/;

// req는 화면이 보낸 요청, res는 돌려줄 응답이다.
// async와 await: DB 응답처럼 시간이 걸리는 일을 기다렸다가 다음 줄로 넘어가게 한다
dealsRouter.get('/deals', async (req, res) => {
  const q = req.query as Record<string, unknown>; // 쿼리는 주소 뒤의 ?sort=price&limit=20 같은 부분이다

  // ---- 쿼리 읽기
  // 정렬이다. 보내지 않으면 할인율 순이다. ?sort= 처럼 빈 값을 보내면 잘못된 값으로 본다.
  // 400은 요청이 잘못됐다는 HTTP 상태 코드다. throw로 던지면 errors.ts가 오류 응답을 만든다
  const sort = q.sort === undefined ? 'discount' : q.sort;
  if (!isSort(sort)) {
    throw new ApiError(400, 'BAD_SORT', 'sort는 discount, price, ending, rating 중 하나여야 합니다.');
  }

  // 한 쪽에 몇 개를 줄지 정한다. 오류로 막지 않고 고쳐서 쓴다.
  // 보내지 않았거나 숫자가 아니거나 0이면 20개이고, 100을 넘으면 100개로 줄인다
  let limit = typeof q.limit === 'string' && INTEGER.test(q.limit) ? Number(q.limit) : 20;
  if (limit < 1) limit = 20;
  if (limit > 100) limit = 100;

  // 앞에서 몇 개를 건너뛸지 정한다. 한 쪽이 20개일 때 2쪽을 보려면 offset=20을 보낸다. 숫자가 아니면 0이다
  const offset = typeof q.offset === 'string' && INTEGER.test(q.offset) ? Number(q.offset) : 0;

  // 아래 조건들을 모아 WHERE 절을 만든다.
  // where에는 조건 글을, params에는 그 조건의 ? 자리에 들어갈 값을 같은 순서로 쌓는다.
  // SQL의 ?는 값이 들어갈 빈자리다. 값을 글자로 이어 붙이지 않아야,
  // 검색어에 따옴표 같은 글자가 섞여도 쿼리가 망가지거나 다른 뜻으로 바뀌지 않는다
  const where: string[] = ['d.country_code = ?'];
  const params: unknown[] = [COUNTRY];

  // 기본은 검증된 게임만 보여 준다. 리뷰 긍정 80% 이상이고 리뷰가 500개 이상인 게임이다.
  // all=true면 기준에 못 미치는 게임과 DLC, 묶음 상품까지 모두 보여 준다
  const all = q.all === 'true';
  if (!all) {
    where.push('g.steam_review_score >= ? AND g.steam_review_count >= ?');
    params.push(MIN_SCORE, MIN_REVIEWS);
  }

  if (q.tag !== undefined) {
    // 태그 필터다. 명세서에 이 값의 오류 코드가 없어서, 없는 태그를 보내면 오류 대신 빈 목록이 된다
    where.push(`EXISTS (SELECT 1 FROM game_tag gt JOIN tag t ON t.tag_id = gt.tag_id
                         WHERE gt.steam_app_id = g.steam_app_id AND t.tag_name = ?)`);
    params.push(String(q.tag));
  }

  if (q.q !== undefined) {
    // 제목 검색이다. 응답의 title과 같은 값에서 찾는다.
    // game 표의 이름이 있으면 그 이름이고, 없으면 할인 정보에 붙은 이름이다.
    // 앞뒤 공백을 뗀 뒤 1자에서 100자까지 받는다. 한글 한 자도 한 글자로 센다.
    // 대소문자와 악센트는 가리지 않는다. DB의 글자 비교 규칙(utf8mb4_0900_ai_ci)이 그렇게 비교한다
    const search = typeof q.q === 'string' ? q.q.trim() : '';
    if (search === '' || [...search].length > 100) {
      throw new ApiError(400, 'BAD_SEARCH', 'q는 앞뒤 공백을 뺀 1~100자여야 합니다.');
    }
    // LIKE 검색에서 %는 "아무 글자 여러 개", _는 "아무 글자 하나"라는 특별한 뜻이 있다.
    // 사용자가 "100%"를 검색하면 % 글자 그대로 찾아야 하므로, 특별한 글자 앞에 !를 붙여 보통 글자로 만든다.
    // 표시 글자로 기본값인 역슬래시 대신 !를 고른 덕분에, 사용자가 넣은 역슬래시도 보통 글자로 찾는다.
    // 정규식 /[!%_]/g는 !, %, _ 를 모두 찾는다
    where.push(`COALESCE(g.title, d.title) LIKE ? ESCAPE '!'`);
    params.push(`%${search.replace(/[!%_]/g, '!$&')}%`);
  }

  if (q.maxPrice !== undefined) {
    // 최고 가격(원)이다. 할인가가 이 값 이하인 할인만 남긴다
    if (typeof q.maxPrice !== 'string' || !NUMBER.test(q.maxPrice)) {
      throw new ApiError(400, 'BAD_MAX_PRICE', 'maxPrice는 숫자(원)여야 합니다.');
    }
    where.push('d.sale_price <= ?');
    params.push(Number(q.maxPrice));
  }

  if (q.minDiscount !== undefined) {
    // 최소 할인율(%)이다. 0에서 100 사이 숫자만 받는다
    if (typeof q.minDiscount !== 'string' || !NUMBER.test(q.minDiscount) || Number(q.minDiscount) > 100) {
      throw new ApiError(400, 'BAD_MIN_DISCOUNT', 'minDiscount는 0~100 숫자여야 합니다.');
    }
    where.push('d.discount_rate >= ?');
    params.push(Number(q.minDiscount));
  }

  if (q.excludeOwnedBy !== undefined) {
    // 이 사용자가 이미 가진 게임은 뺀다. "내가 안 가진 할인 게임만 보기"에 쓴다
    const ownerId = parseUserId(q.excludeOwnedBy);
    where.push(`NOT EXISTS (SELECT 1 FROM owned_game o
                             WHERE o.user_id = ? AND o.steam_app_id = g.steam_app_id)`);
    params.push(ownerId);
  }

  // ---- DB 읽기
  // 할인 표(d)에 게임 표(g)를 ITAD 게임 ID로 잇는다. 할인 중인지는 할인 표의 한국 줄로만 정한다.
  // 기본은 JOIN이라 game 표에 있는 게임만 남는다. 검증 기준도 game 표의 평가로 거른다.
  // all=true면 LEFT JOIN이라, game 표에 없는 DLC나 묶음 상품도 할인 정보만으로 나온다
  const from = `FROM discounted_game d
                ${all ? 'LEFT JOIN' : 'JOIN'} game g ON g.itad_game_id = d.itad_game_id
               WHERE ${where.join(' AND ')}`;

  // Promise.all은 여러 일을 동시에 시작하고, 모두 끝날 때까지 기다린다.
  // 전체 개수 세기와 이번 쪽 읽기는 서로 기다릴 필요가 없어서 함께 보낸다
  const [[countRows], [rows]] = await Promise.all([
    db.query<RowDataPacket[]>(`SELECT COUNT(*) AS total ${from}`, params),
    db.query<RowDataPacket[]>(
      `SELECT g.steam_app_id, d.itad_game_id,
              COALESCE(g.title, d.title) AS title, COALESCE(g.type, d.type) AS type,
              COALESCE(g.banner_url, d.image_url) AS banner_url,
              g.steam_review_score, g.steam_review_count,
              ${DEAL_COLUMNS}
         ${from}
        ORDER BY ${ORDER_BY[sort]}
        LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    ),
  ]);

  // 이번 쪽 게임들의 태그를 쿼리 한 번으로 모두 읽는다. 게임마다 따로 읽으면 게임 수만큼 DB에 물어야 한다.
  // game 표에 없는 상품은 Steam 앱 번호가 없어서 태그도 없다.
  // Map은 열쇠로 값을 바로 찾는 상자다. 여기서는 Steam 앱 번호마다 태그 목록을 가나다 순으로 담는다
  const appIds = rows.map((r) => r.steam_app_id).filter((id) => id !== null);
  const tagsByApp = new Map<number, string[]>();
  if (appIds.length > 0) {
    const [tagRows] = await db.query<RowDataPacket[]>(
      `SELECT gt.steam_app_id, t.tag_name
         FROM game_tag gt JOIN tag t ON t.tag_id = gt.tag_id
        WHERE gt.steam_app_id IN (?)
        ORDER BY t.tag_name`,
      [appIds],
    );
    for (const t of tagRows) {
      const list = tagsByApp.get(t.steam_app_id) ?? [];
      list.push(t.tag_name);
      tagsByApp.set(t.steam_app_id, list);
    }
  }

  // ---- 명세서 ⑤의 응답 모양으로 옮기기
  res.json({
    total: countRows[0].total,
    limit,
    offset,
    sort,
    items: rows.map((r) => ({
      appId: r.steam_app_id,
      itadId: r.itad_game_id,
      title: r.title,
      type: r.type,
      bannerUrl: r.banner_url,
      review: toReview(r),
      tags: (r.steam_app_id !== null && tagsByApp.get(r.steam_app_id)) || [], // 태그가 없으면 빈 목록이다
      deal: toDeal(r), // 할인 목록이라서 늘 있다
    })),
  });
});
