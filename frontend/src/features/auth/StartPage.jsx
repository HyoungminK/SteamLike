import React from 'react';

export default function StartPage({ app }) {
  const {
    isLoggedIn,
    view,
    syncing,
    steamLoginUrl
  } = app;

  return (
    <>
        {(!isLoggedIn || view === 'start') && (
          <section className="start">
            <div className="start-card">
              <h1 className="display">
                내 Steam 기록으로<br />지금 살 만한 할인 게임을
              </h1>
              <p className="lede">
                Steam으로 로그인하면 보유 게임과 플레이 시간으로 취향을 읽어 맞춤 할인을 추천해 드려요.
              </p>

              <button
                type="button"
                className="btn steam-login"
                disabled={syncing}
                onClick={() => window.location.assign(steamLoginUrl())}
              >
                Steam으로 로그인
              </button>

              <p className="hint" style={{ marginTop: '14px' }}>
                프로필의 ‘게임 세부 정보’가 공개여야 불러올 수 있어요. 비밀번호는 필요 없어요.
              </p>
            </div>
          </section>
        )}
    </>
  );
}
