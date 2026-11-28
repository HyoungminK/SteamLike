import React from 'react';

export default function Toast({ app }) {
  const {
    toastShow,
    toastMsg
  } = app;

  return (
    <>
      {/* 스낵바 토스트 */}
      <div className={`toast ${toastShow ? 'show' : ''}`} role="status">
        {toastMsg}
      </div>
    </>
  );
}
