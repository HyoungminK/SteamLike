import { useCallback, useEffect, useRef, useState } from 'react';
import { getRecommendations, getDeals } from '../../api';

/** 맞춤 추천의 상태와 조회 함수를 관리합니다. */
export function useRecommendationState() {
  const [priority, setPriority] = useState('MATCH');
  const [onlyDiscounted, setOnlyDiscounted] = useState(false);
  const [onlyKoreanSupported, setOnlyKoreanSupported] = useState(false);
  const [recPage, setRecPage] = useState(1);
  const [recTotal, setRecTotal] = useState(0);
  const [recommendItems, setRecommendItems] = useState([]);
  const [fallbackDeals, setFallbackDeals] = useState([]);
  const requestIdRef = useRef(0);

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

  /** 일반 조회와 새로고침이 같은 요청/상태 갱신 경로를 사용합니다. */
  const reloadRecommendations = useCallback(async (
    userId,
    requestedPriority,
    requestedPage,
    { shouldApply = () => true, awaitFallback = false } = {},
  ) => {
    const requestId = ++requestIdRef.current;
    const isCurrent = () => requestIdRef.current === requestId && shouldApply();

    try {
      const res = await getRecommendations(userId, requestedPriority, requestedPage);
      if (!isCurrent()) return null;

      setRecommendItems(res.items || []);
      setRecTotal(res.total || 0);

      if ((res.count === 0 || (res.items && res.items.length === 0)) && res.page === 1) {
        const loadFallbackDeals = async () => {
          try {
            const dealsRes = await getDeals({
              sort: 'rating',
              excludeOwnedBy: userId,
              limit: 20,
            });
            if (isCurrent()) setFallbackDeals(dealsRes.items || []);
          } catch (error) {
            if (isCurrent()) setFallbackDeals([]);
            // 명시적인 새로고침은 기존처럼 보조 목록 요청 오류도 상위로 전달합니다.
            if (awaitFallback && isCurrent()) throw error;
          }
        };

        // 일반 화면 조회는 기존처럼 추천 로딩을 먼저 끝내고 보조 목록은 뒤에서 갱신합니다.
        // 명시적인 새로고침에서는 기존처럼 보조 목록까지 기다리고 오류도 전달합니다.
        if (awaitFallback) await loadFallbackDeals();
        else void loadFallbackDeals();
      } else {
        setFallbackDeals([]);
      }

      return res;
    } catch (error) {
      if (!isCurrent()) return null;
      throw error;
    }
  }, []);

  const invalidateRecommendationsRequest = useCallback(() => {
    requestIdRef.current += 1;
  }, []);

  return {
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
    handlePriorityChange,
    handleNextRecPage,
    reloadRecommendations,
    invalidateRecommendationsRequest,
  };
}

/** 기존 추천 조회 effect를 유지하면서 이전 요청의 늦은 응답을 무시합니다. */
export function useRecommendationsLoadEffect({
  isLoggedIn,
  view,
  userInfo,
  priority,
  recPage,
  setLoading,
  reloadRecommendations,
  invalidateRecommendationsRequest,
  showToast,
}) {
  const userId = userInfo?.userId;

  useEffect(() => {
    if (!isLoggedIn || view !== 'recommend' || !userId) return undefined;

    let active = true;
    const activeUserId = userId;
    setLoading(true);

    reloadRecommendations(activeUserId, priority, recPage, { shouldApply: () => active })
      .catch((error) => {
        if (active) showToast(error.message || '추천 목록을 불러오지 못했습니다.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      invalidateRecommendationsRequest();
      setLoading(false);
    };
  }, [
    isLoggedIn,
    view,
    userId,
    priority,
    recPage,
    setLoading,
    reloadRecommendations,
    invalidateRecommendationsRequest,
    showToast,
  ]);
}
