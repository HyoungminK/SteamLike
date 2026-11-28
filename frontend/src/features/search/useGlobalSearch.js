import { useEffect, useRef, useState } from 'react';
import { searchGames } from '../../api';
import { extractSearchItems } from '../../utils/searchUtils';

/**
 * 상단 전체 게임 검색의 상태와 동작을 관리합니다.
 * 기존 디바운스 시간(250ms), 검색 개수(15개), ITAD 병합 규칙은 유지하고
 * 최신 검색 요청의 결과만 화면에 반영합니다.
 */
export function useGlobalSearch({ userInfo, showToast, setSelectedAppId, getDisplayTitle }) {
  const [globalSearchText, setGlobalSearchText] = useState('');
  const [globalSearchResults, setGlobalSearchResults] = useState([]);
  const [globalSearchSource, setGlobalSearchSource] = useState('');
  const [globalSearchLoading, setGlobalSearchLoading] = useState(false);
  const [globalSearchMoreLoading, setGlobalSearchMoreLoading] = useState(false);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const globalSearchRef = useRef(null);
  const searchRequestIdRef = useRef(0);
  const latestSearchTextRef = useRef(globalSearchText);
  const latestUserIdRef = useRef(userInfo?.userId ?? null);

  // 이벤트 핸들러가 실행되는 시점의 검색어/사용자 ID를 보관합니다.
  latestSearchTextRef.current = globalSearchText;
  latestUserIdRef.current = userInfo?.userId ?? null;

  // 상단 검색창 디바운스 조회 (기존 250ms 유지)
  useEffect(() => {
    const trimmed = globalSearchText.trim();
    const requestId = ++searchRequestIdRef.current;
    let active = true;

    // 검색어가 바뀌면 이전 ITAD 추가 검색도 더 이상 현재 결과로 취급하지 않습니다.
    setGlobalSearchMoreLoading(false);

    if (!trimmed) {
      setGlobalSearchResults([]);
      setGlobalSearchSource('');
      setGlobalSearchLoading(false);
      return () => {
        active = false;
      };
    }

    setGlobalSearchLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await searchGames(trimmed, {
          limit: 15,
          userId: userInfo?.userId ?? null,
        });

        if (!active || requestId !== searchRequestIdRef.current) return;
        if (latestSearchTextRef.current.trim() !== trimmed) return;
        if (latestUserIdRef.current !== (userInfo?.userId ?? null)) return;

        setGlobalSearchResults(extractSearchItems(res));
        setGlobalSearchSource(res.source || '');
        setGlobalSearchOpen(true);
      } catch {
        if (!active || requestId !== searchRequestIdRef.current) return;
        setGlobalSearchResults([]);
        setGlobalSearchSource('');
      } finally {
        if (active && requestId === searchRequestIdRef.current) {
          setGlobalSearchLoading(false);
        }
      }
    }, 250);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [globalSearchText, userInfo?.userId]);

  // 컴포넌트가 사라진 뒤 진행 중인 검색 응답이 상태를 갱신하지 않도록 무효화합니다.
  useEffect(() => {
    return () => {
      searchRequestIdRef.current += 1;
    };
  }, []);

  // 상단 검색 드롭다운 외부 클릭 및 ESC 닫기
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (globalSearchRef.current && !globalSearchRef.current.contains(e.target)) {
        setGlobalSearchOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setGlobalSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  // "더 찾기"로 ITAD 추가 검색 결과 조회
  const handleSearchMoreFromItad = async () => {
    const trimmed = globalSearchText.trim();
    if (!trimmed || globalSearchMoreLoading) return;

    const requestId = ++searchRequestIdRef.current;
    const requestUserId = userInfo?.userId ?? null;
    // ITAD 추가 검색이 시작되면 진행 중인 기본 검색은 오래된 요청으로 취급합니다.
    setGlobalSearchLoading(false);
    setGlobalSearchMoreLoading(true);

    try {
      const res = await searchGames(trimmed, {
        source: 'itad',
        limit: 15,
        userId: requestUserId,
      });

      const isCurrent =
        requestId === searchRequestIdRef.current &&
        latestSearchTextRef.current.trim() === trimmed &&
        latestUserIdRef.current === requestUserId;
      if (!isCurrent) return;

      const itadItems = extractSearchItems(res);
      setGlobalSearchResults((prev) => {
        const seenKeys = new Set(
          prev.map((game) => (
            game.appId != null
              ? `app:${game.appId}`
              : `title:${getDisplayTitle(game).toLowerCase()}`
          )),
        );
        const merged = [...prev];
        for (const item of itadItems) {
          const key = item.appId != null
            ? `app:${item.appId}`
            : `title:${getDisplayTitle(item).toLowerCase()}`;
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            merged.push(item);
          }
        }
        return merged;
      });
      setGlobalSearchSource('itad');
      setGlobalSearchOpen(true);
      showToast('추가 검색 결과를 불러왔습니다.');
    } catch (error) {
      const isCurrent =
        requestId === searchRequestIdRef.current &&
        latestSearchTextRef.current.trim() === trimmed &&
        latestUserIdRef.current === requestUserId;
      if (isCurrent) showToast(error.message || '추가 검색에 실패했습니다.');
    } finally {
      if (requestId === searchRequestIdRef.current) {
        setGlobalSearchMoreLoading(false);
      }
    }
  };

  const handleGlobalSearchSubmit = (e) => {
    e.preventDefault();
    const trimmed = globalSearchText.trim();
    if (!trimmed) return;
    setGlobalSearchOpen(true);
    if (globalSearchResults.length === 0 && !globalSearchLoading) {
      handleSearchMoreFromItad();
    }
  };

  const handleSelectGlobalSearchItem = (item) => {
    setGlobalSearchOpen(false);
    if (item.appId) {
      setSelectedAppId(item.appId);
    } else {
      showToast('Steam 앱 번호가 아직 없는 항목입니다. "더 찾기"나 스토어에서 확인해 주세요.');
    }
  };

  return {
    globalSearchText,
    setGlobalSearchText,
    globalSearchResults,
    setGlobalSearchResults,
    globalSearchSource,
    setGlobalSearchSource,
    globalSearchLoading,
    setGlobalSearchLoading,
    globalSearchMoreLoading,
    setGlobalSearchMoreLoading,
    globalSearchOpen,
    setGlobalSearchOpen,
    globalSearchRef,
    handleSearchMoreFromItad,
    handleGlobalSearchSubmit,
    handleSelectGlobalSearchItem,
  };
}
