import cors from 'cors';
import express from 'express';
import { askRouter } from './ask';
import { startDealRefresh } from './dealRefresh';
import { dealsRouter } from './deals';
import { enterRouter } from './enter';
import { errorHandler, notFound } from './errors';
import { gamesRouter } from './games';
import { startInfoQueue } from './infoQueue';
import { recommendationsRouter } from './recommendations';
import { usersRouter } from './users';
import { wishlistRouter } from './wishlist';

const app = express();

app.use(cors()); // 프론트 개발 서버(다른 주소)에서 불러도 막히지 않게
app.use(express.json()); // 요청 본문 JSON 읽기

// ⓪ 서버가 살아 있는지
app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

app.use(enterRouter); // ①
app.use(usersRouter); // ②
app.use(recommendationsRouter); // ③
app.use(wishlistRouter); // ④
app.use(dealsRouter); // ⑤
app.use(gamesRouter); // ⑥
app.use(askRouter); // ⑦ (아직 501)

// 맨 끝: 없는 주소 → 404 NOT_FOUND, 모든 오류 → {error, message}
app.use(notFound);
app.use(errorHandler);

// Express 5는 포트를 열지 못해도(예: 이미 다른 서버가 씀) 이 콜백을 오류와 함께 부른다
app.listen(3000, (err?: Error) => {
  if (err) {
    console.error(`포트 3000을 열지 못했습니다: ${err.message}`);
    process.exit(1);
  }
  console.log('백엔드 실행 중: http://localhost:3000/health');
  startInfoQueue(); // 게임 정보 대기열: 지금 한 번, 그다음 1분마다
  startDealRefresh(); // 할인 갱신: 1시간마다 (DEAL_REFRESH_MINUTES)
});
