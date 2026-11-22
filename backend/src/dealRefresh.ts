/**
 * 화면에서 할인 목록, 맞춤 추천, 위시리스트, 게임 상세, 게임 검색, 질문하기의 게임 카드를 열면 보이는 할인 정보는
 * 이 파일이 ITAD에서 미리 받아 둔 것이다.
 * 할인 갱신이라고 부른다. 서버가 켜져 있는 동안 기본 1시간마다 돈다.
 *
 * 하는 일
 * 1. ITAD에서 한국 Steam 할인을 첫 쪽부터 끝까지 받아 discounted_game 표에 덮어쓴다.
 *    성인 게임의 할인도 받는다. ITAD는 따로 청하지 않으면 빼고 주어서, itad.ts의 getDealsPage가 mature=true를 붙인다.
 *    할인마다 ITAD가 알려 준 성인 게임 여부(mature)도 저장한다.
 * 2. 종료 시각이 지난 할인은 한 차례가 끝날 때마다 지운다.
 * 3. 이번에 오지 않은 할인, 곧 ITAD 목록에서 빠진 할인은 목록을 끝까지 받았을 때만 지운다.
 * 4. 한 차례가 끝날 때마다(삭제 다음) 빈 줄을 채운다. 한국 할인 줄과 game 줄의 한국어 이름, 짧은 소개, 한글 지원,
 *    성인 게임 여부 중 빈 것을 game 표, Steam 한국 상점, 서로의 값으로 채운다(fillStoreBlanks).
 * 5. 서버를 켤 때 마지막 갱신이 오래됐거나 한국 할인이 하나도 없으면 바로 한 번 돈다.
 * 6. 결과를 서버 창에 한 줄로 남긴다. 중간에 멈췄고 까닭을 알면 안내 블록(serverLog.ts)을 먼저 찍는다.
 *
 * 서버에 ITAD 키가 없거나 .env의 DEAL_REFRESH_MINUTES가 0이면 돌지 않는다.
 * ITAD 키가 없을 때는 서버를 켤 때 index.ts가 서버 창에 경고를 한 줄 남긴다.
 * 형식 검사와 그림 고르기는 db/collect.mjs의 할인 받기와 같은 규칙이다.
 */
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import {
  ITAD_ID, KR_STORE_SET, STEAM_SHOP_ID, getDealsPage, hasItadKey, krStoreParams, lookupSteamApps, pickAsset, truncate,
} from './itad';
import { reportError, reportService } from './serverLog';
import { COUNTRY } from './shapes';
import { getKoreanStoreInfo, type KrStoreInfo } from './steam';

// 안전장치다. 300쪽(한 쪽 200개, 모두 6만 개)을 넘으면 끝까지 못 받은 것으로 보고 멈춘다.
// ITAD가 잘못해서 "다음 쪽 있음"을 끝없이 주면 갱신이 영원히 끝나지 않기 때문이다.
// 이때는 이번에 안 온 할인을 지우지 않는다
const MAX_PAGES = 300;
const DEFAULT_MINUTES = 60; // DEAL_REFRESH_MINUTES를 비워 두면 60분마다 돈다
// 주기의 최댓값이다. 자바스크립트의 setInterval은 약 24.8일보다 긴 간격을 받지 못해서 그 안으로 줄인다
const MAX_MINUTES = 35791;

let running = false; // 지금 갱신이 도는 중인지다. 한 번에 한 차례만 돌게 한다

// 갱신 주기(분)를 환경 변수 DEAL_REFRESH_MINUTES에서 읽는다.
// - 비어 있으면 60분이다
// - 0 이상의 정수가 아니면 서버 창에 경고를 남기고 60분으로 한다
// - 0이면 끈다. 끄는 일은 startDealRefresh가 한다
function refreshMinutes(): number {
  const v = (process.env.DEAL_REFRESH_MINUTES ?? '').trim();
  if (v === '') return DEFAULT_MINUTES;
  if (!/^\d+$/.test(v)) {
    console.warn(`할인 갱신: DEAL_REFRESH_MINUTES=${v}는 0 이상의 정수가 아니라서 ${DEFAULT_MINUTES}분마다 함`);
    return DEFAULT_MINUTES;
  }
  return Math.min(Number(v), MAX_MINUTES);
}

// discounted_game 표 한 줄에 넣을 값이다.
// mature는 ITAD가 알려 준 성인 게임 여부다. ITAD가 true나 false로 주지 않으면 null이고, 그때는 있던 값을 그대로 둔다
type DealRow = {
  itadId: string; title: string; type: string | null; regular: number; sale: number; cut: number;
  storeLow: number | null; currency: string; expiresAt: Date | null; image: string | null; url: string;
  mature: boolean | null;
};

// ITAD 할인 하나를 discounted_game 한 줄로 바꾼다. 형식이 이상하면 null이고, 그 할인은 넣지 않는다.
// db/collect.mjs와 같은 검사에 DB 칸 검사를 더했다.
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
    title: truncate(d.title, 255),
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

// 이미 있던 할인과 값이 달라졌는지 본다. "고침" 개수를 세는 데만 쓴다. 받은 시각(fetched_at)은 비교하지 않는다.
// 종료 시각은 초 단위로 비교한다. DB는 초까지만 저장해서, 밀리초까지 비교하면 늘 다르다고 나오기 때문이다.
// 성인 게임 여부는 ITAD가 값을 줬을 때만 비교한다. 안 줬으면 덮어쓰지 않으므로 바뀌지 않는다. DB에는 1이나 0으로 있다
const sec = (t: Date | null) => (t === null ? null : Math.floor(t.getTime() / 1000));
const bit = (b: boolean | null) => (b === null ? null : b ? 1 : 0); // true, false, null을 DB 값 1, 0, NULL로 바꾼다
function changed(old: RowDataPacket, r: DealRow): boolean {
  return old.title !== r.title || old.type !== r.type || old.regular_price !== r.regular || old.sale_price !== r.sale
    || old.discount_rate !== r.cut || old.store_low_price !== r.storeLow || old.currency !== r.currency
    || sec(old.expires_at) !== sec(r.expiresAt) || old.image_url !== r.image || old.deal_url !== r.url
    || (r.mature !== null && old.mature !== bit(r.mature));
}

// 할인 한 쪽(최대 200개)을 한 트랜잭션으로 덮어쓴다.
// 받은 시각(fetched_at)은 모두 이번 갱신의 시작 시각으로 적는다. 나중에 이번에 안 온 할인을 이 시각으로 가려낸다.
// 새로 생긴 할인 수와 값이 바뀐 할인 수를 돌려준다
async function writePage(rows: DealRow[], startedAt: string): Promise<{ fresh: number; changed: number }> {
  if (rows.length === 0) return { fresh: 0, changed: 0 };
  const conn = await db.getConnection(); // 트랜잭션은 연결 하나 안에서만 묶이므로 연결 하나를 빌린다
  try {
    await conn.beginTransaction();
    // 덮어쓰기 전에 있던 값을 읽어 "새로"와 "고침"을 센다.
    // FOR UPDATE는 이 줄들을 트랜잭션이 끝날 때까지 다른 작업이 바꾸지 못하게 잠근다.
    // 센 숫자와 실제로 덮어쓴 결과가 어긋나지 않게 하려는 것이다.
    // IN (?)에는 이번 쪽의 ITAD 게임 ID 목록이 통째로 들어간다
    const [old] = await conn.query<RowDataPacket[]>(
      `SELECT itad_game_id, title, type, regular_price, sale_price, discount_rate, store_low_price, currency,
              expires_at, image_url, deal_url, mature
         FROM discounted_game WHERE country_code = ? AND itad_game_id IN (?) FOR UPDATE`,
      [COUNTRY, rows.map((r) => r.itadId)],
    );
    // Map은 열쇠로 값을 바로 찾는 상자다. ITAD 게임 ID로 있던 할인을 찾는다. 대문자가 섞여 있어도 찾게 소문자로 맞춘다
    const before = new Map(old.map((o) => [String(o.itad_game_id).toLowerCase(), o]));
    let fresh = 0;
    let changedCount = 0;
    for (const r of rows) {
      const o = before.get(r.itadId);
      if (o === undefined) fresh++;
      else if (changed(o, r)) changedCount++;
    }
    // 있으면 고치고 없으면 넣는다(ON DUPLICATE KEY UPDATE). 한국 할인은 ITAD 게임 ID마다 한 줄이다.
    // VALUES ?에는 이번 쪽의 줄이 한꺼번에 들어간다.
    // 성인 게임 여부는 COALESCE(n.mature, discounted_game.mature)로, ITAD가 값을 줬을 때만 덮어쓰고 안 줬으면 있던 값을 둔다.
    // 앞의 n.mature는 이번에 받은 값, 뒤의 discounted_game.mature는 표에 있던 값이다.
    // 뒤쪽을 그냥 mature로 쓰면 n.mature와 헷갈린다며 MySQL이 오류 1052(ambiguous)를 낸다. 그래서 표 이름을 붙인다.
    // 한국어 이름, 소개, 한글 지원은 여기서 건드리지 않는다. 차례 끝의 빈 줄 채우기가 채운다
    await conn.query(
      `INSERT INTO discounted_game (country_code, itad_game_id, title, type, regular_price, sale_price, discount_rate,
                                    store_low_price, currency, expires_at, image_url, deal_url, fetched_at, mature)
       VALUES ? AS n
       ON DUPLICATE KEY UPDATE title = n.title, type = n.type, regular_price = n.regular_price,
         sale_price = n.sale_price, discount_rate = n.discount_rate, store_low_price = n.store_low_price,
         currency = n.currency, expires_at = n.expires_at, image_url = n.image_url, deal_url = n.deal_url,
         fetched_at = n.fetched_at, mature = COALESCE(n.mature, discounted_game.mature)`,
      [rows.map((r) => [COUNTRY, r.itadId, r.title, r.type, r.regular, r.sale, r.cut, r.storeLow, r.currency,
        r.expiresAt, r.image, r.url, startedAt, bit(r.mature)])],
    );
    await conn.commit(); // 모두 성공했으면 한꺼번에 확정한다
    return { fresh, changed: changedCount };
  } catch (e) {
    // 중간에 오류가 나면 이 쪽에서 한 일을 모두 되돌리고 오류를 위로 올린다
    await conn.rollback();
    throw e;
  } finally {
    conn.release(); // 성공하든 실패하든 빌린 연결을 돌려준다
  }
}

// 한 차례에 센 숫자들이다.
// written은 덮어쓴 할인, fresh는 새로 생긴 할인, changed는 값이 바뀐 할인, skipped는 형식이 이상해서 뺀 할인 수다
type Count = { written: number; fresh: number; changed: number; skipped: number };

// 할인을 1쪽부터 끝까지 받아 쪽마다 덮어쓴다. 끝까지 받았으면 null, 중간에 멈췄으면 그 까닭을 돌려준다.
// 다음 경우에 멈춘다.
// - 300쪽을 넘었다
// - ITAD가 답하지 않거나 오류를 줬다
// - 쪽을 저장하다 DB 오류가 났다
// - 다음 쪽이 있다면서 다음 위치를 주지 않았다
async function fetchAll(startedAt: string, count: Count): Promise<string | null> {
  const seen = new Set<string>(); // 이미 받은 ITAD 게임 ID다. Set은 같은 값을 한 번만 담는 상자다
  let offset = 0; // 다음에 물을 위치, 곧 앞에서 몇 개를 건너뛸지다
  for (let page = 1; ; page++) {
    if (page > MAX_PAGES) return `${MAX_PAGES}쪽을 넘어서 멈춤`;
    const got = await getDealsPage(offset);
    if (got.kind !== 'found') return `${page}쪽 ${got.kind === 'failed' ? got.why : '알 수 없는 응답'}`;
    const { list, hasMore, nextOffset } = got.value;

    const rows: DealRow[] = [];
    for (const item of list as any[]) {
      if (item?.deal?.shop?.id !== STEAM_SHOP_ID) continue; // Steam이 아닌 상점의 할인은 뺀다
      const row = toRow(item);
      if (row === null) {
        count.skipped++;
        continue;
      }
      // 앞 쪽에서 이미 받은 할인은 뺀다. 쪽을 넘기는 사이에 ITAD 목록 순서가 바뀌면 같은 할인이 두 번 올 수 있다
      if (seen.has(row.itadId)) continue;
      seen.add(row.itadId);
      rows.push(row);
    }
    // 저장 중 오류가 나면 이 쪽의 저장은 트랜잭션이라 통째로 취소되고, 갱신은 여기서 멈춘다
    try {
      const r = await writePage(rows, startedAt);
      count.written += rows.length;
      count.fresh += r.fresh;
      count.changed += r.changed;
    } catch (e) {
      reportError(e, `할인 갱신 ${page}쪽 저장`, '이 쪽은 저장하지 않고 이번 차례를 멈춤');
      return `${page}쪽 DB 오류`;
    }

    if (!hasMore) return null;
    // 다음 쪽이 있다는데 앞으로 나아가지 못하면 끝까지 받은 것으로 보지 않는다. 같은 쪽을 끝없이 받지 않게 하려는 것이다
    if (list.length === 0 || !(nextOffset > offset)) return `${page}쪽: 다음 쪽이 있다는데 다음 위치가 없음`;
    offset = nextOffset;
  }
}

// ---- 빈 줄 채우기. 한 차례가 끝날 때마다(삭제 다음) 한다

// ITAD에 Steam 앱 번호를 묻는 수와 Steam 상점에 저장할 줄을 묶는 수다. itad.ts의 Lookup, steam.ts의 상점 묶음과 같은 200개다
const FILL_BATCH = 200;

// Steam 한국 상점에서 받은 게임 하나다
type Found = Extract<KrStoreInfo, { kind: 'found' }>;

/** 빈 줄 채우기의 결과다. 서버 창의 결과 줄에 붙인다. */
export type FillResult = {
  dealLeft: number; // 다 하고도 supports_kr가 빈 한국 할인 줄 수다. 다음 차례에 다시 본다
  gameLeft: number; // 다 하고도 supports_kr가 빈 game 줄 수다. 다음 차례에 다시 본다
  multiApp: number; // Steam 앱 번호가 여러 개라서 첫 번호를 쓴 할인 상품 수다
  // 묻다가 실패한 까닭이다. 어느 서비스인지(service)와 까닭(why)이고, 같은 것은 한 번만 담는다
  problems: { service: 'ITAD' | 'Steam'; why: string }[];
};

// 받은 한국 상점 정보를 줄마다 저장한다. 줄 묶음(최대 200줄)을 한 트랜잭션으로 묶어 한 번에 확정한다.
// 줄마다 따로 확정하면 할인 수천 개를 채울 때 DB가 매번 디스크에 적느라 느려지기 때문이다.
// sql의 ? 자리는 KR_STORE_SET의 값 세 개 다음에 그 줄을 가리키는 값(key)이 온다
async function saveStoreRows(sql: string, rows: { key: unknown[]; info: Found }[]): Promise<void> {
  if (rows.length === 0) return;
  const conn = await db.getConnection(); // 트랜잭션은 연결 하나 안에서만 묶이므로 연결 하나를 빌린다
  try {
    await conn.beginTransaction();
    for (const r of rows) await conn.query(sql, [...krStoreParams(r.info), ...r.key]);
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

// 빈 줄을 채우는 두 UPDATE다. supports_kr IS NULL 조건으로 빈 줄만 채운다.
// 그사이 게임 정보 받기(itad.ts)가 먼저 채운 game 줄은 건드리지 않는다
const DEAL_SAVE = `UPDATE discounted_game SET ${KR_STORE_SET}
                    WHERE country_code = ? AND itad_game_id = ? AND supports_kr IS NULL`;
const GAME_SAVE = `UPDATE game SET ${KR_STORE_SET} WHERE steam_app_id = ? AND supports_kr IS NULL`;

/**
 * 한국 할인 줄과 game 줄의 빈칸을 채운다. 할인 갱신이 한 차례 끝날 때마다, 곧 삭제 다음에 부른다.
 * 갱신의 도는 중 표시(running) 안에서 돌아서, 두 차례가 겹치지 않는다. 시험할 때 따로 부를 수 있게 내보낸다.
 * 아래 순서로 한다.
 * 1. 성인 게임 여부 맞추기: ITAD 게임 ID로 이어진 game 줄과 한국 할인 줄에서 한쪽이 NULL이면 다른 쪽 값으로 채운다.
 *    둘 다 ITAD가 준 값이다. game 쪽은 게임 정보 받기가, 할인 쪽은 할인 갱신이 받았다
 * 2. 한국 할인 줄 중 한글 지원(supports_kr)이 비었고 이어진 game 줄에 값이 있으면
 *    한국어 이름, 소개, 한글 지원을 game 줄에서 복사한다. game 쪽 이름이나 소개가 비어 있으면 할인 쪽 값을 둔다
 * 3. 남은 한국 할인 줄은 ITAD에 Steam 앱 번호를 200개씩 묻고(itad.ts의 lookupSteamApps), Steam 한국 상점에서 받아 저장한다.
 *    앱 번호가 여러 개인 상품은 첫 번호를 쓰고 그 수를 센다. 앱 번호가 없는 상품(묶음 상품 등)은 채우지 못한다
 * 4. game 줄 중 한글 지원이 빈 줄도 Steam 한국 상점에서 받아 저장한다.
 *    게임 정보 대기열이 다시 받지 않는 오래된 게임(아무도 안 가졌고 위시리스트에도 없는 게임)을 채우려는 것이다.
 *    이 일은 itad_checked_at을 바꾸지 않는다. 그 시각은 게임 정보 받기만 적는다
 * 5. 다 하고도 비어 있는 줄 수를 센다
 * 상점에 없거나 실패한 줄은 비운 채(NULL) 두고 다음 차례에 다시 본다.
 * 3과 4에서 같은 게임을 두 번 묻지 않도록, 이번 차례에 Steam에 물은 결과를 기억해 둔다.
 * DB 오류는 그대로 던진다. 부르는 쪽(refreshOnce)이 받아서 서버 창에 남긴다
 */
export async function fillStoreBlanks(): Promise<FillResult> {
  const problems = new Map<string, FillResult['problems'][number]>(); // 열쇠는 "서비스:까닭"이다
  const addProblem = (service: 'ITAD' | 'Steam', why: string) => problems.set(`${service}:${why}`, { service, why });
  const asked = new Map<number, KrStoreInfo>(); // 이번 차례에 Steam에 물은 결과다
  // 아직 묻지 않은 게임만 Steam에 묻고, 실패한 까닭을 모은다
  const ask = async (appids: number[]): Promise<void> => {
    const need = appids.filter((a) => !asked.has(a));
    if (need.length > 0) for (const [a, info] of await getKoreanStoreInfo(need)) asked.set(a, info);
    for (const a of appids) {
      const info = asked.get(a);
      if (info?.kind === 'failed') addProblem('Steam', info.why);
    }
  };
  // 받은(found) 게임만 저장할 줄로 고른다
  const foundOf = (appId: number): Found | null => {
    const info = asked.get(appId);
    return info?.kind === 'found' ? info : null;
  };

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

  // 3. 남은 한국 할인 줄을 Steam 한국 상점에서 채우기
  const [deals] = await db.query<RowDataPacket[]>(
    'SELECT itad_game_id FROM discounted_game WHERE country_code = ? AND supports_kr IS NULL ORDER BY itad_game_id',
    [COUNTRY],
  );
  let multiApp = 0;
  for (let i = 0; i < deals.length; i += FILL_BATCH) {
    const ids = deals.slice(i, i + FILL_BATCH).map((r) => String(r.itad_game_id));
    const apps = await lookupSteamApps(ids);
    if (apps.kind !== 'found') {
      addProblem('ITAD', apps.kind === 'failed' ? apps.why : '알 수 없는 응답');
      continue; // 이 묶음은 다음 차례에 다시 본다
    }
    const appOf = new Map<string, number>(); // ITAD 게임 ID마다 쓸 Steam 앱 번호다
    for (const id of ids) {
      const list = apps.value.get(id) ?? [];
      if (list.length === 0) continue; // Steam 앱이 아닌 상품(묶음 상품 등)이거나 ITAD가 모르는 상품이다
      if (list.length > 1) multiApp++;
      appOf.set(id, list[0]);
    }
    await ask([...appOf.values()]);
    const rows: { key: unknown[]; info: Found }[] = [];
    for (const [id, appId] of appOf) {
      const info = foundOf(appId);
      if (info !== null) rows.push({ key: [COUNTRY, id], info });
    }
    await saveStoreRows(DEAL_SAVE, rows);
  }

  // 4. 한글 지원이 빈 game 줄을 Steam 한국 상점에서 채우기
  const [games] = await db.query<RowDataPacket[]>(
    'SELECT steam_app_id FROM game WHERE supports_kr IS NULL ORDER BY steam_app_id',
  );
  const gameIds = games.map((r) => r.steam_app_id as number);
  for (let i = 0; i < gameIds.length; i += FILL_BATCH) {
    const batch = gameIds.slice(i, i + FILL_BATCH);
    await ask(batch);
    const rows: { key: unknown[]; info: Found }[] = [];
    for (const appId of batch) {
      const info = foundOf(appId);
      if (info !== null) rows.push({ key: [appId], info });
    }
    await saveStoreRows(GAME_SAVE, rows);
  }

  // 5. 다 하고도 비어 있는 줄 수
  const [[left]] = await db.query<RowDataPacket[]>(
    `SELECT (SELECT COUNT(*) FROM discounted_game WHERE country_code = ? AND supports_kr IS NULL) AS deals,
            (SELECT COUNT(*) FROM game WHERE supports_kr IS NULL) AS games`,
    [COUNTRY],
  );
  return { dealLeft: left.deals, gameLeft: left.games, multiApp, problems: [...problems.values()] };
}

// 빈 줄 채우기를 돌리고, 서버 창의 결과 줄에 붙일 글을 돌려준다.
// 묻다가 실패한 까닭이 키가 틀림, 너무 자주 물음, 대답 없음이면 안내 블록도 찍는다(serverLog.ts의 reportService).
// DB 오류가 나도 갱신 결과 줄은 남기도록 여기서 받아서 서버 창에 남긴다
async function fillAndDescribe(): Promise<string> {
  try {
    const f = await fillStoreBlanks();
    for (const p of f.problems) {
      if (p.service === 'ITAD') reportService('ITAD', p.why, '할인 갱신: 빈 줄 채우기 (Steam 앱 번호 찾기)');
      else reportService('Steam', p.why, '할인 갱신: 빈 줄 채우기 (Steam 상점 GetItems)', false);
    }
    return ` · 채우지 못한 줄: 할인 ${f.dealLeft} · 게임 ${f.gameLeft}`
      + (f.multiApp > 0 ? ` (앱 번호가 여러 개라 첫 번호를 쓴 상품 ${f.multiApp})` : '')
      + (f.problems.length > 0 ? ` · 빈 줄 채우기 중 실패: ${f.problems.map((p) => `${p.service} ${p.why}`).join(', ')}` : '');
  } catch (e) {
    reportError(e, '할인 갱신: 빈 줄 채우기', '채우던 묶음은 저장하지 않고 다음 차례에 다시 함');
    return ' · 채우지 못한 줄: 알 수 없음(빈 줄 채우기 오류)';
  }
}

// 한 차례를 돈다.
// 1. 끝까지 받아 덮어쓴다
// 2. 끝나면, 곧 끝까지 받았든 중간에 멈췄든 종료 시각이 지난 한국 할인을 지운다
// 3. 끝까지 받았을 때만 이번에 안 온 할인을 지운다. 중간에 멈췄으면 아직 못 받은 쪽에 있을 수 있어서다
// 4. 삭제 다음에 빈 줄을 채운다. 끝까지 받았든 중간에 멈췄든 똑같이 한다
// 5. 결과를 서버 창에 한 줄로 남긴다. 중간에 멈췄고 까닭을 알면 안내 블록을 먼저 찍는다
async function refreshOnce(): Promise<void> {
  // 갱신 시작 시각은 DB의 NOW()로 정한다. 받은 시각(fetched_at)도 DB 시계로 적으므로 같은 시계로 비교해야 어긋나지 않는다
  const [[{ startedAt }]] = await db.query<RowDataPacket[]>("SELECT DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i:%s') AS startedAt");
  const count: Count = { written: 0, fresh: 0, changed: 0, skipped: 0 };
  let why: string | null;
  // 받는 중에 예상하지 못한 오류가 나도 멈추지 않고 중간 실패로 처리해서, 아래 삭제까지 간다
  try {
    why = await fetchAll(startedAt, count);
  } catch (e) {
    reportError(e, '할인 갱신 받는 중', '이번 차례를 멈춤');
    why = '오류';
  }

  // 종료 시각이 지난 할인은 매 차례 끝에 지운다.
  // 종료 시각을 모르는 할인은 칸이 비어 있어서(NULL) 이 조건에 걸리지 않으므로 지우지 않는다
  const [expired] = await db.query<ResultSetHeader>(
    'DELETE FROM discounted_game WHERE country_code = ? AND expires_at < NOW()',
    [COUNTRY],
  );
  if (why !== null) {
    // 중간에 멈췄으면 이번에 안 온 할인은 지우지 않고, 빈 줄만 채우고 끝낸다.
    // ITAD 키가 틀림, 너무 자주 물음, 대답 없음 때문이면 해결 방법을 블록으로 먼저 찍는다
    reportService('ITAD', why, '할인 갱신');
    const fill = await fillAndDescribe();
    console.warn(`할인 갱신 실패 (${why}): 받은 쪽까지만 덮어씀 ${count.written}개`
      + ` · 삭제 (종료 시각 지남 ${expired.affectedRows} · 이번에 안 온 할인은 그대로 둠)${fill}. 다음 차례에 다시`);
    return;
  }

  // 이번에 안 온 할인은 받은 시각(fetched_at)이 이번 시작 시각보다 앞인 줄이다. 끝까지 받았을 때만 지운다
  const [gone] = await db.query<ResultSetHeader>('DELETE FROM discounted_game WHERE country_code = ? AND fetched_at < ?', [
    COUNTRY,
    startedAt,
  ]);
  const fill = await fillAndDescribe(); // 삭제 다음에 빈 줄을 채운다
  console.log(`할인 갱신: ${count.written}개 (새로 ${count.fresh} · 고침 ${count.changed})`
    + ` · 삭제 (종료 시각 지남 ${expired.affectedRows} · 이번에 안 옴 ${gone.affectedRows})`
    + (count.skipped > 0 ? ` · 형식이 이상해서 뺀 할인 ${count.skipped}` : '')
    + fill);
}

// 할인 갱신 한 차례를 시작한다. ITAD 키가 없으면 하지 않는다.
// 앞 차례가 아직 돌고 있으면 이번은 건너뛴다. 300쪽을 받으면 요청 간격만으로 1분 36초가 걸려서,
// 주기를 아주 짧게 잡으면 두 차례가 겹칠 수 있기 때문이다.
// 차례 끝의 빈 줄 채우기도 이 도는 중 표시 안에서 돌아서, 채우기끼리도 겹치지 않는다
async function runRefresh(): Promise<void> {
  if (!hasItadKey()) return;
  if (running) {
    console.log('할인 갱신: 앞 차례가 아직 도는 중이라 이번 차례는 건너뜀');
    return;
  }
  running = true;
  try {
    await refreshOnce();
  } catch (e) {
    // 시작 시각 읽기나 삭제에서 난 DB 오류다. 받는 중에 난 오류는 refreshOnce가 따로 처리한다
    reportError(e, '할인 갱신', '다음 차례에 다시 함');
  } finally {
    running = false; // 성공하든 실패하든 도는 중 표시를 끈다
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
    reportError(e, '할인 갱신: 마지막 갱신 시각 읽기', '지금은 건너뛰고 다음 차례에 다시 함');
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
