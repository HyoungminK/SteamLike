import React from 'react';
import { fmtWon, fmtLeftText, formatExpiresAt } from '../../utils/formatUtils';

/**
 * 할인 배지, 가격, 할인 종료 정보를 공통 형식으로 표시한다.
 * showRemaining이 true이면 마감 임박 정렬에서 기존의 남은 기간 문구를 표시한다.
 */
export default function DealInfo({
  deal,
  koreanSupported = false,
  plainPrice = null,
  noDealText = '',
  variant = 'card',
  showRemaining = false,
}) {
  const hasBadges = Boolean(deal?.isLowest || koreanSupported);

  return (
    <div className={`deal-info deal-info--${variant}`}>
      {hasBadges && (
        <div className="deal-badges" aria-label="게임 특징">
          {deal?.isLowest && <span className="pill low">역대 최저가</span>}
          {koreanSupported && <span className="pill kr">한국어 지원</span>}
        </div>
      )}

      {deal ? (
        <div className="deal-prices">
          {deal.discountRate > 0 && <span className="deal-cut">−{deal.discountRate}%</span>}
          {deal.regularPrice != null && <s>{fmtWon(deal.regularPrice)}</s>}
          {deal.salePrice != null && <b>{fmtWon(deal.salePrice)}</b>}
        </div>
      ) : (
        <div className="deal-prices">
          {plainPrice != null ? (
            <b>{fmtWon(plainPrice)}</b>
          ) : noDealText ? (
            <span className="muted deal-no-deal">{noDealText}</span>
          ) : null}
        </div>
      )}

      {deal && (
        <div className="deal-expiry">
          {showRemaining ? (
            <span>{fmtLeftText(deal.expiresAt)}</span>
          ) : (
            <>
              <span>할인 종료일:</span>
              <time dateTime={deal.expiresAt || undefined}>{formatExpiresAt(deal.expiresAt)}</time>
            </>
          )}
        </div>
      )}
    </div>
  );
}
