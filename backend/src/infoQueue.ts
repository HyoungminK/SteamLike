import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { fetchGameInfo, hasItadKey, INFO_DAYS, type InfoResult } from './itad';

// 게임 정보 대기열: ITAD에서 게임 정보를 받아 채운다. 서버가 켜져 있는 동안 돈다
// - 대상: 아직 안 받은 게임(itad_checked_at이 NULL), 그리고 누가 가졌거나(owned_game) 위시리스트에 넣었는데
//   받은 지 INFO_DAYS(7)일이 지난 게임. 아무도 안 가졌고 위시리스트에도 없는 게임은 상세 화면(GET /games/{appId})을
//   열 때만 다시 받는다
// - 오래된 게임도 fetchGameInfo로 받으므로, 상세 화면의 7일 갱신처럼 ITAD 번호를 Lookup으로 다시 확인한다
// - 켜질 때 한 번, 그다음 1분마다 확인한다. POST /enter가 동기화를 끝내면 바로 깨운다
// - 한 번에 하나만 돈다. 도는 중에 깨우면 끝나기 전에 새 게임까지 한 번 더 확인한다
// - ITAD 키가 없으면 아무것도 하지 않는다
const EVERY_MS = 60_000;
const STOP_AFTER_FAILS = 3; // 연달아 이만큼 실패하면 ITAD가 안 되는 것으로 보고 이번 차례를 멈춘다

let running = false;
let wokenWhileRunning = false;

// 다음 게임. 순서:
//   ① 아직 안 받은 게임: 보유 게임 중 플레이시간이 긴 게임 먼저(여러 사용자가 가졌으면 가장 긴 시간), 그다음 나머지
//   ② 받은 지 INFO_DAYS일 지난 보유 게임: 플레이시간이 긴 순 (①과 같은 기준)
//   ③ 받은 지 INFO_DAYS일 지난 위시리스트 게임 (보유한 사람이 있으면 ②)
//   같으면 게임 번호 순. 이번 차례에 이미 해 본 게임(실패한 게임 포함)은 빼고, 다음 차례에 다시 한다
// "지난"의 경계는 games.ts의 info_fresh(받은 지 INFO_DAYS일 안)와 반대라서, 상세 화면이 다시 받을 게임과 같다
async function nextGame(tried: number[]): Promise<number | null> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT g.steam_app_id
       FROM game g
       LEFT JOIN (SELECT steam_app_id, MAX(playtime_minutes) AS play
                    FROM owned_game GROUP BY steam_app_id) o ON o.steam_app_id = g.steam_app_id
      WHERE (g.itad_checked_at IS NULL
             OR (g.itad_checked_at <= NOW() - INTERVAL ${INFO_DAYS} DAY
                 AND (o.steam_app_id IS NOT NULL
                      OR EXISTS (SELECT 1 FROM wishlist w WHERE w.steam_app_id = g.steam_app_id))))
        ${tried.length > 0 ? 'AND g.steam_app_id NOT IN (?)' : ''}
      ORDER BY g.itad_checked_at IS NOT NULL, o.steam_app_id IS NULL, o.play DESC, g.steam_app_id
      LIMIT 1`,
    tried.length > 0 ? [tried] : [],
  );
  return rows.length > 0 ? (rows[0].steam_app_id as number) : null;
}

async function runOnce(): Promise<void> {
  const tried: number[] = [];
  const count: Record<InfoResult, number> = { saved: 0, missing: 0, failed: 0 };
  let fails = 0;
  for (;;) {
    const appId = await nextGame(tried);
    if (appId === null) {
      // 마지막 확인과 거의 같은 때 깨웠으면, 그사이 들어온 게임이 있는지 한 번 더 본다
      if (!wokenWhileRunning) break;
      wokenWhileRunning = false;
      continue;
    }
    tried.push(appId);
    let result: InfoResult;
    try {
      result = await fetchGameInfo(appId);
    } catch (e) {
      console.error(`게임 정보 대기열: 게임 ${appId} 처리 중 오류`, e);
      result = 'failed';
    }
    count[result]++;
    fails = result === 'failed' ? fails + 1 : 0;
    if (fails >= STOP_AFTER_FAILS) {
      console.warn(`게임 정보 대기열: ${STOP_AFTER_FAILS}번 연달아 실패해서 이번 차례를 멈춤 (1분 뒤 다시)`);
      break;
    }
  }
  if (tried.length > 0) {
    console.log(`게임 정보 대기열: ${tried.length}개 (받음 ${count.saved} · ITAD에 없음 ${count.missing} · 실패 ${count.failed})`);
  }
}

export function wakeInfoQueue(): void {
  if (!hasItadKey()) return;
  if (running) {
    wokenWhileRunning = true;
    return;
  }
  running = true;
  wokenWhileRunning = false;
  runOnce()
    .catch((e) => console.error('게임 정보 대기열 오류 (1분 뒤 다시)', e))
    .finally(() => {
      running = false;
    });
}

export function startInfoQueue(): void {
  wakeInfoQueue();
  setInterval(wakeInfoQueue, EVERY_MS);
}
