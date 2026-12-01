import React from 'react';
import GameBanner from '../../components/common/GameBanner';
import DealInfo from '../../components/common/DealInfo';

// AI가 질문을 어떻게 풀었는지(message)와 서버가 실제로 실행한 SQL(sql)을 결과 위에 보여 준다.
// 둘 다 글자로만 넣는다. SQL은 줄바꿈과 공백을 그대로 살리고, 긴 줄은 칸 안에서 접는다.
function AskQueryInfo({ message, sql }) {
  const hasMessage = typeof message === 'string' && message.trim() !== '';
  const hasSql = typeof sql === 'string' && sql.trim() !== '';
  if (!hasMessage && !hasSql) return null;

  return (
    <div className="ask-query">
      {hasMessage && (
        <p className="ask-query-msg">
          <span className="r-label">AI 해석</span>
          <span>{message}</span>
        </p>
      )}
      {hasSql && (
        <div className="ask-query-sql">
          <span className="r-label">실행한 SQL</span>
          <pre>{sql}</pre>
        </div>
      )}
    </div>
  );
}

export default function AskPage({ app }) {
  const {
    isLoggedIn,
    view,
    handleAsk,
    askText,
    setAskText,
    askLoading,
    displayedAskItems,
    askError,
    askSubmittedQuery,
    askRes,
    askDetailMap,
    wishlistedAppIds,
    isDarkMode,
    getDisplayTitle,
    setSelectedAppId,
    getSteamStoreUrl,
    handleOpenSteamWishlist,
    isKoreanSupported,
    getDetailReasons
  } = app;

  return (
    <>
        {isLoggedIn && view === 'ask' && (
          <section className="ask">
            <div className="ask-head">
              <h1>자연어로 물어보기</h1>
              <p className="muted">원하는 조건을 말로 설명해서 찾아보세요.</p>
            </div>

            <form className="ask-form" onSubmit={handleAsk}>
              <input
                type="text"
                placeholder="예: 2만 원 이하로 할인 중인 전략 게임 알려줘"
                value={askText}
                onChange={(e) => setAskText(e.target.value)}
                disabled={askLoading}
              />
              <button type="submit" className="btn" disabled={askLoading || !askText.trim()}>
                {askLoading ? '처리 중...' : '질문하기'}
              </button>
            </form>

            {askLoading && (
              <div className="empty" style={{ marginTop: '20px' }}>
                <p style={{ fontWeight: '700', color: '#0b7f63', marginBottom: '4px' }}>
                  질문을 받아서 처리 중입니다...
                </p>
                <p className="muted" style={{ fontSize: '13px' }}>
                  “{askSubmittedQuery}” 내용을 분석하고 있어요. 잠시만 기다려 주세요.
                </p>
              </div>
            )}

            {!askLoading && askError && (
              <div className="empty" style={{ marginTop: '20px' }}>
                <p style={{ color: '#ef4444' }}>{askError}</p>
              </div>
            )}

            {!askLoading && askRes && (
              <div className="ans" style={{ marginTop: '20px' }}>
                <AskQueryInfo message={askRes.message} sql={askRes.sql} />
                {displayedAskItems ? (
                  displayedAskItems.length > 0 ? (
                    <div className="rec-list">
                      {displayedAskItems.map((item, idx) => {
                        const detail = item.appId != null ? askDetailMap[item.appId] : null;
                        // 자연어 질문 API의 games 데이터를 우선 사용해 제목/이미지의 일관성을 유지한다.
                        const displayTitle = getDisplayTitle(item) || getDisplayTitle(detail);
                        const mergedBannerUrl = item.bannerUrl || detail?.bannerUrl || null;

                        // 질문 결과와 상세 조회 중 존재하는 할인 정보를 합치고 종료일을 보존한다.
                        const itemDeal = item.deal && typeof item.deal === 'object' ? item.deal : null;
                        const detailDeal = detail?.deal && typeof detail.deal === 'object' ? detail.deal : null;
                        const mergedDeal = itemDeal || detailDeal
                          ? {
                              ...(detailDeal || {}),
                              ...(itemDeal || {}),
                              expiresAt:
                                itemDeal?.expiresAt ?? itemDeal?.expires_at ??
                                detailDeal?.expiresAt ?? detailDeal?.expires_at ?? null,
                            }
                          : null;

                        // 상세 API가 실패해도 /ask 응답에 포함된 보유·찜 정보를 사용한다.
                        const isOwned = detail?.owned ?? item.owned ?? false;
                        const isWishlisted = detail?.wishlisted ?? item.wishlisted ??
                          (item.appId != null && wishlistedAppIds.has(Number(item.appId)));
                        const koreanSupported = isKoreanSupported(detail) || isKoreanSupported(item);

                        const matchPoint = item.recPoint ?? item.matchPoint ?? detail?.match?.matchPoint ?? null;
                        const detailReasons = getDetailReasons(detail);
                        const itemReasons = getDetailReasons(item);
                        const detailReasonsList = detailReasons.length > 0 ? detailReasons : itemReasons;
                        const matchedTags = Array.isArray(item.matchedTags) ? item.matchedTags : [];
                        const gameTags = Array.isArray(item.tags) ? item.tags : [];
                        const extraNotes = Array.isArray(item.extraNotes) ? item.extraNotes : [];

                        return (
                          <article className="rc" key={item.appId ?? `${displayTitle}-${idx}`}>
                            <button
                              type="button"
                              className="cover-btn"
                              onClick={() => item.appId != null && setSelectedAppId(item.appId)}
                            >
                              <GameBanner appId={item.appId} title={displayTitle} bannerUrl={mergedBannerUrl} />
                            </button>

                            <div className="rc-body">
                              <p className="rc-rank">{idx + 1}위</p>
                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: '8px',
                                  flexWrap: 'wrap',
                                  marginBottom: '4px',
                                }}
                              >
                                <h3 className="rc-title" style={{ marginBottom: 0 }}>
                                  <button
                                    type="button"
                                    className="link"
                                    onClick={() => item.appId != null && setSelectedAppId(item.appId)}
                                  >
                                    {displayTitle}
                                  </button>
                                </h3>
                                {isOwned && <span className="pill own">보유 게임</span>}
                                {isWishlisted && <span className="pill wish">찜한 게임</span>}
                              </div>

                              <DealInfo
                                deal={mergedDeal}
                                koreanSupported={koreanSupported}
                                plainPrice={item.plainPrice}
                                noDealText="지금은 할인 중이 아닙니다"
                                variant="row"
                                showRemaining={false}
                              />

                              {(matchedTags.length > 0 || gameTags.length > 0 ||
                                detailReasonsList.length > 0 || extraNotes.length > 0) && (
                                <ul className="why" style={{ marginTop: '8px' }}>
                                  {matchedTags.length > 0 && (
                                    <li>
                                      <span className="r-label">취향 태그</span>
                                      <span className="r-main">{matchedTags.join(' · ')}</span>
                                    </li>
                                  )}
                                  {matchedTags.length === 0 && detailReasonsList.map((reasonText, rIdx) => {
                                    const colonIdx = reasonText.indexOf(':');
                                    if (colonIdx !== -1) {
                                      return (
                                        <li key={`dr-${rIdx}`}>
                                          <span className="r-label">{reasonText.slice(0, colonIdx).trim()}</span>
                                          <span className="r-main">{reasonText.slice(colonIdx + 1).trim()}</span>
                                        </li>
                                      );
                                    }
                                    return (
                                      <li key={`dr-${rIdx}`}>
                                        <span className="r-label">추천 이유</span>
                                        <span className="r-main">{reasonText}</span>
                                      </li>
                                    );
                                  })}
                                  {gameTags.length > 0 && (
                                    <li>
                                      <span className="r-label">게임 태그</span>
                                      <span className="r-main">{gameTags.join(' · ')}</span>
                                    </li>
                                  )}
                                  {extraNotes.map((note, nIdx) => (
                                    <li key={`note-${nIdx}`}>
                                      <span className="r-label">{note.label}</span>
                                      <span className="r-main">{note.value}</span>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>

                            <div className="score">
                              <div className="ring-val">
                                <b>{matchPoint != null ? matchPoint : '-'}</b>
                                <small>{matchPoint != null ? '추천 점수' : '점수 없음'}</small>
                              </div>
                              {item.appId != null && (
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
                  ) : (
                    <div className="empty">
                      <p>조건에 맞는 게임을 찾지 못했습니다.</p>
                    </div>
                  )
                ) : (
                  <div className="tbl-wrap">
                    <table>
                      <thead>
                        <tr>
                          {askRes.columns?.map((col) => (
                            <th key={col}>{col}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {(Array.isArray(askRes.rows) ? askRes.rows : []).map((row, rIdx) => (
                          <tr key={rIdx}>
                            {(Array.isArray(row) ? row : Object.values(row || {})).map((cell, cIdx) => (
                              <td key={cIdx}>{cell == null ? '' : String(cell)}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </section>
        )}
    </>
  );
}
