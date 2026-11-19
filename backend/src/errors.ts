/**
 * 화면에서 잘못된 요청을 보내거나 서버에 문제가 생기면, 이 파일이 오류 응답의 모양을 정한다.
 *
 * 하는 일
 * 1. 오류 응답을 늘 같은 모양으로 만든다. HTTP 상태 코드와 {"error": 오류 코드, "message": 설명}이다.
 * 2. 없는 주소로 온 요청에 404 NOT_FOUND로 답한다.
 * 3. 본문이 올바른 JSON이 아니면 400 BAD_JSON으로 답한다.
 * 4. 예상하지 못한 오류는 서버 창에 안내 블록(serverLog.ts)으로 남기고, 화면에는 500 SERVER_ERROR만 알린다.
 * 5. Steam이 실패해서 502 STEAM_ERROR로 답할 때, 까닭이 키가 틀림, 너무 자주 물음, 대답 없음이면 서버 창에 해결 안내 블록을 더한다.
 *
 * 상태 코드의 뜻(200, 400, 404, 500)은 index.ts에 적었다. 화면은 error 값만 보고 어떤 안내 문구를 띄울지 정하면 된다.
 */
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { reportError, reportService } from './serverLog';

/**
 * 명세서에 정한 오류를 낼 때 쓴다.
 * 예를 들어 throw new ApiError(404, 'GAME_NOT_FOUND', '그런 게임이 없습니다.')라고 쓰면
 * 맨 끝의 errorHandler가 받아서 상태 코드 404와 {"error": "GAME_NOT_FOUND", "message": ...}로 답한다.
 * throw는 "여기서 멈추고 오류를 위로 올려 보낸다"는 뜻이다.
 */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * 어느 주소에도 맞지 않는 요청이 마지막에 닿는 곳이다. 404 NOT_FOUND 오류를 만든다.
 * next에 오류를 넘기면 바로 아래 errorHandler로 간다.
 */
export const notFound: RequestHandler = (_req, _res, next) => {
  next(new ApiError(404, 'NOT_FOUND', '그런 주소가 없습니다. 주소를 확인하세요.'));
};

/**
 * 모든 오류가 마지막에 모이는 곳이다. 어떤 오류든 {"error", "message"} 모양으로 바꿔서 답한다.
 * Express는 매개변수가 네 개인 함수만 오류 처리 담당으로 알아본다. 그래서 쓰지 않는 _next도 둔다.
 */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  // 서버 창의 안내 블록에 적을 "어디"다. 요청 방식과 주소만 적는다.
  // 주소의 ? 뒤(검색어 같은 값)와 요청 본문은 개인 정보가 섞일 수 있어서 적지 않는다
  const where = `${req.method} ${req.originalUrl.split('?')[0]}`;
  if (err instanceof ApiError) {
    // Steam이 실패해서 502로 답할 때, 까닭이 키가 틀림, 너무 자주 물음, 대답 없음이면 서버 창에 해결 방법을 함께 남긴다.
    // 화면에 가는 답은 그대로다
    if (err.code === 'STEAM_ERROR') reportService('Steam', err.message, `${where} (화면에는 502 STEAM_ERROR로 답함)`);
    res.status(err.status).json({ error: err.code, message: err.message });
    return;
  }
  // express.json()이 본문을 읽다가 낸 오류다.
  // 예를 들어 화면이 {"steamId": 처럼 끝이 잘린 JSON을 보내면 여기로 온다.
  // 본문이 너무 크거나 글자 인코딩이 이상할 때도 같은 400 BAD_JSON으로 답한다
  if (typeof err?.type === 'string' && err.status >= 400 && err.status < 500) {
    res.status(400).json({ error: 'BAD_JSON', message: '요청 본문이 올바른 JSON이 아닙니다.' });
    return;
  }
  // 그 밖의 오류는 예상하지 못한 것이다. 서버 창에는 무엇이 났고 어떻게 고치는지 안내 블록으로 남기고(serverLog.ts),
  // 화면에는 자세한 내용 없이 500만 알린다. DB 구조 같은 내부 정보가 밖으로 새지 않게 하려는 것이다
  reportError(err, where, '화면에는 500 SERVER_ERROR로 답함');
  res.status(500).json({ error: 'SERVER_ERROR', message: '서버에서 오류가 났습니다. 잠시 후 다시 시도해 주세요.' });
};
