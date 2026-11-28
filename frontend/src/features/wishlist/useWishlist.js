import { useCallback, useEffect, useRef, useState } from 'react';
import { getWishlist } from '../../api';

/** 위시리스트 데이터와 사용자 요약 개수 동기화를 관리합니다. */
export function useWishlistState({ setUserInfo }) {
  const [wishlistItems, setWishlistItems] = useState([]);
  const requestIdRef = useRef(0);

  /** 화면 진입과 새로고침이 동일한 위시리스트 조회 함수를 사용합니다. */
  const syncWishlistState = useCallback(async (activeUserId, shouldApply = () => true) => {
    const requestId = ++requestIdRef.current;
    const isCurrent = () => requestIdRef.current === requestId && shouldApply();

    try {
      const res = await getWishlist(activeUserId);
      if (!isCurrent()) return null;

      const nextItems = res.items || [];
      setWishlistItems(nextItems);
      const nextCount = typeof res.count === 'number' ? res.count : nextItems.length;
      setUserInfo((prev) => {
        if (!prev || !isCurrent()) return prev;
        return prev.wishlistCount === nextCount ? prev : { ...prev, wishlistCount: nextCount };
      });
      return res;
    } catch (error) {
      if (!isCurrent()) return null;
      throw error;
    }
  }, [setUserInfo]);

  const invalidateWishlistRequest = useCallback(() => {
    requestIdRef.current += 1;
  }, []);

  return {
    wishlistItems,
    setWishlistItems,
    syncWishlistState,
    invalidateWishlistRequest,
  };
}

/** 기존 위시리스트 화면 진입 시 조회 effect를 공통 조회 함수로 통합합니다. */
export function useWishlistLoadEffect({
  isLoggedIn,
  view,
  userInfo,
  setLoading,
  syncWishlistState,
  invalidateWishlistRequest,
  showToast,
}) {
  const userId = userInfo?.userId;

  useEffect(() => {
    if (!isLoggedIn || view !== 'wishlist' || !userId) return undefined;

    let active = true;
    const activeUserId = userId;
    setLoading(true);

    syncWishlistState(activeUserId, () => active)
      .catch((error) => {
        if (active) showToast(error.message || '위시리스트를 불러오지 못했습니다.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      invalidateWishlistRequest();
      setLoading(false);
    };
  }, [
    isLoggedIn,
    view,
    userId,
    setLoading,
    syncWishlistState,
    invalidateWishlistRequest,
    showToast,
  ]);
}
