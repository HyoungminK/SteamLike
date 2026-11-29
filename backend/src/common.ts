/**
 * 여러 파일이 함께 쓰는 것을 모은 파일이다.
 *
 * 하는 일
 * 1. MySQL DB에 연결한다. 모든 파일이 여기서 만든 연결 묶음(db)으로 DB를 읽고 쓴다.
 * 2. 오류 응답의 모양을 정하고, 서버 창 오류 줄에 해결 한 마디를 붙인다.
 * 3. 여러 주소가 함께 쓰는 기준(할인을 볼 나라, 할인 중, 검증된 게임)과 값 검사를 둔다.
 * 4. DB에서 읽은 줄을 화면에 보낼 묶음(review, deal, 한국어 상점 정보, 게임 항목, 게임 카드)으로 바꾼다.
 */
import 'dotenv/config';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import mysql, { type RowDataPacket } from 'mysql2/promise';

// ---- DB 연결

// 모든 파일이 함께 쓰는 DB 연결 묶음(pool)이다. 요청이 동시에 와도 서로 기다리지 않게 연결 여러 개를 돌려쓴다.
// 접속 정보는 .env에서만 읽는다. 비밀번호를 저장소에 올리지 않기 위해서다
export const db = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number((process.env.DB_PORT || '').trim() || 3306), // 비어 있으면 MySQL 기본 포트 3306이다
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  // 글자 비교 규칙을 DB 표와 맞춘다. 다르면 추천 SQL에서 'Illegal mix of collations' 오류가 난다
  charset: 'UTF8MB4_0900_AI_CI',
  decimalNumbers: true, // 가격(DECIMAL)을 글자가 아니라 숫자로 받는다
  dateStrings: ['DATE'], // 출시일(DATE)은 '2024-05-06' 같은 글자로 받는다
});

// 오류 하나를 서버 창 한 줄에 넣을 짧은 글로 바꾼다. 오류 코드나 MySQL 오류 번호와 설명의 첫 줄만 쓴다
export function describeError(e: unknown): string {
  const err = e as { code?: unknown; errno?: unknown; message?: unknown };
  const message = typeof err?.message === 'string' ? err.message : String(e);
  let head = '';
  if (typeof err?.code === 'string') head = err.code;
  if (typeof err?.errno === 'number' && err.errno > 0) head = `${head} ${err.errno}`.trim();
  const firstLine = message.split('\n')[0];
  return head === '' ? firstLine : `${head} · ${firstLine}`;
}

// ---- 서버 창 오류 줄에 붙이는 해결 한 마디
// 자주 나는 오류에만 줄 끝에 해결 한 마디를 붙여, 서버 창만 보고도 무엇을 할지 알게 한다

// 바꾸려면: 이 글들을 고친다. (함께 볼 곳: backend/README.md의 "서버 창에 찍히는 줄", "자주 나는 문제")
const NL2SQL_HINT = '.env의 NL2SQL_DB_PASSWORD를 확인하세요. 04를 다시 실행하면 비밀번호가 바뀝니다';
const TEMPORARY_HINT = '그 서비스 쪽 일시 문제입니다. 잠시 후 다시 합니다';

// 오류 코드나 MySQL 오류 번호를 보고 해결 한 마디를 고른다. 모르는 오류면 빈 글자다.
// 1045(계정이나 비밀번호가 틀림)는 질문하기의 nl2sql 계정에서도 나서, 그 계정 이름이 보이면 nl2sql 안내를 준다
export function hintFor(e: unknown): string {
  const err = e as { code?: unknown; errno?: unknown; message?: unknown };
  const code = typeof err?.code === 'string' ? err.code : '';
  const errno = typeof err?.errno === 'number' ? err.errno : 0;
  if (code === 'ECONNREFUSED') return 'MySQL이 켜져 있는지 확인하세요';
  if (code === 'EADDRINUSE') return '다른 창에서 백엔드가 이미 켜져 있습니다. 그 창을 끄세요';
  if (errno === 1045) {
    const nl2sqlUser = (process.env.NL2SQL_DB_USER || '').trim();
    const message = typeof err?.message === 'string' ? err.message : '';
    if (nl2sqlUser !== '' && message.includes(`'${nl2sqlUser}'@`)) return NL2SQL_HINT;
    return '.env의 DB_USER, DB_PASSWORD를 확인하세요';
  }
  if (errno === 1049) return 'DB가 없습니다. db/01 → 02 → 04를 실행하세요';
  if (errno === 1146) return '표가 없습니다. db/01부터 다시 실행하세요';
  return '';
}

// Steam이나 ITAD에 묻다가 실패한 까닭(예: "응답 429")을 보고 해결 한 마디를 고른다. keyName은 그 서비스의 키 이름이다
export function hintForReason(why: string, keyName: 'STEAM_API_KEY' | 'ITAD_API_KEY'): string {
  if (why.includes('API 키 확인 필요')) return `.env의 ${keyName}를 확인하세요`; // Steam은 401과 403을 이 글로 바꿔 둔다
  if (why.includes('응답 없음')) return TEMPORARY_HINT;
  const found = /응답 (\d{3})/.exec(why); // found[1]이 세 자리 상태 코드다
  if (found === null) return '';
  const status = Number(found[1]);
  if (status === 401 || status === 403) return `.env의 ${keyName}를 확인하세요`;
  if (status === 429) return '요청이 너무 많습니다. 잠시 후 저절로 다시 합니다';
  if (status >= 500) return TEMPORARY_HINT;
  return '';
}

// 해결 한 마디를 줄 끝에 붙일 모양으로 만든다. 한 마디가 없으면 빈 글자다
export function withHint(hint: string): string {
  return hint === '' ? '' : ` → 해결: ${hint}`;
}

// 서버를 켤 때 DB에 접속되는지 한 줄로 알린다. 안 돼도 서버는 끄지 않는다. MySQL을 켜면 다음 요청부터 저절로 붙는다
export async function checkDb(): Promise<void> {
  try {
    await db.query('SELECT 1');
    console.log('DB 연결됨');
  } catch (e) {
    console.error(`DB 연결 안 됨: ${describeError(e)}${withHint(hintFor(e))}`);
  }
}

// ---- 오류 응답

/**
 * 화면에 알릴 오류다. throw new ApiError(404, 'GAME_NOT_FOUND', '…')로 던지면 handleError가 그 상태 코드와
 * {"error": 오류 코드, "message": 설명}으로 답한다. 400은 BAD_USER_ID 말고는 모두 BAD_REQUEST 하나를 쓴다.
 */
export class ApiError extends Error {
  status: number; // HTTP 상태 코드다. 400 요청이 잘못됨, 404 없음, 500 서버 오류
  code: string; // 화면이 보고 판단하는 오류 코드다
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// 어느 주소에도 맞지 않는 요청이 마지막에 닿는 곳이다. 404 NOT_FOUND를 handleError로 넘긴다
export const handleNotFound: RequestHandler = (_req, _res, next) => {
  next(new ApiError(404, 'NOT_FOUND', '그런 주소가 없습니다. 주소를 확인하세요.'));
};

// 모든 오류가 마지막에 모이는 곳이다. 예상하지 못한 오류는 서버 창에 한 줄 남기고 화면에는 500만 알린다.
// DB 구조 같은 내부 정보가 새지 않게 하려는 것이다. Express는 매개변수가 넷인 함수만 오류 담당으로 알아봐서 _next를 둔다
export const handleError: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof ApiError) {
    res.status(err.status).json({ error: err.code, message: err.message });
    return;
  }
  // express.json()이 본문을 읽다가 낸 오류다. 끝이 잘린 JSON이나 너무 큰 본문이다
  if (typeof err?.type === 'string' && err.status >= 400 && err.status < 500) {
    res.status(400).json({ error: 'BAD_REQUEST', message: '요청 본문이 올바른 JSON이 아닙니다.' });
    return;
  }
  // 주소의 ? 뒤(검색어 같은 값)는 개인 정보가 섞일 수 있어서 서버 창에 적지 않는다
  console.error(`서버 오류 · ${req.method} ${req.originalUrl.split('?')[0]} · ${describeError(err)}${withHint(hintFor(err))}`);
  res.status(500).json({ error: 'SERVER_ERROR', message: '서버에서 오류가 났습니다. 잠시 후 다시 시도해 주세요.' });
};

// ---- 여러 주소가 함께 쓰는 기준

/** 할인은 한국(KR) Steam 할인만 다룬다. */
// 바꾸려면: 이 값을 고친다. (함께 볼 곳: steam.ts의 GetItems country_code 'KR' 두 곳, DB의 할인 표는 ITAD에서 받은 그 나라 할인만 담음)
export const COUNTRY = 'KR';

/**
 * "할인 중"의 기준이다. 한국 줄이고, 할인율이 0보다 크고, 끝나는 시각을 모르거나 지금보다 뒤다. 할인 표를 d로 붙인 쿼리에 쓴다.
 * 할인 표는 1시간마다 덮어써서 그사이 끝난 할인이 남아 있을 수 있어 끝나는 시각도 본다.
 * 나라 코드는 코드에 정해 둔 값이라 글자로 넣는다. 사용자가 보낸 값은 늘 ? 자리로 넣는다
 */
// 바꾸려면: 이 조건을 고친다. (함께 볼 곳: db/03_recommend.sql의 cand에 있는 같은 할인 조건, docs/api.md의 "할인 중")
export const ON_SALE = `d.country_code = '${COUNTRY}' AND d.discount_rate > 0
  AND (d.expires_at IS NULL OR d.expires_at > NOW())`;

/** 검증된 게임의 기준이다. 리뷰 긍정 80% 이상, 리뷰 500개 이상이다. 리뷰가 몇 개뿐이면 비율이 우연히 높을 수 있어 개수도 본다. */
// 바꾸려면: 이 두 값을 고친다. 추천 SQL에는 @min_score, @min_reviews로 넘어간다. (함께 볼 곳: docs/api.md의 "검증된 게임")
export const MIN_SCORE = 80;
export const MIN_REVIEWS = 500;

/** DB의 INT UNSIGNED 칸(Steam 앱 번호, 리뷰 수, 회사 ID)에 들어갈 수 있는 가장 큰 값이다. */
export const MAX_UINT = 4294967295;

// 평가가 검증된 게임의 기준을 넘는지 본다. 평가를 모르면(null) false다
export function isVerified(review: { score: number; count: number } | null): boolean {
  if (review === null) return false;
  return review.score >= MIN_SCORE && review.count >= MIN_REVIEWS;
}

// ---- 검사: 숫자인가, 범위 안인가

// 글자가 0 이상의 정수면 숫자로, 아니면 null로 준다. "12a", "-1", "1.5", 빈 글자, 두 번 보낸 값(목록)은 null이다
function toWholeNumber(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  return Number(value);
}

// 글자가 0 이상의 숫자(소수도 됨)면 숫자로, 아니면 null로 준다. "1000.5"는 되고 "-1", "1e5"는 안 된다
function toDecimal(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d+(\.\d+)?$/.test(value)) return null;
  return Number(value);
}

// 사용자 번호(userId)를 검사한다. 숫자가 아니면 400 BAD_USER_ID다. 화면은 이 코드를 받으면 기억한 번호를 지운다
export function parseUserId(value: unknown): number {
  const id = toWholeNumber(value);
  if (id === null) throw new ApiError(400, 'BAD_USER_ID', '사용자 번호(userId)는 숫자여야 합니다.');
  return id;
}

// Steam 앱 번호(appId)를 검사한다. 숫자가 아니면 400이다
export function parseAppId(value: unknown): number {
  const id = toWholeNumber(value);
  if (id === null) throw new ApiError(400, 'BAD_REQUEST', '게임 번호(appId)는 숫자여야 합니다.');
  return id;
}

// 쪽 번호(page)를 검사한다. 1 이상의 정수만 받고, 자바스크립트가 정확히 다루지 못하는 아주 큰 정수도 막는다
export function parsePage(value: unknown): number {
  const page = toWholeNumber(value);
  if (page === null || page < 1 || !Number.isSafeInteger(page)) {
    throw new ApiError(400, 'BAD_REQUEST', 'page는 1 이상의 정수여야 합니다.');
  }
  return page;
}

// 가격(원) 조건 하나를 검사한다. 보내지 않았으면 null, 0 이상의 숫자가 아니면 400이다. name은 쿼리 이름이다
export function parsePrice(value: unknown, name: string): number | null {
  if (value === undefined) return null;
  const price = toDecimal(value);
  if (price === null) throw new ApiError(400, 'BAD_REQUEST', `${name}는 숫자(원)여야 합니다.`);
  return price;
}

// 할인율(%) 조건 하나를 검사한다. 보내지 않았으면 null, 0에서 100 사이 숫자가 아니면 400이다
export function parsePercent(value: unknown, name: string): number | null {
  if (value === undefined) return null;
  const rate = toDecimal(value);
  if (rate === null || rate > 100) throw new ApiError(400, 'BAD_REQUEST', `${name}는 0~100 숫자여야 합니다.`);
  return rate;
}

// 검색어(q)를 검사하고 앞뒤 공백을 뗀 1~100자로 돌려준다. 글자를 하나씩 나눠 세어 한글이나 이모지 하나를 한 글자로 센다
export function parseSearch(value: unknown): string {
  let search = '';
  if (typeof value === 'string') search = value.trim();
  if (search === '' || [...search].length > 100) {
    throw new ApiError(400, 'BAD_REQUEST', 'q는 앞뒤 공백을 뺀 1~100자여야 합니다.');
  }
  return search;
}

// 한 쪽에 몇 개를 줄지(limit)와 몇 개를 건너뛸지(offset)를 정한다. 오류로 막지 않고 고쳐 쓴다.
// limit은 없거나 틀리면 20, 100을 넘으면 100이다. offset은 틀리면 0이다
export function parseLimitOffset(q: Record<string, unknown>): { limit: number; offset: number } {
  let limit = toWholeNumber(q.limit);
  // 바꾸려면: 기본값 20과 최댓값 100을 고친다. (함께 볼 곳: GET /deals와 GET /games가 씀, frontend/src/api.js의 limit, docs/api.md)
  if (limit === null || limit < 1) limit = 20;
  if (limit > 100) limit = 100;
  let offset = toWholeNumber(q.offset);
  if (offset === null) offset = 0;
  return { limit, offset };
}

// LIKE에서 %와 _는 "아무 글자"라는 뜻이라 앞에 !를 붙여 보통 글자로 만든다. 그래서 이 모양은 꼭 LIKE ? ESCAPE '!'로 쓴다
function escapeLike(search: string): string {
  return search.replace(/[!%_]/g, '!$&');
}

// 이름 어디에든 검색어가 들어간 것을 찾는 LIKE 모양을 만든다
export function makeContainsPattern(search: string): string {
  return `%${escapeLike(search)}%`;
}

// 이름이 검색어로 시작하는 것을 찾는 LIKE 모양을 만든다
export function makeStartsWithPattern(search: string): string {
  return `${escapeLike(search)}%`;
}

// 글자를 n자까지 자른다. DB 칸 길이를 넘지 않게 할 때 쓴다. 글자 하나씩 나눠 자르므로 한글이나 이모지가 깨지지 않는다
export function cutText(text: string, n: number): string {
  return [...text].slice(0, n).join('');
}

// ---- 화면에 보낼 묶음

/** deal 묶음에 필요한 칸들이다. 할인 표를 d로 붙인 쿼리에 끼워 넣는다. is_lowest는 지금 값이 역대 최저가 이하면 1이다. */
export const DEAL_COLUMNS = `d.itad_game_id AS deal_itad_id, d.regular_price, d.sale_price, d.discount_rate,
  d.sale_price <= d.store_low_price AS is_lowest, d.expires_at, d.deal_url`;

/** 한국어 상점 정보 세 칸이다. 게임 표를 g로 붙인 쿼리에 끼워 넣는다. */
export const KR_COLUMNS = 'g.title_kr, g.supports_kr, g.mature';

// Steam 상점의 게임 페이지 주소를 만든다. 화면의 "Steam에서 보기" 버튼이 연다
export function makeStoreUrl(appId: number): string {
  return `https://store.steampowered.com/app/${appId}/`;
}

// 게임 한 줄의 평가를 review 묶음으로 바꾼다. 점수나 리뷰 수 중 하나라도 비어 있으면 모르는 것이라 null이다
export function toReview(r: RowDataPacket) {
  if (r.steam_review_score === null || r.steam_review_count === null) return null;
  return { score: r.steam_review_score, count: r.steam_review_count };
}

// 할인 칸들을 deal 묶음으로 바꾼다. 할인 중이 아니거나 할인율이 0 이하면 null이다. 화면에 "−%"가 나오지 않게 하려는 것이다
export function toDeal(r: RowDataPacket) {
  if (r.deal_itad_id === null || r.deal_itad_id === undefined) return null;
  if (!(r.discount_rate > 0)) return null;
  return {
    regularPrice: r.regular_price,
    salePrice: r.sale_price,
    discountRate: r.discount_rate,
    isLowest: r.is_lowest === 1, // 역대 최저가를 모르면 false다
    expiresAt: r.expires_at,
    dealUrl: r.deal_url,
  };
}

// DB의 1, 0, NULL을 화면에 보낼 true, false, null로 바꾼다. null은 "모름"이라 false와 뜻이 다르다
function toFlag(value: unknown): boolean | null {
  if (value === 1) return true;
  if (value === 0) return false;
  return null;
}

// 게임 한 줄을 한국어 상점 정보 세 칸(titleKr, supportsKr, mature)으로 바꾼다. 모르면 null이다.
// 줄이 없으면(맞춤 추천에서 추가 정보를 못 찾았을 때) 세 칸 모두 null이다
export function toKoreanFields(r: RowDataPacket | undefined) {
  if (r === undefined) return { titleKr: null, supportsKr: null, mature: null };
  return {
    titleKr: typeof r.title_kr === 'string' ? r.title_kr : null,
    supportsKr: toFlag(r.supports_kr),
    mature: toFlag(r.mature),
  };
}

// 이름 붙은 HTML 표기와 그것이 나타내는 글자다
const HTML_NAMES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

// 글 속의 HTML 표기(&amp;, &#39;, &#x27; 같은 것)를 글자로 되돌린다. 게임 상세의 소개에 쓴다.
// DB를 만들 때 넣은 소개는 HTML 표기로, 서버가 넣은 소개는 글자 그대로 들어 있어서 화면에서 똑같이 보이게 하려는 것이다
export function decodeHtml(text: string): string {
  return text.replace(/&(?:(amp|lt|gt|quot|apos)|#(\d+)|#[xX]([0-9a-fA-F]+));/g, (whole, name, dec, hex) => {
    if (name !== undefined) return HTML_NAMES[name];
    const code = dec !== undefined ? Number(dec) : parseInt(hex, 16);
    const usable = Number.isInteger(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
    if (!usable) return whole; // 글자로 바꿀 수 없는 번호는 그대로 둔다
    return String.fromCodePoint(code);
  });
}

// ---- 한 쪽에 나온 게임들을 쿼리 한 번씩으로 읽기
// 게임마다 따로 묻지 않고 IN (?)으로 한 번에 묻는다. SQL의 ?는 값이 들어갈 빈자리이고, 이 자리에는 목록이 통째로 들어간다.
// 값을 SQL 글에 바로 붙이지 않아야 따옴표 같은 글자에 쿼리가 망가지지 않는다

// 게임들의 태그를 읽는다. 결과는 Steam 앱 번호마다 태그 이름 목록(이름 순)을 담은 Map이다
export async function findTags(appIds: number[]): Promise<Map<number, string[]>> {
  const tags = new Map<number, string[]>();
  if (appIds.length === 0) return tags;
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT gt.steam_app_id, t.tag_name
       FROM game_tag gt JOIN tag t ON t.tag_id = gt.tag_id
      WHERE gt.steam_app_id IN (?)
      ORDER BY t.tag_name`,
    [appIds],
  );
  for (const row of rows) {
    const list = tags.get(row.steam_app_id) ?? [];
    list.push(row.tag_name);
    tags.set(row.steam_app_id, list);
  }
  return tags;
}

// 게임들 중 이 사용자가 가진 게임을 찾는다. 사용자를 보내지 않았으면(null) null이고, 없는 사용자면 빈 Set이다
export async function findOwned(userId: number | null, appIds: number[]): Promise<Set<number> | null> {
  if (userId === null) return null;
  if (appIds.length === 0) return new Set();
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT steam_app_id FROM owned_game WHERE user_id = ? AND steam_app_id IN (?)',
    [userId, appIds],
  );
  return new Set(rows.map((row) => row.steam_app_id as number));
}

// 게임들 중 이 사용자의 위시리스트에 있는 게임을 찾는다. 규칙은 findOwned와 같다
export async function findWishlisted(userId: number | null, appIds: number[]): Promise<Set<number> | null> {
  if (userId === null) return null;
  if (appIds.length === 0) return new Set();
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT steam_app_id FROM wishlist WHERE user_id = ? AND steam_app_id IN (?)',
    [userId, appIds],
  );
  return new Set(rows.map((row) => row.steam_app_id as number));
}

// findOwned의 결과로 게임 하나의 owned 값을 정한다. 사용자를 모르면 null이다
export function isOwned(owned: Set<number> | null, appId: number): boolean | null {
  if (owned === null) return null;
  return owned.has(appId);
}

// findWishlisted의 결과로 게임 하나의 wishlisted 값을 정한다. 규칙은 isOwned와 같다
export function isWishlisted(wished: Set<number> | null, appId: number): boolean | null {
  if (wished === null) return null;
  return wished.has(appId);
}

// Steam 앱 번호들 중 우리 game 표에 이미 있는 것을 찾는다. 불러오기가 처음 보는 게임을 가릴 때와 게임 검색이 쓴다
export async function findGamesInDb(appIds: number[]): Promise<Set<number>> {
  if (appIds.length === 0) return new Set();
  const [rows] = await db.query<RowDataPacket[]>('SELECT steam_app_id FROM game WHERE steam_app_id IN (?)', [appIds]);
  return new Set(rows.map((row) => row.steam_app_id as number));
}

// 게임 한 줄을 할인 목록과 게임 검색의 게임 항목 모양으로 바꾼다. tags는 findTags로 미리 읽어 둔 태그다
export function toGameItem(r: RowDataPacket, tags: Map<number, string[]>) {
  return {
    appId: r.steam_app_id as number,
    itadId: r.itad_game_id as string | null,
    title: r.title as string,
    ...toKoreanFields(r),
    type: r.type as string | null,
    bannerUrl: r.banner_url as string | null,
    review: toReview(r),
    tags: tags.get(r.steam_app_id) ?? [],
    deal: toDeal(r),
  };
}

// 게임 검색의 DB 결과와 질문하기의 게임 카드 모양으로 바꾼다. 게임 항목에 verified, storeUrl, owned, wishlisted를 더한다
export function toGameCard(r: RowDataPacket, tags: Map<number, string[]>, owned: Set<number> | null, wished: Set<number> | null) {
  const item = toGameItem(r, tags);
  return {
    ...item,
    verified: isVerified(item.review),
    storeUrl: makeStoreUrl(r.steam_app_id),
    owned: isOwned(owned, r.steam_app_id),
    wishlisted: isWishlisted(wished, r.steam_app_id),
  };
}
