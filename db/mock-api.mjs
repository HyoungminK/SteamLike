#!/usr/bin/env node
// 스팀조아 가짜 API 서버 · mock-api.mjs
// API 키 없이 collect.mjs를 시험할 때 쓴다. Steam Web API와 ITAD API의 응답 모양을 그대로 흉내 낸다.
// ITAD 응답 모양은 공식 명세(github.com/IsThereAnyDeal/API의 openapi.json)와 공식 예시를 따랐다.
// 게임·회사·사용자는 모두 지어낸 값이다.
//
// 실행:  node mock-api.mjs             → http://localhost:8787 에서 기다림 (다른 터미널에서 node collect.mjs --mock)
//        node mock-api.mjs --collect   → 서버를 켜고 collect.mjs --mock을 실행한 뒤 끝냄 (명령 하나로 확인)
//
// 일부러 넣은 상황: 비공개 프로필, 없는 프로필 주소, 쪽 넘김(할인 200개 넘음), 429 한 번(Retry-After: 1),
// ITAD에 없는 게임, 게임 정보 404, 같은 ITAD 번호에 묶인 Steam 게임 2개, DLC·번들 할인, 종료일·최저가 없는 할인,
// 작은따옴표·역슬래시·이모지·한국어가 든 게임 이름과 닉네임
// 실제 응답 하나: ITAD 공식 문서의 게임 정보 예시(Europa Universalis IV)를 그대로 씀

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const PORT = Number(process.env.MOCK_PORT || 8787);
const STEAM_KEY = 'mock-steam-key';
const ITAD_KEY = 'mock-itad-key';
const BASE = `http://localhost:${PORT}`;
const DAY = 86400000;
const EXTRA_DLC = 230;
const T0 = Date.now();

// ---------------------------------------------------------------- 지어낸 데이터
const companies = {
  2101: 'Lumen Forge', 2103: 'Northgate Publishing', 2104: 'Pixel Harbor', 2105: 'Quiet Owl Games',
  2106: 'Redstone Interactive', 2107: 'Blue Comet', 2108: 'Tidewater Studio', 2109: 'Sunfall Works', 2110: 'Paper Lantern Co.',
};
// appid, 이름, 종류, 출시일, 태그, 개발사, 배급사, Steam 긍정%, 리뷰 수, 정가(원), 할인율(%), 최저가 비율(정가 대비), 종료(일 뒤)
const G = [
  [8000010, 'Starfall Dominion', 'game', '2021-03-18', ['Strategy', '4X', 'Space', 'Turn-Based', 'Singleplayer'], [2101], [2103], 91, 15400, 36000, 60, 0.4, 3],
  [8000020, 'Iron Tide Tactics', 'game', '2019-11-05', ['Strategy', 'Turn-Based Tactics', 'Military', 'Singleplayer'], [2101], [2101], 88, 6200, null],
  [8000030, 'Hearthvale', 'game', '2020-06-30', ['Farming Sim', 'Cozy', 'Relaxing', 'Singleplayer'], [2105], [2105], 96, 48200, 16500, 40, 0.5, 5],
  [8000040, 'Dungeon of Echoes', 'game', '2022-09-14', ['Roguelike', 'Dungeon Crawler', 'Action', 'Pixel Graphics'], [2104], [2106], 93, 22100, 21500, 75, 0.25, 2],
  [8000050, 'Co-op Kitchen Panic', 'game', '2018-08-02', ['Co-op', 'Casual', 'Party', 'Cooking'], [2107], [2106], 85, 9100, 19000, 50, 0.4, 6],
  [8000060, 'Frontier Colony', 'game', '2023-02-21', ['Colony Sim', 'Base Building', 'Strategy', 'Survival'], [2108], [2103], 89, 31500, 32000, 35, 0.5, 4],
  [8000070, 'Neon Courier', 'game', '2024-04-11', ['Action', 'Cyberpunk', 'Open World', 'Singleplayer'], [2109], [2110], 78, 5400, 43000, 80, 0.2, 1],
  [8000080, 'Little Lighthouse', 'game', '2025-01-09', ['Puzzle', 'Cozy', 'Relaxing'], [2105], [2110], 97, 350, 11000, 50, 0.5, 3],
  [8000090, 'Empire of Sand', 'game', '2017-05-25', ['Strategy', 'Grand Strategy', 'Historical'], [2101], [2103], 90, 2100, 26000, 70, 0.3, 2],
  [8000100, 'Deep Space Miners', 'game', '2022-12-01', ['Co-op', 'Survival', 'Space', 'Base Building'], [2107], [2107], 87, 12800, 25000, 20, null, null],
  [8000110, 'Café ☕ Stories', 'game', '2023-10-19', ['Visual Novel', 'Cozy', 'Romance'], [2105], [2110], 94, 1800, 15000, 30, 0.7, 7],
  [8000120, "Knight's Oath \\ Remastered", 'game', '2021-07-07', ['RPG', 'Fantasy', 'Turn-Based', 'Singleplayer'], [2104], [2106], 82, 4300, 30000, 66, 0.34, 2],
  [8000130, '별빛 정원', 'game', '2024-08-15', ['Farming Sim', 'Cozy', 'Singleplayer'], [2105], [2105], 92, 900, 12000, 40, 0.6, 5],
  [8000140, 'Rogue Circuit', 'game', '2020-02-27', ['Roguelike', 'Deckbuilding', 'Strategy'], [2104], [2104], 95, 27000, 21000, 25, 0.5, 3],
  [8000150, 'Harbor Tycoon', 'game', '2016-09-09', ['Simulation', 'Management', 'Economy'], [2108], [2110], 84, 3900, null],
  [8000160, 'Silent Ward', 'game', '2019-10-31', ['Horror', 'Psychological Horror', 'Atmospheric'], [2109], [2106], 86, 7600, 18000, 85, 0.15, 1],
  [8000170, 'Skyforge Arena', 'game', '2021-05-05', ['Action', 'Multiplayer', 'PvP'], [2107], [2106], 71, 14000, 22000, 90, 0.1, 2],
  [8000180, 'Old Mill Puzzle', 'game', '2025-06-20', ['Puzzle', 'Relaxing'], [2105], [2105], null, null, 8800, 50, 0.5, 4],
  [8000190, 'Wild Frontier', 'game', '2022-03-03', ['Survival', 'Open World', 'Co-op', 'Crafting'], [2108], [2103], 90, 41000, 28000, 33, 0.5, 6],
  [8000200, 'Galactic Trader', 'game', '2020-12-10', ['Space', 'Trading', 'Simulation', 'Strategy'], [2101], [2103], 88, 5100, 24000, 50, 0.5, 3],
  [8000230, 'Ghost Signal', 'game', '2024-11-22', ['Horror', 'Co-op'], [2109], [2109], 80, 600, null], // 게임 정보는 404
  [8000260, 'Crown of Ashes', 'game', '2023-05-16', ['Strategy', 'Grand Strategy', 'Historical', '4X'], [2101], [2103], 92, 8800, 42000, 50, 0.5, 2],
  [8000270, 'Turnstone Tactics', 'game', '2022-01-20', ['Strategy', 'Turn-Based', 'Turn-Based Tactics', 'Military'], [2104], [2106], 89, 3300, 24000, 60, 0.4, 4],
  [8000280, 'Lantern Hollow', 'game', '2024-03-08', ['Cozy', 'Farming Sim', 'Relaxing', 'Crafting'], [2105], [2110], 93, 6400, 18000, 45, 0.55, 3],
];
// 할인 목록에만 있는 상품 (DLC·번들·종류 모름)
const EXTRA = [
  ['01900000-0000-7000-8000-00000000d001', 'Starfall Dominion - Nebula Pack', 'dlc', 8000011, 6500, 50],
  ['01900000-0000-7000-8000-00000000d002', 'Cozy Corner Bundle', 'package', null, 55000, 65],
  ['01900000-0000-7000-8000-00000000d003', 'Mystery Item', null, null, 9900, 10],
];
const itadId = (appid) => `01900000-0000-7000-8000-${String(appid).padStart(12, '0')}`;
const slug = (t) => t.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'game';
const assets = (id) => Object.fromEntries(['banner145', 'banner300', 'banner400', 'banner600', 'boxart']
  .map((k) => [k, `${BASE}/assets/${id}/${k}.svg`]));

const infoById = new Map();
for (const [appid, title, type, release, tags, devs, pubs, score, count] of G) {
  const id = itadId(appid);
  infoById.set(id, {
    id, slug: slug(title), title, type, mature: false, assets: assets(id),
    earlyAccess: false, achievements: true, tradingCards: appid % 20 === 10,
    appid, tags, releaseDate: release,
    developers: devs.map((c) => ({ id: c, name: companies[c] })),
    publishers: pubs.map((c) => ({ id: c, name: companies[c] })),
    reviews: [
      { score, source: 'Steam', count, url: `https://store.steampowered.com/app/${appid}/` },
      ...(appid % 30 === 0 ? [{ score: 80, source: 'Metascore', count: 25, url: `https://www.metacritic.com/game/${slug(title)}/` }] : []),
    ],
    stats: { rank: appid % 1000, waitlisted: 3000 - (appid % 997), collected: 9000 - (appid % 991) },
    players: appid % 40 === 0 ? null : { recent: 1200, day: 1500, week: 2600, peak: 9800 },
    urls: { game: `https://isthereanydeal.com/game/${slug(title)}/` },
  });
}
for (const [id, title, type, appid] of EXTRA) {
  infoById.set(id, {
    id, slug: slug(title), title, type, mature: false, assets: assets(id), earlyAccess: false, achievements: false,
    tradingCards: false, appid, tags: [], releaseDate: null, developers: [], publishers: [], reviews: [],
    stats: { rank: 0, waitlisted: 10, collected: 20 }, players: null, urls: { game: `https://isthereanydeal.com/game/${slug(title)}/` },
  });
}
infoById.delete(itadId(8000230)); // ITAD에 번호는 있지만 게임 정보는 404

// 실제 응답 하나: ITAD 공식 문서(docs/examples/games/info.v2.found.json)의 Europa Universalis IV 응답을 그대로 넣었다.
// 개발사 4곳·배급사 3곳, 개발사이면서 배급사인 회사(8188), Steam 말고 다른 리뷰 출처가 섞인 실제 모양을 확인하려고 둔다.
const REAL_EXAMPLE = {"id":"018d937f-07fc-72ed-8517-d8e24cb1eb22","slug":"europa-universalis-iv","title":"Europa Universalis IV","type":"game","mature":false,"assets":{"boxart":"https://dbxce1spal1df.cloudfront.net/018d937f-07fc-72ed-8517-d8e24cb1eb22/boxart.jpg","banner145":"https://dbxce1spal1df.cloudfront.net/018d937f-07fc-72ed-8517-d8e24cb1eb22/banner145.jpg","banner300":"https://dbxce1spal1df.cloudfront.net/018d937f-07fc-72ed-8517-d8e24cb1eb22/banner300.jpg","banner400":"https://dbxce1spal1df.cloudfront.net/018d937f-07fc-72ed-8517-d8e24cb1eb22/banner400.jpg","banner600":"https://dbxce1spal1df.cloudfront.net/018d937f-07fc-72ed-8517-d8e24cb1eb22/banner600.jpg"},"earlyAccess":false,"achievements":true,"tradingCards":true,"appid":236850,"tags":["Grand Strategy","Strategy","Historical","Simulation","4X"],"releaseDate":"2013-08-13","developers":[{"id":434,"name":"Paradox Development Studio"},{"id":8188,"name":"Paradox"},{"id":8765,"name":"Paradox Development Studio / Paradox Tinto"},{"id":514,"name":"Paradox Tinto"}],"publishers":[{"id":84,"name":"Paradox Interactive"},{"id":16,"name":"Paradox Interactive AB"},{"id":8188,"name":"Paradox"}],"reviews":[{"score":86,"source":"Steam","count":84184,"url":"https://store.steampowered.com/app/236850/"},{"score":87,"source":"Metascore","count":31,"url":"https://metacritic.com/game/europa-universalis-iv/critic-reviews/?platform=pc"},{"score":87,"source":"Metacritic User Score","count":1399,"url":"https://metacritic.com/game/europa-universalis-iv/user-reviews/?platform=pc"}],"stats":{"rank":529,"waitlisted":3368,"collected":18718},"players":{"recent":16763,"day":16967,"week":22451,"peak":46940},"urls":{"game":"https://isthereanydeal.com/game/europa-universalis-iv/"}};
infoById.set(REAL_EXAMPLE.id, REAL_EXAMPLE);

// Steam AppID → ITAD 번호 (Lookup). 8000210은 8000010과 같은 ITAD 번호, 8000220·8000250은 ITAD에 없음
const lookupMap = Object.fromEntries(G.map(([appid]) => [`app/${appid}`, itadId(appid)]));
lookupMap['app/8000210'] = itadId(8000010);
lookupMap['app/8000240'] = itadId(8000240);
lookupMap['app/236850'] = REAL_EXAMPLE.id; // Europa Universalis IV (실제 Steam AppID)

// 할인 (KR 원화). 정가·할인율로 할인가를 10원 단위로 만들고, 할인율은 실제처럼 할인가에서 다시 계산
const kst = (ms) => new Date(ms + 9 * 3600000).toISOString().replace(/\.\d+Z$/, '+09:00');
const price = (amount, currency) => ({ amount, amountInt: currency === 'KRW' ? amount : Math.round(amount * 100), currency });
function makeDeals(cc) {
  const currency = cc === 'KR' ? 'KRW' : 'USD';
  const conv = (krw) => (cc === 'KR' ? Math.round(krw / 10) * 10 : Number((krw / 1400).toFixed(2)));
  const rows = [];
  const push = (id, title, type, regularKrw, cutPct, lowRatio, endDays, filterInfo) => {
    const regular = conv(regularKrw);
    const sale = conv(regularKrw * (100 - cutPct) / 100);
    const cut = Math.round((1 - sale / regular) * 100);
    const storeLow = lowRatio === null ? null : Math.min(sale, conv(regularKrw * lowRatio));
    const ts = new Date(T0 - 2 * DAY).toISOString().replace(/\.\d+Z$/, '+00:00');
    rows.push({
      filterInfo,
      item: {
        id, slug: slug(title), title, type, mature: false, assets: assets(id),
        deal: {
          shop: { id: 61, name: 'Steam' }, price: price(sale, currency), regular: price(regular, currency), cut, voucher: null,
          storeLow: storeLow === null ? null : price(storeLow, currency),
          historyLow: price(storeLow === null ? sale : storeLow, currency),
          historyLow_1y: price(storeLow === null ? sale : storeLow, currency),
          historyLow_3m: price(sale, currency),
          flag: storeLow !== null && sale <= storeLow ? 'S' : null,
          drm: [{ id: 61, name: 'Steam' }], platforms: [{ id: 1, name: 'Windows' }],
          timestamp: ts,
          expiry: endDays === null ? null : kst(T0 + endDays * DAY), // 실제처럼 시간대가 붙은 시각
          url: `${BASE}/link/${id}/${cc.toLowerCase()}`,
        },
      },
    });
  };
  for (const [appid, title, , , , , , score, count, regular, cutPct, low, end] of G) {
    if (regular) push(itadId(appid), title, 'game', regular, cutPct, low, end, { score, count });
  }
  for (const [id, title, type, , regular, cutPct] of EXTRA) push(id, title, type, regular, cutPct, 0.5, 4, { score: 85, count: 400 });
  // 쪽 넘김을 보려고 할인 230개를 더 둔다 (태그·회사가 없는 DLC)
  for (let i = 1; i <= EXTRA_DLC; i++) {
    const id = `01900000-0000-7000-8000-0000000e${String(i).padStart(4, '0')}`;
    push(id, `Soundtrack Vol. ${i}`, 'dlc', 3300 + i * 10, 10 + (i % 60), 0.5, 3, { score: 90, count: 300 + i });
  }
  return rows;
}
const dealsByCountry = { KR: makeDeals('KR'), US: makeDeals('US') };
for (const { item } of dealsByCountry.KR.slice(-EXTRA_DLC)) {
  infoById.set(item.id, {
    id: item.id, slug: item.slug, title: item.title, type: 'dlc', mature: false, assets: assets(item.id), earlyAccess: false,
    achievements: false, tradingCards: false, appid: null, tags: [], releaseDate: null, developers: [], publishers: [],
    reviews: [], stats: { rank: 0, waitlisted: 1, collected: 2 }, players: null, urls: { game: `https://isthereanydeal.com/game/${item.slug}/` },
  });
}

const steamUsers = {
  '76561198000000101': {
    games: [[8000010, 'Starfall Dominion', 6200, 420], [8000020, 'Iron Tide Tactics', 2400, 0], [8000090, 'Empire of Sand', 3100, 0],
      [8000060, 'Frontier Colony', 900, 120], [8000140, 'Rogue Circuit', 300, 0], [8000210, 'Starfall Dominion: Classic', 50, 0],
      [8000220, 'Unlisted Prototype', 100, 0], [8000230, 'Ghost Signal', 700, 60], [8000240, 'Tiny Free Game', 0, 0],
      [8000150, 'Harbor Tycoon', 0, 0], [236850, 'Europa Universalis IV', 12000, 180]],
    wish: [8000200, 8000190, 8000110, 8000250],
  },
  '76561198000000102': {
    games: [[8000030, 'Hearthvale', 8000, 300], [8000130, '별빛 정원', 1500, 0], [8000080, 'Little Lighthouse', 600, 0],
      [8000110, 'Café ☕ Stories', 240, 0], [8000050, 'Co-op Kitchen Panic', 120, 0]],
    wish: [8000100, 8000190],
  },
  '76561198000000103': null, // 비공개 프로필
};
const vanity = { mockfriend: '76561198000000102' };
// 닉네임·프로필 주소 (GetPlayerSummaries). 게임 세부 정보가 비공개인 103도 이 둘은 준다 (실제 Steam과 같음)
const profileOf = (sid, personaname, profileurl, visibility) => ({
  steamid: sid, communityvisibilitystate: visibility, profilestate: 1, personaname, profileurl,
  avatar: `${BASE}/assets/avatar/${sid}.svg`, avatarmedium: `${BASE}/assets/avatar/${sid}.svg`,
  avatarfull: `${BASE}/assets/avatar/${sid}.svg`, personastate: 0,
});
const profiles = {
  '76561198000000101': profileOf('76561198000000101', 'Mock Commander ☕', 'https://steamcommunity.com/profiles/76561198000000101/', 3),
  '76561198000000102': profileOf('76561198000000102', '모크 친구', 'https://steamcommunity.com/id/mockfriend/', 3),
  '76561198000000103': profileOf('76561198000000103', "O'Hidden \\ Player", 'https://steamcommunity.com/profiles/76561198000000103/', 1),
};

// ---------------------------------------------------------------- 서버
let itadCount = 0;
let sent429 = false;
const counts = {};

const server = createServer(async (req, res) => {
  const url = new URL(req.url, BASE);
  const p = url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`; // 끝의 / 있든 없든 같게
  const send = (status, body, headers = {}) => {
    const label = `${req.method} ${p.startsWith('/link/') ? '/link/…' : p}${status === 429 ? ' (429)' : ''}`;
    counts[label] = (counts[label] || 0) + 1;
    res.writeHead(status, { 'Content-Type': typeof body === 'string' ? 'text/html' : 'application/json', ...headers });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
  const itadError = (status, reason) => send(status, { status_code: status, reason_phrase: reason });

  // 그림 자리 (배너)
  if (p.startsWith('/assets/')) {
    const id = p.split('/')[2] || '';
    const title = infoById.get(id)?.title || 'Steam Joa';
    res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
    return res.end(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="187"><rect width="400" height="187" fill="#1b2838"/><text x="20" y="100" fill="#c7d5e0" font-family="sans-serif" font-size="22">${title.replace(/[<&>]/g, '')}</text></svg>`);
  }
  if (p.startsWith('/link/')) return send(302, '', { Location: 'https://isthereanydeal.com/' });

  // ---- Steam Web API
  if (/^\/(ISteamUser|IPlayerService|IWishlistService)\//.test(p)) {
    if (url.searchParams.get('key') !== STEAM_KEY) return send(403, '<html><body><h1>Forbidden</h1>Access is denied. Retrying will not help. Please verify your <pre>key=</pre> parameter.</body></html>');
    const sid = url.searchParams.get('steamid');
    if (p === '/ISteamUser/ResolveVanityURL/v1/') {
      const id = vanity[url.searchParams.get('vanityurl')];
      return send(200, { response: id ? { steamid: id, success: 1 } : { success: 42, message: 'No match' } });
    }
    if (p === '/ISteamUser/GetPlayerSummaries/v2/') { // 없는 SteamID는 빈 목록 (실제 Steam과 같음)
      const ids = (url.searchParams.get('steamids') || '').split(',');
      return send(200, { response: { players: ids.filter((id) => profiles[id]).map((id) => profiles[id]) } });
    }
    if (p === '/IPlayerService/GetOwnedGames/v1/') {
      const u = steamUsers[sid];
      if (!u) return send(200, { response: {} });
      return send(200, {
        response: {
          game_count: u.games.length,
          games: u.games.map(([appid, name, total, twoWeeks], i) => ({
            appid, name, playtime_forever: total, img_icon_url: 'f0e1d2c3b4a5968778695a4b3c2d1e0f00112233',
            has_community_visible_stats: true, playtime_windows_forever: total, playtime_mac_forever: 0,
            playtime_linux_forever: 0, playtime_deck_forever: 0,
            rtime_last_played: total > 0 ? Math.floor((T0 - (i + 1) * DAY) / 1000) : 0, playtime_disconnected: 0,
            ...(twoWeeks > 0 ? { playtime_2weeks: twoWeeks } : {}),
          })),
        },
      });
    }
    if (p === '/IWishlistService/GetWishlist/v1/') {
      const u = steamUsers[sid];
      if (!u) return send(200, { response: {} });
      return send(200, { response: { items: u.wish.map((appid, i) => ({ appid, priority: i + 1, date_added: Math.floor((T0 - (i + 3) * DAY) / 1000) })) } });
    }
    return send(404, '<html><body>Not Found</body></html>');
  }

  // ---- ITAD API
  const key = req.headers['itad-api-key'] || url.searchParams.get('key');
  itadCount++;
  if (itadCount === 6 && !sent429) { // 요청 한도 초과를 한 번 흉내
    sent429 = true;
    return send(429, { status_code: 429, reason_phrase: 'Too Many Requests' }, { 'Retry-After': '1' });
  }
  if (p === '/lookup/id/shop/61/v1/' && req.method === 'POST') {
    const body = await readJson(req);
    if (!Array.isArray(body) || body.length === 0) return itadError(400, 'Bad Request');
    return send(200, Object.fromEntries(body.map((s) => [s, lookupMap[s] ?? null])));
  }
  if (key !== ITAD_KEY) return itadError(403, 'Forbidden');
  if (p === '/deals/v2/' && req.method === 'GET') {
    const cc = (url.searchParams.get('country') || 'US').toUpperCase();
    const offset = Number(url.searchParams.get('offset') || 0);
    const limit = Number(url.searchParams.get('limit') || 20);
    if (!(limit >= 1 && limit <= 200) || !(offset >= 0)) return itadError(400, 'Bad Request');
    const shops = (url.searchParams.get('shops') || '').split(',').filter(Boolean).map(Number);
    let filter = {};
    if (url.searchParams.get('filter')) {
      try { filter = JSON.parse(url.searchParams.get('filter')); } catch { return itadError(400, 'Invalid filter'); }
    }
    const inRange = (v, f) => !f || ((f.min === null || f.min === undefined || (v !== null && v >= f.min))
                                     && (f.max === null || f.max === undefined || (v !== null && v <= f.max)));
    let list = (dealsByCountry[cc] || []).filter(({ item, filterInfo }) =>
      (shops.length === 0 || shops.includes(item.deal.shop.id))
      && inRange(filterInfo.score, filter.steamPerc) && inRange(filterInfo.count, filter.steamCount)
      && inRange(item.deal.cut, filter.cut) && inRange(item.deal.price.amount, filter.price)).map((d) => d.item);
    const sort = url.searchParams.get('sort');
    if (sort === '-cut') list = [...list].sort((a, b) => b.deal.cut - a.deal.cut);
    else if (sort === 'price') list = [...list].sort((a, b) => a.deal.price.amount - b.deal.price.amount);
    const page = list.slice(offset, offset + limit);
    return send(200, { nextOffset: offset + page.length, hasMore: offset + page.length < list.length, list: page });
  }
  if (p === '/games/info/v2/' && req.method === 'GET') {
    const info = infoById.get(url.searchParams.get('id'));
    return info ? send(200, info) : itadError(404, 'Not Found');
  }
  return itadError(404, 'Not Found');
});

function readJson(req) {
  return new Promise((resolve) => {
    let s = '';
    req.on('data', (c) => { s += c; });
    req.on('end', () => { try { resolve(JSON.parse(s)); } catch { resolve(null); } });
  });
}

server.listen(PORT, () => {
  console.log(`가짜 API 서버: ${BASE}  (Steam 키 ${STEAM_KEY} · ITAD 키 ${ITAD_KEY})`);
  if (!process.argv.includes('--collect')) {
    console.log('다른 터미널에서: node collect.mjs --mock   (멈추려면 Ctrl+C)');
    return;
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const child = spawn(process.execPath, [join(here, 'collect.mjs'), '--mock'], { stdio: 'inherit' });
  child.on('exit', (code) => {
    console.log(`\n가짜 API가 받은 요청: ${Object.entries(counts).map(([k, n]) => `${k} ${n}번`).join(' · ')}`);
    server.close();
    process.exit(code ?? 1);
  });
});
