import { useCallback, useEffect, useRef, useState } from 'react';
import { getUserLibrary } from '../../api';
import { extractRecentPlaytimeItems } from '../../utils/libraryUtils';

/** 내 게임의 정렬, 페이지, 목록, 취향 태그 및 공통 조회 함수를 관리합니다. */
export function useLibraryState() {
  const [libSort, setLibSort] = useState('PLAYTIME');
  const [libPage, setLibPage] = useState(1);
  const [libTotal, setLibTotal] = useState(0);
  const [libItems, setLibItems] = useState([]);
  const [recentPlaytimeItems, setRecentPlaytimeItems] = useState([]);
  const [libTasteTags, setLibTasteTags] = useState([]);
  const requestIdsRef = useRef({ library: 0, recent: 0 });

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

  /** 일반 라이브러리와 최근 플레이 목록은 서로 다른 요청 채널로 관리합니다. */
  const reloadLibrary = useCallback(async (
    activeUserId,
    requestedSort = 'PLAYTIME',
    requestedPage = 1,
    { updateMeta = true, preserveEmptyTasteTags = false, shouldApply = () => true } = {},
  ) => {
    const channel = requestedSort === 'RECENT_PLAYTIME' ? 'recent' : 'library';
    const requestId = ++requestIdsRef.current[channel];
    const isCurrent = () => requestIdsRef.current[channel] === requestId && shouldApply();

    try {
      const res = await getUserLibrary(activeUserId, requestedSort, requestedPage);
      if (!isCurrent()) return null;

      if (requestedSort === 'RECENT_PLAYTIME') {
        setRecentPlaytimeItems(extractRecentPlaytimeItems(res));
        if (updateMeta) {
          if (typeof res.total === 'number') setLibTotal(res.total);
          if (preserveEmptyTasteTags ? res.tasteTags?.length : Array.isArray(res.tasteTags)) {
            setLibTasteTags(res.tasteTags || []);
          }
        }
      } else {
        setLibItems(res.items || []);
        if (preserveEmptyTasteTags) {
          if (typeof res.total === 'number') setLibTotal(res.total);
          if (res.tasteTags?.length) setLibTasteTags(res.tasteTags);
        } else {
          setLibTotal(res.total || 0);
          setLibTasteTags(res.tasteTags || []);
        }
      }

      return res;
    } catch (error) {
      if (!isCurrent()) return null;
      throw error;
    }
  }, []);

  const invalidateLibraryRequest = useCallback((requestedSort) => {
    if (requestedSort === 'RECENT_PLAYTIME') {
      requestIdsRef.current.recent += 1;
    } else if (requestedSort) {
      requestIdsRef.current.library += 1;
    } else {
      requestIdsRef.current.library += 1;
      requestIdsRef.current.recent += 1;
    }
  }, []);

  return {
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
  };
}

/** 로그인 직후 사이드바용 PLAYTIME/RECENT_PLAYTIME 목록을 불러옵니다. */
export function useLibraryInitialLoadEffect({
  isLoggedIn,
  userInfo,
  reloadLibrary,
  invalidateLibraryRequest,
}) {
  const userId = userInfo?.userId;

  useEffect(() => {
    if (!isLoggedIn || !userId) return undefined;

    let active = true;
    const activeUserId = userId;
    reloadLibrary(activeUserId, 'PLAYTIME', 1, { shouldApply: () => active }).catch(() => {});
    reloadLibrary(activeUserId, 'RECENT_PLAYTIME', 1, {
      updateMeta: false,
      shouldApply: () => active,
    }).catch(() => {});

    return () => {
      active = false;
      invalidateLibraryRequest();
    };
  }, [isLoggedIn, userId, reloadLibrary, invalidateLibraryRequest]);
}

/** 기존 내 게임 화면 조회 및 분기 동작을 공통 조회 함수로 통합합니다. */
export function useLibraryLoadEffect({
  isLoggedIn,
  view,
  userInfo,
  libSort,
  libPage,
  setLoading,
  reloadLibrary,
  invalidateLibraryRequest,
  showToast,
}) {
  const userId = userInfo?.userId;

  useEffect(() => {
    if (!isLoggedIn || view !== 'library' || !userId) return undefined;

    let active = true;
    const activeUserId = userId;
    setLoading(true);

    reloadLibrary(activeUserId, libSort, libPage, {
      preserveEmptyTasteTags: libSort === 'RECENT_PLAYTIME',
      shouldApply: () => active,
    })
      .catch((error) => {
        if (active) showToast(error.message || '내 게임 목록을 불러오지 못했습니다.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      invalidateLibraryRequest(libSort);
      setLoading(false);
    };
  }, [
    isLoggedIn,
    view,
    userId,
    libSort,
    libPage,
    setLoading,
    reloadLibrary,
    invalidateLibraryRequest,
    showToast,
  ]);
}
