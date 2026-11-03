import 'dotenv/config';
import { ApiError } from './errors';
import { spacer } from './throttle';

// Steam Web API 부르기. 주소와 키는 .env에서만 읽는다
// STEAM_API_BASE: 비우면 진짜 Steam. db/mock-api.mjs로 시험할 때는 http://localhost:8787
const steamBase = () => (process.env.STEAM_API_BASE || 'https://api.steampowered.com').replace(/\/$/, '');
const steamKey = () => (process.env.STEAM_API_KEY ?? '').trim();

// 키가 없으면 Steam에 묻는 일을 모두 건너뛴다 (명세서 ①)
export const hasSteamKey = () => steamKey() !== '';

const GAP_MS = 400; // Steam 요청 사이 간격 (db/collect.mjs와 같게)
const TIMEOUT_MS = 10000; // 한 번만 시도하고 10초 넘으면 실패

const steamError = (why: string) =>
  new ApiError(502, 'STEAM_ERROR', `Steam 연결에 실패했습니다 (${why}). 잠시 후 다시 시도해 주세요.`);

// 요청 간격: 차례를 먼저 잡아 두므로 요청이 동시에 와도 400ms씩 벌어진다
const waitTurn = spacer(GAP_MS);

// Steam이 대답하지 않거나, 200이 아니거나(401/403 키 틀림, 429, 5xx 등), JSON이 아니면 STEAM_ERROR
async function steamGet(path: string, params: Record<string, string>): Promise<any> {
  await waitTurn();
  const url = `${steamBase()}/${path}?${new URLSearchParams({ key: steamKey(), ...params })}`;
  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw steamError('응답 없음');
  }
  if (res.status === 401 || res.status === 403) throw steamError('Steam API 키 확인 필요');
  if (res.status !== 200) throw steamError(`응답 ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw steamError('알 수 없는 응답');
  }
}

// ---- 입력을 알아보기: 17자리 / 프로필 주소 / 사용자 지정 이름 (명세서 ① '보낼 것')
export type SteamInput = { kind: 'id'; steamId: string } | { kind: 'vanity'; name: string } | { kind: 'unknown' };

const VANITY = /^[A-Za-z0-9_-]{1,32}$/; // Steam 사용자 지정 주소에 쓸 수 있는 글자
const PROFILE_URL = /^(?:https?:\/\/)?(?:www\.)?steamcommunity\.com\/profiles\/(\d{17})(?:[/?#].*)?$/i;
const VANITY_URL = /^(?:https?:\/\/)?(?:www\.)?steamcommunity\.com\/id\/([A-Za-z0-9_-]{1,32})(?:[/?#].*)?$/i;

export function parseSteamInput(input: string): SteamInput {
  const s = input.trim();
  if (/^\d{17}$/.test(s)) return { kind: 'id', steamId: s };
  let m = s.match(PROFILE_URL);
  if (m) return { kind: 'id', steamId: m[1] };
  m = s.match(VANITY_URL);
  if (m) return { kind: 'vanity', name: m[1] };
  if (VANITY.test(s)) return { kind: 'vanity', name: s };
  return { kind: 'unknown' };
}

// 이름 → 17자리. 못 찾으면 null
export async function resolveVanity(name: string): Promise<string | null> {
  const r = (await steamGet('ISteamUser/ResolveVanityURL/v1/', { vanityurl: name }))?.response;
  if (r?.success === 1 && /^\d{17}$/.test(r.steamid)) return r.steamid;
  if (r?.success === 42) return null; // No match
  throw steamError('알 수 없는 응답');
}

export type OwnedGame = { appid: number; name?: string; playtime_forever?: number; playtime_2weeks?: number; rtime_last_played?: number };

// 보유 게임. 게임 목록을 주지 않으면(비공개 프로필·없는 번호) null
export async function getOwnedGames(steamId: string): Promise<OwnedGame[] | null> {
  const r = (await steamGet('IPlayerService/GetOwnedGames/v1/', {
    steamid: steamId, include_appinfo: '1', include_played_free_games: '1', format: 'json',
  }))?.response;
  let games: unknown[];
  if (Array.isArray(r?.games)) games = r.games;
  else if (r?.game_count === 0) games = []; // 공개 프로필인데 게임이 0개
  else return null;

  const seen = new Set<number>();
  return (games as OwnedGame[]).filter((g) => {
    if (!Number.isInteger(g?.appid) || g.appid <= 0 || seen.has(g.appid)) return false;
    seen.add(g.appid);
    return true;
  });
}

// ---- Steam 상점: 위시리스트 게임의 이름과 평가 (IStoreBrowseService/GetItems, 키 필요 없음)
export type StoreItem = { name: string | null; score: number | null; count: number | null };

const STORE_BATCH = 200; // 한 번에 묶어 보내는 게임 수
const STORE_CONTEXT = { language: 'english', country_code: 'KR', steam_realm: 1 };

// 찾은 게임만 결과에 담는다. 못 찾은 게임(success가 1이 아님)과 실패한 묶음의 게임은 빠지고,
// 부르는 쪽이 "Steam App {번호}"·평가 없음으로 넣는다. 그래서 여기서는 오류를 던지지 않는다
export async function getStoreItems(appids: number[]): Promise<Map<number, StoreItem>> {
  const found = new Map<number, StoreItem>();
  for (let i = 0; i < appids.length; i += STORE_BATCH) {
    await fetchStoreBatch(appids.slice(i, i + STORE_BATCH), found);
  }
  return found;
}

async function fetchStoreBatch(ids: number[], found: Map<number, StoreItem>): Promise<void> {
  await waitTurn();
  const input = { ids: ids.map((appid) => ({ appid })), context: STORE_CONTEXT, data_request: { include_reviews: true } };
  const url = `${steamBase()}/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`;
  const fail = (why: string) => console.warn(`Steam 상점 GetItems 실패 (${why}): 게임 ${ids.length}개를 이름·평가 없이 넣음`);

  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    return fail('응답 없음');
  }
  // 400·414(주소가 너무 김)면 묶음을 반으로 나눠 다시 보낸다
  if ((res.status === 400 || res.status === 414) && ids.length > 1) {
    const half = Math.ceil(ids.length / 2);
    await fetchStoreBatch(ids.slice(0, half), found);
    await fetchStoreBatch(ids.slice(half), found);
    return;
  }
  if (res.status !== 200) return fail(`응답 ${res.status}`);
  let body: any;
  try {
    body = await res.json();
  } catch {
    return fail('알 수 없는 응답');
  }
  const items = body?.response?.store_items;
  if (!Array.isArray(items)) return fail('store_items 없음');

  const asked = new Set(ids);
  for (const it of items) {
    if (it?.success !== 1) continue; // 1이 아니면 못 찾은 것 (실제로는 42나 15가 온다)
    const appid = Number.isInteger(it.appid) && it.appid > 0 ? it.appid : it.id; // appid, 없으면 id
    if (!asked.has(appid)) continue;
    const name = typeof it.name === 'string' && it.name.trim() !== '' ? it.name.trim() : null;
    // 평가: 리뷰가 없으면 두 칸이 없을 수 있다. 둘 다 맞는 값일 때만 넣는다
    const s = it.reviews?.summary_filtered;
    const score = Number.isFinite(s?.percent_positive) ? Math.round(s.percent_positive) : null;
    const count = Number.isFinite(s?.review_count) ? Math.round(s.review_count) : null;
    const ok = score !== null && count !== null && score >= 0 && score <= 100 && count >= 0 && count <= 4294967295;
    found.set(appid, { name, score: ok ? score : null, count: ok ? count : null });
  }
}

// 위시리스트 게임 번호. 목록을 주지 않으면 빈 목록 (db/collect.mjs와 같게)
export async function getWishlist(steamId: string): Promise<number[]> {
  const items = (await steamGet('IWishlistService/GetWishlist/v1/', { steamid: steamId }))?.response?.items;
  if (!Array.isArray(items)) return [];
  return [...new Set(items.map((i: any) => i?.appid).filter((a: unknown) => Number.isInteger(a) && (a as number) > 0))] as number[];
}
