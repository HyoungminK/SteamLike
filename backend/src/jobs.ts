/**
 * 서버가 켜져 있는 동안 뒤에서 혼자 도는 두 작업이다. 서버를 켤 때 index.ts가 둘을 시작한다.
 *
 * 하는 일
 * 1. 게임 정보 대기열: 맞춤 추천, 내 게임, 게임 상세, 게임 카드에 쓰이는 태그와 회사 정보를 미리 채워 둔다.
 *    서버를 켤 때 한 번, 그다음 1분마다 돈다. 불러오기(user.ts)가 보유 게임과 위시리스트를 저장하면 바로 깨운다.
 *    채울 게임을 하나씩 골라 itad.ts의 게임 정보 받기로 ITAD와 Steam 한국 상점에서 받아 저장한다.
 * 2. 할인 갱신: 할인 목록, 맞춤 추천, 위시리스트, 게임 상세, 게임 검색, 게임 카드에 보이는 할인 정보를 미리 받아 둔다.
 *    기본 1시간마다 ITAD에서 한국 Steam 할인을 첫 쪽부터 끝까지 받아 discounted_game 표에 덮어쓰고,
 *    끝난 할인을 지운 다음, 한국어 이름, 짧은 소개, 한글 지원, 성인 게임 여부 중 빈 칸을 채운다.
 *
 * 서버에 ITAD 키가 없으면 둘 다 하지 않는다. 그때는 서버를 켤 때 index.ts가 서버 창에 경고를 한 줄 남긴다.
 */
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { COUNTRY, cutText, db, describeError, hintFor, hintForReason, withHint } from './common';
import {
  fetchGameInfo, getDealsPage, hasItadKey, INFO_DAYS, ITAD_ID, KR_STORE_SET, krStoreParams, lookupSteamApps, pickAsset,
  STEAM_SHOP_ID, type InfoResult,
} from './itad';
import { getKoreanStoreInfo, type KrStoreInfo } from './steam';

// ==== 1. 게임 정보 대기열

// 바꾸려면: 이 값을 고친다. 다시 받는 7일은 itad.ts의 INFO_DAYS다. (함께 볼 곳: docs/api.md의 게임 정보 대기열 설명)
const EVERY_MS = 60_000; // 1분(60,000밀리초)마다 확인한다
// 연달아 이만큼 실패하면 ITAD가 안 되는 것으로 보고 이번 차례를 멈춘다.
// ITAD가 멈춘 동안 게임 수백 개를 하나씩 실패하며 붙잡고 있지 않게 하려는 것이다
const STOP_AFTER_FAILS = 3;

let queueRunning = false; // 대기열이 지금 도는 중인지다. 한 번에 한 차례만 돈다

// 다음에 받을 게임 하나를 고른다. 없으면 null이다. 순서는 세 단계다.
// 1. 아직 정보를 받지 않은 게임이다. itad_checked_at(ITAD와 Steam 상점 정보를 받은 시각)이 비어 있는 게임이다
//    누가 가진 게임을 먼저 받고, 그 안에서는 플레이 시간이 긴 순이다.
//    여러 사람이 가진 게임은 그중 가장 긴 시간으로 본다. 아무도 안 가진 게임은 그 뒤에 받는다
// 2. 받은 지 7일이 지났고 누가 가진 게임. 플레이 시간이 긴 순이다
// 3. 받은 지 7일이 지났고 위시리스트에만 있는 게임. 보유한 사람이 있으면 2단계에서 받는다
// 같은 단계 안에서 순서가 같으면 Steam 앱 번호 순이다.
// 플레이 시간이 긴 게임부터 받는 것은, 추천의 취향 계산이 플레이 시간이 긴 게임을 크게 반영하기 때문이다.
// 아무도 안 가졌고 위시리스트에도 없는 오래된 게임은 여기서 받지 않는다. 상세 화면을 열 때만 다시 받는다.
// 이번 차례에 이미 해 본 게임은 실패했어도 다시 고르지 않는다(tried). 다음 차례에 다시 한다.
// "7일이 지났다"의 기준은 games.ts의 info_fresh와 정확히 반대라서, 두 곳이 다시 받는 게임의 경계가 같다.
// ?에는 해 본 게임 목록이 통째로 들어간다
async function nextGame(tried: number[]): Promise<number | null> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT g.steam_app_id
       FROM game g
       LEFT JOIN (SELECT steam_app_id, MAX(playtime_minutes) AS play
                    FROM owned_game GROUP BY steam_app_id) o ON o.steam_app_id = g.steam_app_id
      WHERE (g.itad_checked_at IS NULL
             OR (g.itad_checked_at <= NOW() - INTERVAL ${INFO_DAYS} DAY
                 AND (o.steam_app_id IS NOT NULL
                      OR EXISTS (SELECT 1 FROM wishlist w WHERE w.steam_app_id = g.steam_app_id))))
        ${tried.length > 0 ? 'AND g.steam_app_id NOT IN (?)' : ''}
      ORDER BY g.itad_checked_at IS NOT NULL, o.steam_app_id IS NULL, o.play DESC, g.steam_app_id
      LIMIT 1`,
    tried.length > 0 ? [tried] : [],
  );
  return rows.length > 0 ? (rows[0].steam_app_id as number) : null;
}

// 대기열 한 차례를 돈다. 고를 게임이 없을 때까지 하나씩 받고, 끝나면 결과를 서버 창에 한 줄로 남긴다.
// 도는 사이에 불러오기가 새 게임을 넣어도, 게임마다 nextGame으로 다시 고르므로 이번 차례에 함께 받는다
async function runQueueOnce(): Promise<void> {
  const tried: number[] = []; // 이번 차례에 해 본 게임이다
  // 결과별 개수다. Record<InfoResult, number>는 saved, missing, failed 세 칸에 각각 숫자를 담는 모양이다
  const count: Record<InfoResult, number> = { saved: 0, missing: 0, failed: 0 };
  let fails = 0; // 연달아 실패한 횟수다
  // for (;;)는 조건 없이 계속 도는 반복이다. 안에서 break를 만나야 끝난다
  for (;;) {
    const appId = await nextGame(tried);
    if (appId === null) break; // 고를 게임이 없다
    tried.push(appId);
    let result: InfoResult;
    // DB 오류처럼 예상하지 못한 오류도 실패로 세고 다음 게임으로 넘어간다
    try {
      result = await fetchGameInfo(appId);
    } catch (e) {
      console.error(`게임 정보 대기열: 게임 ${appId} · ${describeError(e)} · 이 게임은 실패로 세고 다음 게임으로 넘어감${withHint(hintFor(e))}`);
      result = 'failed';
    }
    count[result]++;
    fails = result === 'failed' ? fails + 1 : 0;
    if (fails >= STOP_AFTER_FAILS) {
      console.warn(`게임 정보 대기열: ${STOP_AFTER_FAILS}번 연달아 실패해서 이번 차례를 멈춤 (1분 뒤 다시)`);
      break;
    }
  }
  if (tried.length > 0) {
    console.log(`게임 정보 대기열: ${tried.length}개 (받음 ${count.saved} · ITAD에 없음 ${count.missing} · 실패 ${count.failed})`);
  }
}

/**
 * 게임 정보 대기열을 깨운다. 불러오기(user.ts)가 보유 게임과 위시리스트를 저장한 뒤에 부르고, 1분마다도 불린다.
 * 이미 돌고 있으면 아무것도 하지 않는다. 부른 쪽은 기다리지 않는다. 대기열은 뒤에서 혼자 돈다.
 */
export function wakeInfoQueue(): void {
  if (!hasItadKey() || queueRunning) return;
  queueRunning = true;
  // 오류가 나도 서버가 멈추지 않게 서버 창에만 남기고, 끝나면 도는 중 표시를 끈다. 1분 뒤에 다시 돈다
  runQueueOnce()
    .catch((e) => console.error(`게임 정보 대기열 · ${describeError(e)} · 1분 뒤 다시 함${withHint(hintFor(e))}`))
    .finally(() => {
      queueRunning = false;
    });
}

/** 서버를 켤 때 index.ts가 부른다. 지금 한 번 돌고, 그다음 1분마다 깨운다. */
export function startInfoQueue(): void {
  wakeInfoQueue();
  setInterval(wakeInfoQueue, EVERY_MS);
}

// ==== 2. 할인 갱신
// 성인 게임의 할인도 받는다. ITAD는 따로 청하지 않으면 빼고 주어서, itad.ts의 getDealsPage가 mature=true를 붙인다.
// 형식 검사와 그림 고르기는 db/collect_kr_itad_mature.mjs의 할인 받기와 같은 규칙이다

// 안전장치다. 300쪽(한 쪽 200개, 모두 6만 개)을 넘으면 끝까지 못 받은 것으로 보고 멈춘다.
// ITAD가 잘못해서 "다음 쪽 있음"을 끝없이 주거나 다음 위치를 제대로 주지 않아도 갱신이 영원히 돌지 않게 하려는 것이다.
// 이때는 이번에 안 온 할인을 지우지 않는다
const MAX_PAGES = 300;
// 바꾸려면: 서버마다 바꿀 때는 .env의 DEAL_REFRESH_MINUTES를, 기본값을 바꿀 때는 이 값을 고친다. (함께 볼 곳: backend/.env.example)
const DEFAULT_MINUTES = 60; // DEAL_REFRESH_MINUTES를 비워 두면 60분마다 돈다

let dealRunning = false; // 할인 갱신이 지금 도는 중인지다. 한 번에 한 차례만 돌게 한다

// 갱신 주기(분)를 환경 변수 DEAL_REFRESH_MINUTES에서 읽는다.
// 비었거나 0 이상의 정수가 아니면 60분이다. 0이면 끈다. 끄는 일은 startDealRefresh가 한다
function refreshMinutes(): number {
  const v = (process.env.DEAL_REFRESH_MINUTES ?? '').trim();
  return /^\d+$/.test(v) ? Number(v) : DEFAULT_MINUTES;
}

// discounted_game 표 한 줄에 넣을 값이다.
// mature는 ITAD가 알려 준 성인 게임 여부다. ITAD가 true나 false로 주지 않으면 null이고, 그때는 있던 값을 그대로 둔다
type DealRow = {
  itadId: string; title: string; type: string | null; regular: number; sale: number; cut: number;
  storeLow: number | null; currency: string; expiresAt: Date | null; image: string | null; url: string;
  mature: boolean | null;
};

// ITAD 할인 하나를 discounted_game 한 줄로 바꾼다. 형식이 이상하면 null이고, 그 할인은 넣지 않는다.
// db/collect_kr_itad_mature.mjs와 같은 검사에 DB 칸 검사를 더했다.
// - 할인가와 정가가 숫자이고, 할인가가 0 이상이며 정가 이하여야 한다
// - 통화가 KRW처럼 대문자 세 글자여야 한다
// - 할인율이 0에서 100 사이의 정수여야 한다
// - 할인 페이지 주소가 500자 이하여야 한다
// - ITAD 게임 ID가 36자 모양(itad.ts의 ITAD_ID)이고 이름이 있어야 한다. 없으면 DB에 넣을 수 없다
// 이상한 할인 하나 때문에 그 쪽 전체의 저장이 실패하지 않게, 넣기 전에 미리 걸러 낸다
function toRow(d: any): DealRow | null {
  const p = d?.deal?.price;
  const reg = d?.deal?.regular;
  const ok = p && reg && Number.isFinite(p.amount) && Number.isFinite(reg.amount) && p.amount >= 0
    && p.amount <= reg.amount && /^[A-Z]{3}$/.test(p.currency || '') && Number.isInteger(d.deal.cut)
    && d.deal.cut >= 0 && d.deal.cut <= 100 && typeof d.deal.url === 'string' && d.deal.url.length <= 500;
  if (!ok) return null;
  if (typeof d.id !== 'string' || !ITAD_ID.test(d.id) || typeof d.title !== 'string') return null;
  const low = d.deal.storeLow?.amount;
  const expiry = d.deal.expiry ? new Date(d.deal.expiry) : null;
  // 이름은 255자까지 자르고, 종류는 20자를 넘으면 비운다.
  // 역대 최저가가 음수 같은 이상한 값이거나, 종료 시각을 날짜로 바꾸지 못하면 모르는 값(null)으로 둔다
  return {
    itadId: d.id.toLowerCase(),
    title: cutText(d.title, 255),
    type: typeof d.type === 'string' && [...d.type].length <= 20 ? d.type : null,
    regular: reg.amount,
    sale: p.amount,
    cut: d.deal.cut,
    storeLow: Number.isFinite(low) && low >= 0 ? low : null,
    currency: p.currency,
    expiresAt: expiry !== null && !Number.isNaN(expiry.getTime()) ? expiry : null,
    image: pickAsset(d.assets),
    url: d.deal.url,
    mature: typeof d.mature === 'boolean' ? d.mature : null,
  };
}

const toBit = (b: boolean | null) => (b === null ? null : b ? 1 : 0); // true, false, null을 DB 값 1, 0, NULL로 바꾼다

// 할인 한 쪽(최대 200개)을 INSERT 문 하나로 덮어쓴다. 있으면 고치고 없으면 넣는다(ON DUPLICATE KEY UPDATE).
// 트랜잭션으로 묶지 않는다. SQL 문 하나는 그 자체로 전부 되거나 전부 안 되므로, 한 쪽의 일부만 저장되는 일은 없다.
// 받은 시각(fetched_at)은 모두 이번 갱신의 시작 시각으로 적는다. 나중에 이번에 안 온 할인을 이 시각으로 가려낸다
async function writePage(rows: DealRow[], startedAt: string): Promise<void> {
  if (rows.length === 0) return;
  // 한국 할인은 ITAD 게임 ID마다 한 줄이다. VALUES ?에는 이번 쪽의 줄이 한꺼번에 들어가고, AS n은 그 줄들의 이름이다.
  // 성인 게임 여부는 COALESCE(n.mature, discounted_game.mature)로, ITAD가 값을 줬을 때만 덮어쓰고 안 줬으면 있던 값을 둔다.
  // 앞의 n.mature는 이번에 받은 값, 뒤의 discounted_game.mature는 표에 있던 값이다.
  // 뒤쪽을 그냥 mature로 쓰면 n.mature와 헷갈린다며 MySQL이 오류 1052(ambiguous)를 낸다. 그래서 표 이름을 붙인다.
  // 한국어 이름, 소개, 한글 지원은 여기서 건드리지 않는다. 차례 끝의 빈 칸 채우기가 채운다
  await db.query(
    `INSERT INTO discounted_game (country_code, itad_game_id, title, type, regular_price, sale_price, discount_rate,
                                  store_low_price, currency, expires_at, image_url, deal_url, fetched_at, mature)
     VALUES ? AS n
     ON DUPLICATE KEY UPDATE title = n.title, type = n.type, regular_price = n.regular_price,
       sale_price = n.sale_price, discount_rate = n.discount_rate, store_low_price = n.store_low_price,
       currency = n.currency, expires_at = n.expires_at, image_url = n.image_url, deal_url = n.deal_url,
       fetched_at = n.fetched_at, mature = COALESCE(n.mature, discounted_game.mature)`,
    [rows.map((r) => [COUNTRY, r.itadId, r.title, r.type, r.regular, r.sale, r.cut, r.storeLow, r.currency,
      r.expiresAt, r.image, r.url, startedAt, toBit(r.mature)])],
  );
}

// 할인을 1쪽부터 끝까지 받아 쪽마다 덮어쓴다. 덮어쓴 할인 수(written)와, 중간에 멈췄으면 그 까닭(why)을 돌려준다.
// 끝까지 받았으면 why는 null이다. ITAD가 답하지 않거나 오류를 줬을 때, 쪽을 저장하다 DB 오류가 났을 때,
// 300쪽을 넘었을 때 멈춘다
async function fetchAll(startedAt: string): Promise<{ written: number; why: string | null }> {
  let written = 0;
  let offset = 0; // 다음에 물을 위치, 곧 앞에서 몇 개를 건너뛸지다
  for (let page = 1; page <= MAX_PAGES; page++) {
    const got = await getDealsPage(offset);
    if (got.kind !== 'found') return { written, why: `${page}쪽 ${got.kind === 'failed' ? got.why : '알 수 없는 응답'}` };

    const rows: DealRow[] = [];
    for (const item of got.value.list as any[]) {
      if (item?.deal?.shop?.id !== STEAM_SHOP_ID) continue; // Steam이 아닌 상점의 할인은 뺀다
      const row = toRow(item);
      if (row !== null) rows.push(row);
    }
    try {
      await writePage(rows, startedAt);
    } catch (e) {
      return { written, why: `${page}쪽 저장 중 DB 오류 · ${describeError(e)}` };
    }
    written += rows.length;

    if (!got.value.hasMore) return { written, why: null };
    offset = got.value.nextOffset;
  }
  return { written, why: `${MAX_PAGES}쪽을 넘어서 멈춤` };
}

// ---- 빈 칸 채우기. 할인 갱신 한 차례가 끝날 때마다(삭제 다음) 한다

// ITAD에 Steam 앱 번호를 묻는 수다. itad.ts의 Lookup, steam.ts의 상점 묶음과 같은 200개다
const FILL_BATCH = 200;

// Steam 한국 상점에서 받은 게임 하나다
type Found = Extract<KrStoreInfo, { kind: 'found' }>;

// 받은 한국 상점 정보를 줄마다 UPDATE 하나로 저장한다. 트랜잭션으로 묶지 않는다.
// 중간에 DB 오류가 나서 일부만 저장돼도 괜찮다. 저장하지 못한 줄은 한글 지원이 빈 채로 남아 다음 차례에 다시 채운다.
// sql의 ? 자리에는 KR_STORE_SET의 값 세 개 다음에 그 줄을 가리키는 값(key)이 온다
async function saveStoreRows(sql: string, rows: { key: unknown[]; info: Found }[]): Promise<void> {
  for (const r of rows) await db.query(sql, [...krStoreParams(r.info), ...r.key]);
}

// 빈 칸을 채우는 두 UPDATE다. supports_kr IS NULL 조건으로 빈 줄만 채운다.
// 그사이 게임 정보 받기(itad.ts)가 먼저 채운 game 줄은 건드리지 않는다
const DEAL_SAVE = `UPDATE discounted_game SET ${KR_STORE_SET}
                    WHERE country_code = ? AND itad_game_id = ? AND supports_kr IS NULL`;
const GAME_SAVE = `UPDATE game SET ${KR_STORE_SET} WHERE steam_app_id = ? AND supports_kr IS NULL`;

// 한국 할인 줄과 game 줄의 빈 칸을 아래 순서로 채운다. 상점에 없거나 실패한 줄은 비운 채(NULL) 두고 다음 차례에 다시 본다.
// 1. 성인 게임 여부 맞추기: ITAD 게임 ID로 이어진 game 줄과 한국 할인 줄에서 한쪽이 NULL이면 다른 쪽 값(둘 다 ITAD가 준 값)으로 채운다
// 2. 한국 할인 줄 중 한글 지원(supports_kr)이 비었고 이어진 game 줄에 값이 있으면
//    한국어 이름, 소개, 한글 지원을 game 줄에서 복사한다. game 쪽 이름이나 소개가 비어 있으면 할인 쪽 값을 둔다
// 3. 남은 한국 할인 줄은 ITAD에 Steam 앱 번호를 200개씩 묻고(lookupSteamApps), Steam 한국 상점에서 받아 저장한다.
//    앱 번호가 여러 개인 상품은 첫 번호를 쓴다. 앱 번호가 없는 상품(묶음 상품 등)은 채우지 못한다
// 4. game 줄 중 한글 지원이 빈 줄도 Steam 한국 상점에서 받아 저장한다.
//    대기열이 다시 받지 않는 오래된 게임을 채우려는 것이다. itad_checked_at은 바꾸지 않는다(그 시각은 게임 정보 받기만 적는다)
async function fillStoreBlanks(): Promise<void> {
  // 1. 성인 게임 여부 맞추기
  await db.query(
    `UPDATE game g JOIN discounted_game d ON d.itad_game_id = g.itad_game_id AND d.country_code = ?
        SET g.mature = d.mature
      WHERE g.mature IS NULL AND d.mature IS NOT NULL`,
    [COUNTRY],
  );
  await db.query(
    `UPDATE discounted_game d JOIN game g ON g.itad_game_id = d.itad_game_id
        SET d.mature = g.mature
      WHERE d.country_code = ? AND d.mature IS NULL AND g.mature IS NOT NULL`,
    [COUNTRY],
  );

  // 2. 이어진 game 줄에서 복사하기
  await db.query(
    `UPDATE discounted_game d JOIN game g ON g.itad_game_id = d.itad_game_id
        SET d.title_kr = COALESCE(g.title_kr, d.title_kr), d.description = COALESCE(g.description, d.description),
            d.supports_kr = g.supports_kr
      WHERE d.country_code = ? AND d.supports_kr IS NULL AND g.supports_kr IS NOT NULL`,
    [COUNTRY],
  );

  // 3. 남은 한국 할인 줄을 Steam 한국 상점에서 채우기. ITAD가 실패한 묶음은 건너뛰고 다음 차례에 다시 본다
  const [deals] = await db.query<RowDataPacket[]>(
    'SELECT itad_game_id FROM discounted_game WHERE country_code = ? AND supports_kr IS NULL ORDER BY itad_game_id',
    [COUNTRY],
  );
  for (let i = 0; i < deals.length; i += FILL_BATCH) {
    const ids = deals.slice(i, i + FILL_BATCH).map((r) => String(r.itad_game_id));
    const apps = await lookupSteamApps(ids);
    if (apps.kind !== 'found') continue;
    const appOf = new Map<string, number>(); // ITAD 게임 ID마다 쓸 Steam 앱 번호다
    for (const id of ids) {
      const list = apps.value.get(id) ?? [];
      if (list.length > 0) appOf.set(id, list[0]); // 비었으면 Steam 앱이 아닌 상품(묶음 상품 등)이다
    }
    const store = await getKoreanStoreInfo([...appOf.values()]);
    const rows: { key: unknown[]; info: Found }[] = [];
    for (const [id, appId] of appOf) {
      const info = store.get(appId);
      if (info?.kind === 'found') rows.push({ key: [COUNTRY, id], info });
    }
    await saveStoreRows(DEAL_SAVE, rows);
  }

  // 4. 한글 지원이 빈 game 줄을 Steam 한국 상점에서 채우기
  const [games] = await db.query<RowDataPacket[]>(
    'SELECT steam_app_id FROM game WHERE supports_kr IS NULL ORDER BY steam_app_id',
  );
  const gameIds = games.map((r) => r.steam_app_id as number);
  const store = await getKoreanStoreInfo(gameIds); // 200개씩 묶어 묻는 일은 getKoreanStoreInfo가 한다
  const rows: { key: unknown[]; info: Found }[] = [];
  for (const appId of gameIds) {
    const info = store.get(appId);
    if (info?.kind === 'found') rows.push({ key: [appId], info });
  }
  await saveStoreRows(GAME_SAVE, rows);
}

// 할인 갱신 한 차례를 돈다. 끝까지 받아 덮어쓰고, 끝난 할인을 지우고, 빈 칸을 채운 뒤, 결과(덮어쓴 수, 지운 수)를 서버 창에 한 줄로 남긴다.
// 이번에 안 온 할인은 끝까지 받았을 때만 지운다. 중간에 멈췄으면 아직 못 받은 쪽에 있을 수 있어서다
async function refreshOnce(): Promise<void> {
  // 갱신 시작 시각은 DB의 NOW()로 정한다. 받은 시각(fetched_at)도 DB 시계로 적으므로 같은 시계로 비교해야 어긋나지 않는다
  const [[{ startedAt }]] = await db.query<RowDataPacket[]>("SELECT DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i:%s') AS startedAt");
  const { written, why } = await fetchAll(startedAt);

  // 종료 시각을 모르는 할인은 칸이 비어 있어서(NULL) 이 조건에 걸리지 않으므로 지우지 않는다
  const [expired] = await db.query<ResultSetHeader>(
    'DELETE FROM discounted_game WHERE country_code = ? AND expires_at < NOW()',
    [COUNTRY],
  );
  // 이번에 안 온 할인은 받은 시각(fetched_at)이 이번 시작 시각보다 앞인 줄이다
  let gone = 0;
  if (why === null) {
    const [r] = await db.query<ResultSetHeader>('DELETE FROM discounted_game WHERE country_code = ? AND fetched_at < ?', [
      COUNTRY,
      startedAt,
    ]);
    gone = r.affectedRows;
  }

  await fillStoreBlanks();

  if (why === null) {
    console.log(`할인 갱신: ${written}개 덮어씀 · ${expired.affectedRows + gone}개 지움`
      + ` (종료 시각 지남 ${expired.affectedRows} · 이번에 안 옴 ${gone})`);
  } else {
    console.warn(`할인 갱신 실패 (${why}): 받은 쪽까지 ${written}개 덮어씀 · 종료 시각 지난 ${expired.affectedRows}개 지움`
      + ` · 이번에 안 온 할인은 그대로 둠. 다음 차례에 다시${withHint(hintForReason(why, 'ITAD_API_KEY'))}`);
  }
}

// 할인 갱신 한 차례를 시작한다. ITAD 키가 없으면 하지 않는다.
// 앞 차례가 아직 돌고 있으면 이번은 건너뛴다. 300쪽을 받으면 요청 간격만으로 1분 36초가 걸려서,
// 주기를 아주 짧게 잡으면 두 차례가 겹칠 수 있기 때문이다. 빈 칸 채우기도 이 표시 안에서 돌아 겹치지 않는다
async function runRefresh(): Promise<void> {
  if (!hasItadKey()) return;
  if (dealRunning) {
    console.log('할인 갱신: 앞 차례가 아직 도는 중이라 이번 차례는 건너뜀');
    return;
  }
  dealRunning = true;
  try {
    await refreshOnce();
  } catch (e) {
    // 시작 시각 읽기, 삭제, 빈 칸 채우기에서 난 DB 오류다. 쪽 저장 중 오류는 fetchAll이 따로 처리한다
    console.error(`할인 갱신 · ${describeError(e)} · 다음 차례에 다시 함${withHint(hintFor(e))}`);
  } finally {
    dealRunning = false; // 성공하든 실패하든 도는 중 표시를 끈다
  }
}

// 서버를 켤 때 부른다. 마지막 갱신, 곧 가장 최근의 받은 시각(fetched_at)이 주기보다 오래됐으면 바로 한 번 돈다.
// 서버를 자주 껐다 켜도 그때마다 ITAD에 전부 다시 묻지 않게 하려는 것이다.
// 한국 할인이 하나도 없으면 가장 최근 시각이 비어 있어(NULL) fresh가 1이 아니게 되므로 바로 돈다
async function refreshIfStale(minutes: number): Promise<void> {
  try {
    const [[r]] = await db.query<RowDataPacket[]>(
      'SELECT MAX(fetched_at) > NOW() - INTERVAL ? MINUTE AS fresh FROM discounted_game WHERE country_code = ?',
      [minutes, COUNTRY],
    );
    if (r.fresh !== 1) await runRefresh();
  } catch (e) {
    console.error(`할인 갱신: 마지막 갱신 시각 읽기 · ${describeError(e)} · 지금은 건너뛰고 다음 차례에 다시 함${withHint(hintFor(e))}`);
  }
}

/**
 * 서버를 켤 때 index.ts가 부른다. 할인 갱신을 시작한다.
 * DEAL_REFRESH_MINUTES가 0이면 끄고, ITAD 키가 없으면 하지 않는다.
 * 지금 필요하면 한 번 돌고, 그다음 정한 주기(기본 60분)마다 돈다.
 */
export function startDealRefresh(): void {
  const minutes = refreshMinutes();
  if (minutes === 0) {
    console.log('할인 갱신: 꺼짐 (DEAL_REFRESH_MINUTES=0)');
    return;
  }
  if (!hasItadKey()) return;
  void refreshIfStale(minutes); // 기다리지 않는다. 서버는 바로 요청을 받기 시작하고, 갱신은 뒤에서 돈다
  setInterval(() => void runRefresh(), minutes * 60_000);
}
