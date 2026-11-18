/**
 * 화면에서 할인 목록, 맞춤 추천, 위시리스트, 게임 상세, 게임 검색, 질문하기의 게임 카드를 열면 보이는 할인 정보는
 * 이 파일이 ITAD에서 미리 받아 둔 것이다.
 * 할인 갱신이라고 부른다. 서버가 켜져 있는 동안 기본 1시간마다 돈다.
 *
 * 하는 일
 * 1. ITAD에서 한국 Steam 할인을 첫 쪽부터 끝까지 받아 discounted_game 표에 덮어쓴다.
 *    성인 게임의 할인도 받는다. ITAD는 따로 청하지 않으면 빼고 주어서, itad.ts의 getDealsPage가 mature=true를 붙인다.
 * 2. 종료 시각이 지난 할인은 한 차례가 끝날 때마다 지운다.
 * 3. 이번에 오지 않은 할인, 곧 ITAD 목록에서 빠진 할인은 목록을 끝까지 받았을 때만 지운다.
 * 4. 서버를 켤 때 마지막 갱신이 오래됐거나 한국 할인이 하나도 없으면 바로 한 번 돈다.
 * 5. 결과를 서버 창에 한 줄로 남긴다. 중간에 멈췄고 까닭을 알면 안내 블록(serverLog.ts)을 먼저 찍는다.
 *
 * 서버에 ITAD 키가 없거나 .env의 DEAL_REFRESH_MINUTES가 0이면 돌지 않는다.
 * ITAD 키가 없을 때는 서버를 켤 때 index.ts가 서버 창에 경고를 한 줄 남긴다.
 * 형식 검사와 그림 고르기는 db/collect.mjs의 할인 받기와 같은 규칙이다.
 */
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ITAD_ID, STEAM_SHOP_ID, getDealsPage, hasItadKey, pickAsset, truncate } from './itad';
import { reportError, reportService } from './serverLog';
import { COUNTRY } from './shapes';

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

// discounted_game 표 한 줄에 넣을 값이다
type DealRow = {
  itadId: string; title: string; type: string | null; regular: number; sale: number; cut: number;
  storeLow: number | null; currency: string; expiresAt: Date | null; image: string | null; url: string;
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
  };
}

// 이미 있던 할인과 값이 달라졌는지 본다. "고침" 개수를 세는 데만 쓴다. 받은 시각(fetched_at)은 비교하지 않는다.
// 종료 시각은 초 단위로 비교한다. DB는 초까지만 저장해서, 밀리초까지 비교하면 늘 다르다고 나오기 때문이다
const sec = (t: Date | null) => (t === null ? null : Math.floor(t.getTime() / 1000));
function changed(old: RowDataPacket, r: DealRow): boolean {
  return old.title !== r.title || old.type !== r.type || old.regular_price !== r.regular || old.sale_price !== r.sale
    || old.discount_rate !== r.cut || old.store_low_price !== r.storeLow || old.currency !== r.currency
    || sec(old.expires_at) !== sec(r.expiresAt) || old.image_url !== r.image || old.deal_url !== r.url;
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
              expires_at, image_url, deal_url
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
    // VALUES ?에는 이번 쪽의 줄이 한꺼번에 들어간다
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

// 한 차례를 돈다.
// 1. 끝까지 받아 덮어쓴다
// 2. 끝나면, 곧 끝까지 받았든 중간에 멈췄든 종료 시각이 지난 한국 할인을 지운다
// 3. 끝까지 받았을 때만 이번에 안 온 할인을 지운다. 중간에 멈췄으면 아직 못 받은 쪽에 있을 수 있어서다
// 4. 결과를 서버 창에 한 줄로 남긴다. 중간에 멈췄고 까닭을 알면 안내 블록을 먼저 찍는다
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
    // 중간에 멈췄으면 여기서 끝낸다. ITAD 키가 틀림, 너무 자주 물음, 대답 없음 때문이면 해결 방법을 블록으로 먼저 찍는다
    reportService('ITAD', why, '할인 갱신');
    console.warn(`할인 갱신 실패 (${why}): 받은 쪽까지만 덮어씀 ${count.written}개`
      + ` · 삭제 (종료 시각 지남 ${expired.affectedRows} · 이번에 안 온 할인은 그대로 둠). 다음 차례에 다시`);
    return;
  }

  // 이번에 안 온 할인은 받은 시각(fetched_at)이 이번 시작 시각보다 앞인 줄이다. 끝까지 받았을 때만 지운다
  const [gone] = await db.query<ResultSetHeader>('DELETE FROM discounted_game WHERE country_code = ? AND fetched_at < ?', [
    COUNTRY,
    startedAt,
  ]);
  console.log(`할인 갱신: ${count.written}개 (새로 ${count.fresh} · 고침 ${count.changed})`
    + ` · 삭제 (종료 시각 지남 ${expired.affectedRows} · 이번에 안 옴 ${gone.affectedRows})`
    + (count.skipped > 0 ? ` · 형식이 이상해서 뺀 할인 ${count.skipped}` : ''));
}

// 할인 갱신 한 차례를 시작한다. ITAD 키가 없으면 하지 않는다.
// 앞 차례가 아직 돌고 있으면 이번은 건너뛴다. 300쪽을 받으면 요청 간격만으로 1분 36초가 걸려서,
// 주기를 아주 짧게 잡으면 두 차례가 겹칠 수 있기 때문이다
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
