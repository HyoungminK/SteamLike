/**
 * 화면에서 입장 버튼을 누르거나 새로고침을 부르면 enter.ts와 steamSync.ts가 이 파일을 통해 Steam에 묻는다.
 *
 * 하는 일
 * 1. 입력한 글자가 17자리 SteamID인지, 프로필 주소인지, 프로필 이름인지 알아본다.
 * 2. 프로필 이름이면 Steam에 물어 17자리 SteamID로 바꾼다.
 * 3. 그 사용자의 닉네임과 프로필 사진 주소, 보유 게임 목록과 위시리스트를 받는다.
 *    프로필 사진은 없어도 되는 값이라, 쓸 수 없는 값이 와도 오류를 내지 않고 빈 글자('')로 둔다.
 *    사진 주소는 steam_user.profile_url(프로필 사진 주소 칸)에 저장된다.
 * 4. 처음 보는 위시리스트 게임의 이름과 평가를 Steam 상점에서 받는다.
 * 5. 이름 찾기, 닉네임, 보유 게임, 위시리스트 요청이 실패하면 502 STEAM_ERROR로 알린다.
 * 6. 한국 Steam 상점에서 게임의 한국어 이름, 짧은 소개, 한글 지원 여부를 받는다.
 *    게임 정보 받기(itad.ts)와 할인 갱신의 빈 줄 채우기(dealRefresh.ts)가 쓴다.
 */
import 'dotenv/config';
import { ApiError } from './errors';
import { reportService } from './serverLog';
import { MAX_UINT } from './shapes';
import { spacer } from './throttle';

// Steam 주소와 키는 환경 변수에서만 읽는다. 키를 코드에 적어 저장소에 올리지 않기 위해서다.
// STEAM_API_BASE를 비우면 진짜 Steam에 묻는다. db/mock-api.mjs로 시험할 때만 http://localhost:8787로 바꾼다.
// 주소 끝의 빗금(/\/$/)은 지워서, 뒤에 경로를 붙일 때 빗금이 두 번 겹치지 않게 한다
const steamBase = () => (process.env.STEAM_API_BASE || 'https://api.steampowered.com').replace(/\/$/, '');
const steamKey = () => (process.env.STEAM_API_KEY ?? '').trim();

/**
 * 서버에 Steam API 키가 있는지 알려 준다. 없으면 Steam에 묻는 일을 모두 건너뛴다.
 * docs/api.md ① 입장하기와 ①-1 새로고침에 정한 규칙이다.
 * 키 없이도 더미 DB로 연습할 수 있게 하려는 것이다.
 */
export const hasSteamKey = () => steamKey() !== '';

// Steam 요청 사이에 0.4초(400밀리초)를 둔다. db/collect.mjs는 따로 1초를 둔다(STEAM_GAP_MS).
// 짧은 시간에 요청을 몰아 보내면 Steam이 429로 막을 수 있어서 간격을 둔다.
// 429는 "요청이 너무 많다"는 HTTP 상태 코드다
const GAP_MS = 400;
// 한 번만 시도하고 10초 안에 답이 없으면 실패로 본다. 입장이나 새로고침이 너무 오래 멈춰 있지 않게 하려는 것이다
const TIMEOUT_MS = 10000;

// Steam 쪽 문제를 화면에 알릴 오류다.
// 502는 "이 서버가 다른 서비스에서 제대로 된 답을 받지 못했다"는 상태 코드다
const steamError = (why: string) =>
  new ApiError(502, 'STEAM_ERROR', `Steam 연결에 실패했습니다 (${why}). 잠시 후 다시 시도해 주세요.`);

/**
 * Steam 쪽 문제로 난 502 STEAM_ERROR인지 본다.
 * 오류, 10초 시간 초과, 키가 틀림(401, 403), 이상한 응답이 모두 여기에 든다.
 * ① 입장하기는 이미 있는 사용자의 불러오기가 이 오류로 실패하면 DB에 있는 값으로 입장시킨다.
 */
export const isSteamError = (e: unknown): e is ApiError => e instanceof ApiError && e.code === 'STEAM_ERROR';

// 요청 간격을 지킨다. 줄 세우는 방법은 throttle.ts에 있다.
// 두 사람이 동시에 입장해도 Steam에는 0.4초씩 떨어져 도착한다
const waitTurn = spacer(GAP_MS);

// Steam Web API에 GET 요청을 하나 보내고 JSON 답을 돌려준다.
// 다음 경우는 모두 502 STEAM_ERROR로 알린다.
// - Steam이 10초 안에 대답하지 않았다
// - 401이나 403을 받았다. Steam API 키가 틀렸다는 뜻이다
// - 그 밖에 200(성공)이 아닌 답을 받았다. 예를 들어 429나 Steam 서버 오류다
// - 답이 JSON이 아니다
async function steamGet(path: string, params: Record<string, string>): Promise<any> {
  await waitTurn();
  const url = `${steamBase()}/${path}?${new URLSearchParams({ key: steamKey(), ...params })}`;
  let res: Response;
  // 연결이 끊기거나 10초가 지나면 fetch가 오류를 낸다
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

// ---- 입력 알아보기 (docs/api.md ① 입장하기의 "보낼 것")
/**
 * 입력을 알아본 결과 세 가지다.
 * - id: 17자리 SteamID를 알아냈다
 * - vanity: 프로필 이름이라 Steam에 물어야 한다
 * - unknown: 알아볼 수 없는 입력이다
 */
export type SteamInput = { kind: 'id'; steamId: string } | { kind: 'vanity'; name: string } | { kind: 'unknown' };

// VANITY는 Steam 프로필 이름에 쓸 수 있는 글자(영문, 숫자, _, -)로만 된 1자에서 32자를 찾는다
const VANITY = /^[A-Za-z0-9_-]{1,32}$/;
// PROFILE_URL은 steamcommunity.com/profiles/ 뒤에 17자리 숫자가 오는 주소를 찾는다.
// VANITY_URL은 steamcommunity.com/id/ 뒤에 프로필 이름이 오는 주소를 찾는다.
// 둘 다 앞의 http, https, www는 있어도 없어도 되고, 주소 뒤에 붙은 빗금, 물음표, # 이하는 무시한다
const PROFILE_URL = /^(?:https?:\/\/)?(?:www\.)?steamcommunity\.com\/profiles\/(\d{17})(?:[/?#].*)?$/i;
const VANITY_URL = /^(?:https?:\/\/)?(?:www\.)?steamcommunity\.com\/id\/([A-Za-z0-9_-]{1,32})(?:[/?#].*)?$/i;

/**
 * 화면에 입력한 글자를 알아본다. 다음 순서로 맞춰 본다.
 * 1. 17자리 숫자면 그대로 SteamID다.
 * 2. steamcommunity.com/profiles/ 뒤에 17자리가 붙은 주소면 그 17자리가 SteamID다.
 * 3. steamcommunity.com/id/ 뒤에 이름이 붙은 주소면 그 이름을 Steam에 물어야 한다.
 * 4. 영문, 숫자, _, -로만 된 32자 이하 글자는 프로필 이름으로 본다.
 * 5. 그 밖에는 알아볼 수 없는 입력이다.
 */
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

/**
 * 프로필 이름을 17자리 SteamID로 바꾼다. Steam이 그런 이름이 없다고 하면 null이다.
 * Steam은 찾으면 success 1, 못 찾으면 success 42를 준다. 그 밖의 답은 이상한 응답으로 보고 502를 낸다.
 */
export async function resolveVanity(name: string): Promise<string | null> {
  const r = (await steamGet('ISteamUser/ResolveVanityURL/v1/', { vanityurl: name }))?.response;
  if (r?.success === 1 && /^\d{17}$/.test(r.steamid)) return r.steamid;
  if (r?.success === 42) return null;
  throw steamError('알 수 없는 응답');
}

/**
 * Steam 프로필에서 받는 값이다.
 * - nickname: Steam 닉네임이다. Steam 응답의 personaname 칸이다. steam_user.nickname에 넣는다. 꼭 있어야 하는 값이다
 * - avatarUrl: Steam 프로필 사진 주소다. Steam 응답의 avatarfull 칸이다(가장 큰 크기).
 *   steam_user.profile_url(프로필 사진 주소 칸)에 넣는다. 화면 위쪽 동그라미에 보인다.
 *   사진은 없어도 되는 값이라, 쓸 수 없는 값이면 오류를 내지 않고 빈 글자('')로 둔다.
 *   profile_url 칸은 비울 수 없어서(NOT NULL) null 대신 빈 글자를 쓴다
 * - avatarProblem: 사진을 쓸 수 없을 때 그 까닭이다. 쓸 수 있으면 null이다. 서버 창의 경고 한 줄에만 쓴다
 * Steam 프로필 페이지 주소(profileurl)는 받지 않는다. 화면에 주는 profileUrl은 users.ts가 SteamID로 만든다.
 */
export type SteamProfile = { nickname: string; avatarUrl: string; avatarProblem: string | null };

// 사진 주소의 최대 길이다. 사진 주소를 넣는 profile_url 칸이 500자까지라서 같은 500자로 맞춘다.
// 이보다 길면 이상한 값으로 보고 쓰지 않는다. 주소는 잘리면 열리지 않으므로 자르지 않는다
const AVATAR_URL_MAX = 500;

// Steam이 준 avatarfull 값을 검사한다. 오류를 내지 않고, 쓸 수 없으면 빈 글자('')와 까닭을 돌려준다.
// 화면이 이 주소를 그대로 <img>에 넣으므로, 암호화된 https 주소만 쓴다. http 주소나 다른 모양의 글자는 쓰지 않는다
function readAvatar(value: unknown): { url: string; problem: string | null } {
  const unusable = (problem: string) => ({ url: '', problem });
  if (typeof value !== 'string' || value.trim() === '') return unusable('avatarfull이 비어 있음');
  if (value.length > AVATAR_URL_MAX) return unusable(`사진 주소가 ${AVATAR_URL_MAX}자를 넘음`);
  let parsed: URL;
  // new URL은 주소 모양이 아니면 오류를 낸다
  try {
    parsed = new URL(value);
  } catch {
    return unusable('사진 주소 모양이 아님');
  }
  if (parsed.protocol !== 'https:') return unusable('https 주소가 아님');
  return { url: value, problem: null };
}

// DB의 닉네임 칸은 64자까지다. Steam 닉네임은 32자까지라서 실제로 넘칠 일은 없지만, 넘치면 자른다
const NICKNAME_MAX = 64;

/**
 * 닉네임과 프로필 사진 주소를 받는다. Steam의 GetPlayerSummaries다.
 * 게임 세부 정보가 비공개인 프로필도 이 둘은 준다.
 * Steam이 그 SteamID의 사용자를 주지 않으면 null이다. Steam에 없는 SteamID일 때 그렇다.
 * 사용자는 줬는데 닉네임이 비었으면 이상한 응답으로 보고 502를 낸다. 꼭 있어야 하는 값은 닉네임 하나다.
 * 사진은 이상해도 오류를 내지 않고 avatarUrl을 빈 글자로 둔다(readAvatar). 사진이 없어도 사용자는 만든다.
 */
export async function getPlayerSummary(steamId: string): Promise<SteamProfile | null> {
  // 이 API는 SteamID 여러 개를 쉼표로 이어 한 번에 물을 수 있어서, 답이 players라는 목록으로 온다
  const players = (await steamGet('ISteamUser/GetPlayerSummaries/v2/', { steamids: steamId }))?.response?.players;
  if (!Array.isArray(players)) throw steamError('알 수 없는 응답');
  const p = players.find((x: any) => x?.steamid === steamId);
  if (p === undefined) return null;
  // [...글자]로 글자 단위로 나눠 자르므로 한글이나 이모지가 중간에 깨지지 않는다
  const nickname = typeof p.personaname === 'string' ? [...p.personaname].slice(0, NICKNAME_MAX).join('') : '';
  if (nickname === '') throw steamError('알 수 없는 응답');
  const avatar = readAvatar(p.avatarfull);
  return { nickname, avatarUrl: avatar.url, avatarProblem: avatar.problem };
}

/**
 * Steam이 주는 보유 게임 하나다. Steam이 빼고 주는 칸도 있다.
 * - appid: Steam 앱 번호다
 * - name: 게임 이름이다
 * - playtime_forever: 지금까지 플레이한 시간(분)이다
 * - playtime_2weeks: 최근 2주 동안의 플레이 시간(분)이다
 * - rtime_last_played: 마지막으로 한 시각. 1970년 1월 1일부터 센 초다.
 *   Steam은 이 칸을 .env의 STEAM_API_KEY를 발급받은 계정에만 준다. 프로필이 공개여도
 *   키 주인이 아닌 계정은 이 값이 오지 않아서 NULL로 저장된다. playtime_forever와 playtime_2weeks는 그대로 온다
 */
export type OwnedGame = { appid: number; name?: string; playtime_forever?: number; playtime_2weeks?: number; rtime_last_played?: number };

/**
 * 보유 게임 목록을 받는다.
 * 프로필이 비공개이거나 없는 SteamID라서 게임 목록을 주지 않으면 null을 돌려준다.
 * 공개 프로필인데 게임이 0개면 빈 목록이다. 둘을 가려야 비공개일 때 있던 기록을 지우지 않을 수 있다.
 */
export async function getOwnedGames(steamId: string): Promise<OwnedGame[] | null> {
  const r = (await steamGet('IPlayerService/GetOwnedGames/v1/', {
    steamid: steamId, include_appinfo: '1', include_played_free_games: '1', format: 'json',
  }))?.response;
  let games: unknown[];
  if (Array.isArray(r?.games)) games = r.games;
  else if (r?.game_count === 0) games = []; // 공개 프로필인데 게임이 0개다
  else return null;

  // 같은 게임이 두 번 오거나 Steam 앱 번호가 이상한 줄은 뺀다. Set은 같은 값을 한 번만 담는 상자다
  const seen = new Set<number>();
  return (games as OwnedGame[]).filter((g) => {
    if (!Number.isInteger(g?.appid) || g.appid <= 0 || seen.has(g.appid)) return false;
    seen.add(g.appid);
    return true;
  });
}

// ---- Steam 상점에서 위시리스트 게임의 이름과 평가 받기 (IStoreBrowseService/GetItems, 키가 필요 없다)
// 위시리스트 목록에는 게임 이름이 없어서 상점에 따로 물어야 한다
/** 상점에서 받은 게임 하나다. name은 이름, score는 리뷰 긍정 비율(%), count는 리뷰 수다. 모르면 null이다. */
export type StoreItem = { name: string | null; score: number | null; count: number | null };

// 한 번에 묶어 묻는 게임 수다. 하나씩 물으면 0.4초 간격 때문에 게임이 많을 때 오래 걸린다
const STORE_BATCH = 200;
// 영어 이름과 한국 상점 기준으로 받는다
const STORE_CONTEXT = { language: 'english', country_code: 'KR', steam_realm: 1 };

/**
 * 여러 게임의 이름과 평가를 200개씩 묶어 받는다. 결과는 Steam 앱 번호마다 받은 정보를 담은 Map이다.
 * 찾은 게임만 담는다. 상점에 없는 게임이나 실패한 묶음의 게임은 빠진다.
 * 부르는 쪽은 빠진 게임을 "Steam App 123456"이라는 이름과 평가 없음으로 넣는다.
 * 이름을 못 받았다고 불러오기를 막을 수는 없으므로 여기서는 오류를 내지 않는다.
 */
export async function getStoreItems(appids: number[]): Promise<Map<number, StoreItem>> {
  const found = new Map<number, StoreItem>();
  for (let i = 0; i < appids.length; i += STORE_BATCH) {
    await fetchStoreBatch(appids.slice(i, i + STORE_BATCH), found);
  }
  return found;
}

// 한 묶음을 묻고, 찾은 게임을 found에 담는다. 실패하면 서버 창에 남기고 그 묶음은 건너뛴다
async function fetchStoreBatch(ids: number[], found: Map<number, StoreItem>): Promise<void> {
  await waitTurn();
  const input = { ids: ids.map((appid) => ({ appid })), context: STORE_CONTEXT, data_request: { include_reviews: true } };
  const url = `${steamBase()}/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`;
  // 실패를 서버 창에 한 줄 남긴다. 너무 자주 물음(429)이나 대답 없음이면 해결 방법을 블록으로 먼저 찍는다.
  // 이 주소는 키를 쓰지 않으므로 401이나 403을 키 탓으로 알리지 않는다(reportService의 마지막 값 false)
  const fail = (why: string) => {
    reportService('Steam', why, 'Steam 상점 GetItems (위시리스트 게임의 이름과 평가)', false);
    console.warn(`Steam 상점 GetItems 실패 (${why}): 게임 ${ids.length}개를 이름·평가 없이 넣음`);
  };

  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    return fail('응답 없음');
  }
  // 묻는 내용을 주소에 붙여 보내는 방식이라, 게임이 많으면 주소가 너무 길어 400이나 414로 거절될 수 있다.
  // 414는 주소가 너무 길다는 상태 코드다. 그때는 묶음을 반으로 나눠 다시 묻는다.
  // 게임이 하나뿐인데도 거절되면 더 나눌 수 없으므로 실패로 본다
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
    if (it?.success !== 1) continue; // success가 1이 아니면 상점에 없는 게임이다. 실제로는 42나 15가 온다
    // 게임의 Steam 앱 번호다. appid 칸이 없는 답도 있어서 그때는 id 칸을 쓴다
    const appid = Number.isInteger(it.appid) && it.appid > 0 ? it.appid : it.id;
    if (!asked.has(appid)) continue; // 묻지 않은 게임이 섞여 오면 버린다
    const name = typeof it.name === 'string' && it.name.trim() !== '' ? it.name.trim() : null;
    // 평가다. 리뷰가 하나도 없는 게임은 두 칸이 아예 없을 수 있다.
    // 비율이 0에서 100 사이이고 리뷰 수가 DB 칸(INT UNSIGNED)에 들어가는 크기일 때만 넣는다.
    // 하나라도 이상하면 둘 다 비운다
    const s = it.reviews?.summary_filtered;
    const score = Number.isFinite(s?.percent_positive) ? Math.round(s.percent_positive) : null;
    const count = Number.isFinite(s?.review_count) ? Math.round(s.review_count) : null;
    const ok = score !== null && count !== null && score >= 0 && score <= 100 && count >= 0 && count <= MAX_UINT;
    found.set(appid, { name, score: ok ? score : null, count: ok ? count : null });
  }
}

// ---- 한국 Steam 상점에서 한국어 이름, 짧은 소개, 한글 지원 받기 (IStoreBrowseService/GetItems, 키가 필요 없다)
// 위 getStoreItems(위시리스트용 영어 이름과 평가)와 주소는 같지만, 묻는 말(한국어)과 받는 칸이 달라서 따로 둔다.
// 상점 appdetails는 같은 정보를 주지만 한 번에 게임 하나만 물을 수 있어서, 할인 수천 개를 채우기에 너무 느리다

/**
 * 한국 상점에서 받은 게임 하나의 결과다. 셋 중 하나다.
 * - found: 받았다. 세 값 중 null인 것은 "모름"이라, 저장하는 쪽은 그 칸의 있던 값을 그대로 둔다.
 *   - titleKr: 한국 상점의 이름이다. 앞뒤 공백만 떼고 255자(DB 칸 길이)까지 자른다
 *   - description: 짧은 소개다. 공백(줄바꿈 포함)을 한 칸으로 줄이고 앞뒤 공백을 뗀다.
 *     &amp; 같은 HTML 표기로 바꾸지 않고 글자 그대로 둔다. 상점에 소개가 없으면 null이다
 *   - supportsKr: 한글 지원이다. 언어 목록의 한국어 항목이 supported: true면 1, 아니면(항목이 없어도) 0이다.
 *     언어 목록이 아예 오지 않으면 알 수 없어서 null이다
 * - notInStore: 한국 상점에 없는 게임이다. 답의 success가 1이 아니다. 실제로는 42나 15가 온다
 * - failed: 그 게임이 든 묶음을 묻다가 실패했거나, 답에 그 게임이 빠져 있었다. why에 까닭이 있다
 */
export type KrStoreInfo =
  | { kind: 'found'; titleKr: string | null; description: string | null; supportsKr: 0 | 1 | null }
  | { kind: 'notInStore' }
  | { kind: 'failed'; why: string };

// 한국어 이름과 한국어 소개를 한국 상점 기준으로 받는다
const KR_CONTEXT = { language: 'koreana', country_code: 'KR', steam_realm: 1 };
// Steam의 언어 번호에서 한국어는 4다. 2026-11-23에 Dota 2(한국어 음성)와 ELDEN RING(한국어 자막)의 실제 답으로 확인했다
const KOREAN = 4;
// 소개는 이만큼(글자 수)까지 자른다. DB 칸(TEXT)은 65,535바이트이고 한 글자가 많으면 4바이트라서 16,383자까지 들어간다.
// 실제 소개는 300자 안팎이라 잘릴 일은 거의 없다
const DESC_MAX = 16000;
// [...s]처럼 글자 단위로 나눠 자르므로 한글이나 이모지가 중간에 깨지지 않는다.
// itad.ts의 truncate와 같은 일이지만, itad.ts가 이 파일을 가져다 쓰므로 거꾸로 가져오지 않고 여기 따로 둔다
const cut = (s: string, n: number) => [...s].slice(0, n).join('');

/**
 * 여러 게임의 한국 상점 정보를 200개씩 묶어 받는다. 결과는 Steam 앱 번호마다 found, notInStore, failed 중 하나다.
 * 물은 게임은 모두 결과에 들어간다. 같은 번호를 두 번 넣어도 한 번만 묻는다.
 * 요청은 이 파일의 다른 Steam 요청과 같은 0.4초 간격 줄에 선다. 실패해도 오류를 던지지 않고 failed로 담는다.
 * 서버 창에는 아무것도 찍지 않는다. 결과를 어떻게 알릴지는 부르는 쪽이 정한다
 */
export async function getKoreanStoreInfo(appids: number[]): Promise<Map<number, KrStoreInfo>> {
  const result = new Map<number, KrStoreInfo>();
  const unique = [...new Set(appids)];
  for (let i = 0; i < unique.length; i += STORE_BATCH) {
    await fetchKrBatch(unique.slice(i, i + STORE_BATCH), result);
  }
  return result;
}

// 한 묶음을 묻고 결과를 result에 담는다. 400이나 414면 getStoreItems처럼 반으로 나눠 다시 묻는다
async function fetchKrBatch(ids: number[], result: Map<number, KrStoreInfo>): Promise<void> {
  await waitTurn();
  const input = {
    ids: ids.map((appid) => ({ appid })),
    context: KR_CONTEXT,
    data_request: { include_basic_info: true, include_supported_languages: true },
  };
  const url = `${steamBase()}/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`;
  // 묶음 전체가 실패했다. 묶음의 게임을 모두 failed로 담는다
  const fail = (why: string) => {
    for (const id of ids) result.set(id, { kind: 'failed', why });
  };

  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    return fail('응답 없음');
  }
  // 주소가 너무 길어 거절되면 반으로 나눠 다시 묻는다. 까닭은 getStoreItems의 같은 자리에 있다
  if ((res.status === 400 || res.status === 414) && ids.length > 1) {
    const half = Math.ceil(ids.length / 2);
    await fetchKrBatch(ids.slice(0, half), result);
    await fetchKrBatch(ids.slice(half), result);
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
    // 게임의 Steam 앱 번호다. appid 칸이 없는 답도 있어서 그때는 id 칸을 쓴다. 묻지 않은 게임이 섞여 오면 버린다
    const appid = Number.isInteger(it?.appid) && it.appid > 0 ? it.appid : it?.id;
    if (!asked.has(appid)) continue;
    result.set(appid, it.success === 1 ? readKrItem(it) : { kind: 'notInStore' });
  }
  // 물었는데 답에 없는 게임은 상점에 없다고 단정하지 않고 실패로 둔다. 다음에 다시 묻는다
  for (const id of ids) if (!result.has(id)) result.set(id, { kind: 'failed', why: '답에 그 게임이 없음' });
}

// 상점에 있는 게임 하나의 답에서 세 값을 고른다. 규칙은 위 KrStoreInfo 설명에 있다.
// 정규식 /\s+/g는 빈칸, 줄바꿈, 탭 같은 공백이 하나 이상 이어진 곳을 모두 찾는다
function readKrItem(it: any): KrStoreInfo {
  const name = typeof it.name === 'string' ? it.name.trim() : '';
  const sd = it.basic_info?.short_description;
  const desc = typeof sd === 'string' ? sd.replace(/\s+/g, ' ').trim() : '';
  const langs = it.supported_languages;
  const korean = Array.isArray(langs) ? langs.find((l: any) => l?.elanguage === KOREAN) : undefined;
  return {
    kind: 'found',
    titleKr: name === '' ? null : cut(name, 255),
    description: desc === '' ? null : cut(desc, DESC_MAX),
    supportsKr: !Array.isArray(langs) ? null : korean?.supported === true ? 1 : 0,
  };
}

/**
 * 위시리스트에 담긴 게임의 Steam 앱 번호 목록을 받는다.
 * Steam이 목록을 주지 않으면 빈 목록으로 본다. db/collect.mjs와 같다.
 * 같은 게임이 두 번 오거나 Steam 앱 번호가 이상한 줄은 뺀다.
 */
export async function getWishlist(steamId: string): Promise<number[]> {
  const items = (await steamGet('IWishlistService/GetWishlist/v1/', { steamid: steamId }))?.response?.items;
  if (!Array.isArray(items)) return [];
  return [...new Set(items.map((i: any) => i?.appid).filter((a: unknown) => Number.isInteger(a) && (a as number) > 0))] as number[];
}
