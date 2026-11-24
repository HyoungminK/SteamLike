/**
 * 서버를 켜면 처음 실행되는 파일이다. 화면이 보낸 요청은 모두 여기를 거쳐 담당 파일로 간다.
 *
 * 하는 일
 * 1. 요청 주소마다 담당 파일을 붙인다. 담당이 없는 주소에는 404로 답하고, 어디서 난 오류든 같은 모양으로 답한다.
 * 2. 3000번 포트를 연다.
 * 3. 포트를 연 직후 DB에 접속되는지 한 줄로 알린다.
 * 4. 뒤에서 도는 두 작업(게임 정보 대기열, 할인 갱신)을 시작한다.
 *
 * 읽는 순서 (아직 없는 파일은 다음 단계에서 생기고, 그때까지는 괄호 안의 옛 파일이 그 일을 한다)
 * 1. index.ts: 지금 이 파일이다
 * 2. common.ts: DB 연결, 오류 처리, 여러 파일이 함께 쓰는 기준·검사·응답 묶음
 * 3. login.ts: Steam으로 로그인 (다음 단계에서 생김 · 지금은 steamLogin.ts)
 * 4. user.ts: 입장, 새로고침, 내 정보, Steam에서 보유 게임 불러오기 (다음 단계에서 생김 · 지금은 enter.ts, refresh.ts, users.ts, steamSync.ts)
 * 5. games.ts: 할인 목록, 게임 상세, 게임 검색 (다음 단계에서 바뀜 · 지금은 deals.ts, games.ts, search.ts)
 * 6. my.ts: 위시리스트, 내 게임 (다음 단계에서 생김 · 지금은 wishlist.ts, library.ts)
 * 7. recommend.ts: 맞춤 추천, 추천 SQL 실행, 매칭 점수 (다음 단계에서 생김 · 지금은 recommendations.ts, recommendSql.ts, matchPoints.ts)
 * 8. ask.ts: 질문하기와 게임 카드 (다음 단계에서 바뀜 · 지금은 ask.ts, gameCards.ts)
 * 9. steam.ts: Steam에 묻기 (다음 단계에서 바뀜 · 지금은 steam.ts, throttle.ts)
 * 10. itad.ts: ITAD에 묻기와 게임 정보 저장
 * 11. jobs.ts: 뒤에서 도는 할인 갱신과 게임 정보 대기열 (다음 단계에서 생김 · 지금은 dealRefresh.ts, infoQueue.ts)
 */
// import는 다른 파일이나 패키지에서 값을 가져온다. 'dotenv/config'는 .env 파일의 설정을 process.env에 읽어 둔다.
// 아래에서 HOST를 읽기 전에 먼저 해야 해서 맨 위에 둔다
import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import { askRouter } from './ask';
import { checkDb, handleError, handleNotFound } from './common';
import { startDealRefresh } from './dealRefresh';
import { dealsRouter } from './deals';
import { enterRouter } from './enter';
import { gamesRouter } from './games';
import { startInfoQueue } from './infoQueue';
import { hasItadKey } from './itad';
import { libraryRouter } from './library';
import { recommendationsRouter } from './recommendations';
import { refreshRouter } from './refresh';
import { searchRouter } from './search';
import { steamLoginRouter } from './steamLogin';
import { usersRouter } from './users';
import { wishlistRouter } from './wishlist';

// const는 한 번 정하면 바꾸지 않는 이름이다. app이 서버 자체이고, 아래에서 규칙을 차례로 붙인다
const app = express();

// 프론트 개발 서버는 이 서버와 포트가 달라서 브라우저가 기본으로 요청을 막는다. 막지 않게 허락한다(CORS)
app.use(cors());
app.use(express.json()); // 화면이 보낸 JSON 본문을 읽어 req.body에 넣어 준다

// 서버가 살아 있는지 확인하는 주소다. 브라우저로 열면 {"ok":true}가 보인다.
// (_req, res) => { ... }는 요청이 올 때마다 실행할 함수다. =>의 왼쪽이 받는 값, 오른쪽이 할 일이다.
// req는 들어온 요청, res는 돌려줄 응답이다. 여기서는 요청 내용이 필요 없어서 이름 앞에 _를 붙였다
app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

// 주소마다 담당 파일을 붙인다. 주석의 번호는 docs/api.md의 절 번호다
app.use(enterRouter); // ① 입장하기
app.use(refreshRouter); // ①-1 새로고침
app.use(steamLoginRouter); // ①-2 Steam으로 로그인
app.use(usersRouter); // ② 내 정보
app.use(recommendationsRouter); // ③ 맞춤 추천
app.use(wishlistRouter); // ④ 위시리스트
app.use(dealsRouter); // ⑤ 할인 게임 목록
app.use(gamesRouter); // ⑥ 게임 상세 (GET /games/{appId})
app.use(searchRouter); // ⑧ 게임 검색 (GET /games). 주소가 /games 하나라서 ⑥과 겹치지 않는다
app.use(askRouter); // ⑦ 질문하기
app.use(libraryRouter); // ⑨ 내 게임

// 위의 어느 주소에도 맞지 않으면 여기까지 내려온다. 그래서 반드시 맨 끝에 둔다.
// handleNotFound는 404로 답하고, handleError는 모든 오류를 {error, message} 모양으로 바꾼다(common.ts)
app.use(handleNotFound);
app.use(handleError);

// 요청을 받을 포트와 주소다. 주소는 기본이 127.0.0.1, 곧 이 컴퓨터 안에서 온 요청만 받는다.
// 다른 컴퓨터에서 붙어야 할 때만 .env에 HOST=0.0.0.0을 넣는다. process.env는 .env처럼 코드 밖에서 정한 설정이다
const PORT = 3000;
const HOST = (process.env.HOST || '').trim() || '127.0.0.1';

// 포트를 연다. 이미 다른 서버가 3000번을 쓰고 있으면 열지 못하고, Express가 err에 까닭을 넣어 이 함수를 부른다.
// err?: Error는 "err가 없을 수도 있다"는 뜻이다
app.listen(PORT, HOST, (err?: Error) => {
  if (err) {
    // 포트를 못 열면 서버가 일을 할 수 없으므로 끝낸다. 가장 흔한 까닭은 백엔드가 다른 창에서 이미 켜져 있는 것(EADDRINUSE)이다
    console.error(`백엔드를 켜지 못함 (포트 ${PORT}): ${(err as NodeJS.ErrnoException).code ?? ''} ${err.message}`);
    process.exitCode = 1;
    return;
  }
  console.log(`백엔드 실행 중: http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}/health`);
  void checkDb(); // DB에 접속되는지 한 줄로 알린다. void는 "끝나기를 기다리지 않는다"는 뜻이다
  // ITAD 키가 없으면 아래 두 작업이 아무 말 없이 돌지 않아서, 모르고 지나치지 않게 한 줄 남긴다
  if (!hasItadKey()) console.warn('ITAD_API_KEY가 없어서 게임 정보 대기열과 할인 갱신을 하지 않음');
  startInfoQueue(); // 게임 정보 대기열: 지금 한 번 돌고, 그다음 1분마다 돈다
  startDealRefresh(); // 할인 갱신: 기본 1시간마다 돈다. 주기는 .env의 DEAL_REFRESH_MINUTES로 바꾼다
});
