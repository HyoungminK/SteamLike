import React, { useState, useEffect, useRef, useEffectEvent } from 'react';
import './App.css';
import AppHeader from './components/layout/AppHeader';
import GameDetailDrawer from './components/game/GameDetailDrawer';
import Toast from './components/common/Toast';
import StartPage from './features/auth/StartPage';
import RecommendPage from './features/recommend/RecommendPage';
import DealsPage from './features/deals/DealsPage';
import WishlistPage from './features/wishlist/WishlistPage';
import LibraryPage from './features/library/LibraryPage';
import AskPage from './features/ask/AskPage';
import { useToast } from './hooks/useToast';
import { useViewRefresh } from './hooks/useViewRefresh';
import { useGlobalSearch } from './features/search/useGlobalSearch';
import { useAsk } from './features/ask/useAsk';
import {
  useRecommendationState,
  useRecommendationsLoadEffect,
} from './features/recommend/useRecommendations';
import {
  useDealsState,
  useDealsDebounceEffect,
  useDealsLoadEffect,
} from './features/deals/useDeals';
import {
  useWishlistState,
  useWishlistLoadEffect,
} from './features/wishlist/useWishlist';
import {
  useLibraryState,
  useLibraryInitialLoadEffect,
  useLibraryLoadEffect,
} from './features/library/useLibrary';
import {
  getDisplayTitle,
  isMatureGame,
  isKoreanSupported,
  getCleanDescription,
} from './utils/gameUtils';
import { fmtWon, fmtLeftText, getSteamStoreUrl } from './utils/formatUtils';
import { extractSearchItems } from './utils/searchUtils';
import { getDetailReasons, getDevelopersText } from './utils/detailUtils';
import { parseAskGames } from './utils/askUtils';
import { createPageContexts } from './utils/createPageContexts';
import {
  extractRecentPlaytimeItems,
  getRecentMinutes,
  getTotalMinutes,
  getLastPlayedTimestamp,
  formatHoursFromMinutes,
  sortByLastPlayed,
} from './utils/libraryUtils';
import { enterSteamUser, getGameDetail, steamLoginUrl } from './api';


export default function App() {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [view, setView] = useState('start');
  const [userInfo, setUserInfo] = useState(null);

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
  const { toastMsg, setToastMsg, toastShow, setToastShow, showToast } = useToast();

  // 상세 모달 상태
  const [selectedAppId, setSelectedAppId] = useState(null);
  const [selectedGameDetail, setSelectedGameDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);

  // 맞춤 추천 상태 및 이벤트 처리
  const {
    priority,
    setPriority,
    onlyDiscounted,
    setOnlyDiscounted,
    onlyKoreanSupported,
    setOnlyKoreanSupported,
    recPage,
    setRecPage,
    recTotal,
    setRecTotal,
    recommendItems,
    setRecommendItems,
    fallbackDeals,
    setFallbackDeals,
    reloadRecommendations,
    invalidateRecommendationsRequest,
    handlePriorityChange,
    handleNextRecPage,
  } = useRecommendationState();

  // 할인 목록 상태
  const {
    dealsItems,
    setDealsItems,
    dealsTotal,
    setDealsTotal,
    dealsLimit,
    dealsOffset,
    setDealsOffset,
    fQInput,
    setFQInput,
    fQDebounced,
    setFQDebounced,
    fTag,
    setFTag,
    fMaxPrice,
    setFMaxPrice,
    fMinCut,
    setFMinCut,
    fSort,
    setFSort,
    reloadCurrentDeals,
    invalidateDealsRequest,
  } = useDealsState();

  // 위시리스트 상태 및 동기화 함수
  const {
    wishlistItems,
    setWishlistItems,
    syncWishlistState,
    invalidateWishlistRequest,
  } = useWishlistState({ setUserInfo });

  // 내 게임 상태 및 페이지 조작 함수
  const {
    libSort,
    setLibSort,
    libPage,
    setLibPage,
    libTotal,
    setLibTotal,
    libItems,
    setLibItems,
    recentPlaytimeItems,
    setRecentPlaytimeItems,
    libTasteTags,
    setLibTasteTags,
    handleLibSortChange,
    handleNextLibPage,
    reloadLibrary,
    invalidateLibraryRequest,
  } = useLibraryState();

  const handleOpenSteamWishlist = () => {
    showToast('Steam 스토어를 열었습니다. 찜하거나 해제한 뒤 새로고침해 주세요.');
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



  // 상단 전체 게임 검색 기능: 상태, 디바운스 조회, 외부 클릭 처리 및 검색 이벤트
  const {
    globalSearchText,
    setGlobalSearchText,
    globalSearchResults,
    setGlobalSearchResults,
    globalSearchSource,
    setGlobalSearchSource,
    globalSearchLoading,
    setGlobalSearchLoading,
    globalSearchMoreLoading,
    setGlobalSearchMoreLoading,
    globalSearchOpen,
    setGlobalSearchOpen,
    globalSearchRef,
    handleSearchMoreFromItad,
    handleGlobalSearchSubmit,
    handleSelectGlobalSearchItem,
  } = useGlobalSearch({
    userInfo,
    showToast,
    setSelectedAppId,
    getDisplayTitle,
  });

  const {
    askText,
    setAskText,
    askLoading,
    setAskLoading,
    askSubmittedQuery,
    setAskSubmittedQuery,
    askRes,
    setAskRes,
    askDetailMap,
    setAskDetailMap,
    askError,
    setAskError,
    handleAsk,
  } = useAsk({ userInfo });

  const { syncSteamUserProfile, handleRefreshView } = useViewRefresh({
    isLoggedIn,
    userInfo,
    refreshing,
    loading,
    setRefreshing,
    setLoading,
    setUserInfo,
    syncWishlistState,
    reloadRecommendations,
    priority,
    recPage,
    reloadCurrentDeals,
    reloadLibrary,
    libSort,
    libPage,
    showToast,
  });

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
          : 'Steam 로그인을 확인하지 못했어요. 다시 시도해 주세요.'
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
  useLibraryInitialLoadEffect({
    isLoggedIn,
    userInfo,
    reloadLibrary,
    invalidateLibraryRequest,
  });

  // 할인 검색 디바운스 (0.3초)
  useDealsDebounceEffect({ fQInput, setFQDebounced, setDealsOffset });

  // Steam 로그인 콜백 처리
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
  useRecommendationsLoadEffect({
    isLoggedIn,
    view,
    userInfo,
    priority,
    recPage,
    setLoading,
    reloadRecommendations,
    invalidateRecommendationsRequest,
    showToast,
  });

  // 할인 목록 불러오기
  useDealsLoadEffect({
    isLoggedIn,
    view,
    userInfo,
    fSort,
    dealsLimit,
    dealsOffset,
    fQDebounced,
    fTag,
    fMaxPrice,
    fMinCut,
    setLoading,
    reloadCurrentDeals,
    invalidateDealsRequest,
    showToast,
  });

  // 위시리스트 불러오기
  useWishlistLoadEffect({
    isLoggedIn,
    view,
    userInfo,
    setLoading,
    syncWishlistState,
    invalidateWishlistRequest,
    showToast,
  });

  // 내 게임 불러오기
  useLibraryLoadEffect({
    isLoggedIn,
    view,
    userInfo,
    libSort,
    libPage,
    setLoading,
    reloadLibrary,
    invalidateLibraryRequest,
    showToast,
  });

  // 게임 상세 불러오기: 선택한 게임의 최신 요청 결과만 반영합니다.
  const activeUserId = userInfo?.userId;
  useEffect(() => {
    let active = true;

    if (selectedAppId) {
      setDetailLoading(true);
      setDetailError(null);
      getGameDetail(selectedAppId, activeUserId)
        .then((res) => {
          if (active) setSelectedGameDetail(res);
        })
        .catch((err) => {
          if (active) setDetailError(err.message || '게임 정보를 불러오지 못했습니다.');
        })
        .finally(() => {
          if (active) setDetailLoading(false);
        });
    } else {
      setSelectedGameDetail(null);
      setDetailError(null);
      setDetailLoading(false);
    }

    return () => {
      active = false;
    };
  }, [selectedAppId, activeUserId]);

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
  const displayedRecommendItems = ageFilteredRecommendItems.filter((item) => {
    const matchesDiscount = !onlyDiscounted || (item.deal != null && (item.deal.discountRate ?? 0) > 0);
    const matchesKorean = !onlyKoreanSupported || isKoreanSupported(item);
    return matchesDiscount && matchesKorean;
  });

  const ageFilteredFallbackDeals = filterByAgeRestriction(fallbackDeals);
  const displayedFallbackDeals = ageFilteredFallbackDeals.filter((item) => {
    const matchesDiscount = !onlyDiscounted || (item.deal != null && (item.deal.discountRate ?? 0) > 0);
    const matchesKorean = !onlyKoreanSupported || isKoreanSupported(item);
    return matchesDiscount && matchesKorean;
  });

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

  const appContext = {
    isLoggedIn,
    setIsLoggedIn,
    view,
    setView,
    userInfo,
    setUserInfo,
    globalSearchText,
    setGlobalSearchText,
    globalSearchResults,
    setGlobalSearchResults,
    globalSearchSource,
    setGlobalSearchSource,
    globalSearchLoading,
    setGlobalSearchLoading,
    globalSearchMoreLoading,
    setGlobalSearchMoreLoading,
    globalSearchOpen,
    setGlobalSearchOpen,
    globalSearchRef,
    ageRestricted,
    setAgeRestricted,
    isDarkMode,
    setIsDarkMode,
    syncing,
    setSyncing,
    loading,
    setLoading,
    refreshing,
    setRefreshing,
    toastMsg,
    setToastMsg,
    toastShow,
    setToastShow,
    selectedAppId,
    setSelectedAppId,
    selectedGameDetail,
    setSelectedGameDetail,
    detailLoading,
    setDetailLoading,
    detailError,
    setDetailError,
    priority,
    setPriority,
    onlyDiscounted,
    setOnlyDiscounted,
    onlyKoreanSupported,
    setOnlyKoreanSupported,
    recPage,
    setRecPage,
    recTotal,
    setRecTotal,
    recommendItems,
    setRecommendItems,
    fallbackDeals,
    setFallbackDeals,
    dealsItems,
    setDealsItems,
    dealsTotal,
    setDealsTotal,
    dealsLimit,
    dealsOffset,
    setDealsOffset,
    fQInput,
    setFQInput,
    fQDebounced,
    setFQDebounced,
    fTag,
    setFTag,
    fMaxPrice,
    setFMaxPrice,
    fMinCut,
    setFMinCut,
    fSort,
    setFSort,
    wishlistItems,
    setWishlistItems,
    libSort,
    setLibSort,
    libPage,
    setLibPage,
    libTotal,
    setLibTotal,
    libItems,
    setLibItems,
    recentPlaytimeItems,
    setRecentPlaytimeItems,
    libTasteTags,
    setLibTasteTags,
    askText,
    setAskText,
    askLoading,
    setAskLoading,
    askSubmittedQuery,
    setAskSubmittedQuery,
    askRes,
    setAskRes,
    askDetailMap,
    setAskDetailMap,
    askError,
    setAskError,
    showToast,
    handleToggleAgeRestricted,
    toggleDarkMode,
    handleOpenSteamWishlist,
    handleSearchMoreFromItad,
    handleGlobalSearchSubmit,
    handleSelectGlobalSearchItem,
    syncSteamUserProfile,
    syncWishlistState,
    handleRefreshView,
    handleLogin,
    handleLogout,
    handlePriorityChange,
    handleNextRecPage,
    handleLibSortChange,
    handleNextLibPage,
    handleAsk,
    filterByAgeRestriction,
    filteredGlobalSearchResults,
    recentTopGames,
    displayedLibItems,
    displayedWishlistItems,
    ageFilteredRecommendItems,
    displayedRecommendItems,
    ageFilteredFallbackDeals,
    displayedFallbackDeals,
    displayedDealsItems,
    parsedAskItems,
    displayedAskItems,
    wishlistedAppIds,
    detailDisplayTitle,
    detailDescription,
    detailMatchPoint,
    hasDetailMatchPoint,
    detailReasons,
    detailDevelopers,
    detailKoreanSupported,
    getDisplayTitle,
    isMatureGame,
    isKoreanSupported,
    getCleanDescription,
    fmtWon,
    fmtLeftText,
    getSteamStoreUrl,
    extractSearchItems,
    getDetailReasons,
    getDevelopersText,
    parseAskGames,
    extractRecentPlaytimeItems,
    getRecentMinutes,
    getTotalMinutes,
    getLastPlayedTimestamp,
    formatHoursFromMinutes,
    sortByLastPlayed,
    steamLoginUrl
  };

  const pageContexts = createPageContexts(appContext);

  return (
    <div className={isDarkMode ? 'dark-mode' : ''}>
      <AppHeader app={pageContexts.header} />

      {/* 메인 영역 */}
      <main>
        <StartPage app={pageContexts.start} />
        <RecommendPage app={pageContexts.recommend} />
        <DealsPage app={pageContexts.deals} />
        <WishlistPage app={pageContexts.wishlist} />
        <LibraryPage app={pageContexts.library} />
        <AskPage app={pageContexts.ask} />
      </main>

      <GameDetailDrawer app={pageContexts.gameDetail} />

      <Toast app={pageContexts.toast} />
    </div>
  );
}