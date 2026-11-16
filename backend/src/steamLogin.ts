/**
 * 화면의 첫 화면에서 "Steam으로 로그인" 버튼을 누르면 브라우저가 이 파일의 주소로 온다.
 * 명세는 docs/api.md ①-2 Steam으로 로그인에 있다.
 *
 * 하는 일
 * 1. GET /auth/steam 요청을 받으면 브라우저를 Steam 로그인 화면으로 보낸다.
 * 2. GET /auth/steam/return 요청은 Steam에서 로그인을 마친 브라우저가 돌아오는 것이다.
 *    Steam이 주소 뒤에 붙여 보낸 값을 확인해서 17자리 SteamID를 얻는다.
 * 3. 결과가 무엇이든 브라우저를 화면(FRONTEND_URL)으로 돌려보낸다. 성공이면 주소 뒤에 SteamID를 붙인다.
 *    화면은 그 SteamID로 docs/api.md ① 입장하기(POST /enter)를 부른다.
 * 4. 확인에 실패하면 서버 창에 까닭을 한 줄 남긴다. SteamID와 Steam이 보낸 값은 적지 않는다.
 *
 * 이 기능은 본인 인증이 아니라, SteamID를 몰라도 입장할 수 있게 찾아 주는 편의 기능이다.
 * 토큰이나 세션을 만들지 않고 DB를 읽거나 쓰지 않는다. 사용자 등록과 불러오기는 화면이 이어서 부르는 ① 입장하기가 한다.
 * STEAM_API_KEY가 없어도 이 확인은 된다. Steam 로그인 화면은 키 없이 쓰는 공개 기능이기 때문이다.
 * 다만 키가 없으면 DB에 없는 새 사용자는 ① 입장하기에서 404가 된다. 그것은 ① 입장하기의 규칙 그대로다.
 *
 * Steam 로그인은 OpenID 2.0이라는 약속을 따른다. 다른 사이트(여기서는 Steam)에서 로그인하면, 그 사이트가 브라우저를
 * 우리 서버로 돌려보내면서 "이 사람은 이 계정이다"라는 값을 주소 뒤에 붙여 준다. 그 값은 모두 openid.로 시작한다.
 */
import { Router } from 'express';

// Steam의 OpenID 로그인 주소다. 브라우저를 로그인 화면으로 보낼 때와, 돌아온 값이 진짜인지 Steam에 물을 때 같은 주소를 쓴다
const STEAM_LOGIN = 'https://steamcommunity.com/openid/login';

// OpenID 2.0이라는 뜻의 정해진 값이다
const OPENID_NS = 'http://specs.openid.net/auth/2.0';

// "어느 계정인지는 Steam 로그인 화면에서 사용자가 고른다"는 뜻의 정해진 값이다
const IDENTIFIER_SELECT = 'http://specs.openid.net/auth/2.0/identifier_select';

// Steam이 알려 주는 계정 주소의 모양이다. 끝의 17자리 숫자가 SteamID다.
// 정규식(regex)은 글자의 모양을 적는 방법이다. ^는 처음, $는 끝, \d{17}은 숫자 17개, s?는 s가 있어도 없어도 된다는 뜻이다.
// 괄호로 묶은 부분(SteamID)은 맞춰 본 뒤에 따로 꺼낼 수 있다
const CLAIMED_ID = /^https?:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/;

// Steam이 서명해야 하는 값들이다. Steam은 보증하는 값의 이름을 openid.signed에 쉼표로 이어 적어 준다.
// 아래 확인에 쓰는 값이 이 목록에 없으면 Steam이 보증하지 않은 값이라 믿지 않는다
const MUST_BE_SIGNED = ['op_endpoint', 'claimed_id', 'identity', 'return_to', 'response_nonce', 'assoc_handle'];

// Steam에 확인을 물을 때 기다리는 시간이다. 10초(10,000밀리초)다. 넘으면 실패로 보고 화면으로 돌려보낸다
const CHECK_TIMEOUT_MS = 10_000;

// .env에 주소를 적지 않았을 때 쓰는 기본 주소다. 이 서버는 3000번, 프론트 개발 서버는 5173번에서 돈다
const DEFAULT_BACKEND_URL = 'http://localhost:3000';
const DEFAULT_FRONTEND_URL = 'http://localhost:5173';

// .env의 주소 설정 하나를 읽는다. 비었거나 http, https 주소가 아니면 기본값을 쓰고, 끝의 빗금(/)은 지운다.
// process.env는 .env 파일처럼 코드 밖에서 정해 주는 설정 값이다.
// new URL은 글자가 주소 모양이 아니면 오류를 던진다. try와 catch는 그 오류를 받아 서버가 멈추지 않게 하고 기본값을 쓰게 한다
function urlSetting(name: string, fallback: string): string {
  const raw = (process.env[name] ?? '').trim();
  try {
    const { protocol } = new URL(raw);
    if (protocol === 'http:' || protocol === 'https:') return raw.replace(/\/+$/, '');
  } catch {
    // 주소 모양이 아니다. 아래에서 기본값을 쓴다
  }
  return fallback;
}

// 브라우저가 이 서버를 여는 주소다(.env의 BACKEND_URL). Steam이 브라우저를 돌려보낼 주소를 만들 때 쓴다
const backendUrl = () => urlSetting('BACKEND_URL', DEFAULT_BACKEND_URL);

// 로그인 뒤 돌아갈 화면의 주소다(.env의 FRONTEND_URL)
const frontendUrl = () => urlSetting('FRONTEND_URL', DEFAULT_FRONTEND_URL);

// Steam에서 돌아온 값을 확인한 결과다. 맞으면 SteamID를, 틀리면 까닭(why)을 담는다.
// cancel은 사용자가 Steam 화면에서 취소했는지다. 취소면 화면에 다른 안내를 보여 주려고 따로 둔다
type CheckResult = { ok: true; steamId: string } | { ok: false; cancel: boolean; why: string };

/** Steam으로 로그인 주소를 맡는 묶음(Router)이다. index.ts가 서버에 붙인다. */
export const steamLoginRouter = Router();

// 브라우저를 Steam 로그인 화면으로 보낸다. req는 들어온 요청, res는 돌려줄 응답이다. 여기서는 요청 내용이 필요 없다.
// 302는 "이 주소로 가 보라"는 HTTP 상태 코드다. 브라우저는 응답의 Location 머리말에 적힌 주소로 바로 옮겨 간다.
// 그래서 화면은 이 주소를 fetch로 부르지 않고 브라우저 자체를 이 주소로 보낸다
steamLoginRouter.get('/auth/steam', (_req, res) => {
  const backend = backendUrl();
  // URLSearchParams는 주소 뒤의 "?이름=값&이름=값" 부분을 만들고 읽는 도구다. 값 안의 : 나 / 같은 글자도 알맞게 바꿔 준다
  const query = new URLSearchParams({
    'openid.ns': OPENID_NS,
    'openid.mode': 'checkid_setup', // 로그인 화면을 보여 달라는 뜻이다
    'openid.return_to': `${backend}/auth/steam/return`, // 로그인을 마치면 브라우저가 돌아올 주소다
    'openid.realm': backend, // Steam 화면에 "이 사이트에 로그인합니다"로 보이는 주소다
    'openid.identity': IDENTIFIER_SELECT,
    'openid.claimed_id': IDENTIFIER_SELECT,
  });
  res.redirect(302, `${STEAM_LOGIN}?${query}`);
});

// Steam에서 로그인을 마친(또는 취소한) 브라우저가 돌아오는 주소다.
// 이 주소는 JSON으로 답하지 않고 결과가 무엇이든 화면으로 돌려보낸다. 사람이 보는 브라우저가 직접 여는 주소라서,
// 오류를 JSON 글자로 보여 주면 사용자가 어찌할 줄 모르기 때문이다. 예상하지 못한 오류도 실패로 돌려보낸다.
// async와 await: Steam의 답처럼 시간이 걸리는 일을 기다렸다가 다음 줄로 넘어가게 한다
steamLoginRouter.get('/auth/steam/return', async (req, res) => {
  const front = frontendUrl();
  let result: CheckResult;
  try {
    result = await checkSteamReturn(req.originalUrl, backendUrl());
  } catch (e) {
    result = { ok: false, cancel: false, why: `예상하지 못한 오류 (${(e as Error)?.name ?? '알 수 없음'})` };
  }
  if (result.ok) {
    // 성공은 서버 창에 적지 않는다. SteamID는 주소 뒤에 붙여 화면에 넘긴다
    res.redirect(302, `${front}/?steamId=${result.steamId}`);
    return;
  }
  console.warn(`Steam 로그인 확인 실패: ${result.why}`);
  res.redirect(302, `${front}/?steamLogin=${result.cancel ? 'cancel' : 'fail'}`);
});

/**
 * Steam에서 돌아온 주소의 값을 차례로 확인한다. 하나라도 틀리면 그 까닭을 돌려준다.
 * 앞의 확인에서 틀리면 Steam에 묻지 않고 바로 끝낸다.
 * originalUrl은 브라우저가 연 주소의 경로와 ? 뒤 부분이고, backend는 이 서버의 주소다.
 */
async function checkSteamReturn(originalUrl: string, backend: string): Promise<CheckResult> {
  const fail = (why: string): CheckResult => ({ ok: false, cancel: false, why });

  // ? 뒤 부분을 직접 떼어 읽는다. Express가 미리 읽어 둔 req.query는 같은 이름이 두 번 오면 목록으로 바꿔 버려서,
  // 두 번 온 것을 가려내기 어렵기 때문이다
  const at = originalUrl.indexOf('?');
  const query = new URLSearchParams(at < 0 ? '' : originalUrl.slice(at + 1));

  // 같은 이름이 두 번 오면 어느 값을 믿어야 할지 알 수 없다. Steam은 그렇게 보내지 않으므로, 누가 주소를 꾸민 것으로 보고 실패로 한다.
  // Set은 같은 값을 한 번만 담는 상자다. 이름을 Set에 담았을 때 개수가 줄면 겹친 이름이 있다는 뜻이다
  const names = [...query.keys()];
  if (new Set(names).size !== names.length) return fail('같은 이름의 값이 두 번 옴');
  const get = (name: string) => query.get(`openid.${name}`);

  // 1. 로그인을 마쳤으면 openid.mode가 id_res로 온다. 사용자가 Steam 화면에서 취소하면 cancel로 온다
  const mode = get('mode');
  if (mode === 'cancel') return { ok: false, cancel: true, why: 'Steam 화면에서 로그인을 취소함 (openid.mode가 cancel)' };
  if (mode !== 'id_res') return fail('openid.mode가 id_res가 아님');

  // 2. 이 값을 보낸 곳이 Steam이어야 한다
  if (get('op_endpoint') !== STEAM_LOGIN) return fail('openid.op_endpoint가 Steam 로그인 주소가 아님');

  // 3. 우리가 Steam에 알려 준 돌아올 주소와 똑같아야 한다. 다른 사이트로 가려던 로그인 결과를 가져다 쓰지 못하게 한다
  if (get('return_to') !== `${backend}/auth/steam/return`) return fail('openid.return_to가 이 서버의 돌아올 주소와 다름');

  // 4. 계정 주소가 Steam 계정 주소 모양이고 openid.identity와 같아야 한다. match는 정규식에 맞으면 맞은 부분을, 아니면 null을 준다
  const claimedId = get('claimed_id') ?? '';
  const matched = claimedId.match(CLAIMED_ID);
  if (matched === null) return fail('openid.claimed_id가 Steam 계정 주소 모양이 아님');
  if (get('identity') !== claimedId) return fail('openid.identity가 openid.claimed_id와 다름');

  // 5. 위에서 본 값들이 모두 Steam의 서명 목록에 들어 있어야 한다
  const signed = (get('signed') ?? '').split(',');
  const unsigned = MUST_BE_SIGNED.filter((name) => !signed.includes(name));
  if (unsigned.length > 0) return fail(`openid.signed에 들어 있지 않은 값이 있음 (${unsigned.join(', ')})`);

  // 6. Steam에 직접 물어 서명이 진짜인지 확인한다. 이 단계가 가장 중요하다.
  //    1~5번은 주소에 붙은 글자를 본 것뿐이라 누구나 손으로 똑같은 주소를 만들 수 있다.
  //    예를 들어 남의 SteamID를 넣어 꾸민 주소를 브라우저에 직접 넣으면 1~5번은 모두 통과한다.
  //    이 단계가 없으면 그렇게 누구나 남의 SteamID로 들어올 수 있다.
  //    그래서 받은 openid. 값을 하나도 바꾸지 않고 openid.mode만 check_authentication으로 바꿔 Steam에 보낸다.
  //    Steam은 서명을 확인해서 진짜면 is_valid:true, 아니면 is_valid:false라는 줄로 답한다
  const body = new URLSearchParams();
  for (const [name, value] of query) {
    if (name.startsWith('openid.')) body.append(name, name === 'openid.mode' ? 'check_authentication' : value);
  }
  let status: number;
  let text: string;
  try {
    // fetch는 다른 서버에 요청을 보내는 Node.js 기본 기능이다. AbortSignal.timeout은 정한 시간이 지나면 요청을 끊는다.
    // application/x-www-form-urlencoded는 "이름=값&이름=값" 모양으로 보낸다는 뜻이다. OpenID가 이 모양을 쓴다
    const res = await fetch(STEAM_LOGIN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    status = res.status;
    text = await res.text();
  } catch (e) {
    const name = (e as Error)?.name;
    return fail(name === 'TimeoutError' ? 'Steam이 10초 안에 확인해 주지 않음' : `Steam에 확인을 묻지 못함 (${name ?? '알 수 없음'})`);
  }
  if (status !== 200) return fail(`Steam의 확인 응답이 ${status}임`);
  // 답의 줄 가운데 하나가 정확히 is_valid:true여야 한다. \r?\n은 줄바꿈이다(Windows식 줄바꿈도 함께 나눈다)
  if (!text.split(/\r?\n/).includes('is_valid:true')) return fail('Steam이 서명을 인정하지 않음 (is_valid:true가 아님)');

  return { ok: true, steamId: matched[1] };
}
