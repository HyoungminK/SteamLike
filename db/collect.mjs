#!/usr/bin/env node
// 스팀조아 실제 데이터 수집기 · collect.mjs
// Steam Web API와 IsThereAnyDeal(ITAD) API에서 데이터를 받아 02_real_data.sql을 만든다.
//
// 실행:  node collect.mjs          (Node.js 18 이상, 설치할 패키지 없음)
// 설정:  .env 파일 또는 환경변수 (.env.example 참고). 키는 코드와 저장소에 쓰지 않는다.
// 결과:  02_real_data.sql   → 01_schema.sql 다음에 02_dummy_data.sql 대신 넣는다
//        raw/               → 받은 응답 원본 (확인용, ITAD 게임 정보는 다음 실행 때 다시 씀)
//
// 하는 일 (서비스의 동기화·갱신 작업과 같은 순서)
//   1) Steam  GetOwnedGames, GetWishlist   사용자마다 보유 게임·플레이 시간·위시리스트
//   2) ITAD   Lookup (Steam AppID → ITAD 번호)
//   3) ITAD   Deals  (나라별 Steam 할인, 쪽마다 최대 200개)
//   4) ITAD   Game Info (태그·개발사·배급사·리뷰) — 보유(플레이한 것)·위시·할인 게임
//   5) 테이블 9개에 맞춰 SQL 파일 쓰기
// ITAD 요청 한도(5분에 1000번)를 넘지 않게 요청 사이를 0.32초 띄우고, 429가 오면 Retry-After만큼 쉬었다가 다시 한다.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const STEAM_SHOP_ID = 61; // ITAD에서 Steam 상점 번호
const started = new Date();

// ---------------------------------------------------------------- 설정
// --mock: 키 없이 mock-api.mjs(가짜 API 서버)로 시험. .env는 읽지 않고 결과는 02_mock_data.sql
const MOCK = process.argv.includes('--mock');
if (MOCK) {
  const base = `http://localhost:${process.env.MOCK_PORT || 8787}`;
  Object.assign(process.env, {
    STEAM_API_KEY: 'mock-steam-key', ITAD_API_KEY: 'mock-itad-key',
    STEAM_IDS: '76561198000000101,https://steamcommunity.com/id/mockfriend/,76561198000000103,nobody',
    STEAM_API_BASE: base, ITAD_API_BASE: base, OUT: '02_mock_data.sql', RAW_DIR: 'raw-mock',
    ITAD_GAP_MS: '5', REFRESH_INFO: '1',
  });
} else {
  loadEnv('.env');
}
const cfg = {
  steamKey: env('STEAM_API_KEY'),
  itadKey: env('ITAD_API_KEY'),
  steamIds: list(env('STEAM_IDS')),
  countries: list(env('COUNTRIES', 'KR')).map((c) => c.toUpperCase()),
  dealLimit: int(env('DEAL_LIMIT', '300'), 'DEAL_LIMIT'),
  dealSort: env('DEAL_SORT', '-cut'),
  dealFilter: env('DEAL_FILTER', '{"steamPerc":{"min":70,"max":null},"steamCount":{"min":200,"max":null}}'),
  infoMax: int(env('INFO_MAX', '1500'), 'INFO_MAX'),
  out: env('OUT', '02_real_data.sql'),
  rawDir: env('RAW_DIR', 'raw'),
  refreshInfo: env('REFRESH_INFO', '0') === '1',
  steamBase: env('STEAM_API_BASE', 'https://api.steampowered.com').replace(/\/$/, ''),
  itadBase: env('ITAD_API_BASE', 'https://api.isthereanydeal.com').replace(/\/$/, ''),
  itadGapMs: int(env('ITAD_GAP_MS', '320'), 'ITAD_GAP_MS'),
};
checkConfig();

const warnings = [];
const stats = { steam: 0, itad: 0, retries: 0, waits429: 0 };

main().catch((e) => {
  console.error(`\n[중단] ${e.message}`);
  process.exit(2);
});

async function main() {
  log(`스팀조아 수집기 시작${MOCK ? ' (가짜 API)' : ''} · 사용자 ${cfg.steamIds.length}명 · 나라 ${cfg.countries.join(', ')}`);
  mkdirSync(cfg.rawDir, { recursive: true });

  // 1) Steam: 사용자, 보유 게임, 위시리스트
  const users = [];
  for (const input of cfg.steamIds) {
    const steamId = await resolveSteamId(input);
    if (!steamId) continue;
    if (users.some((u) => u.steamId === steamId)) {
      warn(`같은 사용자가 두 번 들어 있어 한 번만 넣음: ${input}`);
      continue;
    }
    const owned = await getOwnedGames(steamId);
    const wish = await getWishlist(steamId);
    users.push({ userId: users.length + 1, steamId, owned, wish });
    log(`  Steam ${steamId}: 보유 ${owned === null ? '비공개' : `${owned.length}개`} · 위시 ${wish.length}개`);
  }
  if (users.length === 0) throw new Error('받아 온 사용자가 없습니다. STEAM_IDS를 확인하세요.');

  // 2) ITAD Lookup: 보유·위시 게임의 Steam AppID → ITAD 번호
  const appNames = new Map(); // appid → Steam 이름
  for (const u of users) for (const g of u.owned || []) if (!appNames.has(g.appid)) appNames.set(g.appid, g.name || null);
  const wishApps = new Set(users.flatMap((u) => u.wish));
  const allApps = [...new Set([...appNames.keys(), ...wishApps])];
  const lookup = await lookupItadIds(allApps);
  log(`  ITAD Lookup: ${allApps.length}개 중 ${Object.values(lookup).filter(Boolean).length}개 찾음`);

  // 3) ITAD Deals: 나라별 Steam 할인
  const deals = {};
  for (const cc of cfg.countries) {
    deals[cc] = await getDeals(cc);
    log(`  ITAD 할인 ${cc}: ${deals[cc].length}개`);
  }

  // 4) ITAD Game Info: 플레이한 보유 게임(많이 한 순) → 위시 → 할인 순으로, 최대 INFO_MAX개
  const maxPlay = new Map();
  for (const u of users) for (const g of u.owned || []) {
    if ((g.playtime_forever || 0) > 0) maxPlay.set(g.appid, Math.max(maxPlay.get(g.appid) || 0, g.playtime_forever));
  }
  const want = [];
  const push = (id) => { if (id && !want.includes(id)) want.push(id); };
  [...maxPlay.entries()].sort((a, b) => b[1] - a[1]).forEach(([appid]) => push(lookup[`app/${appid}`]));
  [...wishApps].forEach((appid) => push(lookup[`app/${appid}`]));
  for (const cc of cfg.countries) deals[cc].forEach((d) => push(d.id));
  if (want.length > cfg.infoMax) warn(`게임 정보가 필요한 게임 ${want.length}개 중 INFO_MAX=${cfg.infoMax}개만 받음 (나머지는 대기열로 남음)`);
  const infos = await getInfos(want.slice(0, cfg.infoMax));

  // 5) 테이블 행 만들기 → SQL
  const rows = buildRows(users, appNames, wishApps, lookup, deals, infos);
  writeFileSync(cfg.out, toSql(rows), 'utf8');

  const sec = Math.round((Date.now() - started) / 1000);
  log(`\n완료: ${cfg.out} (${sec}초, Steam 요청 ${stats.steam}번 · ITAD 요청 ${stats.itad}번` +
      `${stats.waits429 ? ` · 429로 쉰 횟수 ${stats.waits429}` : ''}${stats.retries ? ` · 다시 시도 ${stats.retries}` : ''})`);
  for (const [t, n] of Object.entries(rows.counts)) log(`  ${t.padEnd(16)} ${n}`);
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
  return games.filter((g) => Number.isInteger(g.appid) && g.appid > 0);
}

async function getWishlist(steamId) {
  const r = await steamGet('IWishlistService/GetWishlist/v1/', { steamid: steamId });
  save(`steam_wishlist_${steamId}.json`, r.json ?? r.text);
  const items = r.json?.response?.items;
  if (!Array.isArray(items)) return [];
  return [...new Set(items.map((i) => i.appid).filter((a) => Number.isInteger(a) && a > 0))];
}

async function steamGet(path, params) {
  const qs = new URLSearchParams({ key: cfg.steamKey, ...params });
  const r = await request('steam', `${cfg.steamBase}/${path}?${qs}`);
  if (r.status === 401 || r.status === 403) throw new Error('Steam API 키가 틀렸습니다 (401/403). STEAM_API_KEY를 확인하세요.');
  if (r.status !== 200) warn(`Steam ${path} 응답 ${r.status}`);
  return r;
}

// ---------------------------------------------------------------- ITAD
async function lookupItadIds(appids) {
  const result = {};
  for (let i = 0; i < appids.length; i += 200) {
    const body = appids.slice(i, i + 200).map((a) => `app/${a}`);
    const r = await itad('POST', `/lookup/id/shop/${STEAM_SHOP_ID}/v1`, null, body);
    if (r.status !== 200 || typeof r.json !== 'object' || r.json === null) throw new Error(`ITAD Lookup 실패 (${r.status}) ${short(r.text)}`);
    Object.assign(result, r.json);
  }
  save('itad_lookup.json', result);
  return result;
}

async function getDeals(cc) {
  const filter = JSON.parse(cfg.dealFilter);
  const list = [];
  let offset = 0;
  for (let page = 1; list.length < cfg.dealLimit; page++) {
    const r = await itad('GET', '/deals/v2', {
      country: cc, shops: String(STEAM_SHOP_ID), offset, limit: Math.min(200, cfg.dealLimit - list.length),
      sort: cfg.dealSort, filter: JSON.stringify(filter),
    });
    if (r.status !== 200 || !Array.isArray(r.json?.list)) throw new Error(`ITAD Deals ${cc} 실패 (${r.status}) ${short(r.text)}`);
    for (const item of r.json.list) {
      if (item?.deal?.shop?.id !== STEAM_SHOP_ID) continue; // Steam 할인만
      if (!list.some((d) => d.id === item.id)) list.push(item);
    }
    if (!r.json.hasMore || r.json.list.length === 0 || !(r.json.nextOffset > offset)) break;
    offset = r.json.nextOffset;
  }
  save(`itad_deals_${cc}.json`, list);
  return list.slice(0, cfg.dealLimit);
}

async function getInfos(ids) {
  const cachePath = join(cfg.rawDir, 'itad_info.json');
  const cache = !cfg.refreshInfo && existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, 'utf8')) : {};
  const infos = {};
  const todo = ids.filter((id) => !(id in cache));
  log(`  ITAD 게임 정보: ${ids.length}개 (새로 받기 ${todo.length} · 지난번에 받은 것 ${ids.length - todo.length})` +
      (todo.length ? ` · 약 ${duration(todo.length * cfg.itadGapMs)}` : ''));
  let done = 0;
  for (const id of todo) {
    const r = await itad('GET', '/games/info/v2', { id });
    if (r.status === 200 && r.json?.id) cache[id] = { fetchedAt: new Date().toISOString(), info: r.json };
    else if (r.status === 404) cache[id] = { fetchedAt: new Date().toISOString(), info: null };
    else warn(`ITAD Game Info ${id} 실패 (${r.status}) → 대기열로 남김`);
    if (++done % 50 === 0) {
      log(`    ${done}/${todo.length}`);
      save('itad_info.json', cache); // 중간에 멈춰도 다음 실행 때 이어서 받음
    }
  }
  save('itad_info.json', cache);
  for (const id of ids) if (cache[id]?.info) infos[id] = cache[id];
  const missing = ids.filter((id) => cache[id] && cache[id].info === null).length;
  if (missing) warn(`ITAD에 게임 정보가 없는 게임 ${missing}개 (404) → 대기열로 남김`);
  return infos;
}

async function itad(method, path, params, body) {
  const qs = params ? `?${new URLSearchParams(params)}` : '';
  const r = await request('itad', `${cfg.itadBase}${path}${qs}`, { method, body, headers: { 'ITAD-API-Key': cfg.itadKey } });
  if (r.status === 401 || r.status === 403) throw new Error(`ITAD API 키가 틀렸거나 권한이 없습니다 (${r.status}). ITAD_API_KEY를 확인하세요.`);
  return r;
}

// ---------------------------------------------------------------- 요청 (간격 두기 · 429 · 다시 시도)
const lastCall = { steam: 0, itad: 0 };
async function request(kind, url, { method = 'GET', body, headers = {} } = {}) {
  const gap = kind === 'itad' ? cfg.itadGapMs : 400;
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
function buildRows(users, appNames, wishApps, lookup, deals, infos) {
  const now = iso(started);
  const games = new Map(); // steam_app_id → game 행
  const itadOwner = new Map(); // itad_game_id → steam_app_id (UNIQUE라서 한 게임에만)

  const addGame = (appid, itadId, fallbackTitle) => {
    if (games.has(appid)) return games.get(appid);
    const g = { appid, itadId: null, title: fallbackTitle, type: null, releaseDate: null, banner: null,
                score: null, count: null, checkedAt: null, tags: [], devs: [], pubs: [] };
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
    const steam = (info.reviews || []).find((r) => r.source === 'Steam');
    g.score = Number.isFinite(steam?.score) ? Math.round(steam.score) : null;
    g.count = Number.isFinite(steam?.count) ? Math.round(steam.count) : null;
    g.checkedAt = isoOrNull(cached.fetchedAt) || iso(started);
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
        cc, itadId: d.id, title: cut(d.title, 255), type: d.type ?? null,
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
      game: `${gameList.length} (정보 받음 ${checked} · 대기 ${gameList.length - checked})`,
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
function toSql(r) {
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

SET NAMES utf8mb4;
START TRANSACTION;
`);
  insert(out, 'steam_user', ['user_id', 'steam_id', 'preferred_country', 'last_library_synced_at'],
    r.users.map((u) => [u.userId, u.steamId, cfg.countries[0], iso(started)]));
  insert(out, 'company', ['company_id', 'company_name'],
    [...r.companies.entries()].sort((a, b) => a[0] - b[0]).map(([id, name]) => [id, name]));
  insert(out, 'tag', ['tag_id', 'tag_name'], r.tags.map((t) => [t.id, t.name]));
  insert(out, 'game', ['steam_app_id', 'itad_game_id', 'title', 'type', 'release_date', 'banner_url',
                       'steam_review_score', 'steam_review_count', 'itad_checked_at'],
    r.games.map((g) => [g.appid, g.itadId, g.title, g.type, g.releaseDate, g.banner,
                        g.score === null ? null : Math.min(Math.max(g.score, 0), 100), g.count, g.checkedAt]));
  insert(out, 'game_company', ['steam_app_id', 'company_id', 'role'],
    r.games.flatMap((g) => [...g.devs.map((c) => [g.appid, c, 'DEVELOPER']), ...g.pubs.map((c) => [g.appid, c, 'PUBLISHER'])]));
  insert(out, 'game_tag', ['steam_app_id', 'tag_id'], r.games.flatMap((g) => g.tags.map((t) => [g.appid, t])));
  insert(out, 'owned_game', ['user_id', 'steam_app_id', 'playtime_minutes', 'playtime_2weeks_minutes', 'last_played_at'],
    r.owned.map((o) => [o.userId, o.appid, o.play, o.play2, o.last]));
  insert(out, 'wishlist', ['user_id', 'steam_app_id'], r.wish.map((w) => [w.userId, w.appid]));
  insert(out, 'discounted_game', ['country_code', 'itad_game_id', 'title', 'type', 'regular_price', 'sale_price',
                                  'discount_rate', 'store_low_price', 'currency', 'expires_at', 'image_url',
                                  'deal_url', 'fetched_at'],
    r.deals.map((d) => [d.cc, d.itadId, d.title, d.type, d.regular, d.sale, d.cut, d.storeLow, d.currency,
                        d.expiresAt, d.image, d.url, d.fetchedAt]));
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
function isDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s || '') && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s); }
function cut(s, n) { const a = [...String(s)]; return a.length > n ? a.slice(0, n).join('') : String(s); }
function short(t) { return String(t || '').slice(0, 200); }
function duration(ms) { return ms < 60000 ? `${Math.max(1, Math.round(ms / 1000))}초` : `${Math.ceil(ms / 60000)}분`; }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function log(s) { console.log(s); }
function warn(s) { warnings.push(s); }
function save(name, data) { writeFileSync(join(cfg.rawDir, name), typeof data === 'string' ? data : JSON.stringify(data, null, 1), 'utf8'); }
function env(name, def) { const v = process.env[name]; return v === undefined || v === '' ? def : v; }
function list(v) { return (v || '').split(',').map((s) => s.trim()).filter(Boolean); }
function int(v, name) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) { console.error(`[설정 오류] ${name}는 0 이상의 정수여야 합니다: ${v}`); process.exit(1); }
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
  try { JSON.parse(cfg.dealFilter); } catch { console.error('[설정 오류] DEAL_FILTER가 올바른 JSON이 아닙니다'); process.exit(1); }
  if (typeof fetch !== 'function') { console.error('[설정 오류] Node.js 18 이상이 필요합니다 (node --version)'); process.exit(1); }
}
