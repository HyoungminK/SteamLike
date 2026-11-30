# frontend

스팀조아의 화면이다(React + Vite, 담당: 프론트엔드). 데이터는 모두 서버(`backend/`)에서 받으므로 백엔드를 먼저 켠다. 처음부터 켜는 순서는 저장소 맨 위 [README.md](../README.md#처음-실행하는-순서)에 있다.

## 실행

- 설치: 이 폴더에서 `npm install` 한 번(PowerShell에서 "스크립트를 실행할 수 없으므로"가 나오면 `npm.cmd install`).
- 켜기: `npm run dev`. `Local: http://localhost:5173/`이 나오면 브라우저에서 그 주소를 연다.
- 빌드: `npm run build`. 결과는 `dist/`에 생긴다.

## 서버 주소

`src/api.js` 맨 위의 `API_BASE`(`http://localhost:3000`)다. 서버를 부르는 곳은 모두 이 값을 쓴다.
화면 주소(`http://localhost:5173`)를 바꾸면 `backend/.env`의 `FRONTEND_URL`도 같이 바꾼다. Steam으로 로그인한 뒤 돌아올 주소다.

## 파일

| 파일 | 하는 일 |
| --- | --- |
| `src/App.jsx` | 화면 전체: 첫 화면(Steam으로 로그인), 맞춤 추천, 할인 목록, 위시리스트, 내 게임, 자연어 질문, 게임 검색·상세 |
| `src/api.js` | 서버 호출. 주소마다 보낼 것과 받는 것은 [docs/api.md](../docs/api.md)에 있다 |
| `src/App.css`, `src/index.css` | 스타일 |
| `src/main.jsx`, `index.html` | `App`을 페이지에 붙이는 입구 |
| `public/favicon.svg` | 브라우저 탭 아이콘 |
