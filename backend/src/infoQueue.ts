/**
 * 화면에서 맞춤 추천, 내 게임, 게임 상세를 보거나 게임 카드의 태그를 볼 때 쓰이는 태그와 회사 정보를,
 * 이 파일이 뒤에서 미리 채워 둔다.
 * 게임 정보 대기열이라고 부른다. 서버가 켜져 있는 동안 계속 돈다.
 *
 * 하는 일
 * 1. 서버를 켤 때 한 번, 그다음 1분마다 채울 게임이 있는지 본다. 입장하기나 새로고침의 불러오기가 보유 게임과
 *    위시리스트를 저장하면 바로 깨운다.
 * 2. 정보를 아직 받지 않은 게임, 받은 지 7일이 지난 보유 게임, 7일이 지난 위시리스트 게임 순서로 고른다.
 * 3. 고른 게임을 하나씩 itad.ts의 게임 정보 받기로 ITAD에서 받아 저장한다.
 *    같은 때 Steam 한국 상점에서 한국어 이름, 짧은 소개, 한글 지원 여부도 받아 저장한다.
 *    Steam 상점 정보를 못 받아도 실패로 세지 않고, 차례 끝 요약에 "Steam 정보 못 받음"으로 따로 센다.
 * 4. 연달아 세 번 실패하면 ITAD에 문제가 있다고 보고 1분 뒤에 다시 한다.
 * 5. 한 차례에서 매칭 점수에 쓰이는 정보(태그, 개발사와 배급사, 평가, 종류)가 바뀐 게임이 하나라도 있었으면,
 *    차례가 끝날 때 ⑨ 내 게임이 기억해 둔 점수와 취향을 한 번만 모두 지운다.
 *    게임마다 지우면 7일마다 수백 개를 다시 받는 동안 기억이 거의 쓸모없어지기 때문이다.
 *    그래서 차례가 도는 동안(몇 분)은 내 게임이 그 차례 앞의 점수를 줄 수 있다.
 *
 * 서버에 ITAD 키가 없으면 아무것도 하지 않는다. 그때는 서버를 켤 때 index.ts가 서버 창에 경고를 한 줄 남긴다.
 */
import type { RowDataPacket } from 'mysql2/promise';
import { db, describeError } from './common';
import { fetchGameInfoForQueue, hasItadKey, INFO_DAYS, type InfoResult } from './itad';
import { forgetAllMatchPoints } from './matchPoints';

const EVERY_MS = 60_000; // 1분(60,000밀리초)마다 확인한다
// 연달아 이만큼 실패하면 ITAD가 안 되는 것으로 보고 이번 차례를 멈춘다.
// ITAD가 멈춘 동안 게임 수백 개를 하나씩 실패하며 붙잡고 있지 않게 하려는 것이다
const STOP_AFTER_FAILS = 3;

// 한 번에 한 차례만 돈다. running은 지금 도는 중인지다.
// 도는 중에 또 깨우면 wokenWhileRunning에 표시만 해 두고, 지금 차례가 끝나기 전에 새 게임이 있는지 한 번 더 본다
let running = false;
let wokenWhileRunning = false;

// 다음에 받을 게임 하나를 고른다. 없으면 null이다. 순서는 세 단계다.
// 1. 아직 정보를 받지 않은 게임이다. itad_checked_at(ITAD와 Steam 상점 정보를 받은 시각)이 비어 있는 게임이다
//    누가 가진 게임을 먼저 받고, 그 안에서는 플레이 시간이 긴 순이다.
//    여러 사람이 가진 게임은 그중 가장 긴 시간으로 본다. 아무도 안 가진 게임은 그 뒤에 받는다
// 2. 받은 지 7일이 지났고 누가 가진 게임. 플레이 시간이 긴 순이다
// 3. 받은 지 7일이 지났고 위시리스트에만 있는 게임. 보유한 사람이 있으면 2단계에서 받는다
// 같은 단계 안에서 순서가 같으면 Steam 앱 번호 순이다.
// 플레이 시간이 긴 게임부터 받는 것은, 추천의 취향 계산이 플레이 시간이 긴 게임을 크게 반영하기 때문이다.
// 아무도 안 가졌고 위시리스트에도 없는 오래된 게임은 여기서 받지 않는다. 상세 화면을 열 때만 다시 받는다.
// 이번 차례에 이미 해 본 게임은 실패했어도 다시 고르지 않는다(tried). 다음 차례에 다시 한다.
// "7일이 지났다"의 기준은 games.ts의 info_fresh와 정확히 반대라서, 두 곳이 다시 받는 게임의 경계가 같다.
// ?에는 해 본 게임 목록이 통째로 들어간다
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

// 한 차례를 돈다. 고를 게임이 없을 때까지 하나씩 받는다
async function runOnce(): Promise<void> {
  const tried: number[] = []; // 이번 차례에 해 본 게임이다
  // 결과별 개수다. 끝에 서버 창에 요약으로 남긴다
  const count: Record<InfoResult, number> = { saved: 0, missing: 0, failed: 0 };
  let fails = 0; // 연달아 실패한 횟수다
  let scoresChanged = 0; // 이번 차례에서 매칭 점수에 쓰이는 정보가 바뀐 게임 수다
  let steamMissed = 0; // 이번 차례에서 Steam 상점 정보를 못 받은 게임 수다. 상점에 없거나 Steam이 실패했다
  // 차례가 어떻게 끝나든(다 받음, 연달아 실패해서 멈춤, DB 오류) 바뀐 게임이 있었으면 finally에서 기억을 한 번 지운다
  try {
    for (;;) {
      const appId = await nextGame(tried);
      if (appId === null) {
        // 고를 게임이 없다. 다만 마지막으로 고르던 때와 거의 같은 순간에 누가 깨웠으면,
        // 그사이 불러오기로 새 게임이 들어왔을 수 있어서 한 번 더 본다
        if (!wokenWhileRunning) break;
        wokenWhileRunning = false;
        continue;
      }
      tried.push(appId);
      let result: InfoResult;
      // DB 오류처럼 예상하지 못한 오류도 실패로 세고 다음 게임으로 넘어간다
      try {
        const done = await fetchGameInfoForQueue(appId);
        result = done.result;
        if (done.scoresChanged) scoresChanged++;
        if (done.steamMissed) steamMissed++;
      } catch (e) {
        console.error(`게임 정보 대기열: 게임 ${appId} · ${describeError(e)} · 이 게임은 실패로 세고 다음 게임으로 넘어감`);
        result = 'failed';
      }
      count[result]++;
      fails = result === 'failed' ? fails + 1 : 0;
      if (fails >= STOP_AFTER_FAILS) {
        console.warn(`게임 정보 대기열: ${STOP_AFTER_FAILS}번 연달아 실패해서 이번 차례를 멈춤 (1분 뒤 다시)`);
        break;
      }
    }
  } finally {
    if (scoresChanged > 0) forgetAllMatchPoints();
  }
  if (tried.length > 0) {
    console.log(`게임 정보 대기열: ${tried.length}개 (받음 ${count.saved} · ITAD에 없음 ${count.missing} · 실패 ${count.failed}`
      + ` · Steam 정보 못 받음 ${steamMissed})`
      + (scoresChanged > 0 ? ` · 점수에 쓰이는 정보가 바뀐 게임 ${scoresChanged}개라서 내 게임 점수와 취향 기억을 지움` : ''));
  }
}

/**
 * 게임 정보 대기열을 깨운다. 불러오기(steamSync.ts)가 보유 게임과 위시리스트를 저장한 뒤에 부르고, 1분마다도 불린다.
 * 이미 돌고 있으면 표시만 해 두어, 지금 차례가 끝나기 전에 새 게임까지 받게 한다.
 * 부른 쪽은 기다리지 않는다. 대기열은 뒤에서 혼자 돈다.
 */
export function wakeInfoQueue(): void {
  if (!hasItadKey()) return;
  if (running) {
    wokenWhileRunning = true;
    return;
  }
  running = true;
  wokenWhileRunning = false;
  // 오류가 나도 서버가 멈추지 않게 서버 창에만 남기고, 끝나면 도는 중 표시를 끈다. 1분 뒤에 다시 돈다
  runOnce()
    .catch((e) => console.error(`게임 정보 대기열 · ${describeError(e)} · 1분 뒤 다시 함`))
    .finally(() => {
      running = false;
    });
}

/** 서버를 켤 때 index.ts가 부른다. 지금 한 번 돌고, 그다음 1분마다 깨운다. */
export function startInfoQueue(): void {
  wakeInfoQueue();
  setInterval(wakeInfoQueue, EVERY_MS);
}
