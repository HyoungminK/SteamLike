#!/usr/bin/env node
// 스팀조아 실제 데이터 수집기 · collect.mjs
// Steam Web API와 IsThereAnyDeal(ITAD) API에서 데이터를 받아 02_real_data.sql을 만든다.
//
// 실행:  node collect.mjs          (Node.js 18 이상, 설치할 패키지 없음)
// 설정:  .env 파일 또는 환경변수 (.env.example 참고). 키는 코드와 저장소에 쓰지 않는다.
// 결과:  02_real_data.sql   → 01_schema.sql 다음에 02_dummy_data.sql 대신 넣는다
//        raw/               → 받은 응답과 진행 상황. 다음 실행 때 이어서 쓴다 (지우면 처음부터)
//
// 하는 일
//   1) Steam  GetPlayerSummaries           사용자마다 닉네임·프로필 주소 (못 받은 사용자는 빼고 경고)
//      Steam  GetOwnedGames, GetWishlist   사용자마다 보유 게임·플레이 시간·위시리스트
//   2) ITAD   Lookup (Steam AppID → ITAD 번호)
//   3) ITAD   Deals  (나라별 Steam 할인, 쪽마다 최대 200개)
//   4) ITAD   Game Info (태그·개발사·배급사·리뷰) — 전체 보유(0분 포함)·위시 게임
//   5) 게임 목록 채우기: 기준(긍정 비율·리뷰 수)을 넘는 Steam 게임 전부를 실행할 때마다 CATALOG_MINUTES분씩 이어서 받음
//      Steam  GetAppList (모든 게임 번호) → GetItems (200개씩 리뷰 수·긍정 비율 확인)
//      ITAD   Lookup → Game Info (리뷰가 많은 게임부터 하나씩)
//   6) ITAD mature + Steam Store 한국어 제목·설명·한국어 지원 여부를 포함해 테이블 9개 SQL 쓰기
// ITAD 요청 한도(5분에 1000번)를 넘지 않게 요청 사이를 0.32초 띄우고, 429가 오면 Retry-After만큼 쉬었다가 다시 한다.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const STEAM_SHOP_ID = 61; // ITAD에서 Steam 상점 번호
const BROWSE_BATCH = 200; // GetItems 한 번에 확인하는 게임 수
const RESCAN_DAYS = 7; // Steam 게임 확인이 끝난 지 이만큼 지나면 처음부터 다시 확인 (새 게임·바뀐 리뷰)
const MIN_KEPT_REVIEWS = 10; // 리뷰가 이보다 적은 게임은 기록하지 않음 (Steam도 10개 미만은 평가를 안 보여 줌)
const DAY = 86400000;
const started = new Date();
const needsMature = (c) => c?.info && !('mature' in c.info);

// ---------------------------------------------------------------- 설정
// --mock: 키 없이 mock-api.mjs(가짜 API 서버)로 시험. .env는 읽지 않고 결과는 02_mock_data.sql
const MOCK = process.argv.includes('--mock');
if (MOCK) {
  const base = `http://localhost:${process.env.MOCK_PORT || 8787}`;
  Object.assign(process.env, {
    STEAM_API_KEY: 'mock-steam-key', ITAD_API_KEY: 'mock-itad-key',
    STEAM_IDS: '76561198000000101,https://steamcommunity.com/id/mockfriend/,76561198000000103,nobody',
    STEAM_API_BASE: base, ITAD_API_BASE: base, OUT: '02_mock_data.sql', RAW_DIR: 'raw-mock',
  });
  // 아래 값은 환경변수로 바꿔서 시험할 수 있다 (예: CATALOG_MINUTES=0.01이면 게임 목록을 조금만 받고 멈춤)
  for (const [k, v] of Object.entries({ ITAD_GAP_MS: '5', STEAM_GAP_MS: '5', REFRESH_INFO: '1', CATALOG_MINUTES: '1' })) {
    if (process.env[k] === undefined) process.env[k] = v;
  }
} else {
  loadEnv('.env');
}
const cfg = {
  steamKey: env('STEAM_API_KEY'),
  itadKey: env('ITAD_API_KEY'),
  steamIds: list(env('STEAM_IDS')),
  countries: list(env('COUNTRIES', 'KR')).map((c) => c.toUpperCase()),
  dealLimit: int(env('DEAL_LIMIT', '2000'), 'DEAL_LIMIT'),
  dealSort: env('DEAL_SORT', '-cut'),
  dealFilter: env('DEAL_FILTER', '{}'),
  infoMax: int(env('INFO_MAX', '1500'), 'INFO_MAX'),
  catalogMinutes: num(env('CATALOG_MINUTES', '60'), 'CATALOG_MINUTES'),
  catalogMinScore: int(env('CATALOG_MIN_SCORE', '80'), 'CATALOG_MIN_SCORE'),
  catalogMinReviews: int(env('CATALOG_MIN_REVIEWS', '500'), 'CATALOG_MIN_REVIEWS'),
  out: env('OUT', '02_real_data.sql'),
  rawDir: env('RAW_DIR', 'raw'),
  refreshInfo: env('REFRESH_INFO', '0') === '1',
  storeRescanDays: int(env('STORE_RESCAN_DAYS', env('MATURE_RESCAN_DAYS', '30')), 'STORE_RESCAN_DAYS'),
  storeGapMs: int(env('STORE_GAP_MS', env('MATURE_GAP_MS', '1200')), 'STORE_GAP_MS'),
  steamBase: env('STEAM_API_BASE', 'https://api.steampowered.com').replace(/\/$/, ''),
  itadBase: env('ITAD_API_BASE', 'https://api.isthereanydeal.com').replace(/\/$/, ''),
  itadGapMs: int(env('ITAD_GAP_MS', '320'), 'ITAD_GAP_MS'),
  steamGapMs: int(env('STEAM_GAP_MS', '1000'), 'STEAM_GAP_MS'),
};
checkConfig();

const warnings = [];
const stats = { steam: 0, itad: 0, retries: 0, waits429: 0 };
const pace = { browse: cfg.steamGapMs, info: cfg.itadGapMs }; // 게임 목록: 요청 한 번에 실제로 걸린 평균 시간 (남은 시간 계산용)

// 게임 목록을 받는 동안 Ctrl+C: 지금 요청이 끝나면 받은 데까지 저장하고 SQL을 쓴다. 다른 때(또는 두 번째 Ctrl+C)는 바로 끝낸다.
let phase = 'run';
let stopping = false;
process.on('SIGINT', () => {
  if (phase === 'catalog' && !stopping) {
    stopping = true;
    console.log('\n    멈추는 중: 지금 요청이 끝나면 받은 데까지 저장하고 SQL을 씁니다 (바로 끝내려면 Ctrl+C를 한 번 더)');
    return;
  }
  console.error('\n[중단] Ctrl+C');
  process.exit(130);
});

main().catch((e) => {
  console.error(`\n[중단] ${e.message}`);
  process.exit(2);
});

async function main() {
  log(`스팀조아 수집기 시작${MOCK ? ' (가짜 API)' : ''} · 사용자 ${cfg.steamIds.length}명 · 나라 ${cfg.countries.join(', ')}`);
  mkdirSync(cfg.rawDir, { recursive: true });

  // 1) Steam: 사용자(닉네임·프로필 주소), 보유 게임, 위시리스트
  //    닉네임과 프로필 주소는 steam_user에 꼭 있어야 하는 칸이라, 못 받은 사용자는 보유 게임도 받지 않고 뺀다
  const users = [];
  for (const input of cfg.steamIds) {
    const steamId = await resolveSteamId(input);
    if (!steamId) continue;
    if (users.some((u) => u.steamId === steamId)) {
      warn(`같은 사용자가 두 번 들어 있어 한 번만 넣음: ${input}`);
      continue;
    }
    const profile = await getPlayerSummary(steamId);
    if (!profile) continue;
    const owned = await getOwnedGames(steamId);
    const wish = await getWishlist(steamId);
    users.push({ userId: users.length + 1, steamId, ...profile, owned, wish });
    log(`  Steam ${steamId}: 보유 ${owned === null ? '비공개' : `${owned.length}개`} · 위시 ${wish.length}개`);
  }
  if (users.length === 0) throw new Error('받아 온 사용자가 없습니다. STEAM_IDS를 확인하세요.');

  // 2) ITAD Lookup: 보유·위시 게임의 Steam AppID → ITAD 번호
  const appNames = new Map(); // appid → Steam 이름
  for (const u of users) for (const g of u.owned || []) if (!appNames.has(g.appid)) appNames.set(g.appid, g.name || null);
  const wishApps = new Set(users.flatMap((u) => u.wish));
  const allApps = [...new Set([...appNames.keys(), ...wishApps])];
  const lookup = await lookupItadIds(allApps, 'itad_lookup.json');
  const infos = loadJson('itad_info.json', {}); // 매핑 보완 시 검증한 정보도 재사용
  await recoverMissingItadMappings(appNames, lookup, infos);
  save('itad_lookup.json', lookup);
  log(`  ITAD Lookup: ${allApps.length}개 중 ${Object.values(lookup).filter(Boolean).length}개 찾음`);

  // 3) ITAD Deals: 나라별 Steam 할인
  const deals = {};
  for (const cc of cfg.countries) {
    deals[cc] = await getDeals(cc);
    log(`  ITAD 할인 ${cc}: ${deals[cc].length}개`);
  }

  // 3-1) 할인 게임의 ITAD ID → Steam AppID 매핑 (Steam Store 한국어 정보 조회용)
  //      mature는 더 이상 Steam에서 판정하지 않고 ITAD의 mature 값을 그대로 쓴다.
  const dealSteamAppIds = await mapDealSteamAppIds(deals, infos);

  // 4) ITAD Game Info: 모든 보유 게임(플레이 시간이 긴 순, 0분 포함) → 위시 순
  //    보유 기록 자체는 GameInfo 성공 여부와 무관하게 아래 buildRows에서 모두 저장한다.
  const maxPlay = new Map();
  for (const u of users) for (const g of u.owned || []) {
    maxPlay.set(g.appid, Math.max(maxPlay.get(g.appid) || 0, g.playtime_forever || 0));
  }
  const want = [];
  const push = (id) => { if (id && !want.includes(id)) want.push(id); };
  [...maxPlay.entries()].sort((a, b) => b[1] - a[1]).forEach(([appid]) => push(lookup[`app/${appid}`]));
  [...wishApps].forEach((appid) => push(lookup[`app/${appid}`]));
  if (want.length > cfg.infoMax) warn(`게임 정보가 필요한 게임 ${want.length}개 중 INFO_MAX=${cfg.infoMax}개만 받음 (나머지는 대기열로 남음)`);
  await getInfos(want.slice(0, cfg.infoMax), infos);

  // 5) 게임 목록 채우기 (기준을 넘는 Steam 게임 전부, 시간 한도 안에서 이어서)
  const catalog = await fillCatalog(infos);

  // 5-1) Steam Store 한국어 메타데이터: 한국어 제목·설명·한국어 지원 여부
  //      보유/위시 + 카탈로그 + 할인 게임 AppID를 합쳐 한 번씩만 조회하고 캐시한다.
  const storeAppIds = [...new Set([
    ...allApps,
    ...catalog.ready.map((c) => c.appid),
    ...Object.values(dealSteamAppIds),
  ].filter((id) => Number.isInteger(id) && id > 0))];
  const steamStore = await getSteamStoreMetadata(storeAppIds);

  // 6) 테이블 행 만들기 → SQL
  const rows = buildRows(users, appNames, wishApps, lookup, deals, infos, catalog, dealSteamAppIds, steamStore);
  writeFileSync(cfg.out, toSql(rows, catalog), 'utf8');

  log(`\n완료: ${cfg.out} (${duration(Date.now() - started)}, Steam 요청 ${stats.steam}번 · ITAD 요청 ${stats.itad}번` +
      `${stats.waits429 ? ` · 429로 쉰 횟수 ${stats.waits429}` : ''}${stats.retries ? ` · 다시 시도 ${stats.retries}` : ''})`);
  for (const [t, n] of Object.entries(rows.counts)) log(`  ${t.padEnd(16)} ${n}`);
  log(`\n${catalog.lines.join('\n')}`);
  if (warnings.length) {
    log(`\n확인할 것 ${warnings.length}가지`);
    for (const w of warnings) log(`  - ${w}`);
  }
  log(`\n다음: mysql -u root -p --default-character-set=utf8mb4 steamjoa < 01_schema.sql`);
  log(`      mysql -u root -p --default-character-set=utf8mb4 steamjoa < ${cfg.out}`);
  log('      (04_nl2sql_setup.sql을 아직 안 했으면 실행) → 05_tests.sql');
}

// ---------------------------------------------------------------- Steam
async function resolveSteamId(input) {
  const s = input.trim();
  if (/^\d{17}$/.test(s)) return s;
  let m = s.match(/steamcommunity\.com\/profiles\/(\d{17})/);
  if (m) return m[1];
  m = s.match(/steamcommunity\.com\/id\/([^/?#]+)/);
  const vanity = m ? m[1] : s;
  const r = await steamGet('ISteamUser/ResolveVanityURL/v1/', { vanityurl: vanity });
  if (r.json?.response?.success === 1 && /^\d{17}$/.test(r.json.response.steamid)) return r.json.response.steamid;
  warn(`SteamID를 찾지 못해 뺐음: ${input}`);
  return null;
}

// 닉네임(personaname)과 프로필 주소(profileurl). 게임 세부 정보가 비공개인 프로필도 이 둘은 준다.
// 못 받으면 null (Steam에 없는 SteamID, Steam 오류, 칸이 비었거나 너무 김). 백엔드 steam.ts의 getPlayerSummary와 같은 규칙
async function getPlayerSummary(steamId) {
  const r = await steamGet('ISteamUser/GetPlayerSummaries/v2/', { steamids: steamId });
  save(`steam_summary_${steamId}.json`, r.json ?? r.text);
  const p = (r.json?.response?.players || []).find((x) => x?.steamid === steamId);
  const nickname = typeof p?.personaname === 'string' ? cut(p.personaname, 64) : '';
  const profileUrl = typeof p?.profileurl === 'string' ? p.profileurl : '';
  if (!nickname || !profileUrl || profileUrl.length > 500) {
    warn(`${steamId}: Steam에서 닉네임·프로필 주소를 못 받아 이 사용자를 뺐음 (응답 ${r.status}${p ? ', 칸이 비었거나 너무 김' : ', 사용자 없음'})`);
    return null;
  }
  return { nickname, profileUrl };
}

async function getOwnedGames(steamId) {
  const r = await steamGet('IPlayerService/GetOwnedGames/v1/', {
    steamid: steamId, include_appinfo: 1, include_played_free_games: 1, format: 'json',
  });
  save(`steam_owned_${steamId}.json`, r.json ?? r.text);
  const games = r.json?.response?.games;
  if (!Array.isArray(games)) {
    warn(`${steamId}: 보유 게임을 못 받음 (프로필 또는 '게임 세부 정보'가 비공개). 이 사용자는 보유 0개로 들어감`);
    return null;
  }
  const valid = games.filter((g) => Number.isInteger(g.appid) && g.appid > 0);
  log(`    Steam 원본 ${steamId}: 0분 보유 게임 ${valid.filter((g) => (g.playtime_forever || 0) === 0).length}개`);
  return valid;
}

async function getWishlist(steamId) {
  const r = await steamGet('IWishlistService/GetWishlist/v1/', { steamid: steamId });
  save(`steam_wishlist_${steamId}.json`, r.json ?? r.text);
  const items = r.json?.response?.items;
  if (!Array.isArray(items)) return [];
  return [...new Set(items.map((i) => i.appid).filter((a) => Number.isInteger(a) && a > 0))];
}

// 할인 게임의 ITAD ID → Steam AppID 매핑.
// mature 판정에는 쓰지 않고, Steam Store의 한국어 제목/설명/언어 정보를 가져올 때만 사용한다.
function steamAppFromShopId(value) {
  const items = Array.isArray(value) ? value : [value];
  for (const entry of items) {
    const v = typeof entry === 'string' ? entry : (entry?.id ?? entry?.shopId ?? entry?.value);
    const m = typeof v === 'string' && /^app\/(\d+)$/.exec(v);
    if (m) return Number(m[1]);
  }
  return null;
}

async function mapDealSteamAppIds(deals, infos) {
  const allDeals = [...new Map(Object.values(deals).flat().map((d) => [d.id, d])).values()];
  const mapped = loadJson('itad_deal_steam_ids.json', {});
  const missing = [];

  for (const d of allDeals) {
    const appid = infos[d.id]?.info?.appid;
    if (Number.isInteger(appid) && appid > 0) mapped[d.id] = appid;
    if (!mapped[d.id]) missing.push(d.id);
  }

  // 공식 ITAD 역방향 Lookup: POST /lookup/shop/61/id/v1
  for (let i = 0; i < missing.length; i += 200) {
    const ids = missing.slice(i, i + 200);
    try {
      const r = await itad('POST', `/lookup/shop/${STEAM_SHOP_ID}/id/v1`, null, ids);
      if (r.status !== 200 || !r.json || typeof r.json !== 'object') {
        warn(`할인 게임 Steam ID 역조회 실패 (${r.status})`);
        continue;
      }
      for (const id of ids) {
        const appid = steamAppFromShopId(r.json[id]);
        if (appid) mapped[id] = appid;
      }
    } catch (e) {
      warn(`할인 게임 Steam ID 역조회 실패: ${e.message}`);
    }
  }

  saveJson('itad_deal_steam_ids.json', mapped);
  const found = allDeals.filter((d) => Number.isInteger(mapped[d.id]) && mapped[d.id] > 0).length;
  log(`  할인 게임 Steam AppID 매핑: ${found}/${allDeals.length}개`);
  return mapped;
}

// Steam Store AppDetails에서 한국어 제목·짧은 설명·한국어 지원 여부를 받는다.
// l=koreana는 Steam의 한국어 언어 코드다. 이 API는 Web API 키를 사용하지 않는다.
async function fetchSteamStoreInfoKr(appid) {
  const url = `https://store.steampowered.com/api/appdetails?appids=${appid}&cc=kr&l=koreana`;
  try {
    const r = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'SteamJoa-Prototype/1.0' },
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) return null;
    const json = await r.json();
    const root = json?.[String(appid)];
    if (root?.success !== true || !root?.data) return null;
    const d = root.data;
    const languages = typeof d.supported_languages === 'string' ? d.supported_languages : '';
    const supportsKr = /(?:Korean|한국어)/i.test(languages) ? 1 : 0;
    return {
      titleKr: typeof d.name === 'string' && d.name.trim() ? cut(d.name.trim(), 255) : null,
      description: typeof d.short_description === 'string' && d.short_description.trim()
        ? cut(d.short_description.trim(), 16000) : null,
      supportsKr,
      checkedAt: new Date().toISOString(),
    };
  } catch (e) {
    warn(`Steam Store 한국어 정보 조회 실패 AppID ${appid}: ${e.message}`);
    return null;
  }
}

async function getSteamStoreMetadata(appids) {
  const cache = loadJson('steam_store_kr_cache.json', {});
  const now = Date.now();
  const expireMs = cfg.storeRescanDays * DAY;
  const todo = [...new Set(appids)].filter((appid) => {
    const c = cache[appid];
    return !c || !Number.isFinite(Date.parse(c.checkedAt)) || now - Date.parse(c.checkedAt) >= expireMs;
  });

  log(`  Steam Store 한국어 정보: 대상 ${appids.length}개 · 신규/재검사 ${todo.length}개`);
  let success = 0, failure = 0;
  for (let i = 0; i < todo.length; i++) {
    if (i) await sleep(cfg.storeGapMs);
    const appid = todo[i];
    const info = await fetchSteamStoreInfoKr(appid);
    if (info) { cache[appid] = info; success++; }
    else failure++;
    if ((i + 1) % 50 === 0) {
      saveJson('steam_store_kr_cache.json', cache);
      log(`    한국어 정보 ${i + 1}/${todo.length} · 성공 ${success} · 실패 ${failure}`);
    }
  }
  saveJson('steam_store_kr_cache.json', cache);
  log(`  Steam Store 한국어 정보 결과: 성공 ${success} · 실패 ${failure} · 캐시 전체 ${Object.keys(cache).length}`);
  return cache;
}

// Steam 상점의 모든 게임 번호 (키 필요, 한 번에 최대 50,000개, appid 순서)
async function getAppList() {
  const apps = [];
  let last = 0;
  for (let page = 1; ; page++) {
    const r = await steamGet('IStoreService/GetAppList/v1/', {
      include_games: 'true', include_dlc: 'false', include_software: 'false', include_videos: 'false',
      include_hardware: 'false', max_results: 50000, ...(last ? { last_appid: last } : {}),
    });
    const resp = r.json?.response;
    if (r.status !== 200 || !resp) throw new Error(`Steam 게임 목록(GetAppList)을 받지 못함 (${r.status}) ${short(r.text)}`);
    for (const a of resp.apps || []) if (Number.isInteger(a.appid) && a.appid > 0) apps.push(a.appid);
    if (!resp.have_more_results || !(resp.last_appid > last)) break;
    if (page >= 1000) { warn('Steam 게임 목록이 너무 길어서 1000쪽까지만 받음'); break; }
    last = resp.last_appid;
  }
  if (apps.length === 0) throw new Error('Steam 게임 목록(GetAppList)이 비어 있음');
  return [...new Set(apps)].sort((a, b) => a - b);
}

// 게임 여러 개의 리뷰 수·긍정 비율 (키 없이, 200개씩). 결과: appid → [긍정 %, 리뷰 수]
let savedBrowseSample = false;
async function getReviewStats(ids) {
  const input = {
    ids: ids.map((appid) => ({ appid })),
    context: { language: 'english', country_code: cfg.countries[0], steam_realm: 1 },
    data_request: { include_reviews: true },
  };
  const r = await request('steam', `${cfg.steamBase}/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`);
  if (!savedBrowseSample) { // 실제 응답 모양을 확인할 수 있게 첫 응답 하나를 남김
    savedBrowseSample = true;
    save('steam_items_sample.json', r.json ?? r.text);
  }
  if (r.status === 200 && r.json?.response) {
    const found = new Map();
    for (const it of r.json.response.store_items || []) {
      const appid = it.appid ?? it.id;
      const s = it.reviews?.summary_filtered;
      if (it.success === 1 && Number.isInteger(appid) && Number.isFinite(s?.percent_positive) && Number.isFinite(s?.review_count)) {
        found.set(appid, [s.percent_positive, s.review_count]);
      }
    }
    return found;
  }
  if (r.status === 400 || r.status === 414) { // 요청이 너무 길거나 이상한 번호가 섞임 → 반으로 나눠 다시
    if (ids.length === 1) return new Map();
    const half = Math.ceil(ids.length / 2);
    return new Map([...await getReviewStats(ids.slice(0, half)), ...await getReviewStats(ids.slice(half))]);
  }
  throw new Error(`Steam 리뷰 확인(GetItems) 실패 (${r.status}) ${short(r.text)}`);
}

async function steamGet(path, params) {
  const qs = new URLSearchParams({ key: cfg.steamKey, ...params });
  const r = await request('steam', `${cfg.steamBase}/${path}?${qs}`);
  if (r.status === 401 || r.status === 403) throw new Error('Steam API 키가 틀렸습니다 (401/403). STEAM_API_KEY를 확인하세요.');
  if (r.status !== 200) warn(`Steam ${path} 응답 ${r.status}`);
  return r;
}

// ---------------------------------------------------------------- ITAD
async function lookupItadIds(appids, rawName) {
  const result = {};
  for (let i = 0; i < appids.length; i += 200) {
    const body = appids.slice(i, i + 200).map((a) => `app/${a}`);
    const r = await itad('POST', `/lookup/id/shop/${STEAM_SHOP_ID}/v1`, null, body);
    if (r.status !== 200 || typeof r.json !== 'object' || r.json === null) throw new Error(`ITAD Lookup 실패 (${r.status}) ${short(r.text)}`);
    Object.assign(result, r.json);
  }
  if (rawName) save(rawName, result);
  return result;
}

// Steam AppID 조회 실패 시 제목으로 재조회한다.
// 제목이 같아도 다른 에디션일 수 있으므로 GameInfo의 Steam AppID까지 같을 때만 연결한다.
// 검증할 수 없으면 ITAD ID를 비워 두되 기본 보유 게임 기록은 반드시 남긴다.
async function recoverMissingItadMappings(appNames, lookup, infos) {
  const missing = [...appNames.entries()].filter(([appid, name]) =>
    !lookup[`app/${appid}`] && typeof name === 'string' && name.trim());
  let recovered = 0, ambiguous = 0;
  for (const [appid, name] of missing) {
    const r = await itad('GET', '/games/lookup/v1', { title: name });
    if (r.status !== 200 || !r.json?.found || !r.json.game?.id) continue;
    const candidate = r.json.game;
    const equalName = (a, b) => String(a).normalize('NFKC').trim().toLocaleLowerCase('en') ===
      String(b).normalize('NFKC').trim().toLocaleLowerCase('en');
    if (!equalName(candidate.title, name)) { ambiguous++; continue; }
    const id = candidate.id;
    if (!(id in infos) || infos[id]?.info === null) {
      // 검증용 상세 데이터: 조회 실패 시 다음 수집에서 재시도
      await fetchInfo(id, infos);
    }
    const info = infos[id]?.info;
    if (Number(info?.appid) !== Number(appid) || !equalName(info?.title, name)) {
      ambiguous++;
      continue;
    }
    lookup[`app/${appid}`] = id;
    recovered++;
  }
  if (missing.length) log(`  ITAD 제목 재조회: 대상 ${missing.length}개 · AppID 검증 성공 ${recovered}개 · 미검증 ${ambiguous}개`);
  if (missing.length > recovered) warn(`ITAD에서 확인되지 않은 보유 게임 ${missing.length - recovered}개: Steam 보유 기록은 유지하고 ITAD 상세 정보만 비워 둠`);
  saveJson('itad_info.json', infos);
}

// 나라별 Steam 할인. 할인 여부는 discounted_game에 행이 있느냐로 정하고, 평가 거르기는 추천 쿼리가 game 테이블로 한다.
// 그래서 할인은 조건 없이 받는다 (ITAD의 리뷰 조건 steamPerc·steamCount를 붙이면 실제 API에서 0개가 와서 빼고 보냄)
async function getDeals(cc) {
  const { steamPerc, steamCount, ...filter } = JSON.parse(cfg.dealFilter);
  if (steamPerc || steamCount) warn('DEAL_FILTER의 리뷰 조건(steamPerc·steamCount)은 빼고 받았음 (붙이면 할인이 0개로 옴)');
  const list = await fetchDeals(cc, filter, cfg.dealLimit);
  save(`itad_deals_${cc}.json`, list);
  return list;
}

async function fetchDeals(cc, filter, max) {
  const list = [];
  let offset = 0;
  for (let page = 1; list.length < max; page++) {
    const r = await itad('GET', '/deals/v2', {
      country: cc, shops: String(STEAM_SHOP_ID), mature: 'true', offset, limit: Math.min(200, max - list.length),
      sort: cfg.dealSort, ...(Object.keys(filter).length ? { filter: JSON.stringify(filter) } : {}),
    });
    if (page === 1) save(`itad_deals_${cc}_first_page.json`, r.json ?? r.text); // 실제 응답 확인용
    if (r.status !== 200 || !Array.isArray(r.json?.list)) throw new Error(`ITAD Deals ${cc} 실패 (${r.status}) ${short(r.text)}`);
    for (const item of r.json.list) {
      const shop = item?.deal?.shop;
      if (Number(shop?.id) !== STEAM_SHOP_ID && shop?.name !== 'Steam') continue; // Steam 할인만
      if (!list.some((d) => d.id === item.id)) list.push(item);
    }
    if (!r.json.hasMore || r.json.list.length === 0 || !(r.json.nextOffset > offset)) break;
    offset = r.json.nextOffset;
  }
  return list.slice(0, max);
}

// 보유·위시·할인 게임의 정보. 받은 정보는 raw/itad_info.json에 남겨 두고 다음 실행 때 다시 쓴다
// (REFRESH_INFO=1이면 이 게임들만 새로 받음. 게임 목록의 정보는 그대로 둠)
async function getInfos(ids, infos) {
  const todo = ids.filter((id) => cfg.refreshInfo || !(id in infos) || needsMature(infos[id]));
  log(`  ITAD 게임 정보: ${ids.length}개 (새로 받기 ${todo.length} · 지난번에 받은 것 ${ids.length - todo.length})` +
      (todo.length ? ` · 약 ${duration(todo.length * cfg.itadGapMs)}` : ''));
  let done = 0;
  let failed = 0;
  for (const id of todo) {
    if (!(await fetchInfo(id, infos))) failed++;
    if (++done % 50 === 0) {
      log(`    ${done}/${todo.length}`);
      saveJson('itad_info.json', infos); // 중간에 멈춰도 다음 실행 때 이어서 받음
    }
  }
  saveJson('itad_info.json', infos);
  if (failed) warn(`ITAD 게임 정보 ${failed}개를 받지 못함 → 대기열로 남김 (다음 실행 때 다시 시도)`);
  const missing = ids.filter((id) => infos[id] && infos[id].info === null).length;
  if (missing) warn(`ITAD에 게임 정보가 없는 게임 ${missing}개 (404) → 대기열로 남김`);
}

async function fetchInfo(id, infos) {
  const r = await itad('GET', '/games/info/v2', { id });
  if (r.status === 200 && r.json?.id) infos[id] = { fetchedAt: new Date().toISOString(), info: slimInfo(r.json) };
  else if (r.status === 404) infos[id] = { fetchedAt: new Date().toISOString(), info: null };
  else return false;
  return true;
}

// 게임 정보에서 테이블에 쓰는 값만 남긴다 (게임 수천 개를 저장해도 파일이 작게)
function slimInfo(i) {
  const a = i.assets || {};
  const k = ['banner400', 'banner300', 'banner600', 'banner145', 'boxart'].find((key) => a[key]);
  return {
    id: i.id, title: i.title, type: i.type, appid: i.appid, releaseDate: i.releaseDate, mature: typeof i.mature === 'boolean' ? i.mature : null,
    assets: k ? { [k]: a[k] } : {}, tags: i.tags, developers: i.developers, publishers: i.publishers,
    reviews: (i.reviews || []).filter((r) => r.source === 'Steam').map((r) => ({ source: 'Steam', score: r.score, count: r.count })),
  };
}

async function itad(method, path, params, body) {
  const qs = params ? `?${new URLSearchParams(params)}` : '';
  const r = await request('itad', `${cfg.itadBase}${path}${qs}`, { method, body, headers: { 'ITAD-API-Key': cfg.itadKey } });
  if (r.status === 401 || r.status === 403) throw new Error(`ITAD API 키가 틀렸거나 권한이 없습니다 (${r.status}). ITAD_API_KEY를 확인하세요.`);
  return r;
}

// ---------------------------------------------------------------- 게임 목록 채우기
// 기준(긍정 비율·리뷰 수)을 넘는 Steam 게임 전부를 game 테이블에 넣는다. 한 번에 다 못 받으므로
// 실행할 때마다 CATALOG_MINUTES분 동안 이어서 받고, 진행 상황은 raw/에 남긴다.
//   raw/steam_catalog.json  Steam 게임 번호 목록, 어디까지 확인했는지, 게임별 [긍정 %, 리뷰 수], ITAD 번호
//   raw/itad_info.json      게임 정보 (보유·위시·할인 게임과 함께 씀)
async function fillCatalog(infos) {
  const st = loadJson('steam_catalog.json', {});
  st.stats ||= {};
  st.itad ||= {};
  if (cfg.catalogMinutes > 0) {
    phase = 'catalog';
    const deadline = Date.now() + cfg.catalogMinutes * 60000;
    const timeUp = () => stopping || Date.now() >= deadline;
    log(`  게임 목록 채우기 (긍정 ${cfg.catalogMinScore}% 이상 · 리뷰 ${fmt(cfg.catalogMinReviews)}개 이상): 이번에 최대 ${minutes(cfg.catalogMinutes)}`);
    log('    Ctrl+C를 누르면 받은 데까지 저장하고 SQL을 씁니다. 다시 실행하면 이어서 받습니다');
    let failed = 0;
    try {
      // ① Steam 게임 번호 목록 (처음, 또는 마지막 확인이 RESCAN_DAYS일 넘게 지났을 때)
      const stale = st.scanDoneAt && Date.now() - Date.parse(st.scanDoneAt) > RESCAN_DAYS * DAY;
      if (!Array.isArray(st.list) || stale) {
        if (stale) log(`    마지막 확인이 ${RESCAN_DAYS}일 넘게 지나서 Steam 게임을 처음부터 다시 확인합니다`);
        st.list = await getAppList();
        st.next = 0;
        st.scanStartedAt = new Date().toISOString();
        st.scanDoneAt = null;
        saveJson('steam_catalog.json', st);
        log(`    Steam 게임 ${fmt(st.list.length)}개`);
      }
      // ② 200개씩 리뷰 수·긍정 비율 확인
      if (st.next < st.list.length && !timeUp()) {
        log(`    리뷰 확인 ${fmt(st.next)}/${fmt(st.list.length)} · 다 하려면 약 ${duration(Math.ceil((st.list.length - st.next) / BROWSE_BATCH) * cfg.steamGapMs)}`);
        let n = 0;
        const t0 = Date.now();
        while (st.next < st.list.length && !timeUp()) {
          const ids = st.list.slice(st.next, st.next + BROWSE_BATCH);
          const found = await getReviewStats(ids);
          for (const appid of ids) {
            const s = found.get(appid);
            if (s && s[1] >= MIN_KEPT_REVIEWS) st.stats[appid] = s;
            else delete st.stats[appid];
          }
          st.next += ids.length;
          pace.browse = (Date.now() - t0) / ++n;
          if (n % 25 === 0) {
            saveJson('steam_catalog.json', st);
            log(`    리뷰 확인 ${fmt(st.next)}/${fmt(st.list.length)} · 기준 통과 ${fmt(passList(st).length)}개 · ` +
                `남은 시간 약 ${duration(Math.ceil((st.list.length - st.next) / BROWSE_BATCH) * pace.browse)}`);
          }
        }
        if (st.next >= st.list.length) st.scanDoneAt = new Date().toISOString();
        saveJson('steam_catalog.json', st);
      }
      // ③ 기준을 넘는 게임의 ITAD 번호 (200개씩)
      const pass = passList(st);
      const unknown = pass.filter(([appid]) => !(appid in st.itad)).map(([appid]) => appid);
      for (let i = 0; i < unknown.length && !timeUp(); i += 200) {
        const part = unknown.slice(i, i + 200);
        const found = await lookupItadIds(part);
        for (const appid of part) st.itad[appid] = found[`app/${appid}`] || null;
      }
      saveJson('steam_catalog.json', st);
      // ④ 게임 정보 (리뷰가 많은 게임부터 하나씩)
      const todo = [...new Set(pass.map(([appid]) => st.itad[appid]).filter((id) => id && (!(id in infos) || needsMature(infos[id]))))];
      if (todo.length && !timeUp()) {
        log(`    게임 정보 ${fmt(todo.length)}개 남음 · 다 하려면 약 ${duration(todo.length * cfg.itadGapMs)}`);
        let done = 0;
        const t0 = Date.now();
        for (const id of todo) {
          if (timeUp()) break;
          if (!(await fetchInfo(id, infos))) failed++;
          pace.info = (Date.now() - t0) / ++done;
          if (done % 200 === 0) {
            saveJson('itad_info.json', infos);
            log(`    게임 정보 ${fmt(done)}/${fmt(todo.length)} · 남은 시간 약 ${duration((todo.length - done) * pace.info)}`);
          }
        }
      }
    } catch (e) {
      warn(`게임 목록 채우기를 중간에 멈춤: ${e.message} → 받은 데까지는 저장했고, 다시 실행하면 이어서 받음`);
    }
    saveJson('steam_catalog.json', st);
    saveJson('itad_info.json', infos);
    if (failed) warn(`게임 목록의 게임 정보 ${failed}개를 받지 못함 → 다음 실행 때 다시 시도`);
    if (stopping) log('    Ctrl+C로 멈춤: 받은 데까지 저장했습니다');
    else if (Date.now() >= deadline) log(`    이번 시간(${minutes(cfg.catalogMinutes)})을 다 써서 멈춤`);
    phase = 'run';
  }
  return summarizeCatalog(st, infos);
}

// 기준을 넘는 게임: [appid, 긍정 %, 리뷰 수], 리뷰 많은 순
function passList(st) {
  return Object.entries(st.stats)
    .map(([appid, [pct, count]]) => [Number(appid), pct, count])
    .filter(([, pct, count]) => pct >= cfg.catalogMinScore && count >= cfg.catalogMinReviews)
    .sort((a, b) => b[2] - a[2] || a[0] - b[0]);
}

function summarizeCatalog(st, infos) {
  const total = Array.isArray(st.list) ? st.list.length : 0;
  const checked = Math.min(st.next || 0, total);
  const pass = passList(st);
  const ready = [];
  let missing = 0;
  for (const [appid, pct, count] of pass) {
    const id = st.itad[appid];
    if (id && infos[id]?.info) ready.push({ appid, itadId: id, pct, count });
    else if (id === null || (id && infos[id] && infos[id].info === null)) missing++;
  }
  ready.sort((a, b) => a.appid - b.appid);
  const left = pass.length - ready.length - missing;
  const scanLeft = total - checked;
  const done = total > 0 && scanLeft === 0 && left === 0;
  const lines = [`게임 목록 (긍정 ${cfg.catalogMinScore}% 이상 · 리뷰 ${fmt(cfg.catalogMinReviews)}개 이상)`];
  if (total === 0) {
    lines.push(cfg.catalogMinutes > 0 ? '  Steam 게임 목록을 받지 못함 (아래 확인할 것 참고)' : '  아직 시작 안 함 (CATALOG_MINUTES=0)');
  } else {
    lines.push(`  Steam 게임 ${fmt(total)}개 중 ${fmt(checked)}개 확인 · 기준 통과 ${fmt(pass.length)}개 · 정보까지 받음 ${fmt(ready.length)}개` +
               (missing ? ` · ITAD에 없음 ${fmt(missing)}개` : ''));
    const eta = Math.ceil(scanLeft / BROWSE_BATCH) * pace.browse + left * pace.info;
    lines.push(done ? '  다 채웠습니다' : `  남은 일: 약 ${duration(eta)}${scanLeft ? ' 이상 (아직 확인 안 한 게임이 있음)' : ''} → 다시 실행하면 이어서 받습니다`);
    if (checked >= 1000 && Object.keys(st.stats).length === 0) {
      lines.push(`  Steam 리뷰 정보를 하나도 받지 못했습니다. ${join(cfg.rawDir, 'steam_items_sample.json')}과 이 화면을 팀에 보내 주세요`);
    }
  }
  return { ready, lines, done, total, checked, pass: pass.length, missing };
}

// ---------------------------------------------------------------- 요청 (간격 두기 · 429 · 다시 시도)
const lastCall = { steam: 0, itad: 0 };
async function request(kind, url, { method = 'GET', body, headers = {} } = {}) {
  const gap = kind === 'itad' ? cfg.itadGapMs : cfg.steamGapMs;
  for (let attempt = 1; ; attempt++) {
    const wait = lastCall[kind] + gap - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall[kind] = Date.now();
    stats[kind]++;
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(30000),
      });
    } catch (e) {
      if (attempt >= 4) throw new Error(`${kind} 서버에 연결하지 못했습니다 (${e.cause?.code || e.message}). 인터넷 연결을 확인하세요.`);
      stats.retries++;
      await sleep(2000 * attempt);
      continue;
    }
    if (res.status === 429) {
      const sec = retryAfter(res.headers.get('retry-after'));
      if (attempt >= 6) throw new Error(`${kind} 요청 한도 초과(429)가 계속됩니다. 잠시 뒤 다시 실행하세요.`);
      stats.waits429++;
      log(`    요청 한도 초과(429): ${sec}초 쉬고 다시 시도`);
      await sleep(sec * 1000);
      continue;
    }
    if (res.status >= 500 && attempt < 4) {
      stats.retries++;
      await sleep(2000 * attempt);
      continue;
    }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* JSON이 아닌 응답 */ }
    return { status: res.status, json, text };
  }
}

function retryAfter(v) {
  if (!v) return 10;
  const n = Number(v);
  const sec = Number.isFinite(n) ? n : Math.ceil((Date.parse(v) - Date.now()) / 1000);
  return Math.min(Math.max(Number.isFinite(sec) ? sec : 10, 1), 300);
}

// ---------------------------------------------------------------- 테이블 행 만들기
function buildRows(users, appNames, wishApps, lookup, deals, infos, catalog, dealSteamAppIds, steamStore) {
  const now = iso(started);
  const games = new Map(); // steam_app_id → game 행
  const itadOwner = new Map(); // itad_game_id → steam_app_id (UNIQUE라서 한 게임에만)

  const addGame = (appid, itadId, fallbackTitle) => {
    if (games.has(appid)) return games.get(appid);
    const g = { appid, itadId: null, title: fallbackTitle, titleKr: null, description: null, mature: null, supportsKr: null,
                type: null, releaseDate: null, banner: null, score: null, count: null, checkedAt: null, steam: null,
                tags: [], devs: [], pubs: [] };
    games.set(appid, g);
    if (itadId) linkItad(g, itadId);
    return g;
  };
  const linkItad = (g, itadId) => {
    const owner = itadOwner.get(itadId);
    if (owner === undefined) { itadOwner.set(itadId, g.appid); g.itadId = itadId; return true; }
    if (owner !== g.appid) warn(`Steam 게임 ${owner}와 ${g.appid}가 같은 ITAD 번호라서 ${owner}에만 연결함`);
    return owner === g.appid;
  };

  // 보유·위시 게임 (Steam AppID 기준)
  for (const [appid, name] of appNames) addGame(appid, lookup[`app/${appid}`] || null, name);
  let wishNoName = 0;
  for (const appid of wishApps) {
    if (games.has(appid)) continue;
    const itadId = lookup[`app/${appid}`];
    const info = itadId && infos[itadId]?.info;
    if (!info) { wishNoName++; continue; } // 이름을 알 수 없어 game 행을 못 만듦
    addGame(appid, itadId, info.title);
  }
  if (wishNoName) warn(`ITAD에서 이름을 못 찾은 위시리스트 게임 ${wishNoName}개는 뺐음`);

  // 할인 게임: 게임 정보의 appid로 game 행을 만든다 (DLC·번들 등은 할인 목록에만)
  let dealOnly = 0;
  for (const cc of Object.keys(deals)) {
    for (const d of deals[cc]) {
      const info = infos[d.id]?.info;
      if (itadOwner.has(d.id)) continue;
      if (!info || !Number.isInteger(info.appid) || info.type !== 'game') { dealOnly++; continue; }
      const g = games.get(info.appid);
      if (g && g.itadId && g.itadId !== d.id) { dealOnly++; continue; }
      if (g) linkItad(g, d.id);
      else addGame(info.appid, d.id, info.title);
    }
  }

  // 게임 목록: 기준을 넘고 게임 정보까지 받은 게임 (아직 정보를 못 받은 게임은 다음 실행 때 들어감)
  let fromCatalog = 0;
  let sharedId = 0;
  for (const c of catalog.ready) {
    const g = games.get(c.appid);
    if (g) {
      g.steam = [c.pct, c.count];
      if (!g.itadId && !itadOwner.has(c.itadId)) linkItad(g, c.itadId);
      continue;
    }
    if (itadOwner.has(c.itadId)) { sharedId++; continue; }
    addGame(c.appid, c.itadId, infos[c.itadId].info.title).steam = [c.pct, c.count];
    fromCatalog++;
  }
  if (sharedId) warn(`게임 목록의 ${sharedId}개는 다른 Steam 게임과 ITAD 번호가 같아서 뺐음`);

  // 게임 정보 채우기
  const companies = new Map();
  const tagIds = new Map(); // 비교용 키 → { id, name }
  const tagKey = (t) => t.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();
  for (const g of games.values()) {
    const cached = g.itadId && infos[g.itadId];
    if (!cached?.info) continue;
    const info = cached.info;
    g.title = info.title || g.title;
    g.type = info.type ?? null;
    g.releaseDate = isDate(info.releaseDate) ? info.releaseDate : null;
    g.banner = pickAsset(info.assets);
    // 리뷰: ITAD가 준 Steam 리뷰, 없으면 게임 목록에서 Steam에 직접 확인한 값
    const steam = (info.reviews || []).find((r) => r.source === 'Steam');
    g.score = Number.isFinite(steam?.score) ? Math.round(steam.score) : (g.steam ? g.steam[0] : null);
    g.count = Number.isFinite(steam?.count) ? Math.round(steam.count) : (g.steam ? g.steam[1] : null);
    g.checkedAt = isoOrNull(cached.fetchedAt) || iso(started);
    g.mature = typeof info.mature === 'boolean' ? (info.mature ? 1 : 0) : null;
    const store = steamStore[g.appid];
    if (store) {
      g.titleKr = store.titleKr ?? null;
      g.description = store.description ?? null;
      g.supportsKr = [0, 1].includes(store.supportsKr) ? store.supportsKr : null;
    }
    for (const t of info.tags || []) {
      if (typeof t !== 'string' || !t.trim() || [...t].length > 50) continue;
      const k = tagKey(t);
      if (!tagIds.has(k)) tagIds.set(k, { id: tagIds.size + 1, name: t.trim() });
      if (!g.tags.includes(tagIds.get(k).id)) g.tags.push(tagIds.get(k).id);
    }
    for (const [role, arr] of [['DEVELOPER', info.developers], ['PUBLISHER', info.publishers]]) {
      for (const c of arr || []) {
        if (!Number.isInteger(c?.id) || c.id < 0 || !c.name) continue;
        if (!companies.has(c.id)) companies.set(c.id, cut(c.name, 255));
        const list = role === 'DEVELOPER' ? g.devs : g.pubs;
        if (!list.includes(c.id)) list.push(c.id);
      }
    }
  }
  for (const g of games.values()) {
    const store = steamStore[g.appid];
    if (store) {
      g.titleKr ??= store.titleKr ?? null;
      g.description ??= store.description ?? null;
      g.supportsKr ??= [0, 1].includes(store.supportsKr) ? store.supportsKr : null;
    }
    if (!g.title) g.title = `Steam App ${g.appid}`;
    g.title = cut(g.title, 255);
  }

  // 할인 행
  const dealRows = [];
  let skipped = 0;
  for (const cc of Object.keys(deals)) {
    for (const d of deals[cc]) {
      const p = d.deal?.price, reg = d.deal?.regular;
      const ok = p && reg && Number.isFinite(p.amount) && Number.isFinite(reg.amount) && p.amount >= 0
        && p.amount <= reg.amount && /^[A-Z]{3}$/.test(p.currency || '') && Number.isInteger(d.deal.cut)
        && d.deal.cut >= 0 && d.deal.cut <= 100 && typeof d.deal.url === 'string' && d.deal.url.length <= 500;
      if (!ok) { skipped++; continue; }
      dealRows.push({
        cc, itadId: d.id, title: cut(d.title, 255),
        titleKr: steamStore[dealSteamAppIds[d.id]]?.titleKr ?? null,
        description: steamStore[dealSteamAppIds[d.id]]?.description ?? null,
        type: d.type ?? null,
        mature: typeof d.mature === 'boolean' ? (d.mature ? 1 : 0)
          : (typeof infos[d.id]?.info?.mature === 'boolean' ? (infos[d.id].info.mature ? 1 : 0) : null),
        supportsKr: [0, 1].includes(steamStore[dealSteamAppIds[d.id]]?.supportsKr)
          ? steamStore[dealSteamAppIds[d.id]].supportsKr : null,
        regular: reg.amount, sale: p.amount, cut: d.deal.cut,
        storeLow: Number.isFinite(d.deal.storeLow?.amount) ? d.deal.storeLow.amount : null,
        currency: p.currency, expiresAt: isoOrNull(d.deal.expiry),
        image: pickAsset(d.assets), url: d.deal.url, fetchedAt: now,
      });
    }
  }
  if (skipped) warn(`형식이 이상한 할인 ${skipped}개는 뺐음 (할인가 > 정가 등)`);

  const owned = [], wish = [];
  for (const u of users) {
    for (const o of u.owned || []) {
      owned.push({ userId: u.userId, appid: o.appid, play: o.playtime_forever || 0, play2: o.playtime_2weeks || 0,
                   last: o.rtime_last_played > 0 ? iso(new Date(o.rtime_last_played * 1000)) : null });
    }
    for (const appid of u.wish) if (games.has(appid)) wish.push({ userId: u.userId, appid });
  }

  const gameList = [...games.values()].sort((a, b) => a.appid - b.appid);
  const checked = gameList.filter((g) => g.checkedAt).length;
  return {
    users, games: gameList, companies, tags: [...tagIds.values()], owned, wish, deals: dealRows,
    counts: {
      steam_user: users.length,
      game: `${gameList.length} (정보 받음 ${checked} · 대기 ${gameList.length - checked} · 게임 목록에서 더한 것 ${fromCatalog})`,
      tag: tagIds.size,
      game_tag: gameList.reduce((s, g) => s + g.tags.length, 0),
      company: companies.size,
      game_company: gameList.reduce((s, g) => s + g.devs.length + g.pubs.length, 0),
      owned_game: owned.length,
      wishlist: wish.length,
      discounted_game: `${dealRows.length} (${Object.keys(deals).map((cc) => `${cc} ${dealRows.filter((d) => d.cc === cc).length}`).join(' · ')}, 게임 정보 없는 할인 ${dealOnly})`,
    },
  };
}

function pickAsset(a) {
  const url = a?.banner400 || a?.banner300 || a?.banner600 || a?.banner145 || a?.boxart || null;
  return url && url.length <= 500 ? url : null;
}

// ---------------------------------------------------------------- SQL 쓰기
function toSql(r, catalog) {
  const out = [];
  out.push(`-- 스팀조아 ${MOCK ? '시험용 데이터 (가짜 API)' : '실제 데이터'} (MySQL 8.0.19 이상 · utf8mb4) · ${cfg.out}
-- collect.mjs가 ${started.toISOString().replace(/\.\d+Z$/, 'Z')}(UTC)에 ${MOCK ? 'mock-api.mjs(가짜 API 서버)' : 'Steam Web API와 IsThereAnyDeal API'}에서 받은 값으로 만들었습니다.
-- 가격·할인율·링크는 ITAD가 준 그대로입니다. 출처: IsThereAnyDeal (https://isthereanydeal.com)
--
-- 넣는 법: 01_schema.sql로 테이블을 새로 만든 다음 02_dummy_data.sql 대신 이 파일을 실행하세요.
--   mysql -u root -p --default-character-set=utf8mb4 steamjoa < 01_schema.sql
--   mysql -u root -p --default-character-set=utf8mb4 steamjoa < ${cfg.out}
--
-- 주의: 실제 사용자의 SteamID와 보유 게임이 들어 있습니다. 공개 저장소에 올리지 마세요 (.gitignore에 있음).
-- 시각 값은 '...+00:00'(UTC)로 적혀 있고, MySQL이 넣을 때 접속한 세션의 시간대로 바꿉니다.
--
-- 들어 있는 것
${Object.entries(r.counts).map(([t, n]) => `--   ${t.padEnd(16)} ${n}`).join('\n')}
--
${catalog.lines.map((l) => `-- ${l}`).join('\n')}

SET NAMES utf8mb4;
START TRANSACTION;
`);
  insert(out, 'steam_user', ['user_id', 'steam_id', 'nickname', 'profile_url', 'preferred_country', 'last_library_synced_at'],
    r.users.map((u) => [u.userId, u.steamId, u.nickname, u.profileUrl, cfg.countries[0], iso(started)]));
  insert(out, 'company', ['company_id', 'company_name'],
    [...r.companies.entries()].sort((a, b) => a[0] - b[0]).map(([id, name]) => [id, name]));
  insert(out, 'tag', ['tag_id', 'tag_name'], r.tags.map((t) => [t.id, t.name]));
  insert(out, 'game', ['steam_app_id', 'itad_game_id', 'title', 'title_kr', 'description', 'type', 'mature', 'release_date',
                       'supports_kr', 'banner_url', 'steam_review_score', 'steam_review_count', 'itad_checked_at'],
    r.games.map((g) => [g.appid, g.itadId, g.title, g.titleKr, g.description, g.type, g.mature, g.releaseDate,
                        g.supportsKr, g.banner, g.score === null ? null : Math.min(Math.max(g.score, 0), 100), g.count, g.checkedAt]));
  insert(out, 'game_company', ['steam_app_id', 'company_id', 'role'],
    r.games.flatMap((g) => [...g.devs.map((c) => [g.appid, c, 'DEVELOPER']), ...g.pubs.map((c) => [g.appid, c, 'PUBLISHER'])]));
  insert(out, 'game_tag', ['steam_app_id', 'tag_id'], r.games.flatMap((g) => g.tags.map((t) => [g.appid, t])));
  insert(out, 'owned_game', ['user_id', 'steam_app_id', 'playtime_minutes', 'playtime_2weeks_minutes', 'last_played_at'],
    r.owned.map((o) => [o.userId, o.appid, o.play, o.play2, o.last]));
  insert(out, 'wishlist', ['user_id', 'steam_app_id'], r.wish.map((w) => [w.userId, w.appid]));
  insert(out, 'discounted_game', ['country_code', 'itad_game_id', 'title', 'title_kr', 'type', 'description', 'mature', 'supports_kr',
                                  'regular_price', 'sale_price', 'discount_rate', 'store_low_price', 'currency', 'expires_at',
                                  'image_url', 'deal_url', 'fetched_at'],
    r.deals.map((d) => [d.cc, d.itadId, d.title, d.titleKr, d.type, d.description, d.mature, d.supportsKr, d.regular,
                        d.sale, d.cut, d.storeLow, d.currency, d.expiresAt, d.image, d.url, d.fetchedAt]));
  out.push('COMMIT;\n');
  return out.join('\n');
}

function insert(out, table, cols, rows) {
  if (rows.length === 0) { out.push(`-- ${table}: 0행\n`); return; }
  for (let i = 0; i < rows.length; i += 500) {
    out.push(`INSERT INTO ${table} (${cols.join(', ')}) VALUES\n` +
      rows.slice(i, i + 500).map((r) => `  (${r.map(q).join(', ')})`).join(',\n') + ';\n');
  }
}

function q(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  return `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/\0/g, '\\0')
    .replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\x1a/g, '\\Z')}'`;
}

// ---------------------------------------------------------------- 도움 함수
function iso(d) { return d.toISOString().replace('T', ' ').replace(/\.\d+Z$/, '+00:00'); } // MySQL 8.0.19+ 시간대 붙은 값
function isoOrNull(s) { if (!s) return null; const d = new Date(s); return Number.isNaN(d.getTime()) ? null : iso(d); }
function isDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false;
  const d = new Date(`${s}T00:00:00Z`); // '2024-00-00'처럼 없는 날짜는 NULL로
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
}
function cut(s, n) { const a = [...String(s)]; return a.length > n ? a.slice(0, n).join('') : String(s); }
function short(t) { return String(t || '').slice(0, 200); }
function fmt(n) { return Number(n).toLocaleString('en-US'); }
function minutes(m) { return m < 1 ? `${Math.max(1, Math.round(m * 60))}초` : `${m}분`; }
function duration(ms) {
  if (ms < 60000) return `${Math.max(1, Math.round(ms / 1000))}초`;
  const m = Math.ceil(ms / 60000);
  return m < 60 ? `${m}분` : `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ''}`;
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function log(s) { console.log(s); }
function warn(s) { warnings.push(s); }
function save(name, data) { writeFileSync(join(cfg.rawDir, name), typeof data === 'string' ? data : JSON.stringify(data, null, 1), 'utf8'); }
// 진행 상황 파일: 다 쓴 다음 이름을 바꿔서, 쓰는 도중에 멈춰도 파일이 깨지지 않게 한다
function saveJson(name, data) {
  const p = join(cfg.rawDir, name);
  const text = JSON.stringify(data);
  try {
    writeFileSync(`${p}.tmp`, text, 'utf8');
    renameSync(`${p}.tmp`, p);
  } catch { // Windows에서 백신 등이 파일을 잠깐 잡고 있으면 이름 바꾸기가 실패할 수 있음 → 바로 쓰기
    writeFileSync(p, text, 'utf8');
    rmSync(`${p}.tmp`, { force: true });
  }
}
function loadJson(name, fallback) {
  const p = join(cfg.rawDir, name);
  if (!existsSync(p)) return fallback;
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch {
    warn(`${p}을(를) 읽지 못해서 처음부터 받음 (파일이 깨졌을 수 있음)`);
    return fallback;
  }
}
function env(name, def) { const v = process.env[name]; return v === undefined || v === '' ? def : v; }
function list(v) { return (v || '').split(',').map((s) => s.trim()).filter(Boolean); }
function int(v, name) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) { console.error(`[설정 오류] ${name}는 0 이상의 정수여야 합니다: ${v}`); process.exit(1); }
  return n;
}
function num(v, name) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) { console.error(`[설정 오류] ${name}는 0 이상의 숫자여야 합니다: ${v}`); process.exit(1); }
  return n;
}

function loadEnv(path) {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if (/^(['"]).*\1$/.test(v)) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}

function checkConfig() {
  const missing = [];
  if (!cfg.steamKey) missing.push('STEAM_API_KEY  (https://steamcommunity.com/dev/apikey 에서 발급)');
  if (!cfg.itadKey) missing.push('ITAD_API_KEY   (https://isthereanydeal.com/apps/my/ 에서 앱 등록 후 발급)');
  if (cfg.steamIds.length === 0) missing.push('STEAM_IDS      (쉼표로 구분한 SteamID 17자리 또는 프로필 주소)');
  if (missing.length) {
    console.error('[설정 필요] .env.example을 .env로 복사하고 다음 값을 채우세요.\n  ' + missing.join('\n  '));
    process.exit(1);
  }
  if (cfg.countries.some((c) => !/^[A-Z]{2}$/.test(c))) { console.error('[설정 오류] COUNTRIES는 KR,US처럼 두 글자 나라 코드'); process.exit(1); }
  if (cfg.catalogMinScore > 100) { console.error('[설정 오류] CATALOG_MIN_SCORE는 0~100 (긍정 비율 %)'); process.exit(1); }
  try { JSON.parse(cfg.dealFilter); } catch { console.error('[설정 오류] DEAL_FILTER가 올바른 JSON이 아닙니다'); process.exit(1); }
  if (typeof fetch !== 'function') { console.error('[설정 오류] Node.js 18 이상이 필요합니다 (node --version)'); process.exit(1); }
}
