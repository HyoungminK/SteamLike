import 'dotenv/config'; // HOST를 읽기 전에 .env를 불러온다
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

// 받는 주소: 기본은 이 컴퓨터 안에서만(127.0.0.1). 다른 컴퓨터에서 붙어야 할 때만 .env에 HOST=0.0.0.0
// 모든 주소로 열면 공용 Wi-Fi에서 Windows 방화벽 허용 창이 뜨고, 같은 망의 다른 컴퓨터에도 서버가 보인다
const PORT = 3000;
const HOST = (process.env.HOST ?? '').trim() || '127.0.0.1';
// 기록에 보여 줄 주소: 127.0.0.1이나 모든 주소로 열었으면 localhost로 열린다
const shown = ['127.0.0.1', '0.0.0.0', '::'].includes(HOST) ? 'localhost' : HOST.includes(':') ? `[${HOST}]` : HOST;

// Express 5는 포트를 열지 못해도(예: 이미 다른 서버가 씀, HOST가 이 컴퓨터 주소가 아님) 이 콜백을 오류와 함께 부른다
app.listen(PORT, HOST, (err?: Error) => {
  if (err) {
    console.error(`포트 ${PORT}을 열지 못했습니다 (HOST=${HOST}): ${err.message}`);
    process.exit(1);
  }
  console.log(`백엔드 실행 중: http://${shown}:${PORT}/health (HOST=${HOST})`);
  startInfoQueue(); // 게임 정보 대기열: 지금 한 번, 그다음 1분마다
  startDealRefresh(); // 할인 갱신: 1시간마다 (DEAL_REFRESH_MINUTES)
});
