import { useCallback, useEffect, useRef, useState } from 'react';
import { getDeals } from '../../api';

/** 할인 목록의 필터/페이지 상태와 공통 조회 함수를 관리합니다. */
export function useDealsState() {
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
  const requestIdRef = useRef(0);

  /** 화면 진입/필터 변경과 새로고침이 동일한 API 호출 경로를 사용합니다. */
  const reloadDeals = useCallback(async (params, shouldApply = () => true) => {
    const requestId = ++requestIdRef.current;
    const isCurrent = () => requestIdRef.current === requestId && shouldApply();

    try {
      const res = await getDeals(params);
      if (!isCurrent()) return null;
      setDealsItems(res.items || []);
      setDealsTotal(res.total || 0);
      return res;
    } catch (error) {
      if (!isCurrent()) return null;
      throw error;
    }
  }, []);

  const reloadCurrentDeals = useCallback((userId, shouldApply = () => true) => {
    const params = {
      sort: fSort,
      limit: dealsLimit,
      offset: dealsOffset,
      q: fQDebounced || undefined,
      tag: fTag.trim() || undefined,
      maxPrice: fMaxPrice !== '' ? fMaxPrice : undefined,
      minDiscount: fMinCut > 0 ? fMinCut : undefined,
      excludeOwnedBy: userId,
    };
    return reloadDeals(params, shouldApply);
  }, [reloadDeals, fSort, dealsLimit, dealsOffset, fQDebounced, fTag, fMaxPrice, fMinCut]);

  const invalidateDealsRequest = useCallback(() => {
    requestIdRef.current += 1;
  }, []);

  return {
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
  };
}

/** 기존 검색어 디바운스(300ms)와 offset 초기화 effect를 유지합니다. */
export function useDealsDebounceEffect({ fQInput, setFQDebounced, setDealsOffset }) {
  useEffect(() => {
    const timer = setTimeout(() => {
      setFQDebounced(fQInput.trim());
      setDealsOffset(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [fQInput, setFQDebounced, setDealsOffset]);
}

/** 기존 파라미터와 조회 시점을 유지하고, 최신 필터 요청만 반영합니다. */
export function useDealsLoadEffect({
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
}) {
  const userId = userInfo?.userId;

  useEffect(() => {
    if (!isLoggedIn || view !== 'deals' || !userId) return undefined;

    let active = true;
    const activeUserId = userId;
    setLoading(true);

    reloadCurrentDeals(activeUserId, () => active)
      .catch((error) => {
        if (active) showToast(error.message || '할인 목록을 불러오지 못했습니다.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      invalidateDealsRequest();
      setLoading(false);
    };
  }, [
    isLoggedIn,
    view,
    userId,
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
  ]);
}
