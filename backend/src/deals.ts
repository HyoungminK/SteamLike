import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';

// ⑤ 할인 게임 목록: GET /deals (docs/api.md ⑤)
export const dealsRouter = Router();

// 검증된 게임 기준 (명세서 '검증된 게임')
const MIN_SCORE = 80;
const MIN_REVIEWS = 500;
const COUNTRY = 'KR';

// 순서마다 ORDER BY. 같은 값끼리의 순서와 마지막 ITAD 번호 순은 명세서대로
const ORDER_BY = {
  discount: 'd.discount_rate DESC, d.sale_price ASC, d.itad_game_id ASC',
  price: 'd.sale_price ASC, d.discount_rate DESC, d.itad_game_id ASC',
  // 끝나는 날을 모르거나 이미 끝난 할인은 맨 뒤 (그들끼리는 ITAD 번호 순)
  ending: `(d.expires_at IS NULL OR d.expires_at <= NOW()) ASC,
           CASE WHEN d.expires_at > NOW() THEN d.expires_at END ASC, d.itad_game_id ASC`,
  // 평점 없는 상품(all=true)은 DESC에서 NULL이 맨 뒤로 간다
  rating: 'g.steam_review_score DESC, g.steam_review_count DESC, d.itad_game_id ASC',
} as const;
type Sort = keyof typeof ORDER_BY;

const isSort = (v: unknown): v is Sort => typeof v === 'string' && Object.hasOwn(ORDER_BY, v);
const NUMBER = /^\d+(\.\d+)?$/;
const INTEGER = /^\d+$/;

dealsRouter.get('/deals', async (req, res) => {
  const q = req.query as Record<string, unknown>;

  // ---- 쿼리 읽기 (빈 값 `?sort=`은 잘못된 값)
  const sort = q.sort === undefined ? 'discount' : q.sort;
  if (!isSort(sort)) {
    throw new ApiError(400, 'BAD_SORT', 'sort는 discount, price, ending, rating 중 하나여야 합니다.');
  }

  // limit: 100을 넘으면 100, 0이거나 숫자가 아니면 20
  let limit = typeof q.limit === 'string' && INTEGER.test(q.limit) ? Number(q.limit) : 20;
  if (limit < 1) limit = 20;
  if (limit > 100) limit = 100;

  // offset: 숫자가 아니면 0
  const offset = typeof q.offset === 'string' && INTEGER.test(q.offset) ? Number(q.offset) : 0;

  const where: string[] = ['d.country_code = ?'];
  const params: unknown[] = [COUNTRY];

  const all = q.all === 'true';
  if (!all) {
    where.push('g.steam_review_score >= ? AND g.steam_review_count >= ?');
    params.push(MIN_SCORE, MIN_REVIEWS);
  }

  if (q.tag !== undefined) {
    // tag는 명세서에 오류 코드가 없다. 맞는 태그가 없으면 빈 목록이 된다
    where.push(`EXISTS (SELECT 1 FROM game_tag gt JOIN tag t ON t.tag_id = gt.tag_id
                         WHERE gt.steam_app_id = g.steam_app_id AND t.tag_name = ?)`);
    params.push(String(q.tag));
  }

  if (q.maxPrice !== undefined) {
    if (typeof q.maxPrice !== 'string' || !NUMBER.test(q.maxPrice)) {
      throw new ApiError(400, 'BAD_MAX_PRICE', 'maxPrice는 숫자(원)여야 합니다.');
    }
    where.push('d.sale_price <= ?');
    params.push(Number(q.maxPrice));
  }

  if (q.minDiscount !== undefined) {
    if (typeof q.minDiscount !== 'string' || !NUMBER.test(q.minDiscount) || Number(q.minDiscount) > 100) {
      throw new ApiError(400, 'BAD_MIN_DISCOUNT', 'minDiscount는 0~100 숫자여야 합니다.');
    }
    where.push('d.discount_rate >= ?');
    params.push(Number(q.minDiscount));
  }

  if (q.excludeOwnedBy !== undefined) {
    if (typeof q.excludeOwnedBy !== 'string' || !INTEGER.test(q.excludeOwnedBy)) {
      throw new ApiError(400, 'BAD_USER_ID', 'excludeOwnedBy는 사용자 번호(숫자)여야 합니다.');
    }
    where.push(`NOT EXISTS (SELECT 1 FROM owned_game o
                             WHERE o.user_id = ? AND o.steam_app_id = g.steam_app_id)`);
    params.push(Number(q.excludeOwnedBy));
  }

  // ---- DB 읽기. 할인 중인지는 discounted_game의 KR 줄로만, game과는 itad_game_id로 잇는다
  // 기본은 game에 있는 검증된 게임만, all=true면 game에 없는 상품(DLC·묶음 등)까지
  const from = `FROM discounted_game d
                ${all ? 'LEFT JOIN' : 'JOIN'} game g ON g.itad_game_id = d.itad_game_id
               WHERE ${where.join(' AND ')}`;

  const [[countRows], [rows]] = await Promise.all([
    db.query<RowDataPacket[]>(`SELECT COUNT(*) AS total ${from}`, params),
    db.query<RowDataPacket[]>(
      `SELECT g.steam_app_id, d.itad_game_id,
              COALESCE(g.title, d.title) AS title, COALESCE(g.type, d.type) AS type,
              COALESCE(g.banner_url, d.image_url) AS banner_url,
              g.steam_review_score, g.steam_review_count,
              d.regular_price, d.sale_price, d.discount_rate,
              d.sale_price <= d.store_low_price AS is_lowest,
              d.expires_at, d.deal_url
         ${from}
        ORDER BY ${ORDER_BY[sort]}
        LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    ),
  ]);

  // 태그: 이번 쪽 게임들의 태그를 한 번에 (가나다 순)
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

  // ---- 명세서 모양으로 옮기기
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
      review:
        r.steam_review_score === null || r.steam_review_count === null
          ? null
          : { score: r.steam_review_score, count: r.steam_review_count },
      tags: (r.steam_app_id !== null && tagsByApp.get(r.steam_app_id)) || [],
      deal: {
        regularPrice: r.regular_price,
        salePrice: r.sale_price,
        discountRate: r.discount_rate,
        isLowest: r.is_lowest === 1, // 최저가를 모르면(NULL) false
        expiresAt: r.expires_at,
        dealUrl: r.deal_url,
      },
    })),
  });
});
