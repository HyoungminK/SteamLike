// src/api.js
export const API_BASE = 'http://localhost:3000';

async function handleResponse(res) {
  const contentType = res.headers.get('content-type');
  const isJson = contentType && contentType.includes('application/json');
  const data = isJson ? await res.json() : null;

  if (!res.ok) {
    const errorMsg = data?.message || '서버 통신 중 오류가 발생했습니다.';
    const errorCode = data?.error || 'SERVER_ERROR';

    // 2. USER_NOT_FOUND나 BAD_USER_ID 에러 시 공통 처리: localStorage 삭제 후 첫 화면 전환 유도
    if (errorCode === 'USER_NOT_FOUND' || errorCode === 'BAD_USER_ID') {
      localStorage.removeItem('steamjoa_userId');
      localStorage.removeItem('steamjoa_steamId');
      window.dispatchEvent(new Event('steamjoa_auth_error'));
    }

    const error = new Error(errorMsg);
    error.code = errorCode;
    error.status = res.status;
    throw error;
  }
  return data;
}

export async function checkHealth() {
  const res = await fetch(`${API_BASE}/health`, { cache: 'no-store' });
  return handleResponse(res);
}

// ① POST /enter
export async function enterSteamUser(steamId) {
  const res = await fetch(`${API_BASE}/enter`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify({ steamId: String(steamId) }),
  });
  return handleResponse(res);
}

// ①-1 POST /users/{userId}/refresh
export async function refreshSteamUser(userId) {
  const res = await fetch(`${API_BASE}/users/${userId}/refresh`, {
    method: 'POST',
    cache: 'no-store',
  });
  return handleResponse(res);
}

// ①-2 Steam으로 로그인: 이 주소는 fetch로 부르지 않고 브라우저를 보낸다.
// 서버가 Steam 로그인 화면으로 보내고, 로그인을 마치면 첫 화면 주소 뒤에 ?steamId=17자리를 붙여 돌려보낸다
export function steamLoginUrl() {
  return `${API_BASE}/auth/steam`;
}

// ② GET /users/{userId}
export async function getUserInfo(userId) {
  const res = await fetch(`${API_BASE}/users/${userId}`, { cache: 'no-store' });
  return handleResponse(res);
}

// ③ GET /users/{userId}/recommendations
export async function getRecommendations(userId, priority = 'MATCH', page = 1, { onSaleOnly = false } = {}) {
  const query = new URLSearchParams({
    priority: String(priority),
    page: String(page),
  });
  if (onSaleOnly) {
    query.set('onSaleOnly', 'true');
  }

  const res = await fetch(
    `${API_BASE}/users/${userId}/recommendations?${query.toString()}`,
    { cache: 'no-store' }
  );
  return handleResponse(res);
}

// ④ GET /users/{userId}/wishlist
export async function getWishlist(userId) {
  const res = await fetch(`${API_BASE}/users/${userId}/wishlist`, { cache: 'no-store' });
  return handleResponse(res);
}

// ⑤ GET /deals
export async function getDeals(params = {}) {
  const query = new URLSearchParams();

  if (params.sort) query.append('sort', params.sort);
  if (params.limit) query.append('limit', params.limit);
  if (params.offset !== undefined) query.append('offset', params.offset);
  if (params.q) query.append('q', params.q);
  if (params.tag) query.append('tag', params.tag);
  if (params.maxPrice !== undefined && params.maxPrice !== null && params.maxPrice !== '') {
    query.append('maxPrice', params.maxPrice);
  }
  if (params.minDiscount) query.append('minDiscount', params.minDiscount);
  if (params.excludeOwnedBy) query.append('excludeOwnedBy', params.excludeOwnedBy);
  if (params.all) query.append('all', 'true');

  const queryString = query.toString();
  const url = queryString ? `${API_BASE}/deals?${queryString}` : `${API_BASE}/deals`;

  const res = await fetch(url, { cache: 'no-store' });
  return handleResponse(res);
}

// ⑥ GET /games/{appId}
export async function getGameDetail(appId, userId = null) {
  const url = userId
    ? `${API_BASE}/games/${appId}?userId=${userId}`
    : `${API_BASE}/games/${appId}`;
  const res = await fetch(url, { cache: 'no-store' });
  return handleResponse(res);
}

// ⑧ GET /games?q=... (전체 게임 검색: DB 우선, 없으면 ITAD / source=itad 시 ITAD 검색)
// 쪽 나누기는 page가 아니라 limit/offset이다. 다음 쪽은 offset을 limit만큼 늘려 보낸다.
export async function searchGames(q, { source, limit = 15, offset = 0, userId = null } = {}) {
  const query = new URLSearchParams();
  query.append('q', String(q).trim());
  if (source) query.append('source', source);
  if (limit) query.append('limit', limit);
  if (offset) query.append('offset', offset);
  if (userId != null) query.append('userId', userId);

  const res = await fetch(`${API_BASE}/games?${query.toString()}`, { cache: 'no-store' });
  return handleResponse(res);
}

// ⑦ POST /users/{userId}/ask
export async function askQuestion(userId, question) {
  const res = await fetch(`${API_BASE}/users/${userId}/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify({ question }),
  });
  return handleResponse(res);
}

// ⑧ GET /users/{userId}/library (내 게임)
export async function getUserLibrary(userId, sort = 'PLAYTIME', page = 1) {
  const res = await fetch(
    `${API_BASE}/users/${userId}/library?sort=${sort}&page=${page}`,
    { cache: 'no-store' }
  );
  return handleResponse(res);
}