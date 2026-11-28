import React from 'react';
import GameBanner from '../../components/common/GameBanner';

export default function LibraryPage({ app }) {
  const {
    isLoggedIn,
    view,
    libTotal,
    loading,
    refreshing,
    handleRefreshView,
    libTasteTags,
    libSort,
    handleLibSortChange,
    displayedLibItems,
    getDisplayTitle,
    isKoreanSupported,
    setSelectedAppId,
    fmtWon,
    getRecentMinutes,
    getTotalMinutes,
    formatHoursFromMinutes,
    libPage,
    handleNextLibPage
  } = app;

  return (
    <>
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
    </>
  );
}
