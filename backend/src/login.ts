/**
 * 첫 화면에서 "Steam으로 로그인" 버튼을 누르면 브라우저가 이 파일의 주소로 온다.
 *
 * 하는 일
 * 1. GET /auth/steam: 브라우저를 Steam 로그인 화면으로 보낸다.
 * 2. GET /auth/steam/return: Steam에서 로그인을 마치고 돌아온 브라우저의 값을 여섯 가지로 확인해 17자리 SteamID를 얻는다.
 * 3. 결과가 무엇이든 브라우저를 화면으로 돌려보낸다. 성공은 ?steamId=, 취소는 ?steamLogin=cancel, 실패는 ?steamLogin=fail을 붙인다.
 * 4. 실패하면 서버 창에 까닭을 한 줄 남긴다. SteamID와 Steam이 보낸 값은 적지 않는다.
 *
 * 본인 인증은 아니고, 입장에 쓸 17자리 SteamID를 Steam에서 받아 오는 기능이다. 화면의 입장 방법은 이것 하나다.
 * DB를 읽거나 쓰지 않는다. 화면은 받은 SteamID로 입장하기(POST /enter)를 부른다.
 * Steam 로그인은 OpenID 2.0이라는 약속을 따른다. Steam이 브라우저를 돌려보내며 주소 뒤에 openid.로 시작하는 값들을 붙여 준다.
 */
import { Router } from 'express';

// Steam의 OpenID 로그인 주소다. 브라우저를 보낼 때와, 돌아온 값이 진짜인지 Steam에 물을 때 같은 주소를 쓴다
const STEAM_LOGIN = 'https://steamcommunity.com/openid/login';
// OpenID 2.0이라는 뜻의 정해진 값이다
const OPENID_NS = 'http://specs.openid.net/auth/2.0';
// "어느 계정인지는 Steam 로그인 화면에서 사용자가 고른다"는 뜻의 정해진 값이다
const IDENTIFIER_SELECT = 'http://specs.openid.net/auth/2.0/identifier_select';
// Steam 계정 주소의 모양이다. 끝의 숫자 17개(\d{17})가 SteamID이고, 괄호로 묶어서 맞춰 본 뒤 따로 꺼낼 수 있다
const CLAIMED_ID = /^https?:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/;
// Steam이 서명해야 하는 값들이다. Steam은 보증하는 값의 이름을 openid.signed에 쉼표로 이어 적어 준다
const MUST_BE_SIGNED = ['op_endpoint', 'claimed_id', 'identity', 'return_to', 'response_nonce', 'assoc_handle'];
// Steam에 확인을 물을 때 기다리는 시간이다. 10초(10,000밀리초)가 지나면 실패로 본다
const CHECK_TIMEOUT_MS = 10_000;
// .env에 주소를 적지 않았을 때 쓰는 기본 주소다. 이 서버는 3000번, 프론트 개발 서버는 5173번에서 돈다
const DEFAULT_BACKEND_URL = 'http://localhost:3000';
const DEFAULT_FRONTEND_URL = 'http://localhost:5173';

// 확인한 결과다. 맞으면 SteamID를, 틀리면 까닭(why)과 사용자가 취소했는지(cancel)를 담는다.
// type은 값의 모양에 이름을 붙인다. A | B는 "A 모양이거나 B 모양"이라는 뜻이다
type CheckResult = { ok: true; steamId: string } | { ok: false; cancel: boolean; why: string };

// .env의 주소 설정 하나를 읽는다. 값이 있으면 그 값, 없으면 기본 주소를 쓰고, 끝의 빗금(/)은 지운다
function readUrl(name: string, fallback: string): string {
  let url = (process.env[name] || '').trim();
  if (url === '') url = fallback;
  return url.replace(/\/+$/, '');
}

// 확인에 실패한 결과를 만든다. 사용자가 취소한 것이 아닌 실패다
function fail(why: string): CheckResult {
  return { ok: false, cancel: false, why };
}

/** Steam으로 로그인 주소를 맡는 묶음이다. Router는 주소별 담당을 모아 두는 묶음이고, index.ts가 서버에 붙인다. */
export const loginRouter = Router();

// 브라우저를 Steam 로그인 화면으로 보낸다. 화면은 fetch가 아니라 브라우저 자체를 이 주소로 보낸다.
// 302는 "이 주소로 가 보라"는 상태 코드다. 브라우저는 응답에 적힌 주소로 바로 옮겨 간다
loginRouter.get('/auth/steam', (_req, res) => {
  // 꺼내기 · 검사: 받을 것이 없다
  // 찾기: 로그인을 마치면 돌아올 주소를 붙여 Steam 로그인 주소를 만든다.
  // URLSearchParams는 주소 뒤의 "?이름=값&이름=값" 부분을 만들고 읽는 도구다. : 나 / 같은 글자도 알맞게 바꿔 준다
  const backend = readUrl('BACKEND_URL', DEFAULT_BACKEND_URL);
  const query = new URLSearchParams({
    'openid.ns': OPENID_NS,
    'openid.mode': 'checkid_setup', // 로그인 화면을 보여 달라는 뜻이다
    'openid.return_to': `${backend}/auth/steam/return`, // 로그인을 마치면 브라우저가 돌아올 주소다
    'openid.realm': backend, // Steam 화면에 "이 사이트에 로그인합니다"로 보이는 주소다
    'openid.identity': IDENTIFIER_SELECT,
    'openid.claimed_id': IDENTIFIER_SELECT,
  });
  // 보내기
  res.redirect(302, `${STEAM_LOGIN}?${query}`);
});

// Steam에서 로그인을 마친(또는 취소한) 브라우저가 돌아오는 주소다. 결과가 무엇이든 화면으로 302를 보낸다.
// 사람이 보는 브라우저가 직접 여는 주소라서, 오류를 JSON 글자로 보여 주지 않으려는 것이다
loginRouter.get('/auth/steam/return', async (req, res) => {
  // 꺼내기 · 검사: 돌아온 주소의 openid 값을 꺼내 여섯 가지로 확인한다. 예상하지 못한 오류가 나도 실패로 돌려보낸다.
  // 찾기: 여섯째 확인에서 Steam에 서명이 진짜인지 묻는다(checkSteamReturn). 이 주소는 DB를 보지 않는다.
  // ?.는 왼쪽이 비어 있으면(null, undefined) 오류를 내지 않고 undefined를 준다는 뜻이다
  let result: CheckResult;
  try {
    result = await checkSteamReturn(req.originalUrl, readUrl('BACKEND_URL', DEFAULT_BACKEND_URL));
  } catch (e) {
    result = fail(`예상하지 못한 오류 (${(e as Error)?.name ?? '알 수 없음'})`);
  }

  // 보내기: 성공은 서버 창에 적지 않고 SteamID를 주소 뒤에 붙여 화면에 넘긴다
  const front = readUrl('FRONTEND_URL', DEFAULT_FRONTEND_URL);
  if (result.ok) {
    res.redirect(302, `${front}/?steamId=${result.steamId}`);
    return;
  }
  console.warn(`Steam 로그인 확인 실패: ${result.why}`);
  res.redirect(302, `${front}/?steamLogin=${result.cancel ? 'cancel' : 'fail'}`);
});

// Steam에서 돌아온 주소의 값을 여섯 가지로 확인한다. 하나라도 틀리면 그 까닭을 돌려주고, 앞에서 틀리면 Steam에 묻지 않는다.
// originalUrl은 브라우저가 연 주소의 경로와 ? 뒤 부분이고, backend는 이 서버의 주소다
async function checkSteamReturn(originalUrl: string, backend: string): Promise<CheckResult> {
  // ? 뒤 부분을 직접 떼어 읽는다. Express가 미리 읽어 둔 req.query는 같은 이름이 두 번 오면 목록으로 바꿔서 가려내기 어렵다
  const at = originalUrl.indexOf('?');
  const query = new URLSearchParams(at < 0 ? '' : originalUrl.slice(at + 1));

  // 같은 이름이 두 번 오면 어느 값을 믿을지 알 수 없다. Steam은 그렇게 보내지 않으므로 누가 꾸민 주소로 보고 실패로 한다.
  // 이름들을 Set에 담았을 때 개수가 줄면 겹친 이름이 있다는 뜻이다
  const names = [...query.keys()];
  if (new Set(names).size !== names.length) return fail('같은 이름의 값이 두 번 옴');

  // 사용자가 Steam 화면에서 취소하면 openid.mode가 cancel로 온다. 화면에 다른 안내를 보여 주려고 따로 가린다
  if (query.get('openid.mode') === 'cancel') {
    return { ok: false, cancel: true, why: 'Steam 화면에서 로그인을 취소함 (openid.mode가 cancel)' };
  }

  // 1~5번: 주소에 붙은 값의 모양을 본다
  const checked = checkFields(query, backend);
  if (!checked.ok) return checked;

  // 6번: Steam에 직접 물어 서명이 진짜인지 확인한다
  const why = await verifyWithSteam(query);
  if (why !== null) return fail(why);
  return checked;
}

// 1~5번 확인이다. 주소에 붙은 값의 모양만 본다. 맞으면 SteamID를, 틀리면 까닭을 돌려준다
function checkFields(query: URLSearchParams, backend: string): CheckResult {
  const get = (name: string) => query.get(`openid.${name}`);
  // 1. 로그인을 마쳤으면 openid.mode가 id_res로 온다
  if (get('mode') !== 'id_res') return fail('openid.mode가 id_res가 아님');
  // 2. 이 값을 보낸 곳이 Steam이어야 한다
  if (get('op_endpoint') !== STEAM_LOGIN) return fail('openid.op_endpoint가 Steam 로그인 주소가 아님');
  // 3. 우리가 알려 준 돌아올 주소와 똑같아야 한다. 다른 사이트로 가려던 로그인 결과를 가져다 쓰지 못하게 한다
  if (get('return_to') !== `${backend}/auth/steam/return`) return fail('openid.return_to가 이 서버의 돌아올 주소와 다름');
  // 4. 계정 주소가 Steam 계정 주소 모양이고 openid.identity와 같아야 한다.
  //    match는 정규식에 맞으면 맞은 부분의 목록을, 아니면 null을 준다. 목록의 [1]이 괄호로 묶은 SteamID다
  const claimedId = get('claimed_id') ?? '';
  const matched = claimedId.match(CLAIMED_ID);
  if (matched === null) return fail('openid.claimed_id가 Steam 계정 주소 모양이 아님');
  if (get('identity') !== claimedId) return fail('openid.identity가 openid.claimed_id와 다름');
  // 5. 위에서 본 값들이 모두 Steam의 서명 목록에 있어야 한다. 목록에 없는 값은 Steam이 보증하지 않은 값이다
  const signed = (get('signed') ?? '').split(',');
  const unsigned = MUST_BE_SIGNED.filter((name) => !signed.includes(name));
  if (unsigned.length > 0) return fail(`openid.signed에 들어 있지 않은 값이 있음 (${unsigned.join(', ')})`);
  return { ok: true, steamId: matched[1] };
}

// 6번 확인이다. Steam에 직접 물어 서명이 진짜인지 본다. 진짜면 null을, 아니면 까닭을 돌려준다.
// 가장 중요한 확인이다. 1~5번은 주소의 글자만 본 것이라, 남의 SteamID를 넣어 꾸민 주소도 모두 통과한다.
// 그래서 받은 openid. 값을 하나도 바꾸지 않고 mode만 check_authentication으로 바꿔 Steam에 보내 확인받는다
async function verifyWithSteam(query: URLSearchParams): Promise<string | null> {
  // for (const [name, value] of query)는 값을 하나씩 꺼내며 이름과 값을 나눠 담는다
  const body = new URLSearchParams();
  for (const [name, value] of query) {
    if (!name.startsWith('openid.')) continue;
    if (name === 'openid.mode') body.append(name, 'check_authentication');
    else body.append(name, value);
  }
  let res: Response;
  let text: string;
  try {
    // fetch는 다른 서버에 요청을 보낸다. AbortSignal.timeout은 정한 시간이 지나면 요청을 끊는다.
    // application/x-www-form-urlencoded는 "이름=값&이름=값" 모양으로 보낸다는 뜻이다. OpenID가 이 모양을 쓴다
    res = await fetch(STEAM_LOGIN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    text = await res.text();
  } catch (e) {
    const name = (e as Error)?.name;
    if (name === 'TimeoutError') return 'Steam이 10초 안에 확인해 주지 않음';
    return `Steam에 확인을 묻지 못함 (${name ?? '알 수 없음'})`;
  }
  if (res.status !== 200) return `Steam의 확인 응답이 ${res.status}임`;
  // 답의 줄 가운데 하나가 정확히 is_valid:true여야 한다. \r?\n은 줄바꿈이다(Windows식 줄바꿈도 함께 나눈다)
  if (!text.split(/\r?\n/).includes('is_valid:true')) return 'Steam이 서명을 인정하지 않음 (is_valid:true가 아님)';
  return null;
}
