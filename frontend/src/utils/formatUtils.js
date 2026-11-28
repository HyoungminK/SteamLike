export const fmtWon = (n) => (n == null ? '-' : `₩${Math.round(n).toLocaleString('ko-KR')}`);
export const fmtLeftText = (utcStr) => {
  if (!utcStr) return '종료일 미정';
  const diffMs = new Date(utcStr) - new Date();
  if (diffMs <= 0) return '할인 종료';
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  return diffHours < 24 ? `${diffHours}시간 남음` : `${Math.floor(diffHours / 24)}일 남음`;
};

export const getSteamStoreUrl = (appId) => `https://store.steampowered.com/app/${appId}`;


// 할인 종료 시각을 한국 시간 기준 날짜(YYYY. M. D.)로 표시한다.
export const formatExpiresAt = (utcStr) => {
  if (!utcStr) return '종료일 정보 없음';

  const date = new Date(utcStr);
  if (Number.isNaN(date.getTime())) return '종료일 정보 없음';

  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).format(date);
};
