import type { RowDataPacket } from 'mysql2/promise';
import { ApiError } from './errors';

// 여러 API가 함께 쓰는 기준과 모양 (docs/api.md '모든 API에 공통인 약속')

// 할인은 한국(KR) Steam 할인만
export const COUNTRY = 'KR';

// 검증된 게임: Steam 긍정 80% 이상 + 리뷰 500개 이상
export const MIN_SCORE = 80;
export const MIN_REVIEWS = 500;

// 주소 안 번호(userId, appId) 검사: 숫자가 아니면 그 API의 오류 코드
const INTEGER = /^\d+$/;
export function parseId(value: unknown, code: string, message: string): number {
  if (typeof value !== 'string' || !INTEGER.test(value)) throw new ApiError(400, code, message);
  return Number(value);
}
export const parseUserId = (value: unknown) =>
  parseId(value, 'BAD_USER_ID', '사용자 번호(userId)는 숫자여야 합니다.');

// discounted_game d를 붙인 쿼리에서 deal 묶음에 필요한 칸
export const DEAL_COLUMNS = `d.itad_game_id AS deal_itad_id, d.regular_price, d.sale_price, d.discount_rate,
  d.sale_price <= d.store_low_price AS is_lowest, d.expires_at, d.deal_url`;

// 공통 review 묶음. 평가 정보가 없으면 null
export function toReview(r: RowDataPacket) {
  return r.steam_review_score === null || r.steam_review_count === null
    ? null
    : { score: r.steam_review_score, count: r.steam_review_count };
}

// 공통 deal 묶음. LEFT JOIN으로 할인 줄이 없으면 null
export function toDeal(r: RowDataPacket) {
  if (r.deal_itad_id === null || r.deal_itad_id === undefined) return null;
  return {
    regularPrice: r.regular_price,
    salePrice: r.sale_price,
    discountRate: r.discount_rate,
    isLowest: r.is_lowest === 1, // 최저가를 모르면(NULL) false
    expiresAt: r.expires_at,
    dealUrl: r.deal_url,
  };
}
