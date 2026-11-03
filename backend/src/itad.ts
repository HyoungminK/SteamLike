import 'dotenv/config';
import { spacer } from './throttle';

// ITAD(IsThereAnyDeal) 부르기: Steam 게임 번호 → ITAD 게임 번호 (Lookup). 주소와 키는 .env에서만 읽는다
// ITAD_API_BASE: 비우면 진짜 ITAD. 시험할 때만 다른 주소로 바꾼다
const itadBase = () => (process.env.ITAD_API_BASE || 'https://api.isthereanydeal.com').replace(/\/$/, '');
const itadKey = () => (process.env.ITAD_API_KEY ?? '').trim();

const STEAM_SHOP_ID = 61; // ITAD의 Steam 상점 번호
const LOOKUP_BATCH = 200; // 한 번에 묶어 보내는 게임 수
const GAP_MS = 320; // ITAD 요청 사이 간격 (db/collect.mjs와 같게)
const TIMEOUT_MS = 10000;
const ITAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i; // CHAR(36) UUID

const waitTurn = spacer(GAP_MS);

// 찾은 번호만 결과에 담는다. 키가 없거나, 실패한 묶음이거나, ITAD가 null을 준 게임은 빠진다
// → 부르는 쪽이 itad_game_id를 NULL로 둔다. 입장을 막지 않도록 오류를 던지지 않는다
export async function lookupItadIds(appids: number[]): Promise<Map<number, string>> {
  const found = new Map<number, string>();
  if (itadKey() === '' || appids.length === 0) return found;
  for (let i = 0; i < appids.length; i += LOOKUP_BATCH) {
    await lookupBatch(appids.slice(i, i + LOOKUP_BATCH), found);
  }
  return found;
}

async function lookupBatch(ids: number[], found: Map<number, string>): Promise<void> {
  await waitTurn();
  const fail = (why: string) => console.warn(`ITAD Lookup 실패 (${why}): 게임 ${ids.length}개를 ITAD 번호 없이 넣음`);

  let res: Response;
  try {
    res = await fetch(`${itadBase()}/lookup/id/shop/${STEAM_SHOP_ID}/v1`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'ITAD-API-Key': itadKey() },
      body: JSON.stringify(ids.map((appid) => `app/${appid}`)),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return fail('응답 없음');
  }
  if (res.status !== 200) return fail(`응답 ${res.status}`);
  let body: any;
  try {
    body = await res.json();
  } catch {
    return fail('알 수 없는 응답');
  }
  if (typeof body !== 'object' || body === null) return fail('알 수 없는 응답');

  // {"app/번호": "ITAD 번호" 또는 null}
  for (const appid of ids) {
    const itadId = body[`app/${appid}`];
    if (typeof itadId === 'string' && ITAD_ID.test(itadId)) found.set(appid, itadId.toLowerCase());
  }
}
