/**
 * 화면에서 무엇을 요청하든 이 파일이 가장 먼저 받는다. 서버를 켜면 처음 실행되는 파일이다.
 *
 * 하는 일
 * 1. 다른 주소에서 도는 프론트 개발 서버의 요청도 받아 준다.
 * 2. 요청 주소마다 담당 파일을 정해 넘긴다. 담당이 없는 주소에는 404로 답한다.
 * 3. 어느 파일에서 오류가 나도 같은 모양의 오류 응답으로 바꾼다.
 * 4. 3000번 포트를 열고, 뒤에서 도는 게임 정보 대기열과 할인 갱신을 시작한다. ITAD 키가 없으면 둘이 돌지 않는다고 경고를 한 줄 남긴다.
 * 5. 포트를 연 직후 DB에 접속되는지, 표가 다 있는지 확인한다. 포트를 못 열거나 DB에 문제가 있으면 서버 창에 안내 블록을 찍는다.
 *
 * 이 폴더 읽는 순서
 * 1. index.ts: 지금 이 파일이다. 요청 주소와 담당 파일의 짝을 본다.
 * 2. errors.ts: 오류 응답의 모양을 정한다. 다른 파일이 오류를 낼 때 모두 이것을 쓴다.
 * 3. serverLog.ts: 서버 창에 오류를 읽기 쉬운 안내 블록(언제, 어디, 무엇, 원인, 해결, 자세히)으로 찍는다. 자주 나는 원인과 해결이 모여 있다.
 * 4. shapes.ts: 여러 API가 함께 쓰는 기준과 응답 묶음을 정한다. 검색어 검사와 쪽 나누기도 여기 있다.
 * 5. db.ts: DB 연결을 설정한다.
 * 6. enter.ts: docs/api.md ① 입장하기를 맡는다.
 * 7. steam.ts: Steam에 묻는 일을 모아 둔다. enter.ts와 steamSync.ts가 쓰고, refresh.ts는 Steam API 키가 있는지만 본다.
 * 8. steamSync.ts: 불러오기, 곧 Steam에서 보유 게임과 위시리스트를 다시 받아 DB를 바꾸는 일이다. 입장과 새로고침이 함께 쓴다.
 * 9. refresh.ts: docs/api.md ①-1 새로고침을 맡는다. 불러오기를 5분 규칙 없이 부른다.
 * 10. steamLogin.ts: docs/api.md ①-2 Steam으로 로그인을 맡는다. Steam 로그인 화면에서 SteamID를 받아 화면으로 돌려보낸다.
 * 11. users.ts: docs/api.md ② 내 정보를 맡는다. 다른 API가 함께 쓰는 사용자 확인(없으면 404)과 사용자 요약도 여기 있다.
 * 12. recommendations.ts: docs/api.md ③ 맞춤 추천을 맡는다.
 * 13. recommendSql.ts: 추천 점수를 계산하는 SQL(db/03_recommend.sql)을 실행한다. ③ 맞춤 추천, ⑥ 게임 상세, ⑨ 내 게임이 함께 쓴다.
 * 14. wishlist.ts: docs/api.md ④ 위시리스트를 맡는다.
 * 15. deals.ts: docs/api.md ⑤ 할인 게임 목록을 맡는다.
 * 16. games.ts: docs/api.md ⑥ 게임 상세를 맡는다.
 * 17. search.ts: docs/api.md ⑧ 게임 검색을 맡는다. game 표에서 제목으로 찾고, 없으면 ITAD에서 찾는다.
 * 18. itad.ts: ITAD에 묻는 일을 모아 둔다. 게임 정보, Lookup, 할인 목록, 제목 검색을 받는다.
 * 19. infoQueue.ts: 게임 정보 대기열이다. 뒤에서 게임마다 태그와 회사 같은 게임 정보를 채운다.
 * 20. dealRefresh.ts: 할인 갱신이다. 뒤에서 기본 1시간마다 할인을 새로 받는다.
 * 21. throttle.ts: Steam과 ITAD에 요청을 너무 빨리 보내지 않게 간격을 지킨다.
 * 22. ask.ts: docs/api.md ⑦ 질문하기를 맡는다. llm 폴더의 NL2SQL 모듈에 질문을 넘기고 결과를 표로 바꾼다.
 * 23. gameCards.ts: ⑦ 질문하기의 결과 표에서 게임을 찾아 게임 카드(games)를 정해 둔 SQL로 읽는다.
 * 24. library.ts: docs/api.md ⑨ 내 게임을 맡는다. 내 게임 탭과 맞춤 추천 화면의 "내 취향" 사이드바가 쓴다.
 * 25. matchPoints.ts: ⑨ 내 게임의 매칭 점수를 ⑥ 게임 상세와 같은 계산으로 구하고, 점수와 내 취향 태그를 사용자마다 기억해 둔다.
 *
 * 처음 배우는 사람을 위한 기초 설명(=>, async와 await, Map, SQL의 ? 같은 것)은 이 순서에서 처음 나오는 파일에
 * 자세히 적고, 뒤 파일에서는 한 줄로 줄였다.
 */
import 'dotenv/config'; // .env 파일의 설정을 읽어 둔다. 아래에서 HOST를 읽기 전에 먼저 해야 한다
import cors from 'cors';
import express from 'express';
import { askRouter } from './ask';
import { checkDbOnStart } from './db';
import { startDealRefresh } from './dealRefresh';
import { dealsRouter } from './deals';
import { enterRouter } from './enter';
import { errorHandler, notFound } from './errors';
import { gamesRouter } from './games';
import { startInfoQueue } from './infoQueue';
import { hasItadKey } from './itad';
import { libraryRouter } from './library';
import { recommendationsRouter } from './recommendations';
import { refreshRouter } from './refresh';
import { searchRouter } from './search';
import { reportError } from './serverLog';
import { steamLoginRouter } from './steamLogin';
import { usersRouter } from './users';
import { wishlistRouter } from './wishlist';

const app = express(); // app이 서버 자체다. 아래에서 규칙을 차례로 붙인다

// 프론트 개발 서버는 이 서버와 포트가 달라서, 브라우저가 기본으로 요청을 막는다. 막지 않게 허락한다
app.use(cors());
app.use(express.json()); // 화면이 보낸 JSON 본문을 읽어 req.body에 넣어 준다

// 서버가 살아 있는지 확인하는 주소다. 브라우저로 열면 {"ok":true}가 보인다.
// (_req, res) => { ... }는 요청이 올 때마다 실행할 함수다. =>의 왼쪽이 받는 값, 오른쪽이 할 일이다.
// req는 들어온 요청, res는 돌려줄 응답이다. 여기서는 요청 내용이 필요 없어서 이름 앞에 _를 붙였다
app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

app.use(enterRouter); // docs/api.md ① 입장하기를 맡는다
app.use(refreshRouter); // docs/api.md ①-1 새로고침을 맡는다
app.use(steamLoginRouter); // docs/api.md ①-2 Steam으로 로그인을 맡는다
app.use(usersRouter); // docs/api.md ② 내 정보를 맡는다
app.use(recommendationsRouter); // docs/api.md ③ 맞춤 추천을 맡는다
app.use(wishlistRouter); // docs/api.md ④ 위시리스트를 맡는다
app.use(dealsRouter); // docs/api.md ⑤ 할인 게임 목록을 맡는다
app.use(gamesRouter); // docs/api.md ⑥ 게임 상세를 맡는다
// docs/api.md ⑧ 게임 검색을 맡는다. 주소가 GET /games 하나라서 ⑥ 게임 상세의 GET /games/{appId}와 겹치지 않는다
app.use(searchRouter);
app.use(askRouter); // docs/api.md ⑦ 질문하기를 맡는다
app.use(libraryRouter); // docs/api.md ⑨ 내 게임을 맡는다

// 위의 어느 주소에도 맞지 않으면 여기까지 내려온다. 그래서 순서가 중요하고, 반드시 맨 끝에 둔다.
// notFound는 404 NOT_FOUND로 답하고, errorHandler는 모든 오류를 {error, message} 모양으로 바꾼다.
// 404처럼 응답에 붙는 세 자리 숫자를 HTTP 상태 코드라고 한다.
// 200은 성공, 400은 요청이 잘못됨, 404는 찾는 것이 없음, 500은 서버 쪽 오류를 뜻한다
app.use(notFound);
app.use(errorHandler);

// 서버가 요청을 받을 주소와 포트를 정한다.
// 기본은 127.0.0.1이다. 이 컴퓨터 안에서 온 요청만 받는다는 뜻이다.
// 모든 주소(0.0.0.0)로 열면 공용 Wi-Fi에서 Windows 방화벽 허용 창이 뜨고,
// 같은 Wi-Fi에 있는 다른 사람도 이 서버에 붙을 수 있다.
// 그래서 다른 컴퓨터에서 붙어야 할 때만 .env에 HOST=0.0.0.0을 넣는다.
// process.env는 환경 변수다. .env 파일처럼 코드 밖에서 정해 주는 설정 값이 들어 있다.
// HOST가 없거나 빈칸이면 127.0.0.1을 쓴다
const PORT = 3000;
const HOST = (process.env.HOST ?? '').trim() || '127.0.0.1';
// 서버 창에 보여 줄 주소다. 127.0.0.1이나 모든 주소로 열었으면 브라우저에서 localhost로 열면 된다.
// IPv6 주소는 주소창에서 대괄호로 감싸야 해서 [ ]를 붙인다
const shown = ['127.0.0.1', '0.0.0.0', '::'].includes(HOST) ? 'localhost' : HOST.includes(':') ? `[${HOST}]` : HOST;

// 포트를 연다. 다른 프로그램이 이미 3000번을 쓰고 있거나 HOST가 이 컴퓨터의 주소가 아니면 열지 못한다.
// Express 5는 그때도 이 함수를 부르면서 err에 까닭을 넣어 준다
app.listen(PORT, HOST, (err?: Error) => {
  if (err) {
    // 까닭과 해결을 안내 블록으로 찍는다. 백엔드가 이미 다른 서버 창에서 켜져 있는 경우(EADDRINUSE)가 가장 흔하다
    reportError(err, '백엔드 켜기', '백엔드가 켜지지 않고 끝남');
    // 포트를 못 열면 서버가 일을 할 수 없으므로 끝낸다.
    // 서버 창에는 글자가 조금 늦게 찍힐 수 있어서, 블록이 다 찍힌 뒤에 끝낸다. write의 두 번째 값이 "다 찍은 뒤에 할 일"이다
    process.stderr.write('', () => process.exit(1));
    return;
  }
  console.log(`백엔드 실행 중: http://${shown}:${PORT}/health (HOST=${HOST})`);
  // DB에 접속되는지, 표 9개가 다 있는지 확인한다(db.ts). 기다리지 않는다. 문제가 있어도 서버는 켜 둔다
  void checkDbOnStart();
  // ITAD 키가 없으면 아래 두 작업이 아무 말 없이 돌지 않는다. 모르고 지나치지 않게 서버 창에 경고를 한 줄 남긴다.
  // 이 함수는 서버를 켤 때 한 번만 불리므로 경고도 한 번만 남는다. 키가 있으면 아무것도 남기지 않고, 키 값은 적지 않는다
  if (!hasItadKey()) {
    console.warn('ITAD_API_KEY가 없어서 게임 정보 받기(태그·회사)와 할인 갱신을 하지 않음. 새로 들어온 게임은 태그가 없어 내 게임 점수와 추천에 쓰이지 않음');
  }
  startInfoQueue(); // 게임 정보 대기열을 시작한다. 지금 한 번 돌고, 그다음 1분마다 돈다
  startDealRefresh(); // 할인 갱신을 시작한다. 기본은 1시간마다 돌고, 주기는 DEAL_REFRESH_MINUTES로 바꾼다
});
