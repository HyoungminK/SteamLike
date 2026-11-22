/**
 * 화면에서 게임 상세를 열거나, 할인 목록을 보거나, 게임을 검색할 때 쓰이는 정보를 이 파일이 ITAD에서 받아 온다.
 * ITAD(IsThereAnyDeal)는 게임 가격과 정보를 모아 주는 외부 서비스다.
 *
 * 하는 일
 * 1. Lookup: Steam 앱 번호로 그 게임의 ITAD 게임 ID를 찾는다.
 * 2. 게임 정보 받기: 이름, 종류, 출시일, 배너, 평가, 성인 게임 여부, 태그, 개발사와 배급사를 받아 DB에 저장한다.
 *    같은 때 Steam 한국 상점에서 한국어 이름, 짧은 소개, 한글 지원 여부도 받아 함께 저장한다(steam.ts).
 * 3. 할인 목록을 한 쪽씩 받는다. 할인 갱신(dealRefresh.ts)이 쓴다.
 * 4. 게임 검색(search.ts)을 위해 제목으로 게임을 찾고, ITAD 게임 ID로 Steam 앱 번호를 찾는다.
 * 5. 모든 ITAD 요청 사이에 0.32초 간격을 둔다.
 *
 * 게임 정보 받기는 게임 정보 대기열(infoQueue.ts)과 docs/api.md ⑥ 게임 상세가 함께 쓴다.
 * 매칭 점수에 쓰이는 값(태그, 개발사와 배급사, 평가, 종류)이 실제로 바뀐 때만 ⑨ 내 게임의 점수와 취향 기억을 지운다.
 * 언제 어떻게 지우는지는 matchPoints.ts 맨 위 설명 4번에 있다.
 */
import 'dotenv/config';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { forgetAllMatchPoints } from './matchPoints';
import { reportService } from './serverLog';
import { COUNTRY, MAX_UINT } from './shapes';
import { getKoreanStoreInfo, type KrStoreInfo } from './steam';
import { spacer } from './throttle';

// ITAD 주소와 키는 환경 변수에서만 읽는다. ITAD_API_BASE를 비우면 진짜 ITAD에 묻고, 시험할 때만 가짜 서버 주소로 바꾼다.
// 함수로 두어서 부를 때마다 환경 변수를 새로 읽는다.
// 주소 끝의 빗금(/\/$/)은 지워서, 뒤에 경로를 붙일 때 빗금이 두 번 겹치지 않게 한다
const itadBase = () => (process.env.ITAD_API_BASE || 'https://api.isthereanydeal.com').replace(/\/$/, '');
const itadKey = () => (process.env.ITAD_API_KEY ?? '').trim();

/** 서버에 ITAD 키가 있는지 알려 준다. 없으면 ITAD에 묻는 일을 모두 건너뛴다. 키 없이 더미 DB로 연습할 때다. */
export const hasItadKey = () => itadKey() !== '';

/** ITAD가 Steam 상점에 붙인 상점 ID다. 할인 갱신(dealRefresh.ts)도 Steam 할인만 남길 때 쓴다. */
export const STEAM_SHOP_ID = 61;
const LOOKUP_BATCH = 200; // Lookup 한 번에 묶어 묻는 게임 수다
// ITAD 요청 사이 간격 0.32초(320밀리초)다. db/collect.mjs와 같은 값이다.
// 요청을 몰아 보내면 ITAD가 429(요청이 너무 많음)로 막아서, 간격을 두고 하나씩 보낸다
const GAP_MS = 320;
const TIMEOUT_MS = 10000; // 10초 안에 답이 없으면 실패로 본다
/**
 * ITAD 게임 ID의 모양이다. 8-4-4-4-12자리의 영문과 숫자로 된 36자 고유값(UUID)이고, DB 칸도 36자다.
 * 끝의 i 때문에 대소문자는 가리지 않는다. 할인 갱신(dealRefresh.ts)도 같은 모양으로 검사한다.
 */
export const ITAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// 모든 ITAD 요청이 이 한 줄에 선다. 줄 세우는 방법은 throttle.ts에 있다.
// 불러오기의 Lookup, 게임 정보 대기열, 할인 갱신, 게임 상세, 게임 검색이 동시에 물어도 0.32초씩 떨어져 나간다
const waitTurn = spacer(GAP_MS);

// ITAD 요청 하나를 보낸다. 보내기 전에 waitTurn으로 자기 차례를 기다린다.
// body가 있으면 POST로, 없으면 GET으로 보낸다.
// 연결이 안 되거나 10초가 지나 답이 없으면 오류를 내지 않고 null을 돌려준다. 부르는 쪽이 실패(failed)로 처리한다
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

// ITAD에 물은 결과는 세 가지다.
// - found: 찾았다. value에 받은 값이 있다
// - missing: ITAD가 그런 게임이 없다고 했다
// - failed: 실패했다. 답이 없거나, 200이 아닌 답이었거나, 답의 모양이 이상했다. why에 까닭이 있다.
//   429나 서버 오류처럼 대개 잠깐이지만, 키가 틀린 401과 403도 여기 든다
// Got<T>의 T 자리에는 받은 값의 모양이 들어간다. 예를 들어 Got<string>이면 value가 글자다
export type Got<T> = { kind: 'found'; value: T } | { kind: 'missing' } | { kind: 'failed'; why: string };
const MISSING = { kind: 'missing' } as const;
const failed = (why: string) => ({ kind: 'failed', why }) as const;

// ---- Lookup: Steam 앱 번호로 ITAD 게임 ID 찾기
// 여러 게임을 한 번에 묻는다. 결과는 Map으로, Steam 앱 번호마다 ITAD 게임 ID를 담는다.
// Map은 열쇠로 값을 바로 찾는 상자다. ITAD가 모르는 게임은 null이고, ITAD 게임 ID 모양이 이상한 값은 뺀다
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

  // ITAD는 {"app/123456": "ITAD 게임 ID" 또는 null} 모양으로 답한다.
  // ITAD 게임 ID는 소문자로 맞춘다. 대소문자만 다르게 와도 같은 ITAD 게임 ID로 다루려는 것이다
  const ids = new Map<number, string | null>();
  for (const appid of appids) {
    const itadId = body[`app/${appid}`];
    if (itadId === null) ids.set(appid, null);
    else if (typeof itadId === 'string' && ITAD_ID.test(itadId)) ids.set(appid, itadId.toLowerCase());
  }
  return { kind: 'found', value: ids };
}

/**
 * 불러오기에서 처음 보는 게임들의 ITAD 게임 ID를 200개씩 묶어 찾는다. 입장하기와 새로고침이 모두 여기를 거친다.
 * 찾은 게임만 결과에 담는다. 키가 없거나, 묶음이 실패했거나, ITAD가 모르는 게임은 빠진다.
 * 부르는 쪽은 빠진 게임을 ITAD 게임 ID 없이 넣고, 나중에 게임 정보 대기열이 다시 찾아본다.
 * ITAD 문제로 불러오기 자체가 막히지 않게 여기서는 오류를 내지 않는다.
 */
export async function lookupItadIds(appids: number[]): Promise<Map<number, string>> {
  const found = new Map<number, string>();
  if (!hasItadKey() || appids.length === 0) return found;
  for (let i = 0; i < appids.length; i += LOOKUP_BATCH) {
    const batch = appids.slice(i, i + LOOKUP_BATCH);
    const got = await lookupBatch(batch);
    if (got.kind !== 'found') {
      if (got.kind === 'failed') reportService('ITAD', got.why, '불러오기 중 ITAD 번호 찾기 (Lookup)');
      console.warn(`ITAD Lookup 실패 (${got.kind === 'failed' ? got.why : '알 수 없음'}): 게임 ${batch.length}개를 ITAD 번호 없이 넣음`);
      continue;
    }
    for (const [appid, itadId] of got.value) if (itadId !== null) found.set(appid, itadId);
  }
  return found;
}

// 게임 하나의 ITAD 게임 ID를 찾는다. 게임 정보 받기가 쓴다.
// 답에 그 게임이 아예 없으면 이상한 응답으로 보고 실패(failed)로 처리한다
async function lookupOne(appId: number): Promise<Got<string>> {
  const got = await lookupBatch([appId]);
  if (got.kind !== 'found') return got;
  const itadId = got.value.get(appId);
  if (itadId === undefined) return failed('알 수 없는 응답');
  return itadId === null ? MISSING : { kind: 'found', value: itadId };
}

// ---- docs/api.md ⑧ 게임 검색. 찾는 게임이 우리 DB에 없거나 화면에서 "더 찾기"를 누르면 search.ts가 쓴다

/**
 * ITAD에서 제목으로 게임을 찾는다. results는 받을 개수(1~100)다.
 * ITAD는 [{ id, slug, title, type, mature, assets }, ...] 모양의 목록으로 답한다.
 * type은 "game", "dlc", "package" 또는 null이다. assets에는 배너 그림 주소들이 있다.
 * 받은 것을 그대로 돌려주고, 고르는 일은 부르는 쪽(search.ts)이 한다. 여기서는 DB에 아무것도 쓰지 않는다
 */
export async function searchTitles(title: string, results: number): Promise<Got<any[]>> {
  const res = await itadFetch(`/games/search/v1?${new URLSearchParams({ title, results: String(results) })}`);
  if (res === null) return failed('응답 없음');
  if (res.status !== 200) return failed(`응답 ${res.status}`);
  let body: any;
  try {
    body = await res.json();
  } catch {
    return failed('알 수 없는 응답');
  }
  return Array.isArray(body) ? { kind: 'found', value: body } : failed('알 수 없는 응답');
}

/**
 * ITAD 게임 ID들의 Steam 앱 번호를 한 번에 찾는다. 위 Lookup의 반대 방향이다.
 * ITAD는 {"ITAD 게임 ID": ["app/620", "sub/7877"] 또는 null} 모양으로 답한다.
 * app/는 Steam 앱, sub/는 묶음 판매, bundle/은 꾸러미라서 app/만 골라 숫자로 바꾼다.
 * 결과는 ITAD 게임 ID마다 Steam 앱 번호 목록이다. Steam에서 팔지 않는 게임은 빈 목록이다
 */
export async function lookupSteamApps(itadIds: string[]): Promise<Got<Map<string, number[]>>> {
  const res = await itadFetch(`/lookup/shop/${STEAM_SHOP_ID}/id/v1`, itadIds);
  if (res === null) return failed('응답 없음');
  if (res.status !== 200) return failed(`응답 ${res.status}`);
  let body: any;
  try {
    body = await res.json();
  } catch {
    return failed('알 수 없는 응답');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return failed('알 수 없는 응답');
  const apps = new Map<string, number[]>();
  for (const itadId of itadIds) {
    const list: unknown = body[itadId];
    const numbers = (Array.isArray(list) ? list : [])
      .map((s) => (typeof s === 'string' ? /^app\/(\d+)$/.exec(s) : null)) // 정규식으로 "app/숫자"만 고른다
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => Number(m[1]))
      .filter((n) => n > 0 && n <= MAX_UINT); // DB의 Steam 앱 번호 칸(INT UNSIGNED)에 들어갈 수 있는 값만
    apps.set(itadId, numbers);
  }
  return { kind: 'found', value: apps };
}

// ---- 할인 목록
/** 할인 목록 한 쪽이다. list는 할인들, hasMore는 다음 쪽이 있는지, nextOffset은 다음 쪽을 물을 위치다. */
export type DealsPage = { list: unknown[]; hasMore: boolean; nextOffset: number };

/**
 * ITAD에서 한국 Steam 할인 목록을 한 쪽(200개) 받는다. 할인율이 높은 순이다. 성인 게임의 할인도 함께 받는다.
 * offset은 앞에서 몇 개를 건너뛸지다. 할인 갱신(dealRefresh.ts)이 쪽을 넘기며 끝까지 부른다.
 * 답에 할인 목록(list)이 없으면 이상한 응답으로 보고 실패(failed)로 처리한다.
 */
export async function getDealsPage(offset: number): Promise<Got<DealsPage>> {
  // mature=true: ITAD는 이 값을 보내지 않으면 성인 게임(mature)의 할인을 빼고 준다. 우리 서비스는 성인 게임을 거르지 않으므로
  // 모두 받는다. 2026-11-18에 보내지 않았을 때 18,691개, 보냈을 때 20,143개였고 늘어난 1,452개는 모두 성인 게임이었다
  const query = new URLSearchParams({
    country: COUNTRY, shops: String(STEAM_SHOP_ID), sort: '-cut', limit: '200', offset: String(offset), mature: 'true',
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

// ---- 게임 정보
// ITAD 게임 ID 하나의 이름, 종류, 출시일, 그림, 평가, 태그, 개발사, 배급사를 받는다.
// 404면 ITAD에 없는 게임으로 본다. 404는 찾는 것이 없다는 상태 코드다
async function getGameInfo(itadId: string): Promise<Got<any>> {
  const res = await itadFetch(`/games/info/v2?${new URLSearchParams({ id: itadId })}`);
  if (res === null) return failed('응답 없음');
  if (res.status === 404) return MISSING;
  if (res.status !== 200) return failed(`응답 ${res.status}`);
  try {
    const info = await res.json();
    if (typeof info?.id === 'string') return { kind: 'found', value: info };
  } catch {
    // 답이 JSON이 아니면 아래에서 이상한 응답으로 처리한다
  }
  return failed('알 수 없는 응답');
}

// ITAD 게임 정보 중 DB에 넣을 값만 골라 담는다. db/collect.mjs의 buildRows와 같은 규칙이다
type GameInfo = {
  // 이름이 없으면 null이다. 그때는 DB에 있던 이름을 그대로 둔다. DB의 이름 칸은 비울 수 없기 때문이다
  title: string | null;
  type: string | null;
  releaseDate: string | null;
  banner: string | null;
  review: { score: number; count: number } | null; // ITAD가 Steam 리뷰를 줄 때만 있다
  // 성인 게임이면 true다. ITAD가 true나 false로 주지 않으면 null이고, 그때는 DB에 있던 값을 그대로 둔다
  mature: boolean | null;
  tags: string[];
  companies: { id: number; name: string; role: 'DEVELOPER' | 'PUBLISHER' }[];
};

/**
 * 글자를 n자까지 자른다. DB 칸 길이를 넘지 않게 할 때 쓴다. 할인 갱신(dealRefresh.ts)도 쓴다.
 * [...s]처럼 글자 단위로 나눠 자르므로 한글이나 이모지가 중간에 깨지지 않는다.
 */
export const truncate = (s: string, n: number) => [...s].slice(0, n).join('');
// 출시일이 '2024-05-06' 모양이고 실제로 있는 날짜인지 검사한다. '2024-02-30' 같은 날짜는 뺀다.
// 날짜로 바꿨다가 다시 글자로 바꿔 처음과 같은지 본다. 없는 날짜는 바꾸지 못하거나 다른 날짜로 바뀌기 때문이다
const isDate = (s: unknown): s is string => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
};
/**
 * 게임 그림 주소를 하나 고른다. db/collect.mjs의 pickAsset과 같은 순서다.
 * 가로 400픽셀 배너를 먼저 쓰고, 없으면 300, 600, 145픽셀 배너, 그다음 상자 그림 순서로 고른다.
 * 게임 배너, 할인 그림, ⑧ 게임 검색의 ITAD 결과 그림이 함께 쓴다. DB 칸이 500자까지라서 그보다 긴 주소는 쓰지 않는다.
 */
export const pickAsset = (a: any): string | null => {
  const url = a?.banner400 || a?.banner300 || a?.banner600 || a?.banner145 || a?.boxart || null;
  return typeof url === 'string' && [...url].length <= 500 ? url : null;
};
// 같은 태그인지 비교할 때 쓰는 열쇠를 만든다. 악센트를 떼고, 소문자로 바꾸고, 앞뒤 공백을 뗀다.
// 그래서 "Rogue-like"와 "rogue-like", "Café"와 "Cafe"는 같은 태그로 본다. DB의 글자 비교 규칙과 맞춘 것이다.
// 정규식 /\p{M}/gu는 악센트 같은 덧붙임 표시를 모두 찾는다
const tagKey = (t: string) => t.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();

// ITAD 게임 정보에서 DB에 넣을 값을 고르고, DB 칸에 맞지 않는 값은 뺀다.
// - 평가: 여러 리뷰 출처 중 Steam 리뷰만 쓴다. 긍정 비율은 0에서 100 사이 정수로 맞춘다
// - 태그: 비었거나 50자를 넘는 태그는 빼고, 같은 태그가 두 번 오면 하나만 남긴다
// - 회사: ID나 이름이 이상한 회사는 빼고, 같은 회사가 같은 역할로 두 번 오면 하나만 남긴다
// - 이름은 255자까지 자르고, 종류는 20자를 넘으면 비운다
// - 출시일은 실제로 있는 날짜일 때만 넣는다
function readInfo(info: any): GameInfo {
  const steam = Array.isArray(info.reviews) ? info.reviews.find((r: any) => r?.source === 'Steam') : undefined;
  const score = Number.isFinite(steam?.score) ? Math.min(Math.max(Math.round(steam.score), 0), 100) : null;
  const count = Number.isFinite(steam?.count) ? Math.round(steam.count) : null;

  const tags: string[] = [];
  const seen = new Set<string>(); // Set은 같은 값을 한 번만 담는 상자다. 이미 넣은 태그를 기억한다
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
      companies.push({ id: c.id, name: truncate(c.name, 255), role });
    }
  }

  return {
    title: typeof info.title === 'string' && info.title !== '' ? truncate(info.title, 255) : null,
    type: typeof info.type === 'string' && [...info.type].length <= 20 ? info.type : null,
    releaseDate: isDate(info.releaseDate) ? info.releaseDate : null,
    banner: pickAsset(info.assets),
    review: score !== null && count !== null && count >= 0 && count <= MAX_UINT ? { score, count } : null,
    mature: typeof info.mature === 'boolean' ? info.mature : null,
    tags,
    companies,
  };
}

/**
 * Steam 한국 상점 정보 세 칸(한국어 이름, 짧은 소개, 한글 지원)을 고치는 SET 글이다. 값 세 개는 krStoreParams로 만든다.
 * COALESCE(?, 칸)은 받은 값이 null(모름)이면 칸에 있던 값을 그대로 둔다는 뜻이다.
 * 그래서 상점에 소개가 없는 게임도 DB를 만들 때 넣은 소개가 지워지지 않는다.
 * game 표와 discounted_game 표의 칸 이름이 같아서, 게임 정보 받기와 할인 갱신의 빈 줄 채우기(dealRefresh.ts)가 함께 쓴다
 */
export const KR_STORE_SET =
  'title_kr = COALESCE(?, title_kr), description = COALESCE(?, description), supports_kr = COALESCE(?, supports_kr)';
/** KR_STORE_SET의 ? 세 자리에 차례로 넣을 값이다. */
export const krStoreParams = (s: Extract<KrStoreInfo, { kind: 'found' }>) => [s.titleKr, s.description, s.supportsKr];

// 태그 이름으로 tag 표의 태그 ID를 찾고, 없으면 새로 넣는다.
// 대소문자와 악센트는 DB의 비교 규칙대로 가리지 않는다. "Indie"와 "indie"는 같은 태그다.
// 태그 이름은 ?로 넣어서, 이름에 따옴표가 있어도 쿼리가 망가지지 않는다
async function tagIdOf(conn: PoolConnection, name: string): Promise<number> {
  const [found] = await conn.query<RowDataPacket[]>('SELECT tag_id FROM tag WHERE tag_name = ?', [name]);
  if (found.length > 0) return found[0].tag_id;
  // 두 요청이 같은 새 태그를 동시에 넣으면 늦은 쪽은 "이미 있음"에 걸린다.
  // 그때 오류를 내지 않고, LAST_INSERT_ID로 먼저 들어간 태그의 ID를 받아 온다
  const [r] = await conn.query<ResultSetHeader>(
    'INSERT INTO tag (tag_name) VALUES (?) ON DUPLICATE KEY UPDATE tag_id = LAST_INSERT_ID(tag_id)',
    [name],
  );
  return r.insertId;
}

// 두 목록이 순서와 상관없이 같은 값들을 담고 있는지 본다. 태그 ID 목록과 회사 목록을 비교할 때 쓴다.
// 넣는 쪽에서 같은 값이 두 번 들어가지 않게 이미 거르므로, 개수와 값만 보면 된다
function sameItems<T>(a: T[], b: T[]): boolean {
  const set = new Set(a);
  return a.length === b.length && b.every((x) => set.has(x));
}

// saveInfo의 결과다.
// - notLinked: ITAD 게임 ID를 붙이지 못해 모두 되돌렸다
// - changed: 저장했고, 매칭 점수에 쓰이는 값(태그, 개발사와 배급사, 평가, 종류)이 하나라도 바뀌었다
// - unchanged: 저장했지만 그 값들은 그대로다. 이름, 출시일, 배너, 성인 게임 여부, 한국 상점 정보만 바뀌었거나
//   아무것도 안 바뀌었다
type SaveResult = 'notLinked' | 'changed' | 'unchanged';

// 받은 게임 정보를 DB에 저장한다. 아래 일을 한 트랜잭션 안에서 한다.
// 1. game 표에 없던 게임이면 먼저 넣는다
// 2. ITAD 게임 ID를 붙이거나 바꾼다
// 3. 이름, 종류, 출시일, 배너, 평가, 성인 게임 여부를 고친다.
//    steam이 found면 Steam 한국 상점 정보 세 칸도 같은 UPDATE에서 고친다. 아니면 그 세 칸은 그대로 둔다
// 4. 태그와 회사를 모두 지우고 새로 넣는다
// 중간에 실패하면 모두 되돌린다. 태그는 지워졌는데 새 태그는 없는 상태 같은 것이 남지 않는다.
// 고치기 전 값을 읽어 두었다가, 매칭 점수에 쓰이는 값이 바뀌었는지 결과로 알려 준다.
// 기억한 점수를 지우는 일은 부르는 쪽이 한다(fetchGameInfo, 게임 정보 대기열)
//
// linkFrom은 ITAD 게임 ID를 어떻게 할지 알려 준다.
// - undefined: 그대로 둔다
// - null: 비어 있던 ID를 itadId로 채운다
// - 글자: 있던 ID(linkFrom)를 itadId로 바꾼다
// ID를 붙이지 못하면 모두 되돌리고 notLinked를 돌려준다. 확인한 뒤 그사이 다른 게임이 그 ID를 가져갔거나,
// 이 게임의 ID가 바뀐 경우다
async function saveInfo(
  appId: number, itadId: string, exists: boolean, linkFrom: string | null | undefined, f: GameInfo, steam: KrStoreInfo,
): Promise<SaveResult> {
  const conn = await db.getConnection(); // 트랜잭션은 연결 하나 안에서만 묶이므로 연결 하나를 빌린다
  try {
    await conn.beginTransaction();
    if (!exists) {
      // 같은 새 게임을 두 사람이 거의 동시에 열어 다른 요청이 먼저 넣었으면, 그 줄을 그대로 쓴다
      await conn.query(
        'INSERT INTO game (steam_app_id, title) VALUES (?, ?) ON DUPLICATE KEY UPDATE steam_app_id = steam_app_id',
        [appId, f.title ?? `Steam App ${appId}`],
      );
    }
    if (linkFrom !== undefined) {
      // 불러오기(steamSync.ts)와 같은 규칙이다. 다른 게임이 이미 쓰는 ID면 IGNORE가 이 줄을 건너뛰어 ID가 그대로 남는다.
      // itad_game_id <=> ? 조건: 우리가 확인했던 값 그대로일 때만 바꾼다.
      // <=>는 비어 있는 값(NULL)끼리도 같다고 보는 비교다. 보통의 =는 NULL끼리 같다고 보지 않는다
      await conn.query('UPDATE IGNORE game SET itad_game_id = ? WHERE steam_app_id = ? AND itad_game_id <=> ?', [
        itadId,
        appId,
        linkFrom,
      ]);
      // 다시 읽어서 원하는 ID가 붙었는지 본다. 아니면 붙이지 못한 것이다
      const [rows] = await conn.query<RowDataPacket[]>('SELECT itad_game_id FROM game WHERE steam_app_id = ?', [appId]);
      if (rows[0]?.itad_game_id !== itadId) {
        await conn.rollback();
        return 'notLinked';
      }
    }

    // 고치기 전의 종류, 평가, 태그, 회사를 읽어 둔다. 맨 아래에서 새 값과 비교해 매칭 점수가 달라질 수 있는지 본다.
    // 이 게임의 줄은 이 트랜잭션이 고치는 중이고, 같은 게임의 정보 받기는 fetchShared가 하나씩만 하므로 읽은 뒤 바뀌지 않는다
    const [[old]] = await conn.query<RowDataPacket[]>(
      'SELECT type, steam_review_score, steam_review_count FROM game WHERE steam_app_id = ?',
      [appId],
    );
    const [oldTags] = await conn.query<RowDataPacket[]>('SELECT tag_id FROM game_tag WHERE steam_app_id = ?', [appId]);
    const [oldCompanies] = await conn.query<RowDataPacket[]>(
      'SELECT company_id, role FROM game_company WHERE steam_app_id = ?',
      [appId],
    );

    // 평가는 ITAD가 Steam 리뷰를 줄 때만 덮어쓴다. 안 주면 Steam에서 받아 둔 평가를 지우지 않는다.
    // 성인 게임 여부도 ITAD가 true나 false로 줄 때만 덮어쓴다. 1이나 0으로 바꿔 넣는다.
    // Steam 한국 상점 정보는 받았을 때만 고치고(KR_STORE_SET), 상점에 없거나 실패했으면 세 칸을 그대로 둔다.
    // COALESCE(?, title)은 새 이름이 비어 있으면 있던 이름을 그대로 둔다는 뜻이다.
    // itad_checked_at은 ITAD와 Steam 상점 정보를 받은 시각이다. 7일 뒤에 다시 받을지 정할 때 쓴다.
    // Steam 상점 정보를 못 받았어도 ITAD 정보를 받았으면 적는다. 한 번만 적는다
    const review = f.review ? ', steam_review_score = ?, steam_review_count = ?' : '';
    const mature = f.mature !== null ? ', mature = ?' : '';
    const store = steam.kind === 'found' ? `, ${KR_STORE_SET}` : '';
    await conn.query(
      `UPDATE game SET title = COALESCE(?, title), type = ?, release_date = ?, banner_url = ?${review}${mature}${store},
              itad_checked_at = NOW()
        WHERE steam_app_id = ?`,
      [
        f.title, f.type, f.releaseDate, f.banner,
        ...(f.review ? [f.review.score, f.review.count] : []),
        ...(f.mature !== null ? [f.mature ? 1 : 0] : []),
        ...(steam.kind === 'found' ? krStoreParams(steam) : []),
        appId,
      ],
    );

    // 태그: 이 게임의 태그를 모두 지우고 새로 넣는다. 같은 태그 ID가 두 번 들어가지 않게 Set에 모은다.
    // VALUES ?에는 넣을 줄 여러 개가 한꺼번에 들어간다
    await conn.query('DELETE FROM game_tag WHERE steam_app_id = ?', [appId]);
    const tagIds = new Set<number>();
    for (const name of f.tags) tagIds.add(await tagIdOf(conn, name));
    if (tagIds.size > 0) {
      await conn.query('INSERT INTO game_tag (steam_app_id, tag_id) VALUES ?', [[...tagIds].map((t) => [appId, t])]);
    }

    // 회사: 이 게임의 회사를 모두 지우고 새로 넣는다.
    // 회사는 ITAD 회사 ID로 company 표에서 찾고, 없으면 새로 넣는다. 이미 있던 회사의 이름은 바꾸지 않는다.
    // 같은 회사가 개발사와 배급사로 두 번 와도 company 표에는 한 번만 넣으려고, 회사 ID마다 이름 하나를 Map에 모은다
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

    await conn.commit(); // 여기까지 모두 성공했으면 한꺼번에 확정한다

    // 매칭 점수에 쓰이는 값이 바뀌었는지 본다. 태그, 개발사와 배급사, 평가, 종류다.
    // 이름, 출시일, 배너, 성인 게임 여부, 한국 상점 정보(한국어 이름, 소개, 한글 지원)는
    // 점수에 쓰이지 않으므로 바뀌어도 changed로 보지 않는다.
    // 태그는 태그 ID로, 회사는 "회사 ID:역할" 글자로 비교한다. 평가는 ITAD가 Steam 리뷰를 줘서 덮어쓴 때만 비교한다
    const changed =
      old.type !== f.type
      || (f.review !== null && (old.steam_review_score !== f.review.score || old.steam_review_count !== f.review.count))
      || !sameItems(oldTags.map((r) => r.tag_id as number), [...tagIds])
      || !sameItems(oldCompanies.map((r) => `${r.company_id}:${r.role}`), f.companies.map((c) => `${c.id}:${c.role}`));
    return changed ? 'changed' : 'unchanged';
  } catch (e) {
    // 중간에 오류가 나면 모두 되돌리고 오류를 위로 올린다
    await conn.rollback();
    throw e;
  } finally {
    conn.release(); // 성공하든 실패하든 빌린 연결을 돌려준다
  }
}

// ---- 게임 정보 받기 (db/collect.mjs와 같은 규칙). 게임 정보 대기열과 ⑥ 게임 상세가 함께 쓴다
/**
 * 게임 정보 받기의 결과 세 가지다.
 * - saved: 정보를 받아 game 표와 태그, 회사를 고쳤다. game 표에 없던 게임이면 새로 넣었다.
 *   Steam 한국 상점 정보도 받았으면 같은 때 고쳤다.
 * - missing: ITAD에 없는 게임이다. game 표에 있으면 확인한 시각(itad_checked_at)을 지금으로 바꾸고,
 *   Steam 한국 상점 정보를 받았으면 그것도 같은 때 고친다. 7일 뒤에 다시 본다.
 *   Lookup이 null을 줬거나, 게임 정보가 404였거나, 찾은 ITAD 게임 ID를 다른 게임이 이미 쓰는 경우다.
 *   다른 게임과 겹친 경우에는 warnTaken이 서버 창에 겹침 기록을 남긴다.
 * - failed: 실패다. 답이 없거나 429, 서버 오류, 키가 틀린 401이나 403 같은 답이었다. 아무것도 바꾸지 않고 다음에 다시 한다.
 *   Steam에는 묻지 않는다.
 * Steam 상점 정보를 못 받은 것(상점에 없음, Steam 실패)은 failed가 아니다. ITAD 정보는 그대로 저장하고 세 칸만 그대로 둔다.
 */
export type InfoResult = 'saved' | 'missing' | 'failed';

/**
 * ITAD와 Steam 상점 정보를 받은 지 7일이 지나면 다시 받는다. 받은 시각은 game.itad_checked_at 하나로 본다.
 * 게임 상세(games.ts)와 게임 정보 대기열(infoQueue.ts)이 이 값 하나를 함께 쓴다.
 */
export const INFO_DAYS = 7;

/**
 * 게임 정보 받기의 결과(result)와 두 가지 표시다.
 * - scoresChanged: 매칭 점수에 쓰이는 값(태그, 개발사와 배급사, 평가, 종류)이 바뀌었으면 true다.
 *   result가 saved일 때만 true일 수 있다. 성인 게임 여부와 한국 상점 정보는 점수에 쓰이지 않아서 넣지 않는다
 * - steamMissed: Steam 한국 상점 정보를 물었는데 받지 못했으면(상점에 없음, Steam 실패) true다.
 *   묻지 않은 때(ITAD 실패, game 표에 없는 게임이 ITAD에도 없음)는 false다. 대기열이 서버 창 요약에 센다
 */
export type InfoDone = { result: InfoResult; scoresChanged: boolean; steamMissed: boolean };

// 지금 받고 있는 게임들이다. 같은 게임을 동시에 부르면 ITAD에는 한 번만 묻는다.
// 예를 들어 게임 정보 대기열이 받고 있는 게임을 누가 상세 화면으로 열면, 새로 묻지 않고 그 결과를 함께 기다린다.
// Steam 앱 번호마다 진행 중인 일을 담는다
const inFlight = new Map<number, Promise<InfoDone>>();

// 게임 하나의 정보를 받는다. 같은 게임을 이미 받고 있으면 그 일이 끝나기를 함께 기다린다.
// 아래 두 함수가 이것을 함께 쓰고, 기억한 점수를 언제 지울지만 다르다
function fetchShared(appId: number): Promise<InfoDone> {
  const running = inFlight.get(appId);
  if (running) return running;
  // 끝나면 성공이든 실패든 받고 있는 목록에서 뺀다
  const job = fetchGameInfoOnce(appId).finally(() => inFlight.delete(appId));
  inFlight.set(appId, job);
  return job;
}

/**
 * 게임 하나의 정보를 ITAD와 Steam 한국 상점에서 받아 DB에 저장하고, 결과(saved, missing, failed)를 돌려준다. ⑥ 게임 상세가 쓴다.
 * 같은 게임을 이미 받고 있으면 그 일이 끝나기를 함께 기다린다.
 * ITAD 게임 ID가 없는 게임은 Lookup으로 먼저 찾는다.
 * 정보를 받은 지 7일이 지나 다시 받을 때는 Lookup으로 ITAD 게임 ID를 다시 확인한다.
 * 매칭 점수에 쓰이는 값이 바뀌었으면 ⑨ 내 게임이 기억해 둔 점수와 취향을 바로 모두 지운다. 바뀐 게 없으면 지우지 않는다.
 * 모두 지우는 까닭은 matchPoints.ts 맨 위 설명 4번에 있다.
 */
export async function fetchGameInfo(appId: number): Promise<InfoResult> {
  const done = await fetchShared(appId);
  if (done.scoresChanged) forgetAllMatchPoints();
  return done.result;
}

/**
 * 게임 정보 대기열(infoQueue.ts)이 쓰는 게임 정보 받기다. fetchGameInfo와 같지만 기억한 점수를 지우지 않고,
 * 바뀌었는지(scoresChanged)만 알려 준다. 대기열은 여러 게임을 연달아 받으므로, 한 차례가 끝날 때 한 번만 지운다.
 */
export function fetchGameInfoForQueue(appId: number): Promise<InfoDone> {
  return fetchShared(appId);
}

// ITAD가 준 ITAD 게임 ID를 다른 게임이 이미 쓸 때 서버 창에 남기는 기록이다. 세 곳에서 같은 모양으로 남긴다.
// - 7일이 지나 다시 받을 때 ID를 다시 확인했더니 다른 게임과 겹쳤다
// - ID가 비어 있던 게임의 Lookup 결과가 다른 게임과 겹쳤다
// - 저장 직전에 ID를 붙이지 못했다. 확인한 뒤 그사이 다른 게임이 그 ID를 가져갔다
// 겹친 ID는 붙이지 않고 서버 창에 기록만 남긴다. 두 게임 중 어느 쪽에 붙이는 것이 맞는지는
// ITAD의 답만으로 알 수 없어서, 기록을 보고 사람이 정한다
function warnTaken(appId: number, ours: string | null, given: string, owner: number): void {
  console.warn(`ITAD 번호 겹침: 게임 ${appId}(우리 번호 ${ours ?? '없음'})에 ITAD가 ${given}를 줌, ${given}는 게임 ${owner}가 씀`);
}

// 7일이 지나 다시 받을 때 있던 ITAD 게임 ID를 다시 확인한다. Lookup을 다시 해서 앞으로 쓸 ID를 돌려준다.
// - 같은 ID, ITAD가 모름(null), Lookup 실패, 다른 게임이 쓰는 ID: 있던 ID를 그대로 쓴다
// - 아무도 안 쓰는 다른 ID: 새 ID를 쓴다. 실제로 바꾸는 일은 saveInfo가 정보 저장과 같은 트랜잭션에서 한다
async function recheckItadId(appId: number, current: string): Promise<string> {
  const found = await lookupOne(appId);
  if (found.kind === 'failed') {
    reportService('ITAD', found.why, `게임 정보 받기 중 ITAD 번호 다시 확인: 게임 ${appId}`);
    console.warn(`ITAD 번호 다시 확인 실패 (Lookup ${found.why}): 게임 ${appId}는 있던 번호 ${current}로 진행`);
    return current;
  }
  // ITAD가 모른다고 해도 있던 ID를 지우지 않는다. 더미 데이터처럼 ITAD가 모르는 ID도 지키려는 것이다
  if (found.kind === 'missing' || found.value === current.toLowerCase()) return current;
  const [owner] = await db.query<RowDataPacket[]>('SELECT steam_app_id FROM game WHERE itad_game_id = ?', [found.value]);
  if (owner.length > 0) {
    warnTaken(appId, current, found.value, owner[0].steam_app_id); // 기록만 남기고 바꾸지 않는다
    return current;
  }
  return found.value;
}

// Steam 한국 상점에서 게임 하나의 정보를 받는다. 못 받으면 서버 창에 경고 한 줄만 남긴다.
// 오류를 던지지 않는다. Steam 때문에 태그와 회사 같은 ITAD 정보를 저장하지 못하는 일이 없게 하려는 것이다
async function askSteamStore(appId: number): Promise<KrStoreInfo> {
  let got: KrStoreInfo;
  try {
    got = (await getKoreanStoreInfo([appId])).get(appId) ?? { kind: 'failed', why: '답에 그 게임이 없음' };
  } catch (e) {
    got = { kind: 'failed', why: e instanceof Error ? e.message : '알 수 없는 오류' };
  }
  if (got.kind === 'notInStore') {
    console.warn(`Steam 상점 정보 못 받음: 게임 ${appId}는 한국 Steam 상점에 없음. 한국어 이름·소개·한글 지원은 있던 값 그대로`);
  } else if (got.kind === 'failed') {
    console.warn(`Steam 상점 정보 못 받음 (${got.why}): 게임 ${appId}의 한국어 이름·소개·한글 지원은 있던 값 그대로`);
  }
  return got;
}

// 게임 정보 받기의 실제 순서다. fetchShared가 같은 게임을 한 번만 부르도록 감싸서 쓴다.
// missing은 확인한 시각과 Steam 상점 정보만 적고 failed는 아무것도 바꾸지 않는다. 그래서 둘 다 scoresChanged가 늘 false다
async function fetchGameInfoOnce(appId: number): Promise<InfoDone> {
  if (!hasItadKey()) return { result: 'failed', scoresChanged: false, steamMissed: false };
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT itad_game_id, itad_checked_at FROM game WHERE steam_app_id = ?',
    [appId],
  );
  const exists = rows.length > 0; // 우리 game 표에 이미 있는 게임인지다

  // Steam 한국 상점 정보는 ITAD 결과가 saved나 missing으로 정해진 뒤에, 게임 하나에 한 번만 묻는다.
  // 저장 직전에 ITAD 게임 ID를 붙이지 못해 saved가 missing으로 바뀌어도 다시 묻지 않고 받아 둔 것을 쓴다.
  // ??=는 왼쪽이 비어 있을 때만 오른쪽 값을 넣는다. 처음 부를 때만 Steam에 묻는다는 뜻이다
  let steamAsked: Promise<KrStoreInfo> | null = null;
  const steamStore = () => (steamAsked ??= askSteamStore(appId));

  // ITAD에 없는 게임일 때: game 표에 있으면 확인한 시각을 지금으로 적어서, 7일 동안은 다시 묻지 않는다.
  // Steam 상점 정보는 받았으면 같은 UPDATE에서 고친다
  const missing = async (): Promise<InfoDone> => {
    if (!exists) return { result: 'missing', scoresChanged: false, steamMissed: false };
    const steam = await steamStore();
    const store = steam.kind === 'found' ? `, ${KR_STORE_SET}` : '';
    await db.query(`UPDATE game SET itad_checked_at = NOW()${store} WHERE steam_app_id = ?`, [
      ...(steam.kind === 'found' ? krStoreParams(steam) : []),
      appId,
    ]);
    return { result: 'missing', scoresChanged: false, steamMissed: steam.kind !== 'found' };
  };
  // 실패했을 때: 서버 창에 까닭을 남기고 아무것도 바꾸지 않는다. 다음에 다시 한다.
  // 까닭이 키가 틀림, 너무 자주 물음, 대답 없음이면 그 앞에 해결 안내 블록(serverLog.ts)도 찍는다
  const fail = (why: string): InfoDone => {
    reportService('ITAD', why, `게임 정보 받기: 게임 ${appId}`);
    console.warn(`ITAD 게임 정보 받기 실패 (${why}): 게임 ${appId}는 다음에 다시`);
    return { result: 'failed', scoresChanged: false, steamMissed: false };
  };

  // 1단계: 어떤 ITAD 게임 ID로 정보를 받을지 정한다.
  // - ID가 비어 있으면(대기열에 들어온 게임이나 처음 보는 게임) Lookup으로 찾는다.
  //   찾은 ID를 다른 게임이 이미 쓰면 붙이지 않고 겹침 기록만 남긴다.
  //   불러오기가 ID가 겹쳐서 비운 채로 넣은 게임도, 대기열이 여기서 다시 찾아보므로 이 기록에 잡힌다
  // - ID가 있고 정보를 받은 적도 있으면, 곧 7일이 지나 다시 받는 것이면 Lookup으로 ID를 다시 확인한다
  // - ID는 있지만 정보를 받은 적이 없으면 그 ID로 바로 받는다
  let itadId: string | null = exists ? rows[0].itad_game_id : null;
  let linkFrom: string | null | undefined; // ID를 어떻게 할지다. saveInfo 설명을 본다. 그대로 두면 undefined다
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

  // 2단계: 게임 정보를 받는다.
  // 새로 바꾸려던 ID에 게임 정보가 없으면(404) ID를 바꾸지 않고 확인한 시각과 Steam 상점 정보만 남긴다(missing)
  const got = await getGameInfo(itadId);
  if (got.kind === 'failed') return fail(`게임 정보 ${got.why}`);
  if (got.kind === 'missing') {
    if (typeof linkFrom === 'string') {
      console.warn(`ITAD 번호 그대로 둠: 게임 ${appId}의 새 번호 ${itadId}에 게임 정보가 없음(404), 있던 번호 ${linkFrom} 유지`);
    }
    return missing();
  }

  // 3단계: Steam 한국 상점 정보를 받는다. 트랜잭션을 열기 전에 받아서, Steam을 기다리는 동안 DB 줄을 잠가 두지 않는다
  const steam = await steamStore();

  // 4단계: 한 트랜잭션 안에서 저장한다.
  // ID를 붙이거나 바꾸는 일도 여기서 함께 하므로, 실패하면 game 표가 그대로 남는다
  const saved = await saveInfo(appId, itadId, exists, linkFrom, readInfo(got.value), steam);
  if (saved !== 'notLinked') {
    if (typeof linkFrom === 'string') console.log(`ITAD 번호 바꿈: 게임 ${appId} ${linkFrom} → ${itadId}`);
    return { result: 'saved', scoresChanged: saved === 'changed', steamMissed: steam.kind !== 'found' };
  }
  // ID를 붙이지 못했다. 위에서 확인한 뒤 저장하기 전에 다른 게임이 그 ID를 가져갔거나, 이 게임의 ID가 그사이 바뀌었다.
  // 어느 쪽인지 찾아 기록을 남기고, ITAD에 없는 게임처럼 확인한 시각과 Steam 상점 정보만 적는다(missing).
  // Steam 상점 정보는 3단계에서 받아 둔 것을 다시 쓴다
  const [owner] = await db.query<RowDataPacket[]>('SELECT steam_app_id FROM game WHERE itad_game_id = ?', [itadId]);
  if (owner.length > 0) {
    warnTaken(appId, linkFrom ?? null, itadId, owner[0].steam_app_id);
  } else {
    console.warn(`ITAD 번호 연결 못 함: 게임 ${appId}(우리 번호 ${linkFrom ?? '없음'})에 ITAD가 ${itadId}를 줌, 그사이 게임 ${appId}의 번호가 바뀜`);
  }
  return missing();
}
