export const extractRecentPlaytimeItems = (res) => {
  if (!res) return [];
  if (Array.isArray(res.items)) return res.items;
  if (Array.isArray(res.recentPlaytime)) return res.recentPlaytime;
  return [];
};

export const getRecentMinutes = (game) => Number(game?.playtime2Weeks ?? 0) || 0;
export const getTotalMinutes = (game) => Number(game?.playtimeForever ?? 0) || 0;

export const getLastPlayedTimestamp = (game) => {
  const raw = game?.lastPlayedAt ?? 0;
  if (!raw) return 0;
  if (typeof raw === 'number') return raw < 1e12 ? raw * 1000 : raw;
  const asNum = Number(raw);
  if (!Number.isNaN(asNum) && asNum > 0) return asNum < 1e12 ? asNum * 1000 : asNum;
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? 0 : parsed;
};

export const formatHoursFromMinutes = (minutes) => {
  const mins = Number(minutes) || 0;
  if (mins <= 0) return '0시간';
  const hours = mins / 60;
  return hours >= 10 ? `${Math.round(hours)}시간` : `${Number(hours.toFixed(1))}시간`;
};

export const sortByLastPlayed = (items) => {
  const hasAnyLastPlayed = items.some((item) => getLastPlayedTimestamp(item) > 0);
  if (!hasAnyLastPlayed) return items;

  return items
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const lastPlayedDiff = getLastPlayedTimestamp(b.item) - getLastPlayedTimestamp(a.item);
      return lastPlayedDiff !== 0 ? lastPlayedDiff : a.idx - b.idx;
    })
    .map(({ item }) => item);
};
