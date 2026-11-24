# 스팀조아 API 명세서

> 이 파일이 API 명세서의 원본이다. 코드를 바꾸면 이 파일도 같이 고친다.
> 화면별로 부를 API와 쓸 칸만 추린 프론트용 요약은 [frontend-guide.md](frontend-guide.md)에 있다.

2026-11-03 · 김영진

## 이 문서는 무엇인가

이 문서는 화면(프론트엔드)과 서버(백엔드)가 주고받을 데이터를 정한 약속이다. 프론트는 이 문서대로 서버를 부르고, 백엔드는 이 문서대로 대답하게 만든다. 둘 다 이 문서에 맞추면 서로의 코드를 몰라도 화면이 돌아간다.

- **API**: 화면이 서버에게 "이 데이터 주세요"라고 부탁하는 창구. 창구마다 주소가 있다. 예를 들어 할인 목록 창구의 주소는 `/deals`다.
- **명세서**: 창구마다 어디로, 무엇을 보내면, 무엇이 돌아오는지 적은 문서. 이 문서가 그것이다.
- **프론트가 쓰는 법**: 서버가 아직 없어도 이 문서의 응답 예시를 가짜 데이터로 써서 화면부터 만든다.
- **백엔드가 쓰는 법**: 응답 예시와 똑같은 모양이 나오게 서버를 만든다.
- **응답 예시**: 더미 DB로 시험 서버를 실제로 돌려서 받은 값이다. 게임 이름과 숫자는 가짜라서 실제 데이터에서는 달라진다.

**읽는 순서**: 낱말 → 공통 약속 → 한눈에 보기 → 필요한 API. API 절은 모두 같은 순서로 쓴다. 하는 일 → 보낼 것 → 받는 것 → 안 될 때 → 직접 해보기.

**약속을 바꿀 때**: 코드보다 이 문서를 먼저 고치고 팀에 알린다. 문서와 코드가 다르면 문서를 기준으로 코드를 고친다.

## 꼭 알아야 할 낱말

아래 표의 낱말 8개만 알면 이 문서를 끝까지 읽을 수 있다.

| 낱말 | 뜻 | 이 문서에서의 예 |
| --- | --- | --- |
| 서버 주소 | 서버가 있는 곳. 모든 API 주소 앞에 붙는다 | `http://localhost:3000` (개발 중에는 내 컴퓨터) |
| GET | "가져오기". 데이터를 읽기만 한다. 브라우저 주소창에 넣어도 된다 | `GET /deals` |
| POST | "보내서 처리하기". 보낼 내용을 요청 본문에 JSON으로 담는다 | `POST /enter` |
| 경로 변수 | 주소 안의 빈칸. `{ }` 자리에 실제 값을 넣는다 | `/users/{userId}` → `/users/1` |
| 쿼리 | 주소 끝 `?` 뒤에 붙이는 조건. `이름=값`을 `&`로 잇는다 | `/deals?sort=price&limit=10` |
| JSON | 주고받는 데이터의 모양. `{ }`는 묶음, `[ ]`는 목록 | `{"userId": 1, "tags": ["4X", "Strategy"]}` |
| 상태 코드 | 응답에 붙는 세 자리 숫자. 성공했는지 알려준다 | 200 성공, 201 새로 만듦, 400 요청이 잘못됨, 404 없음, 500 서버 고장 |
| null | "값이 없음". 0이나 빈 글자("")와 다르다 | 할인을 안 하면 `"deal": null` |

낱말을 한데 모으면 이렇게 된다. 화면이 `GET http://localhost:3000/users/1`을 보내면 "1번 사용자 정보를 주세요"라는 뜻이다. 서버는 상태 코드 200과 함께 아래 JSON을 돌려준다.

```json
{"userId": 1, "steamId": "76561198000000001", "nickname": "전략 마니아", "profileUrl": "https://steamcommunity.com/profiles/76561198000000001/", "avatarUrl": null, "ownedCount": 17, "wishlistCount": 7, "lastSyncedAt": "2026-11-02T05:54:34.000Z"}
```

## 모든 API에 공통인 약속

아래 약속은 모든 API에 똑같이 적용되고, API 절마다 다시 적지 않는다.

| 약속 | 내용 |
| --- | --- |
| 서버 주소 | 개발 중에는 `http://localhost:3000`. 프론트는 이 주소를 설정 한 곳에만 적고 가져다 쓴다 |
| 다른 주소에서 부르기 | 프론트 개발 서버(예: `http://localhost:5173`)에서 불러도 막히지 않게 서버가 CORS를 허용한다 |
| 응답 모양 | 항상 JSON. 칸 이름은 소문자로 시작해 단어마다 대문자(camelCase): `ownedCount`, `discountRate`. ①-2 Steam으로 로그인만 JSON이 아니라 302(브라우저를 다른 주소로 보냄)로 답한다 |
| 로그인 | 본인 인증은 없다. ①-2는 SteamID를 찾아 주는 편의 기능이고, 받은 SteamID로 ①을 부른다. 입장(`POST /enter`)에서 받은 `userId`를 화면이 기억했다가 다음 주소에 넣는다 |
| `steamId` | 17자리 숫자지만 항상 글자(`"76561198000000001"`)로 주고받는다. 자바스크립트 숫자는 16자리를 넘으면 끝자리가 바뀐다 |
| `userId`, `appId` | 숫자. `userId`는 우리 DB의 사용자 번호, `appId`는 Steam 게임 번호 |
| 시각 | 세계 표준시(UTC) 글자: `"2026-11-08T02:06:34.000Z"`. 끝의 Z가 UTC 표시다. `new Date(값)`에 넣으면 브라우저가 한국 시간으로 바꿔 보여준다 |
| 날짜 | 출시일만 날짜 글자: `"2025-11-19"` |
| 가격 | 원 단위 정수. `19000`은 19,000원. 쉼표와 ₩ 표시는 화면이 붙인다 |
| 할인율·평점 | 0~100 정수. 할인율 `50`은 50%, 평점 `92`는 Steam 긍정 리뷰 92%. 추천의 보정 평점(adjusted)만 소수 한 자리 |
| 이름·태그·회사 | DB에 있는 그대로 보낸다. 실제 데이터는 대부분 영어(`Strategy`)이고 번역하지 않는다. 한국 Steam 상점의 이름은 `title`과 따로 `titleKr`로 준다(아래 "한국어 상점 정보") |
| 값이 없을 때 | 값 하나는 `null`, 목록은 빈 목록 `[]`. 목록 자리에는 null을 쓰지 않는다 |
| 오류 | 상태 코드와 `{"error": 코드, "message": 설명}`. 화면은 `error` 코드로 판단하고, `message`는 사람에게 그대로 보여줘도 된다 |

**검증된 게임**: Steam 긍정 비율 80% 이상이고 리뷰가 500개 이상인 게임이다. 추천과 할인 목록은 기본으로 검증된 게임만 보여준다. 할인은 한국(KR) Steam 할인만 다룬다.

**쓰지 않는 조건**: 쿼리에 넣지 않을 조건은 주소에서 아예 뺀다. 값을 비워(`?sort=`) 보내거나 공백만(`?sort=%20`) 보내면, 대부분의 쿼리는 잘못된 값으로 보고 400이 온다. 몇 개만 안 보낸 것으로 본다. 모든 API의 쿼리에 빈 값과 공백을 실제로 보내 본 결과다.

| 빈 값이나 공백을 보내면 | 쿼리 |
| --- | --- |
| 400 (그 쿼리의 오류 코드) | ③ `priority`, `page`, `onSaleOnly`, `minDiscount`, `maxDiscount`, `minPrice`, `maxPrice` · ⑤ `sort`, `q`, `maxPrice`, `minDiscount`, `excludeOwnedBy`, `userId` · ⑥ `userId` · ⑧ `q`, `userId`, `source` · ⑨ `sort`, `page` |
| 안 보낸 것으로 봄 | ⑤ `limit`, `offset`, `all`, `tag`, `koreanOnly`, `hideMature` · ⑧ `limit`, `offset`, `all`, `koreanOnly`, `hideMature` |

`limit`과 `offset`은 숫자가 아닌 값도 기본값으로 바꾸고(⑤, ⑧ 절 참고), `all`, `koreanOnly`, `hideMature`는 `true`가 아니면 모두 `false`로 본다(`TRUE`, `1`도 `false`).

### 자주 나오는 묶음 2가지

여러 API가 같은 모양의 묶음을 쓴다. 여기서 한 번만 설명한다.

**`review`****: Steam 평가.** 평가 정보를 아직 못 받은 게임이면 `review` 자체가 `null`이다.

| 칸 | 뜻 | 예 |
| --- | --- | --- |
| `score` | 긍정 리뷰 비율 (%) | `92` |
| `count` | 리뷰 수 (개) | `12800` |

**`deal`****: 지금 할인 정보.** 할인 중이 아니면 `deal` 자체가 `null`이다. 화면은 `deal`이 있을 때만 할인 표시를 한다.

**할인 중**: 모든 API가 같은 기준을 쓴다. `discounted_game`에 그 게임의 한국(KR) 줄이 있고, 할인율이 0보다 크고, 종료 시각을 모르거나(`NULL`) 종료 시각이 지금보다 뒤일 때만 할인 중이다. 할인율 0%인 할인과 이미 끝난 할인은 할인 중이 아니어서 `deal`이 `null`이고, 할인 목록에도 나오지 않는다.

| 칸 | 뜻 | 예 |
| --- | --- | --- |
| `regularPrice` | 정가 (원) | `38000` |
| `salePrice` | 할인가 (원) | `19000` |
| `discountRate` | 할인율 (%). 늘 1 이상 | `50` |
| `isLowest` | 지금 할인가가 Steam 역대 최저가면 `true`. 최저가를 모르면 `false` | `false` |
| `expiresAt` | 할인이 끝나는 시각 (UTC). 모르면 `null`. 값이 있으면 서버가 응답한 때보다 뒤다 | `"2026-11-08T02:06:34.000Z"` |
| `dealUrl` | 할인 페이지 주소. "사러 가기" 버튼에 쓴다 | `"https://..."` |

할인 정보는 서버가 1시간마다 ITAD에서 받아 온 때 기준이다. 갱신과 갱신 사이에 끝난 할인은 다음 갱신 전까지 표에 남아 있지만, 서버가 응답할 때 위 기준으로 걸러서 `deal`을 `null`로 준다. 그래서 응답에 끝난 할인은 나오지 않는다. 다만 화면을 오래 열어 두면 받은 뒤에 `expiresAt`이 지날 수 있으므로, 화면은 `expiresAt`이 지났으면 "할인 종료"로 표시하거나 다시 불러온다.

### 한국어 상점 정보

게임이 나오는 응답은 항목마다 아래 세 칸을 `title` 바로 뒤에 준다. ③ 맞춤 추천, ④ 위시리스트, ⑤ 할인 목록, ⑥ 게임 상세, ⑦ 질문하기의 `games`, ⑧ 게임 검색(DB 결과와 ITAD 결과), ⑨ 내 게임이다. 짧은 소개(`description`)는 ⑥ 게임 상세에만 준다. 목록 응답이 무거워지지 않게 하려는 것이다.

| 칸 | 뜻 | 예 |
| --- | --- | --- |
| `titleKr` | 한국 Steam 상점에 나오는 이름. 모르면 `null`. 영어 이름과 같은 게임도 많다 | `"톰 클랜시의 레인보우식스 시즈"` |
| `supportsKr` | 한글 지원. `true` 지원, `false` 미지원, `null` 모름 | `true` |
| `mature` | 성인 게임. `true` 성인, `false` 일반, `null` 모름 | `false` |
| `description` (⑥만) | 한국 Steam 상점의 짧은 소개(글자). 모르면 `null`. 한국어 소개가 없는 게임은 영어 소개다. `&amp;` 같은 HTML 표기는 서버가 글자(`&`)로 되돌려 준다 | `"…"` |

**`supportsKr`와 `mature`의 `null`은 "모름"이다. `false`가 아니다.** 화면이 `null`을 `false`처럼 다루면 안 된다. 예를 들어 `if (!item.supportsKr)`는 모름까지 "한글 미지원"으로 보여 준다. `true`, `false`, `null`을 따로 나눠 보여 주고(예: `true`면 "한글", `false`면 "한글 미지원", `null`이면 아무것도 안 붙임), 대신할 값을 줄 때는 `||`가 아니라 `??`를 쓴다. `item.mature ?? '모름'`은 `null`일 때만 '모름'이 되지만, `item.mature || '모름'`은 `false`까지 '모름'으로 바꾼다. 이름도 `item.titleKr ?? item.title`처럼 쓴다.

**어디서 받나.** `titleKr`, `supportsKr`, `description`은 Steam 한국 상점(`IStoreBrowseService/GetItems`, 한국어·KR)에서, `mature`는 ITAD에서 받는다. DB를 만들 때 채운 값에 더해 서버가 두 곳에서 채운다.

- **게임 정보 받기**(⑥ 게임 상세와 게임 정보 대기열): ITAD 게임 정보를 받을 때 Steam 한국 상점 정보도 함께 받아 `game`에 같은 때 저장한다. 받은 시각은 둘을 합쳐 `itad_checked_at` 하나이고, 7일마다 다시 받는다. `mature`는 ITAD 게임 정보가 `true`나 `false`를 줄 때만 고친다. Steam 상점에 없거나 Steam이 실패하면 세 칸은 있던 값 그대로 두고 ITAD 정보는 저장한다.
- **할인 갱신**(1시간마다): 할인마다 ITAD의 `mature`를 저장하고, 한 차례가 끝날 때 빈 줄을 채운다(⑤ 절 "빈 줄 채우기").

받은 값의 규칙: 이름은 앞뒤 공백만 뗀다. 소개는 공백(줄바꿈 포함)을 한 칸으로 줄이고 앞뒤 공백을 떼어 글자 그대로 저장하고, 상점에 소개가 없으면 있던 값을 둔다. 한글 지원은 상점 언어 목록의 한국어 항목이 `supported: true`면 `true`, 아니면 `false`다.

실제 DB(2026-11-23, 빈 줄 채우기를 한 번 돌린 뒤) 기준 `game` 8,490개 중 8,482개에 `titleKr`·`supportsKr`가 있다(남은 8개는 Steam 한국 상점에 없는 게임). `game`의 `mature`는 327개에만 있어서 아직 대부분 `null`이고, 게임 정보 받기와 할인 갱신이 차차 채운다. 한국 할인 2,000줄은 모두 `mature`가 있고 1,533줄에 `supportsKr`가 있다. 남은 467줄은 대부분 Steam 앱 번호가 없는 묶음 상품 등이다. ⑤ 할인 목록은 `game`의 값이 없으면 할인 표의 값을 쓰므로, 할인 목록에서는 `mature`를 대부분 안다. 새로 들어온 게임은 받기 전까지 세 칸이 `null`일 수 있다. 더미 DB는 이 칸을 채우지 않아서, 이 문서의 응답 예시(더미 DB)에서는 모두 `null`이다.

⑤ 할인 목록과 ⑧ 게임 검색에는 이 값으로 거르는 필터가 있다. `koreanOnly=true`는 `supportsKr`가 `true`인 게임만 남기고(모름은 빠짐), `hideMature=true`는 `mature`가 `true`인 게임만 뺀다(모름은 남음). 둘 다 `true`일 때만 켜진다. 두 API는 이름을 찾을 때 `title`과 `titleKr` 둘 다에서 찾는다.

**오류 응답 예시** (없는 사용자 번호로 불렀을 때, 상태 코드 404):

```json
{"error": "USER_NOT_FOUND", "message": "그런 사용자가 없습니다. /enter로 먼저 입장하세요."}
```

## 한눈에 보기

API는 모두 12개이고, 그중 지금 화면(`frontend/src`)이 부르는 것은 8개다. 그 가운데 ①-2 Steam으로 로그인은 `fetch`로 부르지 않고 브라우저를 그 주소로 보낸다. ①-1 새로고침, ② 내 정보, ⑧ 게임 검색은 백엔드에는 있지만 화면에서 아직 안 쓴다.

| 번호 | 하는 일 | 방식 | 주소 | 쓰는 화면 |
| --- | --- | --- | --- | --- |
| ⓪ | 서버가 켜져 있는지 확인 | GET | `/health` | 개발 중 확인용 |
| ① | 입장하기: Steam 계정 등록·불러오기 | POST | `/enter` | 첫 화면 "시작하기"와 위쪽 입력 칸, 페이지를 열 때 기억한 SteamID로 자동 입장 |
| ①-1 | 새로고침: 보유 게임·위시리스트 다시 불러오기 | POST | `/users/{userId}/refresh` | 화면에서 아직 안 씀 |
| ①-2 | Steam으로 로그인: Steam 로그인 화면에서 SteamID를 받아 화면으로 돌려보냄 | GET | `/auth/steam` → `/auth/steam/return` | 첫 화면 "Steam으로 로그인" 버튼. `fetch`가 아니라 브라우저를 보낸다 |
| ② | 내 정보 | GET | `/users/{userId}` | 화면에서 아직 안 씀. 위쪽 내 정보는 ① 입장 응답으로 그린다 |
| ③ | 맞춤 추천 | GET | `/users/{userId}/recommendations` | 맞춤 추천 탭 |
| ④ | 위시리스트 | GET | `/users/{userId}/wishlist` | 위시리스트 탭 |
| ⑤ | 할인 게임 목록 | GET | `/deals` | 할인 목록 탭, 맞춤 추천이 0개일 때 대신 보여 줄 게임 |
| ⑥ | 게임 상세 | GET | `/games/{appId}` | 게임을 눌렀을 때 |
| ⑦ | 질문하기: 우리말 질문을 AI가 SQL로 바꿔 표로 답함 | POST | `/users/{userId}/ask` | 자연어 질문 탭 |
| ⑧ | 게임 검색 (더 찾기는 `&source=itad`) | GET | `/games?q=검색어` | 화면에서 아직 안 씀 |
| ⑨ | 내 게임과 내 취향 태그 | GET | `/users/{userId}/library` | 내 게임 탭, 맞춤 추천 왼쪽 "내 취향" 사이드바 |

⓪은 응답이 `{"ok": true}` 하나뿐이라 따로 절을 두지 않는다. 서버를 켜면 브라우저에서 `http://localhost:3000/health`를 열어 이 글자가 나오는지부터 본다.

(그림: 스팀조아 화면 흐름 · 입장 후 화면 5개 — 예전 Claude 문서 「스팀조아 API 명세서」에 있음)

첫 화면에서 "Steam으로 로그인"을 누르면 ①-2가 Steam에서 SteamID를 받아 화면으로 돌려보내고, 화면은 그 SteamID로 ①을 부른다(①-2 → ①). SteamID를 직접 넣으면 바로 ①이다. 입장(①)에서 받은 `userId`를 브라우저에 저장해 두고, ①-1 새로고침, ②~⑤ 화면, ⑦ 질문하기, ⑨ 내 게임을 부를 때 주소에 넣는다. 추천·위시리스트·할인 목록·검색(⑧)에서 게임을 누르면 ⑥ 상세로 간다.

## ① 입장하기: `POST /enter`

Steam 계정을 받아 우리 사용자로 등록하고, 그 사람의 보유 게임과 위시리스트를 Steam에서 불러온다. 첫 화면의 "시작" 버튼이 부른다. 이미 등록된 계정이면 새로 만들지 않고 같은 `userId`를 돌려준다. 처음 등록할 때는 Steam에서 닉네임과 프로필 사진 주소를 받아 함께 저장한다. 꼭 있어야 하는 값은 닉네임이라, 닉네임을 받지 못하면 등록하지 않는다. 사진은 없어도 등록한다.

**보낼 것** (요청 본문, JSON)

| 칸 | 꼭? | 뜻 | 예 |
| --- | --- | --- | --- |
| `steamId` | 꼭 | 17자리 SteamID, 프로필 주소, 사용자 지정 이름 중 하나 (글자) | `"76561198000000001"` |

받는 형식은 3가지다. 17자리 숫자(`76561198000000001`), 프로필 주소(`https://steamcommunity.com/profiles/76561198000000001` 또는 `https://steamcommunity.com/id/my-name/`), 이름만(`my-name`).

요청 머리말에 `Content-Type: application/json`이 꼭 있어야 한다. 머리말이 없거나 `steamId`를 숫자로 보내면 `STEAM_ID_REQUIRED`가 온다.

**받는 것**: 처음 등록이면 상태 코드 201, 이미 있던 계정이면 200. 모양은 같다.

```json
{"userId": 6, "steamId": "76561198000000101", "nickname": "Mock Commander ☕", "profileUrl": "https://steamcommunity.com/profiles/76561198000000101/", "avatarUrl": "https://avatars.steamstatic.com/fef49e7fa7e1997310d705b2a6158ff8dc1cdfeb_full.jpg", "isNew": true, "synced": true, "isPrivate": false, "ownedCount": 11, "wishlistCount": 0, "lastSyncedAt": "2026-11-02T06:06:36.000Z"}
```

| 칸 | 뜻 |
| --- | --- |
| `userId` | 우리 사용자 번호. 화면은 이 값을 기억했다가 다른 API 주소에 넣는다 |
| `steamId` | 찾아낸 17자리 SteamID (글자) |
| `nickname` | Steam 닉네임 (글자). 화면 위쪽에 이름으로 보여준다. DB 칸 `steam_user.nickname`과 같은 이름이다. 아직 Steam에서 닉네임을 받지 못한 사용자면 `null` |
| `profileUrl` | Steam 프로필 페이지 주소 (글자). DB에서 읽지 않고 `steamId`로 만든다: `https://steamcommunity.com/profiles/{steamId}/`. 그래서 늘 있다 |
| `avatarUrl` | Steam 프로필 사진 주소 (글자, https). 화면 위쪽 동그라미에 보여준다. DB 칸 `steam_user.profile_url`(Steam 프로필 사진 주소, `avatarfull`)에서 읽는다. 처음 등록할 때 넣고, Steam에서 불러올 때마다(이 API의 불러오기와 ①-1 새로고침) Steam `GetPlayerSummaries`의 `avatarfull`(가장 큰 크기)로 갱신된다. 그래서 입장할 때 사진 때문에 Steam에 묻지 않는다. 다음 경우에는 `null`이다: 칸이 빈 글자(Steam이 준 사진이 비었거나, https 주소가 아니거나, 500자를 넘어서 빈 글자로 저장함), 칸이 예전 값(`https://steamcommunity.com/`으로 시작하는 프로필 페이지 주소. 예전 백엔드, 더미 데이터, `db/collect.mjs`가 넣은 값이다. 다음에 불러올 때 사진 주소로 바뀐다). 위 예시 값은 Steam 기본 사진의 주소 모양이다. ② 내 정보와 ①-1 새로고침 응답에도 같은 값이 있다 |
| `isNew` | 이번에 처음 등록했으면 `true` |
| `synced` | 이번에 Steam에서 보유 게임·위시리스트를 새로 불러왔으면 `true`. 5분 안이라 묻지 않았거나, 이미 있는 사용자인데 Steam이 실패했으면 `false` |
| `isPrivate` | Steam 프로필의 게임 정보가 비공개라서 못 불러왔으면 `true`. 5분 안이라 Steam에 묻지 않았으면 지난번에 물었을 때의 값이다(서버 메모리에 기억, 기억이 없으면 `false`). Steam이 실패했으면 `false` |
| `ownedCount` | DB에 있는 보유 게임 수 |
| `wishlistCount` | DB에 있는 위시리스트 게임 수 |
| `lastSyncedAt` | 마지막으로 불러온 시각 (UTC). 한 번도 못 불러왔으면 `null` |

**서버가 하는 일** (백엔드용)

1. `steamId`를 17자리로 바꾼다. 17자리 숫자나 `/profiles/` 주소는 그대로 쓰고, 이름이나 `/id/` 주소면 Steam의 `ResolveVanityURL`로 찾는다.
2. `steam_user`에서 찾는다. 없으면 Steam의 `GetPlayerSummaries`로 닉네임(`personaname`)과 프로필 사진 주소(`avatarfull`)를 먼저 받아, 함께 넣어 새로 만든다. 사진 주소는 `steam_user.profile_url`(Steam 프로필 사진 주소) 칸에 넣는다. 꼭 있어야 하는 값은 닉네임 하나다. 사진이 비었거나, https 주소가 아니거나, 500자를 넘으면 그 칸을 빈 글자로 두고 그대로 만든다(칸이 NOT NULL이라 빈 글자). 이때 서버 창에 `프로필 사진: 사용자 … · profile_url을 빈 글자로 저장 (까닭)`이 남는다. Steam 프로필 페이지 주소(`profileurl`)는 받지 않는다. 게임 세부 정보가 비공개인 프로필도 닉네임과 사진은 받을 수 있어서 등록된다. 다음 경우에는 새로 만들지 않는다.
   - 서버에 `STEAM_API_KEY`가 없음: 404 `STEAM_ID_NOT_FOUND`. 서버 창에 "STEAM_API_KEY가 없어서 새 사용자를 만들지 못함"이 남는다
   - Steam이 그 SteamID의 사용자를 주지 않음 (Steam에 없는 번호): 404 `STEAM_ID_NOT_FOUND`
   - Steam이 대답하지 않거나, 키가 틀리거나, 닉네임이 빈 이상한 답을 줌: 502 `STEAM_ERROR`
3. 새 사용자이거나, Steam에 마지막으로 물은 지 5분이 넘었으면 Steam에서 다시 불러온다. "마지막으로 물은 시각"은 서버 메모리에 사용자마다 적어 두는 시각이다. 이 API와 ①-1 새로고침의 불러오기가 성공하거나 비공개로 끝나면 적고, 이미 있는 사용자의 불러오기가 Steam 문제(오류, 10초 시간 초과, 키가 틀림)로 실패해도 적는다. 그래서 비공개 사용자나 Steam이 실패한 사용자도 5분 안에는 다시 묻지 않는다. 새 사용자의 첫 불러오기가 실패했을 때와, DB 오류처럼 Steam 문제가 아닌 실패는 적지 않는다(7단계). 서버를 다시 켜서 이 기억이 없으면 지금처럼 DB의 마지막 불러온 시각(`last_library_synced_at`, 성공했을 때만 적힘)으로 판단한다. 기억은 사용자 500명까지 두고, 넘으면 오래 안 쓴 사용자부터 잊는다(잊은 사용자는 DB 시각으로 판단). 닉네임이 빈 사용자는 5분과 상관없이 다시 불러온다. 그 밖에 5분 안이면 DB에 있는 것을 그대로 쓴다 (`synced: false`). 이때 `isPrivate`는 지난번에 물었을 때의 값이다.
4. 불러올 때는 먼저 닉네임과 프로필 사진 주소(`GetPlayerSummaries`)를 받아 바꾼다. 새 사용자는 2단계에서 받은 값을 쓰고 다시 묻지 않는다. Steam이 그 사용자를 주지 않으면 있던 닉네임과 사진 주소를 그대로 둔다. 그다음 보유 게임(`GetOwnedGames`)과 위시리스트(`GetWishlist`)를 받아 그 사용자의 `owned_game`, `wishlist`를 통째로 바꾼다. 중간에 실패하면 전부 되돌린다 (트랜잭션).
5. `game` 테이블에 없는 게임은 먼저 `game`에 넣는다. 보유 게임은 Steam이 함께 준 이름을 쓰고, 위시리스트 게임은 Steam 상점에서 이름과 평가를 따로 받는다. 이름을 못 받으면 `Steam App {번호}`로 넣는다. 처음 보는 게임은 ITAD에서 번호를 찾아 연결한다. 못 찾거나 ITAD 호출이 실패하면 번호 없이 넣는다.
6. Steam이 게임 목록을 주지 않으면(프로필 비공개) 있던 보유 게임·위시리스트를 지우지 않는다 (`isPrivate: true`, `synced: false`). 닉네임과 사진 주소는 4단계에서 이미 바뀌었다.
7. 이미 있는 사용자를 불러오다 Steam이 실패하면(오류, 10초 시간 초과, 키가 틀림) 502 대신 DB에 있는 값으로 200을 준다 (`synced: false`, `isPrivate: false`). 보유 게임·위시리스트는 바꾸기 전에 실패하므로 그대로다. 서버 창에는 까닭이 키가 틀림(401·403), 너무 자주 물음(429), 대답 없음이면 원인과 해결을 적은 안내 블록을 먼저 찍고, 이어서 경고 한 줄(`입장 불러오기 실패: 사용자 … · DB에 있는 값으로 200 (synced false) · 까닭`)을 남긴다. 같은 원인의 블록은 1분에 한 번만 찍는다. 화면은 자동 입장이 실패하면 기억한 사용자를 지우므로, Steam이 잠깐 안 될 때 로그아웃되지 않게 하려는 것이다. 새 사용자는 지금처럼 502다. 2단계에서 만든 뒤 4단계에서 실패해도 502이고, 그때 사용자는 이미 만들어졌으므로 다음 입장은 이미 있는 사용자로 처리된다. 이 실패는 3단계의 "마지막으로 물은 시각"에 적지 않으므로, 바로 다시 입장해도 5분을 기다리지 않고 Steam에서 다시 불러온다. 보유 게임 0개인 채로 5분 동안 입장하지 않게 하려는 것이다. DB 오류처럼 Steam 문제가 아닌 실패는 이미 있는 사용자도 오류(500)로 답하고, 이것도 적지 않는다. ①-1 새로고침은 사용자가 직접 누른 것이라 오류를 그대로 준다.
8. 응답의 `avatarUrl`과 `profileUrl`은 ② 내 정보와 같은 함수로 만든다. 사진은 DB에서 읽으므로 입장할 때 사진 때문에 Steam에 묻지 않는다.

처음 보는 17자리 번호는 2단계의 `GetPlayerSummaries`로 Steam에 계정이 있는지 확인한다. 번호를 잘못 넣으면 404 `STEAM_ID_NOT_FOUND`가 나온다.

서버에 `STEAM_API_KEY`가 없으면 Steam에 묻는 일을 모두 건너뛴다. 그래서 **새 사용자를 만들 수 없다**. 처음 보는 SteamID와 이름·`/id/` 주소는 404가 되고, 이미 DB에 있는 사용자만 17자리 번호나 `/profiles/` 주소로 불러오기 없이(`synced: false`) 입장한다. 더미 DB로 연습할 때는 키 없이 더미 사용자(`76561198000000001` 등)로 입장하면 된다.

**안 될 때**

| 상태 | error | 언제 |
| --- | --- | --- |
| 400 | `STEAM_ID_REQUIRED` | `steamId`를 안 보냈거나 빈 글자 |
| 400 | `BAD_JSON` | 본문이 올바른 JSON이 아님 |
| 404 | `STEAM_ID_NOT_FOUND` | 이름이나 /id/ 주소로 계정을 못 찾음, 처음 보는 SteamID인데 Steam에 그 계정이 없음, 서버에 Steam API 키가 없어서 새 사용자를 만들 수 없음, 알아볼 수 없는 입력 |
| 502 | `STEAM_ERROR` | 처음 등록하는 사용자인데 Steam이 대답하지 않거나 Steam API 키가 틀림. 닉네임을 받기 전에 실패하면 새 사용자는 만들지 않는다. 만든 뒤 보유 게임을 불러오다 실패해도 502이고, 다시 입장하면 바로 Steam에서 다시 불러온다(위 7단계). 이미 있는 사용자는 이 오류 대신 DB 값으로 200이 온다 |

**화면 팁**: 위쪽 내 정보의 이름 자리에는 `nickname`을 보여준다. `null`이면 사용자 번호 등으로 대신 보여준다. 동그라미에는 `avatarUrl`이 있으면 사진을, `null`이면 닉네임 첫 글자를 보여준다. `synced`가 `false`면 저장된 기록으로 입장한 것이다(5분 안에 다시 왔거나 Steam이 잠깐 안 됨). Steam이 잠깐 안 돼서 저장된 기록으로 들어온 뒤에는 5분 안에 다시 입장해도 Steam에 다시 묻지 않는다. 바로 다시 불러오려면 ①-1 새로고침을 부른다. 처음 입장에서 502 `STEAM_ERROR`가 오면 잠시 뒤 다시 입장하라고 안내한다. 이때는 5분을 기다리지 않아도 다시 입장하면 Steam에서 다시 불러온다. `isPrivate`가 `true`면 "Steam 프로필 → 개인 정보 설정에서 게임 세부 정보를 공개로 바꿔 주세요"라고 안내한다. 공개로 바꾼 뒤 ①-1 새로고침을 부르거나, 5분이 지나 다시 입장하면 불러온다. 5분 안의 입장은 Steam에 다시 묻지 않는다.

**직접 해보기**: POST는 브라우저 주소창으로 못 보낸다. cmd 창에서 아래 줄을 실행한다. 더미 DB라면 1번 사용자가 이미 있어서 `"isNew":false`가 나온다.

```
curl -X POST http://localhost:3000/enter -H "Content-Type: application/json" -d "{\"steamId\":\"76561198000000001\"}"
```

## ①-1 새로고침: `POST /users/{userId}/refresh`

입장한 사용자의 보유 게임과 위시리스트를 Steam에서 지금 다시 불러온다. ① 입장하기는 Steam에 마지막으로 물은 지 5분이 지나야 다시 불러오지만, 이 API는 5분을 기다리지 않는다. 새로고침 버튼과, "Steam에서 찜하기"로 연 Steam 상점 탭에서 우리 탭으로 돌아올 때 부르도록 만든 API다. 지금 화면에서는 아직 부르지 않는다.

보유 게임과 위시리스트는 늘 함께 불러온다. 찜한 게임을 사면 Steam이 위시리스트에서 빼는데, 위시리스트만 다시 받으면 보유 게임에는 아직 없어서 그 게임이 화면에서 사라지기 때문이다.

**보낼 것**

| 자리 | 꼭? | 뜻 | 예 |
| --- | --- | --- | --- |
| `{userId}` (주소 안) | 꼭 | 입장할 때 받은 사용자 번호 | `1` |

요청 본문은 없다.

**받는 것** (200). 앞의 여덟 칸은 ② 내 정보와 같고, 새로고침한 뒤의 값이다. `avatarUrl`도 새로고침 때 받은 사진 주소로 바뀌어 있다.

```json
{"userId": 1, "steamId": "76561198000000001", "nickname": "전략 마니아", "profileUrl": "https://steamcommunity.com/profiles/76561198000000001/", "avatarUrl": "https://avatars.steamstatic.com/fef49e7fa7e1997310d705b2a6158ff8dc1cdfeb_full.jpg", "ownedCount": 17, "wishlistCount": 7, "lastSyncedAt": "2026-11-08T07:41:09.000Z", "refreshed": true, "isPrivate": false}
```

같은 사용자가 10초 안에 다시 부르면 Steam에 묻지 않고 지금 정보를 이렇게 돌려준다.

```json
{"userId": 1, "steamId": "76561198000000001", "nickname": "전략 마니아", "profileUrl": "https://steamcommunity.com/profiles/76561198000000001/", "avatarUrl": "https://avatars.steamstatic.com/fef49e7fa7e1997310d705b2a6158ff8dc1cdfeb_full.jpg", "ownedCount": 17, "wishlistCount": 7, "lastSyncedAt": "2026-11-08T07:41:09.000Z", "refreshed": false, "isPrivate": false, "retryAfterSeconds": 10}
```

| 칸 | 뜻 |
| --- | --- |
| `userId`, `steamId`, `nickname`, `profileUrl`, `avatarUrl`, `ownedCount`, `wishlistCount`, `lastSyncedAt` | ② 내 정보와 같다 |
| `refreshed` | 이번에 Steam에서 보유 게임·위시리스트를 새로 불러왔으면 `true`. ①의 `synced`와 같은 뜻 |
| `isPrivate` | Steam 프로필의 게임 정보가 비공개라서 못 불러왔으면 `true`. Steam에 묻지 않았을 때(10초 규칙, 서버에 키 없음)는 `false` |
| `retryAfterSeconds` | 10초 규칙에 걸렸을 때만 있다. 몇 초 뒤에 다시 부르면 되는지 (1~10) |

**서버가 하는 일** (백엔드용)

1. `userId`를 검사하고 사용자를 찾는다. 오류는 ② 내 정보와 같다.
2. 서버에 `STEAM_API_KEY`가 없으면 Steam에 묻지 않고 지금 정보를 돌려준다 (`refreshed: false`). ①과 같은 태도다.
3. 같은 사용자의 불러오기가 이미 진행 중이면(① 입장 포함) Steam에 또 묻지 않고 그 결과를 함께 기다린다. 이것을 10초 규칙보다 먼저 본다.
4. 진행 중이 아닌데 같은 사용자가 10초 안에 다시 불렀으면 Steam에 묻지 않고 `refreshed: false`와 `retryAfterSeconds`를 돌려준다. 마지막 시각은 서버 메모리에 두므로 서버를 다시 켜면 비워진다. ① 입장하기의 불러오기는 이 10초에 넣지 않는다. 대신 새로고침으로 Steam에 물은 것도 ①의 5분 규칙이 보는 "Steam에 마지막으로 물은 시각"에 적힌다.
5. 불러오기는 ① 입장하기의 4~6단계와 같은 코드다. 닉네임과 프로필 사진 주소(`steam_user.profile_url`)를 Steam 값으로 바꾸고, 보유 게임과 위시리스트를 통째로 바꾸고, `game`에 없는 게임은 먼저 넣고, 비공개면 있던 것을 지우지 않는다 (`isPrivate: true`, `refreshed: false`). `lastSyncedAt`도 ①처럼 바뀐다. 다 끝나면 게임 정보 대기열을 깨운다.
6. Steam이 실패하면 아무것도 지우지 않고 502 `STEAM_ERROR`로 답한다. ① 입장하기와 달리 DB 값으로 바꿔 주지 않는다. 사용자가 직접 누른 것이라 실패를 알려야 하기 때문이다.

**안 될 때**

| 상태 | error | 언제 |
| --- | --- | --- |
| 400 | `BAD_USER_ID` | `userId`가 숫자가 아님 |
| 404 | `USER_NOT_FOUND` | 그런 사용자가 없음 |
| 502 | `STEAM_ERROR` | Steam이 대답하지 않거나 Steam API 키가 틀림. 있던 보유 게임·위시리스트는 그대로다 |

**화면 팁**

- "Steam에서 찜하기" 버튼은 ⑥ 게임 상세의 `storeUrl`을 새 탭으로 연다. 사용자가 Steam에서 찜하고 우리 탭으로 돌아오면 이 API로 바로 반영한다.
- 우리 탭으로 돌아올 때(`visibilitychange`)와 새로고침 버튼에서 이 API를 부른 뒤, 위시리스트(④)와 내 정보를 다시 그린다. 내 정보는 이 응답에 같은 칸이 있어서 ②를 다시 부르지 않아도 된다.
- `retryAfterSeconds`가 오면 새로 불러오지 않은 것이다. 새로고침 버튼은 그 시간 동안 막아 두고, 탭으로 돌아올 때는 그냥 넘어가면 된다.
- `isPrivate`가 `true`면 ① 입장하기의 화면 팁과 같은 안내를 보여준다.

```js
// 우리 탭으로 돌아올 때마다 새로고침한다
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible') return;
  const res = await fetch(`${API_BASE}/users/${userId}/refresh`, { method: 'POST' });
  const me = await res.json();
  if (res.ok) {
    // me로 내 정보를 다시 그리고, ④ 위시리스트를 다시 불러 그린다
  }
});
```

**직접 해보기**: POST라서 cmd 창에서 아래 줄을 실행한다. 서버에 Steam API 키가 없으면 Steam에 묻지 않아서 `"refreshed":false`가 나온다.

```
curl -X POST http://localhost:3000/users/1/refresh
```

## ①-2 Steam으로 로그인: `GET /auth/steam`

첫 화면의 "Steam으로 로그인" 버튼이 쓴다. SteamID를 몰라도 Steam 사이트에서 로그인하면, 서버가 17자리 SteamID를 확인해 화면으로 돌려보내고 화면은 그 SteamID로 ① 입장하기(`POST /enter`)를 부른다. Steam OpenID 2.0을 쓴다. SteamID나 프로필 주소를 직접 넣는 입장도 그대로 있다.

**본인 인증이 아니다.** 토큰이나 세션을 만들지 않고, 다른 API는 지금처럼 `userId`만 받는다. SteamID를 찾아 ①에 넘겨 주는 편의 기능이다. 이 두 주소는 DB를 읽거나 쓰지 않고, 사용자 등록과 불러오기는 이어서 부르는 ①이 한다.

다른 API와 달리 화면이 `fetch`로 부르지 않는다. 브라우저 자체를 이 주소로 보내고(`window.location.assign`), 서버는 JSON 대신 302로 브라우저를 다른 주소로 보낸다.

1. 화면이 브라우저를 `GET /auth/steam`으로 보낸다.
2. 서버가 302로 Steam 로그인 화면(`https://steamcommunity.com/openid/login?…`)으로 보낸다.
3. 사용자가 Steam에서 로그인하거나 취소하면, Steam이 브라우저를 `GET /auth/steam/return?openid.…`으로 돌려보낸다.
4. 서버가 받은 값을 확인하고 Steam에 서명이 진짜인지 묻는다(아래 "서버가 하는 일").
5. 서버가 302로 화면(`FRONTEND_URL`)에 돌려보낸다. 성공이면 주소 뒤에 `?steamId=17자리`가 붙는다.
6. 화면이 주소의 쿼리를 지우고 그 SteamID로 ①을 부른다.

**보낼 것**: 없다. 브라우저를 `GET /auth/steam`으로 보내기만 한다. `/auth/steam/return`은 Steam이 브라우저를 보내는 주소라서 화면이 직접 부르지 않는다.

**받는 것**: JSON이 아니라 302다. `Location` 머리말에 다음 주소가 있다.

`GET /auth/steam`은 Steam 로그인 화면으로 보낸다. 쿼리는 아래 6개다.

| 쿼리 | 값 |
| --- | --- |
| `openid.ns` | `http://specs.openid.net/auth/2.0` |
| `openid.mode` | `checkid_setup` (로그인 화면을 보여 달라는 뜻) |
| `openid.return_to` | `{BACKEND_URL}/auth/steam/return` (로그인 뒤 돌아올 주소) |
| `openid.realm` | `{BACKEND_URL}` (Steam 화면에 보이는 사이트 주소) |
| `openid.identity`, `openid.claimed_id` | `http://specs.openid.net/auth/2.0/identifier_select` (계정은 Steam 화면에서 고름) |

`GET /auth/steam/return`은 결과에 따라 화면으로 돌려보낸다.

| 결과 | 돌아오는 주소 | 화면이 할 일 |
| --- | --- | --- |
| 성공 | `{FRONTEND_URL}/?steamId=76561198000000001` | 쿼리를 지우고 그 SteamID로 ① 입장하기. 이때는 기억해 둔 예전 SteamID로 자동 입장하지 않는다 |
| 취소 | `{FRONTEND_URL}/?steamLogin=cancel` | 쿼리를 지우고 "Steam 로그인을 취소했어요." |
| 그 밖의 실패 | `{FRONTEND_URL}/?steamLogin=fail` | 쿼리를 지우고 "Steam 로그인을 확인하지 못했어요. 다시 시도하거나 SteamID를 직접 넣어 주세요." |

서버 주소 두 가지는 `backend/.env`에서 정한다. 비었거나 http, https 주소가 아니면 기본값을 쓰고, 끝의 `/`는 뺀다.

| 설정 | 뜻 | 기본값 |
| --- | --- | --- |
| `BACKEND_URL` | 브라우저가 이 서버를 여는 주소. Steam이 돌아올 주소(`openid.return_to`)를 만든다 | `http://localhost:3000` |
| `FRONTEND_URL` | 로그인 뒤 돌아갈 화면 주소 | `http://localhost:5173` |

프론트 개발 서버를 5173이 아닌 포트로 켰거나 다른 주소로 열면 `FRONTEND_URL`을, 다른 컴퓨터에서 이 서버를 열면 `BACKEND_URL`도 그 주소로 바꾸고 서버를 다시 켠다.

**서버가 하는 일** (백엔드용, `GET /auth/steam/return`)

쿼리는 `req.originalUrl`에서 직접 읽는다. 같은 이름이 두 번 오면 실패다. 아래를 차례로 확인하고, 하나라도 틀리면 실패다. 앞 단계에서 걸리면 Steam에 묻지 않는다.

1. `openid.mode`가 `id_res`다. `cancel`이면 취소로 돌려보낸다.
2. `openid.op_endpoint`가 정확히 `https://steamcommunity.com/openid/login`이다.
3. `openid.return_to`가 정확히 `{BACKEND_URL}/auth/steam/return`이다.
4. `openid.claimed_id`가 `https://steamcommunity.com/openid/id/17자리` 모양(`http`도 받음)이고 `openid.identity`와 같다.
5. `openid.signed`(쉼표 목록)에 `op_endpoint`, `claimed_id`, `identity`, `return_to`, `response_nonce`, `assoc_handle`이 모두 있다.
6. 받은 `openid.*` 값을 그대로 두고 `openid.mode`만 `check_authentication`으로 바꿔 `https://steamcommunity.com/openid/login`에 POST(`application/x-www-form-urlencoded`)한다. 10초 안에 200이 오고, 답의 한 줄이 정확히 `is_valid:true`일 때만 성공이다.

6번이 핵심이다. 1~5번은 주소에 붙은 글자만 보는 것이라 누구나 손으로 같은 주소를 만들 수 있다. 6번이 없으면 남의 SteamID를 넣어 꾸민 주소로 그 사람으로 들어올 수 있다.

실패하면 서버 창에 `Steam 로그인 확인 실패: 까닭` 한 줄을 남긴다(취소도 한 줄). SteamID, 쿼리 값, 서명 값은 적지 않고, 성공은 적지 않는다. 예상하지 못한 오류도 잡아서 실패로 돌려보낸다. 이 주소는 어떤 경우에도 JSON으로 답하지 않는다.

서버에 `STEAM_API_KEY`가 없어도 이 확인은 된다. 다만 키가 없으면 DB에 없는 새 사용자는 이어서 부르는 ①에서 404 `STEAM_ID_NOT_FOUND`다(① 입장하기의 규칙 그대로).

**안 될 때**: 새 오류 코드는 없다. 실패는 모두 화면 주소로 돌아온다.

| 언제 | 돌아오는 주소 | 서버 창 |
| --- | --- | --- |
| Steam 화면에서 취소 | `?steamLogin=cancel` | `Steam 로그인 확인 실패: Steam 화면에서 로그인을 취소함 …` |
| 위 1~5번 중 하나가 틀림, 같은 이름이 두 번 옴 | `?steamLogin=fail` | 틀린 단계 (예: `openid.return_to가 이 서버의 돌아올 주소와 다름`) |
| Steam이 서명을 인정하지 않음, 10초 안에 답이 없음, Steam에 묻지 못함 | `?steamLogin=fail` | `Steam이 서명을 인정하지 않음 …` 등 |
| 성공했지만 이어서 부른 ①이 실패 (예: 키가 없을 때 새 사용자) | `?steamId=…` | 없음. 화면은 ①의 오류 문구를 보여준다 |

**직접 해보기**: 프론트 개발 서버를 켠 채 브라우저 주소창에 `http://localhost:3000/auth/steam`을 넣는다. Steam 로그인 화면이 열리고, 로그인하면 `http://localhost:5173/`로 돌아와 입장한다. `http://localhost:3000/auth/steam/return`을 그대로 열면 확인할 값이 없어서 `?steamLogin=fail`로 돌아온다.

## ② 내 정보: `GET /users/{userId}`

입장한 사용자의 요약(닉네임, 프로필 주소, 프로필 사진 주소, 보유 게임 수, 위시리스트 수, 마지막으로 불러온 시각)을 준다. 화면 위쪽 내 정보와, 새로고침 때 기억해 둔 `userId`가 아직 맞는지 확인할 때 쓰도록 만든 API다. 지금 화면에서는 아직 부르지 않는다(위쪽 내 정보는 ① 입장 응답으로 그린다).

**보낼 것**

| 자리 | 꼭? | 뜻 | 예 |
| --- | --- | --- | --- |
| `{userId}` (주소 안) | 꼭 | 입장할 때 받은 사용자 번호 | `1` |

**받는 것** (200). 칸 뜻은 ① 입장하기의 같은 이름 칸과 같다. 아래는 더미 데이터의 1번 사용자라서 `steam_user.profile_url`에 예전 값(프로필 페이지 주소)이 들어 있어 `avatarUrl`이 `null`이다.

```json
{"userId": 1, "steamId": "76561198000000001", "nickname": "전략 마니아", "profileUrl": "https://steamcommunity.com/profiles/76561198000000001/", "avatarUrl": null, "ownedCount": 17, "wishlistCount": 7, "lastSyncedAt": "2026-11-02T05:54:34.000Z"}
```

`avatarUrl`과 `profileUrl`은 ① 입장하기, ①-1 새로고침과 같은 함수가 만들어서 세 API가 늘 같은 값을 준다. `avatarUrl`은 DB의 `steam_user.profile_url`(Steam 프로필 사진 주소)에서 읽고, `profileUrl`은 `steamId`로 만든다.

이 API는 Steam에서 다시 불러오지 않는다. 다시 불러오려면 ①-1 새로고침을 부른다.

**안 될 때**

| 상태 | error | 언제 |
| --- | --- | --- |
| 400 | `BAD_USER_ID` | `userId`가 숫자가 아님 |
| 404 | `USER_NOT_FOUND` | 그런 사용자가 없음 |

**화면 팁**: 기억해 둔 `userId`로 불렀는데 404가 오면, 기억한 값을 지우고 입장 화면으로 보낸다. DB를 새로 만들면 번호가 사라질 수 있다.

**직접 해보기**: 브라우저 주소창에 `http://localhost:3000/users/1`을 넣는다.

## ③ 맞춤 추천: `GET /users/{userId}/recommendations`

사용자가 플레이한 게임으로 취향을 계산해서, 아직 안 가진 게임 중 잘 맞는 게임을 한 쪽에 최대 20개씩 준다. 할인 중이 아니어도 추천하고, 할인 중이면 점수를 조금 더 준다(할인 가산점).

**보낼 것**

| 자리 | 꼭? | 뜻 | 예 |
| --- | --- | --- | --- |
| `{userId}` (주소 안) | 꼭 | 사용자 번호 | `1` |
| `priority` (쿼리) | 아니요 | 정렬 기준(대문자). 안 보내면 `MATCH` | `DISCOUNT` |
| `page` (쿼리) | 아니요 | 몇째 쪽(1 이상 정수). 안 보내면 `1` | `2` |
| `onSaleOnly` (쿼리) | 아니요 | "할인하는 게임만 보기". `true`면 지금 할인 중인 게임만 추천한다. `true`나 `false`만 받는다. 안 보내면 `false` | `true` |
| `minDiscount`, `maxDiscount` (쿼리) | 아니요 | 할인율(%) 범위. 0~100 숫자. `onSaleOnly=true`일 때만 보낼 수 있다 | `50` |
| `minPrice`, `maxPrice` (쿼리) | 아니요 | 할인가(원) 범위. 0 이상 숫자. `onSaleOnly=true`일 때만 보낼 수 있다 | `20000` |

**할인 조건**: `onSaleOnly=true`면 추천 후보 중 지금 할인 중인 게임만 남긴다. "할인 중"의 기준은 공통 `deal`과 같아서, 결과의 모든 항목에 `deal`이 있다. 범위는 양 끝을 포함한다(`minDiscount=50`이면 50% 할인도 나온다). 범위의 한쪽만 보내도 된다. `total`과 쪽 나누기도 조건에 맞는 후보만으로 센다. 할인율과 가격의 검사 규칙과 오류 코드는 ⑤ 할인 게임 목록의 `minDiscount`, `maxPrice`와 같다.

할인 조건은 추천 SQL(`db/03_recommend.sql`)의 변수 `@only_discount`, `@min_cut`, `@max_cut`, `@min_price`, `@max_price`로 전해진다. 지금 저장소의 SQL에는 이 변수가 없어서 `onSaleOnly=true`를 보내면 501 `NOT_IMPLEMENTED`("할인 중인 게임만 보기는 새 추천 SQL이 들어오면 쓸 수 있어요.")가 오고, 서버 창에 빠진 변수 이름(`맞춤 추천: 03_recommend.sql에 할인 변수가 없어서 onSaleOnly=true에 501로 답함 (없는 변수: …)`)이 남는다. SQL에 `@only_discount`가 생기면 코드를 고치지 않아도 바로 동작한다. `@only_discount`는 있는데 보낸 범위의 변수(`@min_cut` 등)가 없거나 결과 칸이 빠진 것처럼 SQL 설정이 잘못된 경우는 500 `SERVER_ERROR`다. 조건을 보내지 않는 요청은 두 SQL 모두에서 된다.

정렬 기준대로 줄 세워 `page`쪽의 20개를 준다(1쪽은 1~20번째, 2쪽은 21~40번째). 마지막 쪽을 넘는 `page`를 보내면 1쪽부터 다시 센다. 예를 들어 3쪽까지 있으면 4쪽은 1쪽, 5쪽은 2쪽이다. 50점을 넘은 후보가 20개보다 많으면 기준에 따라 나오는 게임도 달라진다.

| priority | 화면 버튼 예 | 순서 |
| --- | --- | --- |
| `MATCH` (기본) | 취향 맞춤 | 추천 점수(`recPoint`) 높은 순 |
| `RATING` | 평가 좋은 순 | 보정 평점(`review.adjusted`) 높은 순 |
| `DISCOUNT` | 할인 큰 순 | 할인율 높은 순. 할인 안 하는 게임은 맨 뒤 |
| `PRICE` | 싼 순 | 할인가 낮은 순. 할인 안 하는 게임은 맨 뒤 |
| `ENDING` | 마감 임박 | 할인이 빨리 끝나는 순. 할인 안 하거나, 끝나는 날을 모르거나, 이미 끝났으면 맨 뒤 |

**받는 것** (200). `items`는 이미 정렬되어 있다. 아래는 1번 사용자 결과 10개 중 첫 번째만 적은 것이다.

```json
{
  "userId": 1,
  "priority": "MATCH",
  "page": 1,
  "total": 10,
  "count": 10,
  "emptyReason": null,
  "items": [
    {
      "appId": 9000110,
      "title": "Frostline Dominion",
      "titleKr": null,
      "supportsKr": null,
      "mature": null,
      "bannerUrl": null,
      "recPoint": 105,
      "matchPoint": 100,
      "discountBonus": 5,
      "tagPoint": 80,
      "companyPoint": 20,
      "reasons": {
        "matchedTags": ["Strategy(1위)", "Resource Management(2위)", "4X(3위)", "Turn-Based(4위)", "Survival(5위)"],
        "similarOwned": "Iron Crown: Dominion · 148시간 · 겹치는 취향 태그 4개",
        "recentOwned": "콜드 하버 생존기 · 최근 2주 6시간",
        "favoriteCompany": "Ironleaf Studio · 개발사 · 내 플레이 2위 회사"
      },
      "review": {"score": 92, "count": 12800, "adjusted": 89.6},
      "deal": {"regularPrice": 38000, "salePrice": 19000, "discountRate": 50, "isLowest": false, "expiresAt": "2026-11-08T02:06:34.000Z", "dealUrl": "https://example.com/deals/kr/01909551-5102-754f-b3f7-0000cc623a9b"},
      "wishlisted": false
    }
  ]
}
```

| 칸 | 뜻 |
| --- | --- |
| `page` | 실제로 준 쪽. 마지막 쪽을 넘는 `page`를 보내면 1쪽부터 다시 센 쪽이 온다. 추천이 0개면 `1` |
| `total` | 50점을 넘고 할인 조건에 맞는 후보의 전체 수(모든 쪽을 합친 수). 추천이 0개면 `0` |
| `count` | 이번 쪽의 추천 개수. 0이면 `items`는 `[]` |
| `emptyReason` | 추천이 0개일 때 그 까닭. `NO_TASTE`: 플레이 기록이 있는 보유 게임이 하나도 없어서 취향을 알 수 없음. `NO_MATCH`: 플레이 기록은 있지만 50점을 넘거나 할인 조건에 맞는 게임이 없음. 추천이 1개 이상이면 `null` |
| `appId`, `title`, `bannerUrl` | Steam 게임 번호, 이름, 배너 그림 주소(없으면 `null`) |
| `titleKr`, `supportsKr`, `mature` | 공통 "한국어 상점 정보". 모르면 `null`. 추천 후보를 거르는 데는 쓰지 않는다(③에는 `koreanOnly`, `hideMature` 필터가 없다) |
| `recPoint` | 추천 점수 = `matchPoint` + `discountBonus` (0~110) |
| `matchPoint` | 매칭 점수 = `tagPoint` + `companyPoint` (0~100) |
| `tagPoint` | 내 취향 태그와 겹치는 정도 (0~80) |
| `companyPoint` | 내가 좋아하는 회사가 개발사면 20, 배급사면 10, 아니면 0 |
| `discountBonus` | 할인 가산점. 할인율 10%마다 1점 (0~10). 할인 중이 아니면 0 |
| `reasons.matchedTags` | 겹치는 내 취향 태그와 그 순위 (목록) |
| `reasons.similarOwned` | 취향 태그가 가장 많이 겹치는 내 게임(1시간 이상 한 게임). 없으면 `null` |
| `reasons.recentOwned` | 최근 2주에 1시간 이상 한 게임 중 취향 태그가 겹치는 게임. 없으면 `null` |
| `reasons.favoriteCompany` | 겹치는 좋아하는 회사. 없으면 `null` |
| `review` | 공통 `review`에 `adjusted`(보정 평점)가 더 붙는다. 리뷰가 적을수록 50 쪽으로 당긴 점수이고, 소수 첫째 자리까지 있다 |
| `deal` | 공통 `deal`. 할인 중이 아니면 `null` |
| `wishlisted` | 이 사용자의 위시리스트에 있는 게임이면 `true`, 아니면 `false`. 늘 `true`나 `false`다(⑥ 게임 상세와 같은 `wishlist` 표). 추천 후보는 안 가진 게임이라 `owned` 칸은 없다 |

**점수는 이렇게 계산한다.** 계산은 DB의 `03_recommend.sql`이 다 하고, 서버는 결과를 위 모양으로 옮기기만 한다. 배너, 정가, 할인 페이지 주소, 한국어 상점 정보와 `wishlisted`는 서버가 결과를 받은 뒤 추천된 게임들에 대해 쿼리 한 번씩으로 읽어 붙인다(추천 SQL은 위시리스트와 한국어 상점 정보를 보지 않는다).

1. 내 게임마다 무게를 매긴다. 오래 한 게임, 최근 2주에 한 게임일수록 무겁다.
2. 무거운 게임에 붙은 태그 중 흔하지 않은 태그 5개가 내 취향 태그(1~5위)다.
3. 후보는 검증된 게임 중 내가 아직 안 가진 게임이다. 할인 여부와 상관없고, DLC 같은 추가 상품은 뺀다(`type`이 `game`이거나 모르는 것만).
4. 후보가 가진 취향 태그만큼 `tagPoint`(최대 80)를, 좋아하는 회사(상위 3곳)의 게임이면 `companyPoint`(최대 20)를 준다.
5. `matchPoint`가 50점 미만인 게임은 뺀다. 가산점은 그 뒤에 더하므로, 할인을 많이 해도 취향이 안 맞으면 추천하지 않는다.
6. 가산점을 더해 `recPoint`를 만들고, 고른 정렬 기준으로 줄 세워 `page`쪽의 20개를 준다. 기준 값이 같으면 `recPoint` 높은 순, 그것도 같으면 날마다 바뀌는 순서다.

예: Frostline Dominion은 취향 태그 5개가 다 겹쳐 80점, 좋아하는 회사의 개발작이라 20점으로 매칭 점수 100점이다. 50% 할인 중이라 가산점 5점이 붙어 추천 점수는 105점이다.

**안 될 때**

| 상태 | error | 언제 |
| --- | --- | --- |
| 400 | `BAD_USER_ID` | `userId`가 숫자가 아님 |
| 400 | `BAD_PRIORITY` | `priority`가 다섯 가지 중 하나가 아님 |
| 400 | `BAD_PAGE` | `page`가 1 이상의 정수가 아님 (0, 음수, 소수, 글자, 빈 값) |
| 400 | `BAD_ON_SALE_ONLY` | `onSaleOnly`가 `true`나 `false`가 아님 (`TRUE`, `1`, 빈 값, 두 번 보냄) |
| 400 | `BAD_MIN_DISCOUNT`, `BAD_MAX_DISCOUNT` | 할인율이 0~100 숫자가 아님 |
| 400 | `BAD_MIN_PRICE`, `BAD_MAX_PRICE` | 가격이 0 이상의 숫자가 아님 |
| 400 | `BAD_DISCOUNT_RANGE` | `minDiscount`가 `maxDiscount`보다 큼 |
| 400 | `BAD_PRICE_RANGE` | `minPrice`가 `maxPrice`보다 큼 |
| 400 | `ON_SALE_ONLY_REQUIRED` | 할인율이나 가격 범위를 보냈는데 `onSaleOnly=true`가 아님 |
| 404 | `USER_NOT_FOUND` | 그런 사용자가 없음 |
| 500 | `SERVER_ERROR` | 추천 SQL에 쓰려는 변수(`@only_discount` 말고)가 없거나 결과 칸이 빠짐, SET 줄이 잘못됨 |
| 501 | `NOT_IMPLEMENTED` | `onSaleOnly=true`인데 추천 SQL에 `@only_discount`가 없음. 지금 저장소 SQL이 그렇다. message는 "할인 중인 게임만 보기는 새 추천 SQL이 들어오면 쓸 수 있어요." |

400 검사는 이 순서로 한다: `priority`, `page`, `onSaleOnly`, 할인율과 가격의 값, 범위의 앞뒤, `onSaleOnly` 없는 범위. 앞에서 걸리면 뒤는 보지 않는다. 400 검사와 사용자 확인(404)을 모두 통과한 뒤에 501을 본다.

**화면 팁**

- "다른 게임 보기" 버튼은 `page`를 1씩 올려 다시 부른다. 마지막 쪽 다음에는 1쪽이 다시 온다. `total`이 20 이하면(한 쪽뿐) 버튼을 숨긴다.
- `count`가 0이면 `emptyReason`으로 안내를 고른다. `NO_TASTE`면 아직 취향을 알 수 없다는 안내와 함께 평가 좋은 할인 게임(`GET /deals?sort=rating&excludeOwnedBy={userId}`)을 대신 보여준다. `NO_MATCH`면 조건에 맞는 게임이 없다는 안내를 하고, 할인 조건을 걸었다면 조건을 넓혀 보라고 권한다. 보유 게임의 태그 정보가 DB에 아직 없을 때도 `NO_MATCH`가 나올 수 있다(플레이 기록은 있지만 취향 태그를 아직 모름).
- 추천 이유는 문장으로 풀어 쓴다. 예: "Iron Crown: Dominion(148시간)과 취향 태그 4개가 겹쳐요".
- 할인 중이 아니면 가격 정보가 없다. "Steam에서 보기" 버튼은 `https://store.steampowered.com/app/{appId}/`로 연결한다.
- `wishlisted`가 `true`면 "찜함" 표시를 단다. 이미 찜한 게임이 추천에 나온 것이라 "지금 사기 좋은 찜한 게임"으로 강조해도 된다.

**직접 해보기**: 브라우저 주소창에 `http://localhost:3000/users/1/recommendations?priority=DISCOUNT`를 넣는다. 할인 조건은 `http://localhost:3000/users/1/recommendations?onSaleOnly=true&minDiscount=50&maxPrice=20000`처럼 붙인다(할인 조건이 있는 추천 SQL일 때. 지금 저장소 SQL에서는 501이 온다).

## ④ 위시리스트: `GET /users/{userId}/wishlist`

사용자가 Steam 위시리스트에 담은 게임과 그 게임의 지금 할인을 준다. 할인 중인 게임이 위에 오고(할인율 높은 순), 그다음 할인 안 하는 게임이 이름 순으로 온다.

**보낼 것**

| 자리 | 꼭? | 뜻 | 예 |
| --- | --- | --- | --- |
| `{userId}` (주소 안) | 꼭 | 사용자 번호 | `1` |

**받는 것** (200). 아래는 7개 중 맨 앞과 맨 뒤만 적은 것이다.

```json
{
  "userId": 1,
  "count": 7,
  "onSaleCount": 6,
  "items": [
    {
      "appId": 9000430,
      "title": "Moonlit Oath",
      "titleKr": null,
      "supportsKr": null,
      "mature": null,
      "bannerUrl": null,
      "review": {"score": 86, "count": 2587},
      "deal": {"regularPrice": 16500, "salePrice": 3300, "discountRate": 80, "isLowest": true, "expiresAt": "2026-11-07T08:06:34.000Z", "dealUrl": "https://example.com/deals/kr/01907987-b1e7-7c9b-ae0a-0000935170bb"}
    },
    {
      "appId": 9000530,
      "title": "Tram City Builder",
      "titleKr": null,
      "supportsKr": null,
      "mature": null,
      "bannerUrl": null,
      "review": {"score": 85, "count": 2795},
      "deal": null
    }
  ]
}
```

| 칸 | 뜻 |
| --- | --- |
| `count` | 위시리스트 게임 수 |
| `onSaleCount` | 그중 지금 할인 중인 게임 수. "위시리스트 6개 할인 중" 같은 알림에 쓴다 |
| `appId`, `title`, `bannerUrl` | Steam 게임 번호, 이름, 배너 그림 주소(없으면 `null`) |
| `titleKr`, `supportsKr`, `mature` | 공통 "한국어 상점 정보". 모르면 `null` |
| `review`, `deal` | 공통 묶음. 없으면 `null` |

위시리스트는 ① 입장이나 ①-1 새로고침 때 Steam에서 불러온 것이다. Steam에서 바뀐 내용은 ①-1 새로고침을 부르거나, Steam에 마지막으로 물은 지 5분이 지나 다시 입장해야 반영된다. DB의 게임 목록(`game` 테이블)에 없던 게임도 입장할 때 이름과 평가를 받아 추가되지만, 태그와 할인 정보는 비어 있을 수 있다.

**안 될 때**

| 상태 | error | 언제 |
| --- | --- | --- |
| 400 | `BAD_USER_ID` | `userId`가 숫자가 아님 |
| 404 | `USER_NOT_FOUND` | 그런 사용자가 없음 |

**직접 해보기**: 브라우저 주소창에 `http://localhost:3000/users/1/wishlist`를 넣는다.

## ⑤ 할인 게임 목록: `GET /deals`

지금 한국 Steam에서 할인 중인 게임을 준다. 기본은 검증된 게임만, 할인율 높은 순으로 20개씩이다. 로그인 없이도 부를 수 있다. "할인 중"의 기준은 공통 `deal` 설명과 같아서, 할인율 0%인 할인과 이미 끝난 할인은 목록에도 `total`에도 들어가지 않는다. 할인은 서버가 1시간마다 ITAD에서 받아 덮어쓴다. 성인 게임(ITAD의 `mature`)의 할인도 받는다. ITAD는 따로 청하지 않으면 빼고 주므로 요청에 `mature=true`를 붙인다. 할인마다 ITAD가 준 성인 게임 여부를 `discounted_game.mature`에 저장한다(ITAD가 `true`나 `false`를 줄 때만 덮어씀). 목록은 기본으로 성인 게임을 거르지 않고, `hideMature=true`를 보내면 뺀다. 종료 시각(`expiresAt`)이 지난 할인은 갱신할 때마다 지우고, ITAD 목록에서 빠진 할인은 목록을 끝까지 받았을 때 지운다. 서버에 `ITAD_API_KEY`가 없으면 갱신하지 않아서 DB에 있던 할인을 그대로 쓰고, 서버를 켤 때 서버 창에 경고를 한 줄 남긴다(⑥ 게임 상세의 키 설명과 같은 한 줄).

**보낼 것** (모두 쿼리, 모두 안 보내도 됨)

| 쿼리 | 뜻 | 기본값 | 예 |
| --- | --- | --- | --- |
| `sort` | 순서. `discount` 할인율 높은 순, `price` 할인가 낮은 순, `ending` 마감 임박 순(끝나는 날을 모르면 맨 뒤. 이미 끝난 할인은 목록에 없다), `rating` 평점 높은 순 | `discount` | `price` |
| `limit` | 한 번에 받을 개수, 1~100 | `20` | `10` |
| `offset` | 앞에서 건너뛸 개수 | `0` | `20` |
| `q` | 이름(`title`)이나 한국어 상점 이름(`titleKr`)에 이 글자가 들어간 게임만. 대소문자를 가리지 않고, `%`·`_`도 글자 그대로 찾는다. 앞뒤 공백을 뗀 뒤 1~100자 | 없음 | `frost`, `토탈워` |
| `tag` | 이 태그가 붙은 게임만. 대소문자는 가리지 않는다. 비었거나 공백뿐이면(`tag=`, `tag=%20`) 안 보낸 것으로 본다. 없는 태그는 0개다 | 없음 | `Strategy` |
| `maxPrice` | 할인가가 이 값(원) 이하인 게임만 | 없음 | `20000` |
| `minDiscount` | 할인율이 이 값(%) 이상인 게임만, 0~100 | 없음 | `50` |
| `excludeOwnedBy` | 이 사용자(`userId`)가 가진 게임은 뺀다 | 없음 | `1` |
| `userId` | 이 사용자가 가진 게임인지(`owned`), 위시리스트에 담은 게임인지(`wishlisted`) 항목마다 알려 준다. `excludeOwnedBy`와 같이 보내도 된다 | 없음 | `1` |
| `all` | `true`면 검증 기준을 거치지 않고, DB 게임 목록에 없는 할인 상품(DLC·묶음 등)까지 전부 | `false` | `true` |
| `koreanOnly` | `true`면 한글을 지원하는 게임(`supportsKr`가 `true`)만. 한글 지원을 모르는 게임(`null`)도 빠진다. `true`가 아니면 끈다(`all`과 같은 규칙) | `false` | `true` |
| `hideMature` | `true`면 성인 게임(`mature`가 `true`)을 뺀다. 성인 게임인지 모르는 게임(`null`)은 남는다. `true`가 아니면 끈다(`all`과 같은 규칙) | `false` | `true` |

`sort` 값은 표에 적힌 소문자 그대로 보낸다. 순서가 같은 게임끼리는 `discount`는 싼 순, `price`는 할인율 높은 순, `rating`은 리뷰 많은 순으로 놓고, 마지막으로 ITAD 번호 순으로 놓는다. 그래서 페이지를 넘겨도 순서가 흔들리지 않는다.

`q`로 찾는 이름은 응답의 `title`, `titleKr`과 같은 값이다(DB 게임의 값, 없으면 할인 정보의 값). 둘 중 하나에만 들어 있어도 나온다. 예를 들어 `q=토탈워`는 `titleKr`이 "토탈워: 워해머 3"인 Total War: WARHAMMER III를 찾는다. 다른 조건과 같이 쓸 수 있다.

`koreanOnly`와 `hideMature`가 보는 값도 응답의 `supportsKr`, `mature`와 같다. `game`의 값이 있으면 그 값이고, 없으면 할인 표의 값이다. `all=true`에서 DB 게임 목록에 없는 상품은 할인 표의 값만 본다. `total`도 같은 조건으로 센다.

페이지는 `limit`과 `offset`으로 나눈다. 한 쪽에 20개라면 1쪽은 `offset=0`, 2쪽은 `offset=20`, 3쪽은 `offset=40`이다. `offset + limit`이 `total` 이상이면 마지막 쪽이다.

**받는 것** (200). 아래는 `/deals?limit=2`의 결과 2개 중 첫 번째만 적은 것이다.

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
      "deal": {"regularPrice": 16500, "salePrice": 1650, "discountRate": 90, "isLowest": false, "expiresAt": "2026-11-05T17:06:34.000Z", "dealUrl": "https://example.com/deals/kr/0190f59e-cda8-7bc0-a056-0000b8ab03a8"},
      "owned": null,
      "wishlisted": null
    }
  ]
}
```

| 칸 | 뜻 |
| --- | --- |
| `total` | 조건에 맞는 전체 개수(`q`를 보내면 검색 결과 수). 페이지 수를 계산할 때 쓴다 |
| `limit`, `offset`, `sort` | 서버가 실제로 쓴 값. limit이 100을 넘으면 100, 0이거나 숫자가 아니면 20, offset이 숫자가 아니면 0으로 바뀌어 있다 |
| `appId` | Steam 게임 번호. `all=true`일 때는 DB 게임 목록에 없는 상품이면 `null` |
| `itadId` | 할인 정보를 준 사이트(ITAD)의 게임 번호. 화면에서는 안 써도 된다 |
| `title`, `bannerUrl` | 이름, 배너 그림 주소(DB에 없으면 할인 정보의 그림, 그것도 없으면 `null`) |
| `titleKr`, `supportsKr`, `mature` | 공통 "한국어 상점 정보". `title`처럼 DB 게임의 값이 없으면 할인 정보의 값이다. 둘 다 없으면 `null` |
| `type` | 상품 종류(`game`, `dlc` 등). 모르면 `null` |
| `review` | 공통 `review`. 없으면 `null` |
| `tags` | 태그 이름 목록(가나다 순). 없으면 `[]` |
| `deal` | 공통 `deal`. 이 목록에서는 항상 있다 |
| `owned` | `userId`를 보냈으면 그 사용자가 가진 게임이면 `true`, 아니면 `false`. 없는 사용자면 모두 `false`. `userId`를 안 보냈으면 `null` (⑥ 게임 상세와 같은 규칙) |
| `wishlisted` | `owned`와 같은 규칙으로, 그 사용자의 위시리스트에 있는 게임이면 `true`. 없는 사용자면 모두 `false`, `userId`를 안 보냈으면 `null`. `appId`가 `null`인 상품은 `false` |

**서버가 하는 일** (백엔드용): `owned`와 `wishlisted`는 이번 쪽 게임들에 대해 `owned_game`, `wishlist` 표를 쿼리 한 번씩으로 읽어 정한다(`shapes.ts`의 `ownedAmong`, `wishlistedAmong`). 게임마다 따로 묻지 않는다.

**빈 줄 채우기** (백엔드용, `dealRefresh.ts`의 `fillStoreBlanks`): 할인 갱신이 한 차례 끝날 때마다, 곧 삭제 다음에 한다. 끝까지 받았든 중간에 멈췄든 똑같이 하고, 갱신의 "도는 중" 표시 안에서 돌아서 두 차례가 겹치지 않는다.

1. `mature` 맞추기: ITAD 게임 번호로 이어진 `game` 줄과 한국 할인 줄에서 한쪽이 `NULL`이면 다른 쪽 값으로 채운다.
2. 한국 할인 줄 중 `supports_kr`가 비었고 이어진 `game` 줄에 값이 있으면 `title_kr`, `description`, `supports_kr`를 복사한다.
3. 남은 한국 할인 줄은 ITAD에 Steam 앱 번호를 200개씩 묻고(`POST /lookup/shop/61/id/v1`) Steam 한국 상점에서 받아 저장한다. 앱 번호가 여러 개면 첫 번호를 쓴다.
4. `game` 줄 중 `supports_kr`가 빈 줄도 Steam 한국 상점에서 받아 저장한다. 게임 정보 대기열이 다시 받지 않는 오래된 게임을 채우려는 것이다. `itad_checked_at`은 바꾸지 않는다.
5. 서버 창의 갱신 결과 줄에 `채우지 못한 줄: 할인 N · 게임 N`을 붙인다.

상점에 없거나 실패한 줄은 비운 채 두고 다음 차례에 다시 본다. Steam 앱 번호가 없는 상품(ITAD가 `sub/`나 `bundle/`로만 아는 묶음 상품 등)은 3에서 채우지 못해서 매 차례 남는다. 2026-11-23 실제 DB에서 한 번 돌렸을 때 한국 할인 줄의 빈칸이 502줄에서 467줄, `game`의 빈칸이 323줄에서 8줄로 줄었고, 3.7초에 ITAD 요청 3번, Steam 요청 5번이 들었다. 남은 할인 467줄 중 457줄이 앱 번호가 없는 상품이었다.

**안 될 때**

| 상태 | error | 언제 |
| --- | --- | --- |
| 400 | `BAD_SORT` | `sort`가 네 가지 중 하나가 아님 |
| 400 | `BAD_SEARCH` | `q`가 비었거나 공백뿐이거나, 앞뒤 공백을 뗀 뒤 100자를 넘음 |
| 400 | `BAD_MAX_PRICE` | `maxPrice`가 숫자가 아님 |
| 400 | `BAD_MIN_DISCOUNT` | `minDiscount`가 0~100 숫자가 아님 |
| 400 | `BAD_USER_ID` | `excludeOwnedBy`나 `userId`가 숫자가 아님 |

**화면 팁**: 입장한 사용자라면 `userId`를 같이 보내고, `owned`가 `true`인 게임에 "보유" 배지를, `wishlisted`가 `true`인 게임에 "찜함" 표시를 단다. 가진 게임을 아예 빼고 싶으면 `excludeOwnedBy`를 쓴다. "한글 지원만", "성인 게임 숨기기" 체크 상자는 켰을 때만 `koreanOnly=true`, `hideMature=true`를 붙인다. `supportsKr`가 `null`인 게임에 "한글 미지원"을 달지 않는다(공통 "한국어 상점 정보").

**직접 해보기**: 브라우저 주소창에 아래를 넣는다. 더미 DB에서는 Strategy 태그, 2만 원 이하, 50% 이상 할인, 1번 사용자가 안 가진 게임이 싼 순으로 나오고 `total`은 6이다.

```
http://localhost:3000/deals?tag=Strategy&maxPrice=20000&minDiscount=50&excludeOwnedBy=1&sort=price
```

보유 표시를 보려면 아래를 넣는다. 더미 DB에서는 이름에 Dominion이 들어간 할인 게임 2개가 나오고, 1번 사용자가 가진 Iron Crown: Dominion만 `owned`가 `true`다.

```
http://localhost:3000/deals?q=dominion&userId=1
```

한국어 상점 정보 필터와 한글 이름 검색은 실제 DB에서 본다(더미 DB는 이 칸이 비어 있어서 `koreanOnly=true`면 0개다). 2026-11-23 실제 DB(빈 줄 채우기를 한 번 돌린 뒤)에서 아래 첫 줄은 `total`이 169에서 70으로, 둘째 줄은 1,996에서 1,881로 줄었고, 셋째 줄은 For Honor("포 아너")가 나왔다.

```
http://localhost:3000/deals?koreanOnly=true
http://localhost:3000/deals?all=true&hideMature=true
http://localhost:3000/deals?all=true&q=아너
```

## ⑥ 게임 상세: `GET /games/{appId}`

게임 하나의 자세한 정보(출시일, 태그, 개발사, 할인, 한국어 상점 정보와 짧은 소개)를 준다. 추천·할인·위시리스트·검색에서 게임을 누르면 부른다. `userId`를 같이 보내면 그 사용자가 이 게임을 가졌는지, 위시리스트에 담았는지, 그 사용자의 취향과 얼마나 맞는지(매칭 점수)도 알려준다.

**보낼 것**

| 자리 | 꼭? | 뜻 | 예 |
| --- | --- | --- | --- |
| `{appId}` (주소 안) | 꼭 | Steam 게임 번호 | `9000110` |
| `userId` (쿼리) | 아니요 | 사용자 번호. 보내면 `owned`, `wishlisted`, `match`가 채워진다. 없는 번호면 `owned`·`wishlisted`는 false, `match`는 `null` | `1` |

**받는 것** (200). `GET /games/9000110?userId=1`의 결과다.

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
  "deal": {"regularPrice": 38000, "salePrice": 19000, "discountRate": 50, "isLowest": false, "expiresAt": "2026-11-08T02:06:34.000Z", "dealUrl": "https://example.com/deals/kr/01909551-5102-754f-b3f7-0000cc623a9b"},
  "owned": false,
  "wishlisted": false,
  "match": {
    "recPoint": 105,
    "matchPoint": 100,
    "tagPoint": 80,
    "companyPoint": 20,
    "discountBonus": 5,
    "reasons": {
      "matchedTags": ["Strategy(1위)", "Resource Management(2위)", "4X(3위)", "Turn-Based(4위)", "Survival(5위)"],
      "similarOwned": "Iron Crown: Dominion · 148시간 · 겹치는 취향 태그 4개",
      "recentOwned": "콜드 하버 생존기 · 최근 2주 6시간",
      "favoriteCompany": "Ironleaf Studio · 개발사 · 내 플레이 2위 회사"
    }
  }
}
```

| 칸 | 뜻 |
| --- | --- |
| `titleKr`, `supportsKr`, `mature` | 공통 "한국어 상점 정보". 모르면 `null` |
| `type` | 상품 종류. 보통 `game`. 모르면 `null` |
| `releaseDate` | 출시일(날짜). 모르면 `null` |
| `bannerUrl` | 배너 그림 주소. 없으면 `null` |
| `storeUrl` | Steam 상점 페이지 주소. 항상 있다 |
| `description` | 한국 Steam 상점의 짧은 소개(글자). 한국어 소개가 없는 게임은 영어 소개다. 모르면 `null`. 이 API에만 있고 목록 API에는 없다. DB에 `&amp;`처럼 HTML 표기로 들어 있어도 서버가 글자로 되돌려 준다(`&amp; &lt; &gt; &quot; &#39; &apos;`와 `&#숫자;`, `&#x16진수;`). DB 값은 바꾸지 않는다 |
| `review` | 공통 `review`. 없으면 `null` |
| `verified` | 검증된 게임(긍정 80% 이상, 리뷰 500개 이상)이면 `true` |
| `tags` | 태그 이름 목록(가나다 순). 없으면 `[]` |
| `developers`, `publishers` | 개발사, 배급사 이름 목록. 없으면 `[]` |
| `deal` | 공통 `deal`. 할인 중이 아니면 `null` |
| `owned` | 이 사용자가 가진 게임이면 `true`. `userId`를 안 보냈으면 `null` |
| `wishlisted` | 위시리스트에 있으면 `true`. `userId`를 안 보냈으면 `null` |
| `match` | 이 사용자에게 이 게임의 매칭 점수와 추천 이유. ③ 맞춤 추천 항목과 같은 이름, 같은 규칙의 `recPoint`·`matchPoint`·`tagPoint`·`companyPoint`·`discountBonus`·`reasons`다. 가진 게임이나 검증 기준에 못 미치는 게임도 준다. ⑨ 내 게임의 `matchPoint`와 같은 계산이다. `userId`를 안 보냈거나, 없는 사용자이거나, 취향을 아직 모르면(취향 태그가 0개) `null`. 추천 SQL이 이 게임에서 DB 오류를 낼 때도(예: Steam 평점 50% 미만 게임) 상세는 그대로 주고 `match`만 `null` |

`match`는 ③과 같은 계산이라, ③에 나온 게임이면 그 항목의 점수·이유와 같다. ③과 달리 50점 미만이어도 준다.

**서버가 하는 일** (백엔드용)

1. `game`에 있고 게임 정보를 받은 지 7일 안이면 DB에 있는 값을 그대로 준다.
2. `game`에 있는데 게임 정보를 받은 적이 없거나(`itad_checked_at`이 비었음) 받은 지 7일이 넘었으면, ITAD와 Steam 한국 상점에서 다시 받아 고친 뒤 준다. 실패하면 있던 값으로 준다(오류 아님). `itad_checked_at`은 ITAD와 Steam 상점 정보를 받은 시각이다.
3. `game`에 없으면 ITAD에서 찾아 `game`·태그·회사에 넣은 뒤 준다. ITAD에도 없는 게임이면 404 `GAME_NOT_FOUND`, ITAD 호출이 실패하면 502 `ITAD_ERROR`.
4. 게임 정보 받기는 `db/collect.mjs`와 같은 규칙이다. ITAD 번호가 비었으면 Lookup으로 먼저 찾고, 다른 게임이 이미 쓰는 번호면 연결하지 않는다. 번호가 있는 게임을 다시 받을 때(7일 갱신)도 Lookup으로 번호를 다시 확인해서, 아무도 안 쓰는 다른 번호면 새 번호로 바꾸고 그 번호로 받는다. ITAD가 `null`을 주거나, 다른 게임이 쓰는 번호이거나, Lookup이 실패하면 있던 번호로 받는다. 그다음 ITAD 게임 정보로 이름·종류·출시일·배너를 고치고, 리뷰는 ITAD가 Steam 리뷰를 줄 때만, `mature`는 ITAD가 `true`나 `false`를 줄 때만 덮어쓴다. 같은 때 Steam 한국 상점 정보(`title_kr`, `description`, `supports_kr`)를 받아 같은 UPDATE에서 고친다. Steam은 트랜잭션을 열기 전에 묻는다. Steam 상점에 없거나 Steam이 실패하면 세 칸은 그대로 두고 서버 창에 경고 한 줄(`Steam 상점 정보 못 받음 …`)만 남긴다. 게임 정보 받기 전체는 실패가 아니다. 태그와 개발사·배급사는 지우고 다시 넣는다. 한 트랜잭션 안에서 한다. 새 네 칸은 매칭 점수에 쓰이지 않아서, 바뀌어도 ⑨ 내 게임의 점수 기억을 지우지 않는다.
5. ITAD가 없는 게임이라고 하면(Lookup이 `null`이거나 게임 정보가 404) 확인한 시각과 Steam 한국 상점 정보만 남기고 7일 뒤 다시 확인한다. ITAD가 대답하지 않거나 429·5xx를 주면 아무것도 바꾸지 않고 다음에 다시 한다.
6. `userId`를 보내면, 1~3이 끝난 뒤(새로 받은 태그·회사가 들어간 뒤) `03_recommend.sql`을 이 사용자와 이 게임 하나로(`@app`) 실행해 `match`를 만든다. 결과의 `taste_tags`가 0이면 `null`이다. 이 계산에서 DB 오류(MySQL 오류 번호가 있는 오류)가 나면 서버 창에 안내 블록(어디: `게임 상세 매칭 점수: 사용자 … · 게임 …`, 무엇: 오류 번호와 원인, 해결)을 남기고 `match`만 `null`로 준다. 1690은 할 일이 없는 알려진 문제라 제목이 "서버 알림"이다. 같은 원인이 1분 안에 또 나면 블록은 다시 찍지 않고 1분마다 더 난 횟수만 한 줄로 남긴다. 평점 칸이 부호 없는 수라서 Steam 평점이 50% 미만인 게임은 보정 평점을 구하다 오류 1690이 난다. SQL 파일에 변수나 결과 칸이 없거나 SET 줄이 잘못된 것처럼 설정이 잘못된 경우는 500 `SERVER_ERROR`다.

서버는 켜져 있는 동안 같은 규칙으로 게임 정보를 채운다(게임 정보 대기열). 1분마다 확인하고, ① 입장하기가 보유 게임을 새로 불러오면 바로 시작한다. 먼저 게임 정보를 아직 받지 않은 게임(`itad_checked_at`이 빔)을 보유 게임 중 플레이시간이 긴 게임부터 받고, 그다음 누가 가진 게임 중 받은 지 7일이 넘은 게임을 플레이시간이 긴 순으로, 마지막으로 위시리스트에 있는 게임 중 받은 지 7일이 넘은 게임을 다시 받는다. 다시 받을 때는 위 4처럼 ITAD 번호도 다시 확인한다. 아무도 갖지 않았고 위시리스트에도 없는 게임은 이 API를 부를 때만 다시 받는다(위 2). 다만 그런 게임도 `supports_kr`가 비어 있으면 ⑤의 빈 줄 채우기가 1시간마다 Steam 한국 상점 정보를 채운다. ③ 추천에 쓰는 태그·회사도 이 작업이 채운다. 대기열은 한 차례가 끝나면 서버 창에 요약 한 줄(`게임 정보 대기열: N개 (받음 · ITAD에 없음 · 실패 · Steam 정보 못 받음 N)`)을 남긴다.

서버에 `ITAD_API_KEY`가 없으면 ITAD에 묻지 않는다. `game`에 있는 게임은 DB 값 그대로 주고, 없는 게임은 404 `GAME_NOT_FOUND`다. 게임 정보 대기열과 ⑤의 할인 갱신도 돌지 않는다. 그래서 입장이나 새로고침으로 새로 들어온 게임은 태그가 없어서 ⑨ 내 게임의 매칭 점수와 ③ 추천에 쓰이지 않는다. 이때 서버를 켜면 서버 창에 경고 한 줄(`ITAD_API_KEY가 없어서 게임 정보 받기(태그·회사)와 할인 갱신을 하지 않음. 새로 들어온 게임은 태그가 없어 내 게임 점수와 추천에 쓰이지 않음`)이 한 번 남는다. 키가 있으면 남지 않는다.

**안 될 때**

| 상태 | error | 언제 |
| --- | --- | --- |
| 400 | `BAD_APP_ID` | `appId`가 숫자가 아님 |
| 400 | `BAD_USER_ID` | `userId`가 숫자가 아님 |
| 404 | `GAME_NOT_FOUND` | DB에도 ITAD에도 없는 게임 (서버에 ITAD 키가 없으면 DB에 없는 게임) |
| 502 | `ITAD_ERROR` | DB에 없는 게임을 ITAD에서 받다가 ITAD가 대답하지 않거나 오류를 줌 |

**화면 팁**: `owned`가 `true`면 "이미 가진 게임" 표시를 하고 사러 가기 버튼을 숨긴다. 할인 중이면 `deal.dealUrl`, 아니면 `storeUrl`로 보낸다. `description`은 서버가 HTML 표기를 글자로 되돌려 준 것이라 `<`, `&` 같은 글자가 그대로 올 수 있다. 글자로 보여 주고 HTML로 넣지 않는다(React는 `{description}`처럼 넣으면 글자로 보여 준다. `dangerouslySetInnerHTML`은 쓰지 않는다).

**직접 해보기**: 브라우저 주소창에 `http://localhost:3000/games/9000110?userId=1`을 넣는다.

## ⑦ 질문하기: `POST /users/{userId}/ask`

사용자가 우리말로 물은 질문을 AI(LLM)가 SQL로 바꾸고, 서버가 읽기 전용 DB 계정(`nl2sql`)으로 실행해 표로 돌려준다. 화면의 "자연어 질문" 탭이 부른다. 질문을 SQL로 바꾸고 검사하고 실행하는 일은 `llm` 폴더의 NL2SQL 모듈이 하고, 백엔드는 요청을 검사해 모듈에 넘기고 결과를 아래 모양으로 바꾼다. 결과 표에서 게임을 찾을 수 있으면 화면이 게임 카드로 그릴 수 있게 `games`도 함께 준다.

답할 수 있는 것은 우리 DB에 있는 것뿐이다. 게임, 태그, 개발사·배급사, 한국 할인, 그리고 이 사용자의 보유 게임과 위시리스트다. 다른 사용자의 데이터는 볼 수 없고, DB를 바꾸는 질문(지우기, 고치기)은 실행하지 않는다.

서버에 AI 설정이 없거나 nl2sql 계정의 DB 설정이 끝나지 않았으면 501 `NOT_IMPLEMENTED`가 온다. 켜는 법은 아래 "서버에서 켜는 법"에 있다.

**보낼 것**

| 자리 | 꼭? | 뜻 | 예 |
| --- | --- | --- | --- |
| `{userId}` (주소 안) | 꼭 | 사용자 번호. 질문의 "내 게임", "내 위시리스트"는 이 사용자의 것이다 | `1` |
| `question` (요청 본문, JSON) | 꼭 | 질문 (글자). 앞뒤 공백을 뗀 뒤 1~300자. 한글 한 글자는 1자로 센다(이모지는 하나가 2자) | `"내가 가장 오래 한 게임 5개"` |

요청 머리말에 `Content-Type: application/json`이 꼭 있어야 한다. 머리말이 없거나 `question`을 숫자로 보내면 `QUESTION_REQUIRED`가 온다.

**받는 것** (200). 더미 DB에서 1번 사용자가 "내가 가장 오래 한 게임 5개"를 물었을 때의 결과다. `message`와 `sql`은 AI가 만들어서 같은 질문이라도 조금씩 다를 수 있다. 게임을 고르는 질문이라 SQL의 `SELECT`에 `g.steam_app_id`가 들어 있고, `games`는 그 칸의 Steam 앱 번호로 찾았다. `games`는 5개 중 첫 번째만 적었다.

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
      "matchPoint": 86
    }
  ]
}
```

| 칸 | 뜻 |
| --- | --- |
| `question` | 받은 질문 (앞뒤 공백을 뗀 것) |
| `message` | AI가 이 SQL로 무엇을 찾았는지 적은 한 줄 |
| `sql` | 실제로 실행한 SQL. AI가 `LIMIT`을 안 붙였으면 서버가 줄을 바꿔 `LIMIT 100`을 붙인 모양이다 |
| `columns` | 결과 표의 칸 이름 목록. SQL에 적힌 이름(`AS` 뒤의 이름)이다 |
| `rows` | 결과 표의 줄 목록, 최대 100줄. 줄 하나는 `columns` 순서대로 값이 든 목록이다. 값은 글자, 숫자, `null` 중 하나다. 날짜와 시각은 DB에 적힌 그대로 글자로 온다(`"2015-01-01"`, `"2026-11-12 12:23:33"`). 찾은 것이 없으면 `[]` |
| `games` | 결과 표에서 찾은 게임의 카드 목록. 항목 모양은 ⑧ 게임 검색의 DB 결과 항목(`appId`, `itadId`, `title`, `titleKr`, `supportsKr`, `mature`, `type`, `bannerUrl`, `review`, `tags`, `deal`, `verified`, `storeUrl`, `owned`, `wishlisted`)에 `matchPoint`가 맨 뒤에 하나 더 붙은 것이다. `titleKr`, `supportsKr`, `mature`는 공통 "한국어 상점 정보"다. `owned`와 `wishlisted`는 질문한 사용자 기준이라 늘 `true`나 `false`다. 같은 게임은 한 번만, 결과 줄에 처음 나온 순서대로 온다. 찾지 못하면 `[]` |
| `games[].matchPoint` | 질문한 사용자의 매칭 점수(0~100 정수). ⑥ 게임 상세의 `match.matchPoint`와 같은 계산이라 같은 게임이면 같은 값이다(⑨ 내 게임의 `matchPoint`와도 같다). 아직 취향을 알 수 없으면(취향 태그 0개) `null`. 추천 SQL이 그 게임에서 DB 오류를 내면(예: Steam 평점 50% 미만 게임) 그 게임만 `null`이고 목록은 그대로 온다. 점수 구하기 자체가 실패하면 모든 카드의 `matchPoint`가 `null`이고 질문의 답과 카드는 그대로 온다. 카드마다 ⑥을 따로 불러 점수를 채우지 않아도 된다 |

SQL에 같은 칸 이름이 두 번 나오면(예: `g.title`과 `d.title`) `columns`에도 `"title"`이 두 번 오고, 두 칸에는 같은 값(뒤 칸의 값)이 들어간다. 모듈이 결과를 칸 이름으로 받기 때문이다.

**게임 카드(`games`)를 찾는 규칙**

1. `columns`에 `steam_app_id`, `app_id`, `appid` 중 하나가 있으면(대소문자 무시, 여럿이면 이 순서의 앞쪽 이름, 같은 이름이 둘이면 앞의 칸) 줄마다 그 값을 Steam 앱 번호로 쓴다. 양의 정수로 바꿀 수 있는 값(숫자 `620`, 글자 `"620"`)만 쓰고, 그 밖의 값인 줄은 건너뛴다.
2. 그런 칸이 없으면 `games`는 `[]`다. `title` 칸이 있어도 제목으로는 찾지 않는다. 같은 제목의 게임이 둘 이상일 수 있어서다. 할인 표(`discounted_game`)만 읽은 결과처럼 Steam 앱 번호가 없는 표도 그렇다.

`game` 표에 없는 Steam 앱 번호는 빠진다.

**게임을 고르는 질문이면 AI의 SQL이 `SELECT`에 `g.steam_app_id`를 넣어야 카드가 나온다. 없으면 `games`는 `[]`이고 화면은 표로 보여 준다.** "내가 가장 오래 한 게임 5개"처럼 게임 목록을 묻는 질문이 그렇다. "내 게임은 몇 개야?"처럼 개수나 합계를 묻는 질문은 게임 번호가 필요 없다. AI에게 주는 설명(llm 폴더)에 이 규칙을 넣는 일은 LLM 팀이 맡는다.

**서버가 하는 일** (백엔드용)

1. 사용자 번호와 `question`을 검사하고, 그 사용자가 있는지 본다.
2. AI 설정을 확인한다. `LLM_API_KEY`나 `NL2SQL_DB_PASSWORD`가 비었거나, `NL2SQL_DB_USER`가 비었거나 백엔드 계정(`DB_USER`)과 같으면 501로 답한다. 설정이 다 있으면 `llm` 폴더를 처음 한 번 불러온다. 서버를 켤 때는 불러오지 않아서, `llm` 폴더의 패키지가 설치되지 않았어도 서버와 다른 API는 그대로 되고 질문하기만 501로 답한다. 무엇 때문인지는 서버 창에만 남긴다. AI와 nl2sql 계정의 연결은 첫 질문 때 한 번 만들고 다시 쓴다.
3. 같은 사용자가 같은 질문(앞뒤 공백을 뗀 글자가 같음)을 또 보냈는지 본다. 질문하기 버튼을 두 번 누르거나 같은 질문을 바로 다시 보내도 AI를 다시 부르지 않게 하려는 것이다.
   - 같은 질문을 처리하는 중이면 AI를 다시 부르지 않고 진행 중인 결과를 같이 준다. 그 결과가 실패면 같은 실패를 준다.
   - 1분 안에 성공(200)한 같은 질문이 있으면 그 결과를 그대로 준다. 그래서 1분 안에는 그사이 DB가 바뀌었어도 같은 표가 온다.
   - 실패(422, 502, 504, 500)는 기억하지 않아서, 다시 보내면 AI에 다시 묻는다.
   - 기억은 사용자마다 따로이고, 서버 메모리에 질문 200개까지 둔다. 넘거나 1분이 지난 것은 오래된 것부터 지운다. 서버를 다시 켜면 비워진다.
   - 이때 서버 창의 한 줄에 `1분 안 같은 질문의 기억한 결과 · AI 0번` 또는 `처리 중인 같은 질문의 결과를 함께 받음 · AI 0번`이 붙는다.
4. 태그 이름 목록을 nl2sql 계정으로 읽는다. AI가 태그 이름을 정확히 쓰게 하려고 AI에게 주는 설명에 넣는다. 태그는 하루에 몇 개 늘까 말까라서 10분 동안 기억해 두고 다시 쓴다. 여기서나 다음 단계에서 nl2sql 계정의 DB 설정 문제가 드러나면 MySQL 오류 번호로 가려 501로 답한다(아래 "nl2sql 계정 설정 문제").
5. `llm` 모듈의 `askQuestion`에 질문, 사용자 번호, 나라(`KR`), 태그 목록을 넘긴다. 모듈이 하는 일은 이렇다.
   - AI에게 표 구조와 규칙과 질문을 주고 `{answerable, sql, reason}`을 받는다. AI가 답할 수 없다고 하면 여기서 끝난다(422 `UNANSWERABLE`).
   - 검사기로 SQL을 검사한다. `LIMIT`이 없으면 `LIMIT 100`을 붙인다.
   - nl2sql 계정 연결에서 `SET @app_uid = 사용자 번호` → 3초 제한 → SQL 한 문장 → `SET @app_uid = NULL` 순서로 실행한다.
   - 검사나 실행에서 실패하면 그 오류를 AI에게 알려 주고 한 번 더 만든다. 그래서 많아야 2번 시도한다. AI 서비스 자체의 오류는 다시 묻지 않는다.
6. 결과를 위 모양으로 바꿔 준다. 실패했으면 마지막 시도가 어느 단계에서 실패했는지로 오류 코드를 고른다(아래 "안 될 때").
7. 성공했으면 결과 표에서 게임을 찾아 `games`를 만든다(위 "게임 카드를 찾는 규칙"). 이 조회는 AI의 SQL이 아니라 백엔드가 정해 둔 SQL(`backend/src/gameCards.ts`)이고, Steam 앱 번호만 `?` 자리에 값으로 넣어 백엔드 계정으로 읽는다. Steam 앱 번호 칸이 없으면 DB에 묻지 않고 `games`를 `[]`로 준다. 3번의 기억은 모듈의 결과만 기억하고, `games`는 기억한 결과를 쓸 때도 요청마다 새로 읽어서 할인과 위시리스트 상태가 늘 지금 것이다. 이 조회가 DB 오류로 실패하면 질문의 답은 그대로 주고 `games`만 `[]`로 주며, 서버 창의 한 줄에 `게임 카드 읽기 실패(DB 오류 번호)`를 붙인다.
   카드가 1개 이상이면 카드마다 `matchPoint`를 붙인다. ⑨ 내 게임과 같은 함수(`backend/src/matchPoints.ts`의 `matchPointsOf`)로 `03_recommend.sql`을 게임 하나씩(`@app`) 실행해 구하고, 사용자 번호와 Steam 앱 번호는 SQL 변수에 `?` 자리로 넣는다. 점수는 ⑨와 같은 사용자별 기억(10분, 지우는 때도 ⑨와 같음)을 함께 써서 처음 보는 게임만 새로 구한다. 카드처럼 3번의 기억에는 넣지 않고 요청마다 새로 붙인다. 점수 구하기가 실패하면 답과 카드는 그대로 주고 모든 `matchPoint`를 `null`로 주며, 서버 창의 한 줄에 `매칭 점수 구하기 실패(까닭)`를 붙인다.
8. 요청마다 서버 창에 한 줄을 남긴다. 사용자 번호, 결과, 시도 횟수, AI 시간, DB 시간, 실패한 단계와 오류, 게임 카드 수다. 예: `질문하기 · 사용자 1 · 200 · 결과 ok · 시도 1번 · LLM 1911ms · DB 4ms · 게임 카드 5개 (steam_app_id 칸) · 매칭 점수 붙인 카드 5/5개 31ms · 전체 1950ms`. 매칭 점수는 점수가 `null`이 아닌 카드 수/전체 카드 수와 점수 구하는 데 걸린 시간이다. 처음 보는 게임의 점수를 새로 구했으면 그 앞에 `내 게임 매칭 점수: 사용자 1 · 게임 N개 계산 · Nms` 줄이 따로 찍힌다(⑨와 같은 줄). Steam 앱 번호 칸이 없으면 `게임 카드 0개 (Steam 앱 번호 칸이 없음)`이 붙고 매칭 점수 부분은 없다. AI 서비스의 오류 원문은 서버 창에만 남기고 화면에는 보내지 않는다. 그 줄에 키나 비밀번호 값이 섞이면 `(LLM_API_KEY 값)`처럼 이름으로 바꿔 가린다.

**nl2sql 계정 설정 문제** (백엔드용). 태그 이름 읽기(4번)와 `askQuestion`(5번)이 던진 오류 중 아래 MySQL 오류 번호는 501 `NOT_IMPLEMENTED`로 답한다. 화면 message는 "질문하기는 서버의 DB 설정이 끝나지 않아서 아직 쓸 수 없어요."이고, 서버 창에는 까닭과 오류 번호만 남긴다(계정 이름이나 비밀번호 같은 값은 적지 않는다).

| 오류 번호 | 어디서 | 서버 창의 까닭 |
| --- | --- | --- |
| 1045, 1044 | 4번, 5번 | `nl2sql 계정으로 DB에 접속하지 못함(오류 번호 1045). .env의 NL2SQL_DB_USER·NL2SQL_DB_PASSWORD가 db/04_nl2sql_setup.sql로 만든 계정과 같은지 확인` |
| 1142, 1143, 1146 | 4번(태그 이름 읽기)만 | `nl2sql 계정의 권한이나 뷰가 없음(오류 번호 1146). db/04_nl2sql_setup.sql을 다시 실행` |

모듈이 시도 기록으로 다루는 실행 오류(AI의 SQL이 없는 칸을 읽는 등, 422 `SQL_FAILED`)와 그 밖의 오류는 그대로다.

**AI가 만든 SQL을 막는 세 겹** (백엔드용). AI가 실수하거나 누가 질문으로 속이려 해도, 다른 사용자의 데이터를 보거나 DB를 바꾸지 못하게 세 겹으로 막는다. 한 겹이 뚫려도 다음 겹이 막는다.

| 겹 | 어디 | 막는 것 |
| --- | --- | --- |
| 1. 검사기 | `llm/src/validate.ts` | 문장 하나의 SELECT(또는 WITH … SELECT)만 통과시킨다. 허락한 8개 표·뷰(`my_owned_game`, `my_wishlist`, `game`, `discounted_game`, `tag`, `game_tag`, `company`, `game_company`)만 읽게 하고, `@`가 들어 있으면 거부한다 |
| 2. nl2sql 계정의 권한 | `db/04_nl2sql_setup.sql` | 이 계정은 위 8개를 읽기(SELECT)만 할 수 있다. 검사기를 빠져나간 SQL이 있어도 지우기·고치기와 `steam_user`, `owned_game`, `wishlist` 읽기는 DB가 거부한다 |
| 3. `my_*` 뷰와 시간 제한 | `db/04_nl2sql_setup.sql` | `my_owned_game`과 `my_wishlist`는 서버가 넣은 `@app_uid`(요청한 사용자 번호)의 줄만 보여 준다. AI의 SQL에는 `@`를 쓸 수 없어서 이 번호를 바꿀 수 없다. 3초가 넘는 SELECT는 MySQL이 끊는다 |

백엔드에는 AI의 SQL을 백엔드 계정(모든 표를 읽고 쓰는 계정)으로 실행하는 길이 없다. `backend/src/ask.ts`는 백엔드 계정의 연결(`db.ts`)을 가져오지 않고, `NL2SQL_DB_USER`가 `DB_USER`와 같으면 실행하지 않고 501로 답한다. 질문하기가 백엔드 계정으로 읽는 것은 다른 파일에 정해 둔 SQL 세 가지뿐이다. 사용자가 있는지(`users.ts`의 `findUserSummary`, 사용자 번호를 넣음), 게임 카드(`gameCards.ts`, 결과 표에서 꺼낸 Steam 앱 번호를 넣음), 매칭 점수(`matchPoints.ts`가 `recommendSql.ts`로 `03_recommend.sql`을 실행, 사용자 번호와 카드의 Steam 앱 번호를 넣음)이고, 값은 모두 `?` 자리에만 들어간다.

**서버에서 켜는 법** (백엔드용)

1. root로 `db/04_nl2sql_setup.sql`을 실행한다(01, 02 다음). 결과 표에 나온 `generated password`를 복사해 둔다. 다시 실행하면 계정을 새로 만들고 비밀번호도 바뀐다.
2. `backend/.env`에 `NL2SQL_DB_USER=nl2sql`, `NL2SQL_DB_PASSWORD=복사한 값`(따옴표 없이 그대로), `LLM_API_KEY=AI 서비스의 키`를 넣는다. `LLM_PROVIDER`와 `LLM_MODEL`은 비우면 Gemini의 기본 모델이다. 같은 이름의 줄이 두 개면 아래 줄이 쓰이므로 한 줄만 둔다. MySQL이 만드는 비밀번호에는 `#`, 따옴표, 빈칸이 없어서 따옴표가 필요 없다.
3. 백엔드를 껐다 켠다. 설정은 서버를 켤 때 읽는다.

`llm` 폴더의 패키지는 backend 폴더에서 `npm install`을 하면 함께 설치된다. 따로 할 일은 없다. 빼먹으면 질문하기만 501이고, 서버 창에 `llm 폴더 패키지가 설치되지 않음`이 남는다.

**안 될 때**

| 상태 | error | 언제 | message (화면에 그대로 보여도 되는 문장) |
| --- | --- | --- | --- |
| 400 | `BAD_USER_ID` | `userId`가 숫자가 아님 | 사용자 번호(userId)는 숫자여야 합니다. |
| 400 | `BAD_JSON` | 요청 본문이 올바른 JSON이 아님 | 요청 본문이 올바른 JSON이 아닙니다. |
| 400 | `QUESTION_REQUIRED` | `question`이 없거나, 글자가 아니거나, 공백뿐임 | question에 질문을 글자로 넣어 주세요. |
| 400 | `QUESTION_TOO_LONG` | 앞뒤 공백을 뗀 질문이 300자를 넘음 | 질문은 300자까지 쓸 수 있어요. |
| 404 | `USER_NOT_FOUND` | 그런 사용자가 없음 | 그런 사용자가 없습니다. /enter로 먼저 입장하세요. |
| 422 | `UNANSWERABLE` | AI가 우리 DB로는 답할 수 없다고 함. 다른 사용자의 데이터, DB를 바꾸는 질문, DB에 없는 정보(리뷰 글 등)를 물었을 때 | AI가 준 까닭. 예: "다른 사용자의 데이터는 조회할 수 없습니다." |
| 422 | `UNSAFE_SQL` | AI가 만든 SQL이 마지막 시도에서도 검사기를 통과하지 못해 실행하지 않음 | AI가 만든 SQL이 안전 검사를 통과하지 못해서 실행하지 않았어요. 질문을 조금 바꿔 다시 해 보세요. |
| 422 | `SQL_FAILED` | SQL을 마지막 시도에서도 실행하지 못함 (없는 칸 등) | AI가 만든 SQL을 실행하지 못했어요. 질문을 조금 바꿔 다시 해 보세요. |
| 500 | `SERVER_ERROR` | 서버 안에서 오류가 남 (아래 501에 들지 않는 DB 오류 등) | 서버에서 오류가 났습니다. 잠시 후 다시 시도해 주세요. |
| 501 | `NOT_IMPLEMENTED` | 서버에 AI 설정이 없음, `llm` 폴더의 패키지가 설치되지 않음 (위 "서버가 하는 일" 2), 또는 nl2sql 계정의 DB 설정이 끝나지 않음(비밀번호가 틀림, 권한이나 뷰가 없음. 위 "nl2sql 계정 설정 문제") | 질문하기는 서버에 AI 설정이 없어서 아직 쓸 수 없어요. (패키지가 없을 때: 질문하기는 서버에 필요한 부품이 설치되지 않아서 아직 쓸 수 없어요. DB 설정 문제일 때: 질문하기는 서버의 DB 설정이 끝나지 않아서 아직 쓸 수 없어요.) |
| 502 | `LLM_ERROR` | AI 서비스가 대답하지 않거나 오류를 줌 (무료 사용 한도를 넘었을 때도) | 질문을 SQL로 바꾸는 AI가 제대로 답하지 않았어요. 잠시 후 다시 시도해 주세요. |
| 504 | `QUERY_TIMEOUT` | 마지막 시도의 SQL이 3초를 넘어 MySQL이 멈춤 | 답을 찾는 데 너무 오래 걸려서 멈췄어요. 조건을 좁혀서 다시 물어봐 주세요. |

422·502·504는 2번 시도 중 마지막 시도로 정한다. 예를 들어 처음 SQL이 검사기를 통과하지 못하고 고친 SQL이 3초를 넘으면 504다.

**화면 팁**

- AI가 답하는 데 1~3초쯤 걸린다. 그동안 "답을 찾는 중" 표시를 하고 보내기 버튼을 막아 두 번 보내지 않게 한다.
- `message`와 `sql`을 표 위에 보여 주면 무엇을 찾았는지 알 수 있다. 발표에서도 쓸 수 있다.
- `rows`가 `[]`이면 "찾은 결과가 없어요" 같은 안내를 보여 준다.
- `games`가 있으면 표와 함께(또는 표 대신) 게임 카드로 그린다. 카드 모양은 ⑧ 게임 검색 결과와 같아서 같은 카드 부품을 쓸 수 있고, 누르면 ⑥ 상세로 간다. `owned`면 "보유" 배지, `wishlisted`면 "찜함" 표시를 단다. 점수는 카드의 `matchPoint`를 바로 쓰고, `null`이면 점수 자리에 "-"를 보여 준다(⑨와 같음). `games`가 `[]`이면 표만 그린다.
- 오류면 `message`를 그대로 보여 준다. 모두 화면에 보여도 되는 우리말 문장이다.
- 같은 칸 이름이 두 번 올 수 있으니, 표 머리의 React `key`는 칸 이름만 쓰지 말고 순서 번호를 같이 쓴다.

**직접 해보기**: POST라서 cmd 창에서 아래 줄을 실행한다. 서버에 AI 설정이 없으면 501 `NOT_IMPLEMENTED`가 온다.

```
curl -X POST http://localhost:3000/users/1/ask -H "Content-Type: application/json" -d "{\"question\":\"내가 가장 오래 한 게임 5개\"}"
```

## ⑧ 게임 검색: `GET /games?q=검색어`

게임 이름으로 찾는다. ⑤ 할인 목록의 `q`는 지금 할인 중인 게임 안에서만 찾지만, 이 API는 할인 여부와 상관없이 찾는다. 먼저 우리 DB의 게임 목록(`game`)에서 영어 이름(`title`)과 한국어 상점 이름(`titleKr`) 둘 다에서 찾고(`source: "db"`), 하나도 없으면 ITAD에서 제목으로 찾는다(`source: "itad"`). `source=itad`를 보내면 DB에서 찾지 않고 바로 ITAD에서 찾는다(화면의 "더 찾기").

리뷰 기준(검증된 게임)은 보지 않는다. 그 기준은 ③ 맞춤 추천 후보를 고르는 기준이다. 리뷰가 적은 게임도 검색에는 나오고, 기준을 넘었는지는 항목의 `verified`로 알려 준다.

검색은 찾아서 보여 주기만 하고 DB에 아무것도 저장하지 않는다. 결과를 눌러 ⑥ 게임 상세를 열면, 그때 ⑥이 DB에 없는 게임을 ITAD에서 받아 넣고, 받은 지 7일이 넘은 정보는 다시 받는다. 그래서 DB의 정보가 7일이 넘었어도 검색에서는 다시 받지 않는다.

**보낼 것** (모두 쿼리. `q`만 꼭 보낸다)

| 쿼리 | 뜻 | 기본값 | 예 |
| --- | --- | --- | --- |
| `q` | 찾을 이름. DB에서는 `title`과 `titleKr` 둘 다에서 찾는다. 대소문자를 가리지 않고, `%`·`_`도 글자 그대로 찾는다. 앞뒤 공백을 뗀 뒤 1~100자 (⑤의 `q`와 같은 규칙) | 없음 (꼭) | `portal`, `레인보우식스` |
| `limit` | 한 번에 받을 개수, 1~100 (⑤와 같은 규칙) | `20` | `10` |
| `offset` | 앞에서 건너뛸 개수 (⑤와 같은 규칙) | `0` | `20` |
| `all` | `true`면 DLC 등까지 `game` 표 전체에서 찾는다. 기본은 종류가 `game`이거나 모르는 게임 전체이고, 리뷰 기준은 보지 않는다. `source=itad`일 때는 쓰지 않는다 | `false` | `true` |
| `source` | `itad`면 DB에서 찾지 않고 바로 ITAD에서 찾는다. `itad`만 받는다 | 없음 | `itad` |
| `userId` | 보내면 항목마다 그 사용자가 가진 게임인지(`owned`), 위시리스트에 담은 게임인지(`wishlisted`) 알려 준다 | 없음 | `1` |
| `koreanOnly` | `true`면 한글을 지원하는 게임(`supportsKr`가 `true`)만. 모르는 게임(`null`)도 빠진다. **DB 결과에만 쓴다.** ITAD 결과에는 한글 지원 정보가 없어서 거르지 않는다(아래). `true`가 아니면 끈다(`all`과 같은 규칙) | `false` | `true` |
| `hideMature` | `true`면 성인 게임(`mature`가 `true`)을 뺀다. 모르는 게임(`null`)은 남는다. DB 결과와 ITAD 결과 둘 다에 쓴다. `true`가 아니면 끈다(`all`과 같은 규칙) | `false` | `true` |

**순서**: DB에서 찾은 결과는 이름이 검색어로 시작하는 게임이 먼저, 그다음 리뷰가 많은 순, 마지막으로 Steam 게임 번호 순이다. `title`과 `titleKr` 중 하나라도 검색어로 시작하면 "시작하는 게임"이다. ITAD에서 찾은 결과는 ITAD가 준 순서(이름이 가까운 순) 그대로다.

**필터와 ITAD**: `koreanOnly`, `hideMature`로 DB 결과가 0개가 되어도 지금처럼 ITAD 검색으로 넘어간다. ITAD 결과에는 `hideMature`만 쓰고(ITAD가 `mature: true`라고 한 게임을 뺀다) `koreanOnly`는 쓰지 않는다. 그래서 `koreanOnly=true`를 보내도 ITAD 결과(`source: "itad"`)에는 한글 지원을 모르는 게임(`supportsKr: null`)이 나온다. 화면은 `source`가 `"itad"`이면 "한글 지원만" 필터가 걸리지 않았다고 안내한다.

**받는 것** (200). 모양은 `{ total, source, items }`이고, `source`에 따라 항목 모양이 다르다.

DB에서 찾았을 때(`source: "db"`). 항목은 ⑤ 할인 목록과 같은 게임 정보에 `verified`, `storeUrl`, `owned`, `wishlisted`가 붙는다. ⑦ 질문하기의 `games`도 이 모양이다. 할인 중이 아니면 `deal`이 `null`이다. 아래는 더미 DB에서 `/games?q=gambit&userId=1`의 결과다. Rune Gambit은 리뷰가 312개뿐이라 `verified: false`지만 검색에는 나온다.

```json
{
  "total": 2,
  "source": "db",
  "items": [
    {
      "appId": 9000340,
      "itadId": "019085ad-d7b1-7b53-b225-0000035e2982",
      "title": "Gambit Spire",
      "titleKr": null,
      "supportsKr": null,
      "mature": null,
      "type": "game",
      "bannerUrl": null,
      "review": {"score": 85, "count": 3897},
      "tags": ["Deckbuilding", "Fantasy", "Indie", "Replay Value", "Roguelike", "Turn-Based Tactics"],
      "deal": {"regularPrice": 27000, "salePrice": 21600, "discountRate": 20, "isLowest": false, "expiresAt": null, "dealUrl": "https://example.com/deals/kr/019085ad-d7b1-7b53-b225-0000035e2982"},
      "verified": true,
      "storeUrl": "https://store.steampowered.com/app/9000340/",
      "owned": false,
      "wishlisted": false
    },
    {
      "appId": 9000370,
      "itadId": "0190fe5f-f6a2-743e-811e-0000de049695",
      "title": "Rune Gambit",
      "titleKr": null,
      "supportsKr": null,
      "mature": null,
      "type": "game",
      "bannerUrl": null,
      "review": {"score": 91, "count": 312},
      "tags": ["Action", "Card Game", "Indie", "Replay Value", "Roguelike", "Turn-Based Tactics"],
      "deal": {"regularPrice": 43000, "salePrice": 25800, "discountRate": 40, "isLowest": false, "expiresAt": "2026-11-11T08:26:19.000Z", "dealUrl": "https://example.com/deals/kr/0190fe5f-f6a2-743e-811e-0000de049695"},
      "verified": false,
      "storeUrl": "https://store.steampowered.com/app/9000370/",
      "owned": false,
      "wishlisted": false
    }
  ]
}
```

DB에 하나도 없거나 `source=itad`를 보냈을 때(`source: "itad"`). 아래는 Portal(400)을 ⑥으로 열어 DB에 들어간 뒤 "더 찾기"로 부른 `/games?q=portal&source=itad&userId=1&limit=2`의 결과다. ITAD가 준 8개 중 종류가 비어 있는 사운드트랙 3개를 빼서 5개이고, 그중 앞의 2개다. 이미 DB에 있는 Portal은 `inDb: true`다. Portal 2는 ITAD가 Steam 앱 번호 659와 620을 함께 주는데, DB에 둘 다 없어서 작은 번호 620을 썼다.

```json
{
  "total": 5,
  "source": "itad",
  "items": [
    {
      "appId": 620,
      "title": "Portal 2",
      "titleKr": null,
      "supportsKr": null,
      "mature": false,
      "bannerUrl": "https://assets.isthereanydeal.com/018d937f-21e1-728e-86d7-9acb3c59f2bb/banner400.jpg",
      "inDb": false,
      "storeUrl": "https://store.steampowered.com/app/620/",
      "owned": false,
      "wishlisted": false
    },
    {
      "appId": 400,
      "title": "Portal",
      "titleKr": null,
      "supportsKr": null,
      "mature": false,
      "bannerUrl": "https://assets.isthereanydeal.com/018d937f-1749-73f8-bf5a-8e0aa3cdd9ff/banner400.jpg",
      "inDb": true,
      "storeUrl": "https://store.steampowered.com/app/400/",
      "owned": false,
      "wishlisted": false
    }
  ]
}
```

| 칸 | 뜻 |
| --- | --- |
| `total` | 찾은 전체 개수. ITAD에서 찾았을 때는 최대 20 |
| `source` | `"db"`: 우리 DB에서 찾음. `"itad"`: DB에 없었거나 `source=itad`를 보내서 ITAD에서 찾음 |
| `items` (db) | ⑤ 할인 목록 항목과 같은 칸(`appId`, `itadId`, `title`, `titleKr`, `supportsKr`, `mature`, `type`, `bannerUrl`, `review`, `tags`, `deal`)에 `verified`, `storeUrl`, `owned`, `wishlisted`. `titleKr`, `supportsKr`, `mature`는 `game`의 값이고 모르면 `null`이다 |
| `items` (itad) | `appId`, `title`, `titleKr`, `supportsKr`, `mature`, `bannerUrl`(ITAD 검색 결과에 그림이 있으면), `inDb`, `storeUrl`, `owned`, `wishlisted`. `titleKr`와 `supportsKr`는 ITAD가 주지 않아서 늘 `null`이다(`inDb: true`인 게임도 그렇다). `mature`는 ITAD 검색 결과의 성인 게임 여부이고, ITAD가 `true`나 `false`로 주지 않으면 `null`이다. 가격·태그·평가는 없다 (상세를 열면 나온다) |
| `verified` | 리뷰 긍정 80% 이상이고 리뷰가 500개 이상이면 `true` (⑥ 게임 상세의 `verified`와 같은 규칙). `false`인 게임은 ③ 맞춤 추천에 나오지 않는다 |
| `storeUrl` | Steam 상점 페이지 주소. 항상 있다 |
| `inDb` | 우리 게임 목록(`game`)에 이미 있는 게임이면 `true`. `source=itad`로 찾으면 화면에 이미 나온 DB 결과가 여기서 `inDb: true`로 다시 나올 수 있다 |
| `owned` | ⑤와 같은 규칙. `userId`를 안 보냈으면 `null`, 없는 사용자면 `false` |
| `wishlisted` | `owned`와 같은 규칙으로, 그 사용자의 위시리스트에 있으면 `true`. DB 결과와 ITAD 결과 둘 다 있다 |

**서버가 하는 일** (백엔드용)

1. `q`, `limit`, `offset`은 ⑤와 같은 함수로 검사한다(`shapes.ts`). `source`는 `itad`만 받는다.
2. `source=itad`면 DB에서 찾지 않고 아래 5로 바로 간다.
3. `game`에서 `title`이나 `title_kr`로 찾는다(`LIKE ? ESCAPE '!'`, 둘 중 하나에 들어 있으면 됨). 기본은 `type`이 `game`이거나 `NULL`인 게임 전체이고, 리뷰 기준은 보지 않는다. `all=true`면 `game` 표 전체다. `koreanOnly=true`면 `supports_kr = 1`인 게임만, `hideMature=true`면 `mature = 1`인 게임을 뺀다. `total`도 같은 조건으로 센다. 할인 표는 `LEFT JOIN`으로 붙여서 할인 중이 아닌 게임도 나온다. 태그와 보유 여부와 위시리스트 여부는 한 쪽의 게임을 쿼리 한 번씩으로 읽는다(ITAD 결과도 보유 여부와 위시리스트 여부는 같은 방법으로 읽는다).
4. 1개 이상이면 `source: "db"`로 답한다. 항목마다 리뷰 기준을 넘었는지(`verified`)를 붙인다.
5. 0개면(또는 `source=itad`면) ITAD 제목 검색(`GET /games/search/v1`, 50개)으로 찾는다. 종류가 `game`인 것만 남긴다(DLC, 묶음 상품, 종류가 비어 있는 사운드트랙 등은 뺀다). 그 게임들의 ITAD 게임 ID로 Steam 앱 번호를 한 번에 찾고(`POST /lookup/shop/61/id/v1`), Steam 앱 번호가 없는 게임(다른 상점에만 있는 게임)은 뺀다. Steam 앱 번호가 여러 개면 우리 DB에 있는 번호를, 없으면 가장 작은 번호를 쓴다. 최대 20개. `hideMature=true`면 그중 ITAD의 `mature`가 `true`인 게임을 빼고, `total`도 뺀 뒤의 개수다. `koreanOnly`는 쓰지 않는다.
6. ITAD 단계는 DB에 아무것도 쓰지 않고, ITAD 게임 정보(태그·회사)도 받지 않는다.
7. 같은 검색어(앞뒤 공백을 떼고 대소문자를 무시)의 ITAD 결과는 결과가 있든 없든 서버 메모리에 10분 동안 기억하고 다시 묻지 않는다. DB 결과가 0개여서 간 검색과 `source=itad` 검색이 이 기억을 함께 쓴다. 같은 검색어가 동시에 두 번 오면 ITAD에는 한 번만 묻는다. ITAD 요청은 다른 ITAD 요청과 같은 간격(0.32초)을 지킨다.
8. 서버에 `ITAD_API_KEY`가 없거나 ITAD가 실패하면 오류로 막지 않고 빈 결과(`{"total": 0, "source": "db", "items": []}`)를 준다. `source=itad`일 때도 같다. 실패는 서버 창에 남기고, 실패한 결과는 기억하지 않는다.

**안 될 때**

| 상태 | error | 언제 |
| --- | --- | --- |
| 400 | `BAD_SEARCH` | `q`가 없거나, 비었거나, 공백뿐이거나, 앞뒤 공백을 뗀 뒤 100자를 넘음 |
| 400 | `BAD_SOURCE` | `source`가 `itad`가 아님 (빈 값, 대문자 `ITAD` 포함) |
| 400 | `BAD_USER_ID` | `userId`가 숫자가 아님 |

`/games/abc`처럼 `/games/` 뒤에 무엇이 붙으면 ⑥ 게임 상세로 간다(숫자가 아니면 ⑥의 `BAD_APP_ID`).

**화면 팁**

- 검색 창에서는 Enter나 검색 버튼을 누를 때 부른다. 글자를 칠 때마다 부르면 DB에 없는 이름일 때 ITAD에 요청이 몰린다.
- `deal`이 있으면 할인 표시를 하고, 할인 중이 아니면(`deal: null`, 또는 ITAD 결과) "Steam에서 보기" 버튼으로 `storeUrl`을 연다.
- `owned`가 `true`면 "보유" 배지를, `wishlisted`가 `true`면 "찜함" 표시를 단다.
- `verified`가 `false`면 "평가 적음"을 표시한다. 이런 게임은 맞춤 추천에는 나오지 않는다.
- 이름은 `titleKr ?? title`처럼 한국어 이름이 있으면 그것을, 없으면 영어 이름을 보여 줄 수 있다. 한글로 검색해 찾은 게임은 `title`에 검색어가 없을 수 있다.
- `koreanOnly=true`로 찾았는데 `source`가 `"itad"`이면, 그 결과는 한글 지원으로 거르지 않은 것이다(위 "필터와 ITAD").
- "더 찾기": `source`가 `"db"`인 결과 맨 아래에 "더 찾기" 버튼을 두고, 누르면 같은 `q`에 `source=itad`를 붙여 부른다. 이미 화면에 있는 `appId`는 빼고 이어 붙인다. DB 결과가 0개면 서버가 알아서 ITAD 결과(`source: "itad"`)를 주므로 버튼이 필요 없다.
- `source`가 `"itad"`인 항목을 눌러 ⑥ 상세를 열면 서버가 ITAD에서 정보를 받느라 1~2초 걸릴 수 있다. "불러오는 중"을 보여준다. 한 번 열면 그 게임은 DB에 들어가서, 다음 검색부터는 `source: "db"`로 나온다.
- `total`이 0이면 "찾는 게임이 없어요"를 보여준다.

**직접 해보기**: 브라우저 주소창에 아래를 넣는다. 더미 DB에서는 3개가 나오고, Paper Lanterns는 할인 중이 아니라서 `deal`이 `null`이다. 더미 DB에 없는 이름(예: `portal`)은 서버에 ITAD 키가 있을 때만 ITAD에서 찾는다.

```
http://localhost:3000/games?q=lantern&userId=1
```

"더 찾기"처럼 DB에 있는 이름을 ITAD에서 찾으려면 `source=itad`를 붙인다. 서버에 ITAD 키가 없으면 빈 결과가 나온다.

```
http://localhost:3000/games?q=lantern&source=itad
```

한글 이름 검색과 필터는 실제 DB에서 본다(더미 DB는 `titleKr`이 비어 있다). 2026-11-23 실제 DB에서 첫 줄은 Tom Clancy's Rainbow Six® Siege(`titleKr` "톰 클랜시의 레인보우식스 시즈")가 나왔고, 둘째 줄은 `total`이 6에서 5로 줄었다(성인 게임 1개가 빠짐).

```
http://localhost:3000/games?q=레인보우식스
http://localhost:3000/games?q=passion&hideMature=true
```

## ⑨ 내 게임: `GET /users/{userId}/library`

입장한 사용자의 보유 게임을 플레이 기록, 매칭 점수와 함께 한 쪽에 20개씩 준다. 내 취향 태그 1~5위(`tasteTags`)도 함께 준다. 내 게임 탭과, 맞춤 추천 화면 왼쪽의 "내 취향" 사이드바가 부른다. DB에 있는 것만 읽고 Steam에서 다시 불러오지는 않는다.

**보낼 것**

| 자리 | 꼭? | 뜻 | 예 |
| --- | --- | --- | --- |
| `{userId}` (주소 안) | 꼭 | 사용자 번호 | `1` |
| `sort` (쿼리) | 아니요 | 순서(대문자). 안 보내면 `PLAYTIME` | `RECENT` |
| `page` (쿼리) | 아니요 | 몇째 쪽(1 이상 정수). 안 보내면 `1` | `2` |

| sort | 화면 버튼 예 | 순서 |
| --- | --- | --- |
| `PLAYTIME` (기본) | 많이 한 순 | 지금까지 플레이한 시간이 많은 순 |
| `RECENT` | 최근 순 | 마지막으로 플레이한 시각(`lastPlayedAt`)이 최근인 순. 시각을 모르는 게임은 시각을 아는 게임 뒤에 둔다. 시각이 같거나 둘 다 모르는 게임끼리는 최근 2주 플레이 시간이 많은 순, 그다음 총 플레이 시간이 많은 순. 시각은 백엔드에 넣은 Steam API 키를 발급받은 계정만 있으므로(아래 `lastPlayedAt`), 다른 사용자는 최근 2주 플레이 시간, 총 플레이 시간 순이 된다 |
| `RECENT_PLAYTIME` | 요즘 많이 한 순 | 최근 2주 플레이 시간(`playtime2Weeks`)이 많은 순. 같으면(모두 0분일 때 포함) 마지막으로 플레이한 시각이 최근인 순(모르면 뒤), 그다음 총 플레이 시간이 많은 순. 시각이 없는 사용자는 최근 2주 플레이 시간, 총 플레이 시간 순이 된다 |
| `MATCH` | 매칭 높은 순 | 매칭 점수(`matchPoint`)가 높은 순. 같으면 많이 한 순. 점수가 없는(`null`) 게임은 맨 뒤 |

맞춤 추천 화면 왼쪽 "내 취향" 사이드바의 "요즘 하는 게임"은 `sort=RECENT_PLAYTIME`의 1쪽을 쓰면 된다. 2주 플레이 시간은 Steam에서 마지막으로 불러온 때(입장하기·새로고침, 내 정보의 `lastSyncedAt`)의 값이라, 그 뒤에 한 게임은 다음 불러오기 때 반영된다.

어느 정렬이든 마지막 기준은 Steam 게임 번호(`appId`) 순이다(`PLAYTIME`과 `MATCH`는 많이 한 순 다음에, `RECENT`와 `RECENT_PLAYTIME`은 총 플레이 시간 순 다음에 게임 번호 순). 그래서 다른 기준이 모두 같은 게임끼리도 같은 요청에는 늘 같은 순서가 나오고, 쪽을 넘겨도 겹치거나 빠지지 않는다. 마지막 쪽을 넘는 `page`를 보내면 ③ 맞춤 추천처럼 1쪽부터 다시 센다(3쪽까지 있으면 4쪽은 1쪽).

**받는 것** (200). 아래는 더미 DB 1번 사용자의 결과 17개 중 첫 번째만 적은 것이다.

```json
{
  "userId": 1,
  "sort": "PLAYTIME",
  "page": 1,
  "total": 17,
  "count": 17,
  "tasteTags": ["Strategy", "Resource Management", "4X", "Turn-Based", "Survival"],
  "items": [
    {"appId": 9000010, "title": "Iron Crown: Dominion", "titleKr": null, "supportsKr": null, "mature": null, "bannerUrl": null, "playtimeForever": 8880, "playtime2Weeks": 0, "lastPlayedAt": "2026-10-18T03:01:25.000Z", "matchPoint": 86}
  ]
}
```

| 칸 | 뜻 |
| --- | --- |
| `sort` | 실제로 쓴 순서 |
| `page` | 실제로 준 쪽. 마지막 쪽을 넘는 `page`를 보내면 1쪽부터 다시 센 쪽이 온다. 게임이 없으면 `1` |
| `total` | 보유 게임 전체 수(모든 쪽을 합친 수) |
| `count` | 이번 쪽의 게임 수. 0이면 `items`는 `[]` |
| `tasteTags` | 내 취향 태그 이름 1~5위(목록, 1위부터). ③ 맞춤 추천의 `reasons.matchedTags`에 붙는 "N위"와 같은 순위다. 플레이 기록(플레이 시간 1분 이상)이 있는 보유 게임이 없으면 `[]` |
| `appId`, `title`, `bannerUrl` | Steam 게임 번호, 이름, 배너 그림 주소(없으면 `null`) |
| `titleKr`, `supportsKr`, `mature` | 공통 "한국어 상점 정보". 모르면 `null` |
| `playtimeForever` | 지금까지 플레이한 시간 (분). 화면은 60으로 나눠 시간으로 보여준다 |
| `playtime2Weeks` | 최근 2주 동안의 플레이 시간 (분). 안 했으면 `0`. Steam에서 마지막으로 불러온 때의 값이다 |
| `lastPlayedAt` | 마지막으로 플레이한 시각 (UTC). 백엔드에 넣은 Steam API 키(`STEAM_API_KEY`)를 발급받은 계정만 값이 있고, 다른 사용자는 늘 `null`이다. Steam이 키 주인이 아닌 계정에는 프로필이 공개여도 이 값을 주지 않기 때문이다(플레이 시간은 준다). 키 주인 계정도 한 번도 안 한 게임은 `null` |
| `matchPoint` | 매칭 점수(0~100 정수). ⑥ 게임 상세의 `match.matchPoint`와 같은 계산이라 같은 게임이면 같은 값이다. 아직 취향을 알 수 없으면(취향 태그 0개) `null`. 추천 SQL이 그 게임에서 DB 오류를 내면(예: Steam 평점 50% 미만 게임) 그 게임만 `null`이고 목록은 그대로 온다 |

**서버가 하는 일** (백엔드용)

1. `userId`, `sort`, `page`를 검사하고 사용자를 찾는다. 검사 순서는 `userId`, `sort`, `page`, 사용자가 있는지다.
2. `owned_game`에 `game`을 이어 고른 순서로 20개를 읽는다. 마지막 쪽을 넘으면 1쪽을 읽는다. `MATCH`는 보유 게임을 모두 읽어 매칭 점수 순으로 줄 세운 뒤 그 쪽의 20개를 자른다.
3. `matchPoint`는 ⑥ 게임 상세와 같은 함수로 `db/03_recommend.sql`을 게임 하나씩(`@app`) 실행해 구한다. `MATCH`는 보유 게임 전체, 다른 순서는 그 쪽의 게임만 구한다. 넷씩 동시에 구하고(보유 게임 148개에 약 0.6초), 구한 점수는 사용자마다 서버 메모리에 기억해 다음 요청에 다시 쓴다. 기억을 지우는 때는 아래와 같다. 바뀐 게 없으면 지우지 않는다.
   - 그 사용자의 입장·새로고침 불러오기가 보유 게임 목록이나 플레이 시간(총, 2주)을 바꿈: 그 사용자 것만 지운다
   - 게임 정보 중 점수에 쓰이는 값(태그, 개발사·배급사, 평점, 종류)이 실제로 바뀜: 모두 지운다. ⑥ 게임 상세가 게임 하나를 새로 받으면 바로 지우고, 게임 정보 대기열은 여러 게임을 연달아 받으므로 한 차례가 끝날 때 한 번 지운다. 그래서 대기열이 도는 동안(몇 분)은 그 차례 앞의 점수가 나올 수 있다
   - 추천 SQL 파일(`db/03_recommend.sql`)의 수정 시각이 바뀜: 모두 지운다. 이 API를 부를 때마다 수정 시각을 보므로, SQL 파일을 고치면 서버를 다시 켜지 않아도 바로 반영된다. SQL 파일은 수정 시각이 바뀌었을 때만 다시 읽는다
   - 기억한 지 10분이 지남: 다시 구한다

   사용자 500명까지 기억하고, 넘으면 오래 안 쓴 사용자부터 잊는다. 서버 밖에서 DB를 직접 고친 경우(`db/collect.mjs`로 다시 넣기, 직접 SQL)는 서버가 알 수 없어서 최대 10분 동안 옛 점수가 나온다. 바로 바꾸려면 서버를 다시 켠다. ⑥ 게임 상세와 같은 규칙으로, 추천 SQL이 DB 오류를 낸 게임은 점수를 `null`로 주고 서버 창의 계산 기록 한 줄에 오류 번호별 개수를 남긴다. 원인과 해결은 안내 블록으로도 찍는다(같은 원인은 1분에 한 번). 그 게임은 기억하지 않고 다음 요청에서 다시 구한다. 잠깐 생긴 오류가 10분 동안 `null`로 남지 않게 하려는 것이다.
4. `tasteTags`는 `backend/src/library.ts`의 SQL로 계산한다. `db/03_recommend.sql`의 취향 계산(`mine`, `rarity`, `tag_rank`, `taste`)과 같은 규칙이라, 그쪽을 바꾸면 여기도 같이 바꾼다. 플레이 기록이 있는 게임만 쓴다(`playtime_minutes > 0`). 계산한 취향 태그도 3번의 점수와 함께 사용자마다 기억하고, 같은 때 지우고, 같은 한도(500명, 10분)를 쓴다. 그래서 맞춤 추천의 "내 취향" 사이드바와 내 게임 탭이 연달아 불러도 취향 SQL은 한 번만 돈다. 같은 사용자의 요청이 거의 동시에 와도 하나씩 차례로 처리해서 한 번만 계산한다.

**안 될 때**

| 상태 | error | 언제 |
| --- | --- | --- |
| 400 | `BAD_USER_ID` | `userId`가 숫자가 아님 |
| 400 | `BAD_SORT` | `sort`가 네 가지 중 하나가 아님 (소문자, 빈 값, 두 번 보냄). message: "sort는 PLAYTIME, RECENT, RECENT_PLAYTIME, MATCH 중 하나여야 합니다." |
| 400 | `BAD_PAGE` | `page`가 1 이상의 정수가 아님 (0, 음수, 소수, 글자, 빈 값) |
| 404 | `USER_NOT_FOUND` | 그런 사용자가 없음 |

**화면 팁**

- 내 게임 탭의 "다른 게임 보기"는 `page`를 1씩 올려 다시 부른다. 마지막 쪽 다음에는 1쪽이 다시 온다. `total`이 20 이하면 버튼을 숨긴다.
- "매칭 높은 순"(`MATCH`)은 처음 부를 때 보유 게임 수만큼 점수를 구해서 몇백 ms에서 몇 초 걸릴 수 있다(보유 게임 148개에 약 0.6초). 그동안 "불러오는 중" 표시를 한다. 같은 사용자의 다음 요청은 기억해 둔 점수를 써서 빠르다.
- `matchPoint`가 `null`이면 점수 자리에 "-"를 보여준다.
- `tasteTags`가 `[]`이면 아직 취향을 알 수 없다는 안내를 보여준다. 플레이 기록이 있어도 그 게임들의 태그 정보가 아직 DB에 없으면 `[]`일 수 있다.
- Steam은 마지막 플레이 시각을 백엔드에 넣은 Steam API 키를 발급받은 계정에만 준다. 그래서 실제 사용자 대부분은 `lastPlayedAt`이 모두 `null`이고, `RECENT`는 최근 2주 플레이 시간, 총 플레이 시간 순이 된다. 이런 사용자는 `RECENT_PLAYTIME`도 `RECENT`와 같은 순서이고, 최근 2주에 한 게임이 없으면 둘 다 `PLAYTIME`과 같은 순서다. `lastPlayedAt`을 화면에 보여 준다면 `null`일 때 그 자리를 숨긴다.
- "요즘 하는 게임"에는 `playtime2Weeks`가 0보다 큰 게임만 보여 주고, 하나도 없으면 "최근 2주에 플레이한 게임이 없어요" 같은 안내를 보여주면 된다.

**직접 해보기**: 브라우저 주소창에 `http://localhost:3000/users/1/library?sort=MATCH`를 넣는다.

## 오류 코드 전체

오류 코드는 아래 32개가 전부다. 화면은 상태 코드보다 `error` 코드를 보고 판단한다.

| 상태 | error | 뜻 | 나오는 API | 화면에서 할 일 |
| --- | --- | --- | --- | --- |
| 400 | `BAD_JSON` | 요청 본문이 올바른 JSON이 아님 | ①⑦ | 화면 코드를 고친다 |
| 400 | `STEAM_ID_REQUIRED` | `steamId`가 비었음 | ① | "Steam 주소를 넣어 주세요" |
| 400 | `BAD_USER_ID` | 사용자 번호가 숫자가 아님 | ①-1 ②③④⑤⑥⑦⑧⑨ | 기억한 번호를 지우고 입장 화면으로 |
| 400 | `BAD_PRIORITY` | 추천 정렬 기준이 정해진 값이 아님 | ③ | 화면 코드를 고친다 |
| 400 | `BAD_PAGE` | 쪽 번호가 1 이상의 정수가 아님 | ③⑨ | 화면 코드를 고친다 |
| 400 | `BAD_SORT` | 목록 순서가 정해진 값이 아님 | ⑤⑨ | 화면 코드를 고친다 |
| 400 | `BAD_SEARCH` | 검색어가 없거나 비었거나 100자를 넘음 | ⑤⑧ | "검색어를 1~100자로 넣어 주세요" |
| 400 | `BAD_SOURCE` | 검색의 `source`가 `itad`가 아님 | ⑧ | 화면 코드를 고친다 |
| 400 | `BAD_MAX_PRICE` | `maxPrice`가 숫자가 아님 | ③⑤ | 가격 입력 칸을 확인한다 |
| 400 | `BAD_MIN_PRICE` | `minPrice`가 숫자가 아님 | ③ | 가격 입력 칸을 확인한다 |
| 400 | `BAD_MIN_DISCOUNT` | `minDiscount`가 0~100 숫자가 아님 | ③⑤ | 할인율 입력 칸을 확인한다 |
| 400 | `BAD_MAX_DISCOUNT` | `maxDiscount`가 0~100 숫자가 아님 | ③ | 할인율 입력 칸을 확인한다 |
| 400 | `BAD_ON_SALE_ONLY` | `onSaleOnly`가 `true`나 `false`가 아님 | ③ | 화면 코드를 고친다 |
| 400 | `BAD_DISCOUNT_RANGE` | 최소 할인율이 최대 할인율보다 큼 | ③ | "최소값이 최대값보다 커요" |
| 400 | `BAD_PRICE_RANGE` | 최소 가격이 최대 가격보다 큼 | ③ | "최소값이 최대값보다 커요" |
| 400 | `ON_SALE_ONLY_REQUIRED` | 할인율이나 가격 범위를 `onSaleOnly=true` 없이 보냄 | ③ | 화면 코드를 고친다 |
| 400 | `BAD_APP_ID` | 게임 번호가 숫자가 아님 | ⑥ | 화면 코드를 고친다 |
| 400 | `QUESTION_REQUIRED` | 질문(`question`)이 없거나, 글자가 아니거나, 공백뿐임 | ⑦ | "질문을 넣어 주세요" |
| 400 | `QUESTION_TOO_LONG` | 질문이 300자를 넘음 | ⑦ | message를 보여준다 |
| 404 | `STEAM_ID_NOT_FOUND` | Steam 계정을 못 찾음. 서버에 Steam API 키가 없어서 새 사용자를 만들 수 없을 때도 | ① | "Steam 계정을 찾지 못했어요" |
| 404 | `USER_NOT_FOUND` | 그런 사용자가 없음 | ①-1 ②③④⑦⑨ | 기억한 번호를 지우고 입장 화면으로 |
| 404 | `GAME_NOT_FOUND` | 그런 게임이 없음 | ⑥ | "게임 정보를 찾을 수 없어요" |
| 404 | `NOT_FOUND` | 그런 주소가 없음 | 모두 | 주소 오타를 고친다 |
| 422 | `UNANSWERABLE` | AI가 우리 DB로는 답할 수 없는 질문이라고 함 (다른 사용자의 데이터, DB를 바꾸는 질문 등) | ⑦ | message(AI가 준 까닭)를 보여준다 |
| 422 | `UNSAFE_SQL` | AI가 만든 SQL이 안전 검사를 통과하지 못해 실행하지 않음 | ⑦ | message를 보여준다 |
| 422 | `SQL_FAILED` | AI가 만든 SQL을 실행하지 못함 | ⑦ | message를 보여준다 |
| 500 | `SERVER_ERROR` | 서버 안에서 오류가 남 | 모두 | "잠시 후 다시 시도해 주세요". 백엔드에 알린다 |
| 501 | `NOT_IMPLEMENTED` | ⑦: 서버에 질문하기용 AI 설정(`LLM_API_KEY`, `NL2SQL_DB_PASSWORD` 등)이 없거나, `llm` 폴더의 패키지가 설치되지 않았거나, nl2sql 계정의 DB 설정이 끝나지 않음(비밀번호가 틀림, 권한이나 뷰가 없음). ③: `onSaleOnly=true`인데 추천 SQL에 할인 변수(`@only_discount`)가 없음 | ③⑦ | "준비 중" 또는 message를 보여준다 |
| 502 | `STEAM_ERROR` | Steam이 대답하지 않거나 Steam API 키가 틀림. ①은 처음 등록하는 사용자일 때만 온다(이미 있는 사용자는 DB 값으로 200) | ① ①-1 | "Steam 연결에 실패했어요. 잠시 후 다시" |
| 502 | `ITAD_ERROR` | DB에 없는 게임을 ITAD에서 받다가 ITAD가 대답하지 않음 | ⑥ | "게임 정보를 불러오지 못했어요. 잠시 후 다시" |
| 502 | `LLM_ERROR` | 질문을 SQL로 바꾸는 AI 서비스가 대답하지 않거나 오류를 줌 | ⑦ | message를 보여준다 |
| 504 | `QUERY_TIMEOUT` | AI가 만든 SQL이 3초를 넘어 멈춤 | ⑦ | message를 보여준다 |

서버가 아예 꺼져 있으면 응답 자체가 오지 않는다. 이때는 화면이 "서버에 연결할 수 없어요"를 보여준다.

## 프론트엔드: 이 문서를 AI에게 줄 때

AI에게는 이 파일(`docs/api.md`)을 통째로 주고, 아래 지시문을 같이 준다.

```
너는 스팀조아 웹의 프론트엔드를 만든다. 함께 준 'API 명세서'가 서버와의 약속이다.
- 명세서에 없는 주소나 칸을 지어내지 마라. 모르는 것은 나에게 물어라.
- 서버 주소는 한 곳에만 적어라 (예: API_BASE = 'http://localhost:3000').
- 서버를 부르는 코드는 api.js 한 파일에 모아라.
- 서버가 아직 없으면 명세서의 응답 예시를 가짜 데이터로 써서 화면부터 만들어라.
- 화면마다 불러오는 중, 빈 목록, 오류(error 코드별 문구)를 모두 처리해라.
- steamId는 글자로 다뤄라. 가격은 원 단위 정수, 시각은 UTC이니 한국 시간으로 바꿔 보여줘라.
```

**서버를 부르는 코드 예시** (자바스크립트)

```js
const API_BASE = 'http://localhost:3000';

// GET: 맞춤 추천
const res = await fetch(`${API_BASE}/users/${userId}/recommendations?priority=MATCH`);
const data = await res.json();
if (!res.ok) {
  // data.error 코드로 오류 문구를 고른다 (오류 코드 전체 표)
}

// POST: 입장하기
const res2 = await fetch(`${API_BASE}/enter`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ steamId: input }),
});
```

**화면마다 확인할 것**

- [ ] 불러오는 동안 "불러오는 중" 표시
- [ ] 빈 목록(`count: 0`, `items: []`)일 때 안내 문구
- [ ] 오류일 때 `error` 코드별 문구
- [ ] 할인 안 하는 게임(`deal: null`)과 그림 없는 게임(`bannerUrl: null`)도 깨지지 않게 표시
- [ ] `userId`를 기억해 새로고침해도 유지 (예: 브라우저 localStorage)

## 백엔드: 지금 백엔드에서 더 만들 것

`/health`는 명세와 같고, 나머지도 아래 목록을 모두 끝내 명세에 맞췄다.

- [x] CORS 허용과 JSON 본문 읽기를 켜고, 오류를 `{error, message}` 모양으로 돌려주는 공통 처리를 만든다
- [x] ⑤ `/deals`를 명세 모양으로 바꾼다
- [x] ① `/enter`와 ② `/users/{userId}`
- [x] ①·②·①-1에 `nickname`, `profileUrl`, `avatarUrl`: 새 사용자는 Steam `GetPlayerSummaries`로 닉네임과 프로필 사진 주소(`avatarfull`)를 먼저 받아 함께 넣고(닉네임을 못 받거나 키가 없으면 만들지 않음, 사진은 없어도 만듦), 불러올 때마다 갱신한다. 사진 주소는 `steam_user.profile_url`(Steam 프로필 사진 주소)에 두고 `avatarUrl`로 주며, `profileUrl`은 `steamId`로 만든다
- [x] ① 입장: 이미 있는 사용자는 Steam이 실패해도 DB 값으로 200(`synced: false`). 5분 규칙은 서버 메모리의 "Steam에 마지막으로 물은 시각"으로 본다. 새 사용자의 첫 불러오기 실패와 Steam 문제가 아닌 실패는 그 시각에 적지 않는다
- [x] ①-1 새로고침 `/users/{userId}/refresh`: ①의 불러오기를 5분 규칙 없이 한다. 같은 사용자는 10초에 한 번, 진행 중인 불러오기는 함께 기다린다
- [x] ①-2 Steam으로 로그인 `/auth/steam`, `/auth/steam/return`: Steam OpenID 2.0으로 SteamID를 확인해 화면으로 302(성공 `?steamId=`, 취소·실패 `?steamLogin=`). 돌아온 값의 모양을 본 뒤 Steam에 `check_authentication`으로 서명을 물어 `is_valid:true`일 때만 믿는다. 새 npm 패키지, DB, 토큰, 세션은 쓰지 않는다. 주소는 `BACKEND_URL`, `FRONTEND_URL`
- [x] ⑥ `/games/{appId}`와 ④ `/users/{userId}/wishlist`
- [x] ⑤ 할인 목록에 `userId` → 항목마다 `owned`. 한 쪽의 게임을 쿼리 한 번으로 본다
- [x] 목록의 `wishlisted`: ⑤ 할인 목록과 ⑧ 게임 검색(DB, ITAD 결과)은 `userId`를 보내면 `owned`와 같은 규칙으로, ③ 맞춤 추천은 늘 붙인다. `wishlist` 표를 한 쪽마다 쿼리 한 번으로 본다(`shapes.ts`의 `wishlistedAmong`). 추천 SQL은 고치지 않는다
- [x] ⑦ 질문하기 `games`: 결과 표의 Steam 앱 번호 칸으로만 게임을 찾아(칸이 없으면 `[]`, 제목으로는 찾지 않음) ⑧ 게임 검색과 같은 카드 모양으로 준다(`gameCards.ts`의 정해 둔 SQL). 카드마다 ⑨ 내 게임과 같은 `matchPoint`(`matchPoints.ts`의 `matchPointsOf`)를 붙이고, 점수 구하기가 실패하면 `matchPoint`만 `null`. nl2sql 계정 접속·권한 문제(MySQL 1045, 1044, 태그 읽기의 1142, 1143, 1146)는 500 대신 501
- [x] ⑨ 내 게임 `/users/{userId}/library`: 보유 게임을 많이 한 순, 최근 순으로 20개씩(마지막 쪽 다음은 1쪽), 내 취향 태그 1~5위(`tasteTags`), 게임마다 `matchPoint`(⑥ 게임 상세와 같은 계산, 사용자마다 기억)와 매칭 높은 순(`sort=MATCH`)
- [x] ⑧ 게임 검색 `/games?q=`: DB에서 찾고(기본은 종류가 game이거나 모르는 게임 전체, 리뷰 기준은 보지 않고 `verified`로 알림), 0개이거나 `source=itad`면 ITAD 제목 검색(게임만, Steam 앱 번호가 있는 것만, 최대 20개). DB에 쓰지 않는다. ITAD 결과는 검색어별로 10분 기억
- [x] ③ 추천
- [x] ⑦ 질문하기 `/ask`: `llm` 폴더의 `askQuestion`에 연결한다. AI가 만든 SQL은 nl2sql 계정 연결로만 실행하고, 서버에 AI 설정이 없으면 501. 결과의 줄은 칸 순서대로 값이 든 목록으로 바꾼다
- [x] 주기 작업 · 게임 정보 대기열: 게임 정보를 아직 받지 않은 게임(`itad_checked_at`이 빔)을 보유 플레이시간이 긴 순으로 ITAD에서 받고, 그다음 받은 지 7일이 넘은 보유 게임(플레이시간이 긴 순)과 위시리스트 게임을 다시 받는다. 서버를 켤 때 한 번, 그다음 1분마다, ① 입장과 ①-1 새로고침 뒤 바로
- [x] 주기 작업 · 할인 갱신: 1시간마다(`DEAL_REFRESH_MINUTES`, 0이면 끔) ITAD에서 한국 Steam 할인을 끝까지 받아 `discounted_game`에 덮어쓴다. 성인 게임 할인도 받는다(`mature=true`). 종료 시각이 지난 할인은 매번 지우고, 이번에 안 온 할인은 끝까지 받았을 때만 지운다. 서버를 켤 때 마지막 갱신이 1시간보다 오래됐거나 할인이 없으면 바로 한 번. 할인마다 ITAD의 `mature`를 저장하고, 차례 끝(삭제 다음)에 빈 줄 채우기(⑤ 절)
- [x] 한국어 상점 정보: 게임이 나오는 응답(③④⑤⑥⑦⑧⑨)에 `titleKr`, `supportsKr`, `mature`(DB의 0/1/NULL을 false/true/null로), ⑥에만 `description`. ⑤는 `game` 값이 없으면 할인 표 값. ⑤⑧에 `koreanOnly`, `hideMature` 필터(⑧의 ITAD 결과는 `hideMature`만)와 `title_kr` 검색. ⑥의 `description`은 HTML 표기를 글자로 되돌려 준다(`shapes.ts`의 `decodeHtml`)
- [x] 한국어 상점 정보 채우기: 게임 정보 받기가 Steam 한국 상점 정보(`steam.ts`의 `getKoreanStoreInfo`)와 ITAD `mature`를 같은 때 저장하고(`itad_checked_at` 하나), 할인 갱신이 할인의 `mature`를 저장하고 차례 끝에 빈 줄을 채운다(⑤ 절 "빈 줄 채우기")
- [x] 주기 작업 · ITAD 키가 없을 때: 게임 정보 대기열과 할인 갱신이 돌지 않는다. 서버를 켤 때 서버 창에 경고를 한 줄 남긴다(⑥ 게임 상세의 키 설명과 같은 한 줄). 키가 있으면 남기지 않고, 키 값은 적지 않는다

**백엔드가 꼭 지킬 것**

- 키와 비밀번호(`STEAM_API_KEY`, `ITAD_API_KEY`, DB 비밀번호, `LLM_API_KEY`, `NL2SQL_DB_PASSWORD`)는 `.env`에만 두고 코드와 GitHub에는 넣지 않는다.
- AI가 만든 SQL은 nl2sql 계정 연결로만 실행한다. 백엔드 계정(`DB_USER`)의 연결로 실행하는 길을 만들지 않는다.
- 추천은 `03_recommend.sql`의 쿼리를 그대로 실행한다. `SET @uid, @cc='KR', @min_score=80, @min_reviews=500, @min_match=50, @priority, @app, @page`와 할인 조건 `@only_discount`(0 또는 1), `@min_cut`, `@max_cut`, `@min_price`, `@max_price`, 모두 13개를 쿼리와 같은 DB 연결에서 실행해야 한다. @변수는 연결마다 따로이고 다음에 넣기 전까지 그 연결에 남으므로, 쓰지 않는 할인 조건도 매번 0이나 `NULL`로 넣는다. 쓰려는 변수가 SQL에 없으면 실행하지 않고 500으로 알린다. 다만 `onSaleOnly=true`인데 `@only_discount`가 없으면 아직 없는 기능이라 501 `NOT_IMPLEMENTED`로 알린다.
- `03_recommend.sql`은 서버가 읽어서 나눈 결과를 기억하고, 파일 수정 시각이 바뀌었을 때만 다시 읽는다. 바뀌면 ⑨ 내 게임이 기억해 둔 점수와 취향을 모두 지운다. 그래서 SQL 파일을 고치면 서버를 다시 켜지 않아도 바로 반영된다. DB를 직접 고친 경우(`db/collect.mjs`, 직접 SQL)는 서버가 알 수 없으므로, 내 게임 점수를 바로 바꾸려면 서버를 다시 켠다.
- `03_recommend.sql`의 SET 줄(`WITH`로 시작하는 줄 앞에 있는 SET 문장)은 기본값으로 먼저 실행된다. 같은 DB 연결에서 ① SET 줄을 위에서부터 한 문장씩 실행하고 ② 백엔드의 13개로 덮어쓴 뒤 ③ `WITH`부터 끝까지를 실행한다. 그래서 13개가 아닌 변수(예: `@cluster_threshold`)는 SET 줄에만 정해 두면 그 값이 쓰인다. `WITH` 앞에는 주석과 `@변수`에 값을 넣는 SET 문장만 둔다. SELECT 같은 다른 문장이나 `SET SESSION`, `SET @@…`가 있으면 아무것도 실행하지 않고 500으로 알린다. SET 줄 실행이 실패해도 500이다. 여러 문장을 한 번에 보내는 설정(`multipleStatements`)은 켜지 않는다.
- mysql2 연결 설정에 `charset: 'UTF8MB4_0900_AI_CI'`를 넣는다. 없으면 @변수 비교에서 'Illegal mix of collations' 오류가 난다.
- 같은 설정에 `decimalNumbers: true`(가격을 숫자로)와 `dateStrings: ['DATE']`(출시일을 날짜 글자로)를 넣는다. 시간대(`timezone`)는 기본값 그대로 둔다.
- 추천 쿼리 결과에 없는 `bannerUrl`, `regularPrice`, `dealUrl`은 `game`과 `discounted_game`에서 따로 가져와 붙인다.
- 할인 중인지는 `discounted_game`에 그 게임의 한국(KR) 줄이 있고, `discount_rate > 0`이고, `expires_at`이 `NULL`이거나 `NOW()`보다 뒤인지로 정한다. 이 조건은 `backend/src/shapes.ts`의 `ON_SALE` 한 곳에 두고, 할인 표를 읽는 API(게임 상세, 할인 목록, 위시리스트, 게임 검색, 맞춤 추천의 추가 조회, 질문하기의 게임 카드)가 모두 쓴다. 할인 갱신과, 질문하기에서 AI가 만든 SQL(NL2SQL)은 쓰지 않는다. `game`과는 `itad_game_id`로 잇는다.
- 맞춤 추천은 추천 SQL이 준 할인율(`cut`)이 비었거나 0이어도 `deal`을 `null`로 준다.

**백엔드 AI에게 줄 지시문**

```
너는 스팀조아 백엔드(Express + mysql2, TypeScript)를 만든다. 함께 준 'API 명세서'가 프론트와의 약속이다.
- 주소, 칸 이름, 상태 코드, 오류 코드를 명세서와 똑같이 맞춰라. 명세서에 없는 것은 만들지 말고 나에게 물어라.
- 추천은 db/03_recommend.sql을 읽어 그대로 실행해라. 점수 계산을 코드로 다시 짜지 마라.
- 키와 비밀번호는 .env에서만 읽어라.
- API를 하나 만들 때마다 명세서의 '직접 해보기'로 확인하는 방법을 알려줘라.
```

**맞게 만들었는지 확인하는 법**: 각 절의 "직접 해보기"를 그대로 해 보고, 나온 글자의 칸 이름과 모양이 응답 예시와 같은지 본다. 코드를 읽지 못해도 확인할 수 있다. 숫자와 게임 이름은 DB에 따라 달라도 된다.
