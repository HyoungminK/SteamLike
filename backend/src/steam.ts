/**
 * Steam에 묻는 일을 모은 파일이다. 입장과 새로고침(user.ts), 게임 정보 받기(itad.ts), 할인 갱신(jobs.ts)이 쓴다.
 *
 * 하는 일
 * 1. SteamID로 닉네임과 프로필 사진, 보유 게임, 위시리스트를 받는다. 실패하면 502 STEAM_ERROR로 알린다.
 * 2. Steam 상점에서 처음 보는 위시리스트 게임의 영어 이름과 평가를 받는다.
 * 3. 한국 Steam 상점에서 게임의 한국어 이름, 짧은 소개, 한글 지원 여부를 받는다.
 * 4. 요청 사이 간격을 지키는 도구(spacer)를 둔다. Steam은 0.4초, ITAD(itad.ts)는 0.32초 간격이다.
 */
import 'dotenv/config';
import { ApiError, cutText, MAX_UINT } from './common';

// ---- 요청 간격 지키기
// Steam과 ITAD는 요청이 몰리면 429(요청이 너무 많음)로 막아서 간격을 둔다. 간격은 서버 프로그램 하나 안에서만 지켜진다

/**
 * 간격 지키기 도구를 만든다. gapMs는 요청 사이 간격(밀리초)이다.
 * 돌려받은 waitTurn을 요청 바로 앞에서 await하면 "앞 요청이 나간 시각 + 간격"까지 기다린다.
 */
export function spacer(gapMs: number): () => Promise<void> {
  let nextAt = 0; // 다음 요청이 나갈 수 있는 가장 이른 시각이다
  return async function waitTurn(): Promise<void> {
    // 내 차례 시각을 먼저 정하고 nextAt을 그만큼 뒤로 미룬다. 그래서 요청이 동시에 몰려도 간격이 좁아지지 않는다
    const at = Math.max(Date.now(), nextAt);
    nextAt = at + gapMs;
    const wait = at - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  };
}

// ---- Steam Web API (키가 필요하다)

// Steam 주소와 키는 환경 변수에서만 읽는다. 키를 저장소에 올리지 않기 위해서다. STEAM_API_BASE는 시험할 때만 바꾼다
const steamBase = () => (process.env.STEAM_API_BASE || 'https://api.steampowered.com').replace(/\/$/, '');
const steamKey = () => (process.env.STEAM_API_KEY ?? '').trim();

/** 서버에 Steam API 키가 있는지 알려 준다. 없으면 Steam에 묻는 일을 모두 건너뛴다. 키 없이 더미 DB로 연습할 때다. */
export const hasSteamKey = () => steamKey() !== '';

// Steam 요청 사이에 0.4초를 둔다. DB 수집기(db/collect_kr_itad_mature.mjs)는 따로 1초를 둔다
// 바꾸려면: 이 값을 고친다. 너무 줄이면 Steam이 429로 막는다. (함께 볼 곳: itad.ts의 GAP_MS는 ITAD 간격)
const GAP_MS = 400;
// 한 번만 시도하고 10초 안에 답이 없으면 실패로 본다. 입장이나 새로고침이 너무 오래 멈춰 있지 않게 하려는 것이다
const TIMEOUT_MS = 10000;
// 두 사람이 동시에 입장해도 Steam에는 0.4초씩 떨어져 도착한다
const waitTurn = spacer(GAP_MS);

// Steam 쪽 문제를 화면에 알릴 오류다. 502는 "다른 서비스에서 제대로 된 답을 받지 못했다"는 상태 코드다
const steamError = (why: string) =>
  new ApiError(502, 'STEAM_ERROR', `Steam 연결에 실패했습니다 (${why}). 잠시 후 다시 시도해 주세요.`);

/**
 * Steam 쪽 문제로 난 502 STEAM_ERROR인지 본다. 입장하기는 이미 있는 사용자의 불러오기가 이 오류로 실패하면
 * DB에 있는 값으로 입장시킨다.
 */
export const isSteamError = (e: unknown): e is ApiError => e instanceof ApiError && e.code === 'STEAM_ERROR';

// Steam Web API에 GET 요청을 하나 보내고 JSON 답을 돌려준다.
// 10초 안에 답이 없거나, 키가 틀렸거나(401, 403), 200이 아니거나, 답이 JSON이 아니면 502를 낸다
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

/**
 * Steam 프로필에서 받는 값이다. nickname은 Steam 닉네임(personaname)이고 꼭 있어야 한다.
 * avatarUrl은 가장 큰 프로필 사진 주소(avatarfull)다. 넣을 칸이 NOT NULL이라 사진이 없으면 null 대신 빈 글자다.
 */
export type SteamProfile = { nickname: string; avatarUrl: string };

// DB의 닉네임 칸은 64자까지다. Steam 닉네임은 32자까지라 넘칠 일은 없지만, 넘치면 자른다
const NICKNAME_MAX = 64;

// 닉네임과 프로필 사진 주소를 받는다(GetPlayerSummaries). 게임 목록이 비공개인 프로필도 이 둘은 준다.
// Steam에 없는 SteamID면 null이고, 닉네임이 비었으면 이상한 응답으로 보고 502다
export async function getPlayerSummary(steamId: string): Promise<SteamProfile | null> {
  const players = (await steamGet('ISteamUser/GetPlayerSummaries/v2/', { steamids: steamId }))?.response?.players;
  if (!Array.isArray(players)) throw steamError('알 수 없는 응답');
  const p = players.find((x: any) => x?.steamid === steamId);
  if (p === undefined) return null;
  const nickname = typeof p.personaname === 'string' ? cutText(p.personaname, NICKNAME_MAX) : '';
  if (nickname === '') throw steamError('알 수 없는 응답');
  // 사진: 화면이 그대로 <img>에 넣으므로 https:// 주소만 쓴다. 잘린 주소는 열리지 않아서 500자를 넘으면 자르지 않고 빈 글자로 둔다
  const a = p.avatarfull;
  const avatarUrl = typeof a === 'string' && a.startsWith('https://') && a.length <= 500 ? a : '';
  return { nickname, avatarUrl };
}

/**
 * Steam이 주는 보유 게임 하나다. 플레이 시간은 분이다. rtime_last_played(마지막으로 한 시각)는 Steam이
 * STEAM_API_KEY를 발급받은 계정에만 줘서, 다른 계정은 프로필이 공개여도 NULL로 저장된다.
 */
export type OwnedGame = { appid: number; name?: string; playtime_forever?: number; playtime_2weeks?: number; rtime_last_played?: number };

// 보유 게임 목록을 받는다. 비공개 프로필이거나 없는 SteamID라서 목록을 주지 않으면 null이고, 게임이 0개면 빈 목록이다.
// 둘을 가려야 비공개일 때 있던 기록을 지우지 않을 수 있다
export async function getOwnedGames(steamId: string): Promise<OwnedGame[] | null> {
  const r = (await steamGet('IPlayerService/GetOwnedGames/v1/', {
    steamid: steamId, include_appinfo: '1', include_played_free_games: '1', format: 'json',
  }))?.response;
  let games: unknown[];
  if (Array.isArray(r?.games)) games = r.games;
  else if (r?.game_count === 0) games = []; // 공개 프로필인데 게임이 0개다
  else return null;

  // 같은 게임이 두 번 오거나 Steam 앱 번호가 이상한 줄은 뺀다
  const seen = new Set<number>();
  return (games as OwnedGame[]).filter((g) => {
    if (!Number.isInteger(g?.appid) || g.appid <= 0 || seen.has(g.appid)) return false;
    seen.add(g.appid);
    return true;
  });
}

// 위시리스트 게임의 Steam 앱 번호 목록을 받는다. Steam이 목록을 주지 않으면 빈 목록이다. 겹치거나 이상한 번호는 뺀다
export async function getWishlist(steamId: string): Promise<number[]> {
  const items = (await steamGet('IWishlistService/GetWishlist/v1/', { steamid: steamId }))?.response?.items;
  if (!Array.isArray(items)) return [];
  return [...new Set(items.map((i: any) => i?.appid).filter((a: unknown) => Number.isInteger(a) && (a as number) > 0))] as number[];
}

// ---- Steam 상점 GetItems (IStoreBrowseService/GetItems, 키가 필요 없다)
// 상점 appdetails는 한 번에 게임 하나만 물을 수 있어 할인 수천 개를 채우기에 너무 느려서, 여러 개를 한 번에 묻는 GetItems를 쓴다

// 한 번에 묶어 묻는 게임 수다. 하나씩 물으면 0.4초 간격 때문에 게임이 많을 때 오래 걸린다
const STORE_BATCH = 200;

// GetItems가 게임 하나에 준 답이다. item은 상점이 준 그 게임의 항목이고, why는 묻다가 실패했거나 답에 빠진 까닭이다
type StoreAnswer = { item: any } | { why: string };

// GetItems로 게임 한 묶음을 묻고, 물은 게임마다 답을 Map에 담아 돌려준다. context는 언어와 나라, dataRequest는 받을 칸이다.
// 실패해도 오류를 던지지 않고 why로 담는다. 서버 창에도 찍지 않고, 어떻게 알릴지는 부르는 쪽이 정한다
async function callGetItems(ids: number[], context: object, dataRequest: object): Promise<Map<number, StoreAnswer>> {
  await waitTurn();
  const input = { ids: ids.map((appid) => ({ appid })), context, data_request: dataRequest };
  const url = `${steamBase()}/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`;
  const answers = new Map<number, StoreAnswer>();
  // 묶음 전체가 실패했다. 묶음의 게임 모두에 같은 까닭을 담는다
  const failAll = (why: string) => {
    for (const id of ids) answers.set(id, { why });
    return answers;
  };

  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    return failAll('응답 없음');
  }
  // 묻는 내용을 주소에 붙여 보내서, 게임이 많으면 주소가 너무 길어 400이나 414로 거절될 수 있다. 그때는 반으로 나눠 다시 묻는다
  if ((res.status === 400 || res.status === 414) && ids.length > 1) {
    const half = Math.ceil(ids.length / 2);
    const first = await callGetItems(ids.slice(0, half), context, dataRequest);
    const second = await callGetItems(ids.slice(half), context, dataRequest);
    return new Map([...first, ...second]);
  }
  if (res.status !== 200) return failAll(`응답 ${res.status}`);
  let body: any;
  try {
    body = await res.json();
  } catch {
    return failAll('알 수 없는 응답');
  }
  const items = body?.response?.store_items;
  if (!Array.isArray(items)) return failAll('store_items 없음');

  for (const it of items) {
    // appid 칸이 없는 답도 있어서 그때는 id 칸을 쓴다. 묻지 않은 게임이 섞여 오면 버린다
    const appid = Number.isInteger(it?.appid) && it.appid > 0 ? it.appid : it?.id;
    if (ids.includes(appid)) answers.set(appid, { item: it });
  }
  // 물었는데 답에 없는 게임은 상점에 없다고 단정하지 않고 실패로 둔다. 다음에 다시 묻는다
  for (const id of ids) if (!answers.has(id)) answers.set(id, { why: '답에 그 게임이 없음' });
  return answers;
}

/** 상점에서 받은 게임 하나다. name은 영어 이름, score는 리뷰 긍정 비율(%), count는 리뷰 수다. 모르면 null이다. */
export type StoreItem = { name: string | null; score: number | null; count: number | null };

/**
 * 위시리스트 게임의 영어 이름과 평가를 200개씩 묶어 받는다. 위시리스트 목록에는 게임 이름이 없어서 따로 묻는다.
 * 찾은 게임만 결과에 담고, 빠진 게임은 user.ts가 "Steam App 123456"이라는 이름과 평가 없음으로 넣는다.
 */
export async function getStoreItems(appids: number[]): Promise<Map<number, StoreItem>> {
  const found = new Map<number, StoreItem>();
  const context = { language: 'english', country_code: 'KR', steam_realm: 1 };
  for (let i = 0; i < appids.length; i += STORE_BATCH) {
    const answers = await callGetItems(appids.slice(i, i + STORE_BATCH), context, { include_reviews: true });
    for (const [appid, answer] of answers) {
      // success가 1이 아니면 상점에 없는 게임이다. 실제로는 42나 15가 온다
      if ('item' in answer && answer.item?.success === 1) found.set(appid, readStoreItem(answer.item));
    }
  }
  return found;
}

// 상점 항목에서 이름과 평가를 고른다. 비율이 0~100이고 리뷰 수가 DB 칸에 들어가는 크기일 때만 넣고, 아니면 둘 다 비운다
function readStoreItem(it: any): StoreItem {
  const name = typeof it.name === 'string' && it.name.trim() !== '' ? it.name.trim() : null;
  const s = it.reviews?.summary_filtered;
  const score = Number.isFinite(s?.percent_positive) ? Math.round(s.percent_positive) : null;
  const count = Number.isFinite(s?.review_count) ? Math.round(s.review_count) : null;
  const ok = score !== null && count !== null && score >= 0 && score <= 100 && count >= 0 && count <= MAX_UINT;
  return { name, score: ok ? score : null, count: ok ? count : null };
}

/**
 * 한국 상점에서 받은 게임 하나의 결과다. found는 받음, notInStore는 한국 상점에 없음, failed는 묻다가 실패함이다.
 * found의 세 값은 null이면 "모름"이라 저장하는 쪽이 있던 값을 둔다. 소개는 HTML 표기로 바꾸지 않고 글자 그대로 둔다.
 * supportsKr은 언어 목록에 한국어가 지원으로 있으면 1, 없으면 0, 언어 목록이 아예 오지 않으면 null이다.
 */
export type KrStoreInfo =
  | { kind: 'found'; titleKr: string | null; description: string | null; supportsKr: 0 | 1 | null }
  | { kind: 'notInStore' }
  | { kind: 'failed'; why: string };

// Steam의 언어 번호에서 한국어는 4다. 2026-11-23에 Dota 2와 ELDEN RING의 실제 답으로 확인했다
const KOREAN = 4;
// 소개는 이만큼(글자 수)까지 자른다. DB 칸(TEXT)은 65,535바이트이고 한 글자가 많으면 4바이트라 16,383자까지 들어간다
const DESC_MAX = 16000;

/**
 * 여러 게임의 한국 상점 정보를 한국어로 200개씩 묶어 받는다. 물은 게임은 모두 결과에 들어가고, 같은 번호는 한 번만 묻는다.
 * 게임 정보 받기(itad.ts)와 할인 갱신(jobs.ts)이 쓴다.
 */
export async function getKoreanStoreInfo(appids: number[]): Promise<Map<number, KrStoreInfo>> {
  const result = new Map<number, KrStoreInfo>();
  const unique = [...new Set(appids)];
  const context = { language: 'koreana', country_code: 'KR', steam_realm: 1 };
  const dataRequest = { include_basic_info: true, include_supported_languages: true };
  for (let i = 0; i < unique.length; i += STORE_BATCH) {
    const answers = await callGetItems(unique.slice(i, i + STORE_BATCH), context, dataRequest);
    for (const [appid, answer] of answers) {
      if (!('item' in answer)) result.set(appid, { kind: 'failed', why: answer.why });
      else if (answer.item?.success === 1) result.set(appid, readKrItem(answer.item));
      else result.set(appid, { kind: 'notInStore' });
    }
  }
  return result;
}

// 상점에 있는 게임 하나의 답에서 세 값을 고른다. 이름은 255자, 소개는 공백을 한 칸으로 줄여 DESC_MAX자까지 자른다
function readKrItem(it: any): KrStoreInfo {
  const name = typeof it.name === 'string' ? it.name.trim() : '';
  const sd = it.basic_info?.short_description;
  const desc = typeof sd === 'string' ? sd.replace(/\s+/g, ' ').trim() : '';
  const langs = it.supported_languages;
  const korean = Array.isArray(langs) ? langs.find((l: any) => l?.elanguage === KOREAN) : undefined;
  return {
    kind: 'found',
    titleKr: name === '' ? null : cutText(name, 255),
    description: desc === '' ? null : cutText(desc, DESC_MAX),
    supportsKr: !Array.isArray(langs) ? null : korean?.supported === true ? 1 : 0,
  };
}
