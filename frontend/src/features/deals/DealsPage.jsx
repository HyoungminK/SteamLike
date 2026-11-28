import React from 'react';
import GameBanner from '../../components/common/GameBanner';
import DealInfo from '../../components/common/DealInfo';

export default function DealsPage({ app }) {
  const {
    isLoggedIn,
    view,
    fQInput,
    setFQInput,
    fTag,
    setFTag,
    fMaxPrice,
    setFMaxPrice,
    fMinCut,
    setFMinCut,
    fSort,
    setFSort,
    loading,
    refreshing,
    handleRefreshView,
    displayedDealsItems,
    wishlistedAppIds,
    getDisplayTitle,
    isKoreanSupported,
    setSelectedAppId,
    getSteamStoreUrl,
    handleOpenSteamWishlist,
    dealsOffset,
    dealsLimit,
    dealsTotal,
    setDealsOffset
  } = app;

  return (
    <>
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
                              />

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
    </>
  );
}
