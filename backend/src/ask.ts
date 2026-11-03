import { Router } from 'express';
import { ApiError } from './errors';

// ⑦ 질문하기: POST /users/{userId}/ask (docs/api.md ⑦). 아직 만들지 않아서 항상 501
export const askRouter = Router();

askRouter.post('/users/:userId/ask', () => {
  throw new ApiError(501, 'NOT_IMPLEMENTED', '질문하기는 아직 준비 중입니다.');
});
