/**
 * 화면의 "자연어 질문" 탭에서 질문 결과를 게임 카드로 그릴 수 있게, 질문하기(ask.ts)가 이 파일로 게임 카드 정보를 읽는다.
 * 명세는 docs/api.md ⑦ 질문하기의 games 칸에 있다.
 *
 * 하는 일
 * 1. 질문 결과 표(칸 이름 목록과 줄들)에서 게임을 찾는다. Steam 앱 번호 칸이 있으면 그 값으로 찾고,
 *    없으면 제목(title) 칸의 글자와 똑같은 제목의 게임이 딱 하나일 때만 그 게임으로 본다.
 * 2. 찾은 게임들의 카드 정보를 ⑧ 게임 검색의 DB 결과와 같은 모양(shapes.ts의 toGameCard)으로 읽는다.
 *    보유 여부(owned)와 위시리스트 여부(wishlisted)는 질문한 사용자 기준이다.
 *
 * 이 파일의 SQL은 모두 여기 정해 둔 SQL이다. 결과 표에서 꺼낸 Steam 앱 번호나 제목은 ? 자리에 값으로만 넣고,
 * 백엔드 계정(db.ts)으로 실행한다. AI가 만든 SQL은 이 파일로 오지 않는다. AI의 SQL은 ask.ts가 llm 모듈에 넘겨
 * 읽기 전용 nl2sql 계정으로만 실행한다.
 */
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { DEAL_COLUMNS, MAX_UINT, ON_SALE, ownedAmong, tagsByApp, toGameCard, wishlistedAmong } from './shapes';

// 결과 표에서 Steam 앱 번호로 볼 칸 이름이다. 대소문자는 가리지 않는다. 여럿이 있으면 이 목록의 앞쪽 이름을 고른다
const APP_ID_COLUMNS = ['steam_app_id', 'app_id', 'appid'];

// 질문 결과의 줄 하나다. llm 모듈은 줄마다 {칸 이름: 값} 묶음을 준다
type ResultRow = Record<string, unknown>;

/** 게임 카드 하나다. ⑧ 게임 검색의 DB 결과 항목과 같은 모양이다. */
export type GameCard = ReturnType<typeof toGameCard>;

/** 게임 카드 목록과, 게임을 어느 칸으로 찾았는지다. how는 서버 창의 한 줄에 쓴다. */
export type GameCardsResult = { games: GameCard[]; how: string };

// 칸 이름 목록에서 names 중 하나와 같은 칸을 찾는다(대소문자 무시). names의 앞쪽 이름부터 찾고,
// 대소문자만 다른 칸이 여럿이면 앞의 칸을 준다. 이름이 똑같은 칸은 모듈이 뒤 칸의 값만 남긴다. 없으면 null이다
function findColumn(columns: string[], names: string[]): string | null {
  for (const name of names) {
    const found = columns.find((c) => c.toLowerCase() === name);
    if (found !== undefined) return found;
  }
  return null;
}

// 값을 Steam 앱 번호로 바꾼다. 양의 정수로 바꿀 수 있는 값만 받는다. 숫자 620, 글자 "620"은 되고,
// 0, 음수, 6.5, "620번", 빈 값은 null이다. DB 칸(INT UNSIGNED)에 들어갈 수 없는 큰 수도 null이다.
// 정규식 /^\d+$/는 처음부터 끝까지 숫자만 있는 글자다
function toAppId(v: unknown): number | null {
  let n = NaN;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'bigint') n = Number(v);
  else if (typeof v === 'string' && /^\d+$/.test(v.trim())) n = Number(v.trim());
  return Number.isInteger(n) && n > 0 && n <= MAX_UINT ? n : null;
}

// 제목들 중 game 표에 똑같은 제목의 게임이 딱 하나 있는 것만 골라 {제목: Steam 앱 번호}로 돌려준다.
// DB의 글자 비교는 대소문자와 악센트를 가리지 않아서(utf8mb4_0900_ai_ci), DB가 넓게 찾은 뒤 여기서 글자가 똑같은 것만 센다
async function appIdsByExactTitle(titles: string[]): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (titles.length === 0) return result;
  const [rows] = await db.query<RowDataPacket[]>('SELECT steam_app_id, title FROM game WHERE title IN (?)', [titles]);
  const matches = new Map<string, number[]>(); // 제목마다 그 제목과 똑같은 게임들의 Steam 앱 번호다
  for (const r of rows) {
    if (!titles.includes(r.title)) continue; // 대소문자나 악센트만 같은 다른 제목이다
    matches.set(r.title, [...(matches.get(r.title) ?? []), r.steam_app_id as number]);
  }
  for (const [title, ids] of matches) if (ids.length === 1) result.set(title, ids[0]);
  return result;
}

// Steam 앱 번호들의 게임 카드를 읽는다. ⑧ 게임 검색의 DB 결과와 같은 칸과 같은 할인 기준(ON_SALE)이다.
// 돌려주는 순서는 appIds의 순서 그대로이고, game 표에 없는 Steam 앱 번호는 뺀다
async function cardsByAppIds(userId: number, appIds: number[]): Promise<GameCard[]> {
  if (appIds.length === 0) return [];
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT g.steam_app_id, g.itad_game_id, g.title, g.type, g.banner_url,
            g.steam_review_score, g.steam_review_count,
            ${DEAL_COLUMNS}
       FROM game g
       LEFT JOIN discounted_game d ON d.itad_game_id = g.itad_game_id AND ${ON_SALE}
      WHERE g.steam_app_id IN (?)`,
    [appIds],
  );
  const byId = new Map(rows.map((r) => [r.steam_app_id as number, r]));
  const found = appIds.filter((id) => byId.has(id));
  // 태그, 보유 여부, 위시리스트 여부를 쿼리 한 번씩으로 읽는다. Promise.all은 세 쿼리를 함께 보내고 모두 끝나길 기다린다
  const [tags, owned, wished] = await Promise.all([
    tagsByApp(found), ownedAmong(userId, found), wishlistedAmong(userId, found),
  ]);
  return found.map((id) => toGameCard(byId.get(id)!, tags, owned, wished));
}

/**
 * 질문 결과 표에서 게임을 찾아 게임 카드 목록을 만든다. 같은 게임은 한 번만, 결과 줄에서 처음 나온 순서대로 담는다.
 * 1. 칸 이름에 steam_app_id, app_id, appid 중 하나가 있으면 줄마다 그 값을 Steam 앱 번호로 쓴다.
 *    양의 정수로 바꿀 수 없는 값의 줄은 건너뛴다.
 * 2. 그런 칸이 없고 title 칸이 있으면, 그 글자와 game 표의 제목이 똑같은 게임이 딱 하나일 때만 그 게임으로 본다.
 *    둘 이상이거나 없으면 그 줄은 건너뛴다.
 * 3. 둘 다 없으면 빈 목록이다.
 * DB 오류가 나면 그대로 던진다. ask.ts가 받아서 games만 빈 목록으로 준다.
 */
export async function gameCardsFromResult(userId: number, columns: string[], rows: ResultRow[]): Promise<GameCardsResult> {
  const idColumn = findColumn(columns, APP_ID_COLUMNS);
  let appIds: (number | null)[];
  let how: string;
  if (idColumn !== null) {
    appIds = rows.map((row) => toAppId(row[idColumn]));
    how = `${idColumn} 칸`;
  } else {
    const titleColumn = findColumn(columns, ['title']);
    if (titleColumn === null) return { games: [], how: 'Steam 앱 번호 칸과 title 칸이 없음' };
    const titles = rows.map((row) => row[titleColumn]).map((t) => (typeof t === 'string' && t !== '' ? t : null));
    const byTitle = await appIdsByExactTitle([...new Set(titles.filter((t) => t !== null))]);
    appIds = titles.map((t) => (t === null ? null : byTitle.get(t) ?? null));
    how = `${titleColumn} 칸의 제목`;
  }
  // 같은 게임은 처음 나온 줄의 자리에 한 번만 둔다. Set은 같은 값을 한 번만 담고, 넣은 순서를 기억한다
  const unique = [...new Set(appIds.filter((id) => id !== null))];
  return { games: await cardsByAppIds(userId, unique), how };
}
