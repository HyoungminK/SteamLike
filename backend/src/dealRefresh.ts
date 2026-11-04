import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { cut, getDealsPage, hasItadKey, pickAsset } from './itad';
import { COUNTRY } from './shapes';

// 할인 갱신: ITAD에서 한국 Steam 할인을 끝까지 받아 discounted_game에 덮어쓰고, 끝난 할인을 지운다
// - 1시간마다 돈다(.env의 DEAL_REFRESH_MINUTES, 0이면 끔). 서버를 켤 때는 마지막 갱신이 그보다 오래됐거나
//   한국 할인이 하나도 없으면 바로 한 번 돈다
// - 지우기: 종료 시각(expires_at)이 지난 할인은 매 차례 끝에(끝까지 받았든 중간에 멈췄든) 지우고,
//   이번에 안 온 할인(fetched_at이 이번 시작보다 앞)은 끝까지 받았을 때만 지운다
// - 한 번에 하나만 돈다. ITAD 키가 없으면 아무것도 하지 않는다. ITAD 호출은 itad.ts의 같은 320ms 간격을 거친다
// - 형식 검사와 그림 고르기는 db/collect.mjs의 할인 받기·할인 행 만들기와 같다
const STEAM_SHOP_ID = 61;
const MAX_PAGES = 300; // 안전장치: 300쪽(6만 개)을 넘으면 끝까지 못 받은 것으로 보고 멈춘다 (이번에 안 온 할인은 지우지 않음)
const DEFAULT_MINUTES = 60;
const MAX_MINUTES = 35791; // setInterval이 받을 수 있는 가장 긴 간격(약 24.8일)
const ITAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i; // CHAR(36)

let running = false;

function refreshMinutes(): number {
  const v = (process.env.DEAL_REFRESH_MINUTES ?? '').trim();
  if (v === '') return DEFAULT_MINUTES;
  if (!/^\d+$/.test(v)) {
    console.warn(`할인 갱신: DEAL_REFRESH_MINUTES=${v}는 0 이상의 정수가 아니라서 ${DEFAULT_MINUTES}분마다 함`);
    return DEFAULT_MINUTES;
  }
  return Math.min(Number(v), MAX_MINUTES);
}

type DealRow = {
  itadId: string; title: string; type: string | null; regular: number; sale: number; cut: number;
  storeLow: number | null; currency: string; expiresAt: Date | null; image: string | null; url: string;
};

// ITAD 할인 하나 → discounted_game 한 줄. 형식이 이상하면 null (collect.mjs와 같은 검사에 DB 칸 검사를 더함)
function toRow(d: any): DealRow | null {
  const p = d?.deal?.price;
  const reg = d?.deal?.regular;
  const ok = p && reg && Number.isFinite(p.amount) && Number.isFinite(reg.amount) && p.amount >= 0
    && p.amount <= reg.amount && /^[A-Z]{3}$/.test(p.currency || '') && Number.isInteger(d.deal.cut)
    && d.deal.cut >= 0 && d.deal.cut <= 100 && typeof d.deal.url === 'string' && d.deal.url.length <= 500;
  if (!ok) return null;
  // DB에 넣을 수 없는 할인도 뺀다: ITAD 번호(CHAR(36))가 이상하거나 이름(NOT NULL)이 없음
  if (typeof d.id !== 'string' || !ITAD_ID.test(d.id) || typeof d.title !== 'string') return null;
  const low = d.deal.storeLow?.amount;
  const expiry = d.deal.expiry ? new Date(d.deal.expiry) : null;
  return {
    itadId: d.id.toLowerCase(),
    title: cut(d.title, 255),
    type: typeof d.type === 'string' && [...d.type].length <= 20 ? d.type : null,
    regular: reg.amount,
    sale: p.amount,
    cut: d.deal.cut,
    storeLow: Number.isFinite(low) && low >= 0 ? low : null,
    currency: p.currency,
    expiresAt: expiry !== null && !Number.isNaN(expiry.getTime()) ? expiry : null,
    image: pickAsset(d.assets),
    url: d.deal.url,
  };
}

// 이미 있던 할인과 값이 다른지 (fetched_at 말고)
const sec = (t: Date | null) => (t === null ? null : Math.floor(t.getTime() / 1000));
function changed(old: RowDataPacket, r: DealRow): boolean {
  return old.title !== r.title || old.type !== r.type || old.regular_price !== r.regular || old.sale_price !== r.sale
    || old.discount_rate !== r.cut || old.store_low_price !== r.storeLow || old.currency !== r.currency
    || sec(old.expires_at) !== sec(r.expiresAt) || old.image_url !== r.image || old.deal_url !== r.url;
}

// 한 쪽을 한 트랜잭션으로 덮어쓴다. fetched_at은 모두 갱신 시작 시각
async function writePage(rows: DealRow[], startedAt: string): Promise<{ fresh: number; changed: number }> {
  if (rows.length === 0) return { fresh: 0, changed: 0 };
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [old] = await conn.query<RowDataPacket[]>(
      `SELECT itad_game_id, title, type, regular_price, sale_price, discount_rate, store_low_price, currency,
              expires_at, image_url, deal_url
         FROM discounted_game WHERE country_code = ? AND itad_game_id IN (?) FOR UPDATE`,
      [COUNTRY, rows.map((r) => r.itadId)],
    );
    const before = new Map(old.map((o) => [String(o.itad_game_id).toLowerCase(), o]));
    let fresh = 0;
    let changedCount = 0;
    for (const r of rows) {
      const o = before.get(r.itadId);
      if (o === undefined) fresh++;
      else if (changed(o, r)) changedCount++;
    }
    await conn.query(
      `INSERT INTO discounted_game (country_code, itad_game_id, title, type, regular_price, sale_price, discount_rate,
                                    store_low_price, currency, expires_at, image_url, deal_url, fetched_at)
       VALUES ? AS n
       ON DUPLICATE KEY UPDATE title = n.title, type = n.type, regular_price = n.regular_price,
         sale_price = n.sale_price, discount_rate = n.discount_rate, store_low_price = n.store_low_price,
         currency = n.currency, expires_at = n.expires_at, image_url = n.image_url, deal_url = n.deal_url,
         fetched_at = n.fetched_at`,
      [rows.map((r) => [COUNTRY, r.itadId, r.title, r.type, r.regular, r.sale, r.cut, r.storeLow, r.currency,
        r.expiresAt, r.image, r.url, startedAt])],
    );
    await conn.commit();
    return { fresh, changed: changedCount };
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

type Count = { written: number; fresh: number; changed: number; skipped: number };

// 할인을 1쪽부터 끝까지 받아 쪽마다 덮어쓴다. 끝까지 받았으면 null, 중간에 멈췄으면 그 까닭
async function fetchAll(startedAt: string, count: Count): Promise<string | null> {
  const seen = new Set<string>();
  let offset = 0;
  for (let page = 1; ; page++) {
    if (page > MAX_PAGES) return `${MAX_PAGES}쪽을 넘어서 멈춤`;
    const got = await getDealsPage(offset);
    if (got.kind !== 'found') return `${page}쪽 ${got.kind === 'failed' ? got.why : '알 수 없는 응답'}`;
    const { list, hasMore, nextOffset } = got.value;

    const rows: DealRow[] = [];
    for (const item of list as any[]) {
      if (item?.deal?.shop?.id !== STEAM_SHOP_ID) continue; // Steam 할인만
      const row = toRow(item);
      if (row === null) {
        count.skipped++;
        continue;
      }
      if (seen.has(row.itadId)) continue; // 앞 쪽에서 이미 받은 할인
      seen.add(row.itadId);
      rows.push(row);
    }
    try {
      const r = await writePage(rows, startedAt);
      count.written += rows.length;
      count.fresh += r.fresh;
      count.changed += r.changed;
    } catch (e) {
      console.error(e);
      return `${page}쪽 DB 오류`;
    }

    if (!hasMore) return null;
    // 다음 쪽이 있다는데 더 나아가지 못하면 끝까지 받은 것으로 보지 않는다
    if (list.length === 0 || !(nextOffset > offset)) return `${page}쪽: 다음 쪽이 있다는데 다음 위치가 없음`;
    offset = nextOffset;
  }
}

// 한 차례: 끝까지 받아 덮어쓰고, 끝나면(끝까지 받았든 중간에 멈췄든) 종료 시각이 지난 한국 할인을 지운다
// 이번에 안 온 할인은 끝까지 받았을 때만 지운다 (중간에 멈췄으면 아직 못 받은 쪽에 있을 수 있어서)
async function refreshOnce(): Promise<void> {
  // 갱신 시작 시각은 DB의 NOW()로 (fetched_at과 같은 시계). 이번에 받은 할인은 모두 이 시각이 된다
  const [[{ startedAt }]] = await db.query<RowDataPacket[]>("SELECT DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i:%s') AS startedAt");
  const count: Count = { written: 0, fresh: 0, changed: 0, skipped: 0 };
  let why: string | null;
  try {
    why = await fetchAll(startedAt, count);
  } catch (e) {
    console.error(e);
    why = '오류';
  }

  // 종료 시각이 지난 할인: 매 차례 끝에 지운다. 종료 시각이 없는(NULL) 할인은 지우지 않는다
  const [expired] = await db.query<ResultSetHeader>(
    'DELETE FROM discounted_game WHERE country_code = ? AND expires_at < NOW()',
    [COUNTRY],
  );
  if (why !== null) {
    console.warn(`할인 갱신 실패 (${why}): 받은 쪽까지만 덮어씀 ${count.written}개`
      + ` · 삭제 (종료 시각 지남 ${expired.affectedRows} · 이번에 안 온 할인은 그대로 둠). 다음 차례에 다시`);
    return;
  }

  // 이번에 안 온 할인: 끝까지 받았을 때만 지운다
  const [gone] = await db.query<ResultSetHeader>('DELETE FROM discounted_game WHERE country_code = ? AND fetched_at < ?', [
    COUNTRY,
    startedAt,
  ]);
  console.log(`할인 갱신: ${count.written}개 (새로 ${count.fresh} · 고침 ${count.changed})`
    + ` · 삭제 (종료 시각 지남 ${expired.affectedRows} · 이번에 안 옴 ${gone.affectedRows})`
    + (count.skipped > 0 ? ` · 형식이 이상해서 뺀 할인 ${count.skipped}` : ''));
}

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
    // 시작 시각 읽기나 삭제에서 난 DB 오류. 받는 중에 난 오류는 refreshOnce가 받아서 종료 시각 지난 할인까지 지운다
    console.error('할인 갱신 실패 (오류): 다음 차례에 다시', e);
  } finally {
    running = false;
  }
}

// 서버를 켤 때: 마지막 갱신(가장 최근 fetched_at)이 주기보다 오래됐거나 한국 할인이 없으면 바로 한 번
async function refreshIfStale(minutes: number): Promise<void> {
  try {
    const [[r]] = await db.query<RowDataPacket[]>(
      'SELECT MAX(fetched_at) > NOW() - INTERVAL ? MINUTE AS fresh FROM discounted_game WHERE country_code = ?',
      [minutes, COUNTRY],
    );
    if (r.fresh !== 1) await runRefresh();
  } catch (e) {
    console.error('할인 갱신: 마지막 갱신 시각을 읽지 못함', e);
  }
}

export function startDealRefresh(): void {
  const minutes = refreshMinutes();
  if (minutes === 0) {
    console.log('할인 갱신: 꺼짐 (DEAL_REFRESH_MINUTES=0)');
    return;
  }
  if (!hasItadKey()) return;
  void refreshIfStale(minutes);
  setInterval(() => void runRefresh(), minutes * 60_000);
}
