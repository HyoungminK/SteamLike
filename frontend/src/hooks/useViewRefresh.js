import { refreshSteamUser } from '../api';

/**
 * Steam 프로필 동기화와 현재 화면 새로고침을 조정합니다.
 * 목록 조회는 각 기능 Hook의 공통 reload 함수에 위임해
 * 화면 진입/필터 변경/새로고침에서 API 요청 파라미터가 달라지지 않게 합니다.
 */
export function useViewRefresh({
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
}) {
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

  // 각 기능의 reload 함수를 사용해 화면 진입과 새로고침 경로를 통일합니다.
  const handleRefreshView = async (targetView) => {
    if (!isLoggedIn || !userInfo || refreshing || loading) return;
    setRefreshing(true);
    setLoading(true);

    const activeUserId = userInfo.userId;

    try {
      if (targetView === 'recommend') {
        const refreshed = await syncSteamUserProfile(activeUserId);

        await Promise.all([
          reloadRecommendations(activeUserId, priority, recPage, { awaitFallback: true }),
          reloadLibrary(activeUserId, 'PLAYTIME', 1, { preserveEmptyTasteTags: true }),
          reloadLibrary(activeUserId, 'RECENT_PLAYTIME', 1, { updateMeta: false }),
          syncWishlistState(activeUserId),
        ]);

        if (refreshed?.refreshed === false && refreshed?.retryAfterSeconds) {
          showToast(`방금 Steam과 동기화했습니다. ${refreshed.retryAfterSeconds}초 후에 다시 동기화할 수 있어요.`);
        } else {
          showToast('Steam 정보와 맞춤 추천 목록을 새로고침했습니다.');
        }
      } else if (targetView === 'deals') {
        await Promise.all([
          reloadCurrentDeals(activeUserId),
          syncWishlistState(activeUserId),
        ]);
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
        await Promise.all([
          reloadLibrary(activeUserId, libSort, libPage, { preserveEmptyTasteTags: true }),
          syncWishlistState(activeUserId),
        ]);

        if (refreshed?.refreshed === false && refreshed?.retryAfterSeconds) {
          showToast(`방금 Steam과 동기화했습니다. ${refreshed.retryAfterSeconds}초 후에 다시 동기화할 수 있어요.`);
        } else {
          showToast('Steam 정보와 내 게임 목록을 새로고침했습니다.');
        }
      }
    } catch (error) {
      showToast(error.message || '새로고침에 실패했습니다.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  return { syncSteamUserProfile, handleRefreshView };
}
