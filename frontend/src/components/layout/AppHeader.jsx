import React from 'react';

export default function AppHeader({ app }) {
  const {
    isLoggedIn,
    setView,
    view,
    userInfo,
    globalSearchRef,
    handleGlobalSearchSubmit,
    globalSearchText,
    globalSearchResults,
    setGlobalSearchText,
    setGlobalSearchResults,
    setGlobalSearchSource,
    setGlobalSearchOpen,
    isDarkMode,
    globalSearchOpen,
    globalSearchLoading,
    filteredGlobalSearchResults,
    globalSearchSource,
    getDisplayTitle,
    handleSelectGlobalSearchItem,
    fmtWon,
    globalSearchMoreLoading,
    handleSearchMoreFromItad,
    ageRestricted,
    handleToggleAgeRestricted,
    toggleDarkMode,
    handleLogout
  } = app;

  return (
    <>
      <header className="top">
        <div className="top-in">
          <div className="brand" onClick={() => isLoggedIn && setView('recommend')}>
            <svg viewBox="0 0 32 32" aria-hidden="true">
              <circle className="logo-bg" cx="16" cy="16" r="12" />
              <circle className="logo-fg" cx="16" cy="16" r="12" />
              <circle className="logo-dot" cx="16" cy="16" r="3.2" />
            </svg>
            <span>스팀조아</span>
          </div>

          {isLoggedIn && (
            <nav className="tabs">
              <button className={view === 'recommend' ? 'active' : ''} onClick={() => setView('recommend')}>
                맞춤 추천
              </button>
              <button className={view === 'deals' ? 'active' : ''} onClick={() => setView('deals')}>
                할인 목록
              </button>
              <button className={view === 'wishlist' ? 'active' : ''} onClick={() => setView('wishlist')}>
                위시리스트 {userInfo ? `(${userInfo.wishlistCount})` : ''}
              </button>
              <button className={view === 'library' ? 'active' : ''} onClick={() => setView('library')}>
                내 게임
              </button>
              <button className={view === 'ask' ? 'active' : ''} onClick={() => setView('ask')}>
                자연어 질문
              </button>
            </nav>
          )}

          {/* 우측 영역: 로그인 시 전체 게임 검색 · 연령 제한 · 프로필, 공통 다크모드 */}
          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '8px' }}>
            {isLoggedIn && (
              <>
                <div ref={globalSearchRef} style={{ position: 'relative' }}>
                  <form
                    onSubmit={handleGlobalSearchSubmit}
                    style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                  >
                    <input
                      type="search"
                      placeholder="전체 게임 검색..."
                      aria-label="전체 게임 검색"
                      value={globalSearchText}
                      onChange={(e) => {
                        setGlobalSearchText(e.target.value);
                        if (e.target.value.trim()) setGlobalSearchOpen(true);
                        else setGlobalSearchOpen(false);
                      }}
                      onFocus={() => {
                        if (globalSearchText.trim()) setGlobalSearchOpen(true);
                      }}
                      style={{
                        width: '190px',
                        padding: '6px 10px',
                        fontSize: '13px',
                        borderRadius: '6px',
                        border: '1px solid #d1d5db',
                        backgroundColor: isDarkMode ? '#0f172a' : '#ffffff',
                        color: isDarkMode ? '#f8fafc' : '#1a1a1a',
                      }}
                    />
                    {globalSearchText && (
                      <button
                        type="button"
                        className="btn-ghost sm"
                        onClick={() => {
                          setGlobalSearchText('');
                          setGlobalSearchResults([]);
                          setGlobalSearchSource('');
                          setGlobalSearchOpen(false);
                        }}
                        title="검색어 지우기"
                      >
                        ✕
                      </button>
                    )}
                  </form>

                  {globalSearchOpen && globalSearchText.trim() && (
                    <div
                      style={{
                        position: 'absolute',
                        top: 'calc(100% + 6px)',
                        right: 0,
                        width: '360px',
                        maxHeight: '420px',
                        overflowY: 'auto',
                        backgroundColor: isDarkMode ? '#1e293b' : '#ffffff',
                        border: isDarkMode ? '1px solid #334155' : '1px solid #e5e7eb',
                        borderRadius: '10px',
                        boxShadow: '0 10px 25px rgba(0, 0, 0, 0.14)',
                        zIndex: 250,
                        padding: '6px',
                      }}
                    >
                      {globalSearchLoading ? (
                        <div style={{ padding: '12px', fontSize: '12px', color: '#6b7280', textAlign: 'center' }}>
                          전체 게임 검색 중...
                        </div>
                      ) : filteredGlobalSearchResults.length > 0 ? (
                        <>
                          <div
                            style={{
                              padding: '4px 10px 6px',
                              fontSize: '11px',
                              color: '#6b7280',
                              display: 'flex',
                              justifyContent: 'space-between',
                            }}
                          >
                            <span>검색 결과 ({filteredGlobalSearchResults.length}개)</span>
                            {globalSearchSource === 'itad' && <span>추가 검색 결과</span>}
                          </div>

                          {filteredGlobalSearchResults.map((item, idx) => {
                            const title = getDisplayTitle(item, `App ${item.appId}`);
                            const discountRate = item.deal?.discountRate ?? 0;
                            const salePrice = item.deal?.salePrice;
                            const regularPrice = item.deal?.regularPrice;

                            return (
                              <button
                                key={item.appId || item.itadId || `${title}-${idx}`}
                                type="button"
                                onClick={() => handleSelectGlobalSearchItem(item)}
                                style={{
                                  width: '100%',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: '8px',
                                  padding: '8px 10px',
                                  border: 'none',
                                  borderRadius: '6px',
                                  background: 'transparent',
                                  color: isDarkMode ? '#f8fafc' : '#111827',
                                  textAlign: 'left',
                                  cursor: 'pointer',
                                  fontSize: '13px',
                                }}
                              >
                                <span
                                  style={{
                                    fontWeight: '600',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {title}
                                  {item.verified === false && (
                                    <span style={{ marginLeft: '6px', fontSize: '11px', color: '#9ca3af', fontWeight: '400' }}>
                                      (평가 적음)
                                    </span>
                                  )}
                                </span>

                                {discountRate > 0 && salePrice != null ? (
                                  <span style={{ fontSize: '12px', color: '#dc2626', fontWeight: '700', flexShrink: 0 }}>
                                    −{discountRate}% {fmtWon(salePrice)}
                                  </span>
                                ) : regularPrice != null ? (
                                  <span style={{ fontSize: '12px', color: '#6b7280', fontWeight: '600', flexShrink: 0 }}>
                                    {fmtWon(regularPrice)}
                                  </span>
                                ) : (
                                  <span style={{ fontSize: '11px', color: '#0b7f63', fontWeight: '600', flexShrink: 0 }}>
                                    상세 보기
                                  </span>
                                )}
                              </button>
                            );
                          })}

                          <button
                            type="button"
                            disabled={globalSearchMoreLoading}
                            onClick={handleSearchMoreFromItad}
                            style={{
                              width: '100%',
                              marginTop: '4px',
                              padding: '8px 10px',
                              border: 'none',
                              borderTop: isDarkMode ? '1px solid #334155' : '1px solid #f3f4f6',
                              background: 'transparent',
                              color: '#0b7f63',
                              fontWeight: '700',
                              fontSize: '12px',
                              cursor: 'pointer',
                              textAlign: 'center',
                            }}
                          >
                            {globalSearchMoreLoading ? '더 찾는 중...' : '더 찾기 →'}
                          </button>
                        </>
                      ) : (
                        <div style={{ padding: '12px', fontSize: '12px', color: '#6b7280', textAlign: 'center' }}>
                          <div>
                            {ageRestricted && globalSearchResults.length > 0
                              ? '연령 제한으로 숨겨진 항목 외에 표시할 게임이 없습니다.'
                              : '일치하는 게임이 없습니다.'}
                          </div>
                          <button
                            type="button"
                            className="btn-ghost sm"
                            style={{ marginTop: '8px' }}
                            disabled={globalSearchMoreLoading}
                            onClick={handleSearchMoreFromItad}
                          >
                            {globalSearchMoreLoading ? '찾는 중...' : '더 찾기'}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* 전체 게임 검색과 다크모드 버튼 사이: 연령 제한 체크박스 */}
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '6px 10px',
                    borderRadius: '6px',
                    fontSize: '12.5px',
                    fontWeight: '600',
                    cursor: 'pointer',
                    userSelect: 'none',
                    border: ageRestricted
                      ? '1px solid #0b7f63'
                      : isDarkMode
                        ? '1px solid #475569'
                        : '1px solid #d1d5db',
                    backgroundColor: ageRestricted
                      ? isDarkMode
                        ? '#0f2922'
                        : '#e6f4f1'
                      : isDarkMode
                        ? '#0f172a'
                        : '#ffffff',
                    color: ageRestricted
                      ? '#0b7f63'
                      : isDarkMode
                        ? '#e2e8f0'
                        : '#374151',
                  }}
                  title="선택 시 성인 게임(mature)을 목록과 검색에서 숨깁니다."
                >
                  <input
                    type="checkbox"
                    checked={ageRestricted}
                    onChange={handleToggleAgeRestricted}
                    style={{
                      width: '14px',
                      height: '14px',
                      accentColor: '#0b7f63',
                      cursor: 'pointer',
                      margin: 0,
                    }}
                  />
                  <span>연령 제한</span>
                </label>
              </>
            )}

            <button
              type="button"
              className="btn-ghost theme-toggle-btn"
              onClick={toggleDarkMode}
              title={isDarkMode ? '라이트 모드로 변경' : '다크 모드로 변경'}
            >
              {isDarkMode ? '☀️ 라이트' : '🌙 다크'}
            </button>

            {isLoggedIn && (
              <div className="who">
                {userInfo?.avatarUrl ? (
                  <img src={userInfo.avatarUrl} alt="Avatar" className="avatar-img" />
                ) : (
                  <span className="avatar" style={{ '--h': 214 }}>
                    {userInfo?.nickname ? [...userInfo.nickname][0] : (userInfo?.steamId ? userInfo.steamId.charAt(0) : 'U')}
                  </span>
                )}
                <span className="who-text">
                  <b>{userInfo?.nickname || (userInfo?.steamId ? userInfo.steamId : `Steam 유저 (${userInfo?.userId}번)`)}</b>
                  <small>
                    {userInfo?.isPrivate
                      ? '게임 정보 비공개'
                      : `보유 ${userInfo?.ownedCount || 0} · 위시 ${userInfo?.wishlistCount || 0}`}
                  </small>
                </span>
                <span className="who-actions">
                  <button type="button" className="btn-ghost" onClick={handleLogout}>
                    로그아웃
                  </button>
                </span>
              </div>
            )}
          </div>
        </div>
      </header>
    </>
  );
}
