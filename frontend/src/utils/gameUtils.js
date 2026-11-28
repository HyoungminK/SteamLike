// titleKr에 한글이 존재하는 경우 한글 제목 우선 반환, 없으면 영문 제목 반환
export function getDisplayTitle(item, fallback = '') {
  if (!item) return fallback;
  if (typeof item.titleKr === 'string' && /[가-힣]/.test(item.titleKr)) {
    return item.titleKr.trim();
  }
  const base = item.title ?? item.name ?? fallback;
  return typeof base === 'string' ? base.trim() : String(base || fallback);
}

// DB mature 값 기반 성인 게임 판별
export function isMatureGame(item) {
  if (!item || typeof item !== 'object') return false;
  const raw = item.mature;
  if (raw === true || raw === 1 || raw === '1' || raw === 'true') return true;
  if (raw === false || raw === 0 || raw === '0' || raw === 'false' || raw == null) return false;
  return Boolean(raw);
}

// 백엔드 응답(supportsKr 등) 기반 한국어 지원 여부 판별
export function isKoreanSupported(item) {
  if (!item || typeof item !== 'object') return false;
  const raw =
    item.supportsKr ??
    item.supports_kr ??
    item.koreanSupported ??
    item.supportsKorean ??
    item.isKorean ??
    item.korean ??
    item.korean_supported ??
    item.is_korean;

  if (raw === true || raw === 1 || raw === '1' || raw === 'true') return true;
  if (raw === false || raw === 0 || raw === '0' || raw === 'false' || raw == null) return false;

  const langs = item.supportedLanguages ?? item.supported_languages ?? item.languages;
  if (Array.isArray(langs)) {
    return langs.some((l) => /korean|한국어|koreana/i.test(String(l)));
  }
  if (typeof langs === 'string' && langs.trim()) {
    return /korean|한국어|koreana/i.test(langs);
  }
  return false;
}

// 게임 설명 텍스트 정제
export function getCleanDescription(detail) {
  if (!detail) return '';
  const raw = detail.descPreview ?? detail.description ?? '';
  if (typeof raw !== 'string' || !raw.trim()) return '';
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
