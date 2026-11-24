# 스팀조아 API 명세서

> 화면(프론트엔드)과 서버(백엔드)가 주고받는 약속이다. 주소마다 **보낼 것, 받는 것, 오류**만 적는다.
> 화면별로 추린 요약은 [frontend-guide.md](frontend-guide.md), 서버 안의 구현은 [backend/README.md](../backend/README.md)에 있다.
> 응답 예시는 2026-11-24에 더미 DB(`db/01_schema.sql`, `db/02_dummy_data.sql`)로 서버를 실제로 켜고 받은 값이다. 게임 이름과 숫자는 지어낸 값이다.

## 공통 약속

| 약속 | 내용 |
| --- | --- |
| 기본 주소 | `http://localhost:3000`. 모든 주소 앞에 붙는다 |
| 요청 | GET은 쿼리(`?이름=값&…`)로, POST는 본문에 JSON으로 보낸다. POST는 머리말 `Content-Type: application/json`이 꼭 있어야 한다 |
| 응답 | 늘 JSON(①-2 Steam으로 로그인만 302). 칸 이름은 camelCase(`ownedCount`, `discountRate`) |
| 로그인 | 본인 인증은 없다. ① 입장에서 받은 `userId`를 화면이 기억했다가 주소에 넣는다 |
| 오류 모양 | 상태 코드와 `{"error": "오류 코드", "message": "설명"}`. 화면은 `error`로 판단하고, `message`는 우리말 문장이라 그대로 보여도 된다. 400은 사용자 번호가 틀린 `BAD_USER_ID` 말고는 모두 `BAD_REQUEST`이고, 무엇이 틀렸는지는 `message`에 있다 |
| `null` | "값이 없음" 또는 "모름"이다. `0`, `false`, 빈 글자와 다르다. 목록 자리에는 `null` 대신 `[]`가 온다 |
| 시각 | UTC 글자 `"2026-11-30T08:27:36.000Z"`. `new Date(값)`으로 바꾸면 브라우저가 한국 시간으로 보여 준다 |
| 날짜 | 출시일만 날짜 글자 `"2025-11-19"` |
| 숫자 | 가격은 원 단위 정수(`19000`), 할인율과 평점은 0~100 정수. `userId`, `appId`(Steam 게임 번호)는 숫자 |
| `steamId` | 17자리지만 늘 글자(`"76561198000000001"`)로 주고받는다. 자바스크립트 숫자는 16자리를 넘으면 끝자리가 바뀐다 |
| 빈 쿼리 | 쓰지 않을 조건은 주소에서 뺀다. 값을 비우거나(`?sort=`) 공백만 보내면 대부분 400이다. 예외는 각 주소의 요청 표에 "빈 값은 안 보낸 것"으로 적었다 |

**검증된 게임**: Steam 긍정 비율 80% 이상이고 리뷰가 500개 이상인 게임이다. 맞춤 추천과 할인 목록은 기본으로 검증된 게임만 다룬다.

**할인 중**: 한국(KR) Steam 할인이 있고, 할인율이 0보다 크고, 끝나는 시각을 모르거나 지금보다 뒤일 때다. 모든 주소가 같은 기준을 쓴다.

### 자주 나오는 묶음

`review` (Steam 평가). 모르면 `review` 자체가 `null`이다.

| 칸 | 뜻 | 예 |
| --- | --- | --- |
| `score` | 긍정 리뷰 비율(%) | `92` |
| `count` | 리뷰 수 | `12800` |

`deal` (지금 할인). 할인 중이 아니면 `deal` 자체가 `null`이다.

| 칸 | 뜻 | 예 |
| --- | --- | --- |
| `regularPrice` | 정가(원) | `38000` |
| `salePrice` | 할인가(원) | `19000` |
| `discountRate` | 할인율(%). 늘 1 이상 | `50` |
| `isLowest` | 지금 할인가가 Steam 역대 최저가 이하면 `true`. 최저가를 모르면 `false` | `false` |
| `expiresAt` | 할인이 끝나는 시각(UTC). 모르면 `null` | `"2026-11-30T08:27:36.000Z"` |
| `dealUrl` | 할인 페이지 주소("사러 가기") | `"https://…"` |

할인은 서버가 기본 1시간마다 ITAD에서 받아 둔 것이다. 화면을 오래 열어 두면 받은 뒤에 `expiresAt`이 지날 수 있으니, 지났으면 "할인 종료"로 보인다.

**한국어 상점 정보**: 게임이 나오는 응답(③④⑤⑥⑦⑧⑨)은 항목마다 `title` 바로 뒤에 아래 세 칸을 준다. ⑥ 게임 상세에만 `description`이 더 있다. `titleKr`, `supportsKr`, `description`은 Steam 한국 상점에서, `mature`는 ITAD에서 받은 값이다. 더미 DB에는 이 칸이 비어 있어서 예시에서는 모두 `null`이다.

| 칸 | 뜻 |
| --- | --- |
| `titleKr` | 한국 Steam 상점의 이름. 모르면 `null` |
| `supportsKr` | 한글 지원. `true` 지원, `false` 미지원, `null` 모름 |
| `mature` | 성인 게임. `true` 성인, `false` 일반, `null` 모름 |
| `description` (⑥만) | 한국 상점의 짧은 소개(글자). 모르면 `null`. `&amp;` 같은 HTML 표기는 글자(`&`)로 되돌려 준다 |

**`null`은 "모름"이다.** `if (!item.supportsKr)`처럼 쓰면 모름까지 "한글 미지원"이 된다. `true`, `false`, `null`을 나눠 보이고, 대신할 값은 `||`가 아니라 `??`로 준다(예: `item.titleKr ?? item.title`).

## 주소 13개 한눈에 보기

| 번호 | 메서드 | 주소 | 하는 일 | 주요 입력 | 성공 | 오류 |
| --- | --- | --- | --- | --- | --- | --- |
| ⓪ | GET | `/health` | 서버가 켜져 있는지 확인 | 없음 | 200 | 없음 |
| ① | POST | `/enter` | 입장하기: Steam 계정 등록, 보유 게임·위시리스트 불러오기 | 본문 `steamId` | 201(새로), 200 | 400, 404, 502 |
| ①-1 | POST | `/users/{userId}/refresh` | 새로고침: Steam에서 지금 다시 불러오기 | 경로 `userId` | 200 | 400, 404, 502 |
| ①-2 | GET | `/auth/steam` | Steam 로그인 화면으로 보내기 | 없음 | 302 | 없음 |
| ①-2 | GET | `/auth/steam/return` | Steam에서 돌아온 값을 확인해 화면으로 보내기 | Steam이 붙인 쿼리 | 302 | 없음(실패도 302) |
| ② | GET | `/users/{userId}` | 내 정보 | 경로 `userId` | 200 | 400, 404 |
| ③ | GET | `/users/{userId}/recommendations` | 맞춤 추천 | `priority`, `page`, 할인 조건 | 200 | 400, 404 |
| ④ | GET | `/users/{userId}/wishlist` | 위시리스트와 지금 할인 | 경로 `userId` | 200 | 400, 404 |
| ⑤ | GET | `/deals` | 할인 게임 목록 | `sort`, `limit`, `offset`, 필터 | 200 | 400 |
| ⑥ | GET | `/games/{appId}` | 게임 상세(내 매칭 점수 포함) | 경로 `appId`, 쿼리 `userId` | 200 | 400, 404, 502 |
| ⑦ | POST | `/users/{userId}/ask` | 질문하기: 우리말 질문을 AI가 SQL로 바꿔 표로 답함 | 본문 `question` | 200 | 400, 404, 422, 501, 502 |
| ⑧ | GET | `/games?q=` | 게임 검색(DB, 없으면 ITAD) | `q`, `source`, `limit`, `offset` | 200 | 400 |
| ⑨ | GET | `/users/{userId}/library` | 내 게임과 내 취향 태그 | `sort`, `page` | 200 | 400, 404 |

어느 주소든 서버 안에서 예상하지 못한 오류가 나면 500 `SERVER_ERROR`, 없는 주소는 404 `NOT_FOUND`다.

화면의 흐름: 첫 화면에서 SteamID를 넣거나 "Steam으로 로그인"(①-2)을 누르면 ① 입장으로 `userId`를 받는다. 그 `userId`로 ③④⑦⑨와 ①-1을 부르고, 게임을 누르면 ⑥ 상세로 간다.

## ⓪ 서버 확인: `GET /health`

서버가 켜져 있는지만 알린다. DB는 보지 않는다. 브라우저에서 `http://localhost:3000/health`를 열면 `{"ok": true}`가 보인다.

## ① 입장하기: `POST /enter`

Steam 계정을 받아 우리 사용자로 등록하고, 그 사람의 보유 게임과 위시리스트를 Steam에서 불러온다. 이미 등록된 계정이면 같은 `userId`를 돌려준다.

**요청**

| 이름 | 위치 | 타입 | 필수 | 기본값 | 설명 |
| --- | --- | --- | --- | --- | --- |
| `steamId` | 본문 | 글자 | 꼭 | 없음 | 17자리 SteamID, 프로필 주소(`https://steamcommunity.com/profiles/17자리` 또는 `…/id/이름/`), 프로필 이름 중 하나 |

**응답**: 처음 등록이면 201, 이미 있던 계정이면 200. 모양은 같다. 아래는 가짜 Steam(`db/mock-api.mjs`)의 사용자로 처음 입장한 결과다.

```json
{"userId": 6, "steamId": "76561198000000101", "nickname": "Mock Commander ☕", "profileUrl": "https://steamcommunity.com/profiles/76561198000000101/", "avatarUrl": null, "isNew": true, "synced": true, "isPrivate": false, "ownedCount": 11, "wishlistCount": 4, "lastSyncedAt": "2026-11-24T12:27:39.000Z"}
```

| 칸 | 뜻 |
| --- | --- |
| `userId` | 우리 사용자 번호. 다른 주소에 넣는다 |
| `steamId` | 찾아낸 17자리 SteamID(글자) |
| `nickname` | Steam 닉네임. 아직 받지 못했으면 `null` |
| `profileUrl` | Steam 프로필 페이지 주소. 늘 있다 |
| `avatarUrl` | Steam 프로필 사진 주소(https). 사진이 없거나 쓸 수 없는 주소면 `null` |
| `isNew` | 이번에 처음 등록했으면 `true` |
| `synced` | 이번에 Steam에서 보유 게임·위시리스트를 새로 불러왔으면 `true` |
| `isPrivate` | 이번에 Steam에 물었는데 게임 정보가 비공개라 못 불러왔으면 `true`. Steam에 묻지 않았으면 `false` |
| `ownedCount`, `wishlistCount` | DB에 있는 보유 게임 수, 위시리스트 수 |
| `lastSyncedAt` | 마지막으로 불러온 시각. 한 번도 못 불러왔으면 `null` |

**오류**

| 상태 | error | 언제 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | `steamId`가 없거나, 글자가 아니거나, 공백뿐임. 본문이 올바른 JSON이 아님(머리말이 없을 때도) |
| 404 | `STEAM_ID_NOT_FOUND` | 계정을 못 찾음, 알아볼 수 없는 입력, 서버에 Steam API 키가 없어서 새 사용자를 만들 수 없음 |
| 502 | `STEAM_ERROR` | 처음 등록하는 사용자인데 Steam이 대답하지 않거나 키가 틀림 |

**화면이 알아야 하는 규칙**

- **5분 규칙**: 이미 있는 사용자는 마지막으로 불러온 지 5분이 지났을 때(또는 한 번도 못 불러왔거나 닉네임이 비었을 때)만 Steam에서 다시 불러온다. 5분 안이면 DB 값으로 입장하고 `synced: false`다. 바로 다시 불러오려면 ①-1 새로고침을 부른다.
- 이미 있는 사용자는 Steam이 잠깐 안 돼도 오류 대신 DB 값으로 200(`synced: false`)이 온다. 처음 등록할 때 Steam이 실패하면 502이니 "잠시 후 다시 입장해 주세요"를 보인다.
- 프로필이 비공개면 있던 보유 게임·위시리스트를 지우지 않고 `isPrivate: true`가 온다. 아래는 비공개 사용자로 처음 입장한 결과다. "Steam 프로필 → 개인 정보 설정에서 게임 세부 정보를 공개로 바꿔 주세요"를 보이고, 공개로 바꾼 뒤 ①-1을 부르면 바로 불러온다.

```json
{"userId": 8, "steamId": "76561198000000103", "nickname": "O'Hidden \\ Player", "profileUrl": "https://steamcommunity.com/profiles/76561198000000103/", "avatarUrl": null, "isNew": true, "synced": false, "isPrivate": true, "ownedCount": 0, "wishlistCount": 0, "lastSyncedAt": null}
```

- 서버에 Steam API 키가 없으면 DB에 이미 있는 사용자만 17자리 번호나 `/profiles/` 주소로 입장한다(불러오기 없이). 더미 DB에서는 `76561198000000001`~`76561198000000005`로 연습한다.

## ①-1 새로고침: `POST /users/{userId}/refresh`

입장한 사용자의 보유 게임과 위시리스트를 Steam에서 지금 다시 불러온다. ①의 5분 규칙 없이 바로 불러온다. 둘은 늘 함께 불러온다(찜한 게임을 사면 Steam이 위시리스트에서 빼서, 하나만 받으면 그 게임이 사라져 보이기 때문이다).

**요청**

| 이름 | 위치 | 타입 | 필수 | 기본값 | 설명 |
| --- | --- | --- | --- | --- | --- |
| `userId` | 경로 | 숫자 | 꼭 | 없음 | 입장에서 받은 사용자 번호. 본문은 없다 |

**응답** (200). 앞의 여덟 칸은 ② 내 정보와 같고, 새로고침한 뒤의 값이다.

```json
{"userId": 6, "steamId": "76561198000000101", "nickname": "Mock Commander ☕", "profileUrl": "https://steamcommunity.com/profiles/76561198000000101/", "avatarUrl": null, "ownedCount": 11, "wishlistCount": 4, "lastSyncedAt": "2026-11-24T12:27:45.000Z", "refreshed": true, "isPrivate": false}
```

같은 사용자가 10초 안에 다시 부르면:

```json
{"userId": 6, "steamId": "76561198000000101", "nickname": "Mock Commander ☕", "profileUrl": "https://steamcommunity.com/profiles/76561198000000101/", "avatarUrl": null, "ownedCount": 11, "wishlistCount": 4, "lastSyncedAt": "2026-11-24T12:27:45.000Z", "refreshed": false, "isPrivate": false, "retryAfterSeconds": 10}
```

| 칸 | 뜻 |
| --- | --- |
| `userId` ~ `lastSyncedAt` | ② 내 정보와 같다 |
| `refreshed` | 이번에 Steam에서 새로 불러왔으면 `true`. `false`인 때는 셋이다: 서버에 Steam 키가 없음, 10초 규칙에 걸림, 프로필이 비공개 |
| `isPrivate` | 이번에 Steam에 물었는데 비공개라 못 불러왔으면 `true` |
| `retryAfterSeconds` | 10초 규칙에 걸렸을 때만 있는 칸. 몇 초 뒤에 다시 부를 수 있는지(1~10) |

**오류**

| 상태 | error | 언제 |
| --- | --- | --- |
| 400 | `BAD_USER_ID` | `userId`가 숫자가 아님 |
| 404 | `USER_NOT_FOUND` | 그런 사용자가 없음 |
| 502 | `STEAM_ERROR` | Steam이 대답하지 않거나 키가 틀림. 있던 보유 게임·위시리스트는 그대로다 |

**화면이 알아야 하는 규칙**

- **10초 규칙**: 같은 사용자가 10초 안에 다시 부르면 Steam에 묻지 않고 `retryAfterSeconds`를 준다. 새로고침 버튼은 그 초만큼 막는다. ① 입장의 불러오기는 이 10초에 넣지 않아서 입장 직후에도 바로 새로고침할 수 있다.
- `refreshed`가 `true`면 위시리스트(④), 내 게임(⑨), 추천(③), 열린 상세(⑥)를 다시 불러온다. 내 정보는 이 응답에 같은 칸이 있다.
- "Steam에서 찜하기"로 Steam 상점을 새 탭으로 열었다가 돌아올 때(`visibilitychange`) 부르면 찜한 것이 바로 반영된다.

## ①-2 Steam으로 로그인: `GET /auth/steam` → `GET /auth/steam/return`

SteamID를 몰라도 Steam 사이트에서 로그인하면 서버가 17자리 SteamID를 확인해 화면으로 돌려보내고, 화면은 그 SteamID로 ① 입장을 부른다. **본인 인증이 아니다.** 토큰이나 세션을 만들지 않고 DB도 쓰지 않는다. 화면은 `fetch`가 아니라 브라우저 자체를 이 주소로 보낸다(`window.location.assign`).

**요청**: 없다. 브라우저를 `GET /auth/steam`으로 보내기만 한다. `/auth/steam/return`은 Steam이 브라우저를 보내는 주소다.

**응답**: JSON이 아니라 302이고, `Location` 머리말에 다음 주소가 있다.

- `GET /auth/steam` → Steam 로그인 화면 `https://steamcommunity.com/openid/login?openid.ns=…&openid.mode=checkid_setup&openid.return_to=http%3A%2F%2Flocalhost%3A3000%2Fauth%2Fsteam%2Freturn&…`
- `GET /auth/steam/return` → 결과에 따라 화면 주소

| 결과 | 돌아오는 주소 | 화면이 할 일 |
| --- | --- | --- |
| 성공 | `http://localhost:5173/?steamId=17자리` | 쿼리를 지우고 그 SteamID로 ① 입장 |
| 취소 | `http://localhost:5173/?steamLogin=cancel` | "Steam 로그인을 취소했어요." |
| 그 밖의 실패 | `http://localhost:5173/?steamLogin=fail` | "Steam 로그인을 확인하지 못했어요. 다시 시도하거나 SteamID를 직접 넣어 주세요." |

**오류**: 새 오류 코드는 없다. 실패도 모두 화면 주소로 302다. 서버는 돌아온 값의 모양을 보고 Steam에 서명이 진짜인지 물어서, 맞을 때만 성공으로 본다.

**화면이 알아야 하는 규칙**: 서버 주소(`BACKEND_URL`, 기본 `http://localhost:3000`)와 화면 주소(`FRONTEND_URL`, 기본 `http://localhost:5173`)는 `backend/.env`에서 바꾼다. 프론트를 다른 포트로 켜면 `FRONTEND_URL`을 바꾸고 서버를 다시 켠다.

## ② 내 정보: `GET /users/{userId}`

입장한 사용자의 요약을 DB에서 읽어 준다. Steam에서 다시 불러오지 않는다.

**요청**

| 이름 | 위치 | 타입 | 필수 | 기본값 | 설명 |
| --- | --- | --- | --- | --- | --- |
| `userId` | 경로 | 숫자 | 꼭 | 없음 | 사용자 번호 |

**응답** (200). 칸 뜻은 ① 입장의 같은 이름 칸과 같다. 더미 사용자는 사진 칸에 예전 값(프로필 페이지 주소)이 들어 있어서 `avatarUrl`이 `null`이다.

```json
{"userId": 1, "steamId": "76561198000000001", "nickname": "전략 마니아", "profileUrl": "https://steamcommunity.com/profiles/76561198000000001/", "avatarUrl": null, "ownedCount": 17, "wishlistCount": 7, "lastSyncedAt": "2026-11-24T12:15:36.000Z"}
```

**오류**

| 상태 | error | 언제 |
| --- | --- | --- |
| 400 | `BAD_USER_ID` | `userId`가 숫자가 아님 |
| 404 | `USER_NOT_FOUND` | 그런 사용자가 없음 |

**화면이 알아야 하는 규칙**: 기억해 둔 `userId`로 불렀는데 404나 `BAD_USER_ID`가 오면 기억한 값을 지우고 첫 화면으로 보낸다. DB를 새로 만들면 번호가 사라질 수 있다.

## ③ 맞춤 추천: `GET /users/{userId}/recommendations`

플레이한 게임으로 취향을 계산해서, 아직 안 가진 검증된 게임 중 잘 맞는 게임을 한 쪽에 최대 20개씩 준다. 할인 중이 아니어도 추천하고, 할인 중이면 점수를 조금 더 준다.

**요청**

| 이름 | 위치 | 타입 | 필수 | 기본값 | 설명 |
| --- | --- | --- | --- | --- | --- |
| `userId` | 경로 | 숫자 | 꼭 | 없음 | 사용자 번호 |
| `priority` | 쿼리 | 글자 | 아니요 | `MATCH` | 정렬 기준(대문자). 아래 표 |
| `page` | 쿼리 | 정수 | 아니요 | `1` | 몇째 쪽(1 이상). 마지막 쪽을 넘으면 1쪽부터 다시 센다 |
| `onSaleOnly` | 쿼리 | `true` | 아니요 | `false` | `true`면 지금 할인 중인 게임만. 그 밖의 값(빈 값 포함)은 끈 것으로 본다 |
| `minDiscount`, `maxDiscount` | 쿼리 | 0~100 숫자 | 아니요 | 없음 | 할인율(%) 범위. `onSaleOnly=true`일 때만 쓰인다 |
| `minPrice`, `maxPrice` | 쿼리 | 0 이상 숫자 | 아니요 | 없음 | 할인가(원) 범위. `onSaleOnly=true`일 때만 쓰인다 |

| priority | 순서 |
| --- | --- |
| `MATCH` | 추천 점수(`recPoint`) 높은 순 |
| `RATING` | 보정 평점(`review.adjusted`) 높은 순 |
| `DISCOUNT` | 할인율 높은 순. 할인 안 하는 게임은 맨 뒤 |
| `PRICE` | 할인가 낮은 순. 할인 안 하는 게임은 맨 뒤 |
| `ENDING` | 할인이 빨리 끝나는 순. 할인 안 하거나 끝나는 날을 모르면 맨 뒤 |

**응답** (200). 더미 DB 1번 사용자 결과 15개 중 첫 번째다.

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
      "titleKr": null,
      "supportsKr": null,
      "mature": null,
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
      "deal": {"regularPrice": 38000, "salePrice": 19000, "discountRate": 50, "isLowest": false, "expiresAt": "2026-11-30T08:27:36.000Z", "dealUrl": "https://example.com/deals/kr/01909551-5102-754f-b3f7-0000cc623a9b"},
      "wishlisted": false
    }
  ]
}
```

| 칸 | 뜻 |
| --- | --- |
| `page` | 실제로 준 쪽. 추천이 0개면 `1` |
| `total` | 매칭 점수 50점 이상이고 할인 조건에 맞는 후보의 전체 수 |
| `count` | 이번 쪽 개수. 0이면 `items`는 `[]` |
| `emptyReason` | 0개일 때 까닭. `NO_TASTE`: 플레이 기록이 없어 취향을 모름. `NO_MATCH`: 맞는 게임이 없음. 1개 이상이면 `null` |
| `appId`, `title`, `bannerUrl` | Steam 게임 번호, 이름, 배너 그림 주소(없으면 `null`) |
| `recPoint` | 추천 점수(0~100) = `matchPoint` + `discountBonus`, 단 최대 100 |
| `matchPoint` | 매칭 점수(0~100) = `tagPoint` + `companyPoint`, 단 최대 100. 따로 반올림해서 두 칸의 합과 1 다를 수 있다 |
| `tagPoint` | 내 취향 태그 전체와 이 게임의 태그가 닮은 정도(0~100) |
| `companyPoint` | 내가 많이 플레이한 회사의 게임이면 붙는 회사 보너스(0~20). 개발작이 배급작보다 크다 |
| `discountBonus` | 할인 가산점. 할인율 10%마다 1점(0~10). 할인 중이 아니면 0 |
| `reasons` | 추천 이유 **객체**. `matchedTags`(이 게임에 붙은 내 취향 태그와 순위, 목록), `similarOwned`(취향 태그가 가장 많이 겹치는 내 게임), `recentOwned`(최근 2주에 한 게임 중 겹치는 게임), `favoriteCompany`(내가 플레이한 회사, %는 가장 많이 한 회사를 100으로 본 값). 없는 칸은 `null`, `matchedTags`는 `[]` |
| `review` | 공통 `review`에 `adjusted`(리뷰가 적을수록 50 쪽으로 당긴 보정 평점, 소수 한 자리)가 붙는다 |
| `deal` | 공통 `deal` |
| `wishlisted` | 내 위시리스트에 있으면 `true`. 늘 `true`나 `false` |

**점수 계산** (DB의 `db/03_recommend.sql`, V8): 플레이 기록이 있는 내 게임마다 무게를 매기고(오래 한 게임, 최근 2주 플레이는 2배), 흔한 태그는 깎아 내 취향 태그를 구한다. 후보 게임의 태그가 내 취향과 닮은 정도가 `tagPoint`, 내가 플레이한 회사의 게임이면 `companyPoint`다. `matchPoint`가 50점 미만인 게임은 빼고, 할인 가산점을 더해 `recPoint`를 만든다. 예: Frostline Dominion은 77점 + 17점으로 매칭 93점, 50% 할인이라 5점이 붙어 추천 98점이다.

**오류**

| 상태 | error | 언제 |
| --- | --- | --- |
| 400 | `BAD_USER_ID` | `userId`가 숫자가 아님 |
| 400 | `BAD_REQUEST` | `priority`가 다섯 가지 중 하나가 아님, `page`가 1 이상의 정수가 아님, 할인율이 0~100 숫자가 아님, 가격이 0 이상의 숫자가 아님 |
| 404 | `USER_NOT_FOUND` | 그런 사용자가 없음 |

**화면이 알아야 하는 규칙**

- "다른 게임 보기"는 `page`를 1씩 올려 부른다. 마지막 쪽 다음에는 1쪽이 다시 온다. `total`이 20 이하면 버튼을 숨긴다.
- `count`가 0이면 `emptyReason`으로 안내를 고른다. `NO_TASTE`면 평가 좋은 할인 게임(`GET /deals?sort=rating&excludeOwnedBy={userId}`)을 대신 보인다. 아래는 플레이 기록이 없는 3번 사용자다.

```json
{"userId": 3, "priority": "MATCH", "page": 1, "total": 0, "count": 0, "emptyReason": "NO_TASTE", "items": []}
```

- 할인 조건 예: `?onSaleOnly=true&minDiscount=50&maxPrice=20000`이면 더미 DB에서 `total`이 15에서 9로 준다. 범위를 `onSaleOnly` 없이 보내면 무시되고, 최솟값을 최댓값보다 크게 보내면 0개(`NO_MATCH`)다.
- 추천 항목에는 `storeUrl`이 없다. 할인 중이 아니면 "Steam에서 보기"는 `https://store.steampowered.com/app/{appId}/`로 연다.

## ④ 위시리스트: `GET /users/{userId}/wishlist`

Steam 위시리스트에 담은 게임과 지금 할인을 준다. 할인 중인 게임이 위에(할인율 높은 순), 그다음 할인 안 하는 게임이 이름 순으로 온다.

**요청**

| 이름 | 위치 | 타입 | 필수 | 기본값 | 설명 |
| --- | --- | --- | --- | --- | --- |
| `userId` | 경로 | 숫자 | 꼭 | 없음 | 사용자 번호 |

**응답** (200). 7개 중 맨 앞과 맨 뒤다.

```json
{
  "userId": 1,
  "count": 7,
  "onSaleCount": 6,
  "items": [
    {"appId": 9000430, "title": "Moonlit Oath", "titleKr": null, "supportsKr": null, "mature": null, "bannerUrl": null, "review": {"score": 86, "count": 2587}, "deal": {"regularPrice": 16500, "salePrice": 3300, "discountRate": 80, "isLowest": true, "expiresAt": "2026-11-29T14:27:36.000Z", "dealUrl": "https://example.com/deals/kr/01907987-b1e7-7c9b-ae0a-0000935170bb"}},
    {"appId": 9000530, "title": "Tram City Builder", "titleKr": null, "supportsKr": null, "mature": null, "bannerUrl": null, "review": {"score": 85, "count": 2795}, "deal": null}
  ]
}
```

| 칸 | 뜻 |
| --- | --- |
| `count` | 위시리스트 게임 수 |
| `onSaleCount` | 그중 지금 할인 중인 게임 수("위시리스트 6개 할인 중") |
| `appId`, `title`, `bannerUrl`, `review`, `deal` | 위와 같다. 없으면 `null` |

**오류**: 400 `BAD_USER_ID`, 404 `USER_NOT_FOUND`.

**화면이 알아야 하는 규칙**: 위시리스트는 ① 입장이나 ①-1 새로고침 때 Steam에서 불러온 것이다. Steam에서 바뀐 것은 ①-1을 부르거나 5분이 지나 다시 입장해야 반영된다.

## ⑤ 할인 게임 목록: `GET /deals`

지금 한국 Steam에서 할인 중인 게임을 준다. 기본은 검증된 게임만, 할인율 높은 순으로 20개씩이다. 로그인 없이도 부를 수 있다. 성인 게임의 할인도 들어 있고, `hideMature=true`로 뺄 수 있다.

**요청** (모두 쿼리, 모두 안 보내도 됨)

| 이름 | 타입 | 기본값 | 설명 |
| --- | --- | --- | --- |
| `sort` | 글자 | `discount` | `discount` 할인율 높은 순, `price` 할인가 낮은 순, `ending` 마감 임박 순(끝나는 날을 모르면 맨 뒤), `rating` 평점 높은 순 |
| `limit` | 정수 | `20` | 한 번에 받을 개수, 1~100. 0이거나 숫자가 아니면 20, 100을 넘으면 100 (빈 값은 안 보낸 것) |
| `offset` | 정수 | `0` | 앞에서 건너뛸 개수. 숫자가 아니면 0 (빈 값은 안 보낸 것) |
| `q` | 글자 | 없음 | 이름(`title`)이나 한국어 이름(`titleKr`)에 이 글자가 든 게임만. 대소문자 무시, `%`·`_`도 글자 그대로. 앞뒤 공백을 뗀 1~100자 |
| `tag` | 글자 | 없음 | 이 태그가 붙은 게임만(대소문자 무시). 빈 값은 안 보낸 것 |
| `maxPrice` | 0 이상 숫자 | 없음 | 할인가가 이 값(원) 이하 |
| `minDiscount` | 0~100 숫자 | 없음 | 할인율이 이 값(%) 이상 |
| `excludeOwnedBy` | 숫자 | 없음 | 이 사용자가 가진 게임은 뺀다 |
| `userId` | 숫자 | 없음 | 항목마다 이 사용자가 가졌는지(`owned`), 찜했는지(`wishlisted`)를 붙인다 |
| `all` | `true` | `false` | `true`면 검증 기준 없이, DB에 없는 할인 상품(DLC·묶음 등)까지 전부. 그 밖의 값은 끈 것 |
| `koreanOnly` | `true` | `false` | `true`면 한글 지원 게임만(모름도 빠짐). 그 밖의 값은 끈 것 |
| `hideMature` | `true` | `false` | `true`면 성인 게임을 뺀다(모름은 남음). 그 밖의 값은 끈 것 |

**응답** (200). `/deals?limit=2`의 첫 번째 항목이다.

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
      "titleKr": null,
      "supportsKr": null,
      "mature": null,
      "type": "game",
      "bannerUrl": null,
      "review": {"score": 88, "count": 653},
      "tags": ["Action", "Card Game", "Casual", "Deckbuilding", "Difficult", "Indie", "Pixel Graphics", "Replay Value", "Roguelike", "Singleplayer"],
      "deal": {"regularPrice": 16500, "salePrice": 1650, "discountRate": 90, "isLowest": false, "expiresAt": "2026-11-27T23:27:36.000Z", "dealUrl": "https://example.com/deals/kr/0190f59e-cda8-7bc0-a056-0000b8ab03a8"},
      "owned": null,
      "wishlisted": null
    }
  ]
}
```

| 칸 | 뜻 |
| --- | --- |
| `total` | 조건에 맞는 전체 수 |
| `limit`, `offset`, `sort` | 서버가 실제로 쓴 값 |
| `appId` | Steam 게임 번호. `all=true`에서 DB에 없는 상품이면 `null` |
| `itadId` | 할인 정보를 준 사이트(ITAD)의 게임 번호. 화면에서는 안 써도 된다 |
| `title`, `bannerUrl`, 한국어 상점 정보 | DB 게임의 값, 없으면 할인 정보의 값 |
| `type` | 상품 종류(`game`, `dlc` 등). 모르면 `null` |
| `tags` | 태그 이름 목록(가나다 순). 없으면 `[]` |
| `deal` | 이 목록에서는 늘 있다 |
| `owned`, `wishlisted` | `userId`를 보냈으면 `true`나 `false`(없는 사용자면 모두 `false`), 안 보냈으면 `null` |

**오류**

| 상태 | error | 언제 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | `sort`가 네 가지 중 하나가 아님, `q`가 비었거나 100자를 넘음, `maxPrice`·`minDiscount`가 범위 밖 |
| 400 | `BAD_USER_ID` | `excludeOwnedBy`나 `userId`가 숫자가 아님 |

**화면이 알아야 하는 규칙**

- 쪽은 `limit`과 `offset`으로 나눈다. 한 쪽 20개면 1쪽 `offset=0`, 2쪽 `offset=20`이다. `offset + limit`이 `total` 이상이면 마지막 쪽이다. 순서가 같은 게임끼리는 정해진 다음 기준으로 늘 같은 순서라 쪽을 넘겨도 겹치지 않는다.
- 입장한 사용자라면 `userId`를 같이 보내 "보유", "찜함"을 단다. 가진 게임을 아예 빼려면 `excludeOwnedBy`를 쓴다. 더미 DB에서 `?q=dominion&userId=1`은 2개가 나오고 가진 Iron Crown: Dominion만 `owned: true`다.
- 예: `?tag=Strategy&maxPrice=20000&minDiscount=50&excludeOwnedBy=1&sort=price`는 더미 DB에서 `total`이 6이다.

## ⑥ 게임 상세: `GET /games/{appId}`

게임 하나의 자세한 정보(출시일, 태그, 개발사, 할인, 한국어 상점 정보와 소개)를 준다. `userId`를 보내면 그 사용자가 가졌는지, 찜했는지, 취향과 얼마나 맞는지도 준다.

**요청**

| 이름 | 위치 | 타입 | 필수 | 기본값 | 설명 |
| --- | --- | --- | --- | --- | --- |
| `appId` | 경로 | 숫자 | 꼭 | 없음 | Steam 게임 번호 |
| `userId` | 쿼리 | 숫자 | 아니요 | 없음 | 보내면 `owned`, `wishlisted`, `match`를 채운다 |

**응답** (200). `GET /games/9000110?userId=1`의 결과다.

```json
{
  "appId": 9000110,
  "title": "Frostline Dominion",
  "titleKr": null,
  "supportsKr": null,
  "mature": null,
  "type": "game",
  "releaseDate": "2025-11-19",
  "bannerUrl": null,
  "storeUrl": "https://store.steampowered.com/app/9000110/",
  "description": null,
  "review": {"score": 92, "count": 12800},
  "verified": true,
  "tags": ["4X", "Base Building", "Resource Management", "Singleplayer", "Strategy", "Survival", "Turn-Based"],
  "developers": ["Ironleaf Studio"],
  "publishers": ["Ironleaf Studio"],
  "deal": {"regularPrice": 38000, "salePrice": 19000, "discountRate": 50, "isLowest": false, "expiresAt": "2026-11-30T08:27:36.000Z", "dealUrl": "https://example.com/deals/kr/01909551-5102-754f-b3f7-0000cc623a9b"},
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

| 칸 | 뜻 |
| --- | --- |
| `type`, `releaseDate`, `bannerUrl` | 상품 종류, 출시일, 배너. 모르면 `null` |
| `storeUrl` | Steam 상점 페이지 주소. 늘 있다 |
| `description` | 한국 상점의 짧은 소개(글자). 모르면 `null` |
| `verified` | 검증된 게임이면 `true` |
| `tags`, `developers`, `publishers` | 태그, 개발사, 배급사 이름 목록. 없으면 `[]` |
| `owned`, `wishlisted` | 가졌는지, 찜했는지. `userId`를 안 보냈으면 `null` |
| `match` | 이 사용자에게 이 게임의 점수와 이유. ③ 추천 항목과 같은 이름, 같은 계산이다(50점 미만이나 가진 게임에도 준다). `userId`를 안 보냈거나, 없는 사용자이거나, 취향을 아직 모르거나, 이 게임의 점수 계산이 DB 오류면 `null` |

**오류**

| 상태 | error | 언제 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | `appId`가 숫자가 아님 |
| 400 | `BAD_USER_ID` | `userId`가 숫자가 아님 |
| 404 | `GAME_NOT_FOUND` | DB에도 ITAD에도 없는 게임(서버에 ITAD 키가 없으면 DB에 없는 게임) |
| 502 | `ITAD_ERROR` | DB에 없는 게임을 ITAD에서 받다가 ITAD가 대답하지 않음 |

**화면이 알아야 하는 규칙**

- DB에 없는 게임이거나 정보를 받은 지 7일이 지난 게임은 서버가 ITAD와 Steam 한국 상점에서 받아 넣느라 1~2초 걸린다. "불러오는 중"을 보인다. 다시 받기에 실패하면 있던 정보로 답한다.
- `owned`가 `true`면 "이미 가진 게임"을 보이고 사러 가기 버튼을 숨긴다. 할인 중이면 `deal.dealUrl`, 아니면 `storeUrl`로 보낸다.
- 점수는 ③ 추천 카드와 같은 모양(큰 숫자 `match.recPoint`, 그 아래 "일치 `match.matchPoint` + 할인 `match.discountBonus`")으로 보이면 숫자가 달라 보이지 않는다.
- `description`은 글자로 넣는다(React `{description}`). `dangerouslySetInnerHTML`은 쓰지 않는다.

## ⑦ 질문하기: `POST /users/{userId}/ask`

우리말 질문을 AI가 SQL로 바꾸고, 서버가 읽기 전용 DB 계정(`nl2sql`)으로 실행해 표로 돌려준다. 결과에서 게임을 찾을 수 있으면 게임 카드(`games`)도 준다. 답할 수 있는 것은 우리 DB에 있는 것(게임, 태그, 회사, 한국 할인, 이 사용자의 보유 게임과 위시리스트)뿐이다. 다른 사용자의 데이터는 볼 수 없고, DB를 바꾸는 질문은 실행하지 않는다.

**요청**

| 이름 | 위치 | 타입 | 필수 | 기본값 | 설명 |
| --- | --- | --- | --- | --- | --- |
| `userId` | 경로 | 숫자 | 꼭 | 없음 | 사용자 번호. 질문의 "내 게임", "내 위시리스트"는 이 사용자의 것이다 |
| `question` | 본문 | 글자 | 꼭 | 없음 | 질문. 앞뒤 공백을 뗀 1~300자 |

**응답** (200). 더미 DB에서 1번 사용자가 "내가 가장 오래 한 게임 5개"를 물었을 때다. AI가 필요해서 이 예시만 이번에 다시 받지 못했고, 앞서 받은 실제 응답을 쓴다(`matchPoint`는 V8 추천 SQL 값). `message`와 `sql`은 AI가 만들어서 같은 질문도 조금씩 다를 수 있다. `games`는 5개 중 첫 번째만 적었다.

```json
{
  "question": "내가 가장 오래 한 게임 5개",
  "message": "사용자가 가장 오래 플레이한 게임 5개를 플레이시간 기준 내림차순으로 조회",
  "sql": "SELECT g.steam_app_id, g.title, ROUND(o.playtime_minutes / 60) AS hours FROM my_owned_game o JOIN game g ON g.steam_app_id = o.steam_app_id ORDER BY o.playtime_minutes DESC LIMIT 5",
  "columns": ["steam_app_id", "title", "hours"],
  "rows": [
    [9000010, "Iron Crown: Dominion", 148],
    [9000030, "Hexfall Empires", 96],
    [9000020, "별빛 개척지", 61],
    [9000050, "Deepcore Colony", 41],
    [9000040, "강철 평원 1914", 30]
  ],
  "games": [
    {
      "appId": 9000010,
      "itadId": "019066af-0736-7127-b884-00009e3779b1",
      "title": "Iron Crown: Dominion",
      "titleKr": null,
      "supportsKr": null,
      "mature": null,
      "type": "game",
      "bannerUrl": null,
      "review": {"score": 91, "count": 5802},
      "tags": ["4X", "Base Building", "Resource Management", "Singleplayer", "Strategy", "Turn-Based"],
      "deal": {"regularPrice": 5500, "salePrice": 1870, "discountRate": 66, "isLowest": false, "expiresAt": "2026-11-25T05:26:44.000Z", "dealUrl": "https://example.com/deals/kr/019066af-0736-7127-b884-00009e3779b1"},
      "verified": true,
      "storeUrl": "https://store.steampowered.com/app/9000010/",
      "owned": true,
      "wishlisted": false,
      "matchPoint": 87
    }
  ]
}
```

| 칸 | 뜻 |
| --- | --- |
| `question` | 받은 질문(앞뒤 공백을 뗀 것) |
| `message` | AI가 무엇을 찾았는지 적은 한 줄 |
| `sql` | 실제로 실행한 SQL. `LIMIT`이 없었으면 `LIMIT 100`이 붙어 있다 |
| `columns` | 표의 칸 이름 목록. 같은 이름이 두 번 올 수 있다 |
| `rows` | 표의 줄 목록(최대 100줄). 줄마다 `columns` 순서대로 값(글자, 숫자, `null`)이 든 목록. 날짜와 시각은 DB에 적힌 그대로 글자다. 없으면 `[]` |
| `games` | 결과 표에서 찾은 게임 카드. 모양은 ⑧ 게임 검색의 DB 결과 항목에 `matchPoint`가 하나 더 붙은 것이다. `owned`, `wishlisted`는 늘 `true`나 `false`. 같은 게임은 한 번만, 처음 나온 순서대로. 없으면 `[]` |
| `games[].matchPoint` | 질문한 사용자의 매칭 점수(0~100). ⑥ `match.matchPoint`, ⑨ `matchPoint`와 같은 값이다. 취향을 모르거나 그 게임의 점수 계산이 DB 오류면 `null` |

`games`는 결과 표에 Steam 게임 번호 칸(`steam_app_id`, `app_id`, `appid` 중 하나, 대소문자 무시)이 있을 때만 채워진다. 제목으로는 찾지 않는다(같은 제목의 게임이 여럿일 수 있어서). 개수나 합계를 묻는 질문은 `games`가 `[]`이고 표로 보인다.

**오류** (message는 모두 화면에 그대로 보여도 된다)

| 상태 | error | 언제 | message |
| --- | --- | --- | --- |
| 400 | `BAD_USER_ID` | `userId`가 숫자가 아님 | 사용자 번호(userId)는 숫자여야 합니다. |
| 400 | `BAD_REQUEST` | `question`이 없거나, 글자가 아니거나, 공백뿐임 | question에 질문을 글자로 넣어 주세요. |
| 400 | `BAD_REQUEST` | 질문이 300자를 넘음 | 질문은 300자까지 쓸 수 있어요. |
| 400 | `BAD_REQUEST` | 본문이 올바른 JSON이 아님 | 요청 본문이 올바른 JSON이 아닙니다. |
| 404 | `USER_NOT_FOUND` | 그런 사용자가 없음 | 그런 사용자가 없습니다. /enter로 먼저 입장하세요. |
| 422 | `UNANSWERABLE` | AI가 우리 DB로는 답할 수 없다고 함(다른 사용자의 데이터, DB를 바꾸는 질문, DB에 없는 정보) | AI가 준 까닭. 예: "다른 사용자의 데이터는 조회할 수 없습니다." |
| 422 | `UNANSWERABLE` | AI가 만든 SQL이 두 번 시도해도 검사나 실행을 통과하지 못함(3초를 넘은 때도) | AI가 만든 SQL로 답을 찾지 못했어요. 질문을 조금 바꾸거나 조건을 좁혀 다시 해 보세요. |
| 501 | `NOT_IMPLEMENTED` | 질문하기 준비 안 됨: 서버에 AI 설정이 없거나 잘못됨 | 질문하기는 서버에 AI 설정이 없어서 아직 쓸 수 없어요. (부품이 설치되지 않았을 때: 질문하기는 서버에 필요한 부품이 설치되지 않아서 아직 쓸 수 없어요.) |
| 502 | `LLM_ERROR` | AI 서비스가 대답하지 않거나 오류를 줌(무료 한도를 넘었을 때도) | 질문을 SQL로 바꾸는 AI가 제대로 답하지 않았어요. 잠시 후 다시 시도해 주세요. |
| 500 | `SERVER_ERROR` | 서버 안의 오류(읽기 전용 계정 설정이 덜 됐을 때도) | 서버에서 오류가 났습니다. 잠시 후 다시 시도해 주세요. |

**화면이 알아야 하는 규칙**

- 답하는 데 1~3초쯤 걸린다. "답을 찾는 중"을 보이고 보내기 버튼을 막는다. 서버는 답을 기억하지 않아서, 같은 질문을 다시 보내면 AI에 다시 묻는다.
- `games`가 있으면 ⑧ 검색 결과와 같은 카드로 그리고(점수 자리는 `matchPoint`, `null`이면 "-"), 없으면 `columns`와 `rows`로 표를 그린다. `rows`도 `[]`이면 "찾은 결과가 없어요".
- `message`와 `sql`을 표 위에 보이면 무엇을 찾았는지 알 수 있다.
- 같은 칸 이름이 두 번 올 수 있어서, 표 머리의 React `key`는 순서 번호와 함께 쓴다(``key={`${i}-${col}`}``).

## ⑧ 게임 검색: `GET /games?q=검색어`

게임 이름으로 찾는다. ⑤의 `q`는 할인 중인 게임 안에서만 찾지만, 이 주소는 할인 여부와 상관없이 찾는다. 먼저 우리 DB에서 찾고(`source: "db"`), 하나도 없거나 `source=itad`("더 찾기")면 ITAD에서 찾는다(`source: "itad"`). 검색은 DB에 아무것도 저장하지 않는다.

**요청** (모두 쿼리)

| 이름 | 타입 | 필수 | 기본값 | 설명 |
| --- | --- | --- | --- | --- |
| `q` | 글자 | 꼭 | 없음 | 찾을 이름. `title`과 `titleKr` 둘 다에서 찾는다. ⑤의 `q`와 같은 규칙(1~100자) |
| `limit`, `offset` | 정수 | 아니요 | `20`, `0` | ⑤와 같은 규칙 |
| `all` | `true` | 아니요 | `false` | `true`면 DLC 등까지 DB 게임 전체. 기본은 종류가 `game`이거나 모르는 게임 전체(리뷰 기준은 보지 않음) |
| `source` | `itad` | 아니요 | 없음 | `itad`면 DB를 건너뛰고 바로 ITAD에서 찾는다. `itad`(소문자)만 받는다 |
| `userId` | 숫자 | 아니요 | 없음 | 항목마다 `owned`, `wishlisted`를 붙인다 |
| `koreanOnly` | `true` | 아니요 | `false` | DB 결과에만 쓴다. ITAD 결과에는 한글 지원 정보가 없어서 거르지 않는다 |
| `hideMature` | `true` | 아니요 | `false` | DB 결과와 ITAD 결과 둘 다에 쓴다 |

**응답** (200). 모양은 `{total, source, items}`이고 `source`에 따라 항목이 다르다.

DB에서 찾았을 때. `/games?q=gambit&userId=1`의 결과다. Rune Gambit은 리뷰가 312개라 `verified: false`지만 검색에는 나온다.

```json
{
  "total": 2,
  "source": "db",
  "items": [
    {"appId": 9000340, "itadId": "019085ad-d7b1-7b53-b225-0000035e2982", "title": "Gambit Spire", "titleKr": null, "supportsKr": null, "mature": null, "type": "game", "bannerUrl": null, "review": {"score": 85, "count": 3897}, "tags": ["Deckbuilding", "Fantasy", "Indie", "Replay Value", "Roguelike", "Turn-Based Tactics"], "deal": {"regularPrice": 27000, "salePrice": 21600, "discountRate": 20, "isLowest": false, "expiresAt": null, "dealUrl": "https://example.com/deals/kr/019085ad-d7b1-7b53-b225-0000035e2982"}, "verified": true, "storeUrl": "https://store.steampowered.com/app/9000340/", "owned": false, "wishlisted": false},
    {"appId": 9000370, "itadId": "0190fe5f-f6a2-743e-811e-0000de049695", "title": "Rune Gambit", "titleKr": null, "supportsKr": null, "mature": null, "type": "game", "bannerUrl": null, "review": {"score": 91, "count": 312}, "tags": ["Action", "Card Game", "Indie", "Replay Value", "Roguelike", "Turn-Based Tactics"], "deal": {"regularPrice": 43000, "salePrice": 25800, "discountRate": 40, "isLowest": false, "expiresAt": "2026-11-27T12:27:36.000Z", "dealUrl": "https://example.com/deals/kr/0190fe5f-f6a2-743e-811e-0000de049695"}, "verified": false, "storeUrl": "https://store.steampowered.com/app/9000370/", "owned": false, "wishlisted": false}
  ]
}
```

ITAD에서 찾았을 때. 진짜 ITAD가 있어야 해서 이 예시만 앞서 받은 실제 응답(`/games?q=portal&source=itad&userId=1&limit=2`)을 쓴다. Portal은 이미 DB에 있어서 `inDb: true`다.

```json
{
  "total": 5,
  "source": "itad",
  "items": [
    {"appId": 620, "title": "Portal 2", "titleKr": null, "supportsKr": null, "mature": false, "bannerUrl": "https://assets.isthereanydeal.com/018d937f-21e1-728e-86d7-9acb3c59f2bb/banner400.jpg", "inDb": false, "storeUrl": "https://store.steampowered.com/app/620/", "owned": false, "wishlisted": false},
    {"appId": 400, "title": "Portal", "titleKr": null, "supportsKr": null, "mature": false, "bannerUrl": "https://assets.isthereanydeal.com/018d937f-1749-73f8-bf5a-8e0aa3cdd9ff/banner400.jpg", "inDb": true, "storeUrl": "https://store.steampowered.com/app/400/", "owned": false, "wishlisted": false}
  ]
}
```

| 칸 | 뜻 |
| --- | --- |
| `total` | 찾은 전체 수. ITAD에서 찾았으면 최대 20 |
| `source` | `"db"`: 우리 DB에서 찾음. `"itad"`: DB에 없었거나 `source=itad`라서 ITAD에서 찾음 |
| `items` (db) | ⑤ 할인 목록 항목과 같은 칸에 `verified`, `storeUrl`, `owned`, `wishlisted`. 할인 중이 아니면 `deal`이 `null` |
| `items` (itad) | `appId`, `title`, `titleKr`·`supportsKr`(늘 `null`), `mature`(ITAD가 준 값, 모르면 `null`), `bannerUrl`, `inDb`(DB에 이미 있으면 `true`), `storeUrl`, `owned`, `wishlisted`. 가격·태그·평가는 없다(상세를 열면 나온다) |
| `owned`, `wishlisted` | ⑤와 같은 규칙. `userId`를 안 보냈으면 `null` |

**오류**

| 상태 | error | 언제 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | `q`가 없거나 비었거나 100자를 넘음, `source`가 `itad`가 아님 |
| 400 | `BAD_USER_ID` | `userId`가 숫자가 아님 |

**화면이 알아야 하는 규칙**

- 서버에 ITAD 키가 없거나 ITAD가 실패하면 오류 대신 빈 결과(`{"total": 0, "source": "db", "items": []}`)가 온다. "찾는 게임이 없어요"를 보인다.
- "더 찾기": `source`가 `"db"`인 결과 아래에 버튼을 두고, 누르면 같은 `q`에 `source=itad`를 붙여 부른다. 이미 화면에 있는 `appId`는 빼고 이어 붙인다.
- `koreanOnly=true`인데 `source`가 `"itad"`이면 한글 지원으로 거르지 않은 결과다.
- `verified`가 `false`면 "평가 적음"을 보인다. 이런 게임은 맞춤 추천에 나오지 않는다.
- ITAD 결과를 눌러 ⑥ 상세를 열면 그 게임이 DB에 들어가서, 다음 검색부터는 `source: "db"`로 나온다.

## ⑨ 내 게임: `GET /users/{userId}/library`

보유 게임을 플레이 기록, 매칭 점수와 함께 한 쪽에 20개씩 준다. 내 취향 태그 1~5위(`tasteTags`)도 준다. DB에 있는 것만 읽는다.

**요청**

| 이름 | 위치 | 타입 | 필수 | 기본값 | 설명 |
| --- | --- | --- | --- | --- | --- |
| `userId` | 경로 | 숫자 | 꼭 | 없음 | 사용자 번호 |
| `sort` | 쿼리 | 글자 | 아니요 | `PLAYTIME` | 정렬(대문자). 아래 표 |
| `page` | 쿼리 | 정수 | 아니요 | `1` | 몇째 쪽(1 이상). 마지막 쪽을 넘으면 1쪽부터 다시 센다 |

| sort | 순서 |
| --- | --- |
| `PLAYTIME` | 지금까지 플레이한 시간이 많은 순 |
| `RECENT` | 마지막으로 플레이한 시각이 최근인 순(시각을 모르면 뒤), 그다음 최근 2주, 총 플레이 시간 순 |
| `RECENT_PLAYTIME` | 최근 2주 플레이 시간이 많은 순, 그다음 최근 플레이 시각, 총 플레이 시간 순 |
| `MATCH` | 매칭 점수 높은 순(점수가 없으면 맨 뒤), 같으면 많이 한 순 |

어느 정렬이든 마지막 기준은 Steam 게임 번호 순이라, 같은 요청에는 늘 같은 순서가 나온다.

**응답** (200). 더미 DB 1번 사용자의 결과 17개 중 첫 번째다.

```json
{
  "userId": 1,
  "sort": "PLAYTIME",
  "page": 1,
  "total": 17,
  "count": 17,
  "tasteTags": ["Strategy", "Survival", "Resource Management", "Co-op", "4X"],
  "items": [
    {"appId": 9000010, "title": "Iron Crown: Dominion", "titleKr": null, "supportsKr": null, "mature": null, "bannerUrl": null, "playtimeForever": 8880, "playtime2Weeks": 0, "lastPlayedAt": "2026-10-29T12:27:36.000Z", "matchPoint": 87}
  ]
}
```

| 칸 | 뜻 |
| --- | --- |
| `sort`, `page` | 실제로 쓴 정렬과 쪽. 게임이 없으면 `page`는 `1` |
| `total`, `count` | 보유 게임 전체 수, 이번 쪽 수 |
| `tasteTags` | 내 취향 태그 1~5위(1위부터). ③ `reasons.matchedTags`의 "N위"와 같은 순위다. 플레이 기록이 없거나 태그 정보가 아직 없으면 `[]` |
| `playtimeForever` | 지금까지 플레이한 시간(**분**) |
| `playtime2Weeks` | 최근 2주 플레이 시간(**분**). Steam에서 마지막으로 불러온 때의 값이다 |
| `lastPlayedAt` | 마지막으로 플레이한 시각. Steam은 이 값을 서버의 Steam API 키 주인 계정에만 줘서, 다른 사용자는 늘 `null`이다 |
| `matchPoint` | 매칭 점수(0~100). ⑥ `match.matchPoint`와 같은 값. 취향을 모르거나 그 게임의 점수 계산이 DB 오류면 `null` |

**오류**

| 상태 | error | 언제 |
| --- | --- | --- |
| 400 | `BAD_USER_ID` | `userId`가 숫자가 아님 |
| 400 | `BAD_REQUEST` | `sort`가 네 가지 중 하나가 아님(소문자, 빈 값 포함), `page`가 1 이상의 정수가 아님 |
| 404 | `USER_NOT_FOUND` | 그런 사용자가 없음 |

**화면이 알아야 하는 규칙**

- `MATCH`는 부를 때마다 보유 게임 전체의 점수를 구해서 느릴 수 있다(보유 게임 119개에 약 0.5초). "불러오는 중"을 보인다.
- 맞춤 추천 화면의 "요즘 하는 게임"은 `sort=RECENT_PLAYTIME`의 1쪽에서 `playtime2Weeks > 0`인 게임만 보인다. 더미 DB에서는 콜드 하버 생존기(360분), Driftwood Isles(180분)가 앞에 온다.
- `matchPoint`가 `null`이면 "-", `tasteTags`가 `[]`이면 "아직 취향을 알 수 없어요", `lastPlayedAt`이 `null`이면 그 자리를 숨긴다. 시간은 분을 60으로 나눠 보이되 60분 미만은 분으로 보인다.

## 오류 코드 전체

오류 코드는 아래 12개가 전부다. 화면은 상태 코드보다 `error`를 보고 판단한다.

| 상태 | error | 뜻 | 나오는 곳 | 화면에서 할 일 |
| --- | --- | --- | --- | --- |
| 400 | `BAD_REQUEST` | 요청이 잘못됨(값의 모양, 빠진 값, 올바르지 않은 JSON). 무엇이 틀렸는지는 `message`에 있다 | ①③⑤⑥⑦⑧⑨ | 사용자가 넣은 값(SteamID, 검색어, 질문)이면 `message`를 보이고, 그 밖에는 화면 코드를 고친다 |
| 400 | `BAD_USER_ID` | 사용자 번호가 숫자가 아님 | ①-1 ②③④⑤⑥⑦⑧⑨ | 기억한 번호를 지우고 첫 화면으로 |
| 404 | `NOT_FOUND` | 그런 주소가 없음 | 모두 | 주소를 고친다 |
| 404 | `USER_NOT_FOUND` | 그런 사용자가 없음 | ①-1 ②③④⑦⑨ | 기억한 번호를 지우고 첫 화면으로 |
| 404 | `STEAM_ID_NOT_FOUND` | Steam 계정을 못 찾음(서버에 Steam 키가 없어 새 사용자를 만들 수 없을 때도) | ① | "Steam 계정을 찾지 못했어요" |
| 404 | `GAME_NOT_FOUND` | 그런 게임이 없음 | ⑥ | "게임 정보를 찾을 수 없어요" |
| 422 | `UNANSWERABLE` | 질문에 답할 수 없음 | ⑦ | `message`를 보이고 질문을 바꿔 보라고 한다 |
| 500 | `SERVER_ERROR` | 서버 안에서 오류가 남 | 모두 | "잠시 후 다시 시도해 주세요". 백엔드에 알린다 |
| 501 | `NOT_IMPLEMENTED` | 질문하기 준비 안 됨(서버에 AI 설정이 없음) | ⑦ | "준비 중"과 `message` |
| 502 | `STEAM_ERROR` | Steam이 대답하지 않거나 키가 틀림(①은 처음 등록할 때만) | ① ①-1 | "Steam 연결에 실패했어요. 잠시 후 다시" |
| 502 | `ITAD_ERROR` | DB에 없는 게임을 ITAD에서 받다가 실패 | ⑥ | "게임 정보를 불러오지 못했어요. 잠시 후 다시" |
| 502 | `LLM_ERROR` | 질문을 SQL로 바꾸는 AI가 대답하지 않음 | ⑦ | `message`를 보인다 |

서버가 꺼져 있으면 응답 자체가 오지 않는다. 이때는 "서버에 연결할 수 없어요"를 보인다.
