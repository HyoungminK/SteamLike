import { useEffect, useRef, useState } from 'react';
import { askQuestion, getGameDetail } from '../../api';
import { parseAskGames } from '../../utils/askUtils';

const MAX_DETAIL_LOOKUPS = 30;
const DETAIL_LOOKUP_CONCURRENCY = 5;

/**
 * 자연어 질문 입력, 요청 결과, 부가 상세정보 상태를 관리합니다.
 * 질문 API 계약은 유지하고 상세정보 조회만 소량씩 나눠 실행합니다.
 */
export function useAsk({ userInfo }) {
  const [askText, setAskText] = useState('');
  const [askLoading, setAskLoading] = useState(false);
  const [askSubmittedQuery, setAskSubmittedQuery] = useState('');
  const [askRes, setAskRes] = useState(null);
  const [askDetailMap, setAskDetailMap] = useState({});
  const [askError, setAskError] = useState('');
  const requestIdRef = useRef(0);

  // 컴포넌트가 사라진 뒤 진행 중인 상세 조회가 상태를 갱신하지 않도록 무효화합니다.
  useEffect(() => () => {
    requestIdRef.current += 1;
  }, []);

  const loadAskDetails = async (appIds, userId, requestId) => {
    for (let start = 0; start < appIds.length; start += DETAIL_LOOKUP_CONCURRENCY) {
      if (requestIdRef.current !== requestId) return;

      const batch = appIds.slice(start, start + DETAIL_LOOKUP_CONCURRENCY);
      const settled = await Promise.allSettled(
        batch.map(async (appId) => ({
          appId,
          detail: await getGameDetail(appId, userId),
        })),
      );

      if (requestIdRef.current !== requestId) return;

      const batchMap = {};
      settled.forEach((entry) => {
        if (entry.status === 'fulfilled' && entry.value?.detail) {
          batchMap[entry.value.appId] = entry.value.detail;
        }
      });

      if (Object.keys(batchMap).length > 0) {
        setAskDetailMap((previous) =>
          requestIdRef.current === requestId
            ? { ...previous, ...batchMap }
            : previous,
        );
      }
    }
  };

  const handleAsk = async (event) => {
    event?.preventDefault?.();
    const trimmed = askText.trim();
    if (!trimmed || !userInfo?.userId || askLoading) return;

    const requestId = ++requestIdRef.current;
    const userId = userInfo.userId;

    setAskLoading(true);
    setAskSubmittedQuery(trimmed);
    setAskRes(null);
    setAskDetailMap({});
    setAskError('');

    try {
      const response = await askQuestion(userId, trimmed);
      if (requestIdRef.current !== requestId) return;

      setAskRes(response);

      const parsedItems = parseAskGames(response) || [];
      const appIds = [...new Set(
        parsedItems
          .map((item) => item?.appId)
          .filter((appId) => appId !== null && appId !== undefined && Number.isFinite(Number(appId)))
          .map(Number),
      )].slice(0, MAX_DETAIL_LOOKUPS);

      // 상세정보는 추천 이유 등 카드 응답에 없는 정보만 보완한다.
      // 질문 결과 로딩 상태는 기존처럼 질문 API 응답 시점에 해제한다.
      if (appIds.length > 0) {
        void loadAskDetails(appIds, userId, requestId);
      }
    } catch (error) {
      if (requestIdRef.current !== requestId) return;

      if (error?.code === 'NOT_IMPLEMENTED' || error?.status === 501) {
        setAskError('자연어 질문 기능은 현재 백엔드에서 준비 중입니다.');
      } else {
        setAskError(error?.message || '질문 처리 중 오류가 발생했습니다.');
      }
    } finally {
      if (requestIdRef.current === requestId) {
        setAskLoading(false);
      }
    }
  };

  return {
    askText,
    setAskText,
    askLoading,
    setAskLoading,
    askSubmittedQuery,
    setAskSubmittedQuery,
    askRes,
    setAskRes,
    askDetailMap,
    setAskDetailMap,
    askError,
    setAskError,
    handleAsk,
  };
}
