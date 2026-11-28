import React from 'react';
import GameBanner from '../../components/common/GameBanner';
import DealInfo from '../../components/common/DealInfo';

export default function WishlistPage({ app }) {
  const {
    isLoggedIn,
    view,
    displayedWishlistItems,
    loading,
    refreshing,
    handleRefreshView,
    getDisplayTitle,
    isKoreanSupported,
    setSelectedAppId,
    getSteamStoreUrl,
    handleOpenSteamWishlist
  } = app;

  return (
    <>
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

                        <DealInfo
                          deal={item.deal}
                          koreanSupported={koreanSupported}
                          noDealText="지금은 할인 안 함"
                          variant="card"
                        />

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
    </>
  );
}
