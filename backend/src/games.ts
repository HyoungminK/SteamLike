/**
 * 게임을 보여 주는 주소 세 개를 맡는다.
 *
 * 하는 일
 * 1. GET /deals: 지금 할인 중인 한국 Steam 할인을 조건에 맞게 골라 한 쪽씩 준다. 기본은 검증된 게임만이다.
 * 2. GET /games/{appId}: 게임 하나의 자세한 정보를 준다. DB에 없거나 받은 지 7일이 지났으면 ITAD와 Steam에서 받아 넣는다.
 * 3. GET /games?q=: 이름으로 게임을 찾는다. 먼저 DB에서 찾고, 하나도 없거나 "더 찾기"(source=itad)면 ITAD에서 찾는다.
 * 4. userId를 보내면 게임마다 그 사용자가 가졌는지(owned)와 위시리스트에 담았는지(wishlisted)를 붙인다.
 */
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import {
  ApiError, db, DEAL_COLUMNS, decodeHtml, describeError, findGamesInDb, findOwned, findTags, findWishlisted, hintFor,
  hintForReason, isOwned, isVerified, isWishlisted, KR_COLUMNS, makeContainsPattern, makeStartsWithPattern, makeStoreUrl,
  MAX_UINT, MIN_REVIEWS, MIN_SCORE, ON_SALE, parseAppId, parseKoreanFilters, parseLimitOffset, parsePercent, parsePrice,
  parseSearch, parseUserId, toDeal, toGameCard, toGameItem, toKoreanFields, toReview, withHint,
} from './common';
import { fetchGameInfo, hasItadKey, INFO_DAYS, lookupSteamApps, pickAsset, searchTitles } from './itad';
import { isDbError, runMatchQuery, toReasons } from './recommend';
import { userExists } from './user';

/** 할인 목록, 게임 상세, 게임 검색 주소를 맡는 묶음이다. index.ts가 서버에 붙인다. */
export const gamesRouter = Router();

// ---- 할인 목록 GET /deals

// 할인 목록의 정렬 이름마다 DB에 줄 정렬 순서다. 값이 같으면 다음 기준으로 가르고, 마지막에는 ITAD 게임 ID 순으로 둔다.
// 같은 요청에 늘 같은 순서가 나와야 쪽을 넘겨도 겹치거나 빠지지 않는다.
// 끝나는 시각을 모르는 할인(NULL)은 맨 뒤로 보내고, 평가가 없는 상품은 높은 순(DESC)에서 맨 뒤로 간다
// 바꾸려면: 이 표에 이름과 순서를 더하거나 고친다. (함께 볼 곳: 아래 sort 검사의 오류 문장, 프론트의 할인 목록 정렬 버튼, docs/api.md)
const DEAL_ORDER_BY: Record<string, string> = {
  discount: 'd.discount_rate DESC, d.sale_price ASC, d.itad_game_id ASC',
  price: 'd.sale_price ASC, d.discount_rate DESC, d.itad_game_id ASC',
  ending: 'd.expires_at IS NULL ASC, d.expires_at ASC, d.itad_game_id ASC',
  rating: 'g.steam_review_score DESC, g.steam_review_count DESC, d.itad_game_id ASC',
};

// 할인 목록. 조건에 맞는 할인 중인 게임을 정한 순서로 한 쪽만큼 읽고, 조건에 맞는 전체 개수(total)도 함께 센다
gamesRouter.get('/deals', async (req, res) => {
  // 꺼내기 · 검사: 쿼리는 주소 뒤의 ?sort=price&limit=20 같은 부분이다.
  // Object.hasOwn(표, 이름)은 그 이름이 표에 적힌 정렬 이름인지 본다. 빈 값이나 두 번 보낸 값은 400이다
  const q = req.query as Record<string, unknown>;
  const sort = q.sort === undefined ? 'discount' : q.sort;
  if (typeof sort !== 'string' || !Object.hasOwn(DEAL_ORDER_BY, sort)) {
    throw new ApiError(400, 'BAD_REQUEST', 'sort는 discount, price, ending, rating 중 하나여야 합니다.');
  }
  const { limit, offset } = parseLimitOffset(q);
  const userId = q.userId === undefined ? null : parseUserId(q.userId);
  const all = q.all === 'true'; // true면 검증 기준 없이, game 표에 없는 DLC와 묶음 상품까지 모두 본다
  const filter = makeDealFilter(q, all);

  // 찾기: 할인 표(d)에 게임 표(g)를 ITAD 게임 ID로 잇는다. 기본은 JOIN이라 game 표에 있는 게임만 남는다.
  // all=true면 LEFT JOIN이다. LEFT JOIN은 짝이 없어도 왼쪽 표(할인)의 줄을 남겨서, game 표에 없는 상품도 나온다.
  // 전체 개수와 이번 쪽은 같은 조건(from)을 쓴다. Promise.all은 두 쿼리를 함께 보내고 둘 다 끝나길 기다린다.
  // 한국어 상점 정보 세 칸은 이름처럼 game 표의 값을 먼저 쓰고, 비어 있으면 할인 표의 값을 쓴다(COALESCE)
  const from = `FROM discounted_game d
                ${all ? 'LEFT JOIN' : 'JOIN'} game g ON g.itad_game_id = d.itad_game_id
               WHERE ${filter.where.join(' AND ')}`;
  const [[countRows], [rows]] = await Promise.all([
    db.query<RowDataPacket[]>(`SELECT COUNT(*) AS total ${from}`, filter.params),
    db.query<RowDataPacket[]>(
      `SELECT g.steam_app_id, d.itad_game_id,
              COALESCE(g.title, d.title) AS title, COALESCE(g.type, d.type) AS type,
              COALESCE(g.banner_url, d.image_url) AS banner_url,
              COALESCE(g.title_kr, d.title_kr) AS title_kr, COALESCE(g.supports_kr, d.supports_kr) AS supports_kr,
              COALESCE(g.mature, d.mature) AS mature,
              g.steam_review_score, g.steam_review_count,
              ${DEAL_COLUMNS}
         ${from}
        ORDER BY ${DEAL_ORDER_BY[sort]}
        LIMIT ? OFFSET ?`,
      [...filter.params, limit, offset],
    ),
  ]);
  // 이번 쪽 게임들의 태그, 보유 여부, 위시리스트 여부를 쿼리 한 번씩으로 읽는다. game 표에 없는 상품은 앱 번호가 없어서 뺀다.
  // map은 목록의 항목마다 바꾼 새 목록을, filter는 조건에 맞는 항목만 남긴 새 목록을 만든다
  const appIds = rows.map((r) => r.steam_app_id).filter((id) => id !== null);
  const [tags, owned, wished] = await Promise.all([
    findTags(appIds), findOwned(userId, appIds), findWishlisted(userId, appIds),
  ]);

  // 보내기: owned와 wishlisted는 userId를 안 보냈으면 null, 없는 사용자면 false다
  res.json({
    total: countRows[0].total,
    limit,
    offset,
    sort,
    items: rows.map((r) => ({
      ...toGameItem(r, tags),
      owned: isOwned(owned, r.steam_app_id),
      wishlisted: isWishlisted(wished, r.steam_app_id),
    })),
  });
});

// 할인 목록의 조건들을 모아 WHERE 조건 목록(where)과 그 ? 자리에 들어갈 값 목록(params)을 같은 순서로 만든다.
// ? 자리: 사용자가 보낸 값(태그, 검색어, 가격, 할인율, 사용자 번호)은 SQL 글에 붙이지 않고 params로만 넣는다
function makeDealFilter(q: Record<string, unknown>, all: boolean): { where: string[]; params: unknown[] } {
  // 할인 중 기준: 한국 줄이고 할인율이 0보다 크고 아직 끝나지 않은 할인만 본다(common.ts의 ON_SALE)
  const where: string[] = [ON_SALE];
  const params: unknown[] = [];
  // 기본은 검증된 게임(긍정 80% 이상, 리뷰 500개 이상)만 본다. 맞춤 추천 후보와 같은 기준이다
  if (!all) {
    where.push('g.steam_review_score >= ? AND g.steam_review_count >= ?');
    params.push(MIN_SCORE, MIN_REVIEWS);
  }
  // 태그: 비었거나 공백뿐이면 보내지 않은 것으로 본다. 태그 칸을 비웠는데 0개가 나오지 않게 하려는 것이다.
  // EXISTS는 괄호 안 쿼리에 맞는 줄이 하나라도 있는지 본다. 이 게임에 그 태그가 붙어 있는지다
  if (q.tag !== undefined && !(typeof q.tag === 'string' && q.tag.trim() === '')) {
    where.push(`EXISTS (SELECT 1 FROM game_tag gt JOIN tag t ON t.tag_id = gt.tag_id
                         WHERE gt.steam_app_id = g.steam_app_id AND t.tag_name = ?)`);
    params.push(String(q.tag));
  }
  // 이름 검색: 응답의 title이나 titleKr과 같은 값에서 찾는다. COALESCE는 앞의 값이 비어 있으면 뒤의 값을 쓴다
  if (q.q !== undefined) {
    const pattern = makeContainsPattern(parseSearch(q.q));
    where.push(`(COALESCE(g.title, d.title) LIKE ? ESCAPE '!' OR COALESCE(g.title_kr, d.title_kr) LIKE ? ESCAPE '!')`);
    params.push(pattern, pattern);
  }
  // 한글 지원 게임만 남긴다(모름은 빠짐). 성인 게임만 뺀다(모름은 COALESCE의 마지막 값 0으로 바꿔 남김)
  const { koreanOnly, hideMature } = parseKoreanFilters(q);
  if (koreanOnly) where.push('COALESCE(g.supports_kr, d.supports_kr) = 1');
  if (hideMature) where.push('COALESCE(g.mature, d.mature, 0) <> 1');
  // 최고 가격과 최소 할인율이다. 보내지 않았으면 null이라 조건을 걸지 않는다
  const maxPrice = parsePrice(q.maxPrice, 'maxPrice');
  if (maxPrice !== null) {
    where.push('d.sale_price <= ?');
    params.push(maxPrice);
  }
  const minDiscount = parsePercent(q.minDiscount, 'minDiscount');
  if (minDiscount !== null) {
    where.push('d.discount_rate >= ?');
    params.push(minDiscount);
  }
  // 이 사용자가 이미 가진 게임은 뺀다. "내가 안 가진 할인 게임만 보기"에 쓴다
  if (q.excludeOwnedBy !== undefined) {
    where.push('NOT EXISTS (SELECT 1 FROM owned_game o WHERE o.user_id = ? AND o.steam_app_id = g.steam_app_id)');
    params.push(parseUserId(q.excludeOwnedBy));
  }
  return { where, params };
}

// ---- 게임 상세 GET /games/{appId}

// 게임이 없을 때 낼 404 오류를 만든다
function gameNotFound(): ApiError {
  return new ApiError(404, 'GAME_NOT_FOUND', '그런 게임이 없습니다.');
}

// 게임 상세. DB에 없으면 ITAD에서 받아 넣고, 받은 지 7일이 지났으면 다시 받은 뒤 보여 준다.
// userId를 보내면 owned, wishlisted, match를 채우고, 안 보내면 셋 다 null이다
gamesRouter.get('/games/:appId', async (req, res) => {
  // 꺼내기 · 검사: 앱 번호가 DB 칸(INT UNSIGNED)에 들어갈 수 없을 만큼 크면 그런 게임은 없다
  const appId = parseAppId(req.params.appId);
  const userId = req.query.userId === undefined ? null : parseUserId(req.query.userId);
  if (appId > MAX_UINT) throw gameNotFound();

  // 찾기: 게임 정보를 먼저 받아 둔 뒤라서, 매칭 점수는 새로 채운 태그와 회사로 계산된다
  const g = await findOrFetchGame(appId);
  const [tags, companyRows, owned, wished, match] = await Promise.all([
    findTags([appId]),
    findCompanies(appId),
    findOwned(userId, [appId]),
    findWishlisted(userId, [appId]),
    userId === null ? null : matchFor(userId, appId),
  ]);

  // 보내기: description은 DB에 &amp; 같은 HTML 표기로 들어 있을 수 있어서 글자로 되돌려 준다
  const review = toReview(g);
  res.json({
    appId: g.steam_app_id,
    title: g.title,
    ...toKoreanFields(g),
    type: g.type,
    releaseDate: g.release_date, // '2024-05-06' 같은 글자다. 모르면 null이다
    bannerUrl: g.banner_url,
    storeUrl: makeStoreUrl(g.steam_app_id),
    description: typeof g.description === 'string' ? decodeHtml(g.description) : null,
    review,
    verified: isVerified(review),
    tags: tags.get(appId) ?? [],
    developers: companyRows.filter((c) => c.role === 'DEVELOPER').map((c) => c.company_name),
    publishers: companyRows.filter((c) => c.role === 'PUBLISHER').map((c) => c.company_name),
    deal: toDeal(g),
    owned: isOwned(owned, appId),
    wishlisted: isWishlisted(wished, appId),
    match,
  });
});

// 게임 한 줄을 읽는다. DB에 없으면 ITAD에서 받아 넣는다. 키가 없거나 ITAD에도 없으면 404, ITAD가 실패하면 502다.
// 받은 지 7일이 지났으면 다시 받고, 저장했을 때만 다시 읽는다. 다시 받기에 실패하면 있던 값을 그대로 보여 준다
async function findOrFetchGame(appId: number): Promise<RowDataPacket> {
  const game = await readGame(appId);
  if (game === null) {
    if (!hasItadKey()) throw gameNotFound();
    const result = await fetchGameInfo(appId);
    if (result === 'failed') {
      throw new ApiError(502, 'ITAD_ERROR', 'ITAD에서 게임 정보를 받지 못했습니다. 잠시 후 다시 시도해 주세요.');
    }
    const saved = await readGame(appId);
    if (saved === null) throw gameNotFound();
    return saved;
  }
  if (game.info_fresh !== 1 && hasItadKey()) {
    if ((await fetchGameInfo(appId)) === 'saved') {
      const fresh = await readGame(appId);
      if (fresh !== null) return fresh;
    }
  }
  return game;
}

// 게임 한 줄과, 지금 할인 중이면 그 게임의 한국 할인을 읽는다. 게임이 없으면 null이다.
// info_fresh는 ITAD와 Steam 상점 정보를 받은 지 7일이 안 됐으면 1이다. 받은 적이 없으면 비어 있다.
// 시각 비교는 DB 시계(NOW())로 한다. 받은 시각도 DB 시계로 적었기 때문이다. 게임 정보 대기열도 같은 7일을 쓴다
async function readGame(appId: number): Promise<RowDataPacket | null> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT g.steam_app_id, g.title, g.type, g.release_date, g.banner_url, ${KR_COLUMNS}, g.description,
            g.steam_review_score, g.steam_review_count,
            g.itad_checked_at > NOW() - INTERVAL ${INFO_DAYS} DAY AS info_fresh,
            ${DEAL_COLUMNS}
       FROM game g
       LEFT JOIN discounted_game d ON d.itad_game_id = g.itad_game_id AND ${ON_SALE}
      WHERE g.steam_app_id = ?`,
    [appId],
  );
  if (rows.length === 0) return null;
  return rows[0];
}

// 게임의 개발사와 배급사를 회사 이름 순으로 읽는다. role은 DEVELOPER(개발사)나 PUBLISHER(배급사)다
async function findCompanies(appId: number): Promise<RowDataPacket[]> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT c.company_name, gc.role FROM game_company gc JOIN company c ON c.company_id = gc.company_id
      WHERE gc.steam_app_id = ? ORDER BY c.company_name`,
    [appId],
  );
  return rows;
}

// 이 사용자에게 이 게임의 매칭 결과(match 묶음)를 계산한다. 맞춤 추천, 내 게임과 같은 함수(runMatchQuery)라 같은 점수가 나온다.
// 없는 사용자이거나 취향을 아직 모르면 null이다. 추천 SQL이 이 게임에서 DB 오류를 내면 서버 창에 한 줄 남기고 null로 준다.
// 점수 하나 때문에 게임 정보, 태그, 할인까지 못 보게 되지 않게 하려는 것이다
async function matchFor(userId: number, appId: number) {
  if (!(await userExists(userId))) return null;
  let r: RowDataPacket | null;
  try {
    r = await runMatchQuery(userId, appId);
  } catch (e) {
    if (!isDbError(e)) throw e;
    console.error(`게임 상세 매칭 점수: 사용자 ${userId} · 게임 ${appId} · ${describeError(e)} · 화면에는 match만 null로 주고 나머지는 그대로 답함${withHint(hintFor(e))}`);
    return null;
  }
  if (r === null) return null;
  return {
    recPoint: r.rec_point,
    matchPoint: r.match_point,
    tagPoint: r.tag_pt,
    companyPoint: r.company_pt,
    discountBonus: r.discount_bonus,
    reasons: toReasons(r),
  };
}

// ---- 게임 검색 GET /games?q=

// ITAD 검색 결과는 이만큼까지만 보여 준다
const MAX_ITAD_ITEMS = 20;
// ITAD에는 이만큼 넉넉히 묻는다. 결과에 DLC, 사운드트랙, 묶음 상품이 많이 섞여서, 그것들을 빼고도 20개를 채우려는 것이다
const ITAD_SEARCH_LIMIT = 50;

// ITAD에서 찾은 게임 하나다. mature는 ITAD가 알려 준 성인 게임 여부이고, true나 false로 주지 않으면 모름(null)이다
type ItadHit = { appId: number; title: string; bannerUrl: string | null; mature: boolean | null };

// 게임 검색. 먼저 DB에서 찾고, 하나도 없거나 "더 찾기"(source=itad)면 ITAD에서 찾는다.
// 검색은 보여 주기만 하고 DB에 아무것도 쓰지 않는다. 결과를 눌러 게임 상세를 열 때 그 게임이 DB에 들어간다
gamesRouter.get('/games', async (req, res) => {
  // 꺼내기 · 검사: source는 itad 말고는 400이다
  const q = req.query as Record<string, unknown>;
  const search = parseSearch(q.q);
  const { limit, offset } = parseLimitOffset(q);
  const all = q.all === 'true'; // true면 DLC까지, 아니면 종류가 game이거나 모르는 게임만 찾는다
  const userId = q.userId === undefined ? null : parseUserId(q.userId);
  const { koreanOnly, hideMature } = parseKoreanFilters(q);
  if (q.source !== undefined && q.source !== 'itad') {
    throw new ApiError(400, 'BAD_REQUEST', 'source는 itad만 보낼 수 있습니다.');
  }

  // 찾기: "더 찾기"가 아니면 DB에서 먼저 찾는다. 한 개라도 있으면 DB 결과로 답한다
  if (q.source !== 'itad') {
    const found = await searchDb(search, all, koreanOnly, hideMature, limit, offset);
    if (found.total > 0) {
      const appIds = found.rows.map((r) => r.steam_app_id as number);
      const [tags, owned, wished] = await Promise.all([
        findTags(appIds), findOwned(userId, appIds), findWishlisted(userId, appIds),
      ]);
      // 보내기
      res.json({ total: found.total, source: 'db', items: found.rows.map((r) => toGameCard(r, tags, owned, wished)) });
      return;
    }
  }
  // 보내기: DB 결과가 0개이거나(필터 때문에 0개가 된 때도) source=itad면 ITAD 결과를 준다
  res.json(await makeItadResult(search, limit, offset, userId, hideMature));
});

// DB의 game 표에서 이름(title이나 title_kr)으로 찾아 한 쪽을 읽고, 전체 개수도 센다. 할인은 LEFT JOIN으로 붙여 할인 중이 아닌 게임도 남긴다.
// 순서: 이름이 검색어로 시작하는 게임 먼저, 그다음 리뷰가 많은 순, 마지막은 앱 번호 순이다.
// "portal"을 찾을 때 "Portal 2"가 "Bridge Constructor Portal"보다 앞에 오게 하려는 것이다
async function searchDb(
  search: string, all: boolean, koreanOnly: boolean, hideMature: boolean, limit: number, offset: number,
): Promise<{ total: number; rows: RowDataPacket[] }> {
  const like = makeContainsPattern(search);
  const where = [`(g.title LIKE ? ESCAPE '!' OR g.title_kr LIKE ? ESCAPE '!')`];
  if (!all) where.push(`(g.type = 'game' OR g.type IS NULL)`);
  if (koreanOnly) where.push('g.supports_kr = 1');
  if (hideMature) where.push('COALESCE(g.mature, 0) <> 1');
  const from = `FROM game g
                LEFT JOIN discounted_game d ON d.itad_game_id = g.itad_game_id AND ${ON_SALE}
               WHERE ${where.join(' AND ')}`;
  // 한국어 이름이 비어 있으면 빈 글자로 바꿔 비교한다. 비어 있는 값(NULL)을 그대로 비교하면 결과도 비어서 순서가 흔들리기 때문이다
  const starts = makeStartsWithPattern(search);
  const [[countRows], [rows]] = await Promise.all([
    db.query<RowDataPacket[]>(`SELECT COUNT(*) AS total ${from}`, [like, like]),
    db.query<RowDataPacket[]>(
      `SELECT g.steam_app_id, g.itad_game_id, g.title, g.type, g.banner_url, ${KR_COLUMNS},
              g.steam_review_score, g.steam_review_count,
              ${DEAL_COLUMNS}
         ${from}
        ORDER BY (g.title LIKE ? ESCAPE '!' OR COALESCE(g.title_kr, '') LIKE ? ESCAPE '!') DESC,
                 g.steam_review_count DESC, g.steam_app_id ASC
        LIMIT ? OFFSET ?`,
      [like, like, starts, starts, limit, offset],
    ),
  ]);
  return { total: countRows[0].total as number, rows };
}

// ITAD에서 찾은 결과로 응답을 만든다. 키가 없거나 ITAD가 실패하면 오류 대신 빈 결과를 준다.
// 검색이 안 되는 것보다 "찾는 게임이 없어요"가 낫기 때문이다.
// hideMature만 쓴다. ITAD 검색 결과에는 한글 지원 정보가 없어서 koreanOnly는 거를 수 없다
async function makeItadResult(search: string, limit: number, offset: number, userId: number | null, hideMature: boolean) {
  const empty = { total: 0, source: 'db', items: [] };
  if (!hasItadKey()) return empty;
  const hits = await searchItad(search);
  if (hits === null) return empty;
  let shown = hits;
  if (hideMature) shown = hits.filter((h) => h.mature !== true);
  const page = shown.slice(offset, offset + limit); // slice는 목록의 일부(offset부터 limit개)를 잘라 새 목록을 만든다

  // inDb는 우리 game 표에 이미 있는 게임인지다. "더 찾기"에서는 화면에 이미 나온 DB 결과가 inDb: true로 다시 나온다
  const appIds = page.map((h) => h.appId);
  const [inDb, owned, wished] = await Promise.all([
    findGamesInDb(appIds), findOwned(userId, appIds), findWishlisted(userId, appIds),
  ]);
  // 가격, 태그, 평가는 없다. 결과를 눌러 게임 상세를 열면 그때 받아서 보여 준다
  return {
    total: shown.length,
    source: 'itad',
    items: page.map((h) => ({
      appId: h.appId,
      title: h.title,
      titleKr: null, // ITAD 검색 결과에는 한국어 이름과 한글 지원 정보가 없어서 늘 모름(null)이다
      supportsKr: null,
      mature: h.mature,
      bannerUrl: h.bannerUrl,
      inDb: inDb.has(h.appId),
      storeUrl: makeStoreUrl(h.appId),
      owned: isOwned(owned, h.appId),
      wishlisted: isWishlisted(wished, h.appId),
    })),
  };
}

// ITAD에 제목으로 묻고, 찾은 게임들의 Steam 앱 번호를 한 번에 찾는다. 실패하면 null이다.
// 할 때마다 ITAD에 묻는다. 요청 사이 간격(0.32초)은 itad.ts가 지킨다. DB에는 아무것도 쓰지 않는다
async function searchItad(search: string): Promise<ItadHit[] | null> {
  const found = await searchTitles(search, ITAD_SEARCH_LIMIT);
  if (found.kind !== 'found') {
    const why = found.kind === 'failed' ? found.why : '알 수 없음';
    console.warn(`ITAD 제목 검색 실패 (${why}): "${search}"는 빈 결과로 답함${withHint(hintForReason(why, 'ITAD_API_KEY'))}`);
    return null;
  }
  // 종류가 game인 것만 남긴다. DLC, 묶음 상품, 종류가 비어 있는 것(대부분 사운드트랙)은 뺀다
  const games = found.value.filter((g) => g?.type === 'game' && typeof g.id === 'string' && typeof g.title === 'string');
  if (games.length === 0) return [];
  const apps = await lookupSteamApps(games.map((g) => g.id as string));
  if (apps.kind !== 'found') {
    const why = apps.kind === 'failed' ? apps.why : '알 수 없음';
    console.warn(`ITAD Steam 번호 찾기 실패 (${why}): "${search}"는 빈 결과로 답함${withHint(hintForReason(why, 'ITAD_API_KEY'))}`);
    return null;
  }
  // ITAD 게임 하나에 앱 번호가 여러 개면 우리 game 표에 있는 번호를, 없으면 가장 작은 번호를 고른다.
  // 먼저 나온 번호가 본편이 아닐 때가 있어서다. 예를 들어 Portal 2는 659와 620인데 본편은 620이다
  const candidates = [...new Set([...apps.value.values()].flat())]; // flat은 목록 안의 목록을 한 줄로 편다
  const inGame = await findGamesInDb(candidates);

  // ITAD가 준 순서(이름이 가까운 순)를 지킨다. 앱 번호가 없는 게임(다른 상점에만 있음)은 빼고, 같은 앱 번호는 한 번만 넣는다
  const hits: ItadHit[] = [];
  const seen = new Set<number>();
  for (const g of games) {
    const ids = apps.value.get(g.id) ?? [];
    if (ids.length === 0) continue;
    const appId = ids.find((id) => inGame.has(id)) ?? Math.min(...ids); // ...ids는 목록을 낱개 값으로 펼쳐 넘긴다
    if (seen.has(appId)) continue;
    seen.add(appId);
    const mature = typeof g.mature === 'boolean' ? g.mature : null;
    hits.push({ appId, title: g.title, bannerUrl: pickAsset(g.assets), mature });
    if (hits.length === MAX_ITAD_ITEMS) break;
  }
  return hits;
}
