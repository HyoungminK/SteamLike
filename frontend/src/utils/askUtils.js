// 자연어 질문 응답을 화면용 게임 카드 데이터로 정규화한다.
// 현재 백엔드 계약에서는 games가 게임 카드의 기본 데이터이며,
// columns/rows는 질문 SQL의 추가 결과와 부가 정보를 제공한다.

const firstPresent = (...values) =>
  values.find((value) => value !== undefined && value !== null && value !== '');

const toNumberOrNull = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const toBooleanOrNull = (value) => {
  if (value === true || value === 1) return true;
  if (value === false || value === 0 || value === null || value === undefined || value === '') {
    return value === null || value === undefined || value === '' ? null : false;
  }

  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'y'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'n'].includes(normalized)) return false;
  return null;
};

const splitTags = (value) => {
  if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter(Boolean);
  if (typeof value !== 'string' || !value.trim()) return [];

  const text = value.trim();
  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return parsed.map((item) => String(item).trim()).filter(Boolean);
    } catch {
      // JSON 배열이 아니면 아래 구분자 방식으로 처리한다.
    }
  }

  return text.split(/[,·|/]/).map((item) => item.trim()).filter(Boolean);
};

const normalizeKoreanSupport = (value, columnName = '') => {
  const booleanValue = toBooleanOrNull(value);
  if (booleanValue !== null) return booleanValue;

  const normalizedColumn = String(columnName).trim().toLowerCase();
  if (normalizedColumn.includes('language') || normalizedColumn === 'korean') {
    const text = typeof value === 'string' ? value : '';
    if (/korean|한국어|koreana/i.test(text)) return true;
    if (text.trim()) return false;
  }

  if (typeof value === 'string' && /korean|한국어|koreana/i.test(value)) return true;
  return null;
};

const normalizeDeal = (preferredDeal, fallbackDeal, preferredSource = {}, fallbackSource = {}) => {
  const preferred = preferredDeal && typeof preferredDeal === 'object' ? preferredDeal : {};
  const fallback = fallbackDeal && typeof fallbackDeal === 'object' ? fallbackDeal : {};

  if (Object.keys(preferred).length === 0 && Object.keys(fallback).length === 0) return null;

  const merged = { ...fallback, ...preferred };
  const expiresAt = firstPresent(
    preferred.expiresAt,
    preferred.expires_at,
    fallback.expiresAt,
    fallback.expires_at,
    preferredSource.expiresAt,
    preferredSource.expires_at,
    fallbackSource.expiresAt,
    fallbackSource.expires_at,
  ) ?? null;

  const regularPrice = toNumberOrNull(firstPresent(
    preferred.regularPrice,
    preferred.regular_price,
    fallback.regularPrice,
    fallback.regular_price,
  ));
  const salePrice = toNumberOrNull(firstPresent(
    preferred.salePrice,
    preferred.sale_price,
    fallback.salePrice,
    fallback.sale_price,
  ));
  const discountRate = toNumberOrNull(firstPresent(
    preferred.discountRate,
    preferred.discount_rate,
    fallback.discountRate,
    fallback.discount_rate,
  ));
  const isLowest = toBooleanOrNull(firstPresent(
    preferred.isLowest,
    preferred.is_lowest,
    fallback.isLowest,
    fallback.is_lowest,
  )) ?? false;

  return {
    ...merged,
    regularPrice,
    salePrice,
    discountRate,
    isLowest,
    expiresAt,
    dealUrl: firstPresent(preferred.dealUrl, preferred.deal_url, fallback.dealUrl, fallback.deal_url) ?? null,
  };
};

// SQL rows/columns를 기존 카드 형식으로 변환한다.
// 일반 게임 태그(tags)와 실제 취향 매칭 태그(matched_tags)는 별도 필드로 유지한다.
const parseAskRows = (response) => {
  const columns = Array.isArray(response?.columns) ? response.columns : [];
  const rows = Array.isArray(response?.rows) ? response.rows : [];
  if (columns.length === 0 || rows.length === 0) return [];

  const normalizedColumns = columns.map((column) => String(column).trim().toLowerCase());
  const findColumnIndex = (candidates) => normalizedColumns.findIndex((column) => candidates.includes(column));

  const appIdIndex = findColumnIndex(['steam_app_id', 'appid', 'app_id']);
  const titleKrIndex = findColumnIndex(['titlekr', 'title_kr']);
  const titleIndex = findColumnIndex(['title', 'name']);
  const matureIndex = findColumnIndex(['mature', 'is_mature']);
  if (appIdIndex === -1 && titleIndex === -1 && titleKrIndex === -1) return [];

  const bannerIndex = findColumnIndex(['banner_url', 'bannerurl']);
  const salePriceIndex = findColumnIndex(['sale_price', 'saleprice', 'price']);
  const regularPriceIndex = findColumnIndex(['regular_price', 'regularprice']);
  const discountRateIndex = findColumnIndex(['discount_rate', 'discountrate', 'discount']);
  const isLowestIndex = findColumnIndex(['is_lowest', 'islowest']);
  const expiresAtIndex = findColumnIndex(['expires_at', 'expiresat']);
  const scoreIndex = findColumnIndex(['rec_point', 'recpoint', 'match_point', 'matchpoint', 'score']);
  const tagPointIndex = findColumnIndex(['tag_point', 'tagpoint']);
  const companyPointIndex = findColumnIndex(['company_point', 'companypoint']);
  const discountBonusIndex = findColumnIndex(['discount_bonus', 'discountbonus']);
  const matchedTagsIndex = findColumnIndex(['matched_tags', 'matchedtags']);
  const tagsIndex = findColumnIndex(['tags', 'game_tags', 'genre_tags', 'tag_list']);
  const reviewScoreIndex = findColumnIndex(['steam_review_score', 'review_score']);
  const reviewCountIndex = findColumnIndex(['steam_review_count', 'review_count']);
  const koreanIndex = findColumnIndex([
    'supports_kr',
    'supportskr',
    'korean_supported',
    'koreansupported',
    'supports_korean',
    'is_korean',
    'korean',
    'supported_languages',
  ]);

  const usedIndices = new Set([
    appIdIndex, titleKrIndex, titleIndex, matureIndex, bannerIndex,
    salePriceIndex, regularPriceIndex, discountRateIndex, isLowestIndex,
    expiresAtIndex, scoreIndex, tagPointIndex, companyPointIndex,
    discountBonusIndex, matchedTagsIndex, tagsIndex, reviewScoreIndex,
    reviewCountIndex, koreanIndex,
  ].filter((index) => index !== -1));

  return rows.map((row, rowIndex) => {
    const cells = Array.isArray(row) ? row : columns.map((column) => row?.[column]);
    const appId = toNumberOrNull(appIdIndex !== -1 ? cells[appIdIndex] : null);
    const titleKr = titleKrIndex !== -1 && cells[titleKrIndex] != null ? String(cells[titleKrIndex]).trim() : '';
    const rawTitle = titleIndex !== -1 && cells[titleIndex] != null ? String(cells[titleIndex]).trim() : '';
    const title = (/[가-힣]/.test(titleKr) ? titleKr : '') || rawTitle || titleKr ||
      (appId != null ? `Steam App ${appId}` : `게임 ${rowIndex + 1}`);

    const salePrice = toNumberOrNull(salePriceIndex !== -1 ? cells[salePriceIndex] : null);
    const regularPrice = toNumberOrNull(regularPriceIndex !== -1 ? cells[regularPriceIndex] : null);
    const discountRate = toNumberOrNull(discountRateIndex !== -1 ? cells[discountRateIndex] : null);
    const computedRegular = regularPrice != null
      ? regularPrice
      : salePrice != null && discountRate != null && discountRate > 0 && discountRate < 100
        ? Math.round(salePrice / (1 - discountRate / 100))
        : null;
    const hasDeal = (discountRate != null && discountRate > 0) ||
      (salePrice != null && computedRegular != null && computedRegular > salePrice);

    const deal = hasDeal ? {
      discountRate: discountRate != null
        ? discountRate
        : computedRegular && salePrice != null
          ? Math.round(((computedRegular - salePrice) / computedRegular) * 100)
          : 0,
      regularPrice: computedRegular,
      salePrice,
      isLowest: toBooleanOrNull(isLowestIndex !== -1 ? cells[isLowestIndex] : null) ?? false,
      expiresAt: expiresAtIndex !== -1 ? cells[expiresAtIndex] ?? null : null,
    } : null;

    const extraNotes = [];
    columns.forEach((column, columnIndex) => {
      if (usedIndices.has(columnIndex)) return;
      const value = cells[columnIndex];
      if (value !== null && value !== undefined && String(value).trim() !== '') {
        extraNotes.push({ label: String(column), value: String(value) });
      }
    });

    const reviewScore = toNumberOrNull(reviewScoreIndex !== -1 ? cells[reviewScoreIndex] : null);
    const reviewCount = toNumberOrNull(reviewCountIndex !== -1 ? cells[reviewCountIndex] : null);
    if (reviewScore != null) {
      extraNotes.unshift({
        label: 'Steam 평가',
        value: reviewCount != null
          ? `긍정 ${reviewScore}% (${reviewCount.toLocaleString()}개)`
          : `긍정 ${reviewScore}%`,
      });
    }

    const koreanColumnName = koreanIndex !== -1 ? normalizedColumns[koreanIndex] : '';

    return {
      appId,
      titleKr: titleKr || null,
      title,
      mature: toBooleanOrNull(matureIndex !== -1 ? cells[matureIndex] : null),
      supportsKr: normalizeKoreanSupport(koreanIndex !== -1 ? cells[koreanIndex] : null, koreanColumnName),
      bannerUrl: bannerIndex !== -1 && cells[bannerIndex] ? String(cells[bannerIndex]) : null,
      deal,
      plainPrice: !deal && salePrice != null ? salePrice : !deal && regularPrice != null ? regularPrice : null,
      recPoint: toNumberOrNull(scoreIndex !== -1 ? cells[scoreIndex] : null),
      tagPoint: toNumberOrNull(tagPointIndex !== -1 ? cells[tagPointIndex] : null),
      companyPoint: toNumberOrNull(companyPointIndex !== -1 ? cells[companyPointIndex] : null),
      discountBonus: toNumberOrNull(discountBonusIndex !== -1 ? cells[discountBonusIndex] : null),
      matchedTags: splitTags(matchedTagsIndex !== -1 ? cells[matchedTagsIndex] : null),
      tags: splitTags(tagsIndex !== -1 ? cells[tagsIndex] : null),
      extraNotes,
    };
  });
};

const normalizeCard = (rawGame, rowItem = {}) => {
  const game = rawGame && typeof rawGame === 'object' ? rawGame : {};
  const appIdValue = firstPresent(game.appId, game.steam_app_id, game.app_id, rowItem.appId);
  const appId = toNumberOrNull(appIdValue);

  const titleKr = firstPresent(game.titleKr, game.title_kr, rowItem.titleKr) ?? null;
  const baseTitle = firstPresent(game.title, game.name, rowItem.title);
  const title = (typeof titleKr === 'string' && /[가-힣]/.test(titleKr) ? titleKr : null) ||
    baseTitle || (appId != null ? `Steam App ${appId}` : '이름 없는 게임');

  return {
    ...rowItem,
    ...game,
    appId,
    titleKr,
    title,
    mature: firstPresent(game.mature, game.is_mature, rowItem.mature) ?? null,
    supportsKr: firstPresent(game.supportsKr, game.supports_kr, rowItem.supportsKr) ?? null,
    bannerUrl: firstPresent(game.bannerUrl, game.banner_url, rowItem.bannerUrl) ?? null,
    deal: normalizeDeal(game.deal, rowItem.deal, game, rowItem),
    plainPrice: firstPresent(game.plainPrice, game.plain_price, rowItem.plainPrice) ?? null,
    recPoint: toNumberOrNull(firstPresent(
      game.recPoint,
      game.matchPoint,
      game.match_point,
      game.match?.matchPoint,
      rowItem.recPoint,
    )),
    tagPoint: toNumberOrNull(firstPresent(game.tagPoint, game.tag_point, rowItem.tagPoint)),
    companyPoint: toNumberOrNull(firstPresent(game.companyPoint, game.company_point, rowItem.companyPoint)),
    discountBonus: toNumberOrNull(firstPresent(game.discountBonus, game.discount_bonus, rowItem.discountBonus)),
    // Backend games[].tags는 일반 게임 태그다. 취향 매칭 태그와 섞지 않는다.
    tags: splitTags(firstPresent(game.tags, game.gameTags, rowItem.tags)),
    matchedTags: splitTags(firstPresent(game.matchedTags, game.matched_tags, rowItem.matchedTags)),
    extraNotes: Array.isArray(game.extraNotes)
      ? game.extraNotes
      : Array.isArray(rowItem.extraNotes) ? rowItem.extraNotes : [],
    owned: firstPresent(game.owned, rowItem.owned) ?? null,
    wishlisted: firstPresent(game.wishlisted, rowItem.wishlisted) ?? null,
    review: firstPresent(game.review, rowItem.review) ?? null,
    verified: firstPresent(game.verified, rowItem.verified) ?? null,
    match: firstPresent(game.match, rowItem.match) ?? null,
  };
};

const mergeAskGameCards = (games, rowItems) => {
  const rowMap = new Map(
    (rowItems || [])
      .filter((item) => item?.appId != null)
      .map((item) => [String(item.appId), item]),
  );

  return games.map((game) => {
    const rawId = game?.appId ?? game?.steam_app_id ?? game?.app_id;
    const rowItem = rawId != null ? rowMap.get(String(rawId)) || {} : {};
    return normalizeCard(game, rowItem);
  });
};

// 게임 카드 우선순위: 현재 백엔드 games -> 구버전 items -> SQL rows/columns.
export const parseAskGames = (response) => {
  if (!response || typeof response !== 'object') return null;

  const rowItems = parseAskRows(response);
  if (Array.isArray(response.games) && response.games.length > 0) {
    return mergeAskGameCards(response.games, rowItems || []);
  }

  if (Array.isArray(response.items)) {
    return response.items.map((item) => normalizeCard(item));
  }

  return Array.isArray(rowItems) && rowItems.length > 0 ? rowItems : null;
};
