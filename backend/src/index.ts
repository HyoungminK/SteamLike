import cors from 'cors';
import express from 'express';
import { askRouter } from './ask';
import { dealsRouter } from './deals';
import { enterRouter } from './enter';
import { errorHandler, notFound } from './errors';
import { gamesRouter } from './games';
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
app.use(wishlistRouter); // ④
app.use(dealsRouter); // ⑤
app.use(gamesRouter); // ⑥
app.use(askRouter); // ⑦ (아직 501)

// 맨 끝: 없는 주소 → 404 NOT_FOUND, 모든 오류 → {error, message}
app.use(notFound);
app.use(errorHandler);

app.listen(3000, () => console.log('백엔드 실행 중: http://localhost:3000/health'));
