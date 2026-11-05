import React, { useState, useEffect } from 'react';
import './App.css';
import {
  enterSteamUser,
  getUserInfo,
  getRecommendations,
  getWishlist,
  getDeals,
  getGameDetail,
  askQuestion,
} from './api';

export default function App() {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [view, setView] = useState('start');
  const [userInfo, setUserInfo] = useState(null);
  
  const [steamInputText, setSteamInputText] = useState('');
  const [headerLoginInput, setHeaderLoginInput] = useState('');
  
  const [isDarkMode, setIsDarkMode] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [toastShow, setToastShow] = useState(false);
  const [selectedAppId, setSelectedAppId] = useState(null);
  const [selectedGameDetail, setSelectedGameDetail] = useState(null);

  const [priority, setPriority] = useState('MATCH');
  const [recommendItems, setRecommendItems] = useState([]);

  const [dealsItems, setDealsItems] = useState([]);
  const [dealsTotal, setDealsTotal] = useState(0);
  const [fQ, setFQ] = useState('');
  const [fTag, setFTag] = useState('');
  const [fMaxPrice, setFMaxPrice] = useState(70000);
  const [fMinCut, setFMinCut] = useState(0);
  const [fHideOwned, setFHideOwned] = useState(true);
  const [fSort, setFSort] = useState('discount');

  const [wishlistItems, setWishlistItems] = useState([]);

  const [askText, setAskText] = useState('');
  const [askRes, setAskRes] = useState(null);
  const [askError, setAskError] = useState('');

  const showToast = (text) => {
    setToastMsg(text);
    setToastShow(true);
    setTimeout(() => setToastShow(false), 2800);
  };

  const toggleDarkMode = () => {
    setIsDarkMode((prev) => !prev);
  };

  const fmtWon = (n) => (n == null ? '-' : `₩${Math.round(n).toLocaleString('ko-KR')}`);
  const fmtLeftText = (utcStr) => {
    if (!utcStr) return '종료일 미정';
    const diffMs = new Date(utcStr) - new Date();
    if (diffMs <= 0) return '할인 종료';
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
    return diffHours < 24 ? `${diffHours}시간 남음` : `${Math.floor(diffHours / 24)}일 남음`;
  };

  useEffect(() => {
    const savedUserId = localStorage.getItem('steamjoa_userId');
    if (savedUserId) {
      setLoading(true);
      getUserInfo(savedUserId)
        .then((info) => {
          setUserInfo(info);
          setIsLoggedIn(true);
          setView('recommend');
        })
        .catch(() => {
          localStorage.removeItem('steamjoa_userId');
        })
        .finally(() => setLoading(false));
    }
  }, []);

  const handleLogin = async (input) => {
    if (!input.trim() || syncing) return;
    setSyncing(true);
    try {
      const res = await enterSteamUser(input.trim());
      localStorage.setItem('steamjoa_userId', res.userId);
      setUserInfo(res);
      setIsLoggedIn(true);

      if (res.isPrivate) {
        showToast('Steam 프로필의 게임 정보가 비공개로 설정되어 있습니다.');
      } else {
        showToast(`환영합니다! (${res.ownedCount}개 보유 게임 불러옴)`);
      }
      setView('recommend');
      setSteamInputText('');
      setHeaderLoginInput('');
    } catch (err) {
      showToast(err.message || '입장에 실패했습니다.');
    } finally {
      setSyncing(false);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('steamjoa_userId');
    setIsLoggedIn(false);
    setUserInfo(null);
    setView('start');
    showToast('로그아웃되었습니다.');
  };

  useEffect(() => {
    if (isLoggedIn && view === 'recommend' && userInfo) {
      if (userInfo.isPrivate) return;
      setLoading(true);
      getRecommendations(userInfo.userId, priority)
        .then((res) => setRecommendItems(res.items || []))
        .catch((err) => showToast(err.message))
        .finally(() => setLoading(false));
    }
  }, [isLoggedIn, view, priority, userInfo]);

  useEffect(() => {
    if (isLoggedIn && view === 'deals') {
      setLoading(true);
      const params = {
        sort: fSort,
        limit: 20,
        tag: fTag || undefined,
        maxPrice: fMaxPrice < 70000 ? fMaxPrice : undefined,
        minDiscount: fMinCut > 0 ? fMinCut : undefined,
        excludeOwnedBy: fHideOwned && userInfo ? userInfo.userId : undefined,
      };

      getDeals(params)
        .then((res) => {
          let items = res.items || [];
          if (fQ.trim()) {
            items = items.filter((x) => x.title.toLowerCase().includes(fQ.toLowerCase()));
          }
          setDealsItems(items);
          setDealsTotal(res.total || 0);
        })
        .catch((err) => showToast(err.message))
        .finally(() => setLoading(false));
    }
  }, [isLoggedIn, view, fSort, fTag, fMaxPrice, fMinCut, fHideOwned, fQ, userInfo]);

  useEffect(() => {
    if (isLoggedIn && view === 'wishlist' && userInfo) {
      setLoading(true);
      getWishlist(userInfo.userId)
        .then((res) => setWishlistItems(res.items || []))
        .catch((err) => showToast(err.message))
        .finally(() => setLoading(false));
    }
  }, [isLoggedIn, view, userInfo]);

  useEffect(() => {
    if (selectedAppId) {
      getGameDetail(selectedAppId, userInfo?.userId)
        .then((res) => setSelectedGameDetail(res))
        .catch((err) => showToast(err.message));
    } else {
      setSelectedGameDetail(null);
    }
  }, [selectedAppId, userInfo]);

  const handleAsk = async (e) => {
    e.preventDefault();
    if (!askText.trim() || !userInfo) return;
    setAskRes(null);
    setAskError('');

    try {
      const res = await askQuestion(userInfo.userId, askText);
      setAskRes(res);
    } catch (err) {
      if (err.code === 'NOT_IMPLEMENTED' || err.status === 501) {
        setAskError('자연어 질문 기능은 현재 백엔드에서 준비 중입니다.');
      } else {
        setAskError(err.message);
      }
    }
  };

  return (
    <div className={isDarkMode ? 'dark-mode' : ''}>
      <div className="proto-note">
        스팀조아 API 서버 연동 버전 · 백엔드 API 명세서(api.md) 기반 동작 중
      </div>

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
              <button className={view === 'ask' ? 'active' : ''} onClick={() => setView('ask')}>
                자연어 질문
              </button>
            </nav>
          )}

          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              className="btn-ghost theme-toggle-btn"
              onClick={toggleDarkMode}
              title={isDarkMode ? '화이트 모드로 변경' : '다크 모드로 변경'}
            >
              {isDarkMode ? '☀️ 라이트' : '🌙 다크'}
            </button>

            {!isLoggedIn ? (
              <form
                className="header-login-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  handleLogin(headerLoginInput);
                }}
              >
                <input
                  type="text"
                  className="header-login-input"
                  placeholder="SteamID / 프로필 주소"
                  value={headerLoginInput}
                  onChange={(e) => setHeaderLoginInput(e.target.value)}
                  disabled={syncing}
                />
                <button type="submit" className="btn sm" disabled={syncing}>
                  {syncing ? '연결 중...' : '로그인'}
                </button>
              </form>
            ) : (
              <div className="who">
                <span className="avatar" style={{ '--h': 214 }}>
                  {userInfo?.steamId?.slice(-1) || 'U'}
                </span>
                <span className="who-text">
                  <b>Steam 유저 ({userInfo?.userId}번)</b>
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

      <main>
        {(!isLoggedIn || view === 'start') && (
          <section className="start">
            <div className="start-card">
              <h1 className="display">
                내 Steam 기록으로<br />지금 살 만한 할인 게임을
              </h1>
              <p className="lede">
                SteamID 또는 프로필 주소를 입력하면 보유 게임과 플레이 시간으로 취향을 읽어 맞춤 할인을 추천해 드려요.
              </p>

              <form
                className="sync-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  handleLogin(steamInputText);
                }}
              >
                <label htmlFor="steam-input">Steam 프로필 주소 또는 SteamID</label>
                <div className="input-row">
                  <input
                    id="steam-input"
                    type="text"
                    placeholder="76561198000000001 또는 steamcommunity.com/id/아이디"
                    value={steamInputText}
                    onChange={(e) => setSteamInputText(e.target.value)}
                    disabled={syncing}
                  />
                  <button type="submit" className="btn" disabled={syncing}>
                    {syncing ? '불러오는 중...' : '시작하기'}
                  </button>
                </div>
                <p className="hint">
                  프로필의 ‘게임 세부 정보’가 공개여야 불러올 수 있어요. 비밀번호는 필요 없어요.
                </p>
              </form>
            </div>
          </section>
        )}

        {isLoggedIn && view === 'recommend' && (
          <div className="rec-main">
            <div className="sec-head">
              <h1>맞춤 추천</h1>
              <p className="muted">내 취향과 맞으면서 검증된 할인 게임 목록입니다.</p>
            </div>

            {userInfo?.isPrivate ? (
              <div className="empty">
                <p>Steam 프로필이 비공개로 설정되어 있어 맞춤 추천을 계산할 수 없습니다.</p>
              </div>
            ) : (
              <>
                <div className="prio">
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
                      onClick={() => setPriority(p.key)}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                {loading ? (
                  <p className="muted" style={{ padding: '40px 0', textAlign: 'center' }}>
                    맞춤 추천 목록을 불러오는 중입니다...
                  </p>
                ) : (
                  <div className="rec-list">
                    {recommendItems.length > 0 ? (
                      recommendItems.map((item, idx) => (
                        <article className="rc" key={item.appId}>
                          <button
                            type="button"
                            className="cover"
                            onClick={() => setSelectedAppId(item.appId)}
                          >
                            <span className="cover-title">{item.title}</span>
                          </button>

                          <div className="rc-body">
                            <p className="rc-rank">{idx + 1}위</p>
                            <h3 className="rc-title">
                              <button
                                type="button"
                                className="link"
                                onClick={() => setSelectedAppId(item.appId)}
                              >
                                {item.title}
                              </button>
                            </h3>

                            {item.deal ? (
                              <div className="price">
                                <span className="cut">−{item.deal.discountRate}%</span>
                                <s>{fmtWon(item.deal.regularPrice)}</s>
                                <b>{fmtWon(item.deal.salePrice)}</b>
                                {item.deal.isLowest && <span className="pill low">역대 최저가</span>}
                                <span className="ends">{fmtLeftText(item.deal.expiresAt)}</span>
                              </div>
                            ) : (
                              <p className="muted">지금은 할인 중이 아닙니다</p>
                            )}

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
                              </ul>
                            )}
                          </div>

                          <div className="score">
                            <div className="ring-val">
                              <b>{item.recPoint}</b>
                              <small>추천 점수</small>
                            </div>
                          </div>
                        </article>
                      ))
                    ) : (
                      <div className="empty">
                        <p>추천할 게임이 없습니다.</p>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {isLoggedIn && view === 'deals' && (
          <div className="deals-layout">
            <aside className="filters">
              <div className="filters-card">
                <div className="sum-title" style={{ marginBottom: '12px' }}>필터</div>
                <div className="ffields">
                  <div>
                    <label className="f-label" htmlFor="f-q">제목 검색</label>
                    <input
                      id="f-q"
                      type="search"
                      placeholder="게임 이름 검색"
                      value={fQ}
                      onChange={(e) => setFQ(e.target.value)}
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
                          onClick={() => setFMinCut(v)}
                        >
                          {v ? `${v}%+` : '전체'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="check">
                    <input
                      type="checkbox"
                      checked={fHideOwned}
                      onChange={(e) => setFHideOwned(e.target.checked)}
                    />{' '}
                    내가 가진 게임 제외
                  </label>
                </div>
              </div>
            </aside>

            <section className="deals-main">
              <div className="deals-head">
                <div>
                  <h1>할인 목록</h1>
                  <p className="muted small">전체 할인 게임 {dealsTotal}개 중 조건에 맞는 목록입니다.</p>
                </div>
                <label className="sort">
                  정렬{' '}
                  <select value={fSort} onChange={(e) => setFSort(e.target.value)}>
                    <option value="discount">할인율 높은 순</option>
                    <option value="price">낮은 가격 순</option>
                    <option value="rating">평가 높은 순</option>
                    <option value="ending">마감 임박 순</option>
                  </select>
                </label>
              </div>

              {loading ? (
                <p className="muted" style={{ padding: '40px 0', textAlign: 'center' }}>
                  할인 목록을 불러오는 중입니다...
                </p>
              ) : (
                <div className="grid">
                  {dealsItems.length > 0 ? (
                    dealsItems.map((item) => (
                      <article className="dc" key={item.itadId || item.appId}>
                        <div style={{ position: 'relative' }}>
                          <button
                            type="button"
                            className="cover"
                            onClick={() => item.appId && setSelectedAppId(item.appId)}
                          >
                            <span className="cover-title">{item.title}</span>
                          </button>
                          {item.deal && <span className="cover-cut">−{item.deal.discountRate}%</span>}
                        </div>

                        <div className="dc-body">
                          <h3 className="dc-title">
                            <button
                              type="button"
                              className="link"
                              onClick={() => item.appId && setSelectedAppId(item.appId)}
                            >
                              {item.title}
                            </button>
                          </h3>

                          {item.deal && (
                            <div className="dc-price">
                              <s>{fmtWon(item.deal.regularPrice)}</s>
                              <b>{fmtWon(item.deal.salePrice)}</b>
                            </div>
                          )}

                          {item.review && (
                            <span className="rating">
                              Steam 긍정 {item.review.score}% ({item.review.count?.toLocaleString()}개)
                            </span>
                          )}
                        </div>
                      </article>
                    ))
                  ) : (
                    <div className="empty" style={{ gridColumn: '1/-1' }}>
                      <p>조건에 맞는 할인 게임이 없습니다.</p>
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
        )}

        {isLoggedIn && view === 'wishlist' && (
          <section className="wishlist-page">
            <div className="sec-head">
              <h1>위시리스트 ({wishlistItems.length}개)</h1>
              <p className="muted">Steam 위시리스트에 담긴 게임들의 할인 현황입니다.</p>
            </div>

            {loading ? (
              <p className="muted" style={{ padding: '40px 0', textAlign: 'center' }}>
                위시리스트를 불러오는 중입니다...
              </p>
            ) : wishlistItems.length > 0 ? (
              <div className="grid">
                {wishlistItems.map((item) => (
                  <article className="dc" key={item.appId}>
                    <div style={{ position: 'relative' }}>
                      <button
                        type="button"
                        className="cover"
                        onClick={() => setSelectedAppId(item.appId)}
                      >
                        <span className="cover-title">{item.title}</span>
                      </button>
                      {item.deal && <span className="cover-cut">−{item.deal.discountRate}%</span>}
                    </div>

                    <div className="dc-body">
                      <h3 className="dc-title">
                        <button
                          type="button"
                          className="link"
                          onClick={() => setSelectedAppId(item.appId)}
                        >
                          {item.title}
                        </button>
                      </h3>

                      {item.deal ? (
                        <div className="dc-price">
                          <s>{fmtWon(item.deal.regularPrice)}</s>
                          <b>{fmtWon(item.deal.salePrice)}</b>
                        </div>
                      ) : (
                        <p className="muted" style={{ fontSize: '12px' }}>지금은 할인 안 함</p>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="empty">
                <p>위시리스트에 등록된 게임이 없습니다.</p>
              </div>
            )}
          </section>
        )}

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
              />
              <button type="submit" className="btn">질문하기</button>
            </form>

            {askError && (
              <div className="empty" style={{ marginTop: '20px' }}>
                <p style={{ color: '#ef4444' }}>{askError}</p>
              </div>
            )}

            {askRes && (
              <div className="ans" style={{ marginTop: '20px' }}>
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
                      {askRes.rows?.map((row, rIdx) => (
                        <tr key={rIdx}>
                          {row.map((cell, cIdx) => (
                            <td key={cIdx}>{cell}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        )}
      </main>

      {selectedAppId && (
        <div className="drawer-wrap">
          <div className="drawer-back" onClick={() => setSelectedAppId(null)}></div>
          <aside className="drawer">
            <div className="dr-top">
              <button type="button" className="btn-ghost" onClick={() => setSelectedAppId(null)}>
                닫기
              </button>
            </div>

            {selectedGameDetail ? (
              <>
                <h2>{selectedGameDetail.title}</h2>
                <p className="muted">{selectedGameDetail.developers?.join(', ')}</p>

                {selectedGameDetail.deal ? (
                  <div className="dr-price" style={{ margin: '16px 0' }}>
                    <div className="price">
                      <span className="cut">−{selectedGameDetail.deal.discountRate}%</span>
                      <s>{fmtWon(selectedGameDetail.deal.regularPrice)}</s>
                      <b>{fmtWon(selectedGameDetail.deal.salePrice)}</b>
                    </div>
                  </div>
                ) : (
                  <p className="muted" style={{ margin: '16px 0' }}>현재 할인 진행 중이 아닙니다.</p>
                )}

                {selectedGameDetail.tags?.length > 0 && (
                  <div style={{ marginTop: '12px' }}>
                    <b>태그:</b> {selectedGameDetail.tags.join(', ')}
                  </div>
                )}

                <div style={{ marginTop: 'auto', paddingTop: '20px' }}>
                  <a
                    href={selectedGameDetail.deal?.dealUrl || selectedGameDetail.storeUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn"
                    style={{ display: 'block', textAlign: 'center', textDecoration: 'none' }}
                  >
                    Steam / 구매 페이지로 이동
                  </a>
                </div>
              </>
            ) : (
              <p className="muted">게임 상세 정보 불러오는 중...</p>
            )}
          </aside>
        </div>
      )}

      <div className={`toast ${toastShow ? 'show' : ''}`} role="status">
        {toastMsg}
      </div>
    </div>
  );
}