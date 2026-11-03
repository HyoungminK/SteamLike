import type { ErrorRequestHandler, RequestHandler } from 'express';

// 명세서의 오류 응답: 상태 코드 + {"error": 코드, "message": 설명}
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

// 어느 라우트에도 맞지 않는 주소
export const notFound: RequestHandler = (_req, _res, next) => {
  next(new ApiError(404, 'NOT_FOUND', '그런 주소가 없습니다. 주소를 확인하세요.'));
};

// 모든 오류를 한 모양으로 돌려준다
export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ApiError) {
    res.status(err.status).json({ error: err.code, message: err.message });
    return;
  }
  // express.json()이 본문을 읽지 못함 (올바르지 않은 JSON 등)
  if (typeof err?.type === 'string' && err.status >= 400 && err.status < 500) {
    res.status(400).json({ error: 'BAD_JSON', message: '요청 본문이 올바른 JSON이 아닙니다.' });
    return;
  }
  console.error(err);
  res.status(500).json({ error: 'SERVER_ERROR', message: '서버에서 오류가 났습니다. 잠시 후 다시 시도해 주세요.' });
};
