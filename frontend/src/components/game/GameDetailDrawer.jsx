import React from 'react';
import GameBanner from '../common/GameBanner';
import DealInfo from '../common/DealInfo';

export default function GameDetailDrawer({ app }) {
  const {
    selectedAppId,
    isDarkMode,
    setSelectedAppId,
    detailLoading,
    detailError,
    selectedGameDetail,
    detailDisplayTitle,
    detailDescription,
    detailMatchPoint,
    hasDetailMatchPoint,
    detailReasons,
    detailDevelopers,
    detailKoreanSupported,
    getSteamStoreUrl,
    handleOpenSteamWishlist
  } = app;

  return (
    <>
      {selectedAppId && (
        <div className="drawer-wrap">
          <div className="drawer-back" onClick={() => setSelectedAppId(null)}></div>
          <aside className="drawer">
            <div className="dr-top">
              <button type="button" className="btn-ghost" onClick={() => setSelectedAppId(null)}>
                닫기
              </button>
            </div>

            {detailLoading ? (
              <p className="muted">게임 정보를 불러오는 중입니다...</p>
            ) : detailError ? (
              <div className="dr-error">
                <p style={{ color: '#ef4444', marginBottom: '16px' }}>{detailError}</p>
              </div>
            ) : selectedGameDetail ? (
              <>
                <GameBanner
                  appId={selectedGameDetail.appId}
                  title={detailDisplayTitle}
                  bannerUrl={selectedGameDetail.bannerUrl}
                  className="dr-banner"
                />

                <h2
                  style={{
                    marginTop: '12px',
                    color: isDarkMode ? '#f8fafc' : '#111827',
                  }}
                >
                  {detailDisplayTitle}
                </h2>

                {detailDescription && (
                  <div
                    style={{
                      marginTop: '10px',
                      marginBottom: '4px',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      backgroundColor: isDarkMode ? '#0f172a' : '#f8fafc',
                      border: isDarkMode ? '1px solid #334155' : '1px solid #e2e8f0',
                      fontSize: '13px',
                      lineHeight: '1.6',
                      color: isDarkMode ? '#cbd5e1' : '#374151',
                      whiteSpace: 'pre-line',
                      wordBreak: 'keep-all',
                    }}
                  >
                    {detailDescription}
                  </div>
                )}

                {(selectedGameDetail.match || detailReasons.length > 0) && (
                  <div
                    className="match-box"
                    style={{
                      background: isDarkMode ? '#0f2922' : '#e6f4f1',
                      padding: '12px',
                      borderRadius: '8px',
                      margin: '12px 0',
                      border: '1px solid #0b7f63',
                    }}
                  >
                    <div style={{ fontWeight: 'bold', color: '#0b7f63', fontSize: '15px' }}>
                      매칭 포인트: {hasDetailMatchPoint ? `${detailMatchPoint}점` : '-'}
                    </div>
                    {detailReasons.length > 0 && (
                      <ul
                        style={{
                          fontSize: '12px',
                          marginTop: '6px',
                          color: isDarkMode ? '#e2e8f0' : '#374151',
                          paddingLeft: '16px',
                        }}
                      >
                        {detailReasons.map((r, i) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {(selectedGameDetail.owned || selectedGameDetail.wishlisted) && (
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', margin: '8px 0' }}>
                    {selectedGameDetail.owned && <span className="pill own">이미 가진 게임</span>}
                    {selectedGameDetail.wishlisted && <span className="pill wish">위시리스트에 있음</span>}
                  </div>
                )}

                <div
                  className="dr-meta"
                  style={{
                    fontSize: '13px',
                    color: isDarkMode ? '#cbd5e1' : '#4b5563',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px',
                  }}
                >
                  {selectedGameDetail.review && (
                    <div>
                      <b>평가:</b> Steam 긍정 {selectedGameDetail.review.score}% ({selectedGameDetail.review.count?.toLocaleString()}개)
                    </div>
                  )}
                  {selectedGameDetail.releaseDate && <div><b>출시일:</b> {selectedGameDetail.releaseDate}</div>}
                  {detailDevelopers && <div><b>개발사:</b> {detailDevelopers}</div>}
                  {selectedGameDetail.publishers?.length > 0 && (
                    <div><b>배급사:</b> {selectedGameDetail.publishers.join(', ')}</div>
                  )}
                </div>

                <DealInfo
                  deal={selectedGameDetail.deal}
                  koreanSupported={detailKoreanSupported}
                  noDealText="현재 할인 진행 중이 아닙니다."
                  variant="detail"
                />

                {selectedGameDetail.tags?.length > 0 && (
                  <div
                    style={{
                      marginTop: '8px',
                      fontSize: '13px',
                      color: isDarkMode ? '#cbd5e1' : '#374151',
                    }}
                  >
                    <b>태그:</b> {selectedGameDetail.tags.join(', ')}
                  </div>
                )}

                {selectedGameDetail.appId && (
                  <div style={{ marginTop: 'auto', paddingTop: '20px' }}>
                    <a
                      href={getSteamStoreUrl(selectedGameDetail.appId)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={selectedGameDetail.owned ? 'btn-ghost' : 'btn'}
                      style={{ display: 'block', textAlign: 'center', textDecoration: 'none' }}
                      onClick={!selectedGameDetail.owned ? handleOpenSteamWishlist : undefined}
                    >
                      {selectedGameDetail.owned
                        ? 'Steam에서 보기'
                        : selectedGameDetail.wishlisted
                          ? 'Steam에서 구매하기'
                          : 'Steam에서 구매/찜하기'}
                    </a>
                  </div>
                )}
              </>
            ) : null}
          </aside>
        </div>
      )}
    </>
  );
}
