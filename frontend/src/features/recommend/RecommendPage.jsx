import React from 'react';
import GameBanner from '../../components/common/GameBanner';
import DealInfo from '../../components/common/DealInfo';

export default function RecommendPage({ app }) {
  const {
    isLoggedIn,
    view,
    libTasteTags,
    recentTopGames,
    getRecentMinutes,
    getDisplayTitle,
    formatHoursFromMinutes,
    loading,
    refreshing,
    handleRefreshView,
    userInfo,
    onlyDiscounted,
    setOnlyDiscounted,
    onlyKoreanSupported,
    setOnlyKoreanSupported,
    priority,
    handlePriorityChange,
    handleNextRecPage,
    isDarkMode,
    displayedRecommendItems,
    recommendItems,
    recTotal,
    recPage,
    wishlistedAppIds,
    isKoreanSupported,
    setSelectedAppId,
    getSteamStoreUrl,
    handleOpenSteamWishlist,
    displayedFallbackDeals
  } = app;

  // 정렬 값이 ENDING인 경우에만 기존 남은 기간 표시를 사용한다.
  const isEndingPriority = String(priority ?? '').trim().toUpperCase() === 'ENDING';

  return (
    <>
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
                    {onlyDiscounted && onlyKoreanSupported
                      ? '현재 할인 중이며 한국어를 지원하는 게임 가운데, 나와 잘 맞는 게임이에요.'
                      : onlyDiscounted
                        ? '지금 할인 중이고 평가가 검증된 게임 가운데, 나와 잘 맞는 게임이에요.'
                        : onlyKoreanSupported
                          ? '한국어를 지원하는 게임 가운데, 나와 잘 맞는 게임이에요.'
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
                    <button
                      type="button"
                      aria-pressed={onlyKoreanSupported}
                      onClick={() => setOnlyKoreanSupported((prev) => !prev)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '7px',
                        padding: '6px 12px',
                        borderRadius: '8px',
                        fontSize: '13px',
                        fontWeight: '600',
                        cursor: 'pointer',
                        border: onlyKoreanSupported
                          ? '1px solid #0b7f63'
                          : isDarkMode
                            ? '1px solid #475569'
                            : '1px solid #cbd5e1',
                        backgroundColor: onlyKoreanSupported
                          ? isDarkMode
                            ? '#0f2922'
                            : '#e6f4f1'
                          : isDarkMode
                            ? '#1e293b'
                            : '#f8fafc',
                        color: onlyKoreanSupported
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
                          border: onlyKoreanSupported
                            ? '1px solid #0b7f63'
                            : isDarkMode
                              ? '1px solid #64748b'
                              : '1px solid #94a3b8',
                          backgroundColor: onlyKoreanSupported ? '#0b7f63' : 'transparent',
                          color: onlyKoreanSupported ? '#ffffff' : 'transparent',
                        }}
                      >
                        ✓
                      </span>
                      <span>한국어 지원 게임</span>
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

                                <DealInfo
                                  deal={item.deal}
                                  koreanSupported={koreanSupported}
                                  noDealText="지금은 할인 중이 아닙니다"
                                  variant="row"
                                  showRemaining={isEndingPriority}
                                />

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
                                <DealInfo
                                  deal={item.deal}
                                  koreanSupported={koreanSupported}
                                  noDealText="현재 할인 정보가 없습니다"
                                  variant="card"
                                  showRemaining={isEndingPriority}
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
    </>
  );
}
