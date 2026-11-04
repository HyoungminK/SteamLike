import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { db } from './db';
import { ApiError } from './errors';
import { fetchGameInfo, hasItadKey, INFO_DAYS } from './itad';
import { runRecommendQuery, toReasons } from './recommend';
import { COUNTRY, DEAL_COLUMNS, MIN_REVIEWS, MIN_SCORE, parseId, parseUserId, toDeal, toReview } from './shapes';

// ⑥ 게임 상세: GET /games/{appId} (docs/api.md ⑥)
export const gamesRouter = Router();

const MAX_APP_ID = 4294967295; // game.steam_app_id는 INT UNSIGNED

const gameNotFound = () => new ApiError(404, 'GAME_NOT_FOUND', '그런 게임이 없습니다.');

// 게임 한 줄. info_fresh: 정보를 받은 지 INFO_DAYS(7)일 안이면 1 (판단은 DB의 NOW()로, 저장된 시각과 같은 시계)
// 대기열(infoQueue.ts)의 "오래된 게임"은 이것의 반대(INFO_DAYS일 이상 지남)라서 둘이 같은 경계를 쓴다
async function readGame(appId: number): Promise<RowDataPacket | null> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT g.steam_app_id, g.title, g.type, g.release_date, g.banner_url,
            g.steam_review_score, g.steam_review_count,
            g.itad_checked_at > NOW() - INTERVAL ${INFO_DAYS} DAY AS info_fresh,
            ${DEAL_COLUMNS}
       FROM game g
       LEFT JOIN discounted_game d ON d.itad_game_id = g.itad_game_id AND d.country_code = ?
      WHERE g.steam_app_id = ?`,
    [COUNTRY, appId],
  );
  return rows.length > 0 ? rows[0] : null;
}

// 이 사용자에게 이 게임의 매칭 포인트: 03을 이 게임 하나로(@app) 실행한다. ③ 항목과 같은 이름, 같은 규칙
// 가진 게임이나 검증 기준 미달 게임도 준다. 없는 사용자이거나 취향 태그가 0개(취향을 아직 모름)면 null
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

gamesRouter.get('/games/:appId', async (req, res) => {
  const appId = parseId(req.params.appId, 'BAD_APP_ID', '게임 번호(appId)는 숫자여야 합니다.');
  // userId는 꼭 보내지 않아도 된다. 보내면 owned·wishlisted·match를 채운다
  const userId = req.query.userId === undefined ? null : parseUserId(req.query.userId);

  let g = appId <= MAX_APP_ID ? await readGame(appId) : null;
  if (g === null) {
    // game에 없으면 ITAD에서 찾아 넣는다. ITAD 키가 없거나 ITAD에도 없으면 404, ITAD 호출이 실패하면 502
    if (!hasItadKey() || appId > MAX_APP_ID) throw gameNotFound();
    const result = await fetchGameInfo(appId);
    g = await readGame(appId); // 그사이 다른 요청이 넣었으면 그 줄을 쓴다
    if (g === null) {
      if (result === 'failed') {
        throw new ApiError(502, 'ITAD_ERROR', 'ITAD에서 게임 정보를 받지 못했습니다. 잠시 후 다시 시도해 주세요.');
      }
      throw gameNotFound();
    }
  } else if (g.info_fresh !== 1 && hasItadKey()) {
    // 정보를 받은 적이 없거나 7일이 지났으면 다시 받는다. 실패하거나 ITAD에 없으면 있던 값을 그대로 준다
    if ((await fetchGameInfo(appId)) === 'saved') g = (await readGame(appId)) ?? g;
  }

  // 여기부터는 게임 정보 받기가 끝난 뒤라, 새로 채운 태그·회사로 매칭 포인트를 계산한다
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
    // 없는 사용자 번호면 둘 다 false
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

  const review = toReview(g);
  res.json({
    appId: g.steam_app_id,
    title: g.title,
    type: g.type,
    releaseDate: g.release_date, // dateStrings: ['DATE'] → 'YYYY-MM-DD' 또는 null
    bannerUrl: g.banner_url,
    storeUrl: `https://store.steampowered.com/app/${g.steam_app_id}/`,
    review,
    verified: review !== null && review.score >= MIN_SCORE && review.count >= MIN_REVIEWS,
    tags: tagRows.map((t) => t.tag_name),
    developers: companyRows.filter((c) => c.role === 'DEVELOPER').map((c) => c.company_name),
    publishers: companyRows.filter((c) => c.role === 'PUBLISHER').map((c) => c.company_name),
    deal: toDeal(g),
    owned: flags === null ? null : flags.owned === 1,
    wishlisted: flags === null ? null : flags.wishlisted === 1,
    match, // userId를 안 보냈거나, 없는 사용자이거나, 취향을 아직 모르면 null
  });
});
