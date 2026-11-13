/**
 * 화면에서 게임 하나를 눌러 상세 화면을 열면 이 파일이 받는다. 명세는 docs/api.md ⑥ 게임 상세에 있다.
 *
 * 하는 일
 * 1. GET /games/{appId} 요청을 받아 게임 정보, 평가, 태그, 개발사와 배급사, 지금의 할인을 모아 준다.
 * 2. 게임 정보를 받은 적이 없거나 받은 지 7일이 지났으면 ITAD에서 새로 받은 뒤에 보여 준다.
 * 3. 우리 DB에 없는 게임이면 ITAD에서 찾아 새로 넣는다.
 * 4. userId를 함께 보내면 그 사용자가 가졌는지, 위시리스트에 있는지, 취향에 얼마나 맞는지도 붙인다.
 */
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import { fetchGameInfo, hasItadKey, INFO_DAYS } from './itad';
import { runRecommendQuery, toReasons } from './recommend';
import { DEAL_COLUMNS, MIN_REVIEWS, MIN_SCORE, ON_SALE, parseId, parseUserId, toDeal, toReview } from './shapes';

/**
 * 게임 상세 주소를 맡는 묶음이다.
 * Router는 주소별 담당을 모아 두는 묶음이다. index.ts가 이 묶음을 서버에 붙인다.
 */
export const gamesRouter = Router();

// Steam 앱 번호 칸(INT UNSIGNED)에 들어갈 수 있는 가장 큰 값이다.
// 이보다 큰 값이면 DB에 물을 필요도 없이 없는 게임이다
const MAX_APP_ID = 4294967295;

// 게임이 없을 때 낼 오류다. 404는 찾는 것이 없다는 HTTP 상태 코드다
const gameNotFound = () => new ApiError(404, 'GAME_NOT_FOUND', '그런 게임이 없습니다.');

// 게임 한 줄과, 지금 할인 중이면 그 게임의 한국 할인을 읽는다. 게임이 없으면 null이다.
// 할인 중인지는 다른 API와 같은 기준(shapes.ts의 ON_SALE)으로 정한다. 할인 중이 아니면 할인 칸이 비어서 온다.
// info_fresh는 게임 정보를 받은 지 7일(INFO_DAYS)이 안 됐으면 1이다. 받은 적이 없으면 비어 있다.
// 시각 비교는 DB의 NOW()로 한다. 받은 시각도 DB 시계로 적었으므로, 서버 컴퓨터 시계와 어긋나도 맞게 비교된다.
// 게임 정보 대기열(infoQueue.ts)은 이것의 반대, 곧 7일이 지난 게임을 고른다. 그래서 두 곳의 기준이 같다.
// async와 await: DB 응답처럼 시간이 걸리는 일을 기다렸다가 다음 줄로 넘어가게 한다.
// 쿼리 속 ?는 값이 들어갈 빈자리다. 뒤의 목록 값이 차례로 들어간다
async function readGame(appId: number): Promise<RowDataPacket | null> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT g.steam_app_id, g.title, g.type, g.release_date, g.banner_url,
            g.steam_review_score, g.steam_review_count,
            g.itad_checked_at > NOW() - INTERVAL ${INFO_DAYS} DAY AS info_fresh,
            ${DEAL_COLUMNS}
       FROM game g
       LEFT JOIN discounted_game d ON d.itad_game_id = g.itad_game_id AND ${ON_SALE}
      WHERE g.steam_app_id = ?`,
    [appId],
  );
  return rows.length > 0 ? rows[0] : null;
}

// 이 사용자에게 이 게임의 매칭 포인트를 계산한다. 추천 SQL을 이 게임 하나만으로(@app) 실행한다.
// ③ 맞춤 추천의 항목과 이름도 계산 규칙도 같다.
// 다만 이미 가진 게임이나 검증된 게임이 아닌 게임도 점수를 준다.
// 할인 조건은 넘기지 않는다. 그래서 맞춤 추천에서 "할인하는 게임만 보기"를 켰는지와 상관없이 같은 점수가 나온다.
// 다음 경우에는 null이다.
// - 없는 사용자다
// - 취향 태그가 0개, 곧 아직 취향을 알 수 없는 사용자다. 게임 정보가 덜 채워졌거나 플레이 기록이 없을 때다
async function matchFor(userId: number, appId: number) {
  const [users] = await db.query<RowDataPacket[]>('SELECT 1 FROM steam_user WHERE user_id = ?', [userId]);
  if (users.length === 0) return null;
  const [r] = await runRecommendQuery({ userId, priority: 'MATCH', app: appId, page: 1 });
  if (r === undefined || r.taste_tags === 0) return null;
  return {
    recPoint: r.rec_point,
    matchPoint: r.match_point,
    tagPoint: r.tag_pt,
    companyPoint: r.company_pt,
    discountBonus: r.discount_bonus,
    reasons: toReasons(r),
  };
}

// req는 화면이 보낸 요청, res는 돌려줄 응답이다
gamesRouter.get('/games/:appId', async (req, res) => {
  // 주소의 {appId}는 게임의 Steam 앱 번호다. 숫자가 아니면 400 BAD_APP_ID로 답한다
  const appId = parseId(req.params.appId, 'BAD_APP_ID', '게임 번호(appId)는 숫자여야 합니다.');
  // userId는 보내지 않아도 된다. 보내면 owned, wishlisted, match를 채우고, 안 보내면 셋 다 null이다
  const userId = req.query.userId === undefined ? null : parseUserId(req.query.userId);

  let g = appId <= MAX_APP_ID ? await readGame(appId) : null;
  if (g === null) {
    // 우리 DB에 없는 게임이면 ITAD에서 찾아 넣는다.
    // - ITAD 키가 없거나 ITAD에도 없는 게임이면 404 GAME_NOT_FOUND로 답한다
    // - ITAD가 답하지 않거나 일시적인 오류를 주면 502 ITAD_ERROR로 답한다.
    //   502는 "이 서버가 다른 서비스에서 제대로 된 답을 받지 못했다"는 HTTP 상태 코드다
    if (!hasItadKey() || appId > MAX_APP_ID) throw gameNotFound();
    const result = await fetchGameInfo(appId);
    // 방금 저장한 게임을 DB에서 다시 읽는다. 결과가 실패여도 읽어 보는 것은,
    // 같은 게임을 거의 동시에 연 다른 요청이 먼저 넣어 두었을 수 있기 때문이다
    g = await readGame(appId);
    if (g === null) {
      if (result === 'failed') {
        throw new ApiError(502, 'ITAD_ERROR', 'ITAD에서 게임 정보를 받지 못했습니다. 잠시 후 다시 시도해 주세요.');
      }
      throw gameNotFound();
    }
  } else if (g.info_fresh !== 1 && hasItadKey()) {
    // 게임 정보를 받은 적이 없거나 받은 지 7일이 지났으면 ITAD에서 다시 받는다.
    // 다시 받기에 실패하거나 ITAD에 없는 게임이면, 오류를 내지 않고 DB에 있던 값을 그대로 보여 준다
    if ((await fetchGameInfo(appId)) === 'saved') g = (await readGame(appId)) ?? g;
  }

  // Promise.all은 여러 일을 동시에 시작하고, 모두 끝날 때까지 기다린다.
  // 아래 네 가지는 서로 기다릴 필요가 없어서 함께 시작한다.
  // 게임 정보 받기가 끝난 뒤라서, 매칭 포인트는 새로 채운 태그와 회사로 계산된다
  const [[tagRows], [companyRows], mine, match] = await Promise.all([
    db.query<RowDataPacket[]>(
      `SELECT t.tag_name FROM game_tag gt JOIN tag t ON t.tag_id = gt.tag_id
        WHERE gt.steam_app_id = ? ORDER BY t.tag_name`,
      [appId],
    ),
    db.query<RowDataPacket[]>(
      `SELECT c.company_name, gc.role FROM game_company gc JOIN company c ON c.company_id = gc.company_id
        WHERE gc.steam_app_id = ? ORDER BY c.company_name`,
      [appId],
    ),
    // 이 사용자가 가졌는지, 위시리스트에 넣었는지 본다. 없는 사용자면 둘 다 false다
    userId === null
      ? null
      : db.query<RowDataPacket[]>(
          `SELECT EXISTS (SELECT 1 FROM owned_game WHERE user_id = ? AND steam_app_id = ?) AS owned,
                  EXISTS (SELECT 1 FROM wishlist   WHERE user_id = ? AND steam_app_id = ?) AS wishlisted`,
          [userId, appId, userId, appId],
        ),
    userId === null ? null : matchFor(userId, appId),
  ]);
  const flags = mine === null ? null : mine[0][0];

  // 명세서 ⑥ 게임 상세의 응답 모양으로 옮긴다
  const review = toReview(g);
  res.json({
    appId: g.steam_app_id,
    title: g.title,
    type: g.type,
    releaseDate: g.release_date, // '2024-05-06' 같은 글자다. 모르면 null이다
    bannerUrl: g.banner_url,
    storeUrl: `https://store.steampowered.com/app/${g.steam_app_id}/`,
    review,
    // 검증된 게임인지다. 리뷰 긍정 80% 이상이고 리뷰가 500개 이상이면 true다
    verified: review !== null && review.score >= MIN_SCORE && review.count >= MIN_REVIEWS,
    tags: tagRows.map((t) => t.tag_name),
    developers: companyRows.filter((c) => c.role === 'DEVELOPER').map((c) => c.company_name),
    publishers: companyRows.filter((c) => c.role === 'PUBLISHER').map((c) => c.company_name),
    deal: toDeal(g),
    owned: flags === null ? null : flags.owned === 1,
    wishlisted: flags === null ? null : flags.wishlisted === 1,
    match, // userId를 안 보냈거나, 없는 사용자이거나, 취향을 아직 모르면 null이다
  });
});
