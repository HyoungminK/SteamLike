/**
 * 화면에서 할인 목록, 맞춤 추천, 위시리스트, 게임 상세를 열면 게임마다 평가와 할인 정보가 붙는다.
 * 그 모양과 기준을 이 파일이 정한다.
 *
 * 하는 일
 * 1. 여러 API가 함께 쓰는 기준을 한곳에 둔다. 할인을 볼 나라와 "검증된 게임"의 기준이다.
 * 2. 주소나 쿼리로 들어온 사용자 번호와 Steam 앱 번호가 숫자인지 검사한다.
 * 3. DB에서 읽은 줄을 명세서의 review 묶음과 deal 묶음 모양으로 바꾼다.
 *
 * 기준과 모양은 docs/api.md의 "모든 API에 공통인 약속"을 따른다.
 */
import type { RowDataPacket } from 'mysql2/promise';
import { ApiError } from './errors';

/** 할인은 한국(KR) Steam 할인만 다룬다. */
export const COUNTRY = 'KR';

/**
 * 검증된 게임의 기준이다. Steam 리뷰 긍정 비율이 80% 이상이고 리뷰가 500개 이상이어야 한다.
 * 리뷰가 몇 개뿐이면 비율이 우연히 높게 나올 수 있어서 개수도 함께 본다.
 */
export const MIN_SCORE = 80;
export const MIN_REVIEWS = 500;

// 정규식은 글자의 모양을 검사하는 식이다.
// /^\d+$/는 "처음부터 끝까지 숫자만"이라는 뜻이다. 그래서 "12a", "-1", "1.5", 빈 글자는 통과하지 못한다
const INTEGER = /^\d+$/;

/**
 * 주소나 쿼리로 들어온 값이 0 이상의 정수인지 검사하고, 숫자로 바꿔 돌려준다.
 * 숫자가 아니면 그 API에 정해진 오류 코드로 400을 낸다.
 * 예를 들어 GET /games/abc 는 BAD_APP_ID, GET /users/abc 는 BAD_USER_ID로 답한다.
 */
export function parseId(value: unknown, code: string, message: string): number {
  if (typeof value !== 'string' || !INTEGER.test(value)) throw new ApiError(400, code, message);
  return Number(value);
}
/** 사용자 번호(userId)를 검사한다. 숫자가 아니면 400 BAD_USER_ID로 답한다. */
export const parseUserId = (value: unknown) =>
  parseId(value, 'BAD_USER_ID', '사용자 번호(userId)는 숫자여야 합니다.');

/**
 * deal 묶음을 만드는 데 필요한 칸 목록이다. 할인 표를 d라는 이름으로 붙인 쿼리에 끼워 넣어 쓴다.
 * is_lowest는 지금 할인가가 Steam 역대 최저가 이하이면 1이 된다.
 */
export const DEAL_COLUMNS = `d.itad_game_id AS deal_itad_id, d.regular_price, d.sale_price, d.discount_rate,
  d.sale_price <= d.store_low_price AS is_lowest, d.expires_at, d.deal_url`;

/**
 * DB의 게임 한 줄을 명세서의 review 묶음으로 바꾼다. score는 리뷰 긍정 비율, count는 리뷰 수다.
 * 둘 중 하나라도 비어 있으면 평가를 모르는 것으로 보고 null을 준다.
 * NULL은 DB에서 "값이 비어 있음"을 뜻하고, 자바스크립트의 null도 같은 뜻이다.
 */
export function toReview(r: RowDataPacket) {
  return r.steam_review_score === null || r.steam_review_count === null
    ? null
    : { score: r.steam_review_score, count: r.steam_review_count };
}

/**
 * DB의 할인 칸들을 명세서의 deal 묶음으로 바꾼다.
 * 할인 표는 LEFT JOIN으로 붙인다. LEFT JOIN은 짝이 없어도 왼쪽 표의 줄을 남기는 연결 방식이다.
 * 그래서 할인하지 않는 게임은 할인 칸이 모두 비어서 온다. 그때는 null을 준다.
 * 화면은 deal이 null이면 할인하지 않는 게임으로 보여 준다.
 */
export function toDeal(r: RowDataPacket) {
  if (r.deal_itad_id === null || r.deal_itad_id === undefined) return null;
  return {
    regularPrice: r.regular_price,
    salePrice: r.sale_price,
    discountRate: r.discount_rate,
    isLowest: r.is_lowest === 1, // 역대 최저가를 모르면 비교 결과가 비어 있어서 false가 된다
    expiresAt: r.expires_at,
    dealUrl: r.deal_url,
  };
}
