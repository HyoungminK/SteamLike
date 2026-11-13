/**
 * 화면에서 할인 목록을 열거나 검색어, 정렬, 필터를 바꾸면 이 파일이 받는다.
 * 명세는 docs/api.md ⑤ 할인 게임 목록에 있다.
 *
 * 하는 일
 * 1. GET /deals 요청의 쿼리(정렬, 쪽, 태그, 제목 검색, 최고 가격, 최소 할인율 등)를 검사한다.
 * 2. 지금 할인 중인 한국 Steam 할인 중 조건에 맞는 것을 DB에서 골라, 정한 순서로 한 쪽만큼 읽는다.
 *    "할인 중"의 기준은 shapes.ts의 ON_SALE이다. 할인율 0%이거나 이미 끝난 할인은 나오지 않는다.
 * 3. 조건에 맞는 전체 개수(total)도 같은 기준으로 함께 센다. 화면이 쪽 이동 단추를 그릴 때 쓴다.
 * 4. 게임마다 평가, 태그, 할인 정보를 붙여 돌려준다.
 * 5. userId를 보내면 게임마다 그 사용자가 가진 게임인지(owned)도 붙인다. 화면은 "보유" 배지를 단다.
 *
 * 할인 정보는 할인 갱신(dealRefresh.ts)이 기본 1시간마다 ITAD에서 받아 둔 것이다.
 * 검색어 검사, 쪽 나누기, 게임 항목 모양은 게임 검색(search.ts)과 같은 것을 shapes.ts에서 가져다 쓴다.
 */
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import {
  DEAL_COLUMNS, MIN_REVIEWS, MIN_SCORE, ON_SALE, likeContains, ownedAmong, ownedFlag, parsePage, parseSearch,
  parseUserId, tagsByApp, toGameItem,
} from './shapes';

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
  // 끝나는 시각을 모르는 할인은 맨 뒤로 보낸다. 그들끼리는 ITAD 게임 ID 순이다.
  // 이미 끝난 할인은 ON_SALE 조건이 목록에서 빼므로 여기서 따로 다루지 않는다
  ending: 'd.expires_at IS NULL ASC, d.expires_at ASC, d.itad_game_id ASC',
  // 평가가 없는 상품은 all=true일 때만 나온다. 높은 순(DESC)으로 정렬하면 비어 있는 값(NULL)은 맨 뒤로 간다
  rating: 'g.steam_review_score DESC, g.steam_review_count DESC, d.itad_game_id ASC',
} as const;
// Sort는 discount, price, ending, rating 네 이름 중 하나만 될 수 있는 값의 모양이다
type Sort = keyof typeof ORDER_BY;

// 보낸 sort 값이 위 네 가지 중 하나인지 확인한다.
// (v) => ...는 v를 받아 =>의 오른쪽 값을 돌려주는 짧은 함수다.
// v is Sort는 true를 돌려주면 그 뒤로 v를 정렬 이름으로 믿고 써도 된다는 표시다
const isSort = (v: unknown): v is Sort => typeof v === 'string' && Object.hasOwn(ORDER_BY, v);
// 정규식은 글자의 모양을 검사하는 식이다. NUMBER는 "1000"이나 "1000.5" 같은 0 이상의 숫자를 통과시킨다
const NUMBER = /^\d+(\.\d+)?$/;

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

  // 한 쪽에 몇 개를 줄지(limit)와 앞에서 몇 개를 건너뛸지(offset)다. 규칙은 shapes.ts의 parsePage에 있다.
  // { limit, offset } = ...는 돌려받은 묶음의 두 칸을 같은 이름의 변수 두 개에 나눠 담는다는 뜻이다
  const { limit, offset } = parsePage(q);

  // 보유 표시를 붙일 사용자다. 보내지 않아도 된다. 숫자가 아니면 excludeOwnedBy와 같은 400 BAD_USER_ID로 답한다
  const userId = q.userId === undefined ? null : parseUserId(q.userId);

  // 아래 조건들을 모아 WHERE 절을 만든다.
  // where에는 조건 글을, params에는 그 조건의 ? 자리에 들어갈 값을 같은 순서로 쌓는다.
  // SQL의 ?는 값이 들어갈 빈자리다. 값을 글자로 이어 붙이지 않아야,
  // 검색어에 따옴표 같은 글자가 섞여도 쿼리가 망가지거나 다른 뜻으로 바뀌지 않는다.
  // 첫 조건은 "할인 중"의 기준(shapes.ts의 ON_SALE)이다. ? 자리가 없어서 params에 넣을 값도 없다
  const where: string[] = [ON_SALE];
  const params: unknown[] = [];

  // 기본은 검증된 게임만 보여 준다. 리뷰 긍정 80% 이상이고 리뷰가 500개 이상인 게임이다.
  // 맞춤 추천 후보와 같은 기준이다. ⑧ 게임 검색은 이 기준으로 거르지 않는다.
  // all=true면 검증된 게임이 아닌 게임과 DLC, 묶음 상품까지 모두 보여 준다
  const all = q.all === 'true';
  if (!all) {
    where.push('g.steam_review_score >= ? AND g.steam_review_count >= ?');
    params.push(MIN_SCORE, MIN_REVIEWS);
  }

  if (q.tag !== undefined) {
    // 태그 필터다. 명세서에 이 값의 오류 코드가 없어서, 없는 태그를 보내면 오류 대신 빈 목록이 된다.
    // EXISTS는 괄호 안 쿼리에 맞는 줄이 하나라도 있으면 참이다. 이 게임에 그 태그가 붙어 있는지 본다
    where.push(`EXISTS (SELECT 1 FROM game_tag gt JOIN tag t ON t.tag_id = gt.tag_id
                         WHERE gt.steam_app_id = g.steam_app_id AND t.tag_name = ?)`);
    params.push(String(q.tag));
  }

  if (q.q !== undefined) {
    // 제목 검색이다. 응답의 title과 같은 값에서 찾는다.
    // game 표의 이름이 있으면 그 이름이고, 없으면 할인 정보에 붙은 이름이다.
    // COALESCE는 앞의 값이 비어 있으면 뒤의 값을 쓴다.
    // 검색어 검사(1~100자)와 %, _ 를 글자 그대로 찾는 방법은 ⑧ 게임 검색과 같은 shapes.ts의 함수를 쓴다
    const search = parseSearch(q.q);
    where.push(`COALESCE(g.title, d.title) LIKE ? ESCAPE '!'`);
    params.push(likeContains(search));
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
  // 할인 표(d)에 게임 표(g)를 ITAD 게임 ID로 잇는다. 할인 중인지는 위 WHERE의 ON_SALE로 정한다.
  // 전체 개수(total)와 이번 쪽이 같은 from을 쓰므로, 끝난 할인은 목록에도 개수에도 들어가지 않는다.
  // 기본은 JOIN이라 game 표에 있는 게임만 남는다. 검증된 게임인지도 game 표의 평가로 거른다.
  // LEFT JOIN은 짝이 없어도 왼쪽 표의 줄을 남기는 연결 방식이다.
  // 그래서 all=true면 game 표에 없는 DLC나 묶음 상품도 할인 정보만으로 나온다
  const from = `FROM discounted_game d
                ${all ? 'LEFT JOIN' : 'JOIN'} game g ON g.itad_game_id = d.itad_game_id
               WHERE ${where.join(' AND ')}`;

  // Promise.all은 여러 일을 동시에 시작하고, 모두 끝날 때까지 기다린다.
  // 전체 개수 세기와 이번 쪽 읽기는 서로 기다릴 필요가 없어서 함께 보낸다.
  // [[countRows], [rows]]는 두 쿼리 결과에서 각각 첫 칸, 곧 읽은 줄 목록만 꺼내 담는다는 뜻이다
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

  // 이번 쪽 게임들의 태그와 보유 여부를 쿼리 한 번씩으로 읽는다. 게임마다 따로 읽으면 게임 수만큼 DB에 물어야 한다.
  // game 표에 없는 상품은 Steam 앱 번호가 없어서 태그도 없고, 가질 수도 없다
  const appIds = rows.map((r) => r.steam_app_id).filter((id) => id !== null);
  const [tags, owned] = await Promise.all([tagsByApp(appIds), ownedAmong(userId, appIds)]);

  // ---- 명세서 ⑤ 할인 게임 목록의 응답 모양으로 옮기기. 게임 항목 모양은 shapes.ts의 toGameItem이 정한다.
  // ...toGameItem(r, tags)는 toGameItem이 만든 칸을 그대로 펼쳐 넣는다는 뜻이다. 그 뒤에 owned를 더한다
  res.json({
    total: countRows[0].total,
    limit,
    offset,
    sort,
    items: rows.map((r) => ({
      ...toGameItem(r, tags),
      // userId를 보냈으면 그 사용자가 가진 게임인지다. 없는 사용자면 모두 false, 보내지 않았으면 null이다
      owned: ownedFlag(owned, r.steam_app_id),
    })),
  });
});
