/**
 * 화면에서 검색 창에 게임 이름을 넣고 검색하거나 "더 찾기"를 누르면 이 파일이 받는다.
 * 명세는 docs/api.md ⑧ 게임 검색에 있다.
 *
 * 하는 일
 * 1. GET /games?q=검색어 요청을 받아, 먼저 우리 DB의 game 표에서 제목으로 찾는다 (source: "db").
 *    영어 이름(title)과 한국어 상점 이름(title_kr) 둘 다에서 찾는다.
 *    할인 중인 게임과 아닌 게임, 리뷰가 적은 게임도 모두 나온다. 검증된 게임인지는 항목마다 verified로 알려 준다.
 *    ⑤ 할인 게임 목록은 할인 중인 게임 안에서만 찾는다는 점이 다르다.
 *    koreanOnly=true면 한글을 지원하는 게임만, hideMature=true면 성인 게임을 뺀 결과를 준다.
 * 2. DB에서 하나도 못 찾으면 ITAD에서 제목으로 찾고, 그 게임들의 Steam 앱 번호를 찾아 보여 준다 (source: "itad").
 *    ITAD 결과에는 hideMature만 쓴다. ITAD 검색 결과에는 한글 지원 정보가 없어서 koreanOnly는 쓸 수 없다.
 * 3. 더 찾기: source=itad를 보내면 DB는 건너뛰고 바로 2번을 한다.
 *    DB 결과가 있어도 ITAD에서 더 찾아보고 싶을 때 화면의 "더 찾기" 버튼이 보낸다.
 * 4. 검색은 찾아서 보여 주기만 하고 DB에 아무것도 쓰지 않는다.
 *    사용자가 결과를 눌러 ⑥ 게임 상세를 열면, 그때 games.ts가 ITAD에서 게임 정보를 받아 game 표에 넣는다.
 * 5. 같은 검색어의 ITAD 결과는 10분 동안 서버 메모리에 기억해서, 그동안은 ITAD에 다시 묻지 않는다.
 *
 * 검색어 검사, 쪽 나누기, 게임 항목 모양은 ⑤ 할인 게임 목록과 같은 것을 shapes.ts에서 가져다 쓴다.
 */
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import { hasItadKey, lookupSteamApps, pickAsset, searchTitles } from './itad';
import { reportService } from './serverLog';
import {
  DEAL_COLUMNS, KR_COLUMNS, ON_SALE, appsInGame, likeContains, likeStartsWith, ownedAmong, ownedFlag, parseKrFilters,
  parseLimitOffset, parseSearch, parseUserId, storeUrlOf, tagsByApp, toGameCard, wishlistedAmong, wishlistedFlag,
} from './shapes';

/**
 * 게임 검색 주소를 맡는 묶음(Router)이다. index.ts가 서버에 붙인다.
 * 주소는 GET /games 하나다. ⑥ 게임 상세의 GET /games/{appId}와는 겹치지 않는다.
 * /games/abc처럼 뒤에 무엇이 붙으면 games.ts로 가서, 숫자가 아니면 400 BAD_APP_ID가 된다
 */
export const searchRouter = Router();

// ITAD 검색 결과는 이만큼까지만 보여 준다
const MAX_ITAD_ITEMS = 20;
// ITAD에는 이만큼 넉넉히 묻는다. 실제로 찾아보면 결과에 DLC, 사운드트랙, 묶음 상품이 많이 섞여 있어서,
// 그것들을 빼고도 20개를 채우려는 것이다 (ITAD는 한 번에 100개까지 준다)
const ITAD_ASK = 50;
// 같은 검색어의 ITAD 결과를 기억하는 시간이다. 10분(600,000밀리초)이다.
// 여러 사람이 같은 게임을 잇달아 찾거나, 한 사람이 검색 버튼이나 "더 찾기"를 여러 번 눌러도 ITAD에 요청이 쌓이지 않게 하려는 것이다
const REMEMBER_MS = 10 * 60_000;
// 기억해 둘 검색어 수의 한도다. 넘으면 가장 오래된 것부터 잊는다. 서버 메모리가 끝없이 커지지 않게 하려는 것이다
const REMEMBER_MAX = 500;

/**
 * ITAD에서 찾은 게임 하나다. 기억해 두는 값이라, 사람마다 다른 owned, wishlisted와 그때그때 바뀌는 inDb는 넣지 않는다.
 * mature는 ITAD가 알려 준 성인 게임 여부다. ITAD가 true나 false로 주지 않으면 모름(null)이다
 */
type ItadHit = { appId: number; title: string; bannerUrl: string | null; mature: boolean | null };

// 검색어마다 ITAD에서 받은 결과와 받은 시각이다. 결과가 0개여도 기억한다.
// 열쇠는 앞뒤 공백을 떼고 소문자로 바꾼 검색어다. 그래서 "Portal"과 " portal "은 같은 검색어다.
// DB 결과가 0개여서 온 검색과 "더 찾기"(source=itad)로 온 검색이 이 기억을 함께 쓴다.
// Map은 열쇠로 값을 바로 찾는 상자다. 넣은 순서를 기억해서, 맨 앞이 가장 오래된 것이다
const remembered = new Map<string, { at: number; hits: ItadHit[] }>();
// 지금 ITAD에 묻고 있는 검색어들이다. 예를 들어 검색 버튼을 빠르게 두 번 누르면 같은 검색어가 거의 동시에 온다.
// 그때 ITAD에는 한 번만 묻고, 늦게 온 쪽은 먼저 시작한 물음의 결과를 함께 기다린다. 실패하면 null이 온다.
// 묻는 중인 일(Promise)을 담아 두었다가 늦게 온 쪽에 그대로 준다
const asking = new Map<string, Promise<ItadHit[] | null>>();

// req는 화면이 보낸 요청, res는 돌려줄 응답이다
searchRouter.get('/games', async (req, res) => {
  const q = req.query as Record<string, unknown>; // 쿼리는 주소 뒤의 ?q=portal&limit=20 같은 부분이다

  // ---- 쿼리 읽기
  // 검색어는 꼭 있어야 한다. 없거나, 비었거나, 공백뿐이거나, 100자를 넘으면 400 BAD_SEARCH로 답한다
  const search = parseSearch(q.q);
  // 한 쪽에 몇 개를 줄지(limit)와 앞에서 몇 개를 건너뛸지(offset)다. ⑤ 할인 게임 목록과 같은 규칙이다
  const { limit, offset } = parseLimitOffset(q);
  // 기본은 종류가 game이거나 모르는 게임 전체다. 종류를 모르면 DB의 type 칸이 NULL, 곧 비어 있다.
  // DLC나 묶음 상품이 검색 결과 위쪽을 채우지 않게 하려는 것이다. all=true면 DLC까지 game 표 전체에서 찾는다.
  // 검증된 게임인지는 거르지 않는다. 그 기준은 맞춤 추천 후보와 할인 목록의 기본 목록을 고를 때 쓴다.
  // 예를 들어 "더 찾기"로 찾은, 리뷰가 몇십 개뿐인 게임을 상세 화면에서 열면 game 표에 들어간다.
  // 리뷰가 적다고 거르면 그 게임이 다음 검색의 DB 결과에 나오지 않는다
  const all = q.all === 'true';
  // 보유 배지와 찜함 표시를 붙일 사용자다. 보내지 않아도 된다. 숫자가 아니면 400 BAD_USER_ID로 답한다
  const userId = q.userId === undefined ? null : parseUserId(q.userId);
  // 한국어 상점 정보 필터 두 개다. all처럼 'true'일 때만 켠다(shapes.ts의 parseKrFilters).
  // DB 결과에는 둘 다 쓰고, ITAD 결과에는 hideMature만 쓴다
  const { koreanOnly, hideMature } = parseKrFilters(q);
  // 더 찾기: source=itad면 DB에서 찾지 않고 바로 ITAD에서 찾는다. 화면의 "더 찾기" 버튼이 보낸다.
  // 예를 들어 DB에 Portal 2만 있을 때 "portal"을 찾으면 DB 결과가 있어서 ITAD로 가지 않는다.
  // 그때 DB에 아직 없는 Portal까지 보려는 것이다.
  // 받는 값은 itad 하나다. 빈 값을 포함해 다른 값이면 400 BAD_SOURCE로 답한다
  if (q.source !== undefined && q.source !== 'itad') {
    throw new ApiError(400, 'BAD_SOURCE', 'source는 itad만 보낼 수 있습니다.');
  }
  if (q.source === 'itad') {
    res.json(await itadResult(search, limit, offset, userId, hideMature));
    return;
  }

  // ---- 1. 우리 DB에서 찾기
  // game 표에서 제목으로 찾고, 할인 표(d)는 LEFT JOIN으로 붙인다. 할인 중이 아닌 게임도 남기려는 것이다.
  // 할인이 없으면 할인 칸이 비어서 deal이 null이 된다.
  // 할인 중인지는 다른 API와 같은 기준(shapes.ts의 ON_SALE)으로 정한다. 할인율 0%이거나 끝난 할인도 deal이 null이다.
  // LIKE ? ESCAPE '!'는 제목에 검색어가 들어 있는지 본다. !를 쓰는 까닭은 shapes.ts의 escapeLike에 있다.
  // 영어 이름(title)과 한국어 상점 이름(title_kr) 중 하나에만 들어 있어도 찾는다.
  // 한국어 이름을 모르는 게임은 그 칸이 비어 있어서(NULL) 영어 이름으로만 찾는다
  const like = likeContains(search);
  const where = [`(g.title LIKE ? ESCAPE '!' OR g.title_kr LIKE ? ESCAPE '!')`];
  if (!all) where.push(`(g.type = 'game' OR g.type IS NULL)`);
  // 한글을 지원하는 게임만 남긴다. 모름(NULL)은 = 1에 맞지 않아서 빠진다
  if (koreanOnly) where.push('g.supports_kr = 1');
  // 성인 게임만 뺀다. 모름(NULL)은 COALESCE로 0으로 바꿔서 남긴다
  if (hideMature) where.push('COALESCE(g.mature, 0) <> 1');
  const from = `FROM game g
                LEFT JOIN discounted_game d ON d.itad_game_id = g.itad_game_id AND ${ON_SALE}
               WHERE ${where.join(' AND ')}`;

  // 순서: 이름이 검색어로 시작하는 게임이 먼저, 그다음 리뷰가 많은 순, 마지막은 Steam 앱 번호 순이다.
  // 영어 이름과 한국어 이름 중 하나라도 검색어로 시작하면 "시작하는 게임"이다.
  // "portal"을 찾을 때 "Portal 2"가 "Bridge Constructor Portal"보다 앞에 오게 하려는 것이다.
  // 한국어 이름이 비어 있는 게임은 COALESCE로 빈 글자('')로 바꿔 비교한다. 비어 있는 값(NULL)을 그대로 비교하면
  // 결과도 비어 있어서, 시작하지 않는 게임끼리 한국어 이름이 있는지에 따라 앞뒤가 갈리기 때문이다.
  // 리뷰 수를 모르는 게임(NULL)은 많은 순(DESC)으로 정렬하면 맨 뒤로 간다.
  // 마지막 기준이 늘 달라서, 같은 요청에는 늘 같은 순서가 나오고 쪽을 넘겨도 겹치거나 빠지지 않는다.
  // 전체 개수 세기와 이번 쪽 읽기는 ⑤ 할인 게임 목록처럼 Promise.all로 함께 보낸다
  const starts = likeStartsWith(search);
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
  const total = countRows[0].total as number;

  if (total > 0) {
    // 이번 쪽 게임들의 태그와 보유 여부와 위시리스트 여부를 쿼리 한 번씩으로 읽는다. ⑤ 할인 게임 목록과 같은 방법이다
    const appIds = rows.map((r) => r.steam_app_id as number);
    const [tags, owned, wished] = await Promise.all([
      tagsByApp(appIds), ownedAmong(userId, appIds), wishlistedAmong(userId, appIds),
    ]);
    // 게임 항목 모양과 더하는 네 칸(verified, storeUrl, owned, wishlisted)은 shapes.ts의 toGameCard가 정한다.
    // 화면은 verified가 false면 "평가 적음"을 달고, 할인 중이 아니면 "Steam에서 보기" 버튼이 storeUrl을 연다.
    // owned와 wishlisted는 userId를 안 보냈으면 null, 없는 사용자면 false다
    res.json({
      total,
      source: 'db',
      items: rows.map((r) => toGameCard(r, tags, owned, wished)),
    });
    return;
  }

  // ---- 2. DB에 없으면 ITAD에서 제목으로 찾기.
  // 필터 때문에 DB 결과가 0개가 된 때도 여기로 온다
  res.json(await itadResult(search, limit, offset, userId, hideMature));
});

// ITAD에서 찾은 결과로 응답을 만든다. DB 결과가 0개일 때와 더 찾기(source=itad)일 때 함께 쓴다.
// 서버에 ITAD 키가 없거나 ITAD가 실패하면 오류로 막지 않고 빈 결과(source: "db")를 준다.
// 검색이 안 되는 것보다 "찾는 게임이 없어요"가 나은 데다, 할인 목록 같은 다른 화면은 그대로 쓸 수 있기 때문이다.
// hideMature가 true면 ITAD가 성인 게임이라고 한 게임(mature가 true)을 뺀다. 모름(null)은 남긴다.
// koreanOnly는 받지 않는다. ITAD 검색 결과에는 한글 지원 정보가 없어서 거를 수 없기 때문이다
async function itadResult(search: string, limit: number, offset: number, userId: number | null, hideMature: boolean) {
  const hits = await itadHits(search);
  if (hits === null) return { total: 0, source: 'db', items: [] };
  // 기억해 둔 결과는 거르지 않은 그대로라서, 거르는 일은 요청마다 여기서 한다. total도 거른 뒤의 개수다
  const shown = hideMature ? hits.filter((h) => h.mature !== true) : hits;
  const page = shown.slice(offset, offset + limit); // ITAD 결과에도 같은 쪽 나누기를 쓴다

  // inDb는 우리 game 표에 이미 있는 게임인지다. 기억해 둔 결과라도 그사이 누가 상세 화면을 열어 들어갔을 수 있어서 매번 본다.
  // "더 찾기"로 온 검색에서는 화면에 이미 나온 DB 결과가 여기서 inDb: true로 다시 나온다. 화면은 appId로 걸러 낸다.
  // 이번 쪽에 게임이 없으면 세 가지 모두 DB에 묻지 않는다
  const appIds = page.map((h) => h.appId);
  const [inDb, owned, wished] = await Promise.all([
    appsInGame(appIds), ownedAmong(userId, appIds), wishlistedAmong(userId, appIds),
  ]);
  // 가격, 태그, 평가는 없다. 사용자가 결과를 눌러 ⑥ 게임 상세를 열면 그때 받아서 보여 준다
  return {
    total: shown.length,
    source: 'itad',
    items: page.map((h) => ({
      appId: h.appId,
      title: h.title,
      // ITAD 검색 결과에는 한국어 상점 이름과 한글 지원 정보가 없어서 늘 모름(null)이다.
      // 우리 game 표에 있는 게임(inDb가 true)이어도 여기서는 읽지 않는다
      titleKr: null,
      supportsKr: null,
      mature: h.mature, // ITAD가 알려 준 성인 게임 여부다. 모르면 null이다
      bannerUrl: h.bannerUrl,
      inDb: inDb.has(h.appId),
      storeUrl: storeUrlOf(h.appId),
      owned: ownedFlag(owned, h.appId),
      wishlisted: wishlistedFlag(wished, h.appId), // owned와 같은 규칙이다
    })),
  };
}

// ITAD 검색 결과를 기억해 둔 것이 있으면 그것을, 없으면 ITAD에 물어서 돌려준다.
// 서버에 ITAD 키가 없거나 ITAD가 실패하면 null이다. 실패한 결과는 기억하지 않아서, 다음 검색 때 다시 묻는다
function itadHits(search: string): Promise<ItadHit[] | null> {
  if (!hasItadKey()) return Promise.resolve(null);
  const key = search.toLowerCase(); // 대소문자를 가리지 않는다. 앞뒤 공백은 parseSearch가 이미 뗐다
  const saved = remembered.get(key);
  if (saved && Date.now() - saved.at < REMEMBER_MS) return Promise.resolve(saved.hits);
  const running = asking.get(key);
  if (running) return running; // 같은 검색어를 이미 묻는 중이면 그 결과를 함께 기다린다
  // 성공하든 실패하든 다 물었으면 묻는 중 목록에서 뺀다
  const job = askItad(search)
    .then((hits) => {
      if (hits !== null) remember(key, hits);
      return hits;
    })
    .finally(() => asking.delete(key));
  asking.set(key, job);
  return job;
}

// 검색 결과를 기억한다. 한도를 넘으면 가장 오래된 것부터 잊는다
function remember(key: string, hits: ItadHit[]): void {
  remembered.delete(key); // 다시 넣어서 맨 뒤(가장 새것)로 보낸다
  remembered.set(key, { at: Date.now(), hits });
  while (remembered.size > REMEMBER_MAX) remembered.delete(remembered.keys().next().value!);
}

// ITAD에 실제로 묻는다. 두 번 묻는다. 둘 다 itad.ts를 거쳐서 ITAD 요청 간격(0.32초)이 지켜진다.
// 1. 제목 검색으로 게임들을 찾는다
// 2. 그 게임들의 ITAD 게임 ID로 Steam 앱 번호를 한 번에 찾는다
// 여기서는 ITAD 게임 정보(태그, 회사)를 받지 않고, DB에도 쓰지 않는다. 읽기만 한다
async function askItad(search: string): Promise<ItadHit[] | null> {
  const found = await searchTitles(search, ITAD_ASK);
  if (found.kind !== 'found') {
    if (found.kind === 'failed') reportService('ITAD', found.why, 'GET /games 게임 검색 (화면에는 빈 결과로 답함)');
    console.warn(`ITAD 제목 검색 실패 (${found.kind === 'failed' ? found.why : '알 수 없음'}): "${search}"는 빈 결과로 답함`);
    return null;
  }
  // 종류가 game인 것만 남긴다. DLC와 묶음 상품(package)은 뺀다.
  // 종류가 비어 있는(null) 것도 뺀다. 실제로 찾아보면 대부분 사운드트랙이어서, 게임 검색에 섞이면 헷갈리기 때문이다
  const games = found.value.filter((g) => g?.type === 'game' && typeof g.id === 'string' && typeof g.title === 'string');
  if (games.length === 0) return [];

  const apps = await lookupSteamApps(games.map((g) => g.id as string));
  if (apps.kind !== 'found') {
    if (apps.kind === 'failed') reportService('ITAD', apps.why, 'GET /games 게임 검색 (화면에는 빈 결과로 답함)');
    console.warn(`ITAD Steam 번호 찾기 실패 (${apps.kind === 'failed' ? apps.why : '알 수 없음'}): "${search}"는 빈 결과로 답함`);
    return null;
  }

  // ITAD 게임 하나에 Steam 앱 번호가 여러 개 붙어 있기도 하다. 예를 들어 Portal 2는 659와 620이다.
  // 그럴 때는 우리 game 표에 이미 있는 Steam 앱 번호를 고르고, 없으면 가장 작은 번호를 고른다.
  // 먼저 나온 번호가 본편이 아닐 때가 있어서다. 위 예에서 Portal 2 본편은 620이다.
  // candidates는 모든 후보 번호를 겹치지 않게 모은 것이다. 그중 game 표에 있는 것을 DB에 한 번에 묻는다
  const candidates = [...new Set([...apps.value.values()].flat())];
  const inGame = await appsInGame(candidates);

  // ITAD가 준 순서(찾는 이름과 가까운 순)를 그대로 지킨다.
  // Steam에서 팔지 않는 게임(다른 상점에만 있는 게임)은 Steam 앱 번호가 없어서 뺀다.
  // 서로 다른 ITAD 게임이 같은 Steam 앱 번호를 가리키면 처음 것만 남긴다
  const hits: ItadHit[] = [];
  const seen = new Set<number>();
  for (const g of games) {
    const ids = apps.value.get(g.id) ?? [];
    if (ids.length === 0) continue;
    const appId = ids.find((id) => inGame.has(id)) ?? Math.min(...ids);
    if (seen.has(appId)) continue;
    seen.add(appId);
    // 성인 게임 여부는 ITAD가 true나 false로 줄 때만 쓰고, 그 밖의 값이면 모름(null)으로 둔다
    hits.push({ appId, title: g.title, bannerUrl: pickAsset(g.assets), mature: typeof g.mature === 'boolean' ? g.mature : null });
    if (hits.length === MAX_ITAD_ITEMS) break;
  }
  return hits;
}
