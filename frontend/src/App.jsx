import React, { useState, useEffect, useRef, useEffectEvent } from 'react';
import './App.css';
import {
  enterSteamUser,
  refreshSteamUser,
  getRecommendations,
  getWishlist,
  getDeals,
  getGameDetail,
  askQuestion,
  getUserLibrary,
  steamLoginUrl,
  searchGames,
} from './api';

// titleKr에 한글이 존재하는 경우 한글 제목 우선 반환, 없으면 영문 제목 반환
function getDisplayTitle(item, fallback = '') {
  if (!item) return fallback;
  if (typeof item.titleKr === 'string' && /[가-힣]/.test(item.titleKr)) {
    return item.titleKr.trim();
  }
  const base = item.title ?? item.name ?? fallback;
  return typeof base === 'string' ? base.trim() : String(base || fallback);
}

// DB mature 값 기반 성인 게임 판별
function isMatureGame(item) {
  if (!item || typeof item !== 'object') return false;
  const raw = item.mature;
  if (raw === true || raw === 1 || raw === '1' || raw === 'true') return true;
  if (raw === false || raw === 0 || raw === '0' || raw === 'false' || raw == null) return false;
  return Boolean(raw);
}

// 백엔드 응답(supportsKr 등) 기반 한국어 지원 여부 판별
function isKoreanSupported(item) {
  if (!item || typeof item !== 'object') return false;
  const raw =
    item.supportsKr ??
    item.supports_kr ??
    item.koreanSupported ??
    item.supportsKorean ??
    item.isKorean ??
    item.korean ??
    item.korean_supported ??
    item.is_korean;

  if (raw === true || raw === 1 || raw === '1' || raw === 'true') return true;
  if (raw === false || raw === 0 || raw === '0' || raw === 'false' || raw == null) return false;

  const langs = item.supportedLanguages ?? item.supported_languages ?? item.languages;
  if (Array.isArray(langs)) {
    return langs.some((l) => /korean|한국어|koreana/i.test(String(l)));
  }
  if (typeof langs === 'string' && langs.trim()) {
    return /korean|한국어|koreana/i.test(langs);
  }
  return false;
}

// 게임 설명 텍스트 정제
function getCleanDescription(detail) {
  if (!detail) return '';
  const raw = detail.descPreview ?? detail.description ?? '';
  if (typeof raw !== 'string' || !raw.trim()) return '';
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// 게임 배너 컴포넌트 (Fallback 헤더 및 에러 처리)
function GameBanner({ appId, title, bannerUrl, className = 'cover-img' }) {
  const [imgSrc, setImgSrc] = useState(
    bannerUrl || (appId ? `https://cdn.akamai.steamstatic.com/steam/apps/${appId}/header.jpg` : null)
  );
  const [isFailed, setIsFailed] = useState(!imgSrc);

  useEffect(() => {
    const primary = bannerUrl || (appId ? `https://cdn.akamai.steamstatic.com/steam/apps/${appId}/header.jpg` : null);
    setImgSrc(primary);
    setIsFailed(!primary);
  }, [bannerUrl, appId]);

  const handleError = () => {
    if (bannerUrl && appId && imgSrc !== `https://cdn.akamai.steamstatic.com/steam/apps/${appId}/header.jpg`) {
      setImgSrc(`https://cdn.akamai.steamstatic.com/steam/apps/${appId}/header.jpg`);
    } else {
      setIsFailed(true);
    }
  };

  if (isFailed) {
    const firstChar = title ? title.trim().charAt(0).toUpperCase() : '?';
    return (
      <div className="cover-fallback">
        <span className="fallback-char">{firstChar}</span>
        <span className="fallback-title">{title}</span>
      </div>
    );
  }

  return (
    <img
      src={imgSrc}
      alt={title}
      className={className}
      onError={handleError}
    />
  );
}

export default function App() {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [view, setView] = useState('start');
  const [userInfo, setUserInfo] = useState(null);

  const [steamInputText, setSteamInputText] = useState('');
  const [headerLoginInput, setHeaderLoginInput] = useState('');

  // 우측 상단 전체 게임 검색 상태
  const [globalSearchText, setGlobalSearchText] = useState('');
  const [globalSearchResults, setGlobalSearchResults] = useState([]);
  const [globalSearchSource, setGlobalSearchSource] = useState('');
  const [globalSearchLoading, setGlobalSearchLoading] = useState(false);
  const [globalSearchMoreLoading, setGlobalSearchMoreLoading] = useState(false);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const globalSearchRef = useRef(null);

  // 연령 제한(성인 게임 숨김) 체크박스 상태
  const [ageRestricted, setAgeRestricted] = useState(() => {
    try {
      return localStorage.getItem('steamjoa_age_restricted') === 'true';
    } catch {
      return false;
    }
  });

  const [isDarkMode, setIsDarkMode] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [toastShow, setToastShow] = useState(false);

  // 상세 모달 상태
  const [selectedAppId, setSelectedAppId] = useState(null);
  const [selectedGameDetail, setSelectedGameDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);

  // 맞춤 추천 상태
  const [priority, setPriority] = useState('MATCH');
  const [onlyDiscounted, setOnlyDiscounted] = useState(false);
  const [recPage, setRecPage] = useState(1);
  const [recTotal, setRecTotal] = useState(0);
  const [recommendItems, setRecommendItems] = useState([]);
  const [fallbackDeals, setFallbackDeals] = useState([]);

  // 할인 목록 상태
  const [dealsItems, setDealsItems] = useState([]);
  const [dealsTotal, setDealsTotal] = useState(0);
  const [dealsLimit] = useState(20);
  const [dealsOffset, setDealsOffset] = useState(0);
  const [fQInput, setFQInput] = useState('');
  const [fQDebounced, setFQDebounced] = useState('');
  const [fTag, setFTag] = useState('');
  const [fMaxPrice, setFMaxPrice] = useState('');
  const [fMinCut, setFMinCut] = useState(0);
  const [fSort, setFSort] = useState('discount');

  // 위시리스트 상태
  const [wishlistItems, setWishlistItems] = useState([]);

  // 내 게임 상태
  const [libSort, setLibSort] = useState('PLAYTIME');
  const [libPage, setLibPage] = useState(1);
  const [libTotal, setLibTotal] = useState(0);
  const [libItems, setLibItems] = useState([]);
  const [recentPlaytimeItems, setRecentPlaytimeItems] = useState([]);
  const [libTasteTags, setLibTasteTags] = useState([]);

  // 자연어 질문 상태
  const [askText, setAskText] = useState('');
  const [askLoading, setAskLoading] = useState(false);
  const [askSubmittedQuery, setAskSubmittedQuery] = useState('');
  const [askRes, setAskRes] = useState(null);
  const [askDetailMap, setAskDetailMap] = useState({});
  const [askError, setAskError] = useState('');

  // 로그인 화면 여부 (로그인 후 화면에서만 전체 게임 검색 · 연령 제한 버튼 노출)
  const isLoginScreen = !isLoggedIn || view === 'start';

  useEffect(() => {
    if (isLoginScreen) {
      setGlobalSearchOpen(false);
    }
  }, [isLoginScreen]);

  const showToast = (text) => {
    setToastMsg(text);
    setToastShow(true);
    setTimeout(() => setToastShow(false), 2800);
  };

  const handleToggleAgeRestricted = () => {
    setAgeRestricted((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('steamjoa_age_restricted', String(next));
      } catch {}
      showToast(next ? '연령 제한이 켜졌습니다. 성인 게임을 숨깁니다.' : '연령 제한이 꺼졌습니다.');
      return next;
    });
  };

  const toggleDarkMode = () => {
    setIsDarkMode((prev) => !prev);
  };

  const fmtWon = (n) => (n == null ? '-' : `₩${Math.round(n).toLocaleString('ko-KR')}`);
  const fmtLeftText = (utcStr) => {
    if (!utcStr) return '종료일 미정';
    const diffMs = new Date(utcStr) - new Date();
    if (diffMs <= 0) return '할인 종료';
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
    return diffHours < 24 ? `${diffHours}시간 남음` : `${Math.floor(diffHours / 24)}일 남음`;
  };

  const getSteamStoreUrl = (appId) => `https://store.steampowered.com/app/${appId}`;

  const handleOpenSteamWishlist = () => {
    showToast('Steam 스토어를 열었습니다. 찜하거나 해제한 뒤 새로고침해 주세요.');
  };

  const extractSearchItems = (res) => {
    if (!res) return [];
    if (Array.isArray(res)) return res;
    if (Array.isArray(res.items)) return res.items;
    if (Array.isArray(res.games)) return res.games;
    return [];
  };

  // 상세 패널 추천 이유 목록 정규화
  const getDetailReasons = (detail) => {
    if (!detail) return [];
    const list = [];

    const rawReasons = detail.match?.reasons ?? detail.reasons;
    if (Array.isArray(rawReasons)) {
      rawReasons.forEach((r) => {
        if (typeof r === 'string' && r.trim()) list.push(r.trim());
        else if (r && typeof r === 'object') {
          const label = r.label || r.title || '';
          const val = r.value || r.text || '';
          if (label || val) list.push(label && val ? `${label}: ${val}` : label || val);
        }
      });
    } else if (rawReasons && typeof rawReasons === 'object') {
      if (Array.isArray(rawReasons.matchedTags) && rawReasons.matchedTags.length > 0) {
        list.push(`취향 태그: ${rawReasons.matchedTags.join(' · ')}`);
      }
      if (rawReasons.similarOwned) {
        list.push(`비슷한 내 게임: ${rawReasons.similarOwned}`);
      }
      if (rawReasons.recentOwned) {
        list.push(`최근 한 게임: ${rawReasons.recentOwned}`);
      }
      if (rawReasons.favoriteCompany) {
        list.push(`좋아하는 회사: ${rawReasons.favoriteCompany}`);
      }
    }

    return list;
  };

  // 상세 패널 개발사 문자열 정규화
  const getDevelopersText = (detail) => {
    if (!detail) return '';
    const devs = detail.developers ?? detail.developer;
    if (Array.isArray(devs)) return devs.filter(Boolean).join(', ');
    if (typeof devs === 'string') return devs.trim();
    return '';
  };

  // 자연어 질문 SQL 응답을 카드 데이터 형태로 변환
  const parseAskGames = (res) => {
    if (!res) return null;

    if (Array.isArray(res.items)) {
      return res.items;
    }

    const columns = Array.isArray(res.columns) ? res.columns : [];
    const rows = Array.isArray(res.rows) ? res.rows : [];
    if (columns.length === 0) return null;

    const normalizedCols = columns.map((c) => String(c).trim().toLowerCase());
    const findColIdx = (candidates) => normalizedCols.findIndex((c) => candidates.includes(c));

    const appIdIdx = findColIdx(['steam_app_id', 'appid', 'app_id']);
    const titleKrIdx = findColIdx(['titlekr', 'title_kr']);
    const titleIdx = findColIdx(['title', 'name']);
    const matureIdx = findColIdx(['mature', 'is_mature']);
    if (appIdIdx === -1 && titleIdx === -1 && titleKrIdx === -1) return null;

    const bannerIdx = findColIdx(['banner_url', 'bannerurl']);
    const salePriceIdx = findColIdx(['sale_price', 'saleprice', 'price']);
    const regularPriceIdx = findColIdx(['regular_price', 'regularprice']);
    const discountRateIdx = findColIdx(['discount_rate', 'discountrate', 'discount']);
    const isLowestIdx = findColIdx(['is_lowest', 'islowest']);
    const expiresAtIdx = findColIdx(['expires_at', 'expiresat']);
    const scoreIdx = findColIdx(['rec_point', 'recpoint', 'match_point', 'matchpoint', 'score']);
    const tagPointIdx = findColIdx(['tag_point', 'tagpoint']);
    const companyPointIdx = findColIdx(['company_point', 'companypoint']);
    const discountBonusIdx = findColIdx(['discount_bonus', 'discountbonus']);
    const tagsIdx = findColIdx(['matched_tags', 'matchedtags', 'tags']);
    const reviewScoreIdx = findColIdx(['steam_review_score', 'review_score']);
    const reviewCountIdx = findColIdx(['steam_review_count', 'review_count']);
    const koreanIdx = findColIdx([
      'supports_kr',
      'supportskr',
      'korean_supported',
      'koreansupported',
      'supports_korean',
      'is_korean',
      'korean',
      'supported_languages',
    ]);

    const usedIndices = new Set(
      [
        appIdIdx,
        titleKrIdx,
        titleIdx,
        matureIdx,
        bannerIdx,
        salePriceIdx,
        regularPriceIdx,
        discountRateIdx,
        isLowestIdx,
        expiresAtIdx,
        scoreIdx,
        tagPointIdx,
        companyPointIdx,
        discountBonusIdx,
        tagsIdx,
        reviewScoreIdx,
        reviewCountIdx,
        koreanIdx,
      ].filter((idx) => idx !== -1)
    );

    const toNumOrNull = (val) => {
      if (val === null || val === undefined || val === '') return null;
      const n = Number(val);
      return Number.isNaN(n) ? null : n;
    };

    return rows.map((row, rowIdx) => {
      const cells = Array.isArray(row) ? row : columns.map((col) => row?.[col]);
      const rawAppId = appIdIdx !== -1 ? toNumOrNull(cells[appIdIdx]) : null;
      const rawTitleKr = titleKrIdx !== -1 && cells[titleKrIdx] != null ? String(cells[titleKrIdx]).trim() : '';
      const rawTitle = titleIdx !== -1 && cells[titleIdx] != null ? String(cells[titleIdx]).trim() : '';
      const title =
        (/[가-힣]/.test(rawTitleKr) ? rawTitleKr : '') ||
        rawTitle ||
        rawTitleKr ||
        (rawAppId != null ? `Steam App ${rawAppId}` : `게임 ${rowIdx + 1}`);
      const matureVal = matureIdx !== -1 ? cells[matureIdx] : null;
      const koreanVal = koreanIdx !== -1 ? cells[koreanIdx] : null;
      const bannerUrl = bannerIdx !== -1 && cells[bannerIdx] ? String(cells[bannerIdx]) : null;

      const salePrice = salePriceIdx !== -1 ? toNumOrNull(cells[salePriceIdx]) : null;
      const regularPrice = regularPriceIdx !== -1 ? toNumOrNull(cells[regularPriceIdx]) : null;
      const discountRate = discountRateIdx !== -1 ? toNumOrNull(cells[discountRateIdx]) : null;
      const isLowest = isLowestIdx !== -1 ? Boolean(cells[isLowestIdx]) : false;
      const expiresAt = expiresAtIdx !== -1 && cells[expiresAtIdx] ? String(cells[expiresAtIdx]) : null;

      const computedRegular =
        regularPrice != null
          ? regularPrice
          : salePrice != null && discountRate != null && discountRate > 0 && discountRate < 100
            ? Math.round(salePrice / (1 - discountRate / 100))
            : null;

      const hasDeal =
        (discountRate != null && discountRate > 0) ||
        (salePrice != null && computedRegular != null && computedRegular > salePrice);

      const deal = hasDeal
        ? {
            discountRate:
              discountRate != null
                ? discountRate
                : computedRegular && salePrice != null
                  ? Math.round(((computedRegular - salePrice) / computedRegular) * 100)
                  : 0,
            regularPrice: computedRegular,
            salePrice,
            isLowest,
            expiresAt,
          }
        : null;

      const rawTags = tagsIdx !== -1 ? cells[tagsIdx] : null;
      const matchedTags = Array.isArray(rawTags)
        ? rawTags.map(String).filter(Boolean)
        : typeof rawTags === 'string' && rawTags.trim()
          ? rawTags.split(/[,·|/]/).map((s) => s.trim()).filter(Boolean)
          : [];

      const extraNotes = [];
      columns.forEach((col, cIdx) => {
        if (usedIndices.has(cIdx)) return;
        const val = cells[cIdx];
        if (val !== null && val !== undefined && String(val).trim() !== '') {
          extraNotes.push({ label: String(col), value: String(val) });
        }
      });

      const reviewScore = reviewScoreIdx !== -1 ? toNumOrNull(cells[reviewScoreIdx]) : null;
      const reviewCount = reviewCountIdx !== -1 ? toNumOrNull(cells[reviewCountIdx]) : null;
      if (reviewScore != null) {
        extraNotes.unshift({
          label: 'Steam 평가',
          value: reviewCount != null ? `긍정 ${reviewScore}% (${reviewCount.toLocaleString()}개)` : `긍정 ${reviewScore}%`,
        });
      }

      return {
        appId: rawAppId,
        titleKr: rawTitleKr || null,
        title,
        mature: matureVal,
        supportsKr: koreanVal,
        bannerUrl,
        deal,
        plainPrice: !deal && salePrice != null ? salePrice : !deal && regularPrice != null ? regularPrice : null,
        recPoint: scoreIdx !== -1 ? toNumOrNull(cells[scoreIdx]) : null,
        tagPoint: tagPointIdx !== -1 ? toNumOrNull(cells[tagPointIdx]) : null,
        companyPoint: companyPointIdx !== -1 ? toNumOrNull(cells[companyPointIdx]) : null,
        discountBonus: discountBonusIdx !== -1 ? toNumOrNull(cells[discountBonusIdx]) : null,
        matchedTags,
        extraNotes,
      };
    });
  };

  // 상단 검색창 디바운스 조회
  useEffect(() => {
    if (isLoginScreen) {
      setGlobalSearchResults([]);
      setGlobalSearchSource('');
      setGlobalSearchLoading(false);
      return;
    }

    const trimmed = globalSearchText.trim();
    if (!trimmed) {
      setGlobalSearchResults([]);
      setGlobalSearchSource('');
      setGlobalSearchLoading(false);
      return;
    }

    setGlobalSearchLoading(true);
    const timer = setTimeout(() => {
      searchGames(trimmed, { limit: 15, userId: userInfo?.userId ?? null })
        .then((res) => {
          setGlobalSearchResults(extractSearchItems(res));
          setGlobalSearchSource(res.source || '');
          setGlobalSearchOpen(true);
        })
        .catch(() => {
          setGlobalSearchResults([]);
          setGlobalSearchSource('');
        })
        .finally(() => {
          setGlobalSearchLoading(false);
        });
    }, 250);

    return () => clearTimeout(timer);
  }, [globalSearchText, userInfo?.userId, isLoginScreen]);

  // 상단 검색 드롭다운 외부 클릭 및 ESC 닫기
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (globalSearchRef.current && !globalSearchRef.current.contains(e.target)) {
        setGlobalSearchOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setGlobalSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  // "더 찾기"로 추가 검색 결과 조회
  const handleSearchMoreFromItad = async () => {
    const trimmed = globalSearchText.trim();
    if (!trimmed || globalSearchMoreLoading) return;

    setGlobalSearchMoreLoading(true);
    try {
      const res = await searchGames(trimmed, {
        source: 'itad',
        limit: 15,
        userId: userInfo?.userId ?? null,
      });
      const itadItems = extractSearchItems(res);

      setGlobalSearchResults((prev) => {
        const seenKeys = new Set(
          prev.map((g) => (g.appId != null ? `app:${g.appId}` : `title:${getDisplayTitle(g).toLowerCase()}`))
        );
        const merged = [...prev];
        for (const item of itadItems) {
          const key = item.appId != null ? `app:${item.appId}` : `title:${getDisplayTitle(item).toLowerCase()}`;
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            merged.push(item);
          }
        }
        return merged;
      });
      setGlobalSearchSource('itad');
      setGlobalSearchOpen(true);
      showToast('추가 검색 결과를 불러왔습니다.');
    } catch (err) {
      showToast(err.message || '추가 검색에 실패했습니다.');
    } finally {
      setGlobalSearchMoreLoading(false);
    }
  };

  const handleGlobalSearchSubmit = (e) => {
    e.preventDefault();
    const trimmed = globalSearchText.trim();
    if (!trimmed) return;
    setGlobalSearchOpen(true);
    if (globalSearchResults.length === 0 && !globalSearchLoading) {
      handleSearchMoreFromItad();
    }
  };

  const handleSelectGlobalSearchItem = (item) => {
    setGlobalSearchOpen(false);
    if (item.appId) {
      setSelectedAppId(item.appId);
    } else {
      showToast('Steam 앱 번호가 아직 없는 항목입니다. "더 찾기"나 스토어에서 확인해 주세요.');
    }
  };

  const extractRecentPlaytimeItems = (res) => {
    if (!res) return [];
    if (Array.isArray(res.items)) return res.items;
    if (Array.isArray(res.recentPlaytime)) return res.recentPlaytime;
    return [];
  };

  const getRecentMinutes = (game) => Number(game?.playtime2Weeks ?? 0) || 0;
  const getTotalMinutes = (game) => Number(game?.playtimeForever ?? 0) || 0;

  const getLastPlayedTimestamp = (game) => {
    const raw = game?.lastPlayedAt ?? 0;
    if (!raw) return 0;
    if (typeof raw === 'number') return raw < 1e12 ? raw * 1000 : raw;
    const asNum = Number(raw);
    if (!Number.isNaN(asNum) && asNum > 0) return asNum < 1e12 ? asNum * 1000 : asNum;
    const parsed = Date.parse(raw);
    return Number.isNaN(parsed) ? 0 : parsed;
  };

  const formatHoursFromMinutes = (minutes) => {
    const mins = Number(minutes) || 0;
    if (mins <= 0) return '0시간';
    const hours = mins / 60;
    return hours >= 10 ? `${Math.round(hours)}시간` : `${Number(hours.toFixed(1))}시간`;
  };

  const sortByLastPlayed = (items) => {
    const hasAnyLastPlayed = items.some((item) => getLastPlayedTimestamp(item) > 0);
    if (!hasAnyLastPlayed) return items;

    return items
      .map((item, idx) => ({ item, idx }))
      .sort((a, b) => {
        const lastPlayedDiff = getLastPlayedTimestamp(b.item) - getLastPlayedTimestamp(a.item);
        return lastPlayedDiff !== 0 ? lastPlayedDiff : a.idx - b.idx;
      })
      .map(({ item }) => item);
  };

  // 백엔드 POST /users/{userId}/refresh 응답으로 userInfo 요약 갱신
  const syncSteamUserProfile = async (activeUserId) => {
    const refreshed = await refreshSteamUser(activeUserId);
    if (refreshed && typeof refreshed === 'object') {
      setUserInfo((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          ...(refreshed.nickname !== undefined ? { nickname: refreshed.nickname } : {}),
          ...(refreshed.profileUrl !== undefined ? { profileUrl: refreshed.profileUrl } : {}),
          ...(refreshed.avatarUrl !== undefined ? { avatarUrl: refreshed.avatarUrl } : {}),
          ...(refreshed.ownedCount !== undefined ? { ownedCount: refreshed.ownedCount } : {}),
          ...(refreshed.wishlistCount !== undefined ? { wishlistCount: refreshed.wishlistCount } : {}),
          ...(refreshed.lastSyncedAt !== undefined ? { lastSyncedAt: refreshed.lastSyncedAt } : {}),
          ...(refreshed.isPrivate !== undefined ? { isPrivate: refreshed.isPrivate } : {}),
        };
      });
    }
    return refreshed;
  };

  // 위시리스트 목록 및 상단 위시리스트 개수 동기화
  const syncWishlistState = async (activeUserId) => {
    const res = await getWishlist(activeUserId);
    const nextItems = res.items || [];
    setWishlistItems(nextItems);
    const nextCount = typeof res.count === 'number' ? res.count : nextItems.length;
    setUserInfo((prev) => {
      if (!prev) return prev;
      return prev.wishlistCount === nextCount ? prev : { ...prev, wishlistCount: nextCount };
    });
    return res;
  };

  // 각 탭별 새로고침 핸들러 (백엔드 refresh.ts 및 조회 API 연동)
  const handleRefreshView = async (targetView) => {
    if (!isLoggedIn || !userInfo || refreshing || loading) return;
    setRefreshing(true);
    setLoading(true);

    const activeUserId = userInfo.userId;

    try {
      if (targetView === 'recommend') {
        const refreshed = await syncSteamUserProfile(activeUserId);

        const [recRes, playtimeRes, recentRes] = await Promise.all([
          getRecommendations(activeUserId, priority, recPage),
          getUserLibrary(activeUserId, 'PLAYTIME', 1),
          getUserLibrary(activeUserId, 'RECENT_PLAYTIME', 1),
          syncWishlistState(activeUserId),
        ]);

        setRecommendItems(recRes.items || []);
        setRecTotal(recRes.total || 0);
        setLibItems(playtimeRes.items || []);
        setLibTotal(playtimeRes.total || 0);
        if (playtimeRes.tasteTags?.length) {
          setLibTasteTags(playtimeRes.tasteTags);
        }
        setRecentPlaytimeItems(extractRecentPlaytimeItems(recentRes));

        if ((recRes.count === 0 || (recRes.items && recRes.items.length === 0)) && recRes.page === 1) {
          const dealsRes = await getDeals({ sort: 'rating', excludeOwnedBy: activeUserId, limit: 20 });
          setFallbackDeals(dealsRes.items || []);
        } else {
          setFallbackDeals([]);
        }

        if (refreshed?.refreshed === false && refreshed?.retryAfterSeconds) {
          showToast(`방금 Steam과 동기화했습니다. ${refreshed.retryAfterSeconds}초 후에 다시 동기화할 수 있어요.`);
        } else {
          showToast('Steam 정보와 맞춤 추천 목록을 새로고침했습니다.');
        }
      } else if (targetView === 'deals') {
        const params = {
          sort: fSort,
          limit: dealsLimit,
          offset: dealsOffset,
          q: fQDebounced || undefined,
          tag: fTag.trim() || undefined,
          maxPrice: fMaxPrice !== '' ? fMaxPrice : undefined,
          minDiscount: fMinCut > 0 ? fMinCut : undefined,
          excludeOwnedBy: activeUserId,
        };
        const [dealsRes] = await Promise.all([
          getDeals(params),
          syncWishlistState(activeUserId),
        ]);
        setDealsItems(dealsRes.items || []);
        setDealsTotal(dealsRes.total || 0);
        showToast('할인 목록을 새로고침했습니다.');
      } else if (targetView === 'wishlist') {
        const refreshed = await syncSteamUserProfile(activeUserId);
        await syncWishlistState(activeUserId);

        if (refreshed?.refreshed === false && refreshed?.retryAfterSeconds) {
          showToast(`방금 Steam과 동기화했습니다. ${refreshed.retryAfterSeconds}초 후에 다시 동기화할 수 있어요.`);
        } else {
          showToast('Steam 위시리스트를 새로고침했습니다.');
        }
      } else if (targetView === 'library') {
        const refreshed = await syncSteamUserProfile(activeUserId);
        const [libRes] = await Promise.all([
          getUserLibrary(activeUserId, libSort, libPage),
          syncWishlistState(activeUserId),
        ]);

        if (libSort === 'RECENT_PLAYTIME') {
          setRecentPlaytimeItems(extractRecentPlaytimeItems(libRes));
        } else {
          setLibItems(libRes.items || []);
        }
        if (typeof libRes.total === 'number') {
          setLibTotal(libRes.total);
        }
        if (libRes.tasteTags?.length) {
          setLibTasteTags(libRes.tasteTags);
        }

        if (refreshed?.refreshed === false && refreshed?.retryAfterSeconds) {
          showToast(`방금 Steam과 동기화했습니다. ${refreshed.retryAfterSeconds}초 후에 다시 동기화할 수 있어요.`);
        } else {
          showToast('Steam 정보와 내 게임 목록을 새로고침했습니다.');
        }
      }
    } catch (err) {
      showToast(err.message || '새로고침에 실패했습니다.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  // document.title 관리
  useEffect(() => {
    const detailDisplayTitle = getDisplayTitle(selectedGameDetail);
    if (selectedAppId && detailDisplayTitle) {
      document.title = `${detailDisplayTitle} · 스팀조아`;
      return;
    }
    const viewTitleMap = {
      start: '스팀조아',
      recommend: '맞춤 추천 · 스팀조아',
      deals: '할인 목록 · 스팀조아',
      wishlist: '위시리스트 · 스팀조아',
      library: '내 게임 · 스팀조아',
      ask: '자연어 질문 · 스팀조아',
    };
    document.title = viewTitleMap[view] || '스팀조아';
  }, [view, selectedAppId, selectedGameDetail]);

  // 인증 에러 공통 이벤트 리스너
  useEffect(() => {
    const handleAuthError = () => {
      setIsLoggedIn(false);
      setUserInfo(null);
      setView('start');
      showToast('사용자 정보가 유효하지 않아 첫 화면으로 이동합니다.');
    };
    window.addEventListener('steamjoa_auth_error', handleAuthError);
    return () => window.removeEventListener('steamjoa_auth_error', handleAuthError);
  }, []);

  const steamReturnRef = useRef(null);

  // 자동 로그인 처리
  useEffect(() => {
    if (steamReturnRef.current === null) {
      const params = new URLSearchParams(window.location.search);
      const steamId = params.get('steamId');
      const steamLogin = params.get('steamLogin');
      let result = null;
      if (steamId !== null) result = /^\d{17}$/.test(steamId) ? 'login' : 'fail';
      else if (steamLogin === 'cancel' || steamLogin === 'fail') result = steamLogin;
      steamReturnRef.current = { steamId: result === 'login' ? steamId : null, result, handled: false };
      if (steamId !== null || steamLogin !== null) {
        window.history.replaceState(window.history.state, '', window.location.pathname + window.location.hash);
      }
    }
    const steamReturn = steamReturnRef.current;
    if (steamReturn.result === 'login') return;
    if (steamReturn.result !== null && !steamReturn.handled) {
      steamReturn.handled = true;
      showToast(
        steamReturn.result === 'cancel'
          ? 'Steam 로그인을 취소했어요.'
          : 'Steam 로그인을 확인하지 못했어요. 다시 시도하거나 SteamID를 직접 넣어 주세요.'
      );
    }

    const savedSteamId = localStorage.getItem('steamjoa_steamId');
    if (savedSteamId) {
      setLoading(true);
      enterSteamUser(savedSteamId)
        .then((res) => {
          localStorage.setItem('steamjoa_userId', res.userId);
          localStorage.setItem('steamjoa_steamId', res.steamId);
          setUserInfo(res);
          setIsLoggedIn(true);
          setView('recommend');
        })
        .catch(() => {
          localStorage.removeItem('steamjoa_userId');
          localStorage.removeItem('steamjoa_steamId');
          setIsLoggedIn(false);
          setView('start');
        })
        .finally(() => setLoading(false));
    }
  }, []);

  // 로그인 직후 사이드바 취향 태그 및 RECENT_PLAYTIME 로드
  useEffect(() => {
    if (isLoggedIn && userInfo) {
      getUserLibrary(userInfo.userId, 'PLAYTIME', 1)
        .then((res) => {
          setLibItems(res.items || []);
          setLibTotal(res.total || 0);
          setLibTasteTags(res.tasteTags || []);
        })
        .catch(() => {});

      getUserLibrary(userInfo.userId, 'RECENT_PLAYTIME', 1)
        .then((res) => {
          setRecentPlaytimeItems(extractRecentPlaytimeItems(res));
        })
        .catch(() => {});
    }
  }, [isLoggedIn, userInfo]);

  // 할인 검색 디바운스 (0.3초)
  useEffect(() => {
    const timer = setTimeout(() => {
      setFQDebounced(fQInput.trim());
      setDealsOffset(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [fQInput]);

  // 로그인 및 회원가입
  const handleLogin = async (input) => {
    if (!input.trim() || syncing) return;
    setSyncing(true);
    try {
      const res = await enterSteamUser(input.trim());
      localStorage.setItem('steamjoa_userId', res.userId);
      localStorage.setItem('steamjoa_steamId', res.steamId);
      setUserInfo(res);
      setIsLoggedIn(true);

      if (res.isPrivate) {
        showToast('Steam 프로필의 게임 정보가 비공개로 설정되어 있습니다.');
      } else {
        showToast(`환영합니다! (${res.ownedCount}개 보유 게임 불러옴)`);
      }
      setView('recommend');
      setSteamInputText('');
      setHeaderLoginInput('');
    } catch (err) {
      showToast(err.message || '입장에 실패했습니다.');
    } finally {
      setSyncing(false);
    }
  };

  const loginWithSteamId = useEffectEvent((steamId) => {
    handleLogin(steamId);
  });
  useEffect(() => {
    const steamReturn = steamReturnRef.current;
    if (steamReturn?.result === 'login' && !steamReturn.handled) {
      steamReturn.handled = true;
      loginWithSteamId(steamReturn.steamId);
    }
  }, []);

  const handleLogout = () => {
    localStorage.removeItem('steamjoa_userId');
    localStorage.removeItem('steamjoa_steamId');
    setIsLoggedIn(false);
    setUserInfo(null);
    setView('start');
    showToast('로그아웃되었습니다.');
  };

  // 맞춤 추천 불러오기
  useEffect(() => {
    if (isLoggedIn && view === 'recommend' && userInfo) {
      setLoading(true);
      getRecommendations(userInfo.userId, priority, recPage)
        .then((res) => {
          setRecommendItems(res.items || []);
          setRecTotal(res.total || 0);

          if ((res.count === 0 || (res.items && res.items.length === 0)) && res.page === 1) {
            getDeals({ sort: 'rating', excludeOwnedBy: userInfo.userId, limit: 20 })
              .then((dealsRes) => setFallbackDeals(dealsRes.items || []))
              .catch(() => setFallbackDeals([]));
          } else {
            setFallbackDeals([]);
          }
        })
        .catch((err) => showToast(err.message))
        .finally(() => setLoading(false));
    }
  }, [isLoggedIn, view, priority, recPage, userInfo]);

  const handlePriorityChange = (newPrio) => {
    setPriority(newPrio);
    setRecPage(1);
  };

  const handleNextRecPage = () => {
    if (recTotal > 0 && recPage * 20 >= recTotal) {
      setRecPage(1);
    } else {
      setRecPage((prev) => prev + 1);
    }
  };

  // 할인 목록 불러오기
  useEffect(() => {
    if (isLoggedIn && view === 'deals' && userInfo) {
      setLoading(true);
      const params = {
        sort: fSort,
        limit: dealsLimit,
        offset: dealsOffset,
        q: fQDebounced || undefined,
        tag: fTag.trim() || undefined,
        maxPrice: fMaxPrice !== '' ? fMaxPrice : undefined,
        minDiscount: fMinCut > 0 ? fMinCut : undefined,
        excludeOwnedBy: userInfo.userId,
      };

      getDeals(params)
        .then((res) => {
          setDealsItems(res.items || []);
          setDealsTotal(res.total || 0);
        })
        .catch((err) => showToast(err.message))
        .finally(() => setLoading(false));
    }
  }, [isLoggedIn, view, fSort, dealsLimit, dealsOffset, fQDebounced, fTag, fMaxPrice, fMinCut, userInfo]);

  // 위시리스트 불러오기
  useEffect(() => {
    if (isLoggedIn && view === 'wishlist' && userInfo) {
      setLoading(true);
      getWishlist(userInfo.userId)
        .then((res) => {
          const nextItems = res.items || [];
          setWishlistItems(nextItems);
          setUserInfo((prev) => {
            if (!prev) return prev;
            const nextCount = typeof res.count === 'number' ? res.count : nextItems.length;
            return prev.wishlistCount === nextCount ? prev : { ...prev, wishlistCount: nextCount };
          });
        })
        .catch((err) => showToast(err.message))
        .finally(() => setLoading(false));
    }
  }, [isLoggedIn, view, userInfo]);

  // 내 게임 불러오기
  useEffect(() => {
    if (isLoggedIn && view === 'library' && userInfo) {
      setLoading(true);
      if (libSort === 'RECENT_PLAYTIME') {
        getUserLibrary(userInfo.userId, 'RECENT_PLAYTIME', libPage)
          .then((res) => {
            setRecentPlaytimeItems(extractRecentPlaytimeItems(res));
            if (typeof res.total === 'number') setLibTotal(res.total);
            if (res.tasteTags?.length) setLibTasteTags(res.tasteTags);
          })
          .catch((err) => showToast(err.message))
          .finally(() => setLoading(false));
      } else {
        getUserLibrary(userInfo.userId, libSort, libPage)
          .then((res) => {
            setLibItems(res.items || []);
            setLibTotal(res.total || 0);
            setLibTasteTags(res.tasteTags || []);
          })
          .catch((err) => showToast(err.message))
          .finally(() => setLoading(false));
      }
    }
  }, [isLoggedIn, view, libSort, libPage, userInfo]);

  const handleLibSortChange = (newSort) => {
    setLibSort(newSort);
    setLibPage(1);
  };

  const handleNextLibPage = () => {
    if (libTotal > 0 && libPage * 20 >= libTotal) {
      setLibPage(1);
    } else {
      setLibPage((prev) => prev + 1);
    }
  };

  // 게임 상세 불러오기
  useEffect(() => {
    if (selectedAppId) {
      setDetailLoading(true);
      setDetailError(null);
      getGameDetail(selectedAppId, userInfo?.userId)
        .then((res) => setSelectedGameDetail(res))
        .catch((err) => {
          setDetailError(err.message || '게임 정보를 불러오지 못했습니다.');
        })
        .finally(() => setDetailLoading(false));
    } else {
      setSelectedGameDetail(null);
      setDetailError(null);
    }
  }, [selectedAppId, userInfo]);

  // 자연어 질문
  const handleAsk = async (e) => {
    e.preventDefault();
    const trimmed = askText.trim();
    if (!trimmed || !userInfo || askLoading) return;

    setAskLoading(true);
    setAskSubmittedQuery(trimmed);
    setAskRes(null);
    setAskDetailMap({});
    setAskError('');

    try {
      const res = await askQuestion(userInfo.userId, trimmed);
      setAskRes(res);

      const parsed = parseAskGames(res);
      if (parsed && parsed.length > 0) {
        const appIdsToFetch = parsed
          .map((item) => item.appId)
          .filter((id) => id != null)
          .slice(0, 30);

        if (appIdsToFetch.length > 0) {
          Promise.allSettled(
            appIdsToFetch.map((appId) =>
              getGameDetail(appId, userInfo.userId).then((detail) => [appId, detail])
            )
          ).then((settled) => {
            const nextMap = {};
            settled.forEach((entry) => {
              if (entry.status === 'fulfilled' && entry.value) {
                const [id, detail] = entry.value;
                nextMap[id] = detail;
              }
            });
            setAskDetailMap(nextMap);
          });
        }
      }
    } catch (err) {
      if (err.code === 'NOT_IMPLEMENTED' || err.status === 501) {
        setAskError('자연어 질문 기능은 현재 백엔드에서 준비 중입니다.');
      } else {
        setAskError(err.message);
      }
    } finally {
      setAskLoading(false);
    }
  };

  const filterByAgeRestriction = (items) => {
    if (!ageRestricted || !Array.isArray(items)) return items || [];
    return items.filter((item) => !isMatureGame(item));
  };

  const filteredGlobalSearchResults = filterByAgeRestriction(globalSearchResults);

  const recentTopGames = sortByLastPlayed(filterByAgeRestriction(recentPlaytimeItems)).slice(0, 3);
  const displayedLibItems = filterByAgeRestriction(
    libSort === 'RECENT_PLAYTIME' ? sortByLastPlayed(recentPlaytimeItems) : libItems
  );
  const displayedWishlistItems = filterByAgeRestriction(wishlistItems);

  const ageFilteredRecommendItems = filterByAgeRestriction(recommendItems);
  const displayedRecommendItems = onlyDiscounted
    ? ageFilteredRecommendItems.filter((item) => item.deal != null && (item.deal.discountRate ?? 0) > 0)
    : ageFilteredRecommendItems;

  const ageFilteredFallbackDeals = filterByAgeRestriction(fallbackDeals);
  const displayedFallbackDeals = onlyDiscounted
    ? ageFilteredFallbackDeals.filter((item) => item.deal != null && (item.deal.discountRate ?? 0) > 0)
    : ageFilteredFallbackDeals;

  const displayedDealsItems = filterByAgeRestriction(dealsItems);

  const parsedAskItems = parseAskGames(askRes);
  const displayedAskItems = parsedAskItems
    ? parsedAskItems.filter((item) => {
        if (!ageRestricted) return true;
        const detail = item.appId != null ? askDetailMap[item.appId] : null;
        return !isMatureGame(item) && !isMatureGame(detail);
      })
    : null;

  const wishlistedAppIds = new Set(wishlistItems.map((item) => item.appId));

  const detailDisplayTitle = getDisplayTitle(selectedGameDetail);
  const detailDescription = getCleanDescription(selectedGameDetail);
  const detailMatchPoint = selectedGameDetail?.match?.matchPoint;
  const hasDetailMatchPoint = detailMatchPoint != null && detailMatchPoint !== '';
  const detailReasons = getDetailReasons(selectedGameDetail);
  const detailDevelopers = getDevelopersText(selectedGameDetail);
  const detailKoreanSupported = isKoreanSupported(selectedGameDetail);

  return (
    <div className={isDarkMode ? 'dark-mode' : ''}>
      {/* 헤더 GNB */}
      <header className="top">
        <div className="top-in">
          <div className="brand" onClick={() => isLoggedIn && setView('recommend')}>
            <svg viewBox="0 0 32 32" aria-hidden="true">
              <circle className="logo-bg" cx="16" cy="16" r="12" />
              <circle className="logo-fg" cx="16" cy="16" r="12" />
              <circle className="logo-dot" cx="16" cy="16" r="3.2" />
            </svg>
            <span>스팀조아</span>
          </div>

          {isLoggedIn && (
            <nav className="tabs">
              <button className={view === 'recommend' ? 'active' : ''} onClick={() => setView('recommend')}>
                맞춤 추천
              </button>
              <button className={view === 'deals' ? 'active' : ''} onClick={() => setView('deals')}>
                할인 목록
              </button>
              <button className={view === 'wishlist' ? 'active' : ''} onClick={() => setView('wishlist')}>
                위시리스트 {userInfo ? `(${userInfo.wishlistCount})` : ''}
              </button>
              <button className={view === 'library' ? 'active' : ''} onClick={() => setView('library')}>
                내 게임
              </button>
              <button className={view === 'ask' ? 'active' : ''} onClick={() => setView('ask')}>
                자연어 질문
              </button>
            </nav>
          )}

          {/* 우측 전체 게임 검색(로그인 후) · 연령 제한(로그인 후) · 다크모드 · 프로필 */}
          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '8px' }}>
            {!isLoginScreen && (
              <>
                <div ref={globalSearchRef} style={{ position: 'relative' }}>
                  <form
                    onSubmit={handleGlobalSearchSubmit}
                    style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                  >
                    <input
                      type="search"
                      placeholder="전체 게임 검색..."
                      aria-label="전체 게임 검색"
                      value={globalSearchText}
                      onChange={(e) => {
                        setGlobalSearchText(e.target.value);
                        if (e.target.value.trim()) setGlobalSearchOpen(true);
                        else setGlobalSearchOpen(false);
                      }}
                      onFocus={() => {
                        if (globalSearchText.trim()) setGlobalSearchOpen(true);
                      }}
                      style={{
                        width: '190px',
                        padding: '6px 10px',
                        fontSize: '13px',
                        borderRadius: '6px',
                        border: '1px solid #d1d5db',
                        backgroundColor: isDarkMode ? '#0f172a' : '#ffffff',
                        color: isDarkMode ? '#f8fafc' : '#1a1a1a',
                      }}
                    />
                    {globalSearchText && (
                      <button
                        type="button"
                        className="btn-ghost sm"
                        onClick={() => {
                          setGlobalSearchText('');
                          setGlobalSearchResults([]);
                          setGlobalSearchSource('');
                          setGlobalSearchOpen(false);
                        }}
                        title="검색어 지우기"
                      >
                        ✕
                      </button>
                    )}
                  </form>

                  {globalSearchOpen && globalSearchText.trim() && (
                    <div
                      style={{
                        position: 'absolute',
                        top: 'calc(100% + 6px)',
                        right: 0,
                        width: '360px',
                        maxHeight: '420px',
                        overflowY: 'auto',
                        backgroundColor: isDarkMode ? '#1e293b' : '#ffffff',
                        border: isDarkMode ? '1px solid #334155' : '1px solid #e5e7eb',
                        borderRadius: '10px',
                        boxShadow: '0 10px 25px rgba(0, 0, 0, 0.14)',
                        zIndex: 250,
                        padding: '6px',
                      }}
                    >
                      {globalSearchLoading ? (
                        <div style={{ padding: '12px', fontSize: '12px', color: '#6b7280', textAlign: 'center' }}>
                          전체 게임 검색 중...
                        </div>
                      ) : filteredGlobalSearchResults.length > 0 ? (
                        <>
                          <div
                            style={{
                              padding: '4px 10px 6px',
                              fontSize: '11px',
                              color: '#6b7280',
                              display: 'flex',
                              justifyContent: 'space-between',
                            }}
                          >
                            <span>검색 결과 ({filteredGlobalSearchResults.length}개)</span>
                            {globalSearchSource === 'itad' && <span>추가 검색 결과</span>}
                          </div>

                          {filteredGlobalSearchResults.map((item, idx) => {
                            const title = getDisplayTitle(item, `App ${item.appId}`);
                            const discountRate = item.deal?.discountRate ?? 0;
                            const salePrice = item.deal?.salePrice;
                            const regularPrice = item.deal?.regularPrice;

                            return (
                              <button
                                key={item.appId || item.itadId || `${title}-${idx}`}
                                type="button"
                                onClick={() => handleSelectGlobalSearchItem(item)}
                                style={{
                                  width: '100%',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: '8px',
                                  padding: '8px 10px',
                                  border: 'none',
                                  borderRadius: '6px',
                                  background: 'transparent',
                                  color: isDarkMode ? '#f8fafc' : '#111827',
                                  textAlign: 'left',
                                  cursor: 'pointer',
                                  fontSize: '13px',
                                }}
                              >
                                <span
                                  style={{
                                    fontWeight: '600',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {title}
                                  {item.verified === false && (
                                    <span style={{ marginLeft: '6px', fontSize: '11px', color: '#9ca3af', fontWeight: '400' }}>
                                      (평가 적음)
                                    </span>
                                  )}
                                </span>

                                {discountRate > 0 && salePrice != null ? (
                                  <span style={{ fontSize: '12px', color: '#dc2626', fontWeight: '700', flexShrink: 0 }}>
                                    −{discountRate}% {fmtWon(salePrice)}
                                  </span>
                                ) : regularPrice != null ? (
                                  <span style={{ fontSize: '12px', color: '#6b7280', fontWeight: '600', flexShrink: 0 }}>
                                    {fmtWon(regularPrice)}
                                  </span>
                                ) : (
                                  <span style={{ fontSize: '11px', color: '#0b7f63', fontWeight: '600', flexShrink: 0 }}>
                                    상세 보기
                                  </span>
                                )}
                              </button>
                            );
                          })}

                          <button
                            type="button"
                            disabled={globalSearchMoreLoading}
                            onClick={handleSearchMoreFromItad}
                            style={{
                              width: '100%',
                              marginTop: '4px',
                              padding: '8px 10px',
                              border: 'none',
                              borderTop: isDarkMode ? '1px solid #334155' : '1px solid #f3f4f6',
                              background: 'transparent',
                              color: '#0b7f63',
                              fontWeight: '700',
                              fontSize: '12px',
                              cursor: 'pointer',
                              textAlign: 'center',
                            }}
                          >
                            {globalSearchMoreLoading ? '더 찾는 중...' : '더 찾기 →'}
                          </button>
                        </>
                      ) : (
                        <div style={{ padding: '12px', fontSize: '12px', color: '#6b7280', textAlign: 'center' }}>
                          <div>
                            {ageRestricted && globalSearchResults.length > 0
                              ? '연령 제한으로 숨겨진 항목 외에 표시할 게임이 없습니다.'
                              : '일치하는 게임이 없습니다.'}
                          </div>
                          <button
                            type="button"
                            className="btn-ghost sm"
                            style={{ marginTop: '8px' }}
                            disabled={globalSearchMoreLoading}
                            onClick={handleSearchMoreFromItad}
                          >
                            {globalSearchMoreLoading ? '찾는 중...' : '더 찾기'}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* 전체 게임 검색과 다크모드 버튼 사이: 연령 제한 체크박스 */}
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '6px 10px',
                    borderRadius: '6px',
                    fontSize: '12.5px',
                    fontWeight: '600',
                    cursor: 'pointer',
                    userSelect: 'none',
                    border: ageRestricted
                      ? '1px solid #0b7f63'
                      : isDarkMode
                        ? '1px solid #475569'
                        : '1px solid #d1d5db',
                    backgroundColor: ageRestricted
                      ? isDarkMode
                        ? '#0f2922'
                        : '#e6f4f1'
                      : isDarkMode
                        ? '#0f172a'
                        : '#ffffff',
                    color: ageRestricted
                      ? '#0b7f63'
                      : isDarkMode
                        ? '#e2e8f0'
                        : '#374151',
                  }}
                  title="선택 시 성인 게임(mature)을 목록과 검색에서 숨깁니다."
                >
                  <input
                    type="checkbox"
                    checked={ageRestricted}
                    onChange={handleToggleAgeRestricted}
                    style={{
                      width: '14px',
                      height: '14px',
                      accentColor: '#0b7f63',
                      cursor: 'pointer',
                      margin: 0,
                    }}
                  />
                  <span>연령 제한</span>
                </label>
              </>
            )}

            <button
              type="button"
              className="btn-ghost theme-toggle-btn"
              onClick={toggleDarkMode}
              title={isDarkMode ? '라이트 모드로 변경' : '다크 모드로 변경'}
            >
              {isDarkMode ? '☀️ 라이트' : '🌙 다크'}
            </button>

            {!isLoggedIn ? (
              <form
                className="header-login-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  handleLogin(headerLoginInput);
                }}
              >
                <input
                  type="text"
                  className="header-login-input"
                  placeholder="SteamID / 프로필 주소"
                  value={headerLoginInput}
                  onChange={(e) => setHeaderLoginInput(e.target.value)}
                  disabled={syncing}
                />
                <button type="submit" className="btn sm" disabled={syncing}>
                  {syncing ? '연결 중...' : '로그인'}
                </button>
              </form>
            ) : (
              <div className="who">
                {userInfo?.avatarUrl ? (
                  <img src={userInfo.avatarUrl} alt="Avatar" className="avatar-img" />
                ) : (
                  <span className="avatar" style={{ '--h': 214 }}>
                    {userInfo?.nickname ? [...userInfo.nickname][0] : (userInfo?.steamId ? userInfo.steamId.charAt(0) : 'U')}
                  </span>
                )}
                <span className="who-text">
                  <b>{userInfo?.nickname || (userInfo?.steamId ? userInfo.steamId : `Steam 유저 (${userInfo?.userId}번)`)}</b>
                  <small>
                    {userInfo?.isPrivate
                      ? '게임 정보 비공개'
                      : `보유 ${userInfo?.ownedCount || 0} · 위시 ${userInfo?.wishlistCount || 0}`}
                  </small>
                </span>
                <span className="who-actions">
                  <button type="button" className="btn-ghost" onClick={handleLogout}>
                    로그아웃
                  </button>
                </span>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* 메인 영역 */}
      <main>
        {/* VIEW 1: START */}
        {(!isLoggedIn || view === 'start') && (
          <section className="start">
            <div className="start-card">
              <h1 className="display">
                내 Steam 기록으로<br />지금 살 만한 할인 게임을
              </h1>
              <p className="lede">
                Steam으로 로그인하거나 SteamID·프로필 주소를 입력하면 보유 게임과 플레이 시간으로 취향을 읽어 맞춤 할인을 추천해 드려요.
              </p>

              <button
                type="button"
                className="btn steam-login"
                disabled={syncing}
                onClick={() => window.location.assign(steamLoginUrl())}
              >
                Steam으로 로그인
              </button>
              <div className="or-divider">또는</div>

              <form
                className="sync-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  handleLogin(steamInputText);
                }}
              >
                <label htmlFor="steam-input">Steam 프로필 주소 또는 SteamID</label>
                <div className="input-row">
                  <input
                    id="steam-input"
                    type="text"
                    placeholder="76561198000000001 또는 steamcommunity.com/id/아이디"
                    value={steamInputText}
                    onChange={(e) => setSteamInputText(e.target.value)}
                    disabled={syncing}
                  />
                  <button type="submit" className="btn" disabled={syncing}>
                    {syncing ? '불러오는 중...' : '시작하기'}
                  </button>
                </div>
                <p className="hint">
                  프로필의 ‘게임 세부 정보’가 공개여야 불러올 수 있어요. 비밀번호는 필요 없어요.
                </p>
              </form>
            </div>
          </section>
        )}

        {/* VIEW 2: RECOMMEND */}
        {isLoggedIn && view === 'recommend' && (
          <div className="recommend-layout">
            <aside className="taste-sidebar">
              <div className="taste-sidebar-card">
                <div>
                  <h3 style={{ fontSize: '16px', fontWeight: '800', marginBottom: '12px' }}>내 취향</h3>
                  <div style={{ fontSize: '13px', fontWeight: '700', color: '#4b5563', marginBottom: '8px' }}>
                    플레이 시간으로 계산한 태그 Top 5
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {libTasteTags.length > 0 ? (
                      libTasteTags.slice(0, 5).map((tagName, i) => (
                        <div
                          key={tagName}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            fontSize: '13px',
                          }}
                        >
                          <span style={{ color: '#374151', fontWeight: '600' }}>
                            <span
                              className="rank-num-green"
                              style={{ color: '#0b7f63', fontWeight: '700', marginRight: '6px' }}
                            >
                              {i + 1}
                            </span>
                            {tagName}
                          </span>
                          <span
                            className="rank-top-green"
                            style={{ fontSize: '12px', color: '#0b7f63', fontWeight: '600' }}
                          >
                            Top {i + 1}
                          </span>
                        </div>
                      ))
                    ) : (
                      <div style={{ fontSize: '12px', color: '#6b7280' }}>태그 정보를 불러오는 중...</div>
                    )}
                  </div>
                </div>

                <hr style={{ border: 'none', borderTop: '1px solid #f3f4f6' }} />

                <div>
                  <h3 style={{ fontSize: '15px', fontWeight: '800', marginBottom: '10px' }}>요즘 하는 게임</h3>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '12px' }}>
                    {recentTopGames.length > 0 ? (
                      recentTopGames.map((game, i) => {
                        const recentMins = getRecentMinutes(game);
                        const gameTitle = getDisplayTitle(game);
                        return (
                          <div key={game.appId} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                            <span style={{ color: '#374151', fontWeight: '600', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: recentMins > 0 ? '150px' : '100%' }}>
                              <span
                                className="rank-num-green"
                                style={{ color: '#0b7f63', fontWeight: '700', marginRight: '6px' }}
                              >
                                {i + 1}
                              </span>
                              {gameTitle}
                            </span>
                            {recentMins > 0 && (
                              <span style={{ color: '#6b7280', flexShrink: '0' }}>
                                {`최근 ${formatHoursFromMinutes(recentMins)}`}
                              </span>
                            )}
                          </div>
                        );
                      })
                    ) : (
                      <div style={{ fontSize: '12px', color: '#6b7280' }}>게임 기록이 없습니다.</div>
                    )}
                  </div>
                </div>
              </div>
            </aside>

            <div className="rec-main">
              <div className="sec-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
                <div>
                  <h1>맞춤 추천</h1>
                  <p className="muted">
                    {onlyDiscounted
                      ? '지금 할인 중이고 평가가 검증된 게임 가운데, 나와 잘 맞는 게임이에요.'
                      : '평가가 검증된 게임 가운데, 나와 잘 맞는 게임이에요.'}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn-ghost sm"
                  disabled={loading || refreshing}
                  onClick={() => handleRefreshView('recommend')}
                >
                  {refreshing ? '새로고침 중...' : '↻ 새로고침'}
                </button>
              </div>

              {userInfo?.isPrivate ? (
                <div className="empty">
                  <p>Steam 프로필이 비공개로 설정되어 있어 맞춤 추천을 계산할 수 없습니다.</p>
                </div>
              ) : (
                <>
                  <div className="prio" style={{ flexWrap: 'wrap' }}>
                    {[
                      { key: 'MATCH', label: '취향 우선' },
                      { key: 'RATING', label: '평가 우선' },
                      { key: 'DISCOUNT', label: '할인율 우선' },
                      { key: 'PRICE', label: '낮은 가격' },
                      { key: 'ENDING', label: '마감 임박' },
                    ].map((p) => (
                      <button
                        key={p.key}
                        type="button"
                        className="chip"
                        aria-pressed={priority === p.key}
                        onClick={() => handlePriorityChange(p.key)}
                      >
                        {p.label}
                      </button>
                    ))}
                    <div style={{ flexBasis: '100%', height: 0 }} />
                    <button
                      type="button"
                      aria-pressed={onlyDiscounted}
                      onClick={() => setOnlyDiscounted((prev) => !prev)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '7px',
                        padding: '6px 12px',
                        borderRadius: '8px',
                        fontSize: '13px',
                        fontWeight: '600',
                        cursor: 'pointer',
                        border: onlyDiscounted
                          ? '1px solid #0b7f63'
                          : isDarkMode
                            ? '1px solid #475569'
                            : '1px solid #cbd5e1',
                        backgroundColor: onlyDiscounted
                          ? isDarkMode
                            ? '#0f2922'
                            : '#e6f4f1'
                          : isDarkMode
                            ? '#1e293b'
                            : '#f8fafc',
                        color: onlyDiscounted
                          ? '#0b7f63'
                          : isDarkMode
                            ? '#e2e8f0'
                            : '#334155',
                      }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          width: '15px',
                          height: '15px',
                          borderRadius: '4px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '11px',
                          fontWeight: '800',
                          border: onlyDiscounted
                            ? '1px solid #0b7f63'
                            : isDarkMode
                              ? '1px solid #64748b'
                              : '1px solid #94a3b8',
                          backgroundColor: onlyDiscounted ? '#0b7f63' : 'transparent',
                          color: onlyDiscounted ? '#ffffff' : 'transparent',
                        }}
                      >
                        ✓
                      </span>
                      <span>현재 할인 중인 게임</span>
                    </button>
                  </div>

                  {loading ? (
                    <p className="muted" style={{ padding: '40px 0', textAlign: 'center' }}>
                      맞춤 추천 목록을 불러오는 중입니다...
                    </p>
                  ) : displayedRecommendItems.length > 0 ? (
                    <>
                      <div className="rec-list">
                        {displayedRecommendItems.map((item, idx) => {
                          const isWishlisted = item.wishlisted || wishlistedAppIds.has(item.appId);
                          const displayTitle = getDisplayTitle(item);
                          const koreanSupported = isKoreanSupported(item);
                          return (
                            <article className="rc" key={item.appId}>
                              <button
                                type="button"
                                className="cover-btn"
                                onClick={() => setSelectedAppId(item.appId)}
                              >
                                <GameBanner appId={item.appId} title={displayTitle} bannerUrl={item.bannerUrl} />
                              </button>

                              <div className="rc-body">
                                <p className="rc-rank">{(recPage - 1) * 20 + idx + 1}위</p>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '4px' }}>
                                  <h3 className="rc-title" style={{ marginBottom: 0 }}>
                                    <button
                                      type="button"
                                      className="link"
                                      onClick={() => setSelectedAppId(item.appId)}
                                    >
                                      {displayTitle}
                                    </button>
                                  </h3>
                                  {isWishlisted && <span className="pill wish">찜한 게임</span>}
                                </div>

                                {item.deal ? (
                                  <div className="price">
                                    <span className="cut">−{item.deal.discountRate}%</span>
                                    <s>{fmtWon(item.deal.regularPrice)}</s>
                                    <b>{fmtWon(item.deal.salePrice)}</b>
                                    {item.deal.isLowest && <span className="pill low">역대 최저가</span>}
                                    {koreanSupported && <span className="pill low">한국어 지원</span>}
                                    <span className="ends">{fmtLeftText(item.deal.expiresAt)}</span>
                                  </div>
                                ) : (
                                  <div className="price">
                                    <span className="muted">지금은 할인 중이 아닙니다</span>
                                    {koreanSupported && <span className="pill low">한국어 지원</span>}
                                  </div>
                                )}

                                {item.reasons && (
                                  <ul className="why" style={{ marginTop: '8px' }}>
                                    {item.reasons.matchedTags?.length > 0 && (
                                      <li>
                                        <span className="r-label">취향 태그</span>
                                        <span className="r-main">{item.reasons.matchedTags.join(' · ')}</span>
                                      </li>
                                    )}
                                    {item.reasons.similarOwned && (
                                      <li>
                                        <span className="r-label">비슷한 내 게임</span>
                                        <span className="r-main">{item.reasons.similarOwned}</span>
                                      </li>
                                    )}
                                    {item.reasons.recentOwned && (
                                      <li>
                                        <span className="r-label">최근 한 게임</span>
                                        <span className="r-main">{item.reasons.recentOwned}</span>
                                      </li>
                                    )}
                                    {item.reasons.favoriteCompany && (
                                      <li>
                                        <span className="r-label">좋아하는 회사</span>
                                        <span className="r-main">{item.reasons.favoriteCompany}</span>
                                      </li>
                                    )}
                                  </ul>
                                )}
                              </div>

                              <div className="score">
                                <div className="ring-val">
                                  <b>{item.recPoint}</b>
                                  <small>추천 점수</small>
                                </div>
                                {item.appId && (
                                  <a
                                    href={getSteamStoreUrl(item.appId)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="btn-ghost sm"
                                    style={{
                                      marginTop: '10px',
                                      textDecoration: 'none',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      fontSize: '12px',
                                    }}
                                    onClick={handleOpenSteamWishlist}
                                  >
                                    {isWishlisted ? '♥ Steam 찜됨' : '♡ Steam 찜하기'}
                                  </a>
                                )}
                              </div>
                            </article>
                          );
                        })}
                      </div>

                      {recTotal > 20 && (
                        <div style={{ marginTop: '20px', textAlign: 'center' }}>
                          <button type="button" className="btn-more" onClick={handleNextRecPage}>
                            다른 게임 보기 (현재 {recPage}페이지)
                          </button>
                        </div>
                      )}
                    </>
                  ) : recommendItems.length > 0 ? (
                    <div className="empty">
                      <p>현재 조건에 맞는 추천 게임이 없습니다.</p>
                      {recTotal > 20 && (
                        <div style={{ marginTop: '16px' }}>
                          <button type="button" className="btn-more" onClick={handleNextRecPage}>
                            다른 게임 보기 (현재 {recPage}페이지)
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="empty-recommend">
                      <div className="empty" style={{ marginBottom: '24px' }}>
                        <p>아직 추천할 게임이 없어요. 높은 평가를 받은 할인 게임 목록을 대신 보여드립니다.</p>
                      </div>

                      <div className="grid">
                        {displayedFallbackDeals.map((item) => {
                          const isWishlisted = item.wishlisted || (item.appId && wishlistedAppIds.has(item.appId));
                          const displayTitle = getDisplayTitle(item);
                          const koreanSupported = isKoreanSupported(item);
                          return (
                            <article className="dc" key={item.itadId || item.appId}>
                              <div style={{ position: 'relative' }}>
                                <button
                                  type="button"
                                  className="cover-btn"
                                  onClick={() => item.appId && setSelectedAppId(item.appId)}
                                >
                                  <GameBanner appId={item.appId} title={displayTitle} bannerUrl={item.bannerUrl} />
                                </button>
                                {item.deal && <span className="cover-cut">−{item.deal.discountRate}%</span>}
                              </div>

                              <div className="dc-body" style={{ flex: 1 }}>
                                <h3 className="dc-title">
                                  <button
                                    type="button"
                                    className="link"
                                    onClick={() => item.appId && setSelectedAppId(item.appId)}
                                  >
                                    {displayTitle}
                                  </button>
                                </h3>
                                {item.deal && (
                                  <div className="dc-price">
                                    <s>{fmtWon(item.deal.regularPrice)}</s>
                                    <b>{fmtWon(item.deal.salePrice)}</b>
                                    {item.deal.isLowest && <span className="pill low">역대 최저가</span>}
                                    {koreanSupported && <span className="pill low">한국어 지원</span>}
                                  </div>
                                )}

                                {item.appId && (
                                  <div style={{ marginTop: 'auto', paddingTop: '6px' }}>
                                    <a
                                      href={getSteamStoreUrl(item.appId)}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="btn-ghost sm"
                                      style={{
                                        width: '100%',
                                        textDecoration: 'none',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        fontSize: '12px',
                                      }}
                                      onClick={handleOpenSteamWishlist}
                                    >
                                      {isWishlisted ? '♥ Steam 찜됨' : '♡ Steam 찜하기'}
                                    </a>
                                  </div>
                                )}
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {/* VIEW 3: DEALS */}
        {isLoggedIn && view === 'deals' && (
          <div className="deals-layout">
            <aside className="filters">
              <div className="filters-card">
                <div className="sum-title" style={{ marginBottom: '12px' }}>필터</div>
                <div className="ffields">
                  <div>
                    <label className="f-label" htmlFor="f-q">검색</label>
                    <input
                      id="f-q"
                      type="search"
                      placeholder="게임 제목으로 검색"
                      value={fQInput}
                      onChange={(e) => setFQInput(e.target.value)}
                    />
                  </div>

                  <div>
                    <label className="f-label" htmlFor="f-tag">태그</label>
                    <input
                      id="f-tag"
                      type="text"
                      placeholder="예: Strategy"
                      value={fTag}
                      onChange={(e) => {
                        setFTag(e.target.value);
                        setDealsOffset(0);
                      }}
                    />
                  </div>

                  <div>
                    <label className="f-label" htmlFor="f-maxprice">최대 가격 (원)</label>
                    <input
                      id="f-maxprice"
                      type="number"
                      placeholder="예: 20000"
                      value={fMaxPrice}
                      onChange={(e) => {
                        setFMaxPrice(e.target.value);
                        setDealsOffset(0);
                      }}
                    />
                  </div>

                  <div>
                    <span className="f-label">최소 할인율</span>
                    <div className="seg">
                      {[0, 50, 75, 90].map((v) => (
                        <button
                          key={v}
                          type="button"
                          aria-pressed={fMinCut === v}
                          onClick={() => {
                            setFMinCut(v);
                            setDealsOffset(0);
                          }}
                        >
                          {v ? `${v}%+` : '전체'}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </aside>

            <section className="deals-main">
              <div className="deals-head">
                <div>
                  <h1>할인 목록</h1>
                  <p className="muted small">전체 할인 게임 {dealsTotal}개 중 조건에 맞는 목록입니다.</p>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn-ghost sm"
                    disabled={loading || refreshing}
                    onClick={() => handleRefreshView('deals')}
                  >
                    {refreshing ? '새로고침 중...' : '↻ 새로고침'}
                  </button>
                  <label className="sort">
                    정렬{' '}
                    <select value={fSort} onChange={(e) => { setFSort(e.target.value); setDealsOffset(0); }}>
                      <option value="discount">할인율 높은 순</option>
                      <option value="price">낮은 가격 순</option>
                      <option value="rating">평가 높은 순</option>
                      <option value="ending">마감 임박 순</option>
                    </select>
                  </label>
                </div>
              </div>

              {loading ? (
                <p className="muted" style={{ padding: '40px 0', textAlign: 'center' }}>
                  할인 목록을 불러오는 중입니다...
                </p>
              ) : (
                <>
                  <div className="grid">
                    {displayedDealsItems.length > 0 ? (
                      displayedDealsItems.map((item) => {
                        const isWishlisted = item.wishlisted || (item.appId && wishlistedAppIds.has(item.appId));
                        const displayTitle = getDisplayTitle(item);
                        const koreanSupported = isKoreanSupported(item);
                        return (
                          <article className="dc" key={item.itadId || item.appId}>
                            <div style={{ position: 'relative' }}>
                              <button
                                type="button"
                                className="cover-btn"
                                onClick={() => item.appId && setSelectedAppId(item.appId)}
                              >
                                <GameBanner appId={item.appId} title={displayTitle} bannerUrl={item.bannerUrl} />
                              </button>
                              {item.deal && <span className="cover-cut">−{item.deal.discountRate}%</span>}
                            </div>

                            <div className="dc-body" style={{ flex: 1 }}>
                              <h3 className="dc-title">
                                <button
                                  type="button"
                                  className="link"
                                  onClick={() => item.appId && setSelectedAppId(item.appId)}
                                >
                                  {displayTitle}
                                </button>
                              </h3>

                              {item.deal && (
                                <div className="dc-price">
                                  <s>{fmtWon(item.deal.regularPrice)}</s>
                                  <b>{fmtWon(item.deal.salePrice)}</b>
                                  {item.deal.isLowest && <span className="pill low">역대 최저가</span>}
                                  {koreanSupported && <span className="pill low">한국어 지원</span>}
                                </div>
                              )}

                              {item.review && (
                                <span className="rating">
                                  Steam 긍정 {item.review.score}% ({item.review.count?.toLocaleString()}개)
                                </span>
                              )}

                              {item.appId && (
                                <div style={{ marginTop: 'auto', paddingTop: '6px' }}>
                                  <a
                                    href={getSteamStoreUrl(item.appId)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="btn-ghost sm"
                                    style={{
                                      width: '100%',
                                      textDecoration: 'none',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      fontSize: '12px',
                                    }}
                                    onClick={handleOpenSteamWishlist}
                                  >
                                    {isWishlisted ? '♥ Steam 찜됨' : '♡ Steam 찜하기'}
                                  </a>
                                </div>
                              )}
                            </div>
                          </article>
                        );
                      })
                    ) : (
                      <div className="empty" style={{ gridColumn: '1/-1' }}>
                        <p>조건에 맞는 할인 게임이 없습니다.</p>
                      </div>
                    )}
                  </div>

                  {dealsTotal > dealsLimit && (
                    <div className="pagination" style={{ marginTop: '24px', display: 'flex', justifyContent: 'center', gap: '12px' }}>
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={dealsOffset === 0}
                        onClick={() => setDealsOffset((prev) => Math.max(0, prev - dealsLimit))}
                      >
                        이전 쪽
                      </button>
                      <span style={{ alignSelf: 'center', fontSize: '14px' }}>
                        {Math.floor(dealsOffset / dealsLimit) + 1} / {Math.ceil(dealsTotal / dealsLimit)} 쪽
                      </span>
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={dealsOffset + dealsLimit >= dealsTotal}
                        onClick={() => setDealsOffset((prev) => prev + dealsLimit)}
                      >
                        다음 쪽
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>
          </div>
        )}

        {/* VIEW 4: WISHLIST */}
        {isLoggedIn && view === 'wishlist' && (
          <section className="wishlist-page">
            <div className="sec-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
              <div>
                <h1>위시리스트 ({displayedWishlistItems.length}개)</h1>
                <p className="muted">Steam 위시리스트에 담긴 게임들의 할인 현황입니다.</p>
              </div>
              <button
                type="button"
                className="btn-ghost sm"
                disabled={loading || refreshing}
                onClick={() => handleRefreshView('wishlist')}
              >
                {refreshing ? '새로고침 중...' : '↻ 새로고침'}
              </button>
            </div>

            {loading ? (
              <p className="muted" style={{ padding: '40px 0', textAlign: 'center' }}>
                위시리스트를 불러오는 중입니다...
              </p>
            ) : displayedWishlistItems.length > 0 ? (
              <div className="grid">
                {displayedWishlistItems.map((item) => {
                  const displayTitle = getDisplayTitle(item);
                  const koreanSupported = isKoreanSupported(item);
                  return (
                    <article className="dc" key={item.appId}>
                      <div style={{ position: 'relative' }}>
                        <button
                          type="button"
                          className="cover-btn"
                          onClick={() => setSelectedAppId(item.appId)}
                        >
                          <GameBanner appId={item.appId} title={displayTitle} bannerUrl={item.bannerUrl} />
                        </button>
                        {item.deal && <span className="cover-cut">−{item.deal.discountRate}%</span>}
                      </div>

                      <div className="dc-body" style={{ flex: 1 }}>
                        <h3 className="dc-title">
                          <button
                            type="button"
                            className="link"
                            onClick={() => setSelectedAppId(item.appId)}
                          >
                            {displayTitle}
                          </button>
                        </h3>

                        {item.deal ? (
                          <div className="dc-price">
                            <s>{fmtWon(item.deal.regularPrice)}</s>
                            <b>{fmtWon(item.deal.salePrice)}</b>
                            {item.deal.isLowest && <span className="pill low">역대 최저가</span>}
                            {koreanSupported && <span className="pill low">한국어 지원</span>}
                          </div>
                        ) : (
                          <div className="dc-price">
                            <span className="muted" style={{ fontSize: '12px' }}>지금은 할인 안 함</span>
                            {koreanSupported && <span className="pill low">한국어 지원</span>}
                          </div>
                        )}

                        {item.appId && (
                          <div style={{ marginTop: 'auto', paddingTop: '6px' }}>
                            <a
                              href={getSteamStoreUrl(item.appId)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="btn-ghost sm"
                              style={{
                                width: '100%',
                                textDecoration: 'none',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: '12px',
                              }}
                            >
                              Steam 스토어 보기
                            </a>
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="empty">
                <p>위시리스트에 등록된 게임이 없습니다.</p>
              </div>
            )}
          </section>
        )}

        {/* VIEW 5: LIBRARY */}
        {isLoggedIn && view === 'library' && (
          <section className="library-page">
            <div className="sec-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
              <div>
                <h1>내 게임 ({libTotal}개)</h1>
                <p className="muted">내가 보유한 Steam 게임과 플레이 기록입니다.</p>
              </div>
              <button
                type="button"
                className="btn-ghost sm"
                disabled={loading || refreshing}
                onClick={() => handleRefreshView('library')}
              >
                {refreshing ? '새로고침 중...' : '↻ 새로고침'}
              </button>
            </div>

            {libTasteTags.length > 0 && (
              <div className="taste-card" style={{ width: '100%', marginBottom: '20px' }}>
                <div className="taste">
                  <span className="sum-title">내 취향 1~5위: </span>
                  <span style={{ fontWeight: '600', color: '#0b7f63' }}>
                    {libTasteTags.join(' · ')}
                  </span>
                </div>
              </div>
            )}

            <div className="prio" style={{ marginBottom: '16px' }}>
              {[
                { key: 'PLAYTIME', label: '많이 한 순' },
                { key: 'RECENT_PLAYTIME', label: '최신 순' },
                { key: 'MATCH', label: '매칭 높은 순' },
              ].map((s) => (
                <button
                  key={s.key}
                  type="button"
                  className="chip"
                  aria-pressed={libSort === s.key}
                  onClick={() => handleLibSortChange(s.key)}
                >
                  {s.label}
                </button>
              ))}
            </div>

            {loading ? (
              <p className="muted" style={{ padding: '40px 0', textAlign: 'center' }}>
                내 게임 목록을 불러오는 중입니다...
              </p>
            ) : (
              <>
                <div className="rec-list">
                  {displayedLibItems.length > 0 ? (
                    displayedLibItems.map((item) => {
                      const recentMins = getRecentMinutes(item);
                      const displayTitle = getDisplayTitle(item);
                      return (
                        <article className="rc" key={item.appId}>
                          <button
                            type="button"
                            className="cover-btn"
                            onClick={() => setSelectedAppId(item.appId)}
                          >
                            <GameBanner appId={item.appId} title={displayTitle} bannerUrl={item.bannerUrl} />
                          </button>

                          <div className="rc-body">
                            <h3 className="rc-title">
                              <button
                                type="button"
                                className="link"
                                onClick={() => setSelectedAppId(item.appId)}
                              >
                                {displayTitle}
                              </button>
                            </h3>

                            <div className="muted" style={{ fontSize: '13px', marginTop: '4px' }}>
                              총 플레이 시간: {formatHoursFromMinutes(getTotalMinutes(item))}
                              {recentMins > 0 && ` (최근 2주: ${formatHoursFromMinutes(recentMins)})`}
                            </div>
                          </div>

                          <div className="score">
                            <div className="ring-val">
                              <b>{item.matchPoint != null && item.matchPoint !== '' ? item.matchPoint : '-'}</b>
                              <small>{item.matchPoint != null && item.matchPoint !== '' ? '매칭 점수' : '점수 준비 중'}</small>
                            </div>
                          </div>
                        </article>
                      );
                    })
                  ) : (
                    <div className="empty">
                      <p>보유한 게임이 없거나 불러올 수 없습니다.</p>
                    </div>
                  )}
                </div>

                {libTotal > 20 && (
                  <div style={{ marginTop: '20px', textAlign: 'center' }}>
                    <button type="button" className="btn-more" onClick={handleNextLibPage}>
                      다른 게임 보기 (현재 {libPage}페이지)
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {/* VIEW 6: ASK */}
        {isLoggedIn && view === 'ask' && (
          <section className="ask">
            <div className="ask-head">
              <h1>자연어로 물어보기</h1>
              <p className="muted">원하는 조건을 말로 설명해서 찾아보세요.</p>
            </div>

            <form className="ask-form" onSubmit={handleAsk}>
              <input
                type="text"
                placeholder="예: 2만 원 이하로 할인 중인 전략 게임 알려줘"
                value={askText}
                onChange={(e) => setAskText(e.target.value)}
                disabled={askLoading}
              />
              <button type="submit" className="btn" disabled={askLoading || !askText.trim()}>
                {askLoading ? '처리 중...' : '질문하기'}
              </button>
            </form>

            {askLoading && (
              <div className="empty" style={{ marginTop: '20px' }}>
                <p style={{ fontWeight: '700', color: '#0b7f63', marginBottom: '4px' }}>
                  질문을 받아서 처리 중입니다...
                </p>
                <p className="muted" style={{ fontSize: '13px' }}>
                  “{askSubmittedQuery}” 내용을 분석하고 있어요. 잠시만 기다려 주세요.
                </p>
              </div>
            )}

            {!askLoading && askError && (
              <div className="empty" style={{ marginTop: '20px' }}>
                <p style={{ color: '#ef4444' }}>{askError}</p>
              </div>
            )}

            {!askLoading && askRes && (
              <div className="ans" style={{ marginTop: '20px' }}>
                {displayedAskItems ? (
                  displayedAskItems.length > 0 ? (
                    <div className="rec-list">
                      {displayedAskItems.map((item, idx) => {
                        const detail = item.appId != null ? askDetailMap[item.appId] : null;
                        const displayTitle = getDisplayTitle(detail) || getDisplayTitle(item);
                        const mergedBannerUrl = item.bannerUrl || detail?.bannerUrl || null;
                        const mergedDeal = item.deal || detail?.deal || null;
                        const isWishlisted =
                          detail?.wishlisted || (item.appId != null && wishlistedAppIds.has(item.appId));
                        const koreanSupported = isKoreanSupported(detail) || isKoreanSupported(item);

                        const matchPoint = item.recPoint ?? detail?.match?.matchPoint ?? null;
                        const detailReasonsList = getDetailReasons(detail);

                        return (
                          <article className="rc" key={item.appId ?? `${displayTitle}-${idx}`}>
                            <button
                              type="button"
                              className="cover-btn"
                              onClick={() => item.appId != null && setSelectedAppId(item.appId)}
                            >
                              <GameBanner appId={item.appId} title={displayTitle} bannerUrl={mergedBannerUrl} />
                            </button>

                            <div className="rc-body">
                              <p className="rc-rank">{idx + 1}위</p>
                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '8px',
                                  flexWrap: 'wrap',
                                  marginBottom: '4px',
                                }}
                              >
                                <h3 className="rc-title" style={{ marginBottom: 0 }}>
                                  <button
                                    type="button"
                                    className="link"
                                    onClick={() => item.appId != null && setSelectedAppId(item.appId)}
                                  >
                                    {displayTitle}
                                  </button>
                                </h3>
                                {detail?.owned && <span className="pill own">보유 게임</span>}
                                {isWishlisted && <span className="pill wish">찜한 게임</span>}
                              </div>

                              {mergedDeal ? (
                                <div className="price">
                                  <span className="cut">−{mergedDeal.discountRate}%</span>
                                  {mergedDeal.regularPrice != null && <s>{fmtWon(mergedDeal.regularPrice)}</s>}
                                  <b>{fmtWon(mergedDeal.salePrice)}</b>
                                  {mergedDeal.isLowest && <span className="pill low">역대 최저가</span>}
                                  {koreanSupported && <span className="pill low">한국어 지원</span>}
                                  {mergedDeal.expiresAt && (
                                    <span className="ends">{fmtLeftText(mergedDeal.expiresAt)}</span>
                                  )}
                                </div>
                              ) : item.plainPrice != null ? (
                                <div className="price">
                                  <b>{fmtWon(item.plainPrice)}</b>
                                  {koreanSupported && <span className="pill low">한국어 지원</span>}
                                </div>
                              ) : (
                                <div className="price">
                                  <span className="muted">지금은 할인 중이 아닙니다</span>
                                  {koreanSupported && <span className="pill low">한국어 지원</span>}
                                </div>
                              )}

                              {(item.matchedTags.length > 0 ||
                                detailReasonsList.length > 0 ||
                                item.extraNotes.length > 0) && (
                                <ul className="why" style={{ marginTop: '8px' }}>
                                  {item.matchedTags.length > 0 && (
                                    <li>
                                      <span className="r-label">취향 태그</span>
                                      <span className="r-main">{item.matchedTags.join(' · ')}</span>
                                    </li>
                                  )}
                                  {item.matchedTags.length === 0 &&
                                    detailReasonsList.map((reasonText, rIdx) => {
                                      const colonIdx = reasonText.indexOf(':');
                                      if (colonIdx !== -1) {
                                        return (
                                          <li key={`dr-${rIdx}`}>
                                            <span className="r-label">{reasonText.slice(0, colonIdx).trim()}</span>
                                            <span className="r-main">{reasonText.slice(colonIdx + 1).trim()}</span>
                                          </li>
                                        );
                                      }
                                      return (
                                        <li key={`dr-${rIdx}`}>
                                          <span className="r-label">추천 이유</span>
                                          <span className="r-main">{reasonText}</span>
                                        </li>
                                      );
                                    })}
                                  {item.extraNotes.map((note, nIdx) => (
                                    <li key={`note-${nIdx}`}>
                                      <span className="r-label">{note.label}</span>
                                      <span className="r-main">{note.value}</span>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>

                            <div className="score">
                              <div className="ring-val">
                                <b>{matchPoint != null ? matchPoint : '-'}</b>
                                <small>{matchPoint != null ? '추천 점수' : '점수 없음'}</small>
                              </div>
                              {item.appId != null && (
                                <a
                                  href={getSteamStoreUrl(item.appId)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="btn-ghost sm"
                                  style={{
                                    marginTop: '10px',
                                    textDecoration: 'none',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    fontSize: '12px',
                                  }}
                                  onClick={handleOpenSteamWishlist}
                                >
                                  {isWishlisted ? '♥ Steam 찜됨' : '♡ Steam 찜하기'}
                                </a>
                              )}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="empty">
                      <p>조건에 맞는 게임을 찾지 못했습니다.</p>
                    </div>
                  )
                ) : (
                  <div className="tbl-wrap">
                    <table>
                      <thead>
                        <tr>
                          {askRes.columns?.map((col) => (
                            <th key={col}>{col}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {askRes.rows?.map((row, rIdx) => (
                          <tr key={rIdx}>
                            {row.map((cell, cIdx) => (
                              <td key={cIdx}>{cell}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </main>

      {/* 상세 모달 (Drawer) */}
      {selectedAppId && (
        <div className="drawer-wrap">
          <div className="drawer-back" onClick={() => setSelectedAppId(null)}></div>
          <aside className="drawer">
            <div className="dr-top">
              <button type="button" className="btn-ghost" onClick={() => setSelectedAppId(null)}>
                닫기
              </button>
            </div>

            {detailLoading ? (
              <p className="muted">게임 정보를 불러오는 중입니다...</p>
            ) : detailError ? (
              <div className="dr-error">
                <p style={{ color: '#ef4444', marginBottom: '16px' }}>{detailError}</p>
              </div>
            ) : selectedGameDetail ? (
              <>
                <GameBanner
                  appId={selectedGameDetail.appId}
                  title={detailDisplayTitle}
                  bannerUrl={selectedGameDetail.bannerUrl}
                  className="dr-banner"
                />

                <h2
                  style={{
                    marginTop: '12px',
                    color: isDarkMode ? '#f8fafc' : '#111827',
                  }}
                >
                  {detailDisplayTitle}
                </h2>

                {detailDescription && (
                  <div
                    style={{
                      marginTop: '10px',
                      marginBottom: '4px',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      backgroundColor: isDarkMode ? '#0f172a' : '#f8fafc',
                      border: isDarkMode ? '1px solid #334155' : '1px solid #e2e8f0',
                      fontSize: '13px',
                      lineHeight: '1.6',
                      color: isDarkMode ? '#cbd5e1' : '#374151',
                      whiteSpace: 'pre-line',
                      wordBreak: 'keep-all',
                    }}
                  >
                    {detailDescription}
                  </div>
                )}

                {(selectedGameDetail.match || detailReasons.length > 0) && (
                  <div
                    className="match-box"
                    style={{
                      background: isDarkMode ? '#0f2922' : '#e6f4f1',
                      padding: '12px',
                      borderRadius: '8px',
                      margin: '12px 0',
                      border: '1px solid #0b7f63',
                    }}
                  >
                    <div style={{ fontWeight: 'bold', color: '#0b7f63', fontSize: '15px' }}>
                      매칭 포인트: {hasDetailMatchPoint ? `${detailMatchPoint}점` : '-'}
                    </div>
                    {detailReasons.length > 0 && (
                      <ul
                        style={{
                          fontSize: '12px',
                          marginTop: '6px',
                          color: isDarkMode ? '#e2e8f0' : '#374151',
                          paddingLeft: '16px',
                        }}
                      >
                        {detailReasons.map((r, i) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {(selectedGameDetail.owned || selectedGameDetail.wishlisted) && (
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', margin: '8px 0' }}>
                    {selectedGameDetail.owned && <span className="pill own">이미 가진 게임</span>}
                    {selectedGameDetail.wishlisted && <span className="pill wish">위시리스트에 있음</span>}
                  </div>
                )}

                <div
                  className="dr-meta"
                  style={{
                    fontSize: '13px',
                    color: isDarkMode ? '#cbd5e1' : '#4b5563',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px',
                  }}
                >
                  {selectedGameDetail.review && (
                    <div>
                      <b>평가:</b> Steam 긍정 {selectedGameDetail.review.score}% ({selectedGameDetail.review.count?.toLocaleString()}개)
                    </div>
                  )}
                  {selectedGameDetail.releaseDate && <div><b>출시일:</b> {selectedGameDetail.releaseDate}</div>}
                  {detailDevelopers && <div><b>개발사:</b> {detailDevelopers}</div>}
                  {selectedGameDetail.publishers?.length > 0 && (
                    <div><b>배급사:</b> {selectedGameDetail.publishers.join(', ')}</div>
                  )}
                </div>

                {selectedGameDetail.deal ? (
                  <div className="dr-price" style={{ margin: '16px 0' }}>
                    <div
                      className="price"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '8px',
                        flexWrap: 'wrap',
                      }}
                    >
                      <span className="cut">−{selectedGameDetail.deal.discountRate}%</span>
                      <s>{fmtWon(selectedGameDetail.deal.regularPrice)}</s>
                      <b>{fmtWon(selectedGameDetail.deal.salePrice)}</b>
                      {selectedGameDetail.deal.isLowest && <span className="pill low">역대 최저가</span>}
                      {detailKoreanSupported && <span className="pill low">한국어 지원</span>}
                    </div>
                  </div>
                ) : (
                  <div
                    className="price"
                    style={{
                      margin: '16px 0',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <span className="muted">현재 할인 진행 중이 아닙니다.</span>
                    {detailKoreanSupported && <span className="pill low">한국어 지원</span>}
                  </div>
                )}

                {selectedGameDetail.tags?.length > 0 && (
                  <div
                    style={{
                      marginTop: '8px',
                      fontSize: '13px',
                      color: isDarkMode ? '#cbd5e1' : '#374151',
                    }}
                  >
                    <b>태그:</b> {selectedGameDetail.tags.join(', ')}
                  </div>
                )}

                {selectedGameDetail.appId && (
                  <div style={{ marginTop: 'auto', paddingTop: '20px' }}>
                    <a
                      href={getSteamStoreUrl(selectedGameDetail.appId)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={selectedGameDetail.owned ? 'btn-ghost' : 'btn'}
                      style={{ display: 'block', textAlign: 'center', textDecoration: 'none' }}
                      onClick={!selectedGameDetail.owned ? handleOpenSteamWishlist : undefined}
                    >
                      {selectedGameDetail.owned
                        ? 'Steam에서 보기'
                        : selectedGameDetail.wishlisted
                          ? 'Steam에서 구매하기'
                          : 'Steam에서 구매/찜하기'}
                    </a>
                  </div>
                )}
              </>
            ) : null}
          </aside>
        </div>
      )}

      {/* 스낵바 토스트 */}
      <div className={`toast ${toastShow ? 'show' : ''}`} role="status">
        {toastMsg}
      </div>
    </div>
  );
}