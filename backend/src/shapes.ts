/**
 * 화면에서 할인 목록, 맞춤 추천, 위시리스트, 게임 상세, 게임 검색을 열거나 질문하기 결과가 게임 카드로 나오면
 * 게임마다 평가와 할인 정보가 붙는다.
 * 그 모양과 기준을 이 파일이 정한다.
 *
 * 하는 일
 * 1. 여러 API가 함께 쓰는 기준을 한곳에 둔다. 할인을 볼 나라, "할인 중"의 기준, "검증된 게임"의 기준이다.
 * 2. 주소나 쿼리로 들어온 사용자 번호와 Steam 앱 번호가 숫자인지 검사한다.
 * 3. DB에서 읽은 줄을 명세서의 review 묶음과 deal 묶음 모양으로 바꾼다.
 * 4. ⑤ 할인 게임 목록과 ⑧ 게임 검색이 함께 쓰는 규칙을 둔다. 검색어 검사, 쪽 나누기, 게임 항목 모양이다.
 *    게임 항목 모양(toGameCard)은 ⑦ 질문하기의 games도 쓴다.
 * 5. 한 쪽에 나온 게임들의 태그와, 그 사용자가 가졌는지와 위시리스트에 담았는지와, 우리 game 표에 있는지를
 *    쿼리 한 번씩으로 읽는다.
 * 6. 게임마다 붙는 한국어 상점 정보 세 칸(한국어 이름, 한글 지원, 성인 게임)의 모양과,
 *    ⑤ 할인 게임 목록과 ⑧ 게임 검색의 필터 두 개(koreanOnly, hideMature)를 읽는 규칙을 둔다.
 *
 * 기준과 모양은 docs/api.md의 "모든 API에 공통인 약속"을 따른다.
 */
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';

/** 할인은 한국(KR) Steam 할인만 다룬다. */
export const COUNTRY = 'KR';

/**
 * "할인 중"의 기준이다. 할인 표(discounted_game)를 읽는 API는 모두 이 조건으로 할인 중인지 정한다.
 * 게임 상세, 할인 목록, 위시리스트, 게임 검색, 맞춤 추천의 추가 조회, 질문하기의 게임 카드가 쓴다.
 * 다음 세 가지를 모두 만족해야 할인 중이다.
 * 1. 할인 표에 그 게임의 한국(KR) 줄이 있다
 * 2. 할인율이 0보다 크다. 할인율 0%인 줄은 할인가가 정가와 같아서 할인으로 보지 않는다
 * 3. 끝나는 시각을 모르거나(NULL), 끝나는 시각이 지금(DB의 NOW())보다 뒤다
 *
 * 3번이 필요한 까닭: 할인 표는 할인 갱신(dealRefresh.ts)이 기본 1시간마다 덮어쓴다.
 * 그래서 갱신과 갱신 사이에 끝난 할인은 다음 갱신 때까지 표에 남아 있다.
 * 이 조건이 그런 할인을 걸러서, 끝난 할인이 진행 중처럼 화면에 나가지 않게 한다.
 *
 * 할인 표를 d라는 이름으로 붙인 쿼리에 끼워 넣어 쓴다.
 * 게임 표에 LEFT JOIN으로 붙일 때는 ON 뒤에, 할인 표에서 바로 고를 때는 WHERE에 쓴다.
 * 나라 코드는 ? 자리 대신 글자로 넣었다. 코드에 정해 둔 값이라 사용자 입력이 섞일 일이 없다.
 * 할인 갱신은 이 조건을 쓰지 않는다. 할인 표 자체를 받아서 고치는 쪽이기 때문이다.
 * 맞춤 추천의 점수 계산(db/03_recommend.sql)은 SQL 안에서 할인을 따로 붙인다
 */
export const ON_SALE = `d.country_code = '${COUNTRY}' AND d.discount_rate > 0
  AND (d.expires_at IS NULL OR d.expires_at > NOW())`;

/**
 * 검증된 게임의 기준이다. Steam 리뷰 긍정 비율이 80% 이상이고 리뷰가 500개 이상이어야 한다.
 * 리뷰가 몇 개뿐이면 비율이 우연히 높게 나올 수 있어서 개수도 함께 본다.
 * 맞춤 추천 후보와 할인 목록의 기본 목록은 이 기준으로 거른다.
 * 게임 상세, 게임 검색, 질문하기의 게임 카드는 거르지 않고, 기준을 넘었는지만 verified로 알려 준다.
 */
export const MIN_SCORE = 80;
export const MIN_REVIEWS = 500;

/**
 * DB의 INT UNSIGNED 칸에 들어갈 수 있는 가장 큰 값이다. Steam 앱 번호, 리뷰 수, 회사 ID 칸이 이 모양이다.
 * 이보다 큰 값은 DB에 넣을 수 없고, 그런 Steam 앱 번호의 게임은 DB에 물을 필요도 없이 없다.
 */
export const MAX_UINT = 4294967295;

/**
 * 평가(review 묶음)가 검증된 게임의 기준을 넘는지 알려 준다. 평가를 모르면 false다.
 * ⑥ 게임 상세, ⑦ 질문하기의 games, ⑧ 게임 검색의 verified 칸이 쓴다.
 * (review) => ...는 review를 받아 =>의 오른쪽 값을 돌려주는 짧은 함수다
 */
export const isVerified = (review: { score: number; count: number } | null) =>
  review !== null && review.score >= MIN_SCORE && review.count >= MIN_REVIEWS;

// 정규식은 글자의 모양을 검사하는 식이다.
// /^\d+$/는 "처음부터 끝까지 숫자만"이라는 뜻이다. 그래서 "12a", "-1", "1.5", 빈 글자는 통과하지 못한다
const INTEGER = /^\d+$/;

/**
 * 주소나 쿼리로 들어온 값이 0 이상의 정수인지 검사하고, 숫자로 바꿔 돌려준다.
 * 숫자가 아니면 그 API에 정해진 오류 코드로 400을 낸다. 400은 요청이 잘못됐다는 HTTP 상태 코드다.
 * 예를 들어 GET /games/abc 는 BAD_APP_ID, GET /users/abc 는 BAD_USER_ID로 답한다.
 * throw로 오류를 던지면 errors.ts가 받아서 오류 응답을 만든다.
 */
export function parseId(value: unknown, code: string, message: string): number {
  if (typeof value !== 'string' || !INTEGER.test(value)) throw new ApiError(400, code, message);
  return Number(value);
}
/** 사용자 번호(userId)를 검사한다. 숫자가 아니면 400 BAD_USER_ID로 답한다. */
export const parseUserId = (value: unknown) =>
  parseId(value, 'BAD_USER_ID', '사용자 번호(userId)는 숫자여야 합니다.');

/**
 * 쪽 번호(page)를 검사한다. 1 이상의 정수만 받는다. 맞춤 추천과 내 게임이 같은 규칙으로 쓴다.
 * 0, 음수, 소수, 글자, 빈 값, 같은 이름을 두 번 보낸 값은 400 BAD_PAGE로 답한다.
 * 자바스크립트는 아주 큰 정수(약 9천조 이상)를 정확히 다루지 못해서, 그보다 크면 잘못된 값으로 본다.
 * 보내지 않았을 때의 기본값(1쪽)은 부르는 쪽이 정한다
 */
export function parsePageNumber(value: unknown): number {
  const page = typeof value === 'string' && INTEGER.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(page) || page < 1) {
    throw new ApiError(400, 'BAD_PAGE', 'page는 1 이상의 정수여야 합니다.');
  }
  return page;
}

// NUMBER는 "1000"이나 "1000.5" 같은 0 이상의 숫자를 통과시킨다.
// 음수, 1e5 같은 지수 표기, 빈 글자는 통과하지 못한다
const NUMBER = /^\d+(\.\d+)?$/;

/**
 * 가격(원) 조건 하나를 검사한다. 할인 목록의 maxPrice와 맞춤 추천의 minPrice, maxPrice가 같은 규칙으로 쓴다.
 * 보내지 않았으면 null이다. 0 이상의 숫자가 아니면 400과 함께 code로 받은 오류 코드로 답한다.
 * 오류 코드는 "BAD_" 뒤에 쿼리 이름을 대문자로 쓴 것이다. 예를 들어 maxPrice=abc는 400 BAD_MAX_PRICE다.
 * 같은 이름을 두 번 보내면 글자가 아니라 목록으로 들어와서 역시 400이다
 */
export function parsePriceParam(value: unknown, name: string, code: string): number | null {
  if (value === undefined) return null;
  if (typeof value !== 'string' || !NUMBER.test(value)) throw new ApiError(400, code, `${name}는 숫자(원)여야 합니다.`);
  return Number(value);
}

/**
 * 할인율(%) 조건 하나를 검사한다. 할인 목록의 minDiscount와 맞춤 추천의 minDiscount, maxDiscount가 같은 규칙으로 쓴다.
 * 보내지 않았으면 null이다. 0에서 100 사이 숫자가 아니면 400과 함께 code로 받은 오류 코드로 답한다.
 * 예를 들어 minDiscount=101은 400 BAD_MIN_DISCOUNT다
 */
export function parseRateParam(value: unknown, name: string, code: string): number | null {
  if (value === undefined) return null;
  if (typeof value !== 'string' || !NUMBER.test(value) || Number(value) > 100) {
    throw new ApiError(400, code, `${name}는 0~100 숫자여야 합니다.`);
  }
  return Number(value);
}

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
 * DB의 할인 칸들을 명세서의 deal 묶음으로 바꾼다. 할인 중이 아니면 null을 준다.
 * 할인 표는 ON_SALE 조건으로 LEFT JOIN한다. LEFT JOIN은 짝이 없어도 왼쪽 표의 줄을 남기는 연결 방식이다.
 * 그래서 할인 중이 아닌 게임은 할인 칸이 모두 비어서 온다.
 * 할인율이 비었거나 0 이하여도 null을 준다. 맞춤 추천은 할인율을 추천 SQL의 결과(cut)에서 가져오는데,
 * SQL에 따라 할인 중이 아니면 이 값을 비워 주기 때문이다. 그때 할인율이 빈 deal을 보내면 화면에 "−%"가 나온다.
 * 화면은 deal이 null이면 할인하지 않는 게임으로 보여 준다.
 */
export function toDeal(r: RowDataPacket) {
  if (r.deal_itad_id === null || r.deal_itad_id === undefined) return null;
  // 할인율이 비어 있으면(null) 비교 결과가 거짓이라 여기서 걸린다
  if (!(r.discount_rate > 0)) return null;
  return {
    regularPrice: r.regular_price,
    salePrice: r.sale_price,
    discountRate: r.discount_rate,
    isLowest: r.is_lowest === 1, // 역대 최저가를 모르면 비교 결과가 비어 있어서 false가 된다
    expiresAt: r.expires_at,
    dealUrl: r.deal_url,
  };
}

// ---- 한국어 상점 정보 (한국어 이름, 한글 지원, 성인 게임)

/**
 * 한국어 상점 정보 세 칸을 읽는 칸 목록이다. 게임 표를 g라는 이름으로 붙인 쿼리에 끼워 넣어 쓴다.
 * - title_kr: 한국 Steam 상점에 나오는 이름이다
 * - supports_kr: 한글을 지원하면 1, 안 하면 0이다
 * - mature: 성인 게임이면 1, 아니면 0이다
 * 셋 다 모르면 칸이 비어 있다(NULL). DB를 만들 때 채운 값에 더해, 서버가 게임 정보 받기(itad.ts)와
 * 할인 갱신의 빈 줄 채우기(dealRefresh.ts)로 채운다. title_kr와 supports_kr는 Steam 한국 상점에서, mature는 ITAD에서 받는다.
 * ⑤ 할인 게임 목록은 game 표에 빈칸이 있으면 할인 표의 값으로 메워야 해서 이 목록을 쓰지 않고 따로 적는다
 */
export const KR_COLUMNS = 'g.title_kr, g.supports_kr, g.mature';

/**
 * DB의 0, 1, NULL 칸을 화면에 보낼 false, true, null로 바꾼다. supports_kr(한글 지원)와 mature(성인 게임)에 쓴다.
 * null은 "모름"이라 false와 뜻이 다르다. 0과 1이 아닌 값도 모름으로 본다.
 */
export const toFlag = (v: unknown): boolean | null => (v === 1 ? true : v === 0 ? false : null);

/**
 * 게임 한 줄의 한국어 상점 정보를 화면에 보낼 세 칸으로 바꾼다. 줄에는 title_kr, supports_kr, mature가 있어야 한다.
 * - titleKr: 한국어 상점 이름이다. 모르면 null이다
 * - supportsKr: 한글을 지원하면 true, 안 하면 false, 모르면 null이다
 * - mature: 성인 게임이면 true, 아니면 false, 모르면 null이다
 * 게임이 나오는 응답(할인 목록, 게임 검색, 질문하기의 게임 카드, 게임 상세, 맞춤 추천, 위시리스트, 내 게임)이 모두 쓴다.
 * 줄이 없으면(undefined) 세 칸 모두 null이다. 맞춤 추천에서 추가 조회한 줄을 못 찾았을 때다
 */
export function toKrFields(r: RowDataPacket | undefined) {
  return {
    titleKr: typeof r?.title_kr === 'string' ? r.title_kr : null,
    supportsKr: toFlag(r?.supports_kr),
    mature: toFlag(r?.mature),
  };
}

// decodeHtml이 되돌리는 이름 붙은 표기다. &#39;는 아래의 &#숫자; 규칙으로 되돌린다
const HTML_NAMES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/**
 * 글 속의 HTML 표기를 글자로 되돌린다. ⑥ 게임 상세의 description에 쓴다. DB 값은 바꾸지 않고 응답에서만 되돌린다.
 * DB를 만들 때 넣은 소개는 "&amp;"처럼 HTML 표기로 바뀌어 있고, 서버가 새로 넣는 소개는 글자 그대로다.
 * 화면에서 둘이 똑같이 보이게 하려는 것이다.
 * 되돌리는 것: &amp; &lt; &gt; &quot; &apos; 와, &#39; 같은 &#숫자; 와 &#x16진수; 꼴의 글자 번호다.
 * 한 번만 훑어서 되돌리므로 "&amp;lt;"는 "&lt;"가 되고 "<"까지 가지 않는다.
 * 글자로 바꿀 수 없는 번호(0, 너무 큰 수, 홀로 쓸 수 없는 번호 D800~DFFF)는 그대로 둔다.
 * 정규식은 & 뒤에 위 이름이나 #숫자, #x16진수가 오고 ;로 끝나는 곳을 찾는다
 */
export function decodeHtml(s: string): string {
  return s.replace(/&(?:(amp|lt|gt|quot|apos)|#(\d+)|#[xX]([0-9a-fA-F]+));/g, (whole, name, dec, hex) => {
    if (name !== undefined) return HTML_NAMES[name];
    const code = dec !== undefined ? Number(dec) : parseInt(hex, 16);
    const ok = Number.isInteger(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
    return ok ? String.fromCodePoint(code) : whole;
  });
}

/**
 * ⑤ 할인 게임 목록과 ⑧ 게임 검색의 필터 두 개를 읽는다. all과 같은 규칙이라, 글자 'true'일 때만 켜고
 * 빈 값, 'TRUE', '1', 같은 이름을 두 번 보낸 값처럼 그 밖의 값은 모두 끈 것으로 본다. 오류로 막지 않는다.
 * - koreanOnly: 한글을 지원하는 게임(supports_kr가 1)만 남긴다. 모름(NULL)도 뺀다
 * - hideMature: 성인 게임(mature가 1)을 뺀다. 모름(NULL)은 남긴다
 */
export function parseKrFilters(q: Record<string, unknown>): { koreanOnly: boolean; hideMature: boolean } {
  return { koreanOnly: q.koreanOnly === 'true', hideMature: q.hideMature === 'true' };
}

// ---- ⑤ 할인 게임 목록과 ⑧ 게임 검색이 함께 쓰는 규칙. ③ 맞춤 추천과 ⑦ 질문하기도 일부를 쓴다

/**
 * 검색 칸에 넣은 글자(q)를 검사하고, 앞뒤 공백을 뗀 검색어를 돌려준다.
 * 1자에서 100자까지 받는다. 한글 한 자도 한 글자로 센다.
 * 없거나, 비었거나, 공백뿐이거나, 100자를 넘으면 400 BAD_SEARCH로 답한다.
 * 대소문자와 악센트는 가리지 않는다. DB의 글자 비교 규칙(utf8mb4_0900_ai_ci)이 그렇게 비교한다
 */
export function parseSearch(value: unknown): string {
  const search = typeof value === 'string' ? value.trim() : '';
  if (search === '' || [...search].length > 100) {
    throw new ApiError(400, 'BAD_SEARCH', 'q는 앞뒤 공백을 뺀 1~100자여야 합니다.');
  }
  return search;
}

// LIKE 검색에서 %는 "아무 글자 여러 개", _는 "아무 글자 하나"라는 특별한 뜻이 있다.
// 사용자가 "100%"를 검색하면 % 글자 그대로 찾아야 하므로, 특별한 글자 앞에 !를 붙여 보통 글자로 만든다.
// 그래서 이 모양을 쓰는 쿼리는 꼭 LIKE ? ESCAPE '!'로 써야 한다.
// 표시 글자로 기본값인 역슬래시 대신 !를 고른 덕분에, 사용자가 넣은 역슬래시도 보통 글자로 찾는다.
// 정규식 /[!%_]/g는 !, %, _ 를 모두 찾는다
const escapeLike = (s: string) => s.replace(/[!%_]/g, '!$&');
/** 제목 어디에든 검색어가 들어간 것을 찾는 LIKE 모양이다. LIKE ? ESCAPE '!'와 함께 쓴다. */
export const likeContains = (search: string) => `%${escapeLike(search)}%`;
/** 제목이 검색어로 시작하는 것을 찾는 LIKE 모양이다. LIKE ? ESCAPE '!'와 함께 쓴다. */
export const likeStartsWith = (search: string) => `${escapeLike(search)}%`;

/**
 * 한 쪽에 몇 개를 줄지(limit)와 앞에서 몇 개를 건너뛸지(offset)를 정한다. 오류로 막지 않고 고쳐서 쓴다.
 * ⑤ 할인 게임 목록과 ⑧ 게임 검색이 쓴다. 쪽 번호(page)로 넘기는 API는 위 parsePageNumber를 쓴다.
 * - limit: 보내지 않았거나 숫자가 아니거나 0이면 20개이고, 100을 넘으면 100개로 줄인다
 * - offset: 숫자가 아니면 0이다. 한 쪽이 20개일 때 2쪽을 보려면 offset=20을 보낸다
 */
export function parseLimitOffset(q: Record<string, unknown>): { limit: number; offset: number } {
  let limit = typeof q.limit === 'string' && INTEGER.test(q.limit) ? Number(q.limit) : 20;
  if (limit < 1) limit = 20;
  if (limit > 100) limit = 100;
  const offset = typeof q.offset === 'string' && INTEGER.test(q.offset) ? Number(q.offset) : 0;
  return { limit, offset };
}

/** Steam 상점의 게임 페이지 주소다. 화면의 "Steam에서 보기" 버튼이 이 주소를 연다. */
export const storeUrlOf = (appId: number) => `https://store.steampowered.com/app/${appId}/`;

/**
 * 한 쪽에 나온 게임들의 태그를 쿼리 한 번으로 모두 읽는다. 게임마다 따로 읽으면 게임 수만큼 DB에 물어야 한다.
 * Map은 열쇠로 값을 바로 찾는 상자다. Steam 앱 번호마다 태그 목록을 태그 이름 순으로 담는다.
 * async와 await: DB 응답처럼 시간이 걸리는 일을 기다렸다가 다음 줄로 넘어가게 한다.
 * 그래서 async 함수는 값을 바로 주지 않고 Promise, 곧 "나중에 끝날 일"을 돌려준다
 */
export async function tagsByApp(appIds: number[]): Promise<Map<number, string[]>> {
  const tags = new Map<number, string[]>();
  if (appIds.length === 0) return tags;
  // SQL의 ?는 값이 들어갈 빈자리다. 뒤의 목록 값이 차례로 들어가고, IN (?) 자리에는 목록이 통째로 들어간다.
  // 값을 SQL 글자에 이어 붙이지 않고 ?로 넣어야, 따옴표 같은 글자가 섞인 입력이 와도 쿼리가 다른 뜻으로 바뀌지 않는다.
  // db.query는 [읽은 줄 목록, 칸 정보]를 돌려준다. [rows]는 그중 읽은 줄 목록만 꺼내 담는다는 뜻이다
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT gt.steam_app_id, t.tag_name
       FROM game_tag gt JOIN tag t ON t.tag_id = gt.tag_id
      WHERE gt.steam_app_id IN (?)
      ORDER BY t.tag_name`,
    [appIds],
  );
  for (const t of rows) {
    const list = tags.get(t.steam_app_id) ?? [];
    list.push(t.tag_name);
    tags.set(t.steam_app_id, list);
  }
  return tags;
}

/**
 * 한 쪽에 나온 게임 중 이 사용자가 가진 게임을 쿼리 한 번으로 찾는다.
 * 화면이 목록에 "보유" 배지를 붙일 때 쓴다. 게임마다 따로 물으면 게임 수만큼 DB에 물어야 한다.
 * - userId가 null(보내지 않음)이면 null을 돌려준다. 그러면 항목의 owned도 null이다
 * - 없는 사용자면 가진 게임이 없으므로 빈 Set이 된다. 그러면 모두 false다. ⑥ 게임 상세와 같은 규칙이다
 * Set은 같은 값을 한 번만 담는 상자다. 들어 있는지를 바로 확인할 수 있다
 */
export async function ownedAmong(userId: number | null, appIds: number[]): Promise<Set<number> | null> {
  if (userId === null) return null;
  if (appIds.length === 0) return new Set();
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT steam_app_id FROM owned_game WHERE user_id = ? AND steam_app_id IN (?)',
    [userId, appIds],
  );
  return new Set(rows.map((r) => r.steam_app_id as number));
}

/** ownedAmong의 결과로 항목 하나의 owned 값을 정한다. Steam 앱 번호를 모르는 상품은 가질 수 없으므로 false다. */
export const ownedFlag = (owned: Set<number> | null, appId: number | null) =>
  owned === null ? null : appId !== null && owned.has(appId);

/**
 * 한 쪽에 나온 게임 중 이 사용자의 위시리스트에 있는 게임을 쿼리 한 번으로 찾는다. 위 ownedAmong과 같은 모양이다.
 * 화면이 목록에 "찜함" 표시를 붙일 때 쓴다. ⑥ 게임 상세의 wishlisted와 같은 표(wishlist)를 본다.
 * - userId가 null(보내지 않음)이면 null을 돌려준다. 그러면 항목의 wishlisted도 null이다
 * - 없는 사용자면 위시리스트가 없으므로 빈 Set이 된다. 그러면 모두 false다
 */
export async function wishlistedAmong(userId: number | null, appIds: number[]): Promise<Set<number> | null> {
  if (userId === null) return null;
  if (appIds.length === 0) return new Set();
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT steam_app_id FROM wishlist WHERE user_id = ? AND steam_app_id IN (?)',
    [userId, appIds],
  );
  return new Set(rows.map((r) => r.steam_app_id as number));
}

/** wishlistedAmong의 결과로 항목 하나의 wishlisted 값을 정한다. Steam 앱 번호를 모르는 상품은 위시리스트에 담을 수 없으므로 false다. */
export const wishlistedFlag = (wished: Set<number> | null, appId: number | null) =>
  wished === null ? null : appId !== null && wished.has(appId);

/**
 * Steam 앱 번호들 중 우리 game 표에 이미 있는 것을 쿼리 한 번으로 찾는다. 목록이 비었으면 DB에 묻지 않는다.
 * 불러오기(steamSync.ts)가 처음 보는 게임을 가릴 때와, ⑧ 게임 검색이 ITAD 결과를 고를 때 쓴다.
 */
export async function appsInGame(appIds: number[]): Promise<Set<number>> {
  if (appIds.length === 0) return new Set();
  const [rows] = await db.query<RowDataPacket[]>('SELECT steam_app_id FROM game WHERE steam_app_id IN (?)', [appIds]);
  return new Set(rows.map((r) => r.steam_app_id as number));
}

/**
 * DB의 게임 한 줄을 ⑤ 할인 게임 목록과 ⑧ 게임 검색의 게임 항목 모양으로 바꾼다.
 * 줄에는 steam_app_id, itad_game_id, title, type, banner_url, 평가 칸, 할인 칸(DEAL_COLUMNS),
 * 한국어 상점 정보 칸(title_kr, supports_kr, mature)이 있어야 한다.
 * tags는 tagsByApp으로 미리 읽어 둔 태그다. 태그가 없으면 빈 목록이다
 */
export function toGameItem(r: RowDataPacket, tags: Map<number, string[]>) {
  return {
    appId: r.steam_app_id as number | null, // 할인 목록에서 all=true면 game 표에 없는 상품이라 비어 있을 수 있다
    itadId: r.itad_game_id as string | null,
    title: r.title as string,
    ...toKrFields(r), // titleKr, supportsKr, mature 세 칸이다. 모르면 null이다
    type: r.type as string | null,
    bannerUrl: r.banner_url as string | null,
    review: toReview(r),
    tags: (r.steam_app_id !== null && tags.get(r.steam_app_id)) || [],
    deal: toDeal(r), // 할인 중이 아니면 null이다. 할인 목록에서는 늘 있다
  };
}

/**
 * ⑧ 게임 검색의 DB 결과 항목 모양이다. 위 toGameItem의 칸 뒤에 네 칸을 더한다. ⑦ 질문하기의 games도 같은 모양을 쓴다.
 * - verified: 검증된 게임, 곧 위 MIN_SCORE와 MIN_REVIEWS의 기준을 넘으면 true다
 * - storeUrl: Steam 상점 주소다
 * - owned, wishlisted: ownedAmong, wishlistedAmong으로 미리 읽어 둔 값으로 정한다. 사용자를 모르면 null이다
 * 줄은 game 표의 게임이라 Steam 앱 번호가 늘 있다
 */
export function toGameCard(r: RowDataPacket, tags: Map<number, string[]>, owned: Set<number> | null, wished: Set<number> | null) {
  const item = toGameItem(r, tags);
  return {
    ...item,
    verified: isVerified(item.review),
    storeUrl: storeUrlOf(r.steam_app_id),
    owned: ownedFlag(owned, r.steam_app_id),
    wishlisted: wishlistedFlag(wished, r.steam_app_id),
  };
}
