// 상세 패널 추천 이유 목록 정규화
export const getDetailReasons = (detail) => {
  if (!detail) return [];
  const list = [];

  const rawReasons = detail.match?.reasons ?? detail.reasons;
  if (Array.isArray(rawReasons)) {
    rawReasons.forEach((r) => {
      if (typeof r === 'string' && r.trim()) list.push(r.trim());
      else if (r && typeof r === 'object') {
        const label = r.label || r.title || '';
        const val = r.value || r.text || '';
        if (label || val) list.push(label && val ? `${label}: ${val}` : label || val);
      }
    });
  } else if (rawReasons && typeof rawReasons === 'object') {
    if (Array.isArray(rawReasons.matchedTags) && rawReasons.matchedTags.length > 0) {
      list.push(`취향 태그: ${rawReasons.matchedTags.join(' · ')}`);
    }
    if (rawReasons.similarOwned) {
      list.push(`비슷한 내 게임: ${rawReasons.similarOwned}`);
    }
    if (rawReasons.recentOwned) {
      list.push(`최근 한 게임: ${rawReasons.recentOwned}`);
    }
    if (rawReasons.favoriteCompany) {
      list.push(`좋아하는 회사: ${rawReasons.favoriteCompany}`);
    }
  }

  return list;
};

// 상세 패널 개발사 문자열 정규화
export const getDevelopersText = (detail) => {
  if (!detail) return '';
  const devs = detail.developers ?? detail.developer;
  if (Array.isArray(devs)) return devs.filter(Boolean).join(', ');
  if (typeof devs === 'string') return devs.trim();
  return '';
};
