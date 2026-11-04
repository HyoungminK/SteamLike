import 'dotenv/config';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { COUNTRY } from './shapes';
import { spacer } from './throttle';

// ITAD(IsThereAnyDeal) 부르기: Lookup(Steam 게임 번호 → ITAD 번호)과 게임 정보. 주소와 키는 .env에서만 읽는다
// ITAD_API_BASE: 비우면 진짜 ITAD. 시험할 때만 다른 주소로 바꾼다
const itadBase = () => (process.env.ITAD_API_BASE || 'https://api.isthereanydeal.com').replace(/\/$/, '');
const itadKey = () => (process.env.ITAD_API_KEY ?? '').trim();

// 키가 없으면 ITAD에 묻는 일을 모두 건너뛴다
export const hasItadKey = () => itadKey() !== '';

const STEAM_SHOP_ID = 61; // ITAD의 Steam 상점 번호
const LOOKUP_BATCH = 200; // 한 번에 묶어 보내는 게임 수
const GAP_MS = 320; // ITAD 요청 사이 간격 (db/collect.mjs와 같게)
const TIMEOUT_MS = 10000;
const ITAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i; // CHAR(36) UUID

const waitTurn = spacer(GAP_MS);

// ITAD 요청 하나. 모든 ITAD 호출이 이 함수를 거쳐 320ms 간격을 지킨다. 응답이 없으면(연결 실패·10초 넘음) null
async function itadFetch(path: string, body?: unknown): Promise<Response | null> {
  await waitTurn();
  try {
    return await fetch(`${itadBase()}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Accept: 'application/json',
        'ITAD-API-Key': itadKey(),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return null;
  }
}

// 받은 결과: 찾음 / ITAD에 없음 / 일시적 실패(응답 없음, 429, 5xx 등)
type Got<T> = { kind: 'found'; value: T } | { kind: 'missing' } | { kind: 'failed'; why: string };
const MISSING = { kind: 'missing' } as const;
const failed = (why: string) => ({ kind: 'failed', why }) as const;

// ---- Lookup: Steam 게임 번호 → ITAD 번호
// 번호마다 ITAD 번호, ITAD에 없으면 null. 모양이 이상한 값은 결과에 넣지 않는다
async function lookupBatch(appids: number[]): Promise<Got<Map<number, string | null>>> {
  const res = await itadFetch(`/lookup/id/shop/${STEAM_SHOP_ID}/v1`, appids.map((appid) => `app/${appid}`));
  if (res === null) return failed('응답 없음');
  if (res.status !== 200) return failed(`응답 ${res.status}`);
  let body: any;
  try {
    body = await res.json();
  } catch {
    return failed('알 수 없는 응답');
  }
  if (typeof body !== 'object' || body === null) return failed('알 수 없는 응답');

  // {"app/번호": "ITAD 번호" 또는 null}
  const ids = new Map<number, string | null>();
  for (const appid of appids) {
    const itadId = body[`app/${appid}`];
    if (itadId === null) ids.set(appid, null);
    else if (typeof itadId === 'string' && ITAD_ID.test(itadId)) ids.set(appid, itadId.toLowerCase());
  }
  return { kind: 'found', value: ids };
}

// POST /enter용: 찾은 번호만 결과에 담는다. 키가 없거나, 실패한 묶음이거나, ITAD가 null을 준 게임은 빠진다
// → 부르는 쪽이 itad_game_id를 NULL로 둔다. 입장을 막지 않도록 오류를 던지지 않는다
export async function lookupItadIds(appids: number[]): Promise<Map<number, string>> {
  const found = new Map<number, string>();
  if (!hasItadKey() || appids.length === 0) return found;
  for (let i = 0; i < appids.length; i += LOOKUP_BATCH) {
    const batch = appids.slice(i, i + LOOKUP_BATCH);
    const got = await lookupBatch(batch);
    if (got.kind !== 'found') {
      console.warn(`ITAD Lookup 실패 (${got.kind === 'failed' ? got.why : '알 수 없음'}): 게임 ${batch.length}개를 ITAD 번호 없이 넣음`);
      continue;
    }
    for (const [appid, itadId] of got.value) if (itadId !== null) found.set(appid, itadId);
  }
  return found;
}

async function lookupOne(appId: number): Promise<Got<string>> {
  const got = await lookupBatch([appId]);
  if (got.kind !== 'found') return got;
  const itadId = got.value.get(appId);
  if (itadId === undefined) return failed('알 수 없는 응답');
  return itadId === null ? MISSING : { kind: 'found', value: itadId };
}

// ---- 할인 목록: GET /deals/v2 한 쪽 (한국 Steam 할인, 할인율 높은 순, 한 번에 200개). 할인 갱신(dealRefresh.ts)이 쓴다
export type DealsPage = { list: unknown[]; hasMore: boolean; nextOffset: number };

export async function getDealsPage(offset: number): Promise<Got<DealsPage>> {
  const query = new URLSearchParams({
    country: COUNTRY, shops: String(STEAM_SHOP_ID), sort: '-cut', limit: '200', offset: String(offset),
  });
  const res = await itadFetch(`/deals/v2?${query}`);
  if (res === null) return failed('응답 없음');
  if (res.status !== 200) return failed(`응답 ${res.status}`);
  let body: any;
  try {
    body = await res.json();
  } catch {
    return failed('알 수 없는 응답');
  }
  if (!Array.isArray(body?.list)) return failed('알 수 없는 응답');
  return { kind: 'found', value: { list: body.list, hasMore: body.hasMore === true, nextOffset: Number(body.nextOffset) } };
}

// ---- 게임 정보: GET /games/info/v2?id=. 404면 ITAD에 없는 게임
async function getGameInfo(itadId: string): Promise<Got<any>> {
  const res = await itadFetch(`/games/info/v2?${new URLSearchParams({ id: itadId })}`);
  if (res === null) return failed('응답 없음');
  if (res.status === 404) return MISSING;
  if (res.status !== 200) return failed(`응답 ${res.status}`);
  try {
    const info = await res.json();
    if (typeof info?.id === 'string') return { kind: 'found', value: info };
  } catch {
    // 아래에서 실패로
  }
  return failed('알 수 없는 응답');
}

// 게임 정보에서 DB에 넣을 값 고르기 (db/collect.mjs의 buildRows와 같은 규칙)
type GameInfo = {
  title: string | null; // 없으면 있던 이름을 그대로 둔다 (title은 NOT NULL)
  type: string | null;
  releaseDate: string | null;
  banner: string | null;
  review: { score: number; count: number } | null; // ITAD가 Steam 리뷰를 줄 때만
  tags: string[];
  companies: { id: number; name: string; role: 'DEVELOPER' | 'PUBLISHER' }[];
};

export const cut = (s: string, n: number) => [...s].slice(0, n).join('');
const isDate = (s: unknown): s is string => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
};
// 그림 고르기 (collect.mjs의 pickAsset과 같은 순서). 게임 배너와 할인 그림이 함께 쓴다
export const pickAsset = (a: any): string | null => {
  const url = a?.banner400 || a?.banner300 || a?.banner600 || a?.banner145 || a?.boxart || null;
  return typeof url === 'string' && [...url].length <= 500 ? url : null;
};
const tagKey = (t: string) => t.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();
const MAX_UINT = 4294967295; // INT UNSIGNED

function readInfo(info: any): GameInfo {
  const steam = Array.isArray(info.reviews) ? info.reviews.find((r: any) => r?.source === 'Steam') : undefined;
  const score = Number.isFinite(steam?.score) ? Math.min(Math.max(Math.round(steam.score), 0), 100) : null;
  const count = Number.isFinite(steam?.count) ? Math.round(steam.count) : null;

  const tags: string[] = [];
  const seen = new Set<string>();
  for (const t of Array.isArray(info.tags) ? info.tags : []) {
    if (typeof t !== 'string' || !t.trim() || [...t].length > 50) continue;
    if (seen.has(tagKey(t))) continue;
    seen.add(tagKey(t));
    tags.push(t.trim());
  }

  const companies: GameInfo['companies'] = [];
  for (const [role, list] of [['DEVELOPER', info.developers], ['PUBLISHER', info.publishers]] as const) {
    for (const c of Array.isArray(list) ? list : []) {
      if (!Number.isInteger(c?.id) || c.id < 0 || c.id > MAX_UINT || typeof c.name !== 'string' || !c.name) continue;
      if (companies.some((x) => x.id === c.id && x.role === role)) continue;
      companies.push({ id: c.id, name: cut(c.name, 255), role });
    }
  }

  return {
    title: typeof info.title === 'string' && info.title !== '' ? cut(info.title, 255) : null,
    type: typeof info.type === 'string' && [...info.type].length <= 20 ? info.type : null,
    releaseDate: isDate(info.releaseDate) ? info.releaseDate : null,
    banner: pickAsset(info.assets),
    review: score !== null && count !== null && count >= 0 && count <= MAX_UINT ? { score, count } : null,
    tags,
    companies,
  };
}

// 태그는 이름으로 찾고(대소문자·악센트는 DB 비교 규칙대로), 없으면 tag에 넣는다
async function tagIdOf(conn: PoolConnection, name: string): Promise<number> {
  const [found] = await conn.query<RowDataPacket[]>('SELECT tag_id FROM tag WHERE tag_name = ?', [name]);
  if (found.length > 0) return found[0].tag_id;
  // 그사이 다른 요청이 같은 이름을 넣었으면 그 번호를 받는다 (LAST_INSERT_ID)
  const [r] = await conn.query<ResultSetHeader>(
    'INSERT INTO tag (tag_name) VALUES (?) ON DUPLICATE KEY UPDATE tag_id = LAST_INSERT_ID(tag_id)',
    [name],
  );
  return r.insertId;
}

// 한 트랜잭션 안에서: (game에 없던 게임이면 넣고) 번호 연결 → game 고치기 → 태그·회사를 지우고 다시 넣기
// linkFrom: 번호를 그대로 두면 undefined, 비어 있던 번호를 채우면 null, 있던 번호를 바꾸면 그 번호
// 번호를 연결하지 못하면(그사이 다른 게임이 씀) 되돌리고 false
async function saveInfo(
  appId: number, itadId: string, exists: boolean, linkFrom: string | null | undefined, f: GameInfo,
): Promise<boolean> {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    if (!exists) {
      // 그사이 누가 넣었으면 그 줄을 쓴다
      await conn.query(
        'INSERT INTO game (steam_app_id, title) VALUES (?, ?) ON DUPLICATE KEY UPDATE steam_app_id = steam_app_id',
        [appId, f.title ?? `Steam App ${appId}`],
      );
    }
    if (linkFrom !== undefined) {
      // POST /enter와 같은 규칙: 다른 게임이 이미 쓰는 번호면 IGNORE가 건너뛰어 번호가 그대로 남는다
      await conn.query('UPDATE IGNORE game SET itad_game_id = ? WHERE steam_app_id = ? AND itad_game_id <=> ?', [
        itadId,
        appId,
        linkFrom,
      ]);
      const [rows] = await conn.query<RowDataPacket[]>('SELECT itad_game_id FROM game WHERE steam_app_id = ?', [appId]);
      if (rows[0]?.itad_game_id !== itadId) {
        await conn.rollback();
        return false;
      }
    }

    // 리뷰는 ITAD가 Steam 리뷰를 줄 때만 덮어쓴다
    const review = f.review ? ', steam_review_score = ?, steam_review_count = ?' : '';
    await conn.query(
      `UPDATE game SET title = COALESCE(?, title), type = ?, release_date = ?, banner_url = ?${review},
              itad_checked_at = NOW()
        WHERE steam_app_id = ?`,
      [f.title, f.type, f.releaseDate, f.banner, ...(f.review ? [f.review.score, f.review.count] : []), appId],
    );

    await conn.query('DELETE FROM game_tag WHERE steam_app_id = ?', [appId]);
    const tagIds = new Set<number>();
    for (const name of f.tags) tagIds.add(await tagIdOf(conn, name));
    if (tagIds.size > 0) {
      await conn.query('INSERT INTO game_tag (steam_app_id, tag_id) VALUES ?', [[...tagIds].map((t) => [appId, t])]);
    }

    // 회사는 ITAD 회사 번호로 찾고, 없으면 company에 넣는다 (있던 회사 이름은 그대로)
    await conn.query('DELETE FROM game_company WHERE steam_app_id = ?', [appId]);
    if (f.companies.length > 0) {
      const names = new Map<number, string>();
      for (const c of f.companies) if (!names.has(c.id)) names.set(c.id, c.name);
      await conn.query(
        'INSERT INTO company (company_id, company_name) VALUES ? ON DUPLICATE KEY UPDATE company_id = company_id',
        [[...names]],
      );
      await conn.query('INSERT INTO game_company (steam_app_id, company_id, role) VALUES ?', [
        f.companies.map((c) => [appId, c.id, c.role]),
      ]);
    }

    await conn.commit();
    return true;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

// ---- 게임 정보 받기 (db/collect.mjs와 같은 규칙). 대기열과 GET /games/{appId}가 함께 쓴다
//   saved    정보를 받아 game·태그·회사를 고침. game에 없던 게임이면 넣는다
//   missing  ITAD에 없는 게임 (번호가 없는데 Lookup이 null이거나 다른 게임이 이미 쓰는 번호, 게임 정보 404)
//            game에 있으면 itad_checked_at만 지금으로 바꾼다 (7일 뒤 다시 확인)
//            다른 게임이 쓰는 번호라서 연결하지 못했으면 "ITAD 번호 겹침" 기록을 남긴다 (warnTaken)
//   번호가 있는 게임을 다시 받을 때(7일 갱신)는 Lookup으로 번호를 다시 확인한다 (recheckItadId)
//   failed   일시적 실패 (응답 없음, 429, 5xx 등). 아무것도 바꾸지 않는다 (다음에 다시)
export type InfoResult = 'saved' | 'missing' | 'failed';

// 게임 정보를 받은 지 이만큼(일) 지나면 다시 받는다. GET /games/{appId}와 게임 정보 대기열이 같이 쓴다
export const INFO_DAYS = 7;

// 같은 게임을 동시에 부르면(대기열과 상세 화면 등) ITAD에는 한 번만 묻는다
const inFlight = new Map<number, Promise<InfoResult>>();

export function fetchGameInfo(appId: number): Promise<InfoResult> {
  const running = inFlight.get(appId);
  if (running) return running;
  const job = fetchGameInfoOnce(appId).finally(() => inFlight.delete(appId));
  inFlight.set(appId, job);
  return job;
}

// ITAD가 준 번호를 다른 게임이 이미 쓸 때 남기는 기록. 세 곳이 같은 형식으로 남긴다:
//   7일 갱신의 번호 다시 확인 · 번호가 빈 게임의 Lookup · 저장할 때 번호 연결 실패(확인한 뒤 다른 게임이 가져감)
// 어떻게 처리할지는 실제 데이터를 보고 정한다. 지금은 연결하지 않고 기록만 남긴다
function warnTaken(appId: number, ours: string | null, given: string, owner: number): void {
  console.warn(`ITAD 번호 겹침: 게임 ${appId}(우리 번호 ${ours ?? '없음'})에 ITAD가 ${given}를 줌, ${given}는 게임 ${owner}가 씀`);
}

// 7일 갱신 때 있던 번호 다시 확인: Lookup을 다시 해서 쓸 번호를 돌려준다
//   같은 번호 · ITAD가 null(모름) · Lookup 실패 · 다른 게임이 쓰는 번호 → 있던 번호 그대로
//   아무도 안 쓰는 다른 번호 → 새 번호 (바꾸는 일은 정보 저장과 같은 트랜잭션에서)
async function recheckItadId(appId: number, current: string): Promise<string> {
  const found = await lookupOne(appId);
  if (found.kind === 'failed') {
    console.warn(`ITAD 번호 다시 확인 실패 (Lookup ${found.why}): 게임 ${appId}는 있던 번호 ${current}로 진행`);
    return current;
  }
  // null이면 번호를 지우지 않는다 (더미 데이터처럼 ITAD가 모르는 번호도 지키려고)
  if (found.kind === 'missing' || found.value === current.toLowerCase()) return current;
  const [owner] = await db.query<RowDataPacket[]>('SELECT steam_app_id FROM game WHERE itad_game_id = ?', [found.value]);
  if (owner.length > 0) {
    warnTaken(appId, current, found.value, owner[0].steam_app_id); // 바꾸지 않는다
    return current;
  }
  return found.value;
}

async function fetchGameInfoOnce(appId: number): Promise<InfoResult> {
  if (!hasItadKey()) return 'failed';
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT itad_game_id, itad_checked_at FROM game WHERE steam_app_id = ?',
    [appId],
  );
  const exists = rows.length > 0;

  const missing = async (): Promise<InfoResult> => {
    if (exists) await db.query('UPDATE game SET itad_checked_at = NOW() WHERE steam_app_id = ?', [appId]);
    return 'missing';
  };
  const fail = (why: string): InfoResult => {
    console.warn(`ITAD 게임 정보 받기 실패 (${why}): 게임 ${appId}는 다음에 다시`);
    return 'failed';
  };

  // 1. 번호가 비었으면(대기열·새 게임) Lookup으로 먼저 찾는다. 다른 게임이 이미 쓰는 번호면 연결하지 않고 기록만 남긴다
  //    (POST /enter가 겹쳐서 번호 없이 넣은 게임도 대기열이 여기서 다시 Lookup하므로 이 기록에 잡힌다)
  //    번호가 있는데 정보를 다시 받는 것이면(7일 갱신) Lookup으로 번호를 다시 확인한다
  let itadId: string | null = exists ? rows[0].itad_game_id : null;
  let linkFrom: string | null | undefined; // 번호를 그대로 두면 undefined
  if (itadId === null) {
    const found = await lookupOne(appId);
    if (found.kind === 'failed') return fail(`Lookup ${found.why}`);
    if (found.kind === 'missing') return missing();
    const [owner] = await db.query<RowDataPacket[]>('SELECT steam_app_id FROM game WHERE itad_game_id = ?', [found.value]);
    if (owner.length > 0) {
      warnTaken(appId, null, found.value, owner[0].steam_app_id);
      return missing();
    }
    itadId = found.value;
    linkFrom = null;
  } else if (rows[0].itad_checked_at !== null) {
    const next = await recheckItadId(appId, itadId);
    if (next !== itadId) {
      linkFrom = itadId;
      itadId = next;
    }
  }

  // 2. 게임 정보
  const got = await getGameInfo(itadId);
  if (got.kind === 'failed') return fail(`게임 정보 ${got.why}`);
  if (got.kind === 'missing') {
    if (typeof linkFrom === 'string') {
      console.warn(`ITAD 번호 그대로 둠: 게임 ${appId}의 새 번호 ${itadId}에 게임 정보가 없음(404), 있던 번호 ${linkFrom} 유지`);
    }
    return missing();
  }

  // 3. 한 트랜잭션 안에서 고치기. 번호 연결·바꾸기도 여기서 함께 하므로, 실패하면 game이 그대로 남는다
  if (await saveInfo(appId, itadId, exists, linkFrom, readInfo(got.value))) {
    if (typeof linkFrom === 'string') console.log(`ITAD 번호 바꿈: 게임 ${appId} ${linkFrom} → ${itadId}`);
    return 'saved';
  }
  // 번호를 연결하지 못함: 위에서 확인한 뒤 저장하기 전에 다른 게임이 그 번호를 가져갔거나, 이 게임의 번호가 바뀌었다
  const [owner] = await db.query<RowDataPacket[]>('SELECT steam_app_id FROM game WHERE itad_game_id = ?', [itadId]);
  if (owner.length > 0) {
    warnTaken(appId, linkFrom ?? null, itadId, owner[0].steam_app_id);
  } else {
    console.warn(`ITAD 번호 연결 못 함: 게임 ${appId}(우리 번호 ${linkFrom ?? '없음'})에 ITAD가 ${itadId}를 줌, 그사이 게임 ${appId}의 번호가 바뀜`);
  }
  return missing();
}
