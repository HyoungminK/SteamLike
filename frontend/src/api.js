// src/api.js
const API_BASE = 'http://localhost:3000';

async function handleResponse(res) {
  const contentType = res.headers.get('content-type');
  const isJson = contentType && contentType.includes('application/json');
  const data = isJson ? await res.json() : null;

  if (!res.ok) {
    const errorMsg = data?.message || '서버 통신 중 오류가 발생했습니다.';
    const errorCode = data?.error || 'SERVER_ERROR';
    const error = new Error(errorMsg);
    error.code = errorCode;
    error.status = res.status;
    throw error;
  }
  return data;
}

export async function checkHealth() {
  const res = await fetch(`${API_BASE}/health`);
  return handleResponse(res);
}

export async function enterSteamUser(steamId) {
  const res = await fetch(`${API_BASE}/enter`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ steamId: String(steamId) }),
  });
  return handleResponse(res);
}

export async function getUserInfo(userId) {
  const res = await fetch(`${API_BASE}/users/${userId}`);
  return handleResponse(res);
}

export async function getRecommendations(userId, priority = 'MATCH') {
  const res = await fetch(`${API_BASE}/users/${userId}/recommendations?priority=${priority}`);
  return handleResponse(res);
}

export async function getWishlist(userId) {
  const res = await fetch(`${API_BASE}/users/${userId}/wishlist`);
  return handleResponse(res);
}

export async function getDeals(params = {}) {
  const query = new URLSearchParams();
  
  if (params.sort) query.append('sort', params.sort);
  if (params.limit) query.append('limit', params.limit);
  if (params.offset !== undefined) query.append('offset', params.offset);
  if (params.tag) query.append('tag', params.tag);
  if (params.maxPrice) query.append('maxPrice', params.maxPrice);
  if (params.minDiscount) query.append('minDiscount', params.minDiscount);
  if (params.excludeOwnedBy) query.append('excludeOwnedBy', params.excludeOwnedBy);
  if (params.all) query.append('all', 'true');

  const queryString = query.toString();
  const url = queryString ? `${API_BASE}/deals?${queryString}` : `${API_BASE}/deals`;
  
  const res = await fetch(url);
  return handleResponse(res);
}

export async function getGameDetail(appId, userId = null) {
  const url = userId 
    ? `${API_BASE}/games/${appId}?userId=${userId}` 
    : `${API_BASE}/games/${appId}`;
  const res = await fetch(url);
  return handleResponse(res);
}

export async function askQuestion(userId, question) {
  const res = await fetch(`${API_BASE}/users/${userId}/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question }),
  });
  return handleResponse(res);
}