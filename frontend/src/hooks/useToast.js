import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 앱 전역 토스트 상태와 표시 함수를 관리합니다.
 * 기존 문구 전달 방식과 자동 닫힘 시간(2,800ms)은 유지합니다.
 * 새 토스트가 표시되면 이전 타이머를 정리해 새 메시지가 조기 종료되지 않게 합니다.
 */
export function useToast() {
  const [toastMsg, setToastMsg] = useState('');
  const [toastShow, setToastShow] = useState(false);
  const timerRef = useRef(null);

  const showToast = useCallback((text) => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
    }

    setToastMsg(text);
    setToastShow(true);

    timerRef.current = setTimeout(() => {
      setToastShow(false);
      timerRef.current = null;
    }, 2800);
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  return { toastMsg, setToastMsg, toastShow, setToastShow, showToast };
}
