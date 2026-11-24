# 스팀조아 프론트 안내서

> 이 문서는 프론트용 요약이고, 자세한 규칙은 [docs/api.md](api.md)에 있다. 둘이 다르게 읽히면 api.md와 백엔드 코드가 맞다.

2026-11-24 백엔드 코드 기준

## 이 문서를 읽는 법

- 화면마다 같은 순서로 쓴다. **부를 API → 보낼 것 → 화면에 쓸 칸 → 예시 응답 → 화면 팁 → 오류**.
- 절 제목의 ①~⑨는 docs/api.md의 절 번호다. 더 자세한 규칙은 api.md의 같은 번호 절을 본다.
- **예시 응답**은 임시 더미 DB(`db/01`, `02`, `04`)로 백엔드를 실제로 켜고 불러 받은 응답에서 항목만 1~2개로 줄인 것이다. 남긴 항목의 칸은 하나도 빼지 않았다. 게임 이름, 숫자, 시각은 더미 데이터다. 점수(`recPoint`, `matchPoint` 등)는 V8 추천 SQL(`db/03_recommend.sql`)로 2026-11-24에 다시 받은 값이다. 한국어 상점 정보(`titleKr`, `supportsKr`, `mature`, 상세의 `description`, 0절)는 예시에서 뺀 곳이 있다. 더미 DB에서는 모두 `null`이다.
- Steam, ITAD, AI가 있어야 나오는 응답 넷(새로고침 성공, 비공개 프로필 입장, "더 찾기", 질문하기 성공)은 가짜 Steam(`db/mock-api.mjs`), 시험용 가짜 ITAD, 정해 둔 SQL을 내는 시험용 AI로 받았다. 칸 이름과 모양은 진짜와 같고, 게임 이름과 SQL 문장은 지어낸 것이다.
- **AI에게 줄 때**: 이 파일, `frontend/src/api.js`, `frontend/src/App.jsx`를 함께 준다. 칸 이름은 이 문서의 표와 예시에 있는 것만 쓰게 한다. 표에 없는 칸이 필요하면 api.md에서 찾고, 거기에도 없으면 지어내지 말고 백엔드에 묻는다.

## 0. 공통

| 항목 | 내용 |
| --- | --- |
| `API_BASE` | `frontend/src/api.js`의 `export const API_BASE = 'http://localhost:3000'`. 서버 주소는 여기 한 곳에만 둔다 |
| 서버를 부르는 코드 | 모두 `api.js`에 둔다. 응답은 `handleResponse(res)`를 거친다 |
| 오류 응답 모양 | 상태 코드와 `{"error": 오류 코드, "message": 설명}`. `handleResponse`가 이것을 `Error`로 바꿔 던진다. `err.message`는 message, `err.code`는 error, `err.status`는 상태 코드다 |
| message를 그대로 보여도 되나 | **된다.** 모두 사람이 읽는 우리말 문장이다. 무엇을 할지는 `err.code`로 정한다 |
| 400 `BAD_REQUEST` | 요청이 잘못됐다. 사용자 번호(`BAD_USER_ID`) 말고는 400이 모두 이 코드 하나이고, 무엇이 틀렸는지는 message에 있다. 사용자가 넣은 값(SteamID, 검색어, 질문)이 틀렸으면 message를 보이고, 그 밖(정렬 이름, 쪽 번호 등)은 화면 코드가 잘못 보낸 것이라 사용자에게 보일 일이 없어야 정상이다 |
| `USER_NOT_FOUND`, `BAD_USER_ID` | 기억한 사용자 번호가 틀렸다는 뜻이다. **api.js가 이미 처리한다.** localStorage의 `steamjoa_userId`, `steamjoa_steamId`를 지우고 `steamjoa_auth_error` 이벤트를 보내면, App.jsx가 받아서 첫 화면으로 보낸다. 새 함수도 `handleResponse`를 거치면 같이 처리된다 |
| 501 `NOT_IMPLEMENTED` | 질문하기가 준비되지 않았다(서버에 AI 설정이 없을 때). 나오는 곳은 ⑦ 질문하기뿐이다. "준비 중"으로 안내하고 그 버튼을 막는다 |
| 500 `SERVER_ERROR` | "잠시 후 다시 시도해 주세요". 백엔드에 알린다 |
| 오류 코드 전체 | 400 `BAD_REQUEST`, `BAD_USER_ID` · 404 `NOT_FOUND`, `USER_NOT_FOUND`, `STEAM_ID_NOT_FOUND`, `GAME_NOT_FOUND` · 422 `UNANSWERABLE` · 500 `SERVER_ERROR` · 501 `NOT_IMPLEMENTED`(질문하기 준비 안 됨) · 502 `STEAM_ERROR`, `ITAD_ERROR`, `LLM_ERROR`. 이 12개가 전부다(api.md "오류 코드 전체") |
| 서버가 꺼짐 | 응답이 없어서 `fetch`가 실패한다. 이때는 `err.code`가 없다(`undefined`). "서버에 연결할 수 없어요"를 보여 준다 |
| 값이 없을 때 | 값 하나는 `null`, 목록은 `[]`. 목록 자리에 `null`은 오지 않는다 |
| 시각 | UTC 글자 `"2026-11-24T03:03:32.000Z"`. `new Date(값)`으로 바꾸면 한국 시간으로 보인다. 출시일만 날짜 글자 `"2025-11-19"` |
| 가격, 할인율 | 가격은 원 단위 정수, 할인율과 평점은 0~100 정수. ₩와 쉼표는 화면이 붙인다(App.jsx의 `fmtWon`) |
| `steamId` | 17자리지만 늘 글자로 다룬다. 숫자로 바꾸면 끝자리가 바뀐다 |

**여러 화면에 나오는 묶음 두 가지**

| 묶음 | 칸 | null이 될 때 |
| --- | --- | --- |
| `review` | `score` 긍정 리뷰 %, `count` 리뷰 수. ③ 추천에만 `adjusted`(보정 평점, 소수 한 자리)가 더 있다 | 평가를 모르면 `review` 전체가 `null` |
| `deal` | `regularPrice` 정가, `salePrice` 할인가, `discountRate` 할인율(1 이상), `isLowest` 역대 최저가면 true, `expiresAt` 끝나는 시각, `dealUrl` 할인 페이지 주소 | 할인 중이 아니면 `deal` 전체가 `null`. `expiresAt`만 따로 `null`일 수 있다(끝나는 날을 모름) |

**한국어 상점 정보** (자세한 규칙은 api.md "한국어 상점 정보")

| 칸 | 어디에 | 뜻 |
| --- | --- | --- |
| `titleKr` | 게임이 나오는 모든 항목(③④⑤⑥⑦⑧⑨), `title` 바로 뒤 | 한국 Steam 상점 이름. 모르면 `null` |
| `supportsKr` | 같음 | 한글 지원. `true`, `false`, `null`(모름) |
| `mature` | 같음 | 성인 게임. `true`, `false`, `null`(모름) |
| `description` | ⑥ 게임 상세에만 | 짧은 소개(글자). 모르면 `null` |

- **`null`은 "모름"이다. `false`가 아니다.** `if (!item.supportsKr)`처럼 쓰면 모름까지 "한글 미지원"이 된다. 표시는 `item.supportsKr === true`, `item.supportsKr === false`로 나누고, 대신할 값은 `||`가 아니라 `??`로 준다.
- 이름은 `item.titleKr ?? item.title`로 보여 준다.
- `description`은 HTML이 아니라 글자로 넣는다(`{description}`). `dangerouslySetInnerHTML`은 쓰지 않는다. 서버가 `&amp;` 같은 표기를 이미 글자로 바꿔 주므로 `<`, `&`가 그대로 올 수 있다.
- 필터 두 개: 4절 할인 목록(⑤)과 5절 게임 검색(⑧)에 `koreanOnly=true`(한글 지원 게임만, 모름은 빠짐), `hideMature=true`(성인 게임을 뺌, 모름은 남음). 켤 때만 붙인다. 게임 검색의 ITAD 결과(`source: "itad"`)에는 `koreanOnly`가 걸리지 않는다.
- 한글 이름 검색: 할인 목록의 `q`와 게임 검색의 `q`는 `title`과 `titleKr` 둘 다에서 찾는다. 예: `q=토탈워`, `q=레인보우식스`.

예시: 없는 사용자 번호로 `GET /users/999/wishlist`를 불렀을 때(404)

```json
{"error": "USER_NOT_FOUND", "message": "그런 사용자가 없습니다. /enter로 먼저 입장하세요."}
```

**로딩 처리 원칙**

- 요청 하나에 "불러오는 중" 하나를 보여 준다. 요청이 끝날 때까지 같은 요청을 다시 보내는 버튼은 막는다(`disabled`).
- 오래 걸릴 수 있는 것: ⑦ 질문하기(1~3초), ⑧ ITAD 검색과 ITAD 결과를 눌러 연 ⑥ 상세(1~2초), ⑨ `MATCH` 정렬(부를 때마다 보유 게임 전체의 점수를 구한다. 보유 게임 119개에 약 0.5초), ① 입장과 ①-1 새로고침(Steam 응답을 기다린다. Steam 요청 하나는 10초가 넘으면 끊긴다).
- 빈 목록(`count: 0`, `items: []`)은 안내 문구로 바꾼다.
- 화면을 오래 열어 두면 받은 뒤에 `deal.expiresAt`이 지날 수 있다. 지났으면 "할인 종료"로 보인다(App.jsx의 `fmtLeftText`가 이미 그렇게 한다).

## 1. 첫 화면과 로그인 (① 입장하기, ①-2 Steam으로 로그인)

**부를 API**

| 하는 일 | API | api.js |
| --- | --- | --- |
| "Steam으로 로그인" 버튼 | `GET /auth/steam`. `fetch`가 아니라 브라우저를 그 주소로 보낸다 | `window.location.assign(steamLoginUrl())` |
| SteamID를 넣어 입장, Steam에서 돌아온 SteamID로 입장, 기억한 SteamID로 자동 입장 | `POST /enter` | `enterSteamUser(steamId)` |

**Steam으로 로그인 흐름**

1. 버튼을 누르면 브라우저를 `GET /auth/steam`으로 보낸다. 서버가 302로 Steam 로그인 화면으로 보낸다.
2. Steam에서 로그인하거나 취소하면, 서버가 확인한 뒤 302로 화면 주소(`FRONTEND_URL`, 기본 `http://localhost:5173`)에 돌려보낸다.
3. 돌아온 주소의 쿼리를 읽고, 주소창에서 쿼리를 지운 뒤 아래 표대로 한다.

| 돌아온 주소 | 뜻 | 화면이 할 일 |
| --- | --- | --- |
| `/?steamId=17자리` | 성공 | 그 SteamID로 `enterSteamUser`. 이때는 기억해 둔 예전 SteamID로 자동 입장하지 않는다 |
| `/?steamLogin=cancel` | Steam 화면에서 취소 | "Steam 로그인을 취소했어요." 그 뒤 원래 자동 입장은 그대로 한다 |
| `/?steamLogin=fail` | 그 밖의 실패 | "Steam 로그인을 확인하지 못했어요. 다시 시도하거나 SteamID를 직접 넣어 주세요." |

App.jsx는 이 흐름을 이미 한다(`steamReturnRef`를 쓰는 두 effect). vite를 5173이 아닌 포트로 켜면 `backend/.env`의 `FRONTEND_URL`을 그 주소로 바꾸고 서버를 다시 켠다.

예시: 더미 서버에서 받은 302의 `Location` 머리말이다. 첫 줄은 `GET /auth/steam`, 둘째 줄은 확인할 값 없이 `GET /auth/steam/return`을 연 경우다.

```text
https://steamcommunity.com/openid/login?openid.ns=http%3A%2F%2Fspecs.openid.net%2Fauth%2F2.0&openid.mode=checkid_setup&openid.return_to=http%3A%2F%2Flocalhost%3A3000%2Fauth%2Fsteam%2Freturn&openid.realm=http%3A%2F%2Flocalhost%3A3000&openid.identity=http%3A%2F%2Fspecs.openid.net%2Fauth%2F2.0%2Fidentifier_select&openid.claimed_id=http%3A%2F%2Fspecs.openid.net%2Fauth%2F2.0%2Fidentifier_select
http://localhost:5173/?steamLogin=fail
```

**보낼 것** (`POST /enter` 본문): `{"steamId": "글자"}`. 17자리 SteamID, 프로필 주소(`https://steamcommunity.com/profiles/…`, `…/id/이름/`), 사용자 지정 이름 중 하나다. 입력이 비었으면 보내지 않는다.

**화면에 쓸 칸**

| 칸 | 뜻 | null이 될 때 |
| --- | --- | --- |
| `userId` | 우리 사용자 번호. localStorage `steamjoa_userId`에 기억하고 다른 API 주소에 넣는다 | 안 됨 |
| `steamId` | 17자리 SteamID(글자). localStorage `steamjoa_steamId`에 기억해 자동 입장에 쓴다 | 안 됨 |
| `nickname` | Steam 닉네임. 위쪽 이름 자리 | 아직 Steam에서 닉네임을 못 받은 사용자. 그때는 사용자 번호 등으로 대신한다 |
| `avatarUrl` | Steam 프로필 사진 주소 | 사진이 없거나 쓸 수 없는 주소. 그때는 닉네임 첫 글자를 보인다 |
| `profileUrl` | Steam 프로필 페이지 주소 | 안 됨 |
| `isNew` | 이번에 처음 등록했으면 true(상태 코드도 201, 이미 있던 사용자는 200) | 안 됨 |
| `synced` | 이번에 Steam에서 보유 게임과 위시리스트를 새로 불러왔으면 true | 안 됨 |
| `isPrivate` | Steam 프로필의 게임 정보가 비공개라 못 불러왔으면 true | 안 됨 |
| `ownedCount`, `wishlistCount` | 보유 게임 수, 위시리스트 수 | 안 됨 |
| `lastSyncedAt` | 마지막으로 Steam에서 불러온 시각 | 한 번도 못 불러옴 |

예시: `POST /enter` 본문 `{"steamId": "76561198000000001"}`. 더미 사용자라 200이고, 서버에 Steam 키가 없어서 `synced`가 false다.

```json
{"userId": 1, "steamId": "76561198000000001", "nickname": "전략 마니아", "profileUrl": "https://steamcommunity.com/profiles/76561198000000001/", "avatarUrl": null, "isNew": false, "synced": false, "isPrivate": false, "ownedCount": 17, "wishlistCount": 7, "lastSyncedAt": "2026-11-18T06:51:31.000Z"}
```

예시: 비공개 프로필로 처음 입장(가짜 Steam의 비공개 사용자, 201)

```json
{"userId": 7, "steamId": "76561198000000103", "nickname": "O'Hidden \\ Player", "profileUrl": "https://steamcommunity.com/profiles/76561198000000103/", "avatarUrl": null, "isNew": true, "synced": false, "isPrivate": true, "ownedCount": 0, "wishlistCount": 0, "lastSyncedAt": null}
```

**화면 팁**

- 입장 버튼은 요청 중에 막는다. App.jsx는 `syncing`으로 막고 있다.
- **비공개 프로필 안내**: `isPrivate`가 true면 "Steam 프로필 → 개인 정보 설정에서 '게임 세부 정보'를 공개로 바꿔 주세요"를 보인다. 공개로 바꾼 뒤 2절의 새로고침을 부르면 바로 불러온다. 다시 입장하면 마지막으로 불러온 지 5분이 지났을 때만 다시 불러온다.
- 이미 있는 사용자는 Steam이 잠깐 안 돼도 오류 대신 200(`synced: false`)이 온다.

**오류**

| 상태 | error | 화면이 할 일 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | `steamId`가 비었거나 글자가 아니다(message: "steamId에 SteamID나 Steam 프로필 주소를 글자로 넣어 주세요."). 빈 입력은 보내기 전에 막는다. 본문이 올바른 JSON이 아닐 때도 이 코드다(화면 코드를 고친다) |
| 404 | `STEAM_ID_NOT_FOUND` | message를 보인다. 계정을 못 찾았거나, 서버에 Steam 키가 없어서 새 사용자를 만들 수 없을 때다 |
| 502 | `STEAM_ERROR` | 처음 등록하는 사용자인데 Steam이 실패했다. "잠시 후 다시 입장해 주세요" |

## 2. 새로고침 (①-1)

**부를 API**: `POST /users/{userId}/refresh`. api.js `refreshSteamUser(userId)`. 본문 없이 POST만 보낸다. 지금은 위시리스트 탭의 새로고침 버튼이 부른다(App.jsx).

**언제 부르나**

- 새로고침 버튼을 눌렀을 때
- 우리 탭으로 돌아왔을 때: `document`의 `visibilitychange`에서 `document.visibilityState === 'visible'`일 때. 6절의 "Steam에서 찜하기"로 연 Steam 탭에서 돌아오는 경우다. 지금 App.jsx에는 이 부분이 없다.

**보낼 것**: 없다. 주소의 `userId`만 넣는다.

**화면에 쓸 칸**: ② 내 정보와 같은 여덟 칸(`userId`, `steamId`, `nickname`, `profileUrl`, `avatarUrl`, `ownedCount`, `wishlistCount`, `lastSyncedAt`)에 아래가 더 붙는다. 모두 새로고침한 뒤의 값이다.

| 칸 | 뜻 | null이 될 때 |
| --- | --- | --- |
| `refreshed` | 이번에 Steam에서 보유 게임과 위시리스트를 새로 불러왔으면 true. false인 때는 셋이다: 서버에 Steam 키가 없음, 10초 규칙에 걸림(`retryAfterSeconds`가 붙음), 프로필이 비공개(`isPrivate: true`) | 안 됨 |
| `isPrivate` | 이번에 Steam에 물었는데 비공개라 못 불러왔으면 true. Steam에 묻지 않았으면(키 없음, 10초 규칙) false | 안 됨 |
| `retryAfterSeconds` | 같은 사용자가 10초 안에 다시 불렀을 때만 있다. 몇 초 뒤에 다시 부를 수 있는지(1~10, 올림). 이때 `refreshed`는 false이고 아무것도 바뀌지 않았다 | null이 아니라 **칸 자체가 없다**. `res.retryAfterSeconds !== undefined`로 본다 |

예시: 가짜 Steam으로 새로고침(`POST /users/6/refresh`)

```json
{"userId": 6, "steamId": "76561198000000101", "nickname": "Mock Commander ☕", "profileUrl": "https://steamcommunity.com/profiles/76561198000000101/", "avatarUrl": null, "ownedCount": 11, "wishlistCount": 4, "lastSyncedAt": "2026-11-18T07:04:48.000Z", "refreshed": true, "isPrivate": false}
```

예시: 바로 다시 불렀을 때(같은 주소, 10초 안)

```json
{"userId": 6, "steamId": "76561198000000101", "nickname": "Mock Commander ☕", "profileUrl": "https://steamcommunity.com/profiles/76561198000000101/", "avatarUrl": null, "ownedCount": 11, "wishlistCount": 4, "lastSyncedAt": "2026-11-18T07:04:48.000Z", "refreshed": false, "isPrivate": false, "retryAfterSeconds": 10}
```

**화면 팁**

- `retryAfterSeconds`가 오면 아무것도 바뀌지 않은 것이다. 새로고침 버튼은 그 초만큼 막고, 탭으로 돌아올 때는 그냥 넘어간다.
- 요청 중에는 버튼을 막는다. 10초 규칙은 서버가 받아들인 새로고침마다 적는다(Steam이 실패해도). 입장(①)의 불러오기는 이 10초에 넣지 않아서, 입장 직후에도 바로 새로고침할 수 있다.
- `refreshed`가 true면 다시 불러올 것: 위쪽 내 정보(이 응답에 같은 칸이 있어서 ② 내 정보는 부르지 않는다), ④ 위시리스트, ⑨ 내 게임과 추천 화면 사이드바, ③ 맞춤 추천(보유 게임이 바뀌면 후보가 바뀐다), 열려 있는 ⑥ 상세(`owned`, `wishlisted`).
- App.jsx에서는 위 화면을 불러오는 effect가 모두 `userInfo`에 걸려 있다. 그래서 `refreshed`가 true일 때 `setUserInfo((prev) => ({ ...prev, ...res }))`만 해도 지금 탭, 사이드바, 열린 상세가 다시 불린다.
- `isPrivate`가 true면 1절의 비공개 안내를 보인다.

**오류**

| 상태 | error | 화면이 할 일 |
| --- | --- | --- |
| 400, 404 | `BAD_USER_ID`, `USER_NOT_FOUND` | 0절 공통 처리(첫 화면으로) |
| 502 | `STEAM_ERROR` | 버튼에서 불렀으면 "Steam 연결에 실패했어요. 잠시 후 다시". 탭 복귀에서 불렀으면 조용히 넘어간다. 있던 목록은 그대로다 |

## 3. 맞춤 추천 (③, 사이드바는 ⑨)

**부를 API**: `GET /users/{userId}/recommendations`. api.js `getRecommendations(userId, priority, page)`.

**보낼 것** (쿼리)

| 쿼리 | 값 | 기본 |
| --- | --- | --- |
| `priority` | 정렬 5가지, 대문자 그대로. `MATCH` 추천 점수 높은 순, `RATING` 보정 평점 높은 순, `DISCOUNT` 할인율 높은 순, `PRICE` 할인가 낮은 순, `ENDING` 할인이 빨리 끝나는 순. 뒤의 셋은 할인하지 않는 게임을 맨 뒤에 둔다 | `MATCH` |
| `page` | 1 이상 정수. 한 쪽에 20개. 마지막 쪽 다음 쪽을 보내면 서버가 1쪽부터 다시 준다 | `1` |
| `onSaleOnly` | "할인 중인 게임만". `true`일 때만 켜지고 그 밖의 값은 끈 것으로 본다(아래 "할인 중인 게임만") | `false` |
| `minDiscount`, `maxDiscount` | 할인율(%) 범위, 0~100. `onSaleOnly=true`일 때만 쓰인다 | 없음 |
| `minPrice`, `maxPrice` | 할인가(원) 범위, 0 이상. `onSaleOnly=true`일 때만 쓰인다 | 없음 |

**화면에 쓸 칸**

| 칸 | 뜻 | null이 될 때 |
| --- | --- | --- |
| `page` | 실제로 준 쪽. 마지막 쪽을 넘겨 1쪽으로 돌아왔으면 1 | 안 됨 |
| `total` | 추천 전체 수(모든 쪽 합). 20 이하면 한 쪽뿐 | 안 됨 |
| `count` | 이번 쪽 개수. 0이면 `items`는 `[]` | 안 됨 |
| `emptyReason` | 0개인 까닭. `NO_TASTE` 플레이 기록이 없어 취향을 모름, `NO_MATCH` 맞는 게임이 없음 | 1개 이상이면 null |
| `items[].appId`, `title` | Steam 앱 번호, 이름 | 안 됨 |
| `items[].bannerUrl` | 배너 그림 주소 | 그림이 없음 |
| `items[].recPoint` | **추천 점수**(0~100) = `matchPoint` + `discountBonus`, 단 최대 100. 카드의 큰 숫자 | 안 됨 |
| `items[].matchPoint` | **일치 점수**(매칭 점수, 0~100) = `tagPoint` + `companyPoint`, 단 최대 100. 셋을 따로 반올림해서 두 칸의 합과 1 차이가 날 수 있다. ⑥ 상세의 `match.matchPoint`, ⑨ 내 게임의 `matchPoint`와 같은 계산 | 안 됨 |
| `items[].tagPoint` | 내 취향 태그 전체와 이 게임의 태그가 닮은 정도(0~100) | 안 됨 |
| `items[].companyPoint` | 회사 보너스(0~20). 내가 많이 플레이한 회사의 게임일수록 크고, 개발작이 배급작보다 크다. `tagPoint`와 더해 100을 넘는 부분은 빼고 준다 | 안 됨 |
| `items[].discountBonus` | **할인 가산점**. 할인율 10%마다 1점(0~10). 할인 중이 아니면 0 | 안 됨 |
| `items[].reasons` | 추천 이유. **배열이 아니라 객체**이고 칸은 아래 넷이다 | 안 됨 |
| `items[].reasons.matchedTags` | 겹친 취향 태그 목록. `"Strategy(1위)"` 모양의 글자 | null 대신 `[]` |
| `items[].reasons.similarOwned` | 취향 태그가 가장 많이 겹치는 내 게임 한 줄 | 그런 게임이 없음 |
| `items[].reasons.recentOwned` | 최근 2주에 한 게임 중 취향이 겹치는 게임 한 줄 | 그런 게임이 없음 |
| `items[].reasons.favoriteCompany` | 이 게임의 회사 중 내가 플레이한 회사 한 줄. `"Ironleaf Studio · 개발사 · 회사 선호 83%"` 모양이고, %는 내가 가장 많이 플레이한 회사를 100으로 본 값 | 내가 플레이한 회사가 없음 |
| `items[].review` | 공통 `review`에 `adjusted`(보정 평점)가 붙는다. `RATING` 정렬의 기준 | 추천에서는 안 됨 |
| `items[].deal` | 공통 `deal` | 할인 중이 아님 |
| `items[].wishlisted` | 내 위시리스트에 있으면 true. 늘 true나 false | 안 됨 |

예시: `GET /users/1/recommendations` (15개 중 앞 2개)

```json
{
  "userId": 1,
  "priority": "MATCH",
  "page": 1,
  "total": 15,
  "count": 15,
  "emptyReason": null,
  "items": [
    {
      "appId": 9000110,
      "title": "Frostline Dominion",
      "bannerUrl": null,
      "recPoint": 98,
      "matchPoint": 93,
      "discountBonus": 5,
      "tagPoint": 77,
      "companyPoint": 17,
      "reasons": {
        "matchedTags": ["Strategy(1위)", "Survival(2위)", "Resource Management(3위)", "4X(5위)"],
        "similarOwned": "Iron Crown: Dominion · 148시간 · 겹치는 취향 태그 3개",
        "recentOwned": "콜드 하버 생존기 · 최근 2주 6시간",
        "favoriteCompany": "Ironleaf Studio · 개발사 · 회사 선호 83%"
      },
      "review": {"score": 92, "count": 12800, "adjusted": 89.6},
      "deal": {"regularPrice": 38000, "salePrice": 19000, "discountRate": 50, "isLowest": false, "expiresAt": "2026-11-30T07:55:17.000Z", "dealUrl": "https://example.com/deals/kr/01909551-5102-754f-b3f7-0000cc623a9b"},
      "wishlisted": false
    },
    {
      "appId": 9000070,
      "title": "Ember Kingdoms",
      "bannerUrl": null,
      "recPoint": 94,
      "matchPoint": 87,
      "discountBonus": 7,
      "tagPoint": 69,
      "companyPoint": 18,
      "reasons": {
        "matchedTags": ["Strategy(1위)", "Resource Management(3위)", "4X(5위)"],
        "similarOwned": "Iron Crown: Dominion · 148시간 · 겹치는 취향 태그 3개",
        "recentOwned": null,
        "favoriteCompany": "Northwind Games · 개발사 · 회사 선호 89%"
      },
      "review": {"score": 94, "count": 21400, "adjusted": 91.8},
      "deal": {"regularPrice": 50000, "salePrice": 12500, "discountRate": 75, "isLowest": true, "expiresAt": "2026-11-26T15:55:17.000Z", "dealUrl": "https://example.com/deals/kr/0190e960-28e0-70fa-b786-0000538453d7"},
      "wishlisted": true
    }
  ]
}
```

예시: 플레이 기록이 없는 사용자 `GET /users/3/recommendations`

```json
{"userId": 3, "priority": "MATCH", "page": 1, "total": 0, "count": 0, "emptyReason": "NO_TASTE", "items": []}
```

**할인 중인 게임만**: 이 필터는 V8 추천 SQL(`db/03_recommend.sql`의 `@only_discount`)이 계산한다. `onSaleOnly=true`면 지금 할인 중인 게임만 추천하고, 결과의 모든 항목에 `deal`이 있다. `minDiscount`, `maxDiscount`(0~100), `minPrice`, `maxPrice`(원)를 함께 보내면 그 범위(양 끝 포함)로 더 좁힌다. 범위는 `onSaleOnly=true` 없이 보내면 무시된다. 최솟값을 최댓값보다 크게 보내도 오류가 아니라 0개(`NO_MATCH`)가 온다. 숫자가 아니거나 범위를 벗어난 값은 400 `BAD_REQUEST`다. 지금 api.js의 `getRecommendations`에는 이 쿼리를 넣는 자리가 없어서, 쓰려면 함수에 쿼리를 더한다.

예시: `GET /users/1/recommendations?onSaleOnly=true&minDiscount=50&maxPrice=20000`은 더미 DB에서 `total`이 15에서 9로 줄었다.

**사이드바**

| 자리 | 부를 것 | 쓸 칸 |
| --- | --- | --- |
| 내 취향 태그 | ⑨ `getUserLibrary(userId, sort, page)`. 정렬과 쪽에 상관없이 같은 값이 온다 | `tasteTags`: 1위부터 최대 5개. 없으면 `[]` |
| 요즘 하는 게임 | ⑨ `getUserLibrary(userId, 'RECENT_PLAYTIME', 1)` | `items` 중 `playtime2Weeks > 0`인 앞의 몇 개. `title`, `playtime2Weeks` |

`playtime2Weeks`는 **분** 단위다. 60분 미만은 "25분"처럼 분으로, 그 이상은 시간으로 보인다. 0인 게임은 빼고, 하나도 없으면 "최근 2주에 플레이한 게임이 없어요"를 보인다. 이 값은 Steam에서 마지막으로 불러온 때(`lastSyncedAt`) 기준이다.

예시: `GET /users/1/library?sort=RECENT_PLAYTIME` (17개 중 앞 2개)

```json
{
  "userId": 1,
  "sort": "RECENT_PLAYTIME",
  "page": 1,
  "total": 17,
  "count": 17,
  "tasteTags": ["Strategy", "Survival", "Resource Management", "Co-op", "4X"],
  "items": [
    {"appId": 9000170, "title": "콜드 하버 생존기", "bannerUrl": null, "playtimeForever": 720, "playtime2Weeks": 360, "lastPlayedAt": "2026-11-23T17:55:17.000Z", "matchPoint": 72},
    {"appId": 9000180, "title": "Driftwood Isles", "bannerUrl": null, "playtimeForever": 480, "playtime2Weeks": 180, "lastPlayedAt": "2026-11-23T00:55:17.000Z", "matchPoint": 55}
  ]
}
```

**화면 팁**

- 정렬을 바꾸면 `page`를 1로 되돌린다.
- "다른 게임 보기"는 `page`를 1씩 올려 부른다. `total`이 20 이하면 버튼을 숨긴다.
- `count`가 0이면 `emptyReason`으로 문구를 고른다. `NO_TASTE`: "아직 취향을 알 수 없어요"와 함께 평가 좋은 할인 게임(`getDeals({ sort: 'rating', excludeOwnedBy: userId })`)을 대신 보인다. App.jsx는 이미 대신 보여 주지만 문구는 까닭과 상관없이 하나다. `NO_MATCH`: "취향에 맞는 게임을 찾지 못했어요".
- 추천 이유는 `reasons`의 칸마다 한 줄로 보이고, null인 칸은 줄을 뺀다. App.jsx의 추천 카드가 이미 이렇게 한다.
- 점수는 큰 숫자 `recPoint`와 그 아래 "일치 `matchPoint` + 할인 `discountBonus`"로 보인다. ⑥ 상세도 같은 두 숫자를 보여야 숫자가 달라 보이지 않는다(맨 끝 절 1번). "일치"에는 `tagPoint + companyPoint`가 아니라 `matchPoint`를 쓴다. 따로 반올림해서 1 다를 수 있다.
- `wishlisted`가 true면 "찜함" 표시를 단다.
- 추천 항목에는 `storeUrl` 칸이 없다. 할인 중이 아닐 때 "Steam에서 보기"는 `https://store.steampowered.com/app/${appId}/`로 연다.

**오류**

| 상태 | error | 화면이 할 일 |
| --- | --- | --- |
| 400, 404 | `BAD_USER_ID`, `USER_NOT_FOUND` | 0절 공통 처리 |
| 400 | `BAD_REQUEST` | `priority`, `page`, 할인율·가격 범위의 값이 틀렸다. 범위를 사용자가 넣었으면 message를 보이고, 그 밖에는 화면 코드를 고친다 |
| 500 | `SERVER_ERROR` | "잠시 후 다시 시도해 주세요" |

## 4. 할인 목록 (⑤)

**부를 API**: `GET /deals`. api.js `getDeals(params)`. **주의: 지금 `getDeals`는 `params.userId`를 보내지 않는다.** `owned`와 `wishlisted`를 받으려면 api.js의 `getDeals`에 `if (params.userId) query.append('userId', params.userId);` 한 줄이 필요하다.

**보낼 것** (모두 쿼리, 모두 안 보내도 된다. 안 쓸 조건은 주소에서 뺀다. `?sort=`처럼 빈 값을 보내면 400이다)

| 쿼리 | 뜻 | 기본 |
| --- | --- | --- |
| `sort` | `discount` 할인율 높은 순, `price` 할인가 낮은 순, `ending` 마감 임박 순, `rating` 평점 높은 순. 소문자 그대로 | `discount` |
| `limit`, `offset` | 한 번에 받을 개수(1~100), 앞에서 건너뛸 개수. 20개씩이면 2쪽은 `offset=20` | `20`, `0` |
| `q` | 제목 검색(1~100자). 할인 중인 게임 안에서만 찾는다. `title`과 `titleKr` 둘 다에서 찾는다 | 없음 |
| `tag` | 이 태그가 붙은 게임만. 대소문자는 가리지 않는다 | 없음 |
| `maxPrice` | 할인가가 이 값(원) 이하 | 없음 |
| `minDiscount` | 할인율이 이 값(%) 이상, 0~100 | 없음 |
| `excludeOwnedBy` | 이 사용자가 가진 게임은 뺀다 | 없음 |
| `userId` | **보내야 `owned`, `wishlisted`가 true나 false로 채워진다.** 안 보내면 둘 다 null | 없음 |
| `all` | `true`면 검증 기준(긍정 80% 이상, 리뷰 500개 이상)을 건너뛰고, 우리 게임 목록(`game` 표)에 없는 할인 상품(DLC, 묶음 상품 등)까지 모두 준다 | `false` |
| `koreanOnly`, `hideMature` | `true`일 때만 켜진다. 0절 "한국어 상점 정보" | `false` |

**화면에 쓸 칸**

| 칸 | 뜻 | null이 될 때 |
| --- | --- | --- |
| `total` | 조건에 맞는 전체 수. 쪽 수는 `Math.ceil(total / limit)` | 안 됨 |
| `limit`, `offset`, `sort` | 서버가 실제로 쓴 값 | 안 됨 |
| `items[].appId` | Steam 앱 번호. 누르면 ⑥ 상세 | `all=true`에서 우리 게임 목록에 없는 상품. 상세를 열 수 없으니 `deal.dealUrl`로 보낸다 |
| `items[].itadId` | ITAD 게임 ID. `appId`가 null일 수 있으니 React `key`로는 이 값을 쓴다 | 안 됨 |
| `items[].title` | 이름 | 안 됨 |
| `items[].titleKr`, `supportsKr`, `mature` | 0절 "한국어 상점 정보" | 모름 |
| `items[].type` | 상품 종류(`game`, `dlc`, `package` 등) | 모름 |
| `items[].bannerUrl` | 배너 그림 주소 | 그림이 없음 |
| `items[].review` | 공통 `review` | 평가를 모름(`all=true`일 때) |
| `items[].tags` | 태그 이름 목록(가나다 순) | null 대신 `[]` |
| `items[].deal` | 공통 `deal`. 이 목록에서는 늘 있다 | 안 됨 |
| `items[].owned` | 그 사용자가 가진 게임이면 true | `userId`를 안 보냄 |
| `items[].wishlisted` | 그 사용자의 위시리스트에 있으면 true | `userId`를 안 보냄 |

**성인 게임**: 할인 갱신이 ITAD에서 성인 게임(ITAD의 `mature`) 할인까지 받으므로, 이 목록에 성인 게임도 들어 있다. 항목의 `mature`가 `true`면 성인 게임이고, `hideMature=true`를 보내면 뺀다(0절).

예시: `GET /deals?limit=2&userId=1` (2개 중 첫 번째)

```json
{
  "total": 53,
  "limit": 2,
  "offset": 0,
  "sort": "discount",
  "items": [
    {
      "appId": 9000400,
      "itadId": "0190f59e-cda8-7bc0-a056-0000b8ab03a8",
      "title": "Lucky Hex",
      "type": "game",
      "bannerUrl": null,
      "review": {"score": 88, "count": 653},
      "tags": ["Action", "Card Game", "Casual", "Deckbuilding", "Difficult", "Indie", "Pixel Graphics", "Replay Value", "Roguelike", "Singleplayer"],
      "deal": {"regularPrice": 16500, "salePrice": 1650, "discountRate": 90, "isLowest": false, "expiresAt": "2026-11-21T18:03:32.000Z", "dealUrl": "https://example.com/deals/kr/0190f59e-cda8-7bc0-a056-0000b8ab03a8"},
      "owned": false,
      "wishlisted": false
    }
  ]
}
```

예시: `GET /deals?all=true&limit=100`의 첫 항목. 우리 게임 목록에 없는 상품이라 `appId`와 `review`가 null이다.

```json
{
  "total": 75,
  "limit": 100,
  "offset": 0,
  "sort": "discount",
  "items": [
    {
      "appId": null,
      "itadId": "0190ad78-f568-7969-890b-000015ae3f57",
      "title": "Sky Racer Turbo",
      "type": "game",
      "bannerUrl": null,
      "review": null,
      "tags": [],
      "deal": {"regularPrice": 16500, "salePrice": 1650, "discountRate": 90, "isLowest": true, "expiresAt": "2026-11-23T11:03:32.000Z", "dealUrl": "https://example.com/deals/kr/0190ad78-f568-7969-890b-000015ae3f57"},
      "owned": null,
      "wishlisted": null
    }
  ]
}
```

**화면 팁**

- 입장한 사용자면 `userId`를 같이 보내고, `owned`면 "보유" 배지, `wishlisted`면 "찜함" 표시를 단다. 가진 게임을 아예 빼려면 `excludeOwnedBy`를 쓴다. App.jsx는 지금 `excludeOwnedBy`만 보낸다.
- 필터나 정렬을 바꾸면 `offset`을 0으로 되돌린다.
- 제목 검색은 입력을 멈춘 뒤에 부른다(App.jsx는 0.3초 뒤에 부른다).
- `offset + limit >= total`이면 "다음 쪽" 버튼을 막는다.
- 0개면 "조건에 맞는 할인 게임이 없어요".

**오류**

| 상태 | error | 화면이 할 일 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | `sort`가 틀림(화면 코드를 고친다), 검색어가 비었거나 100자를 넘음("검색어를 1~100자로 넣어 주세요"), 가격·할인율이 숫자가 아님(입력 칸을 확인한다). 무엇이 틀렸는지는 message에 있다 |
| 400 | `BAD_USER_ID` | `excludeOwnedBy`나 `userId`가 숫자가 아니다. 0절 공통 처리 |

## 5. 게임 검색 (⑧)

**부를 API**: `GET /games?q=검색어`. api.js `searchGames(q, { source, page, limit, userId })`. 지금은 위쪽 검색 창(글자를 치면 잠시 뒤 부름)과 "더 찾기"(`source: 'itad'`)가 부른다(App.jsx). 서버는 `page`를 읽지 않고 `limit`, `offset`으로 쪽을 나눈다. 다음 쪽이 필요하면 `offset`을 보낸다.

**보낼 것** (쿼리)

| 쿼리 | 뜻 | 기본 |
| --- | --- | --- |
| `q` | **꼭.** 찾을 이름, 앞뒤 공백을 뗀 1~100자 | 없음 |
| `userId` | 보내면 항목마다 `owned`, `wishlisted`가 채워진다 | 없음 |
| `source` | "더 찾기"일 때만 `itad`(소문자). DB를 건너뛰고 바로 ITAD에서 찾는다 | 없음 |
| `limit`, `offset` | 4절과 같은 규칙 | `20`, `0` |
| `koreanOnly`, `hideMature` | `true`일 때만 켜진다. ITAD 결과에는 `hideMature`만 걸린다. 0절 "한국어 상점 정보" | `false` |

`q`는 DB에서 `title`과 `titleKr` 둘 다에서 찾는다. 항목에는 `title` 바로 뒤에 `titleKr`, `supportsKr`, `mature`가 붙는다. ITAD 결과에서는 `titleKr`와 `supportsKr`가 늘 `null`이다.

**화면에 쓸 칸**: 모양은 `{total, source, items}`이고, `source`에 따라 항목의 칸이 다르다.

| 칸 | `source: "db"` (우리 DB에서 찾음) | `source: "itad"` (ITAD에서 찾음) |
| --- | --- | --- |
| `total` | 찾은 전체 수 | 찾은 수(최대 20) |
| `items[].appId`, `title`, `storeUrl` | 있음 | 있음 |
| `items[].bannerUrl` | 있음, 그림이 없으면 null | 있음, 그림이 없으면 null |
| `items[].itadId`, `type`, `review`, `tags`, `deal` | 4절 할인 목록과 같은 칸. 할인 중이 아니면 `deal`이 null | 없음(가격, 태그, 평가는 상세를 열면 나온다) |
| `items[].verified` | 검증된 게임이면 true. false면 "평가 적음" | 없음 |
| `items[].inDb` | 없음 | 우리 DB에 이미 있는 게임이면 true |
| `items[].owned`, `wishlisted` | `userId`를 보냈으면 true나 false, 아니면 null | 같음 |

예시: `GET /games?q=gambit&userId=1` (2개 중 둘째). 리뷰가 312개뿐이라 `verified`가 false지만 검색에는 나온다.

```json
{
  "total": 2,
  "source": "db",
  "items": [
    {
      "appId": 9000370,
      "itadId": "0190fe5f-f6a2-743e-811e-0000de049695",
      "title": "Rune Gambit",
      "type": "game",
      "bannerUrl": null,
      "review": {"score": 91, "count": 312},
      "tags": ["Action", "Card Game", "Indie", "Replay Value", "Roguelike", "Turn-Based Tactics"],
      "deal": {"regularPrice": 43000, "salePrice": 25800, "discountRate": 40, "isLowest": false, "expiresAt": "2026-11-21T07:03:32.000Z", "dealUrl": "https://example.com/deals/kr/0190fe5f-f6a2-743e-811e-0000de049695"},
      "verified": false,
      "storeUrl": "https://store.steampowered.com/app/9000370/",
      "owned": false,
      "wishlisted": false
    }
  ]
}
```

예시: "더 찾기" `GET /games?q=frost&source=itad&userId=1` (시험용 가짜 ITAD). 첫 항목은 이미 DB에 있어서 `inDb`가 true다.

```json
{
  "total": 2,
  "source": "itad",
  "items": [
    {"appId": 9000110, "title": "Frostline Dominion", "bannerUrl": "https://example.com/fake-itad/frostline/banner400.jpg", "inDb": true, "storeUrl": "https://store.steampowered.com/app/9000110/", "owned": false, "wishlisted": false},
    {"appId": 9100010, "title": "Frostpeak Outpost", "bannerUrl": "https://example.com/fake-itad/frostpeak/banner400.jpg", "inDb": false, "storeUrl": "https://store.steampowered.com/app/9100010/", "owned": false, "wishlisted": false}
  ]
}
```

예시: 아무것도 못 찾았을 때 `GET /games?q=zzzz&userId=1`. 서버에 ITAD 키가 없거나 ITAD가 실패해도 오류 대신 이 모양이 온다.

```json
{"total": 0, "source": "db", "items": []}
```

**흐름과 화면 팁**

1. Enter나 검색 버튼을 누를 때만 부른다. 글자마다 부르면 DB에 없는 이름일 때 ITAD에 요청이 몰린다.
2. `source`가 `"db"`면 목록 맨 아래에 "더 찾기" 버튼을 둔다. 누르면 같은 `q`에 `source=itad`를 붙여 부르고, 이미 화면에 있는 `appId`는 빼고 이어 붙인다.
3. `source`가 `"itad"`면 서버가 DB에서 못 찾아서 ITAD에서 찾아 준 것이다. "더 찾기"는 필요 없다.
4. 결과를 누르면 ⑥ 상세(`getGameDetail(appId, userId)`)를 연다. ITAD 결과(`inDb: false`)는 서버가 ITAD에서 받아 넣느라 1~2초 걸리니 "불러오는 중"을 보인다. 한 번 열면 다음 검색부터는 `source: "db"`로 나온다.
5. `total`이 0이면 "찾는 게임이 없어요".
6. `owned`면 "보유", `wishlisted`면 "찜함", `deal`이 없으면 "Steam에서 보기"(`storeUrl`).

**오류**

| 상태 | error | 화면이 할 일 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 빈 검색어나 100자 넘는 검색어(보내기 전에 막는다), 또는 `source`가 `itad`가 아님(화면 코드를 고친다. `itad` 소문자만 받는다). 무엇이 틀렸는지는 message에 있다 |
| 400 | `BAD_USER_ID` | 0절 공통 처리 |

## 6. 게임 상세 (⑥)

**부를 API**: `GET /games/{appId}?userId={userId}`. api.js `getGameDetail(appId, userId)`. `userId`를 보내야 `owned`, `wishlisted`, `match`가 채워진다.

**화면에 보여 줄 만한 칸**

| 칸 | 뜻 | null이 될 때 |
| --- | --- | --- |
| `title`, `storeUrl` | 이름, Steam 상점 주소 | 안 됨 |
| `titleKr`, `supportsKr`, `mature` | 0절 "한국어 상점 정보" | 모름 |
| `description` | 짧은 소개. 글자로 넣는다(0절) | 모름 |
| `bannerUrl` | 배너 그림 주소 | 그림이 없음 |
| `type` | 상품 종류. 보통 `game` | 모름 |
| `releaseDate` | 출시일(날짜 글자) | 모름 |
| `review` | 공통 `review` | 평가를 모름 |
| `verified` | 검증된 게임(긍정 80% 이상, 리뷰 500개 이상)이면 true. "검증된 게임" 배지 | 안 됨 |
| `tags` | 태그 목록(가나다 순) | null 대신 `[]` |
| `developers` | 개발사 이름 목록 | null 대신 `[]` |
| `publishers` | 배급사 이름 목록 | null 대신 `[]` |
| `deal` | 공통 `deal`. `deal.expiresAt`으로 "할인 마감까지 n일" | 할인 중이 아님. `expiresAt`만 null이면 "종료일 미정" |
| `owned` | 이 사용자가 가진 게임이면 true | `userId`를 안 보냄 |
| `wishlisted` | 위시리스트에 있으면 true | `userId`를 안 보냄 |
| `match` | 이 사용자에게 이 게임의 점수와 이유 | `userId`를 안 보냄, 없는 사용자, 취향을 아직 모름(취향 태그 0개), 이 게임의 점수 계산이 DB 오류 |
| `match.recPoint` | 추천 점수(0~100) = `matchPoint` + `discountBonus`, 단 최대 100 | 안 됨 |
| `match.matchPoint` | 일치 점수(0~100) = `tagPoint` + `companyPoint`, 단 최대 100. 추천 목록과 달리 50점 미만이나 가진 게임에도 준다 | 안 됨 |
| `match.tagPoint`, `match.companyPoint`, `match.discountBonus` | 3절 추천과 같은 뜻 | 안 됨 |
| `match.reasons` | 추천 이유 객체. 칸은 3절과 같다(`matchedTags`, `similarOwned`, `recentOwned`, `favoriteCompany`) | 안 됨(안의 칸은 3절처럼 null일 수 있다) |

> **`match.reasons`는 배열이 아니라 객체다.** `reasons.map()`이나 `reasons.length`는 쓸 수 없다. 배열은 그 안의 `matchedTags` 하나뿐이다. 3절 추천 카드처럼 칸마다 한 줄로 보인다.

예시: `GET /games/9000110?userId=1`. 3절 추천의 첫 항목과 같은 게임이라 점수와 이유가 같다.

```json
{
  "appId": 9000110,
  "title": "Frostline Dominion",
  "type": "game",
  "releaseDate": "2025-11-19",
  "bannerUrl": null,
  "storeUrl": "https://store.steampowered.com/app/9000110/",
  "review": {"score": 92, "count": 12800},
  "verified": true,
  "tags": ["4X", "Base Building", "Resource Management", "Singleplayer", "Strategy", "Survival", "Turn-Based"],
  "developers": ["Ironleaf Studio"],
  "publishers": ["Ironleaf Studio"],
  "deal": {"regularPrice": 38000, "salePrice": 19000, "discountRate": 50, "isLowest": false, "expiresAt": "2026-11-30T07:55:17.000Z", "dealUrl": "https://example.com/deals/kr/01909551-5102-754f-b3f7-0000cc623a9b"},
  "owned": false,
  "wishlisted": false,
  "match": {
    "recPoint": 98,
    "matchPoint": 93,
    "tagPoint": 77,
    "companyPoint": 17,
    "discountBonus": 5,
    "reasons": {
      "matchedTags": ["Strategy(1위)", "Survival(2위)", "Resource Management(3위)", "4X(5위)"],
      "similarOwned": "Iron Crown: Dominion · 148시간 · 겹치는 취향 태그 3개",
      "recentOwned": "콜드 하버 생존기 · 최근 2주 6시간",
      "favoriteCompany": "Ironleaf Studio · 개발사 · 회사 선호 83%"
    }
  }
}
```

**찜 버튼 흐름 ("Steam에서 찜하기")**

1. 버튼을 누르면 `storeUrl`을 새 탭으로 연다. 예: `window.open(storeUrl, '_blank', 'noopener')`. 우리 서버는 찜을 대신 해 주지 않는다.
2. 사용자가 Steam 상점에서 찜한다(Steam 사이트에 로그인해야 한다).
3. 우리 탭으로 돌아오면 `visibilitychange`에서 2절 새로고침을 부른다.
4. `refreshed`가 true면 상세를 다시 불러서 `wishlisted`가 true로 바뀐 것을 보인다.

**화면 팁**

- 열 때 "불러오는 중"을 보인다. DB에 없는 게임이나 정보가 7일 지난 게임은 서버가 ITAD에서 받느라 1~2초 걸린다.
- `owned`가 true면 "이미 가진 게임"을 표시하고 찜, 구매 버튼을 숨긴다.
- `wishlisted`가 true면 찜 버튼 대신 "찜함"을 보인다.
- 구매 버튼은 `deal`이 있으면 `deal.dealUrl`, 없으면 `storeUrl`로 보낸다.
- 점수는 3절 카드와 같은 모양으로 보인다. 큰 숫자 `match.recPoint`, 그 아래 "일치 `match.matchPoint` + 할인 `match.discountBonus`".

**오류**

| 상태 | error | 화면이 할 일 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 게임 번호가 숫자가 아니다. 화면 코드를 고친다 |
| 400 | `BAD_USER_ID` | 0절 공통 처리 |
| 404 | `GAME_NOT_FOUND` | "게임 정보를 찾을 수 없어요" |
| 502 | `ITAD_ERROR` | "게임 정보를 불러오지 못했어요. 잠시 후 다시" |

## 7. 위시리스트 (④)

**부를 API**: `GET /users/{userId}/wishlist`. api.js `getWishlist(userId)`. 보낼 것은 없다.

**화면에 쓸 칸**

| 칸 | 뜻 | null이 될 때 |
| --- | --- | --- |
| `count` | 위시리스트 게임 수 | 안 됨 |
| `onSaleCount` | 그중 지금 할인 중인 게임 수. "위시리스트 6개 할인 중" 같은 알림에 쓴다 | 안 됨 |
| `items[].appId`, `title` | Steam 앱 번호, 이름. 누르면 ⑥ 상세 | 안 됨 |
| `items[].bannerUrl` | 배너 그림 주소 | 그림이 없음 |
| `items[].review` | 공통 `review` | 평가를 모름 |
| `items[].deal` | 공통 `deal` | 할인 중이 아님 |

순서는 서버가 정한다. 할인 중인 게임이 먼저(할인율 높은 순), 그다음 할인하지 않는 게임이 이름 순이다. 항목에 `owned`, `wishlisted` 칸은 없다.

예시: `GET /users/1/wishlist` (7개 중 맨 앞과 맨 뒤)

```json
{
  "userId": 1,
  "count": 7,
  "onSaleCount": 6,
  "items": [
    {
      "appId": 9000430,
      "title": "Moonlit Oath",
      "bannerUrl": null,
      "review": {"score": 86, "count": 2587},
      "deal": {"regularPrice": 16500, "salePrice": 3300, "discountRate": 80, "isLowest": true, "expiresAt": "2026-11-23T09:03:32.000Z", "dealUrl": "https://example.com/deals/kr/01907987-b1e7-7c9b-ae0a-0000935170bb"}
    },
    {
      "appId": 9000530,
      "title": "Tram City Builder",
      "bannerUrl": null,
      "review": {"score": 85, "count": 2795},
      "deal": null
    }
  ]
}
```

**화면 팁**: Steam에서 찜을 바꾼 것은 2절 새로고침 뒤에 반영된다. 0개면 "위시리스트에 담긴 게임이 없어요".

**오류**: `BAD_USER_ID`, `USER_NOT_FOUND`(0절 공통 처리)뿐이다.

## 8. 내 게임 (⑨)

**부를 API**: `GET /users/{userId}/library?sort=…&page=…`. api.js `getUserLibrary(userId, sort, page)`.

**보낼 것** (쿼리)

| 쿼리 | 값 | 기본 |
| --- | --- | --- |
| `sort` | 정렬 4가지, 대문자 그대로. `PLAYTIME` 많이 한 순, `RECENT` 최근에 플레이한 순(시각을 모르는 게임은 뒤에 두고 최근 2주 플레이 시간, 총 플레이 시간 순), `RECENT_PLAYTIME` 최근 2주에 많이 한 순(같으면 최근 플레이 순, 총 플레이 시간 순). 시각은 키 주인 계정만 있어서(아래 `lastPlayedAt`) 다른 사용자는 둘 다 최근 2주 플레이 시간, 총 플레이 시간 순이 된다. `MATCH` 매칭 점수 높은 순(점수가 null이면 맨 뒤) | `PLAYTIME` |
| `page` | 1 이상 정수. 20개씩. 마지막 쪽 다음은 1쪽부터 다시 | `1` |

**화면에 쓸 칸**

| 칸 | 뜻 | null이 될 때 |
| --- | --- | --- |
| `sort`, `page` | 실제로 쓴 정렬과 쪽 | 안 됨 |
| `total` | 보유 게임 전체 수 | 안 됨 |
| `count` | 이번 쪽 개수 | 안 됨 |
| `tasteTags` | 내 취향 태그 1~5위(1위부터) | null 대신 `[]`(플레이 기록이 없거나 태그 정보가 아직 없음) |
| `items[].appId`, `title` | Steam 앱 번호, 이름. 누르면 ⑥ 상세 | 안 됨 |
| `items[].bannerUrl` | 배너 그림 주소 | 그림이 없음 |
| `items[].playtimeForever` | 지금까지 플레이한 시간, **분** | 안 됨 |
| `items[].playtime2Weeks` | 최근 2주 플레이 시간, **분**. 안 했으면 0 | 안 됨 |
| `items[].lastPlayedAt` | 마지막으로 플레이한 시각. 백엔드에 넣은 Steam API 키를 발급받은 계정만 값이 있다 | 다른 사용자는 늘 null(Steam이 키 주인 계정에만 준다). 키 주인 계정도 한 번도 안 한 게임은 null. null이면 그 자리를 숨긴다 |
| `items[].matchPoint` | 매칭 점수(0~100). ⑥ 상세의 `match.matchPoint`와 같은 값 | 취향을 아직 모름, 이 게임의 점수 계산이 DB 오류. 화면에는 "-" |

예시: `GET /users/1/library?sort=MATCH` (17개 중 첫 번째)

```json
{
  "userId": 1,
  "sort": "MATCH",
  "page": 1,
  "total": 17,
  "count": 17,
  "tasteTags": ["Strategy", "Survival", "Resource Management", "Co-op", "4X"],
  "items": [
    {"appId": 9000010, "title": "Iron Crown: Dominion", "bannerUrl": null, "playtimeForever": 8880, "playtime2Weeks": 0, "lastPlayedAt": "2026-10-29T11:55:17.000Z", "matchPoint": 87}
  ]
}
```

**화면 팁**

- 정렬을 바꾸면 `page`를 1로 되돌린다. `total`이 20 이하면 "다른 게임 보기"를 숨긴다.
- `MATCH`는 부를 때마다 보유 게임 전체의 점수를 구해서 느릴 수 있다(서버가 점수를 기억해 두지 않는다). "불러오는 중"을 꼭 보인다.
- 시간은 분을 60으로 나눠 보이되, 60분 미만은 분으로 보인다.
- `tasteTags`가 `[]`면 "아직 취향을 알 수 없어요".

**오류**

| 상태 | error | 화면이 할 일 |
| --- | --- | --- |
| 400, 404 | `BAD_USER_ID`, `USER_NOT_FOUND` | 0절 공통 처리 |
| 400 | `BAD_REQUEST` | `sort`나 `page`가 틀렸다. 화면 코드를 고친다 |

## 9. 자연어 질문 (⑦)

**부를 API**: `POST /users/{userId}/ask`. api.js `askQuestion(userId, question)`.

**보낼 것** (본문): `{"question": "글자"}`. 앞뒤 공백을 뗀 1~300자. 질문의 "내 게임", "내 위시리스트"는 이 사용자의 것이다.

**화면에 쓸 칸**

| 칸 | 뜻 | null이 될 때 |
| --- | --- | --- |
| `question` | 받은 질문(앞뒤 공백을 뗀 것) | 안 됨 |
| `message` | AI가 무엇을 찾았는지 적은 한 줄 | 안 됨. AI가 비워 주면 빈 글자 `""` |
| `sql` | 실제로 실행한 SQL | 안 됨 |
| `columns` | 표 머리의 칸 이름 목록. 같은 이름이 두 번 올 수 있다 | 안 됨 |
| `rows` | 표의 줄 목록(최대 100줄). 줄마다 `columns` 순서대로 값(글자, 숫자, null)이 든 목록 | null 대신 `[]` |
| `games` | 결과 표에서 찾은 게임 카드 목록. 항목 모양은 5절 검색의 `source: "db"` 항목에 `matchPoint`가 맨 뒤에 하나 더 붙은 것이다. `owned`, `wishlisted`는 늘 true나 false | null 대신 `[]` |
| `games[].matchPoint` | 질문한 사용자의 매칭 점수(0~100). ⑥ 상세의 `match.matchPoint`, ⑨ 내 게임의 `matchPoint`와 같은 계산이라 같은 게임이면 같은 값이다. 카드마다 ⑥을 따로 불러 점수를 채우지 않아도 된다 | 취향을 아직 모름(취향 태그 0개), 이 게임의 점수 계산이 DB 오류. 화면에는 "-" |

`games`는 결과 표에 Steam 앱 번호 칸(`steam_app_id`, `app_id`, `appid` 중 하나)이 있을 때만 채워진다. 그런 칸이 없으면 제목이 있어도 `[]`다. 게임을 고르는 질문이면 `llm` 모듈이 AI에게 그 칸을 넣으라고 알려 주고, 빠진 답이 오면 한 번 더 요청한다.

예시: "내가 가장 오래 한 게임 3개"(시험용 AI, `games`는 3개 중 첫 번째). 결과에 `steam_app_id` 칸이 있어서 카드가 나왔다.

```json
{
  "question": "내가 가장 오래 한 게임 3개",
  "message": "사용자가 가장 오래 플레이한 게임 3개를 플레이시간 기준 내림차순으로 조회",
  "sql": "SELECT g.steam_app_id, g.title, ROUND(o.playtime_minutes / 60) AS hours FROM my_owned_game o JOIN game g ON g.steam_app_id = o.steam_app_id ORDER BY o.playtime_minutes DESC LIMIT 3",
  "columns": ["steam_app_id", "title", "hours"],
  "rows": [[9000010, "Iron Crown: Dominion", 148], [9000030, "Hexfall Empires", 96], [9000020, "별빛 개척지", 61]],
  "games": [
    {
      "appId": 9000010,
      "itadId": "019066af-0736-7127-b884-00009e3779b1",
      "title": "Iron Crown: Dominion",
      "type": "game",
      "bannerUrl": null,
      "review": {"score": 91, "count": 5802},
      "tags": ["4X", "Base Building", "Resource Management", "Singleplayer", "Strategy", "Turn-Based"],
      "deal": {"regularPrice": 5500, "salePrice": 1870, "discountRate": 66, "isLowest": false, "expiresAt": "2026-11-25T12:03:32.000Z", "dealUrl": "https://example.com/deals/kr/019066af-0736-7127-b884-00009e3779b1"},
      "verified": true,
      "storeUrl": "https://store.steampowered.com/app/9000010/",
      "owned": true,
      "wishlisted": false,
      "matchPoint": 87
    }
  ]
}
```

위 `matchPoint`는 V8 추천 SQL로 다시 구한 값이다(8절 내 게임의 같은 게임과 같다).

예시: "내 게임은 몇 개야?"(시험용 AI). Steam 앱 번호 칸이 없어서 `games`가 `[]`이니 표로 보인다.

```json
{
  "question": "내 게임은 몇 개야?",
  "message": "사용자의 보유 게임 수를 조회",
  "sql": "SELECT COUNT(*) AS owned_count FROM my_owned_game\nLIMIT 100",
  "columns": ["owned_count"],
  "rows": [[17]],
  "games": []
}
```

**화면 그리기**

1. 질문이 비었으면 보내지 않는다. 입력 칸에 `maxLength={300}`을 둔다.
2. 보낸 뒤 응답이 올 때까지 질문하기 버튼과 입력 칸을 막고 "답을 찾는 중…"을 보인다(1~3초).
3. `games`가 1개 이상이면 게임 카드로 그린다. 5절 검색 결과와 같은 카드 부품을 쓰고, 누르면 ⑥ 상세를 연다. `owned`면 "보유", `wishlisted`면 "찜함". 점수 자리에는 카드의 `matchPoint`를 쓰고, `null`이면 "-"를 보인다.
4. `games`가 `[]`이면 `columns`와 `rows`로 표를 그린다. `rows`도 `[]`이면 "찾은 결과가 없어요".
5. `message`와 `sql`을 결과 위에 작게 보여 주면 무엇을 찾았는지 알 수 있다.
6. 표 머리의 React `key`는 칸 이름만 쓰지 말고 순서 번호와 함께 쓴다. 예: ``key={`${i}-${col}`}``.
7. 서버는 답을 기억해 두지 않는다. 같은 질문을 다시 보내면 AI에 다시 묻는다. 그래서 2번처럼 응답이 올 때까지 다시 보내지 못하게 막는다.

**오류** (message는 모두 그대로 보여도 된다)

| 상태 | error | 화면이 할 일 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 빈 질문(보내기 전에 막는다), 300자 넘음(message를 보인다), 본문이 올바른 JSON이 아님(화면 코드를 고친다) |
| 400, 404 | `BAD_USER_ID`, `USER_NOT_FOUND` | 0절 공통 처리 |
| 422 | `UNANSWERABLE` | 답을 찾지 못했다. AI가 우리 DB로 답할 수 없다고 했으면 message가 AI가 준 까닭이고, AI가 만든 SQL이 검사나 실행을 통과하지 못했거나 3초를 넘었으면 "AI가 만든 SQL로 답을 찾지 못했어요. 질문을 조금 바꾸거나 조건을 좁혀 다시 해 보세요."다. message를 보이고 질문을 바꿔 보라고 한다 |
| 501 | `NOT_IMPLEMENTED` | 질문하기 준비 안 됨(서버에 AI 설정이 없음). "준비 중"과 message |
| 502 | `LLM_ERROR` | AI 서비스가 답하지 않았다. message를 보인다 |
| 500 | `SERVER_ERROR` | "잠시 후 다시 시도해 주세요" |

예시: 서버에 AI 설정이 없을 때(더미 서버, 501)

```json
{"error": "NOT_IMPLEMENTED", "message": "질문하기는 서버에 AI 설정이 없어서 아직 쓸 수 없어요."}
```

예시: 다른 사용자의 데이터를 물었을 때(시험용 AI, 422)

```json
{"error": "UNANSWERABLE", "message": "다른 사용자의 데이터는 조회할 수 없습니다."}
```

## 10. 곧 추가될 것

- 지금은 없다. 전에 여기 적었던 한국어 지원 여부와 성인 게임 여부는 `supportsKr`, `mature`라는 이름으로 들어왔다(0절 "한국어 상점 정보").

## 지금 화면에서 고치면 좋은 것

`frontend/src/App.jsx`를 읽고 확인한 것이다. **줄 번호는 2026-11-24(커밋 0b2f50c) 기준**이라 App.jsx를 고치면 바뀐다.

| # | 무엇 | 어디 | 고치는 법 |
| --- | --- | --- | --- |
| 1 | 추천 카드와 상세의 숫자가 다르다 | 카드 1562줄은 `recPoint`("추천 점수")와 1565줄 "일치 `tagPoint + companyPoint` + 할인 `discountBonus`". 상세 2359줄은 `match.matchPoint`("매칭 포인트")만. 예: Frostline Dominion이 카드에서 98, 상세에서 93. 또 V8 추천 SQL은 세 점수를 따로 반올림해서 `tagPoint + companyPoint`가 `matchPoint`와 1 다를 수 있다(Frostline Dominion은 77 + 17 = 94, `matchPoint`는 93) | 카드의 "일치"는 `matchPoint`를 쓴다. 상세도 큰 숫자 `match.recPoint`와 "일치 `match.matchPoint` + 할인 `match.discountBonus`"를 함께 보인다 |
| 2 | 안 쓰는 import | 6줄 `getUserInfo`. ② 내 정보를 부르는 곳이 없다 | 쓰지 않으면 지운다 |
