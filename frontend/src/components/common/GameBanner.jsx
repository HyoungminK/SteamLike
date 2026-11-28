import React, { useState, useEffect } from 'react';

// 게임 배너 컴포넌트 (Fallback 헤더 및 에러 처리)
export default function GameBanner({ appId, title, bannerUrl, className = 'cover-img' }) {
  const [imgSrc, setImgSrc] = useState(
    bannerUrl || (appId ? `https://cdn.akamai.steamstatic.com/steam/apps/${appId}/header.jpg` : null)
  );
  const [isFailed, setIsFailed] = useState(!imgSrc);

  useEffect(() => {
    const primary = bannerUrl || (appId ? `https://cdn.akamai.steamstatic.com/steam/apps/${appId}/header.jpg` : null);
    setImgSrc(primary);
    setIsFailed(!primary);
  }, [bannerUrl, appId]);

  const handleError = () => {
    if (bannerUrl && appId && imgSrc !== `https://cdn.akamai.steamstatic.com/steam/apps/${appId}/header.jpg`) {
      setImgSrc(`https://cdn.akamai.steamstatic.com/steam/apps/${appId}/header.jpg`);
    } else {
      setIsFailed(true);
    }
  };

  if (isFailed) {
    const firstChar = title ? title.trim().charAt(0).toUpperCase() : '?';
    return (
      <div className="cover-fallback">
        <span className="fallback-char">{firstChar}</span>
        <span className="fallback-title">{title}</span>
      </div>
    );
  }

  return (
    <img
      src={imgSrc}
      alt={title}
      className={className}
      onError={handleError}
    />
  );
}
