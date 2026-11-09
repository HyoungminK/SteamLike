/**
 * 화면에서 질문하기 창에 질문을 보내면 이 파일이 받는다. 명세는 docs/api.md ⑦ 질문하기에 있다.
 *
 * 하는 일
 * 1. POST /users/{userId}/ask 요청을 받는다.
 * 2. 아직 만들지 않은 기능이라 늘 501 NOT_IMPLEMENTED로 답한다.
 * 3. 화면은 이 응답을 보고 "준비 중" 안내를 띄우면 된다.
 */
import { Router } from 'express';
import { ApiError } from './errors';

/**
 * 질문하기 주소를 맡는 묶음이다.
 * Router는 주소별 담당을 모아 두는 묶음이다. index.ts가 이 묶음을 서버에 붙인다.
 */
export const askRouter = Router();

// 주소의 :userId 자리에는 사용자 번호가 들어온다.
// 501은 "서버가 아직 이 기능을 지원하지 않는다"는 HTTP 상태 코드다.
// throw로 오류를 던지면 errors.ts의 errorHandler가 받아서 정해진 모양으로 답한다
askRouter.post('/users/:userId/ask', () => {
  throw new ApiError(501, 'NOT_IMPLEMENTED', '질문하기는 아직 준비 중입니다.');
});
